import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

// Supabase simulado: cada tabela devolve as linhas preparadas (aprovacoes_pagamento = decisões).
const sb = vi.hoisted(() => ({ tabelas: {} as Record<string, any[]>, movimentos: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => {
  const builder = (t: string) => {
    const q: any = {};
    for (const op of ['select', 'eq', 'order', 'limit', 'range', 'is', 'or', 'gte', 'lt', 'lte', 'in', 'update', 'insert', 'upsert']) q[op] = () => q;
    q.then = (ok: any, erro: any) => Promise.resolve({ data: sb.tabelas[t] ?? [], error: null }).then(ok, erro);
    return q;
  };
  return { supabase: { from: (t: string) => builder(t), rpc: async () => ({ data: true, error: null }), auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { nome: 'Ana' } } } }) } } };
});
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x', useNomeUsuario: () => 'Ana' }));
vi.mock('@/hooks/use-can-aprovar', () => ({ useCanAprovar: () => true, consultarPodeAprovar: async () => true, PAPEIS_APROVACAO: ['admin', 'aprovador'] }));
vi.mock('@/hooks/use-perfil-acoes', () => ({ usePerfilAcoes: () => ({ perfil: 'admin', cargo: null }) }));
// Decisões pela leitura real (aprovacoes_pagamento simulada): a coluna Origem usa as mesmas decisões do Status.
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
vi.mock('@/hooks/use-lancamentos-filtro', async () => { const { completosDe } = await import('./completos-mock'); return { useLancamentosDoFiltro: () => ({ movimentos: sb.movimentos, carregando: false, completos: completosDe(() => sb.movimentos) }) }; });
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-15T12:00:00-03:00') });  // calendário de Brasília = mês dos fixtures
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));

import { ORIGEM_PELA_CONCILIACAO, origemDaAprovacao, SEM_APROVACAO } from '@/lib/aprovacoes';
import { vincularExtrato } from '@/lib/conciliacao-extrato';
import { diferencas } from '@/lib/auditoria';
import { csvRelatorio } from '@/lib/relatorio-csv';
import { useStore } from '@/lib/store';
import { ContasPagar } from '@/components/pages/contas-pagar';

(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

// Lançamentos sintéticos (sem dados reais).
let n = 0;
const mov = (x: Record<string, unknown> = {}): Movimento => ({
  id: `o${++n}`, classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: `Despesa ${n}`, formaPagamento: 'Boleto',
  banco: 'BB 1234-5', centroCusto: '', competencia: '2026-11', filial: 'Filial - X', valor: 100, dataLancamento: '2026-11-05',
  dataVencimento: '2026-11-05', dataPagamento: '2026-11-05', status: 'pendente', origem: 'manual', empresaNome: 'ALFA', lote: 'L', ...x,
} as Movimento);
const extrato = (x: Record<string, unknown> = {}) => mov({ origem: 'extrato', item: 'PAGTO BOLETO 123', formaPagamento: 'SAÍDA', ...x });
const AGORA = new Date('2026-11-08T10:00:00Z');

beforeEach(() => {
  cleanup(); n = 0; sb.tabelas = {}; sb.movimentos = [];
  useStore.setState({ mesAno: '2026-11', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoDespesas: [], planoReceitas: [] } as any);
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 2400 });
  try { localStorage.clear(); } catch { /* */ }
});

describe('Aprovação pela conciliação (vincularExtrato)', () => {
  it('despesa sem aprovação no app: grava a origem e a data; receita, enviada ao banco ou já marcada: não grava', () => {
    const r = vincularExtrato(mov(), extrato(), AGORA).alteracoesInterno as any;
    expect(r).toMatchObject({ status: 'conciliado', origemAprovacao: ORIGEM_PELA_CONCILIACAO, origemAprovacaoEm: AGORA.toISOString() });
    expect((vincularExtrato(mov({ classificacao: 'RECEITAS' }), extrato({ formaPagamento: 'ENTRADA' }), AGORA).alteracoesInterno as any).origemAprovacao).toBeUndefined();
    expect((vincularExtrato(mov({ marcadoPagamento: true }), extrato(), AGORA).alteracoesInterno as any).origemAprovacao).toBeUndefined();
    expect((vincularExtrato(mov({ origemAprovacao: ORIGEM_PELA_CONCILIACAO, origemAprovacaoEm: 'x' }), extrato(), AGORA).alteracoesInterno as any).origemAprovacaoEm).toBeUndefined();
    // o status continua "conciliado" (a origem não é status)
    expect(r.status).toBe('conciliado');
  });

  it('origemDaAprovacao: decisão do app vence; sem decisão, a origem da conciliação; sem nada, "Sem aprovação"', () => {
    const m = mov({ origemAprovacao: ORIGEM_PELA_CONCILIACAO });
    expect(origemDaAprovacao(String(m.id), [], m)).toBe(ORIGEM_PELA_CONCILIACAO);
    expect(origemDaAprovacao(String(m.id), [{ movimentoId: String(m.id), status: 'aprovado', usuarioNome: 'Caio', criadoEm: '2026-11-04T12:00:00Z' } as any], m)).toMatch(/^Aprovado por Caio/);
    expect(origemDaAprovacao('outro', [], mov())).toBe(SEM_APROVACAO);
  });

  it('auditoria e relatório: o campo aparece com o rótulo "Origem da aprovação" e no CSV', () => {
    const antes = mov(); const depois = { ...antes, ...vincularExtrato(antes, extrato(), AGORA).alteracoesInterno };
    const d = diferencas(antes as any, depois as any).find(x => x.campo === 'origemAprovacao')!;
    expect(d).toMatchObject({ rotulo: 'Origem da aprovação', de: null, para: ORIGEM_PELA_CONCILIACAO });
    const csv = csvRelatorio([depois], false, x => origemDaAprovacao(String(x.id), [], x));
    expect(csv.split('\n')[1].replace(/"/g, '').split(';').at(-1)).toBe(ORIGEM_PELA_CONCILIACAO);
  });
});

describe('Contas a Pagar: coluna "Origem da aprovação" antes de Ações', () => {
  it('posição da coluna e valores: decisão do app, aprovação pela conciliação e sem aprovação; não vira status', async () => {
    const aprovada = mov({ item: 'Aprovada no app' });
    const pelaConciliacao = mov({ item: 'Conciliada', status: 'conciliado', conciliadoCom: 'ext-1', origemAprovacao: ORIGEM_PELA_CONCILIACAO });
    const semNada = mov({ item: 'Sem nada', dataPagamento: '' });
    sb.movimentos = [aprovada, pelaConciliacao, semNada];
    sb.tabelas.aprovacoes_pagamento = [{ id: 1, movimento_id: String(aprovada.id), status: 'aprovado', usuario_nome: 'Caio', criado_em: '2026-11-04T12:00:00Z', motivo: null,
      fotografia: { valor: 100, dataVencimento: '2026-11-05', banco: 'BB 1234-5', dadosPagamento: '' } }];
    render(<ContasPagar />);
    const tabela = screen.getByRole('table', { name: 'Contas a pagar' });
    const cabecalhos = () => within(tabela).getAllByRole('columnheader').map(th => th.textContent?.trim());
    // Oculta por padrão; o seletor de Colunas mostra, logo antes de Ações (a Filial continua visível)
    expect(cabecalhos()).not.toContain('Origem da aprovação');
    expect(cabecalhos()).toContain('Filial');
    fireEvent.click(screen.getByRole('button', { name: /Colunas/ }));
    fireEvent.click(screen.getByLabelText('Mostrar Origem da aprovação'));
    const cab = cabecalhos();
    expect(cab.at(-1)).toBe('Ações');
    expect(cab.at(-2)).toBe('Origem da aprovação');
    const origem = (item: string) => screen.getByLabelText(`Selecionar ${item}`).closest('tr')!.querySelector('[data-origem-aprovacao]')!.textContent;
    await waitFor(() => expect(origem('Aprovada no app')).toMatch(/^Aprovado por Caio em 04\/11\/2026/));
    expect(origem('Conciliada')).toBe(ORIGEM_PELA_CONCILIACAO);
    expect(origem('Sem nada')).toBe(SEM_APROVACAO);
    // Não aparece como status
    const status = screen.getByLabelText('Selecionar Conciliada').closest('tr')!.querySelector('[data-status]')!.textContent;
    expect(status).not.toContain(ORIGEM_PELA_CONCILIACAO);
  });
});
