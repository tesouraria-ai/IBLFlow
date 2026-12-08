import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';

// Hooks de período simulados: registram com que critério/referência cada tela pede os dados (dados sintéticos vazios).
const sb = vi.hoisted(() => ({ chamadasResumo: [] as [string, string, string][], chamadasDia: [] as string[], chamadasSaldo: [] as string[] }));
vi.mock('@/integrations/supabase/client', () => {
  const q: any = {};
  for (const op of ['select', 'eq', 'order', 'limit', 'range', 'is', 'or', 'gte', 'lt', 'lte', 'in', 'ilike', 'not', 'filter']) q[op] = () => q;
  q.then = (ok: any, erro: any) => Promise.resolve({ data: [], error: null, count: 0 }).then(ok, erro);
  q.maybeSingle = async () => ({ data: null, error: null });
  return { supabase: { from: () => q, rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function (sem função no banco simulado)' } }), auth: { getUser: async () => ({ data: { user: null } }) } } };
});
vi.mock('@/hooks/use-periodo', async orig => ({
  ...(await orig<typeof import('@/hooks/use-periodo')>()),
  useResumoMes: (criterio: string, referencia: string, mes: string) => { sb.chamadasResumo.push([criterio, referencia, mes]); return { resumo: undefined, carregando: false }; },
  useMovimentosDoDia: (_dia: string | null, referencia: string) => { sb.chamadasDia.push(referencia); return { movimentos: [], carregando: false }; },
  useSaldoDiarioConta: (_m: string, _c: unknown, referencia: string) => { sb.chamadasSaldo.push(referencia); return { saldo: null, carregando: false }; },
  useMovimentosDoPeriodo: () => ({ movimentos: [], carregando: false }),
}));
vi.mock('@/lib/resumo-mes', async (orig) => ({ ...(await orig<typeof import('@/lib/resumo-mes')>()), carregarTransferenciasDoMes: async () => [], carregarEmAbertoDoMes: async () => [], carregarReceitasForaDoMes: async () => [] }));
vi.mock('@/components/card-orcamento', () => ({ CardOrcamento: () => null }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x', useNomeUsuario: () => 'Ana' }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));

import { useStore } from '@/lib/store';
import { VisaoGeral } from '@/components/pages/visao-geral';
import { CalendarioConciliacao } from '@/components/pages/calendario';
import { ResumoPorTipo } from '@/components/resumo-por-tipo';

(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

// A Visão Geral chama o resumo duas vezes por render: primeiro o da visão (modo do topo), depois o do card de conciliação (sempre pagamento).
const ultimoResumo = () => sb.chamadasResumo.at(-2)!;

beforeEach(() => {
  cleanup();
  sb.chamadasResumo = []; sb.chamadasDia = []; sb.chamadasSaldo = [];
  useStore.setState({ mesAno: '2026-10', empresaSelecionada: 'Todas', atividades: [], bancos: [], empresas: [], agregados: [], modoCompetencia: false, dataReferencia: 'pagamento' } as any);
});

describe('Visão Geral · segue o botão do topo; o app abre em Competência', () => {
  it('o estado inicial do store é Competência', async () => {
    vi.resetModules();
    const { useStore: storeNovo } = await import('@/lib/store');
    expect(storeNovo.getState().modoCompetencia).toBe(true);
  });

  it('sem botão próprio na tela; lê o modo do store e muda junto com o botão do topo', () => {
    useStore.setState({ modoCompetencia: true } as any);
    render(<VisaoGeral onNavigate={() => {}} />);
    expect(screen.queryByRole('group', { name: 'Visão da Visão Geral' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Caixa' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Competência' })).toBeNull();
    expect(ultimoResumo()).toEqual(['competencia', 'pagamento', '2026-10']);
    expect(document.body.textContent).toContain('Receitas e despesas por competência');

    act(() => useStore.getState().setModoCompetencia(false)); // botão do topo → Caixa
    expect(ultimoResumo()).toEqual(['pagamento', 'pagamento', '2026-10']);
    expect(document.body.textContent).toContain('visão Caixa');

    act(() => useStore.getState().setModoCompetencia(true)); // botão do topo → Competência
    expect(ultimoResumo()[0]).toBe('competencia');
  });
});

describe('Resumo por tipo · só o botão do topo', () => {
  it('sem o par Caixa/Competência na tela; o título segue o modo do store', () => {
    useStore.setState({ modoCompetencia: true } as any);
    render(<ResumoPorTipo />);
    expect(screen.queryByRole('group', { name: 'Caixa ou competência' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Caixa' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Competência' })).toBeNull();
    expect(document.body.textContent).toContain('Resumo por empresa · Competência 10/2026');
    act(() => useStore.getState().setModoCompetencia(false));
    expect(document.body.textContent).toContain('Resumo por empresa · Caixa 10/2026');
  });
});

describe('Calendário · sempre pela data de pagamento', () => {
  it('sem o campo "Data de referência"; resumo, saldo e lista do dia por pagamento mesmo com o global em lançamento', () => {
    useStore.setState({ dataReferencia: 'lancamento' } as any);
    render(<CalendarioConciliacao />);
    expect(screen.queryByRole('group', { name: 'Data de referência' })).toBeNull();
    expect(screen.queryByText('Data de referência')).toBeNull();
    expect(sb.chamadasResumo.length).toBeGreaterThan(0);
    expect(sb.chamadasResumo.every(([c, r]) => c === 'pagamento' && r === 'pagamento')).toBe(true);
    expect(sb.chamadasDia.every(r => r === 'pagamento')).toBe(true);
    expect(sb.chamadasSaldo.every(r => r === 'pagamento')).toBe(true);
    // o estado global (Conciliação, Relatórios, Comparativo) continua como estava
    expect(useStore.getState().dataReferencia).toBe('lancamento');
  });
});
