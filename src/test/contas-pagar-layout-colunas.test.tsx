import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup, fireEvent, waitFor } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

const sb = vi.hoisted(() => ({ movimentos: [] as any[], userId: 'u-1' }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: sb.userId, user_metadata: { nome: 'Ana' } } } }) },
    rpc: async () => ({ data: false, error: null }),
    from: () => { const q: any = { select: () => q, eq: () => q, in: () => q, order: () => q, limit: () => q, then: (ok: any) => Promise.resolve({ data: [], error: null }).then(ok) }; return q; },
  },
}));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x' }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
vi.mock('@/hooks/use-lancamentos-filtro', async () => { const { completosDe } = await import('./completos-mock'); return { useLancamentosDoFiltro: () => ({ movimentos: sb.movimentos, carregando: false, completos: completosDe(() => sb.movimentos) }) }; });
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-08-15T12:00:00-03:00') });  // calendário de Brasília = mês dos fixtures
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: () => {}, error: () => {}, info: () => {} } }));

import { useStore } from '@/lib/store';
import { ContasPagar, COLUNAS_PAGAR } from '@/components/pages/contas-pagar';
import { aplicarPreferencia, lerPreferencia } from '@/lib/colunas';

const LONGA = `FORNECEDOR XPTO - COD. BARRA: 75691.43451 01013.345678 90123.456789 1 99990001268783 - ${'texto longo '.repeat(40)}`.slice(0, 500);
const mov = (x: Partial<Movimento> & Record<string, unknown> = {}): Movimento => ({
  id: 'm1', classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia elétrica e iluminação pública da filial', item: 'Conta de luz', formaPagamento: 'Boleto',
  banco: 'AÇAILÂNDIA / 21754-9', centroCusto: '', competencia: '2026-08', filial: 'Filial - Açailândia', valor: 999999.99,
  dataLancamento: '2026-08-20', dataVencimento: '2026-08-20', dataPagamento: '', status: 'pendente', origem: 'manual', empresaNome: 'RA', lote: 'MANUAL-1', ...x,
} as Movimento);
const janela = (px: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: px });
function abrir(movs: Movimento[]) {
  sb.movimentos = movs;
  useStore.setState({ mesAno: '2026-08', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoDespesas: [], updateMovimento: () => {} } as any);
  render(<ContasPagar />);
  return screen.getByRole('table', { name: 'Contas a pagar' });
}
beforeEach(() => { cleanup(); janela(1280); try { localStorage.clear(); } catch { /* */ } });

describe('Contas a Pagar · layout das colunas', () => {
  it('Valor: R$ 999.999,99 completo, em uma linha, alinhado à direita, com largura fixa', () => {
    const t = abrir([mov()]);
    const cel = t.querySelector('td[data-celula="valor"]') as HTMLElement;
    expect(cel.textContent).toBe('R$ 999.999,99'.replace(' ', ' '));
    expect(cel.className).toMatch(/whitespace-nowrap/);
    expect(cel.className).toMatch(/text-right/);
    expect(t.querySelector('col[data-col="valor"]')!.getAttribute('style')).toContain('width: 132px');
    expect(t.querySelector('col[data-col="vencimento"]')!.getAttribute('style')).toContain('width: 92px');
    expect(t.querySelector('col[data-col="descricao"]')!.getAttribute('style')).toBeNull(); // ocupa o resto
  });

  it('descrição de 500 caracteres fica truncada (2 linhas) com o texto completo no tooltip e no detalhe', async () => {
    expect(LONGA).toHaveLength(500);
    const t = abrir([mov({ item: LONGA })]);
    const desc = t.querySelector('[data-descricao]') as HTMLElement;
    expect(desc.className).toContain('line-clamp-2');
    expect(desc.className.split(/\s+/)).not.toContain('block'); // "block" anularia o line-clamp (display)
    expect(desc.getAttribute('title')).toBe(LONGA);
    expect(t.querySelector('[data-id-lancamento] span')!.className).toContain('truncate'); // ID não empurra colunas
    fireEvent.click(desc);
    const dlg = await screen.findByRole('dialog');
    expect(dlg.querySelector('[data-campo="descricao"] dd')!.textContent).toBe(LONGA);
    expect(dlg.querySelector('[data-campo="codigo-barras"] dd')!.textContent).toBe('75691434510101334567890123456789199990001268783');
  });

  it('textos longos (plano, banco, filial) truncados com o texto completo no tooltip', () => {
    janela(1920);
    const t = abrir([mov()]);
    const plano = t.querySelector('td[data-celula="plano"] span') as HTMLElement;
    expect(plano.className).toContain('truncate');
    expect(plano.getAttribute('title')).toBe('Energia elétrica e iluminação pública da filial');
  });

  it.each([800, 1280, 1920])('coluna Ações sempre presente (%ipx), fixada à direita', px => {
    janela(px);
    const t = abrir([mov()]);
    expect(t.querySelector('th[data-coluna="acoes"]')!.className).toContain('sticky right-0');
    expect(within(t.querySelector('td[data-acoes]') as HTMLElement).getByRole('button', { name: 'Editar' })).toBeTruthy();
    expect(t.querySelector('td[data-celula="valor"]')).toBeTruthy();
  });

  it('ocultar uma coluna pelo seletor não oculta Valor nem Ações (que nem aparecem para ocultar)', () => {
    janela(1920);
    const t = abrir([mov()]);
    fireEvent.click(screen.getByRole('button', { name: /Colunas/ }));
    for (const fixa of ['Valor', 'Ações', 'Vencimento', 'Descrição', 'Status']) expect(screen.queryByLabelText(`Mostrar ${fixa}`)).toBeNull();
    // Em 1920px a Filial é visível por padrão e "Origem da aprovação" começa oculta; aqui ocultamos as secundárias.
    for (const sec of ['Filial', 'Plano', 'Forma de pagamento', 'Competência']) {
      fireEvent.click(screen.getByLabelText(`Mostrar ${sec}`));
    }
    const ths = [...t.querySelectorAll('th')].map(th => th.getAttribute('data-coluna'));
    expect(ths).not.toContain('filial'); expect(ths).not.toContain('plano'); expect(ths).not.toContain('origem');
    expect(ths).toEqual(expect.arrayContaining(['valor', 'acoes', 'vencimento', 'descricao', 'status']));
  });

  it('ordem e largura escolhidas ficam salvas por usuário; erro na preferência volta ao padrão', async () => {
    janela(1920);
    abrir([mov()]);
    fireEvent.click(screen.getByRole('button', { name: /Colunas/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Subir Plano' }));
    const largura = screen.getByLabelText('Largura de Banco (px)') as HTMLInputElement;
    fireEvent.change(largura, { target: { value: '180' } }); fireEvent.blur(largura);
    await waitFor(() => expect(lerPreferencia('contas-pagar', 'u-1')).toMatchObject({ larguras: { banco: 180 } }));
    expect(lerPreferencia('contas-pagar', 'u-1')!.ordem!.slice(0, 2)).toEqual(['plano', 'classificacao']);
    const t = screen.getByRole('table', { name: 'Contas a pagar' });
    expect([...t.querySelectorAll('th')].map(th => th.getAttribute('data-coluna')).slice(3, 5)).toEqual(['plano', 'classificacao']);
    expect(t.querySelector('col[data-col="banco"]')!.getAttribute('style')).toContain('width: 180px');
    // preferência corrompida → padrão
    localStorage.setItem('cf-colunas:contas-pagar:u-2', '{quebrado');
    expect(lerPreferencia('contas-pagar', 'u-2')).toBeNull();
    expect(aplicarPreferencia(COLUNAS_PAGAR, null).map(c => c.id)).toEqual(COLUNAS_PAGAR.map(c => c.id));
  });
});
