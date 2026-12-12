import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup, fireEvent, waitFor } from '@testing-library/react';
import type { Movimento } from '@/lib/types';
import { formatCurrency } from '@/lib/utils';

const sb = vi.hoisted(() => ({
  movimentos: [] as any[], eventos: [] as any[], inseridos: [] as any[],
  user: { id: 'u-adm', phone: '5599981539438', email: 'smoke299@outlook.com', user_metadata: {} as Record<string, unknown> },
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: sb.user } }) },
    rpc: async (fn: string, a: any) => ({ data: fn === 'has_role' && a._role === 'admin', error: null }),
    from: (t: string) => {
      const q: any = {
        select: () => q, eq: () => q, gte: () => q, lte: () => q, order: () => q, range: () => q, limit: () => q, maybeSingle: async () => ({ data: null, error: null }),
        in: (_c: string, ids: string[]) => { q.ids = ids; return q; },
        insert: async (linhas: any[]) => { sb.inseridos.push(...linhas); return { error: null }; },
        then: (ok: any) => Promise.resolve({ data: t === 'aprovacoes_pagamento' ? sb.eventos.filter(e => !q.ids || q.ids.includes(e.movimento_id)) : [], error: null }).then(ok),
      };
      return q;
    },
  },
}));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x', useNomeUsuario: () => 'Teste' }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
vi.mock('@/hooks/use-lancamentos-filtro', async () => { const { completosDe } = await import('./completos-mock'); return { useLancamentosDoFiltro: () => ({ movimentos: sb.movimentos, carregando: false, completos: completosDe(() => sb.movimentos) }) }; });
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-15T12:00:00-03:00') });  // calendário de Brasília = mês dos fixtures
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: () => {}, error: () => {}, info: () => {} } }));

import { useStore } from '@/lib/store';
import { ContasPagar } from '@/components/pages/contas-pagar';
import { Orcamento } from '@/components/pages/orcamento';
import { TopBar } from '@/components/top-bar';
import { nomeDoMes, somarMes } from '@/components/seletor-mes';
import { mesAtual } from '@/lib/mes-atual';
import { guardarFiltrosContasPagar } from '@/lib/filtro-contas-pagar';

// Dados sintéticos: uma despesa em setembro e duas em outubro.
const mov = (id: string, venc: string, valor: number): Movimento => ({ id, classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: `Despesa ${id}`, formaPagamento: 'Boleto',
  banco: 'BB 1', centroCusto: '', competencia: venc.slice(0, 7), filial: '', valor, dataLancamento: venc, dataVencimento: venc, dataPagamento: '', status: 'pendente', origem: 'manual', empresaNome: 'RA' } as Movimento);
const itens = () => [...document.querySelectorAll('[data-tabela="contas-pagar"] tbody tr')].map(r => (r.querySelector('td[data-celula="descricao"]')?.textContent ?? '').replace(/ID \w+$/, '')).filter(Boolean);
const ROTULO_CARTAO: Record<string, string> = { 'Vencido sem pagamento': 'Vencidos', 'Pago (não conciliado)': 'Pagos não conciliados' };
const cartao = (rotulo: string) => rotulo === 'Lançamentos exibidos'
  ? document.querySelector('[data-qtd-lancamentos]')!.textContent
  : document.querySelector(`[data-cartao-pagamento="${ROTULO_CARTAO[rotulo] ?? rotulo}"] .font-mono`)!.textContent;
// Pagamento agora são cartões (role=tab): clicar no cartão equivale ao antigo select.
const clicarPagamento = (valor: string) => fireEvent.click(screen.getByRole('tab', { name: new RegExp('^' + valor) }));
const tabSelecionada = () => document.querySelector('[role="tab"][aria-selected="true"]')!.getAttribute('data-cartao-pagamento');
const opcoesPagamento = () => [...document.querySelectorAll('[role="tab"]')].map(t => t.getAttribute('data-cartao-pagamento'));

beforeEach(() => {
  cleanup(); guardarFiltrosContasPagar(null);
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 });
  sb.movimentos = [mov('s1', '2026-09-10', 70), mov('o1', '2026-10-10', 100), mov('o2', '2026-10-20', 200)];
  useStore.setState({ mesAno: '2026-10', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoDespesas: [], empresas: [] } as any);
});

describe('Seletor de mês único (← mês →) em todas as abas', () => {
  it('somarMes e nome do mês', () => {
    expect(somarMes('2026-01', -1)).toBe('2025-12');
    expect(somarMes('2026-12', 1)).toBe('2027-01');
    expect(nomeDoMes('2026-10')).toBe('Outubro 2026');
  });

  it('Contas a Pagar: ← vai para setembro (lista e cards); Orçamento no mesmo mês; Voltar ao mês atual', async () => {
    const r = render(<><TopBar toggleSidebar={() => {}} /><ContasPagar /></>);
    await waitFor(() => expect(itens().sort()).toEqual(['Despesa o1', 'Despesa o2']));
    expect(cartao('Lançamentos exibidos')).toBe('2');
    fireEvent.click(screen.getByRole('button', { name: 'Mês anterior' }));
    expect(useStore.getState().mesAno).toBe('2026-09');
    await waitFor(() => expect(itens()).toEqual(['Despesa s1']));
    expect(cartao('Lançamentos exibidos')).toBe('1');
    expect(document.querySelector('[data-mes-exibido]')!.textContent).toBe('Setembro 2026');
    // outra aba: o mesmo mês (estado global)
    r.unmount();
    render(<><TopBar toggleSidebar={() => {}} /><Orcamento /></>);
    expect(document.querySelector('[data-mes-exibido]')!.textContent).toBe('Setembro 2026');
    expect(screen.getByText(/Competência 09\/2026/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Voltar ao mês atual' }));
    expect(useStore.getState().mesAno).toBe(mesAtual());
    expect(screen.queryByRole('button', { name: 'Voltar ao mês atual' })).toBeNull();
    expect(document.querySelector('[data-mes-exibido]')!.textContent).toBe(nomeDoMes(mesAtual()));
  });

  it('clicar no nome do mês abre o seletor de mês/ano', () => {
    render(<TopBar toggleSidebar={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Escolher mês' }));
    fireEvent.change(screen.getByLabelText('Mês'), { target: { value: '2025-03' } });
    expect(useStore.getState().mesAno).toBe('2025-03');
    expect(document.querySelector('[data-mes-exibido]')!.textContent).toBe('Março 2025');
  });
});
