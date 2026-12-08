import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

// Banco simulado: movimentos devolve as linhas de extrato preparadas; registra o filtro de origem.
const sb = vi.hoisted(() => ({ extrato: [] as any[], toasts: [] as string[], consultas: [] as string[] }));
vi.mock('@/integrations/supabase/client', () => {
  const builder = () => {
    const q: any = {};
    for (const op of ['select', 'order', 'range', 'gte', 'lte', 'lt', 'in', 'or', 'is', 'gt', 'limit']) q[op] = () => q;
    q.eq = (c: string, v: string) => { sb.consultas.push(`${c}=${v}`); return q; };
    q.ilike = (c: string, v: string) => { sb.consultas.push(`${c}~${v}`); return q; };
    q.then = (ok: any, erro: any) => Promise.resolve({ data: sb.extrato.map(e => ({ id: e.id, dados: e })), error: null }).then(ok, erro);
    return q;
  };
  return { supabase: { from: () => builder(), auth: { getUser: async () => ({ data: { user: null } }) } } };
});
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x' }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: (m: string) => sb.toasts.push(`ok: ${m}`), error: (m: string) => sb.toasts.push(`erro: ${m}`), warning: (m: string) => sb.toasts.push(`aviso: ${m}`), info: () => {} } }));

import { paresSugeridos, procurarNoExtrato, vincularExtrato } from '@/lib/conciliacao-extrato';
import { AVISO_NAO_ENCONTRADO, AVISO_SEM_CONTA, verificarManualNoExtrato } from '@/lib/lancamento-manual';
import { useStore } from '@/lib/store';
import { NovoLancamentoDialog } from '@/components/pages/novo-lancamento-dialog';

// Lançamentos sintéticos (sem dados reais).
const CONTA = 'AÇAILÂNDIA / 21754-9';
const manual = (x: Record<string, unknown> = {}): Movimento => ({
  id: 'man-1', classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: 'Conta de energia da filial', formaPagamento: 'Boleto',
  banco: CONTA, centroCusto: '', competencia: '2026-11', filial: 'Filial - Açailândia', valor: 150, dataLancamento: '2026-11-20',
  dataVencimento: '2026-11-20', dataPagamento: '', status: 'pendente', origem: 'manual', empresaNome: 'RA', lote: 'MANUAL-1', ...x,
} as Movimento);
const ext = (x: Record<string, unknown> = {}): Movimento => ({
  id: 'ext-1', classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: '', item: 'PAGTO ELETRON COBRANCA 778899', formaPagamento: 'SAÍDA',
  banco: CONTA, centroCusto: '', competencia: '2026-11', filial: 'Filial - Açailândia', valor: 150, dataLancamento: '2026-11-18',
  dataVencimento: '2026-11-18', dataPagamento: '2026-11-18', status: 'pendente', origem: 'extrato', empresaNome: 'RA', lote: 'EXT-1', ...x,
} as Movimento);

beforeEach(() => { cleanup(); sb.extrato = []; sb.toasts = []; sb.consultas = []; Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 }); });

describe('procurarNoExtrato: mesma conta, valor e sentido, data no mês do vencimento', () => {
  it('acha; não acha com valor, sentido, conta ou mês diferente; ignora extrato já vinculado', () => {
    expect(procurarNoExtrato(manual(), [ext()])?.id).toBe('ext-1');
    expect(procurarNoExtrato(manual(), [ext({ valor: 151 })])).toBeUndefined();
    expect(procurarNoExtrato(manual(), [ext({ formaPagamento: 'ENTRADA' })])).toBeUndefined();
    expect(procurarNoExtrato(manual(), [ext({ banco: 'DOM ELISEU / 11111-1' })])).toBeUndefined();
    expect(procurarNoExtrato(manual(), [ext({ dataPagamento: '2026-12-02', dataLancamento: '2026-12-02' })])).toBeUndefined();
    expect(procurarNoExtrato(manual(), [ext({ vinculadoA: 'outro' })])).toBeUndefined();
  });

  it('verificarManualNoExtrato: sem conta não procura; com conta: encontrado / não encontrado', async () => {
    const nunca = vi.fn(async () => []);
    expect(await verificarManualNoExtrato(manual({ banco: '' }), nunca)).toBe('sem_conta');
    expect(nunca).not.toHaveBeenCalled();
    expect(await verificarManualNoExtrato(manual(), async () => [ext()])).toBe('encontrado');
    expect(await verificarManualNoExtrato(manual(), async () => [])).toBe('nao_encontrado');
  });
});

describe('Novo lançamento: aviso depois de salvar (nunca bloqueia)', () => {
  const PLANOS = [{ codigo: '2.7.1', nome: 'Energia', categoria: 'OUTRAS DESPESAS OPERACIONAIS', codigoCategoria: '2.7' }];
  const BANCOS = [{ id: 13, nome: CONTA, empresaNome: 'RA', filial: 'Filial - Açailândia', saldoInicial: 0 }];
  function salvar(conta: string) {
    const adicionados: Movimento[] = [];
    useStore.setState({ empresas: [{ id: 1, nome: 'RA' }] as any, bancos: BANCOS as any, planoDespesas: PLANOS as any, planoReceitas: [], empresaSelecionada: 'RA', addMovimentos: (m: Movimento[]) => adicionados.push(...m) } as any);
    render(<NovoLancamentoDialog tipo="despesa" onClose={() => {}} />);
    const sel = (rotulo: RegExp, valor: string) => fireEvent.change(screen.getByText(rotulo).closest('label')!.querySelector('select,textarea,input')!, { target: { value: valor } });
    fireEvent.change(screen.getByLabelText('Vencimento'), { target: { value: '2026-11-20' } });
    sel(/Filial da despesa/, 'Filial - Açailândia'); sel(/Classificação · Plano \*/, 'OUTRAS DESPESAS OPERACIONAIS\u0001Energia'); // campo único Classificação · Plano
    sel(/Descrição/, 'Conta de energia'); sel(/Forma de pagamento/, 'Boleto'); if (conta) sel(/Banco ou caixa/, conta); sel(/Valor \*/, '150,00');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar lançamento' }));
    return adicionados;
  }

  it('não encontrado no extrato: grava e avisa "Lançado manualmente e não encontrado no app"', async () => {
    const adicionados = salvar(CONTA);
    expect(adicionados).toHaveLength(1);                                          // gravou antes de verificar
    await waitFor(() => expect(sb.toasts).toContain(`aviso: ${AVISO_NAO_ENCONTRADO}.`));
    expect(sb.consultas).toEqual(expect.arrayContaining(['dados->>origem=extrato', `dados->>banco~${CONTA}`]));
  });

  it('encontrado no extrato: grava sem aviso', async () => {
    sb.extrato = [ext()];
    const adicionados = salvar(CONTA);
    expect(adicionados).toHaveLength(1);
    await waitFor(() => expect(sb.consultas.length).toBeGreaterThan(0));
    await new Promise(r => setTimeout(r, 0));
    expect(sb.toasts.filter(t => t.startsWith('aviso:'))).toEqual([]);
  });

  it('despesa sem conta: grava e avisa "não verificado, sem conta" (sem consultar o extrato)', async () => {
    const adicionados = salvar('');
    expect(adicionados).toHaveLength(1);
    await waitFor(() => expect(sb.toasts).toContain(`aviso: Despesa: ${AVISO_SEM_CONTA}.`));
    expect(sb.consultas).toEqual([]);
  });
});

describe('Conciliação: par com lançamento manual sem data de pagamento', () => {
  it('sugere o par mesmo sem o nome do histórico; não vai em lote; ao aprovar, o extrato fica vinculado ao manual', () => {
    const m = manual(); const e = ext();
    const pares = paresSugeridos([m, e]);
    expect(pares).toHaveLength(1);
    expect(pares[0]).toMatchObject({ extratoId: 'ext-1', internoId: 'man-1', tipo: 'sem_pagamento', unico: false });
    expect(pares[0].motivo).toMatch(/lançamento manual sem data de pagamento/);
    const { alteracoesInterno, alteracoesExtrato } = vincularExtrato(m, e);
    expect(alteracoesInterno).toMatchObject({ status: 'conciliado', conciliadoCom: 'ext-1', dataPagamento: '2026-11-18' });
    expect(alteracoesExtrato).toMatchObject({ vinculadoA: 'man-1', valor: 0 });          // não soma de novo
  });

  it('lançamento da planilha (não manual do app) sem data e sem o nome: continua sem par', () => {
    expect(paresSugeridos([manual({ lote: 'PLAN-x' }), ext()])).toEqual([]);
  });
});
