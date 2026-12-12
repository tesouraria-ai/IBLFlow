import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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
import { escolherVenc } from './radios-filtros-contas-pagar';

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
const opcao = (sel: HTMLSelectElement, valor: string) => sel.querySelector(`option[value="${valor}"]`) as HTMLOptionElement | null;
const pagamento = () => screen.getByLabelText('Período de pagamento') as HTMLSelectElement;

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


describe('painel de filtros de Contas a Pagar (correção do clique fora)', () => {
  it('Mais filtros: abre um SelectBusca dentro do painel e escolhe uma opção sem fechar o painel', () => {
    sb.movimentos = [mov({ item: 'Item X', competencia: '2026-12' }), mov({ item: 'Item Y', competencia: '2026-11' })];
    render(<ContasPagar />);
    fireEvent.click(screen.getByRole('button', { name: /^Mais filtros/ }));
    const painel = document.querySelector('[aria-label="Opções: Mais filtros"]') as HTMLElement;
    expect(painel.hidden).toBe(false);
    const select = painel.querySelector('select[aria-label="Competência"]') as HTMLSelectElement;
    fireEvent.mouseDown(select);                       // abre a lista do SelectBusca (Popover em portal, fora do painel)
    const opcao = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(o => o.textContent === '11/2026')!;
    fireEvent.mouseDown(opcao);                        // clique na lista: não conta como clique fora do painel
    fireEvent.click(opcao);
    expect(painel.hidden).toBe(false);
    expect(screen.queryByText('Item X')).toBeNull();
    expect(screen.getByText('Item Y')).toBeTruthy();
  });

  it('Vencimento: "Mês anterior" aplica e fecha o painel', () => {
    sb.movimentos = [mov({ item: 'Venc nov', dataVencimento: '2026-11-15' }), mov({ item: 'Venc dez', dataVencimento: '2026-12-02' })];
    render(<ContasPagar />);
    escolherVenc('mes_anterior');
    expect(screen.getByText('Venc nov')).toBeTruthy();
    expect(screen.queryByText('Venc dez')).toBeNull();
    expect((document.querySelector('[aria-label="Opções: Vencimento"]') as HTMLElement).hidden).toBe(true);
  });

  it('Vencimento: "Personalizado" mantém o painel aberto com as datas, até "Aplicar"', () => {
    sb.movimentos = [mov({ item: 'Venc dez', dataVencimento: '2026-12-02' })];
    render(<ContasPagar />);
    escolherVenc('personalizado');
    const painel = document.querySelector('[aria-label="Opções: Vencimento"]') as HTMLElement;
    expect(painel.hidden).toBe(false);
    expect(within(painel).getByLabelText('Vencimento de')).toBeTruthy();
    expect(within(painel).getByLabelText('Vencimento até')).toBeTruthy();
    fireEvent.click(within(painel).getByRole('button', { name: 'Aplicar' }));
    expect(painel.hidden).toBe(true);
  });
});
