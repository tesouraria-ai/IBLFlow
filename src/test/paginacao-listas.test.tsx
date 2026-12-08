import { describe, expect, it, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const sb = vi.hoisted(() => ({ movimentos: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u1', email: 'a@x.com', user_metadata: {} } } }) },
    rpc: async () => ({ data: false, error: null }),
    from: () => { const q: any = { select: () => q, eq: () => q, in: () => q, gte: () => q, lte: () => q, order: () => q, range: () => q, limit: () => q, maybeSingle: async () => ({ data: null, error: null }), then: (ok: any) => Promise.resolve({ data: [], error: null }).then(ok) }; return q; },
  },
}));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x' }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
vi.mock('@/hooks/use-lancamentos-filtro', async () => { const { completosDe } = await import('./completos-mock'); return { useLancamentosDoFiltro: () => ({ movimentos: sb.movimentos, carregando: false, completos: completosDe(() => sb.movimentos) }) }; });
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-15T12:00:00-03:00') });  // calendário de Brasília = mês dos fixtures
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: () => {}, error: () => {}, info: () => {} } }));

import { paginar } from '@/lib/paginacao';
import { useStore } from '@/lib/store';
import { ContasPagar } from '@/components/pages/contas-pagar';
import { Receitas } from '@/components/pages/receitas';

// Dados sintéticos: 250 lançamentos em outubro/2026 com valores 1…250.
const lista = (classificacao: string) => Array.from({ length: 250 }, (_, i) => {
  const dia = String((i % 28) + 1).padStart(2, '0');
  return { id: `x${i}`, origem: 'manual', status: 'pendente', classificacao, planoContas: 'Plano', item: `Item ${i + 1}`, banco: 'BB 1111-1', empresaNome: 'RA', filial: '', centroCusto: '', formaPagamento: 'Boleto',
    competencia: '2026-10', valor: i + 1, dataLancamento: `2026-10-${dia}`, dataVencimento: `2026-10-${dia}`, dataPagamento: '' };
});
const contador = () => document.querySelector('[data-paginacao] [aria-live]')!.textContent;
const totalRodape = () => document.querySelector('[data-total]')!.textContent;
const linhas = () => document.querySelectorAll('tbody tr').length;

beforeEach(() => {
  cleanup();
  try { localStorage.clear(); } catch { /* */ }
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 });
  useStore.setState({ mesAno: '2026-10', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoDespesas: [], planoReceitas: [], updateMovimento: () => {} } as any);
});

describe('paginar', () => {
  it('página fora do intervalo vira a última válida', () => {
    const l = Array.from({ length: 250 }, (_, i) => i);
    expect(paginar(l, 9)).toMatchObject({ pagina: 3, de: 201, ate: 250 });
    expect(paginar([], 2)).toMatchObject({ pagina: 1, de: 0, ate: 0, total: 0 });
  });
});

describe('Contas a Pagar · paginação', () => {
  it('250 lançamentos: página 1 com 100, página 3 com 50 e o contador; o total não muda ao trocar de página', async () => {
    sb.movimentos = lista('DESPESAS ADMINISTRATIVAS');
    render(<ContasPagar />);
    await waitFor(() => expect(contador()).toBe('Mostrando 1 a 100 de 250 lançamentos'));
    expect(linhas()).toBe(100);
    const total = totalRodape();
    expect(screen.getByText('Total dos 250 lançamentos filtrados')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Página 3' }));
    expect(contador()).toBe('Mostrando 201 a 250 de 250 lançamentos');
    expect(linhas()).toBe(50);
    expect(totalRodape()).toBe(total);
    expect(total).toContain('31.375,00'); // 1 + 2 + … + 250: a lista inteira, não a página
  }, 20000);

  it('trocar um filtro volta para a página 1', async () => {
    sb.movimentos = lista('DESPESAS ADMINISTRATIVAS');
    render(<ContasPagar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Página 3' }));
    expect(contador()).toBe('Mostrando 201 a 250 de 250 lançamentos');
    fireEvent.change(screen.getByPlaceholderText(/Buscar/), { target: { value: 'Item 1' } });
    await waitFor(() => expect(contador()).toMatch(/^Mostrando 1 a /));
    fireEvent.change(screen.getByPlaceholderText(/Buscar/), { target: { value: '' } }); // filtros ficam lembrados na sessão
  }, 20000);

  it('mudar a ordenação mantém a página atual (e ela continua válida); "Ir para" e Anterior funcionam', async () => {
    sb.movimentos = lista('DESPESAS ADMINISTRATIVAS');
    render(<ContasPagar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Página 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ordenar por Valor' }));
    expect(contador()).toBe('Mostrando 101 a 200 de 250 lançamentos');
    expect(screen.getByRole('button', { name: 'Página 2' }).getAttribute('aria-current')).toBe('page');
    fireEvent.change(screen.getByLabelText('Ir para página'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ir' }));
    expect(contador()).toBe('Mostrando 201 a 250 de 250 lançamentos');
    fireEvent.click(screen.getByRole('button', { name: /Anterior/ }));
    expect(contador()).toBe('Mostrando 101 a 200 de 250 lançamentos');
  }, 20000);
});

describe('Receitas · paginação', () => {
  it('250 receitas: página 3 com 50 e o contador; filtro volta para a página 1', async () => {
    sb.movimentos = lista('RECEITAS');
    render(<Receitas />);
    await waitFor(() => expect(contador()).toBe('Mostrando 1 a 100 de 250 receitas'));
    expect(linhas()).toBe(100);
    fireEvent.click(screen.getByRole('button', { name: 'Página 3' }));
    expect(contador()).toBe('Mostrando 201 a 250 de 250 receitas');
    expect(linhas()).toBe(50);
    fireEvent.change(screen.getByPlaceholderText(/Buscar/), { target: { value: 'Item 2' } });
    await waitFor(() => expect(contador()).toMatch(/^Mostrando 1 a /));
  }, 20000);
});
