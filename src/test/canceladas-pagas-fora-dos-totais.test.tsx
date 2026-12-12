import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

// Supabase simulado (sem dados reais): tabelas vazias; listas do mês vêm do hook simulado.
const sb = vi.hoisted(() => ({ movimentos: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => {
  const q: any = {};
  for (const op of ['select', 'eq', 'order', 'limit', 'range', 'is', 'or', 'gte', 'lt', 'lte', 'in', 'ilike']) q[op] = () => q;
  q.then = (ok: any, erro: any) => Promise.resolve({ data: [], error: null }).then(ok, erro);
  return { supabase: { from: () => q, rpc: async () => ({ data: true, error: null }), auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { nome: 'Ana' } } } }) } } };
});
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x', useNomeUsuario: () => 'Ana' }));
vi.mock('@/hooks/use-can-aprovar', () => ({ useCanAprovar: () => true, consultarPodeAprovar: async () => true, PAPEIS_APROVACAO: ['admin', 'aprovador'] }));
vi.mock('@/hooks/use-perfil-acoes', () => ({ usePerfilAcoes: () => ({ perfil: 'admin', cargo: null }) }));
vi.mock('@/hooks/use-decisoes-aprovacao', () => ({ useDecisoesAprovacao: () => [] }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
vi.mock('@/hooks/use-lancamentos-filtro', async () => { const { completosDe } = await import('./completos-mock'); return { useLancamentosDoFiltro: () => ({ movimentos: sb.movimentos, carregando: false, completos: completosDe(() => sb.movimentos) }) }; });
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-15T12:00:00-03:00') });  // calendário de Brasília = mês dos fixtures
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));

import { useStore } from '@/lib/store';
import { executadoDoMes } from '@/lib/orcamento';
import { formatCurrency } from '@/lib/utils';
import { ContasPagar } from '@/components/pages/contas-pagar';
import { Receitas } from '@/components/pages/receitas';
import { Relatorios } from '@/components/pages/relatorios';
import { escolherVenc, valorVenc, radioVenc, escolherSit, valorSit, radioSit } from './radios-filtros-contas-pagar';

(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

let n = 0;
const mov = (x: Record<string, unknown> = {}): Movimento => ({
  id: `k${++n}`, classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: `Despesa ${n}`, formaPagamento: 'Boleto',
  banco: 'BB 1234-5', centroCusto: '', competencia: '2026-11', filial: 'Filial - X', valor: 100, dataLancamento: '2026-11-05',
  dataVencimento: '2026-11-05', dataPagamento: '2026-11-05', status: 'pendente', origem: 'manual', empresaNome: 'ALFA', lote: 'L', ...x,
} as Movimento);
// Cartões de status de Receitas: rótulo e valor são spans irmãos dentro de [data-cartoes].
const cartao = (rotulo: string) => [...document.querySelectorAll('[data-cartoes] span')].find(p => p.textContent === rotulo)!.nextElementSibling!.textContent;
const ROTULO_CARTAO: Record<string, string> = { 'Vencido sem pagamento': 'Vencidos', 'Pago (não conciliado)': 'Pagos não conciliados' };
const cartaoPagar = (rotulo: string) => rotulo === 'Lançamentos exibidos'
  ? document.querySelector('[data-qtd-lancamentos]')!.textContent
  : document.querySelector(`[data-cartao-pagamento="${ROTULO_CARTAO[rotulo] ?? rotulo}"] .font-mono`)!.textContent;
// Pagamento agora são cartões (role=tab): clicar no cartão equivale ao antigo select.
const clicarPagamento = (valor: string) => fireEvent.click(screen.getByRole('tab', { name: new RegExp('^' + valor) }));
const metrica = (rotulo: string) => [...document.querySelectorAll('p')].find(p => p.textContent === rotulo)!.nextElementSibling!.textContent;

beforeEach(() => {
  cleanup(); n = 0;
  vi.useRealTimers();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-15T12:00:00-03:00') });;
  useStore.setState({ mesAno: '2026-11', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoDespesas: [], planoReceitas: [], empresas: [] } as any);
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 });
  try { localStorage.clear(); } catch { /* */ }
});

describe('Canceladas pagas fora de todos os totais', () => {
  it('Contas a Pagar: REPASSES ( D ) conciliado fica fora do card Conciliado, mas continua na lista e no rodapé', () => {
    sb.movimentos = [
      mov({ item: 'Conciliada', valor: 40, status: 'conciliado', conciliadoCom: 'ext-1' }),
      mov({ item: 'Repasse conciliado', valor: 700, classificacao: 'REPASSES ( D )', planoContas: 'Repasse', status: 'conciliado', conciliadoCom: 'ext-3' }),
    ];
    render(<ContasPagar />);
    expect(cartaoPagar('Conciliado')).toBe(formatCurrency(40));
    expect(screen.getByLabelText('Selecionar Repasse conciliado')).toBeTruthy();
    expect(document.querySelector('tfoot [data-total]')!.textContent).toBe(formatCurrency(740));
  });

  it('Contas a Pagar: Conciliado, Pago (não conciliado), Lançamentos exibidos e rodapé sem canceladas; com o filtro Cancelada, contam', () => {
    sb.movimentos = [
      mov({ item: 'Paga', valor: 100 }),
      mov({ item: 'Paga cancelada', valor: 500, situacaoPagamento: 'cancelada' }),
      mov({ item: 'Conciliada', valor: 40, status: 'conciliado', conciliadoCom: 'ext-1' }),
      mov({ item: 'Conciliada cancelada', valor: 900, status: 'conciliado', conciliadoCom: 'ext-2', situacaoPagamento: 'cancelada' }),
    ];
    render(<ContasPagar />);
    expect(cartaoPagar('Pago (não conciliado)')).toBe(formatCurrency(100));
    expect(cartaoPagar('Conciliado')).toBe(formatCurrency(40));
    expect(cartaoPagar('Lançamentos exibidos')).toBe('2');
    const rodape = document.querySelector('tfoot')!;
    expect(rodape.querySelector('[data-total]')!.textContent).toBe(formatCurrency(140));
    expect(rodape.textContent).toContain('Total dos 2 lançamentos filtrados (sem canceladas)');
    // as canceladas continuam na lista
    expect(screen.getByLabelText('Selecionar Paga cancelada')).toBeTruthy();
    // filtro Situação "Cancelada" (canceladas não pagas): é a lista delas, então contam no total e no rodapé
    cleanup();
    sb.movimentos = [...sb.movimentos, mov({ item: 'Aberta cancelada', valor: 30, dataPagamento: '', situacaoPagamento: 'cancelada' })];
    render(<ContasPagar />);
    escolherSit('cancelada');
    expect(cartaoPagar('Lançamentos exibidos')).toBe('1');
    expect(document.querySelector('tfoot [data-total]')!.textContent).toBe(formatCurrency(30));
    expect(document.querySelector('tfoot')!.textContent).toContain('Total dos 1 lançamentos filtrados');
  });

  it('Relatórios: entradas, saídas e saldo sem canceladas pagas', () => {
    sb.movimentos = [
      mov({ item: 'Saída', valor: 100 }),
      mov({ item: 'Saída cancelada', valor: 500, situacaoPagamento: 'cancelada' }),
      mov({ item: 'Entrada', classificacao: 'RECEITAS', planoContas: 'Pix', valor: 300 }),
      mov({ item: 'Entrada cancelada', classificacao: 'RECEITAS', planoContas: 'Pix', valor: 700, situacaoPagamento: 'cancelada' }),
    ];
    render(<Relatorios />);
    expect(metrica('Entradas')).toBe(formatCurrency(300));
    expect(metrica('Saídas')).toBe(formatCurrency(100));
    expect(metrica('Saldo')).toBe(formatCurrency(200));
  });

  it('Receitas: "Recebidas/extrato" e o total sem canceladas pagas', () => {
    sb.movimentos = [
      mov({ item: 'Recebida', classificacao: 'RECEITAS', planoContas: 'Pix', valor: 300 }),
      mov({ item: 'Recebida cancelada', classificacao: 'RECEITAS', planoContas: 'Pix', valor: 700, situacaoPagamento: 'cancelada' }),
    ];
    render(<Receitas />);
    expect(cartao('Recebidas')).toBe(formatCurrency(300));
    expect(cartao('Todas')).toBe(formatCurrency(300));
  });

  it('Orçamento: executado sem canceladas pagas', () => {
    const lista = [mov({ valor: 100 }), mov({ valor: 500, situacaoPagamento: 'cancelada' })];
    const ex = executadoDoMes(lista, '2026-11', 'caixa');
    expect([...ex.values()].reduce((t, e) => t + e.valor, 0)).toBe(100);
  });
});
