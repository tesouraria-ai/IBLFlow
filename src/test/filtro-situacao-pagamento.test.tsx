import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

// Contas a Pagar com a lista do mês simulada (sem banco).
const sb = vi.hoisted(() => ({ movimentos: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => {
  const q: any = {};
  for (const op of ['select', 'eq', 'order', 'gte', 'lt', 'lte', 'is', 'or', 'in', 'limit', 'range']) q[op] = () => q;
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

import { FILTROS_STATUS_CONTAS_PAGAR, fotografia, type EventoAprovacao } from '@/lib/aprovacoes';
import { FILTROS_SITUACAO, passaFiltroSituacao, situacaoDoFiltro } from '@/lib/situacao-pagamento';
import { guardarFiltrosContasPagar, pagamentoSalvo, situacaoSalva } from '@/lib/filtro-contas-pagar';
import { formatCurrency } from '@/lib/utils';
import { useStore } from '@/lib/store';
import { ContasPagar } from '@/components/pages/contas-pagar';
import { escolherVenc, valorVenc, radioVenc, escolherSit, valorSit, radioSit } from './radios-filtros-contas-pagar';

// Lançamentos sintéticos (sem dados reais). "Hoje" = 07/11/2026.
let n = 0;
const mov = (x: Record<string, unknown> = {}): Movimento => ({
  id: `s${++n}`, classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: `Despesa ${n}`, formaPagamento: 'Boleto',
  banco: 'BB 1234-5', centroCusto: '', competencia: '2026-11', filial: 'Filial - X', valor: 100, dataLancamento: '2026-11-01',
  dataVencimento: '2026-11-03', dataPagamento: '', status: 'pendente', origem: 'manual', empresaNome: 'ALFA', lote: 'MANUAL-1', ...x,
} as Movimento);
const cenario = () => [
  mov({ item: 'Pendente 1', valor: 10, dataVencimento: '2026-11-03' }),
  mov({ item: 'Válida vencida', valor: 20, dataVencimento: '2026-11-03', situacaoPagamento: 'valida' }),
  mov({ item: 'Válida futura', valor: 40, dataVencimento: '2026-11-20', situacaoPagamento: 'valida' }),
  mov({ item: 'Selecionada 1', valor: 80, dataVencimento: '2026-11-10', situacaoPagamento: 'selecionada' }),
  mov({ item: 'Em aberto 1', valor: 160, dataVencimento: '2026-11-12', situacaoPagamento: 'em_aberto', motivoEmAberto: 'Falta a nota' }),
  mov({ item: 'Cancelada 1', valor: 320, dataVencimento: '2026-11-05', situacaoPagamento: 'cancelada' }),
  mov({ item: 'Paga 1', valor: 640, dataVencimento: '2026-11-04', dataPagamento: '2026-11-05', situacaoPagamento: 'valida' }),
];
const TODAS = ['Pendente 1', 'Válida vencida', 'Válida futura', 'Selecionada 1', 'Em aberto 1', 'Cancelada 1', 'Paga 1'];
const ESPERADO: Record<string, string[]> = {
  todas: TODAS,
  pendente: ['Pendente 1'],
  valida: ['Válida vencida', 'Válida futura'],         // a paga com situação Válida mostra "Pago" na coluna: fica fora
  selecionada: ['Selecionada 1'],
  enviado: [],
  recusada: ['Em aberto 1'],                           // voltou da recusa na Aprovação (situação em_aberto, com motivo)
  cancelada: ['Cancelada 1'],
};

const linhas = () => [...screen.getByRole('table', { name: 'Contas a pagar' }).querySelectorAll('tbody [data-descricao]')].map(d => d.textContent!).sort();
const ROTULO_CARTAO: Record<string, string> = { 'Vencido sem pagamento': 'Vencidos', 'Pago (não conciliado)': 'Pagos não conciliados' };
const cartao = (rotulo: string) => rotulo === 'Lançamentos exibidos'
  ? document.querySelector('[data-qtd-lancamentos]')!.textContent
  : document.querySelector(`[data-cartao-pagamento="${ROTULO_CARTAO[rotulo] ?? rotulo}"] .font-mono`)!.textContent;
// Pagamento agora são cartões (role=tab): clicar no cartão equivale ao antigo select.
const clicarPagamento = (valor: string) => fireEvent.click(screen.getByRole('tab', { name: new RegExp('^' + valor) }));
const tabSelecionada = () => document.querySelector('[role="tab"][aria-selected="true"]')!.getAttribute('data-cartao-pagamento');
const opcoesPagamento = () => [...document.querySelectorAll('[role="tab"]')].map(t => t.getAttribute('data-cartao-pagamento'));
const rodape = () => { const tf = document.querySelector('tfoot')!; return { texto: tf.textContent!, total: tf.querySelector('[data-total]')!.textContent }; };
const OPCOES_SITUACAO = ['Todas', 'Pendente', 'Válida', 'Selecionada', 'Enviado ao banco', 'Recusada', 'Cancelada'];
const escolher = (valor: string) => escolherSit(valor);

beforeEach(() => {
  cleanup(); n = 0; guardarFiltrosContasPagar(null);
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 10, 7, 12, 0, 0) });
  useStore.setState({ mesAno: '2026-11', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoDespesas: [], planoReceitas: [] } as any);
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 });
  try { localStorage.clear(); } catch { /* */ }
});
afterEach(() => { vi.useRealTimers();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-15T12:00:00-03:00') });; });

describe('regra do filtro Situação', () => {
  it('opções na ordem; cada situação pega só os lançamentos não pagos dela; Todas pega tudo', () => {
    expect(FILTROS_SITUACAO.map(o => o.rotulo)).toEqual(OPCOES_SITUACAO);
    const l = cenario();
    for (const [filtro, itens] of Object.entries(ESPERADO)) expect(l.filter(m => passaFiltroSituacao(m, filtro)).map(m => m.item).sort()).toEqual([...itens].sort());
  });

  it('filtro Pagamento (antes Status): opções na ordem, sem Pagos, Não pagas, Enviado ao banco e Cancelada', () => {
    expect([...FILTROS_STATUS_CONTAS_PAGAR]).toEqual(['Todos', 'Em aberto', 'Vencidos', 'A vencer', 'Conciliado', 'Pagos não conciliados', 'Baixada no IXC — falta conciliar']);
  });

  it('prioridade: Cancelada > Recusada > Enviado ao banco > Selecionada > Válida > Pendente; pago ou conciliado: só em Todas', () => {
    const H = '2026-11-07';
    // recusado na Aprovação, ainda enviado ao banco (decisão com a fotografia atual)
    const recusadoEnviado = mov({ item: 'R', marcadoPagamento: true, situacaoPagamento: 'selecionada' });
    const eventos: EventoAprovacao[] = [{ id: 1, movimentoId: String(recusadoEnviado.id), status: 'recusado', motivo: 'x', fotografia: fotografia(recusadoEnviado), usuarioNome: 'Gestor', criadoEm: '2026-11-06T10:00:00Z' } as any];
    const aprovado = mov({ item: 'A', marcadoPagamento: true, situacaoPagamento: 'valida' });
    const eventosAprov: EventoAprovacao[] = [{ id: 2, movimentoId: String(aprovado.id), status: 'aprovado', motivo: null, fotografia: fotografia(aprovado), usuarioNome: 'Gestor', criadoEm: '2026-11-06T10:00:00Z' } as any];
    const casos: [Movimento, EventoAprovacao[], string | null][] = [
      [mov({ situacaoPagamento: 'cancelada', marcadoPagamento: true }), [], 'cancelada'],              // Cancelada vence Enviado
      [mov({ situacaoPagamento: 'em_aberto', marcadoPagamento: true, motivoEmAberto: 'x' }), [], 'recusada'], // Recusada vence Enviado
      [recusadoEnviado, eventos, 'recusada'],                                                           // Recusada vence Selecionada
      [mov({ situacaoPagamento: 'selecionada', marcadoPagamento: true }), [], 'enviado'],               // Enviado vence Selecionada
      [aprovado, eventosAprov, 'enviado'],                                                             // aprovado, ainda não pago
      [mov({ situacaoPagamento: 'selecionada' }), [], 'selecionada'],
      [mov({ situacaoPagamento: 'valida' }), [], 'valida'],
      [mov({}), [], 'pendente'],
      [mov({ situacaoPagamento: 'desconhecida' }), [], 'pendente'],
      [mov({ situacaoPagamento: 'cancelada', dataPagamento: '2026-11-05' }), [], null],                // pago: nenhuma situação
      [mov({ status: 'conciliado', conciliadoCom: 'EXT-9', dataPagamento: '2026-11-05' }), [], null],  // conciliado
    ];
    for (const [m, ev, esperado] of casos) {
      expect(situacaoDoFiltro(m, ev, H)).toBe(esperado);
      // um só filtro de situação deixa passar cada não pago; os pagos só passam em Todas
      const passam = FILTROS_SITUACAO.filter(o => o.valor !== 'todas' && passaFiltroSituacao(m, o.valor, ev, H)).map(o => o.valor);
      expect(passam).toEqual(esperado ? [esperado] : []);
      expect(passaFiltroSituacao(m, 'todas', ev, H)).toBe(true);
    }
  });

  it('memória de filtros: valores antigos viram Todos / Todas, sem erro', () => {
    const pag = [...FILTROS_STATUS_CONTAS_PAGAR]; const sit = FILTROS_SITUACAO.map(o => o.valor);
    for (const antigo of ['Pagos', 'Não pagas', 'Enviado ao banco', 'Cancelada', 'qualquer', '', undefined, null, 7]) expect(pagamentoSalvo(antigo, pag)).toBe('Todos');
    for (const atual of pag) expect(pagamentoSalvo(atual, pag)).toBe(atual);
    for (const antigo of ['em_aberto', 'xyz', '', undefined, null]) expect(situacaoSalva(antigo, sit)).toBe('todas');
    for (const atual of sit) expect(situacaoSalva(atual, sit)).toBe(atual);
  });
});

describe('Contas a Pagar: filtro Situação', () => {
  it('Situação e Pagamento na mesma tela, começa em Todas e mostra tudo; cada situação filtra a lista', () => {
    sb.movimentos = cenario();
    render(<ContasPagar />);
    fireEvent.click(screen.getByRole('button', { name: /^Situação/ }));
    expect(screen.getByRole('radiogroup', { name: 'Situação', hidden: true })).toBeTruthy();
    expect([...screen.getByRole('radiogroup', { name: 'Situação', hidden: true }).querySelectorAll('[role="radio"]')].map(o => o.textContent!.trim())).toEqual(OPCOES_SITUACAO);
    expect(opcoesPagamento()).toEqual([...FILTROS_STATUS_CONTAS_PAGAR]);
    expect(valorSit()).toBe('todas');
    expect(linhas()).toEqual([...TODAS].sort());
    for (const [filtro, itens] of Object.entries(ESPERADO)) {
      escolher(filtro);
      expect(linhas()).toEqual([...itens].sort());
      // Cancelada não paga não conta em "Lançamentos exibidos", salvo quando o filtro é Cancelada (regra de antes).
      const contados = filtro === 'cancelada' ? itens : itens.filter(i => i !== 'Cancelada 1');
      expect(cartao('Lançamentos exibidos')).toBe(String(contados.length));
    }
    escolher('todas');
    expect(linhas()).toEqual([...TODAS].sort());
  });

  it('Válida: cards e rodapé só da lista filtrada', () => {
    sb.movimentos = cenario();
    render(<ContasPagar />);
    escolher('valida');
    expect(cartao('Vencido sem pagamento')).toBe(formatCurrency(20));    // só a Válida vencida
    expect(cartao('Em aberto')).toBe(formatCurrency(60));                // 20 + 40
    expect(cartao('Conciliado')).toBe(formatCurrency(0));
    expect(cartao('Pago (não conciliado)')).toBe(formatCurrency(0));     // a paga (situação Válida) não entra
    expect(cartao('Lançamentos exibidos')).toBe('2');
    expect(rodape().texto).toContain('Total dos 2 lançamentos filtrados');
    expect(rodape().total).toBe(formatCurrency(60));
  });

  it('combina com vencimento, Pagamento, busca e data de pagamento', () => {
    sb.movimentos = cenario();
    render(<ContasPagar />);
    escolherVenc('personalizado');
    escolher('valida');
    fireEvent.change(screen.getByLabelText('Vencimento até'), { target: { value: '2026-11-10' } });
    expect(linhas()).toEqual(['Válida vencida']);
    expect(cartao('Em aberto')).toBe(formatCurrency(20));
    expect(rodape().total).toBe(formatCurrency(20));
    fireEvent.change(screen.getByLabelText('Vencimento até'), { target: { value: '2026-11-30' } });
    fireEvent.change(screen.getByLabelText('Vencimento de'), { target: { value: '2026-11-11' } });
    expect(linhas()).toEqual(['Válida futura']);
    // Com o Pagamento
    fireEvent.change(screen.getByLabelText('Vencimento de'), { target: { value: '2026-11-01' } });
    clicarPagamento('Vencidos');
    expect(linhas()).toEqual(['Válida vencida']);
    clicarPagamento('Em aberto');
    expect(linhas()).toEqual(['Válida futura', 'Válida vencida']);
    // Com a busca
    fireEvent.change(screen.getByPlaceholderText('Buscar fornecedor, descrição, valor ou ID…'), { target: { value: 'futura' } });
    expect(linhas()).toEqual(['Válida futura']);
    // Todas volta a mostrar o que os demais filtros deixam (Em aberto + busca "futura")
    escolher('todas');
    expect(linhas()).toEqual(['Válida futura']);
    fireEvent.change(screen.getByPlaceholderText('Buscar fornecedor, descrição, valor ou ID…'), { target: { value: '' } });
    clicarPagamento('Todos');
    expect(linhas()).toEqual([...TODAS].sort());
  });

  it('Pagamento: cada opção com os lançamentos certos (canceladas fora de Em aberto, Vencidos e A vencer)', () => {
    sb.movimentos = [...cenario(), mov({ item: 'Conciliada 1', valor: 5, dataPagamento: '2026-11-02', status: 'conciliado', conciliadoCom: 'EXT-1' })];
    render(<ContasPagar />);
    const abertas = ['Em aberto 1', 'Pendente 1', 'Selecionada 1', 'Válida futura', 'Válida vencida'];
    const esperado: Record<string, string[]> = {
      Todos: [...TODAS, 'Conciliada 1'].sort(),
      'Em aberto': abertas,
      Vencidos: ['Pendente 1', 'Válida vencida'],
      'A vencer': ['Em aberto 1', 'Selecionada 1', 'Válida futura'],
      Conciliado: ['Conciliada 1'],
      'Pagos não conciliados': ['Paga 1'],
    };
    for (const [opcao, itens] of Object.entries(esperado)) {
      clicarPagamento(opcao);
      expect(linhas()).toEqual(itens);
    }
    // combinação: Em aberto + Situação Recusada
    clicarPagamento('Em aberto');
    escolher('recusada');
    expect(linhas()).toEqual(['Em aberto 1']);
    // pagos não aparecem em nenhuma situação, só em Todas
    clicarPagamento('Pagos não conciliados');
    for (const s of ['pendente', 'valida', 'selecionada', 'enviado', 'recusada', 'cancelada']) { escolher(s); expect(linhas()).toEqual([]); }
    escolher('todas');
    expect(linhas()).toEqual(['Paga 1']);
  });

  it('"Em aberto" guardado continua "Em aberto" (vencidos + a vencer, sem canceladas)', () => {
    guardarFiltrosContasPagar({ mes: '2026-11', dataInicial: '2026-11-01', dataFinal: '2026-11-30', status: 'Em aberto', busca: '', opcaoPag: '', pagDe: '', pagAte: '', classificacoes: [], planos: [], ordem: null as any });
    sb.movimentos = cenario();
    render(<ContasPagar />);
    expect(tabSelecionada()).toBe('Em aberto');
    expect(linhas()).toEqual(['Em aberto 1', 'Pendente 1', 'Selecionada 1', 'Válida futura', 'Válida vencida']);
  });

  it('valores antigos guardados ("Pagos", "Não pagas", "Enviado ao banco", "Cancelada"; "em_aberto") abrem como Todos / Todas, sem erro', () => {
    for (const antigo of ['Pagos', 'Não pagas', 'Enviado ao banco', 'Cancelada']) {
      cleanup();
      guardarFiltrosContasPagar({ mes: '2026-11', dataInicial: '2026-11-01', dataFinal: '2026-11-30', status: antigo, situacao: 'em_aberto', busca: '', opcaoPag: '', pagDe: '', pagAte: '', classificacoes: [], planos: [], ordem: null as any });
      sb.movimentos = cenario();
      render(<ContasPagar />);
      expect(tabSelecionada()).toBe('Todos');
      expect(valorSit()).toBe('todas');
      expect(linhas()).toEqual([...TODAS].sort());
    }
  });
});
