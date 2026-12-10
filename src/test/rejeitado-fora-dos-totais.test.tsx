import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

// Lançamento rejeitado: não é recebido/pago nem soma, mesmo com data de pagamento. Dados sintéticos.
const sb = vi.hoisted(() => ({ movimentos: [] as any[], db: new Map<string, { dados: any; updated_at: string }>(), gravacoes: 0, ouvir: null as null | (() => void) }));
vi.mock('@/integrations/supabase/client', () => {
  const lista: any = {};
  for (const op of ['select', 'eq', 'order', 'range', 'in', 'gte', 'lte', 'lt', 'or', 'is', 'limit', 'ilike', 'neq']) lista[op] = () => lista;
  lista.then = (ok: any, erro: any) => Promise.resolve({ data: [], error: null }).then(ok, erro);
  const movimentos = () => ({
    select: () => ({ eq: (_c: string, id: string) => ({ single: async () => { const r = sb.db.get(id); return r ? { data: { id, dados: r.dados, updated_at: r.updated_at }, error: null } : { data: null, error: { message: 'não achou' } }; } }) }),
    update: (linha: any) => ({ eq: (_c: string, id: string) => ({ eq: (_c2: string, versao: string) => ({ select: async () => {
      const r = sb.db.get(id);
      if (!r || r.updated_at !== versao) return { data: [], error: null };
      sb.gravacoes++;
      sb.db.set(id, { dados: JSON.parse(JSON.stringify(linha.dados)), updated_at: `v${sb.gravacoes}` });
      return { data: [{ id }], error: null };
    } }) }) }),
  });
  return { supabase: {
    from: (t: string) => (t === 'movimentos' ? { ...lista, ...movimentos() } : lista),
    rpc: async () => ({ data: true, error: null }),
    auth: { getUser: async () => ({ data: { user: { id: 'u1', email: 'ana@exemplo.test', user_metadata: { nome: 'Ana Teste' } } } }) },
    channel: () => ({ on: () => ({ subscribe: () => ({}) }) }), removeChannel: () => {},
  } };
});
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x', useNomeUsuario: () => 'Ana Teste' }));
vi.mock('@/hooks/use-periodo', async () => {
  const React = await import('react');
  return { useMovimentosDoPeriodo: () => {
    const [, set] = React.useState(0);
    React.useEffect(() => { sb.ouvir = () => set(x => x + 1); return () => { sb.ouvir = null; }; }, []);
    return { movimentos: sb.movimentos, carregando: false };
  } };
});
vi.mock('@/lib/admin.functions', async orig => ({ ...(await orig<any>()), importarDadosIniciais: vi.fn() }));
vi.mock('@tanstack/react-start', async orig => ({ ...(await orig<any>()), useServerFn: () => async () => ({}) }));

import { useStore } from '@/lib/store';
import { Receitas } from '@/components/pages/receitas';
import { foraDosTotais, lancamentoExecutado, montarLinhas, statusPrincipal } from '@/lib/aprovacoes';
import { alteracoesDaRejeicao, desfazerRejeicao, MSG_MOTIVO_REJEICAO, MSG_REJEITAR_CONCILIADO } from '@/lib/rejeicao';
import { podeReceber } from '@/lib/recebimento';
import { resumirMes } from '@/lib/resumo-mes';
import { agregar, saldoAntesDe, saldoConciliadoDaConta } from '@/lib/periodo';
import { saldoAtualCalculado } from '@/lib/utils';
import { resumoDiario } from '@/lib/calendar-utils';

(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const CONTA = 'BB TESTE / 12345-6';
let n = 0;
const rec = (x: Record<string, unknown> = {}): Movimento => ({
  id: `r${++n}`, classificacao: 'RECEITAS', planoContas: 'Pix', item: `Receita ${n}`, formaPagamento: 'Pix', banco: CONTA, centroCusto: '',
  competencia: '2026-11', filial: 'Filial - X', valor: 100, dataLancamento: '2026-11-10', dataVencimento: '2026-11-10', dataPagamento: '',
  status: 'pendente', origem: 'manual', empresaNome: 'ALFA', lote: 'MANUAL-1', ...x,
} as Movimento);
const extrato = (x: Record<string, unknown> = {}) => rec({ origem: 'extrato', formaPagamento: 'ENTRADA', lote: 'LOTE-1', dataPagamento: '2026-11-10', ...x });
const rejeitada = (x: Record<string, unknown> = {}) => rec({ status: 'rejeitado', dataPagamento: '2026-11-10', motivoRejeicao: 'Lançado em duplicidade', rejeitadoPor: 'Ana', rejeitadoEm: '2026-11-12T10:00:00Z', ...x });
const semear = (lista: Movimento[]) => { sb.movimentos = lista; sb.db.clear(); for (const m of lista) sb.db.set(String(m.id), { dados: { ...m }, updated_at: 'v0' }); };
const dadosDe = (id: string) => sb.db.get(id)!.dados;

beforeEach(() => {
  cleanup(); n = 0; sb.gravacoes = 0;
  useStore.setState({ mesAno: '2026-11', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [{ id: 1, nome: CONTA, tipo: 'banco', empresaNome: 'ALFA', saldoInicial: 0 }], empresas: [], planoDespesas: [], planoReceitas: [],
    aplicarMovimentos: (movs: Movimento[]) => { sb.movimentos = sb.movimentos.map(m => movs.find(x => String(x.id) === String(m.id)) ?? m); sb.ouvir?.(); } } as any);
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 });
  try { localStorage.clear(); } catch { /* */ }
});

describe('regra', () => {
  it('rejeitada com dataPagamento: não é executada, fora dos totais, status "Rejeitado", não pode receber', () => {
    const r = rejeitada();
    expect(lancamentoExecutado(r)).toBe(false);
    expect(foraDosTotais(r)).toBe(true);
    expect(statusPrincipal(r, [], '2026-11-15')).toEqual({ status: 'rejeitado', titulo: 'Rejeitado: Lançado em duplicidade (fora dos totais)' });
    expect(podeReceber(r)).toBe(false);
    expect(montarLinhas([r], [])).toEqual([]);
    expect(lancamentoExecutado(rec({ dataPagamento: '2026-11-10' }))).toBe(true);    // a regra de sempre continua
  });

  it('rejeitar grava status, motivo, quem e quando e mantém a data de pagamento; exige motivo; conciliado não', () => {
    const m = rec({ dataPagamento: '2026-11-10' });
    const campos = alteracoesDaRejeicao(m, '  valor errado  ', 'Ana', new Date('2026-11-12T10:00:00Z'));
    expect(campos).toEqual({ status: 'rejeitado', motivoRejeicao: 'valor errado', rejeitadoPor: 'Ana', rejeitadoEm: '2026-11-12T10:00:00.000Z' });
    expect({ ...m, ...campos }.dataPagamento).toBe('2026-11-10');
    expect(() => alteracoesDaRejeicao(m, ' ', 'Ana')).toThrow(MSG_MOTIVO_REJEICAO);
    expect(() => alteracoesDaRejeicao({ ...m, status: 'conciliado' }, 'x', 'Ana')).toThrow(MSG_REJEITAR_CONCILIADO);
  });

  it('desfazer a rejeição volta a pendente; com data de pagamento, volta a contar como recebida', () => {
    const volta = JSON.parse(JSON.stringify({ ...rejeitada(), ...desfazerRejeicao(rejeitada()) }));
    expect(volta.status).toBe('pendente');
    expect([volta.motivoRejeicao, volta.rejeitadoPor, volta.rejeitadoEm]).toEqual([undefined, undefined, undefined]);
    expect(lancamentoExecutado(volta)).toBe(true);
    expect(foraDosTotais(volta)).toBe(false);
    expect(() => desfazerRejeicao(rec())).toThrow('não está rejeitado');
  });

  it('resumo do mês (Visão Geral/Calendário): a rejeitada não soma em receitas nem conta no dia', () => {
    const r = resumirMes([rec({ id: 'ok', dataPagamento: '2026-11-10', valor: 100 }), rejeitada({ valor: 900 })], '2026-11', 'pagamento', 'pagamento');
    expect(r.dias.reduce((s, d) => s + d.receitas, 0)).toBe(100);
    expect(r.dias.reduce((s, d) => s + d.qtd, 0)).toBe(1);
    expect(r.classes.reduce((s, c) => s + c.total, 0)).toBe(100);
  });

  it('linha de extrato rejeitada não soma no saldo (agregados, saldo conciliado da conta e resumo diário)', () => {
    const conciliada = extrato({ id: 'e1', valor: 100, status: 'conciliado', conciliadoCom: 'X' });
    const ruim = extrato({ id: 'e2', valor: 5000, status: 'rejeitado', dataPagamento: '2026-11-09', dataLancamento: '2026-11-09' });
    const ags = agregar([conciliada, ruim]);
    expect(ags.reduce((s, a) => s + a.valorSaldo, 0)).toBe(100);
    expect(saldoAntesDe(ags, '2026-12-01', 'pagamento')).toBe(100);
    expect(saldoConciliadoDaConta({ nome: CONTA, saldoInicial: 0 }, ags).saldo).toBe(100);
    expect(saldoAtualCalculado({ nome: CONTA, saldoInicial: 0 }, [conciliada, ruim]).saldo).toBe(100);
    const { dias } = resumoDiario([conciliada, ruim], { dataInicial: '2026-11-01', dataFinal: '2026-11-30', saldoInicial: 0 });
    expect(dias.find(d => d.data === '2026-11-09')!.movimentos).toHaveLength(0);
    expect(dias.at(-1)!.acumulado).toBe(100);
  });
});

describe('tela Receitas', () => {
  const cartao = (rotulo: string) => within(document.querySelector('[data-cartoes]') as HTMLElement).getByText(rotulo).nextElementSibling!.textContent!.replace(/\s/g, ' ');
  const linha = (item: string) => [...document.querySelectorAll('tbody tr')].find(tr => tr.textContent!.includes(item)) as HTMLElement | undefined;
  const filtroStatus = () => screen.getAllByRole('combobox').find(s => [...(s as HTMLSelectElement).options].some(o => o.value === 'Rejeitadas')) as HTMLSelectElement;

  it('rejeitada com dataPagamento não aparece como recebida nem soma; só no filtro "Rejeitadas", com o rótulo', () => {
    semear([rec({ id: 'ok', item: 'Recebida OK', dataPagamento: '2026-11-10', valor: 100 }), rec({ id: 'prev', item: 'Prevista OK', valor: 40 }), rejeitada({ id: 'rej', item: 'Rejeitada X', valor: 900 })]);
    render(<Receitas />);
    expect(linha('Rejeitada X')).toBeUndefined();                               // fora de "Todos"
    expect(cartao('Recebidas/extrato')).toMatch(/R\$ 100,00/);
    expect(cartao('Previstas')).toMatch(/R\$ 40,00/);
    expect(cartao('Total do período')).toMatch(/R\$ 140,00/);
    fireEvent.change(filtroStatus(), { target: { value: 'Rejeitadas' } });
    expect(linha('Rejeitada X')!.querySelector('[data-status-rejeitada]')!.textContent).toBe('Rejeitada');
    expect(linha('Recebida OK')).toBeUndefined();
    expect(cartao('Recebidas/extrato')).toMatch(/R\$ 0,00/);                   // a rejeitada não soma nem no filtro
    expect(cartao('Total do período')).toMatch(/R\$ 0,00/);
    fireEvent.change(filtroStatus(), { target: { value: 'Recebidas' } });
    expect(linha('Rejeitada X')).toBeUndefined();
  });

  it('rejeitar pela linha (com motivo) grava status, motivo, quem e quando; desfazer volta a pendente', async () => {
    semear([rec({ id: 'r1', item: 'Mensalidade Y', dataPagamento: '2026-11-10', valor: 70 })]);
    render(<Receitas />);
    fireEvent.click(screen.getByRole('button', { name: 'Rejeitar Mensalidade Y' }));
    const dialogo = screen.getByRole('dialog', { name: 'Rejeitar' });
    expect((within(dialogo).getByRole('button', { name: 'Rejeitar' }) as HTMLButtonElement).disabled).toBe(true);   // motivo obrigatório
    fireEvent.change(within(dialogo).getByLabelText('Motivo da rejeição'), { target: { value: 'Cliente cancelou' } });
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Rejeitar' }));
    await waitFor(() => expect(dadosDe('r1').status).toBe('rejeitado'));
    expect(dadosDe('r1')).toMatchObject({ motivoRejeicao: 'Cliente cancelou', rejeitadoPor: 'Ana Teste', dataPagamento: '2026-11-10' });
    expect(dadosDe('r1').rejeitadoEm).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    await waitFor(() => expect(linha('Mensalidade Y')).toBeUndefined());       // saiu de "Todos"
    expect(cartao('Total do período')).toMatch(/R\$ 0,00/);
    fireEvent.change(filtroStatus(), { target: { value: 'Rejeitadas' } });
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer rejeição de Mensalidade Y' }));
    await waitFor(() => expect(dadosDe('r1').status).toBe('pendente'));
    expect(dadosDe('r1').motivoRejeicao).toBeUndefined();
    fireEvent.change(filtroStatus(), { target: { value: 'Todos' } });
    await waitFor(() => expect(linha('Mensalidade Y')!.textContent).toContain('Recebida'));
    expect(cartao('Recebidas/extrato')).toMatch(/R\$ 70,00/);
  });

  it('rejeitar selecionadas em lote: só os pendentes saem (um motivo); o parcial é pulado e avisado; a seleção é limpa', async () => {
    semear([
      rec({ id: 'a', item: 'Lote A', valor: 10 }),
      rec({ id: 'b', item: 'Lote B', dataPagamento: '2026-11-10', valor: 20 }),
      rec({ id: 'c', item: 'Lote C', status: 'parcial', valor: 30 }),
    ]);
    render(<Receitas />);
    for (const item of ['Lote A', 'Lote B', 'Lote C']) fireEvent.click(screen.getByRole('checkbox', { name: `Selecionar ${item}` }));
    fireEvent.click(screen.getByRole('button', { name: /^Rejeitar selecionadas \(3\)$/ }));
    const dialogo = screen.getByRole('dialog', { name: 'Rejeitar' });
    expect(within(dialogo).getByRole('heading').textContent).toBe('Rejeitar 2 lançamentos');
    expect(dialogo.querySelector('[data-ignorados]')!.textContent).toContain('1 ignorado(s)');
    fireEvent.change(within(dialogo).getByLabelText('Motivo da rejeição'), { target: { value: 'Lançado em duplicidade' } });
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Rejeitar' }));
    await waitFor(() => expect(dadosDe('a').status).toBe('rejeitado'));
    expect(dadosDe('a')).toMatchObject({ motivoRejeicao: 'Lançado em duplicidade', rejeitadoPor: 'Ana Teste' });
    expect(dadosDe('b').status).toBe('rejeitado');
    expect(dadosDe('b').dataPagamento).toBe('2026-11-10');                      // a data fica só no histórico
    expect(dadosDe('c').status).toBe('parcial');
    await waitFor(() => expect(screen.queryByRole('toolbar', { name: 'Ações nos selecionados' })).toBeNull());
  });
});
