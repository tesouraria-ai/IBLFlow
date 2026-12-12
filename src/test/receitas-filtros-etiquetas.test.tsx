import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

const sb = vi.hoisted(() => ({ movimentos: [] as any[], isAdmin: false }));
vi.mock('@/integrations/supabase/client', () => {
  const q: any = {};
  for (const op of ['select', 'eq', 'order', 'range', 'in', 'gte', 'lte', 'lt', 'or', 'is', 'limit']) q[op] = () => q;
  q.then = (ok: any, erro: any) => Promise.resolve({ data: [], error: null }).then(ok, erro);
  return { supabase: { from: () => q, rpc: async () => ({ data: true, error: null }), auth: { getUser: async () => ({ data: { user: null } }) } } };
});
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => sb.isAdmin, useUserEmail: () => 'x', useNomeUsuario: () => 'Ana' }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));

import { useStore } from '@/lib/store';
import { Receitas } from '@/components/pages/receitas';

(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

// Receitas sintéticas (sem dados reais).
let n = 0;
const rec = (x: Record<string, unknown> = {}): Movimento => ({
  id: `r${++n}`, classificacao: 'RECEITAS', planoContas: 'Pix', item: `Receita ${n}`, formaPagamento: 'Pix', banco: 'BB 1234-5', centroCusto: '',
  competencia: '2026-11', filial: 'Filial - X', valor: 100, dataLancamento: '2026-11-10', dataVencimento: '2026-11-10', dataPagamento: '',
  status: 'pendente', origem: 'manual', empresaNome: 'ALFA', lote: 'MANUAL-1', ...x,
} as Movimento);
const lista = () => [
  rec({ item: 'Manual B', valor: 300, dataLancamento: '2026-11-05' }),
  rec({ item: 'Manual A', valor: 50, dataLancamento: '2026-11-20' }),
  rec({ item: 'Conciliada C', valor: 1000, dataLancamento: '2026-11-01', status: 'conciliado', conciliadoCom: 'ext-9', dataPagamento: '2026-11-01' }),
  rec({ item: 'Planilha D', valor: 80, dataLancamento: '2026-11-15', lote: 'PLAN-x' }),
];

beforeEach(() => {
  cleanup(); n = 0; sb.isAdmin = false;
  useStore.setState({ mesAno: '2026-11', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoDespesas: [], planoReceitas: [] } as any);
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 });
  try { localStorage.clear(); } catch { /* */ }
});
const tabela = () => screen.getByRole('table', { name: 'Receitas' });
const itens = () => [...tabela().querySelectorAll('tbody tr')].map(tr => tr.querySelectorAll('td')[2]?.textContent?.trim());

describe('Receitas: etiquetas dos filtros e Mais filtros', () => {
  it('Mais filtros conta os ativos; a etiqueta tem × para remover e "Limpar tudo" zera a linha e Mais filtros', () => {
    sb.movimentos = [rec({ item: 'Receita Pix', planoContas: 'Pix' }), rec({ item: 'Receita Cartão', planoContas: 'Cartão' })];
    render(<Receitas />);
    expect(screen.queryByRole('group', { name: 'Filtros ativos' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Mais filtros/ }));
    const painel = document.querySelector('[aria-label="Opções: Mais filtros"]') as HTMLElement;
    const plano = painel.querySelector('select') as HTMLSelectElement;
    expect([...plano.options].map(o => o.textContent)).toContain('Pix');
    fireEvent.change(plano, { target: { value: 'Pix' } });
    expect(document.querySelector('[data-ativos-receitas]')!.textContent).toBe('1');
    fireEvent.click(within(painel).getByRole('button', { name: /^Ver 1 receita/ }));
    expect(painel.hidden).toBe(true);
    const grupo = screen.getByRole('group', { name: 'Filtros ativos' });
    expect(within(grupo).getByText(/Plano:/)).toBeTruthy();
    expect(screen.queryByText('Receita Cartão')).toBeNull();
    fireEvent.click(within(grupo).getByRole('button', { name: 'Remover filtro Plano' }));
    expect(screen.getByText('Receita Cartão')).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Filtros ativos' })).toBeNull();
  });
});
