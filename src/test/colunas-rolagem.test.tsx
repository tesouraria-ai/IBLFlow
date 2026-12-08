import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup, fireEvent, waitFor } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

const sb = vi.hoisted(() => ({ isAdmin: true, apagados: [] as string[], atividades: [] as any[], movimentos: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u-adm', phone: '5599974007824', user_metadata: { nome: 'Muriell' } } } }) },
    from: (t: string) => ({
      delete: () => ({ eq: async (_c: string, id: string) => { sb.apagados.push(`${t}:${id}`); return { error: null }; } }),
      insert: async (linha: any) => { if (t === 'atividades') sb.atividades.push(linha); return { error: null }; },
      select: () => ({ eq: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }) }) }),
    }),
  },
}));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => sb.isAdmin, useUserEmail: () => 'x' }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
vi.mock('@/hooks/use-lancamentos-filtro', async () => { const { completosDe } = await import('./completos-mock'); return { useLancamentosDoFiltro: () => ({ movimentos: sb.movimentos, carregando: false, completos: completosDe(() => sb.movimentos) }) }; });
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-09-15T12:00:00-03:00') });  // calendário de Brasília = mês dos fixtures
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));

import { act, renderHook } from '@testing-library/react';
import { colunasEscolhidas, colunasPadrao, deslocamentosEsquerda, larguraDisponivel, larguraMinima } from '@/lib/colunas';
import { useColunas } from '@/hooks/use-colunas';
import { useStore } from '@/lib/store';
import { ContasPagar, COLUNAS_PAGAR } from '@/components/pages/contas-pagar';
import { COLUNAS_RECEITAS } from '@/components/pages/receitas';

// Lançamento sintético (sem dados reais).
const MOV: Movimento = {
  id: 'm1', classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: 'Conta de energia', formaPagamento: 'Boleto', banco: 'CASTANHAL / 32334-9',
  centroCusto: '', competencia: '2026-09', filial: 'Filial - Castanhal', valor: 150, dataLancamento: '2026-09-10', dataVencimento: '2026-09-10', dataPagamento: '',
  status: 'pendente', origem: 'manual', empresaNome: 'OLIVEIRA', lote: 'MANUAL-1',
} as Movimento;

function larguraJanela(px: number) { Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: px }); }
function abrirTela() {
  sb.movimentos = [MOV];
  useStore.setState({ mesAno: '2026-09', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoDespesas: [] } as any);
  return render(<ContasPagar />);
}
const tabela = () => screen.getByRole('table', { name: 'Contas a pagar' });
const cabecalhos = () => [...tabela().querySelectorAll('th')].map(th => th.getAttribute('data-coluna'));

beforeEach(() => { cleanup(); try { localStorage.clear(); } catch { /* */ } larguraJanela(1920); });

describe('colunas: regras', () => {
  it('padrão cabe na largura; escolhidas aparecem todas, mesmo sem caber', () => {
    const util = larguraDisponivel(1280);
    const padrao = colunasPadrao(COLUNAS_PAGAR, util);
    expect(larguraMinima(COLUNAS_PAGAR, padrao)).toBeLessThanOrEqual(util);
    const todas = colunasEscolhidas(COLUNAS_PAGAR, COLUNAS_PAGAR.map(c => c.id));
    expect(todas.size).toBe(COLUNAS_PAGAR.length);
    expect(larguraMinima(COLUNAS_PAGAR, todas)).toBeGreaterThan(util);
  });
  it('fixas à esquerda: Seleção, Vencimento e Descrição; na tela pequena fica só a data', () => {
    const vis = new Set(COLUNAS_PAGAR.map(c => c.id));
    expect([...deslocamentosEsquerda(COLUNAS_PAGAR, vis)]).toEqual([['selecao', 0], ['vencimento', 36], ['descricao', 128]]);
    expect([...deslocamentosEsquerda(COLUNAS_PAGAR, vis, 200)]).toEqual([['selecao', 0], ['vencimento', 36]]);
    expect([...deslocamentosEsquerda(COLUNAS_RECEITAS, new Set(COLUNAS_RECEITAS.map(c => c.id)))]).toEqual([['selecao', 0], ['data', 36], ['descricao', 136]]);
  });
});

describe('Contas a Pagar: colunas e rolagem', () => {
  it('tela estreita sem escolha: só as colunas padrão (essenciais)', () => {
    larguraJanela(800);
    abrirTela();
    expect(cabecalhos()).toEqual(['vencimento', 'descricao', 'valor', 'status', 'acoes']);
  });

  it('tela larga sem escolha: todas as colunas, menos "Origem da aprovação", "Resumo do fechamento" e "Tipo" (ocultas por padrão; Filial visível), sem rolagem', () => {
    abrirTela();
    expect(cabecalhos()).toHaveLength(COLUNAS_PAGAR.length - 3);
    expect(cabecalhos()).toContain('filial');
    expect(cabecalhos()).not.toContain('origem');
    expect(cabecalhos()).not.toContain('resumo');
    expect(cabecalhos().at(-1)).toBe('acoes');
    expect(document.querySelector('[data-rolagem]')).toBeNull();
  });

  it('"Origem da aprovação" pelo seletor de Colunas: aparece logo antes de Ações', () => {
    abrirTela();
    fireEvent.click(screen.getByRole('button', { name: /Colunas/ }));
    fireEvent.click(screen.getByLabelText('Mostrar Origem da aprovação'));
    expect(cabecalhos().slice(-2)).toEqual(['origem', 'acoes']);
    expect(cabecalhos()).toContain('filial');
  });

  it('sem escolha, a tabela recalcula o padrão quando a tela muda de tamanho', () => {
    abrirTela();
    expect(cabecalhos()).toContain('forma');
    act(() => { larguraJanela(1280); window.dispatchEvent(new Event('resize')); });
    expect(cabecalhos()).not.toContain('forma');
  });

  it('marcar colunas que não cabem: aparecem; rolagem horizontal só dentro do quadro; Vencimento/Descrição/Ações fixas', () => {
    larguraJanela(1280);
    abrirTela();
    expect(cabecalhos()).not.toContain('forma');
    fireEvent.click(screen.getByRole('button', { name: /Colunas/ }));
    for (const caixa of screen.getAllByLabelText(/^Mostrar /) as HTMLInputElement[]) if (!caixa.checked) fireEvent.click(caixa);
    expect(cabecalhos()).toEqual(expect.arrayContaining(['forma', 'competencia', 'filial', 'dataPagamento', 'marcar']));
    // Usuário do teste não é admin/aprovador: a coluna "Resumo do fechamento" nem aparece no seletor.
    expect(cabecalhos()).toHaveLength(COLUNAS_PAGAR.length - 1);
    expect(cabecalhos()).not.toContain('resumo');
    expect(screen.queryByText('sem espaço')).toBeNull();
    // a tabela é mais larga que a tela útil e rola dentro do próprio quadro
    expect(parseInt(tabela().style.minWidth, 10)).toBeGreaterThan(larguraDisponivel(1280));
    const quadro = document.querySelector('[data-tabela="contas-pagar"]')!;
    expect(quadro.className).toContain('overflow-auto');
    expect(quadro.className).not.toContain('overflow-x-hidden');
    expect(quadro.parentElement!.className).toContain('overflow-hidden'); // o cartão não deixa a página rolar
    expect(document.querySelector('[data-rolagem]')).toBeTruthy();
    const th = (id: string) => tabela().querySelector(`th[data-coluna="${id}"]`) as HTMLElement;
    expect(th('vencimento').className).toContain('sticky');
    expect(th('vencimento').style.left).toBe('36px');
    expect(th('descricao').style.left).toBe('128px');
    expect(th('acoes').className).toContain('sticky right-0');
    expect((tabela().querySelector('td[data-celula="vencimento"]') as HTMLElement).className).toContain('sticky');
    // desmarcar ajusta na hora
    fireEvent.click(screen.getByLabelText('Mostrar Filial'));
    expect(cabecalhos()).not.toContain('filial');
  });

  it('preferência salva é mantida ao recarregar a tela', async () => {
    larguraJanela(1280);
    const { unmount } = abrirTela();
    await waitFor(() => expect(Object.keys(localStorage).length >= 0).toBe(true));
    await act(async () => { await Promise.resolve(); }); // usuário carregado
    fireEvent.click(screen.getByRole('button', { name: /Colunas/ }));
    fireEvent.click(screen.getByLabelText('Mostrar Forma de pagamento'));
    expect(cabecalhos()).toContain('forma');
    unmount();
    abrirTela();
    await waitFor(() => expect(cabecalhos()).toContain('forma'));
    expect(cabecalhos()).not.toContain('filial');
  });
});

describe('Receitas: mesmas regras no hook', () => {
  it('estreita sem escolha: padrão que cabe; escolha aparece mesmo sem caber, com rolagem; Data e Descrição fixas', () => {
    larguraJanela(900);
    const { result } = renderHook(() => useColunas('receitas', COLUNAS_RECEITAS));
    // padrão: só as sempre visíveis (já ocupam toda a largura útil); nenhuma opcional
    expect(COLUNAS_RECEITAS.filter(c => !c.fixa).some(c => result.current.ver(c.id))).toBe(false);
    expect(COLUNAS_RECEITAS.filter(c => c.fixa).every(c => result.current.ver(c.id))).toBe(true);
    act(() => { result.current.alternar('filial'); });
    act(() => { result.current.alternar('competencia'); });
    act(() => { result.current.alternar('classificacao'); });
    act(() => { result.current.alternar('banco'); });
    expect(['filial', 'competencia', 'classificacao', 'banco'].every(id => result.current.ver(id))).toBe(true);
    expect(result.current.rolagem).toBe(true);
    // tela de 900px: só Seleção e Data ficam fixas (Seleção + Data + Descrição passariam da metade da largura útil)
    expect(result.current.fixaEsquerda('selecao')).toBe(0);
    expect(result.current.fixaEsquerda('data')).toBe(36);
    expect(result.current.fixaEsquerda('descricao')).toBeUndefined();
  });
  it('1280px com todas escolhidas: rolagem, Data e Descrição fixas', () => {
    larguraJanela(1280);
    const { result } = renderHook(() => useColunas('receitas', COLUNAS_RECEITAS));
    for (const c of COLUNAS_RECEITAS.filter(c => !c.fixa)) if (!result.current.ver(c.id)) act(() => { result.current.alternar(c.id); });
    expect(COLUNAS_RECEITAS.every(c => result.current.ver(c.id))).toBe(true);
    expect(result.current.rolagem).toBe(true);
    expect(result.current.fixaEsquerda('selecao')).toBe(0);
    expect(result.current.fixaEsquerda('data')).toBe(36);
    expect(result.current.fixaEsquerda('descricao')).toBe(136);
  });
  it('tela larga sem escolha: todas as colunas, menos "Resumo do fechamento" (oculta por padrão)', () => {
    const { result } = renderHook(() => useColunas('receitas', COLUNAS_RECEITAS));
    expect(COLUNAS_RECEITAS.every(c => result.current.ver(c.id) === !c.ocultaPorPadrao)).toBe(true);
    expect(result.current.ver('resumo')).toBe(false);
    expect(result.current.rolagem).toBe(false);
  });
});
