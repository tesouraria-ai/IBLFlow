import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { IndicadorCarregamento } from '@/components/indicador-carregamento';

describe('IndicadorCarregamento', () => {
  beforeEach(() => cleanup());

  it('ícone grande e o texto abaixo, fixo no centro da janela, sem bloquear cliques', () => {
    render(<IndicadorCarregamento texto="Carregando…" />);
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('Carregando…');
    // ícone grande (48 px) antes do texto
    const icone = status.querySelector('svg')!;
    expect(icone.getAttribute('class')).toMatch(/h-12 w-12/);
    expect(icone.getAttribute('class')).toMatch(/animate-spin/);
    expect(status.className).toMatch(/flex-col items-center/);
    expect(status.lastElementChild!.tagName).toBe('P');
    // camada fixa sobre a janela inteira, cartão no centro, por cima do conteúdo e sem bloquear cliques
    // (m-0!: anula a margem que o space-y-6 da tela daria à camada e encolheria o inset-0)
    const area = document.querySelector('[data-carregando-conteudo]')!;
    const classes = area.className.split(/\s+/);
    for (const c of ['fixed', 'inset-0', 'z-50', 'm-0!', 'flex', 'items-center', 'justify-center', 'pointer-events-none']) expect(classes).toContain(c);
    // sem altura zero, margem negativa ou sticky (não ocupa espaço nem puxa o cabeçalho)
    for (const c of ['h-0', '-mb-6', 'sticky', 'top-1/2']) expect(classes).not.toContain(c);
    // o cartão é filho direto da camada (sem translate)
    expect(status.parentElement).toBe(area);
  });

  it('tela inteira (carregamento do app): centro da tela', () => {
    render(<IndicadorCarregamento telaInteira texto="Carregando ConciliaFlow…" />);
    const tela = document.querySelector('[data-carregando-tela]')!;
    expect(tela.className).toMatch(/min-h-screen flex items-center justify-center/);
    expect(screen.getByRole('status').textContent).toBe('Carregando ConciliaFlow…');
  });

  it('não aparece quando não está carregando', () => {
    render(<IndicadorCarregamento ativo={false} />);
    expect(screen.queryByRole('status')).toBeNull();
  });
});

// ---------------- Tela: Contas a Pagar (carregamento do mês simulado) ----------------
const sb = vi.hoisted(() => ({ carregando: true }));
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
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: [], carregando: sb.carregando }) }));
vi.mock('@/hooks/use-lancamentos-filtro', () => ({ useLancamentosDoFiltro: () => ({ movimentos: [], carregando: sb.carregando }) }));
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-15T12:00:00-03:00') });  // calendário de Brasília = mês dos fixtures
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));

import { useStore } from '@/lib/store';
import { ContasPagar } from '@/components/pages/contas-pagar';

(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

describe('Contas a Pagar · indicador de carregamento do mês', () => {
  beforeEach(() => {
    cleanup();
    useStore.setState({ mesAno: '2026-11', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoDespesas: [], planoReceitas: [], empresas: [] } as any);
  });

  it('carregando: mostra o indicador grande "Carregando o mês…" no centro do conteúdo', () => {
    sb.carregando = true;
    render(<ContasPagar />);
    const indicador = document.querySelector('[data-carregando-conteudo] [data-indicador-carregamento]')!;
    expect(indicador.textContent).toBe('Carregando o mês…');
  });

  it('carregado: o indicador some (a lógica de carregamento é a mesma)', () => {
    sb.carregando = false;
    render(<ContasPagar />);
    expect(document.querySelector('[data-indicador-carregamento]')).toBeNull();
  });
});
