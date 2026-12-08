import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { Movimento } from '@/lib/types';
import { ordemPadraoPorVencimento } from '@/lib/filtro-pagamento';

// Lançamentos sintéticos.
const l = (id: string, dataVencimento: string, dataPagamento = '') => ({ id, dataVencimento, dataPagamento });
const ids = (lista: { id: string }[]) => lista.map(m => m.id);

describe('ordemPadraoPorVencimento', () => {
  it('vencimentos fora de ordem → vencimento crescente', () => {
    expect(ids(ordemPadraoPorVencimento([l('a', '2026-11-20'), l('b', '2026-11-05'), l('c', '2026-11-12')]))).toEqual(['b', 'c', 'a']);
  });

  it('sem vencimento vai para o fim', () => {
    expect(ids(ordemPadraoPorVencimento([l('a', ''), l('b', '2026-11-30'), l('c', 'sem data'), l('d', '2026-11-01')]))).toEqual(['d', 'b', 'a', 'c']);
  });

  it('empate no vencimento: desempata pela data de pagamento (sem data no fim), depois pelo id', () => {
    const lista = [l('x3', '2026-11-10'), l('x1', '2026-11-10', '2026-11-15'), l('x2', '2026-11-10', '2026-11-11'), l('x10', '2026-11-10'), l('x9', '2026-11-10')];
    expect(ids(ordemPadraoPorVencimento(lista))).toEqual(['x2', 'x1', 'x3', 'x9', 'x10']); // id numérico: x9 antes de x10
  });

  it('não altera a lista recebida', () => {
    const lista = [l('a', '2026-11-20'), l('b', '2026-11-05')];
    ordemPadraoPorVencimento(lista);
    expect(ids(lista)).toEqual(['a', 'b']);
  });
});

// ---------------- Tela: Contas a Pagar, ordem padrão (sem coluna escolhida) ----------------
const sb = vi.hoisted(() => ({ movimentos: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => {
  const q: any = {};
  for (const op of ['select', 'eq', 'order', 'limit', 'range', 'is', 'or', 'gte', 'lt', 'lte', 'in', 'ilike']) q[op] = () => q;
  q.then = (ok: any, erro: any) => Promise.resolve({ data: [], error: null }).then(ok, erro);
  return { supabase: { from: () => q, rpc: async () => ({ data: true, error: null }), auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } } };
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
import { ContasPagar } from '@/components/pages/contas-pagar';

(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const mov = (x: Record<string, unknown>): Movimento => ({
  classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', formaPagamento: 'Boleto', banco: 'CONTA TESTE / 99999-9', centroCusto: '',
  competencia: '2026-11', filial: 'Filial - Teste', valor: 100, dataLancamento: '2026-11-01', status: 'pendente', origem: 'manual', empresaNome: 'ALFA', lote: 'L', ...x,
} as Movimento);
// Ordem das linhas da tabela (a coluna de seleção pode estar oculta conforme a largura).
const ordemNaTela = () => [...document.querySelectorAll('[data-tabela="contas-pagar"] tbody tr')]
  .map(tr => (tr.textContent ?? '').match(/(Aberta \w+?|Paga \w+?)ID /)?.[1])
  .filter((n): n is string => !!n);

describe('Contas a Pagar · ordem padrão', () => {
  beforeEach(() => {
    cleanup();
    useStore.setState({ mesAno: '2026-11', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoDespesas: [], planoReceitas: [], empresas: [] } as any);
    try { localStorage.clear(); } catch { /* */ }
  });

  it('em aberto primeiro, por vencimento crescente (sem vencimento no fim); pagas depois, na ordem em que vieram', () => {
    // ordem de chegada (por id) diferente da ordem de vencimento
    sb.movimentos = [
      mov({ id: 'k1', item: 'Paga Z', dataVencimento: '2026-11-25', dataPagamento: '2026-11-03' }),
      mov({ id: 'k2', item: 'Aberta 20', dataVencimento: '2026-11-20', dataPagamento: '' }),
      mov({ id: 'k3', item: 'Paga A', dataVencimento: '2026-11-02', dataPagamento: '2026-11-04' }),
      mov({ id: 'k4', item: 'Aberta 05', dataVencimento: '2026-11-05', dataPagamento: '' }),
      mov({ id: 'k5', item: 'Aberta 12', dataVencimento: '2026-11-12', dataPagamento: '' }),
      mov({ id: 'k6', item: 'Aberta 12b', dataVencimento: '2026-11-12', dataPagamento: '' }),
    ];
    render(<ContasPagar />);
    expect(ordemNaTela()).toEqual(['Aberta 05', 'Aberta 12', 'Aberta 12b', 'Aberta 20', 'Paga Z', 'Paga A']);
  });
});
