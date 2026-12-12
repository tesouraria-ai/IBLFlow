import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

// Filtros de Vencimento e Data de pagamento de Contas a Pagar (opção A): a lista segue esses filtros, não o mês do topo.
const sb = vi.hoisted(() => ({ movimentos: [] as any[], chaves: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => {
  const builder = () => { const q: any = {}; for (const op of ['select', 'order', 'gte', 'lt', 'lte', 'is', 'not', 'or', 'in', 'limit', 'range', 'eq']) q[op] = () => q; q.then = (ok: any, erro: any) => Promise.resolve({ data: [], error: null }).then(ok, erro); return q; };
  return { supabase: {
    from: () => builder(),
    rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'sem função' } }),
    auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { nome: 'Ana' } } } }) },
    channel: () => ({ on() { return this; }, subscribe() { return this; } }), removeChannel: () => {},
  } };
});
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x', useNomeUsuario: () => 'Ana' }));
vi.mock('@/hooks/use-can-aprovar', () => ({ useCanAprovar: () => true, consultarPodeAprovar: async () => true, PAPEIS_APROVACAO: ['admin', 'aprovador'] }));
vi.mock('@/hooks/use-perfil-acoes', () => ({ usePerfilAcoes: () => ({ perfil: 'admin', cargo: null }) }));
vi.mock('@/hooks/use-decisoes-aprovacao', () => ({ useDecisoesAprovacao: () => [] }));
vi.mock('@/hooks/use-periodo', async orig => ({ ...(await orig<typeof import('@/hooks/use-periodo')>()), useMovimentosDoPeriodo: () => ({ movimentos: [], carregando: false }) }));
vi.mock('@/hooks/use-lancamentos-filtro', () => ({ useLancamentosDoFiltro: (chave: unknown) => { sb.chaves.push(chave); return { movimentos: sb.movimentos, carregando: false }; } }));

import { useStore } from '@/lib/store';
import { ContasPagar } from '@/components/pages/contas-pagar';
import { guardarFiltrosContasPagar } from '@/lib/filtro-contas-pagar';

let n = 0;
const mov = (x: Record<string, unknown> = {}): Movimento => ({
  id: `p${++n}`, classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: `Item ${n}`, formaPagamento: 'Boleto',
  banco: 'BB 1234-5', centroCusto: '', competencia: '2026-12', filial: 'Filial - X', valor: 100,
  dataLancamento: '2026-11-01', dataVencimento: '2026-12-02', dataPagamento: '', status: 'pendente', origem: 'manual', empresaNome: 'ALFA', lote: 'MANUAL-1', ...x,
} as Movimento);
const ROTULO_CARTAO: Record<string, string> = { 'Vencido sem pagamento': 'Vencidos', 'Pago (não conciliado)': 'Pagos não conciliados' };
const cartao = (rotulo: string) => rotulo === 'Lançamentos exibidos'
  ? document.querySelector('[data-qtd-lancamentos]')!.textContent
  : document.querySelector(`[data-cartao-pagamento="${ROTULO_CARTAO[rotulo] ?? rotulo}"] .font-mono`)!.textContent;
// Pagamento agora são cartões (role=tab): clicar no cartão equivale ao antigo select.
const clicarPagamento = (valor: string) => fireEvent.click(screen.getByRole('tab', { name: new RegExp('^' + valor) }));
const tabSelecionada = () => document.querySelector('[role="tab"][aria-selected="true"]')!.getAttribute('data-cartao-pagamento');
const opcoesPagamento = () => [...document.querySelectorAll('[role="tab"]')].map(t => t.getAttribute('data-cartao-pagamento'));
const presente = (texto: string) => !!screen.queryByText(texto);
const vencimento = () => screen.getByLabelText('Período de vencimento') as HTMLSelectElement;
const pagamento = () => screen.getByLabelText('Período de pagamento') as HTMLSelectElement;
const opcao = (sel: HTMLSelectElement, valor: string) => sel.querySelector(`option[value="${valor}"]`) as HTMLOptionElement | null;

beforeEach(() => {
  cleanup(); n = 0; sb.chaves = [];
  // Brasília, 22h de 2 de dezembro de 2026 (01h UTC de 3 de dezembro): "hoje" tem de ser 2 de dezembro.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-03T01:00:00Z') });
  useStore.setState({ mesAno: '2026-12', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoDespesas: [], planoReceitas: [], empresas: [], resumos: {}, atividades: [] } as any);
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 });
  try { localStorage.clear(); } catch { /* */ }
  // Filtros lembrados na memória do módulo: começa sempre do padrão (Pagamento em Todos).
  guardarFiltrosContasPagar({ mes: '2026-12', dataInicial: '', dataFinal: '', status: 'Todos', situacao: 'todas', busca: '', opcaoPag: '', pagDe: '', pagAte: '', classificacoes: [], planos: [], ordem: null as any });
});

describe('abertura da tela', () => {
  it('Vencimento abre em "Mês atual" e Pagamento em "Sem filtro"', () => {
    sb.movimentos = [mov()];
    render(<ContasPagar />);
    expect(vencimento().value).toBe('mes');
    expect(pagamento().value).toBe('');
  });

  it('às 22h de Brasília "Hoje" é 2 de dezembro (não o dia UTC)', () => {
    sb.movimentos = [mov({ item: 'Vence 2 dez', dataVencimento: '2026-12-02' }), mov({ item: 'Vence 3 dez', dataVencimento: '2026-12-03' })];
    render(<ContasPagar />);
    fireEvent.change(vencimento(), { target: { value: 'hoje' } });
    expect(presente('Vence 2 dez')).toBe(true);
    expect(presente('Vence 3 dez')).toBe(false);
  });
});

describe('opções do Vencimento', () => {
  it('Ontem: só o vencimento de 1 de dezembro', () => {
    sb.movimentos = [mov({ item: 'Lança ontem', dataVencimento: '2026-12-01' }), mov({ item: 'Lança hoje', dataVencimento: '2026-12-02' })];
    render(<ContasPagar />);
    fireEvent.change(vencimento(), { target: { value: 'ontem' } });
    expect(presente('Lança ontem')).toBe(true);
    expect(presente('Lança hoje')).toBe(false);
  });

  it('Mês anterior: novembro inteiro (virada de ano não se aplica aqui, mas o mês de trás sim)', () => {
    sb.movimentos = [mov({ item: 'Nov fim', dataVencimento: '2026-11-30' }), mov({ item: 'Out', dataVencimento: '2026-10-31' }), mov({ item: 'Dez', dataVencimento: '2026-12-01' })];
    render(<ContasPagar />);
    fireEvent.change(vencimento(), { target: { value: 'mes_anterior' } });
    expect(presente('Nov fim')).toBe(true);
    expect(presente('Out')).toBe(false);
    expect(presente('Dez')).toBe(false);
  });

  it('Personalizado com virada de ano: 31/12 a 02/01 entra; 03/01 fica de fora', () => {
    sb.movimentos = [mov({ item: 'Fim do ano', dataVencimento: '2026-12-31' }), mov({ item: 'Ano novo', dataVencimento: '2027-01-02' }), mov({ item: 'Depois', dataVencimento: '2027-01-03' })];
    render(<ContasPagar />);
    fireEvent.change(vencimento(), { target: { value: 'personalizado' } });
    fireEvent.change(screen.getByLabelText('Vencimento de'), { target: { value: '2026-12-31' } });
    fireEvent.change(screen.getByLabelText('Vencimento até'), { target: { value: '2027-01-02' } });
    expect(presente('Fim do ano')).toBe(true);
    expect(presente('Ano novo')).toBe(true);
    expect(presente('Depois')).toBe(false);
  });

  it('Tudo: traz vencidos de meses anteriores e mostra o aviso', () => {
    sb.movimentos = [mov({ item: 'Vencido de outubro', valor: 300, dataVencimento: '2026-10-05' }), mov({ item: 'De dezembro', valor: 50, dataVencimento: '2026-12-20' })];
    render(<ContasPagar />);
    expect(presente('Vencido de outubro')).toBe(false);
    clicarPagamento('Em aberto');
    fireEvent.change(vencimento(), { target: { value: 'tudo' } });
    expect(presente('Vencido de outubro')).toBe(true);
    expect(presente('De dezembro')).toBe(true);
    expect(presente('Mostrando todos os vencimentos (sem limite de mês)')).toBe(true);
  });

  it('Tudo + vencidos: os cards somam exatamente o que a lista traz', () => {
    sb.movimentos = [
      mov({ item: 'Vencido out', valor: 300, dataVencimento: '2026-10-05' }),
      mov({ item: 'Vencido nov', valor: 40, dataVencimento: '2026-11-20' }),
      mov({ item: 'Futuro', valor: 999, dataVencimento: '2026-12-20' }),
    ];
    render(<ContasPagar />);
    clicarPagamento('Em aberto');
    fireEvent.change(vencimento(), { target: { value: 'tudo' } });
    expect(cartao('Vencido sem pagamento')).toMatch(/340,00/);
    expect(cartao('Lançamentos exibidos')).toBe('3');
  });
});

describe('Vencimento = Tudo depende do status', () => {
  it('com o Pagamento em Todos, "Tudo" fica desabilitado e a dica aparece', () => {
    render(<ContasPagar />);
    expect(opcao(vencimento(), 'tudo')!.disabled).toBe(true);
    expect(presente('Escolha Vencido ou Em aberto para ver todos os meses')).toBe(true);
  });
  it('com Vencidos ou Em aberto, "Tudo" fica habilitado e a dica some', () => {
    render(<ContasPagar />);
    clicarPagamento('Vencidos');
    expect(opcao(vencimento(), 'tudo')!.disabled).toBe(false);
    clicarPagamento('Em aberto');
    expect(opcao(vencimento(), 'tudo')!.disabled).toBe(false);
    expect(presente('Escolha Vencido ou Em aberto para ver todos os meses')).toBe(false);
  });
  it('trocar o status de Tudo para outro valor volta o Vencimento para Mês atual', () => {
    render(<ContasPagar />);
    clicarPagamento('Em aberto');
    fireEvent.change(vencimento(), { target: { value: 'tudo' } });
    expect(presente('Mostrando todos os vencimentos (sem limite de mês)')).toBe(true);
    clicarPagamento('A vencer');
    expect(vencimento().value).toBe('mes');
    expect(presente('Mostrando todos os vencimentos (sem limite de mês)')).toBe(false);
  });
  it('a consulta do Tudo leva o status ao servidor (só os não pagos)', () => {
    render(<ContasPagar />);
    clicarPagamento('Vencidos');
    fireEvent.change(vencimento(), { target: { value: 'tudo' } });
    expect(sb.chaves.at(-1)).toEqual({ campo: 'dataVencimento', tudo: true, naoPagos: true });
  });
  it('sem Vencido/Em aberto, a consulta não é de Tudo', () => {
    render(<ContasPagar />);
    clicarPagamento('Em aberto');
    fireEvent.change(vencimento(), { target: { value: 'tudo' } });
    clicarPagamento('Todos');
    expect(sb.chaves.at(-1)).toMatchObject({ campo: 'dataVencimento', tudo: false });
  });
});

describe('Data de pagamento', () => {
  it('não oferece Tudo', () => {
    render(<ContasPagar />);
    expect(opcao(pagamento(), 'tudo')).toBeNull();
    expect(opcao(pagamento(), 'personalizado')).not.toBeNull();
    expect(opcao(pagamento(), 'mes')).not.toBeNull();
  });
  it('Mês atual no pagamento busca pela data de pagamento', () => {
    render(<ContasPagar />);
    fireEvent.change(pagamento(), { target: { value: 'mes' } });
    expect(sb.chaves.at(-1)).toMatchObject({ campo: 'dataPagamento', de: '2026-12-01', ate: '2026-12-31' });
  });

  it('Ontem no pagamento: só quem pagou em 1 de dezembro', () => {
    sb.movimentos = [mov({ item: 'Pago ontem', dataVencimento: '2026-12-02', dataPagamento: '2026-12-01' }), mov({ item: 'Pago hoje', dataVencimento: '2026-12-02', dataPagamento: '2026-12-02' })];
    render(<ContasPagar />);
    fireEvent.change(pagamento(), { target: { value: 'ontem' } });
    expect(presente('Pago ontem')).toBe(true);
    expect(presente('Pago hoje')).toBe(false);
  });
});

describe('mês do topo e limpar filtros', () => {
  it('trocar o mês do topo põe o Vencimento em Personalizado com o primeiro e o último dia do mês', () => {
    sb.movimentos = [];
    render(<ContasPagar />);
    act(() => { useStore.setState({ mesAno: '2026-10' } as any); });
    expect(vencimento().value).toBe('personalizado');
    expect((screen.getByLabelText('Vencimento de') as HTMLInputElement).value).toBe('2026-10-01');
    expect((screen.getByLabelText('Vencimento até') as HTMLInputElement).value).toBe('2026-10-31');
  });

  it('Limpar filtros volta para Mês atual e Sem filtro', () => {
    sb.movimentos = [mov()];
    render(<ContasPagar />);
    clicarPagamento('Em aberto');
    fireEvent.change(vencimento(), { target: { value: 'tudo' } });
    fireEvent.change(pagamento(), { target: { value: 'ontem' } });
    fireEvent.click(screen.getByRole('button', { name: 'Limpar tudo' }));
    expect(vencimento().value).toBe('mes');
    expect(pagamento().value).toBe('');
    expect(tabSelecionada()).toBe('Todos');
  });
});
