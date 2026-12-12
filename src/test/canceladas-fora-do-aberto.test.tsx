import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

// Banco simulado: a função resumo_mes_movimentos devolve o resumo do mês JÁ SEM as canceladas (como no banco desde a
// alteração de hoje). Registra qualquer consulta filtrada por situação (não deve haver: nada de consulta extra).
const sb = vi.hoisted(() => ({ movimentos: [] as any[], resumoSql: null as any, consultasPorSituacao: 0, chamadasResumo: 0 }));
vi.mock('@/integrations/supabase/client', () => {
  const builder = () => {
    const q: any = {};
    for (const op of ['select', 'order', 'gte', 'lt', 'lte', 'is', 'or', 'in', 'limit', 'range']) q[op] = () => q;
    q.eq = (c: string) => { if (c === 'dados->>situacaoPagamento') sb.consultasPorSituacao++; return q; };
    q.then = (ok: any, erro: any) => Promise.resolve({ data: sb.movimentos, count: sb.movimentos.length, error: null }).then(ok, erro);
    return q;
  };
  return { supabase: {
    from: () => builder(),
    rpc: async (f: string) => {
      if (f === 'resumo_mes_movimentos') { sb.chamadasResumo++; return { data: sb.resumoSql, error: null }; }
      return { data: null, error: { code: 'PGRST202', message: 'Could not find the function (sem função no banco simulado)' } };
    },
    auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { nome: 'Ana' } } } }) },
    channel: () => ({ on() { return this; }, subscribe() { return this; } }), removeChannel: () => {},
  } };
});
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x', useNomeUsuario: () => 'Ana' }));
vi.mock('@/hooks/use-can-aprovar', () => ({ useCanAprovar: () => true, consultarPodeAprovar: async () => true, PAPEIS_APROVACAO: ['admin', 'aprovador'] }));
vi.mock('@/hooks/use-perfil-acoes', () => ({ usePerfilAcoes: () => ({ perfil: 'admin', cargo: null }) }));
vi.mock('@/hooks/use-decisoes-aprovacao', () => ({ useDecisoesAprovacao: () => [] }));
// Contas a Pagar lê a lista do mês direto; a Visão Geral usa o resumo de verdade (store.carregarResumo).
vi.mock('@/hooks/use-periodo', async orig => ({ ...(await orig<typeof import('@/hooks/use-periodo')>()), useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
vi.mock('@/hooks/use-lancamentos-filtro', async () => { const { completosDe } = await import('./completos-mock'); return { useLancamentosDoFiltro: () => ({ movimentos: sb.movimentos, carregando: false, completos: completosDe(() => sb.movimentos) }) }; });
// Lançamentos sem pagamento do mês (desconto dos totais pagos): a lista do banco, COM as canceladas. Transferências e
// receitas fora não são o assunto deste teste.
vi.mock('@/lib/resumo-mes', async orig => ({ ...(await orig<typeof import('@/lib/resumo-mes')>()), carregarTransferenciasDoMes: async () => [], carregarEmAbertoDoMes: async () => sb.movimentos.filter((m: any) => !m.dataPagamento), carregarReceitasForaDoMes: async () => [] }));
vi.mock('@/components/card-orcamento', () => ({ CardOrcamento: () => null }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));

import { passaFiltroStatus, statusPrincipal } from '@/lib/aprovacoes';
import { passaFiltroSituacao } from '@/lib/situacao-pagamento';
import { canceladaForaDosTotais, resumirMes, resumoSoPagos, type ResumoMes } from '@/lib/resumo-mes';
import { useStore } from '@/lib/store';
import { ContasPagar } from '@/components/pages/contas-pagar';
import { VisaoGeral } from '@/components/pages/visao-geral';
import { escolherVenc, valorVenc, radioVenc, escolherSit, valorSit, radioSit } from './radios-filtros-contas-pagar';

(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

// Lançamentos sintéticos (sem dados reais). "Hoje" = 07/11/2026.
const HOJE = '2026-11-07';
/** Valor exato em reais ("R$ 180,00" não casa com "R$ 1.180,00"). */
const reais = (v: string) => new RegExp(`R\\$\\s${v.replace('.', '\\.')}$`);
let n = 0;
const mov = (x: Record<string, unknown> = {}): Movimento => ({
  id: `c${++n}`, classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: `Despesa ${n}`, formaPagamento: 'Boleto',
  banco: 'BB 1234-5', centroCusto: '', competencia: '2026-11', filial: 'Filial - X', valor: 100, dataLancamento: '2026-11-01',
  dataVencimento: '2026-11-03', dataPagamento: '', status: 'pendente', origem: 'manual', empresaNome: 'ALFA', lote: 'MANUAL-1', ...x,
} as Movimento);
/** Vencida 100, a vencer hoje 30, próxima 50, paga 70; canceladas: vencida 500, hoje 300, próxima 200. */
const cenario = () => ({
  vencida: mov({ item: 'Vencida', valor: 100 }),
  hoje: mov({ item: 'Vence hoje', valor: 30, dataVencimento: HOJE }),
  proxima: mov({ item: 'Próxima', valor: 50, dataVencimento: '2026-11-10' }),
  paga: mov({ item: 'Paga', valor: 70, dataPagamento: '2026-11-05' }),
  cVencida: mov({ item: 'Cancelada vencida', valor: 500, situacaoPagamento: 'cancelada' }),
  cHoje: mov({ item: 'Cancelada hoje', valor: 300, dataVencimento: HOJE, situacaoPagamento: 'cancelada' }),
  cProxima: mov({ item: 'Cancelada próxima', valor: 200, dataVencimento: '2026-11-10', situacaoPagamento: 'cancelada' }),
});

/** Resumo no formato devolvido pela função do banco (snake_case), a partir do resumo calculado. */
const paraSql = (r: ResumoMes) => {
  const conta = (x: any) => ({ banco: x.banco, empresa_nome: x.empresaNome, filial: x.filial });
  return {
    dias: r.dias.map(d => ({ ...conta(d), dia: d.dia, receitas: d.receitas, despesas: d.despesas, qtd: d.qtd, conciliados: d.conciliados, divergentes: d.divergentes, pendentes: d.pendentes, outro_mes: d.outroMes, receitas_abertas: d.receitasAbertas, despesas_abertas: d.despesasAbertas, qtd_abertos: d.qtdAbertos })),
    classes: r.classes.map(c => ({ ...conta(c), receita: c.receita, classificacao: c.classificacao, plano: c.plano, total: c.total, qtd: c.qtd, outro_mes: c.outroMes })),
    candidatos: [], abertas: r.abertas.map(a => ({ ...conta(a), vencimento: a.vencimento, total: a.total, qtd: a.qtd })),
  };
};

beforeEach(() => {
  cleanup(); n = 0;
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 10, 7, 12, 0, 0) });
  sb.consultasPorSituacao = 0; sb.chamadasResumo = 0; sb.resumoSql = null;
  useStore.setState({ mesAno: '2026-11', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoDespesas: [], resumos: {}, atividades: [] } as any);
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 });
  try { localStorage.clear(); } catch { /* */ }
});
afterEach(() => { vi.useRealTimers(); });

describe('regra: cancelada não é despesa em aberto', () => {
  it('filtros Pagamento: fora de Vencidos, A vencer e Em aberto; aparece na Situação Cancelada; coluna Status "Cancelado"', () => {
    const c = cenario();
    for (const f of ['Vencidos', 'A vencer', 'Em aberto']) {
      expect(passaFiltroStatus(c.cVencida, f, [], HOJE)).toBe(false);
      expect(passaFiltroStatus(c.cProxima, f, [], HOJE)).toBe(false);
    }
    expect(passaFiltroSituacao(c.cVencida, 'cancelada', [], HOJE)).toBe(true);
    expect(passaFiltroSituacao(c.vencida, 'cancelada', [], HOJE)).toBe(false);
    expect(passaFiltroStatus(c.vencida, 'Em aberto', [], HOJE)).toBe(true);
    expect(passaFiltroStatus(c.proxima, 'A vencer', [], HOJE)).toBe(true);
    expect(statusPrincipal(c.cProxima, [], HOJE).status).toBe('cancelado');
  });

  it('resumo local (sem a função do banco) usa a mesma regra: toda cancelada fica fora, paga ou não', () => {
    const c = cenario();
    expect(resumirMes(Object.values(c), '2026-11', 'pagamento', 'pagamento')).toEqual(resumirMes([c.vencida, c.hoje, c.proxima, c.paga], '2026-11', 'pagamento', 'pagamento'));
    const canceladaPaga = mov({ valor: 40, dataPagamento: '2026-11-05', situacaoPagamento: 'cancelada' });
    expect(canceladaForaDosTotais(canceladaPaga)).toBe(true);
    expect(canceladaForaDosTotais(c.paga)).toBe(false);
    const r = resumirMes([canceladaPaga, c.paga], '2026-11', 'pagamento', 'pagamento');
    expect(r.classes.reduce((t, x) => t + x.total, 0)).toBe(70);                           // só a paga não cancelada
    expect(r.dias.reduce((t, d) => t + d.qtd, 0)).toBe(1);
  });

  it('desconto dos lançamentos sem pagamento não desconta de novo as canceladas (resumo já vem sem elas)', () => {
    const c = cenario();
    const semCanceladas = resumirMes([c.vencida, c.hoje, c.proxima, c.paga], '2026-11', 'pagamento', 'pagamento');
    const emAberto = Object.values(c).filter(m => !m.dataPagamento);                  // inclui as 3 canceladas
    const pagos = resumoSoPagos(semCanceladas, emAberto)!;
    expect(pagos.classes.reduce((t, x) => t + x.total, 0)).toBe(70);                     // só a paga (não 0)
    expect(pagos).toEqual(resumoSoPagos(semCanceladas, emAberto.filter(m => !canceladaForaDosTotais(m))));
  });
});

describe('Contas a Pagar: cancelada fora dos totais de aberto', () => {
  const ROTULO_CARTAO: Record<string, string> = { 'Vencido sem pagamento': 'Vencidos', 'Pago (não conciliado)': 'Pagos não conciliados' };
  const cartao = (rotulo: string) => rotulo === 'Lançamentos exibidos'
    ? document.querySelector('[data-qtd-lancamentos]')!.textContent
    : document.querySelector(`[data-cartao-pagamento="${ROTULO_CARTAO[rotulo] ?? rotulo}"] .font-mono`)!.textContent;
  const clicarPagamento = (valor: string) => fireEvent.click(screen.getByRole('tab', { name: new RegExp('^' + valor) }));
  const tabSelecionada = () => document.querySelector('[role="tab"][aria-selected="true"]')!.getAttribute('data-cartao-pagamento');
  const opcoesPagamento = () => [...document.querySelectorAll('[role="tab"]')].map(t => t.getAttribute('data-cartao-pagamento'));
  const linhas = () => [...screen.getByRole('table', { name: 'Contas a pagar' }).querySelectorAll('tbody tr')].map(tr => tr.querySelector('[data-descricao]')?.textContent).filter(Boolean);

  it('cards Vencido sem pagamento, Em aberto e Lançamentos exibidos ignoram canceladas; elas continuam na lista como "Cancelado"', () => {
    sb.movimentos = Object.values(cenario());
    render(<ContasPagar />);
    expect(cartao('Vencido sem pagamento')).toMatch(reais('100,00'));            // só a vencida (sem os 500 cancelados)
    expect(cartao('Em aberto')).toMatch(reais('180,00'));                        // 100 + 30 + 50 (sem 500 + 300 + 200)
    expect(cartao('Lançamentos exibidos')).toBe('4');                     // vencida, hoje, próxima, paga
    expect(linhas()).toHaveLength(7);                                     // canceladas continuam visíveis
    const status = (item: string) => screen.getByLabelText(`Selecionar ${item}`).closest('tr')!.querySelector('[data-status]')!;
    expect(status('Cancelada vencida').getAttribute('data-status')).toBe('cancelado');
    expect(status('Cancelada vencida').textContent).toBe('Cancelado');
  });

  it('filtros Pagamento: Em aberto e Vencidos sem canceladas; Situação Cancelada mostra só elas', () => {
    sb.movimentos = Object.values(cenario());
    render(<ContasPagar />);
    expect(opcoesPagamento()).not.toContain('Cancelada');
    clicarPagamento('Em aberto');
    expect(linhas().sort()).toEqual(['Próxima', 'Vence hoje', 'Vencida']);
    expect(cartao('Em aberto')).toMatch(reais('180,00'));
    clicarPagamento('Vencidos');
    expect(linhas()).toEqual(['Vencida']);
    clicarPagamento('A vencer');
    expect(linhas().sort()).toEqual(['Próxima', 'Vence hoje']);
    clicarPagamento('Todos');
    escolherSit('cancelada');
    expect(linhas().sort()).toEqual(['Cancelada hoje', 'Cancelada próxima', 'Cancelada vencida']);
    expect(cartao('Lançamentos exibidos')).toBe('3');
    expect(cartao('Em aberto')).toMatch(reais('0,00'));
    expect(cartao('Vencido sem pagamento')).toMatch(reais('0,00'));
  });
});

describe('Visão Geral: cancelada fora dos alertas', () => {
  const card = (titulo: string) => {
    const caixa = [...document.querySelectorAll('span')].find(s => s.textContent === titulo)!.closest('div.rounded-xl')!;
    return [...caixa.querySelectorAll('p')].map(p => p.textContent).join(' | ');
  };

  it('resumo da função do banco (já sem canceladas): Vencidos com uma cancelada no mês não é descontado de novo', async () => {
    const c = cenario();
    sb.movimentos = Object.values(c);
    // A função do banco já tirou as canceladas: Vencidos 100, Vence hoje 30, Próximos 50, paga 70.
    sb.resumoSql = paraSql(resumirMes([c.vencida, c.hoje, c.proxima, c.paga], '2026-11', 'pagamento', 'pagamento'));
    render(<VisaoGeral onNavigate={() => {}} />);
    // A cancelada vencida (500) está na mesma conta e no mesmo vencimento da vencida: um segundo desconto zeraria o card.
    await waitFor(() => expect(card('Vencidos')).toMatch(/^R\$\s100,00 \| 1 lançamentos$/));
    expect(card('Vencem hoje')).toMatch(/^R\$\s30,00 \| 1 lançamentos$/);
    expect(card('Próximos 7 dias')).toMatch(/^R\$\s50,00 \| 1 previstos$/);
    // O resumo do store é o da função, sem ajuste; nenhuma consulta extra de canceladas.
    expect(sb.chamadasResumo).toBe(1);
    expect(sb.consultasPorSituacao).toBe(0);
    const resumo = Object.values(useStore.getState().resumos)[0]!.resumo!;
    expect(resumo.abertas.reduce((t, a) => t + a.total, 0)).toBe(180);
    // Despesas (só pagas): a lista sem pagamento traz as canceladas, mas elas não são descontadas do resumo.
    await waitFor(() => expect(document.querySelector('[data-card-total="Despesas"] p')!.textContent).toMatch(/^R\$\s70,00$/));
  });
});
