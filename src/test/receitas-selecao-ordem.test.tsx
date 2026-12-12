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

describe('Receitas: seleção múltipla', () => {
  it('caixa em todas as linhas (inclusive a conciliada); "Selecionar todos os visíveis"; barra com quantidade e total', () => {
    sb.movimentos = lista();
    render(<Receitas />);
    expect(screen.getByLabelText('Selecionar Conciliada C')).toBeTruthy();
    expect(screen.queryByRole('toolbar', { name: 'Ações nos selecionados' })).toBeNull();
    fireEvent.click(screen.getByLabelText('Selecionar todos os visíveis'));
    const barra = screen.getByRole('toolbar', { name: 'Ações nos selecionados' });
    expect(within(barra).getByText(/^4 selecionados/)).toBeTruthy();
    expect(barra.querySelector('[data-resumo-selecao]')!.textContent).toMatch(/^R\$\s1\.430,00$/);
    fireEvent.click(screen.getByLabelText('Selecionar Manual A'));
    expect(within(barra).getByText(/^3 selecionados/)).toBeTruthy();
    expect(barra.querySelector('[data-resumo-selecao]')!.textContent).toMatch(/^R\$\s1\.380,00$/);
    fireEvent.click(within(barra).getByRole('button', { name: 'Limpar seleção' }));
    expect(screen.queryByRole('toolbar', { name: 'Ações nos selecionados' })).toBeNull();
  });

  it('"Selecionar todos do filtro" pega todas as páginas do filtro', () => {
    sb.movimentos = Array.from({ length: 130 }, (_, i) => rec({ item: `Receita lote ${i + 1}`, valor: 10 }));
    render(<Receitas />);
    fireEvent.click(screen.getByLabelText('Selecionar Receita lote 1'));
    const barra = screen.getByRole('toolbar', { name: 'Ações nos selecionados' });
    fireEvent.click(within(barra).getByRole('button', { name: 'Selecionar todos do filtro (130)' }));
    expect(within(barra).getByText(/^130 selecionados/)).toBeTruthy();
    expect(barra.querySelector('[data-resumo-selecao]')!.textContent).toMatch(/^R\$\s1\.300,00$/);
    expect(within(barra).queryByRole('button', { name: /Selecionar todos do filtro/ })).toBeNull();
    // filtro novo: só o que continua no filtro fica selecionado
    fireEvent.change(screen.getByPlaceholderText('Buscar descrição...'), { target: { value: 'Receita lote 12' } });
    expect(within(screen.getByRole('toolbar', { name: 'Ações nos selecionados' })).getByText(/^11 selecionados/)).toBeTruthy(); // 12, 120–129
  });

  it('"Excluir selecionados": só o administrador; a conciliada com vínculo fica de fora e aparece no aviso; quantidade e total dos que saem', async () => {
    sb.movimentos = lista();
    const { unmount } = render(<Receitas />);
    fireEvent.click(screen.getByLabelText('Selecionar Planilha D'));
    expect(within(screen.getByRole('toolbar', { name: 'Ações nos selecionados' })).queryByRole('button', { name: 'Excluir selecionados' })).toBeNull();
    unmount();
    sb.isAdmin = true;
    render(<Receitas />);
    fireEvent.click(screen.getByLabelText('Selecionar todos os visíveis'));
    fireEvent.click(within(screen.getByRole('toolbar', { name: 'Ações nos selecionados' })).getByRole('button', { name: 'Excluir selecionados' }));
    const dlg = await screen.findByRole('alertdialog');
    expect(within(dlg).getByRole('heading').textContent).toMatch(/^Excluir 3 lançamento\(s\)\?/);
    expect(dlg.querySelector('[data-total-excluir]')!.textContent).toMatch(/R\$\s*430,00/);
    const mantidos = within(dlg).getByRole('list', { name: 'Lançamentos que não serão excluídos' });
    expect(mantidos.textContent).toContain('Conciliada C');
    expect(mantidos.textContent).toContain('conciliação ext-9');
  });
});

describe('Receitas: ordenação pelo cabeçalho', () => {
  it('Valor: crescente → decrescente → padrão; Data: crescente', () => {
    sb.movimentos = lista();
    render(<Receitas />);
    const padrao = itens();
    fireEvent.click(screen.getByRole('button', { name: 'Ordenar por Valor' }));
    expect(itens()).toEqual(['Manual A', 'Planilha D', 'Manual B', 'Conciliada C']);
    expect(screen.getByRole('button', { name: 'Ordenar por Valor' }).getAttribute('aria-sort')).toBe('ascending');
    fireEvent.click(screen.getByRole('button', { name: 'Ordenar por Valor' }));
    expect(itens()).toEqual(['Conciliada C', 'Manual B', 'Planilha D', 'Manual A']);
    fireEvent.click(screen.getByRole('button', { name: 'Ordenar por Valor' }));
    expect(itens()).toEqual(padrao);
    fireEvent.click(screen.getByRole('button', { name: 'Ordenar por Data' }));
    expect(itens()).toEqual(['Conciliada C', 'Manual B', 'Planilha D', 'Manual A']);
  });
});
