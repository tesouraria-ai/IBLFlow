import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ContaBancaria, Movimento } from '@/lib/types';

// "Receber" em Receitas: efetiva a receita lançada à mão. Dados sintéticos.
const sb = vi.hoisted(() => ({ movimentos: [] as any[], db: new Map<string, { dados: any; updated_at: string }>(), gravacoes: 0, ouvir: null as null | (() => void) }));
vi.mock('@/integrations/supabase/client', () => {
  // Leitura/gravação de movimentos por id com versão (gravarPagamentoDoLote); o resto devolve vazio.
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
// Período da tela: a lista de sb.movimentos, atualizada pelo aplicarMovimentos (como o cache do app).
vi.mock('@/hooks/use-periodo', async () => {
  const React = await import('react');
  return { useMovimentosDoPeriodo: () => {
    const [, set] = React.useState(0);
    React.useEffect(() => { sb.ouvir = () => set(x => x + 1); return () => { sb.ouvir = null; }; }, []);
    return { movimentos: sb.movimentos, carregando: false };
  } };
});
vi.mock('@/hooks/use-decisoes-aprovacao', () => ({ useDecisoesAprovacao: () => [] }));
vi.mock('@/lib/admin.functions', async orig => ({ ...(await orig<any>()), importarDadosIniciais: vi.fn(), conciliarEmLote: vi.fn(), marcarConciliadoSemBanco: vi.fn() }));
vi.mock('@tanstack/react-start', async orig => ({ ...(await orig<any>()), useServerFn: () => async () => ({}) }));

import { useStore } from '@/lib/store';
import { Receitas } from '@/components/pages/receitas';
import { Conciliacao } from '@/components/pages/conciliacao';
import { alteracoesDeRecebimento, desfazerRecebimento, podeReceber, receberNoBanco, receberNoCaixa } from '@/lib/recebimento';
import { montarLinhas, statusPrincipal } from '@/lib/aprovacoes';
import { bloqueioDeData, msgDataPosterior, noLadoInterno, planejarConciliacao } from '@/lib/conciliacao-regras';

(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const CONTA = 'BB TESTE / 12345-6';
const BANCOS: ContaBancaria[] = [
  { id: 1, nome: CONTA, tipo: 'banco', empresaNome: 'ALFA', filial: 'Filial - X', saldoInicial: 0 },
  { id: 9, nome: 'Dinheiro', tipo: 'caixa', empresaNome: 'Todas', saldoInicial: 0 },
  { id: 20, nome: 'Ficha Sócio - Sócio A', tipo: 'ficha', empresaNome: 'ALFA', saldoInicial: 0 },
];
let n = 0;
const rec = (x: Record<string, unknown> = {}): Movimento => ({
  id: `r${++n}`, classificacao: 'RECEITAS', planoContas: 'Pix', item: `Receita ${n}`, formaPagamento: 'Pix', banco: '', centroCusto: '',
  competencia: '2026-11', filial: 'Filial - X', valor: 100, dataLancamento: '2026-11-10', dataVencimento: '2026-11-10', dataPagamento: '',
  status: 'pendente', origem: 'manual', empresaNome: 'ALFA', lote: 'MANUAL-1', ...x,
} as Movimento);
const extrato = (x: Record<string, unknown> = {}) => rec({ origem: 'extrato', formaPagamento: 'ENTRADA', banco: CONTA, lote: 'LOTE-1', ...x });
const AGORA = new Date('2026-11-12T15:00:00Z');
/** Grava no "banco" simulado e na lista da tela. */
const semear = (lista: Movimento[]) => { sb.movimentos = lista; sb.db.clear(); for (const m of lista) sb.db.set(String(m.id), { dados: { ...m }, updated_at: 'v0' }); };
const dadosDe = (id: string) => sb.db.get(id)!.dados;

beforeEach(() => {
  cleanup(); n = 0; sb.gravacoes = 0;
  useStore.setState({ mesAno: '2026-11', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: BANCOS, empresas: [], planoDespesas: [], planoReceitas: [],
    aplicarMovimentos: (movs: Movimento[]) => { sb.movimentos = sb.movimentos.map(m => movs.find(x => String(x.id) === String(m.id)) ?? m); sb.ouvir?.(); } } as any);
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 });
  try { localStorage.clear(); } catch { /* */ }
});

describe('regras do recebimento', () => {
  it('conta de banco: "Recebida" com data e conta, status pendente, fora da Aprovação de pagamentos', () => {
    const m = rec({ banco: CONTA });
    const r = { ...m, ...receberNoBanco(BANCOS[0], '2026-11-12', 'Ana', AGORA) } as Movimento;
    expect(r).toMatchObject({ banco: CONTA, dataPagamento: '2026-11-12', status: 'pendente', recebidoPor: 'Ana', recebidoEm: AGORA.toISOString() });
    expect((r as any).marcadoPagamento).toBeUndefined();
    expect(montarLinhas([r], [])).toEqual([]);
    expect(statusPrincipal(r, [], '2026-11-12').status).toBe('pago');
    expect(() => receberNoBanco(undefined, '2026-11-12', 'Ana')).toThrow('Selecione a conta bancária para receber.');
    expect(() => receberNoBanco(BANCOS[1], '2026-11-12', 'Ana')).toThrow('Caixa Dinheiro e ficha recebem direto, sem conta bancária.');
    expect(() => receberNoBanco(BANCOS[0], '12/11/2026', 'Ana')).toThrow('Informe uma data de recebimento válida.');
  });

  it('caixa Dinheiro (e ficha): recebida e conciliada na data, sem conta bancária', () => {
    const r = { ...rec({ banco: 'Dinheiro' }), ...receberNoCaixa('2026-11-08', 'Ana', AGORA) } as Movimento;
    expect(r).toMatchObject({ dataPagamento: '2026-11-08', status: 'conciliado', conciliadoPor: 'Ana', conciliacaoManual: true, recebidoPor: 'Ana' });
    expect(String((r as any).conciliadoCom)).toMatch(/^MANUAL-CAIXA-/);
    const lote = alteracoesDeRecebimento([rec({ id: 'd', banco: 'Dinheiro' }), rec({ id: 'f', banco: 'Ficha Sócio - Sócio A' }), rec({ id: 'b', banco: CONTA })],
      { data: '2026-11-08', conta: BANCOS[0], bancos: BANCOS, por: 'Ana', agora: AGORA });
    expect([lote.caixa, lote.banco]).toEqual([2, 1]);
    expect(lote.alteracoes.map(a => [a.id, a.campos.status ?? 'pendente'])).toEqual([['d', 'conciliado'], ['f', 'conciliado'], ['b', 'pendente']]);
  });

  it('linha do extrato, já recebida, conciliada ou cancelada: não pode receber (fica de fora do lote)', () => {
    expect(podeReceber(rec())).toBe(true);
    expect([extrato(), rec({ dataPagamento: '2026-11-01' }), rec({ status: 'conciliado' }), rec({ situacaoPagamento: 'cancelada' })].map(podeReceber)).toEqual([false, false, false, false]);
    const r = alteracoesDeRecebimento([extrato({ id: 'e' }), rec({ id: 'ok', banco: CONTA })], { data: '2026-11-12', conta: BANCOS[0], bancos: BANCOS, por: 'Ana' });
    expect(r.alteracoes.map(a => a.id)).toEqual(['ok']);
    expect(r.ignorados.map(m => m.id)).toEqual(['e']);
  });

  it('desfazer: volta a prevista (sem data e sem quem recebeu); conciliada não desfaz', () => {
    const recebida = { ...rec({ banco: CONTA }), ...receberNoBanco(BANCOS[0], '2026-11-12', 'Ana', AGORA) } as Movimento;
    const d = desfazerRecebimento(recebida, 'Ana');
    expect(d.ok).toBe(true);
    const volta = JSON.parse(JSON.stringify({ ...recebida, ...(d as any).alteracoes }));
    expect([volta.dataPagamento, volta.recebidoPor, volta.recebidoEm, volta.marcadoPagamento]).toEqual(['', undefined, undefined, undefined]);
    expect(podeReceber(volta)).toBe(true);
    const caixa = { ...rec({ banco: 'Dinheiro' }), ...receberNoCaixa('2026-11-08', 'Ana', AGORA) } as Movimento;
    expect(desfazerRecebimento(caixa, 'Ana')).toEqual({ ok: false, motivo: 'Já conciliado com o extrato: desfaça a conciliação antes.' });
  });
});

describe('tela Receitas', () => {
  const linha = (item: string) => [...document.querySelectorAll('tbody tr')].find(tr => tr.textContent!.includes(item)) as HTMLElement;

  it('"Receber" na linha: conta pré-selecionada, data editável; grava conta e data (pendente), fora da aprovação; desfazer volta a Prevista', async () => {
    semear([rec({ id: 'r-banco', item: 'Mensalidade Cliente A', banco: CONTA }), extrato({ id: 'r-ext', item: 'PIX RECEBIDO CLIENTE B - Pix' })]);
    render(<Receitas />);
    // linha do extrato: sem o botão
    expect(linha('PIX RECEBIDO CLIENTE B').querySelector('[data-receber]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Receber Mensalidade Cliente A' }));
    const dialogo = screen.getByRole('dialog', { name: 'Receber' });
    expect((within(dialogo).getByLabelText('Conta bancária do recebimento') as HTMLSelectElement).value).toBe('1');
    fireEvent.change(within(dialogo).getByLabelText('Data de recebimento'), { target: { value: '2026-11-05' } });   // data anterior
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Receber' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Receber' })).toBeNull());
    const gravado = dadosDe('r-banco');
    expect(gravado).toMatchObject({ banco: CONTA, dataPagamento: '2026-11-05', status: 'pendente', recebidoPor: 'Ana Teste' });
    expect(gravado.marcadoPagamento).toBeUndefined();
    expect(gravado.recebidoEm).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(linha('Mensalidade Cliente A').textContent).toContain('Recebida');
    // desfazer
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer recebimento de Mensalidade Cliente A' }));
    await waitFor(() => expect(dadosDe('r-banco').dataPagamento).toBe(''));
    expect(dadosDe('r-banco').recebidoPor).toBeUndefined();
    await waitFor(() => expect(linha('Mensalidade Cliente A').textContent).toContain('Prevista'));
  });

  it('caixa Dinheiro: o diálogo não pede conta; fica conciliada na data', async () => {
    semear([rec({ id: 'r-cx', item: 'Venda balcão', banco: 'Dinheiro' })]);
    render(<Receitas />);
    fireEvent.click(screen.getByRole('button', { name: 'Receber Venda balcão' }));
    const dialogo = screen.getByRole('dialog', { name: 'Receber' });
    expect(within(dialogo).queryByLabelText('Conta bancária do recebimento')).toBeNull();
    expect(dialogo.querySelector('[data-receber-caixa]')).toBeTruthy();
    fireEvent.change(within(dialogo).getByLabelText('Data de recebimento'), { target: { value: '2026-11-08' } });
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Receber' }));
    await waitFor(() => expect(dadosDe('r-cx')).toMatchObject({ dataPagamento: '2026-11-08', status: 'conciliado', conciliacaoManual: true }));
  });

  it('"Marcar como recebidas" na seleção: mesma data e conta para todas; a linha do extrato fica de fora', async () => {
    semear([rec({ id: 'a', item: 'Receita A', banco: CONTA }), rec({ id: 'b', item: 'Receita B' }), extrato({ id: 'e', item: 'PIX EXTRATO - Pix' })]);
    render(<Receitas />);
    fireEvent.click(screen.getByLabelText('Selecionar todos os visíveis'));
    fireEvent.click(within(screen.getByRole('toolbar', { name: 'Ações nos selecionados' })).getByRole('button', { name: /Marcar como recebidas/ }));
    const dialogo = screen.getByRole('dialog', { name: 'Receber' });
    expect(within(dialogo).getByText('Marcar 2 receitas como recebidas')).toBeTruthy();
    fireEvent.change(within(dialogo).getByLabelText('Data de recebimento'), { target: { value: '2026-11-11' } });
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Receber' }));
    await waitFor(() => expect(dadosDe('b').dataPagamento).toBe('2026-11-11'));
    expect([dadosDe('a').banco, dadosDe('b').banco, dadosDe('a').dataPagamento]).toEqual([CONTA, CONTA, '2026-11-11']);
    expect(dadosDe('e').dataPagamento).toBe('');                       // extrato não foi tocado
    expect(sb.gravacoes).toBe(2);
  });
});

describe('Conciliação: a receita recebida no lado interno', () => {
  const recebida = (data: string) => ({ ...rec({ id: 'r-conc', item: 'Mensalidade Cliente C', banco: CONTA, valor: 250 }), ...receberNoBanco(BANCOS[0], data, 'Ana', AGORA) }) as Movimento;
  const linhaBanco = (data: string) => extrato({ id: 'e-conc', item: 'PIX RECEBIDO CLIENTE C - Pix', valor: 250, dataLancamento: data, dataVencimento: data, dataPagamento: data });

  it('aparece no lado interno e concilia com a linha do extrato de mesma data ou posterior', () => {
    const r = recebida('2026-11-12');
    expect(noLadoInterno(r)).toBe(true);
    expect(noLadoInterno(rec())).toBe(false);                          // prevista (sem data) não aparece
    for (const data of ['2026-11-12', '2026-11-13']) {
      expect(bloqueioDeData([r], [linhaBanco(data)])).toBeNull();
      expect(planejarConciliacao({ banco: [linhaBanco(data)], internos: [r], isAdmin: false, usuario: { nome: 'Ana' } }).erros).toEqual([]);
    }
  });

  it('recebimento posterior à linha do extrato: bloqueio "posterior ao movimento bancário" e a conciliação não passa', () => {
    const r = recebida('2026-11-14');
    const msg = msgDataPosterior('2026-11-14', '2026-11-12');
    expect(msg).toContain('é posterior ao movimento bancário');
    expect(bloqueioDeData([r], [linhaBanco('2026-11-12')])?.mensagem).toBe(msg);
    expect(planejarConciliacao({ banco: [linhaBanco('2026-11-12')], internos: [r], isAdmin: false, usuario: { nome: 'Ana' } }).erros).toContain(msg);
  });

  it('tela: a recebida aparece no Lado Interno; marcar com uma linha anterior mostra o bloqueio', () => {
    sb.movimentos = [recebida('2026-11-14'), linhaBanco('2026-11-12')];
    render(<Conciliacao />);
    expect(screen.getByText(/Lançamentos do app · 1 pendentes/)).toBeTruthy();
    expect(screen.getAllByTitle('Mensalidade Cliente C')).toHaveLength(1);
    fireEvent.click(screen.getByLabelText('Marcar lançamento do banco'));
    fireEvent.click(screen.getByLabelText('Marcar lançamento interno'));
    expect(screen.getByText(/Data de pagamento \(14\/11\) é posterior ao movimento bancário \(12\/11\)/)).toBeTruthy();
  });

  it('receita com dataLancamento fora do mês (data de referência "lançamento") não aparece na Conciliação de novembro', () => {
    useStore.setState({ dataReferencia: 'lancamento' } as any);
    sb.movimentos = [
      { ...recebida('2026-11-12'), id: 'r-out', item: 'Receita de outubro', dataLancamento: '2026-10-28' },
      { ...recebida('2026-11-12'), id: 'r-nov', item: 'Receita de novembro' },
    ];
    render(<Conciliacao />);
    expect(screen.getByText(/Lançamentos do app · 1 pendentes/)).toBeTruthy();
    expect(screen.queryByTitle('Receita de outubro')).toBeNull();
    expect(screen.getByTitle('Receita de novembro')).toBeTruthy();
  });
});
