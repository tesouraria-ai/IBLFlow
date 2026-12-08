// Desempenho do Comparativo: as cargas extras de cada mês (transferências, em aberto, depósitos/outras receitas, base
// do abatimento, retiradas) são buscadas UMA vez por mês, em paralelo, e reaproveitadas pelos 3 meses comparados e
// pelos 2 calendários em lista; enquanto o mês carrega, os totais ficam no esqueleto.
import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';

// Banco falso: registra cada consulta de lançamentos (o filtro .or traz o mês) e só responde quando liberado.
const sb = vi.hoisted(() => ({ consultas: [] as string[], liberar: [] as (() => void)[] }));
vi.mock('@/integrations/supabase/client', () => {
  const fechados: any = { select: () => fechados, order: () => fechados, then: (ok: any) => Promise.resolve({ data: [], error: null }).then(ok) };
  const consulta = () => {
    let filtro = '';
    const q: any = {
      select: () => q, order: () => q, gte: (_c: string, v: string) => { filtro += ` ${v}`; return q; }, lte: () => q, eq: () => q, is: () => q,
      or: (f: string) => { filtro += f; return q; },
      range: () => { sb.consultas.push(filtro); return new Promise(ok => sb.liberar.push(() => ok({ data: [], error: null }))); },
    };
    return q;
  };
  return { supabase: { from: (t: string) => (t === 'movimentos' ? consulta() : fechados), rpc: async () => ({ data: null, error: { code: 'PGRST202' } }), auth: { getUser: async () => ({ data: { user: null } }) } } };
});
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
import { chaveResumo, useStore } from '@/lib/store';
import { resumirMes } from '@/lib/resumo-mes';
import { Comparativo } from '@/components/pages/comparativo';

const mesDaConsulta = (f: string) => {
  // Base do abatimento: janela de 10 dias antes a 5 dias depois do mês (o mês = início da janela + 10 dias).
  if (/retorno/i.test(f)) { const ini = new Date(`${/ (\d{4}-\d{2}-\d{2})/.exec(f)![1]}T12:00:00Z`); ini.setUTCDate(ini.getUTCDate() + 10); return ini.toISOString().slice(0, 7); }
  return /competencia\.eq\.(\d{4}-\d{2})/.exec(f)?.[1] ?? '?';
};

describe('Comparativo: cargas por mês em cache', () => {
  it('3 meses comparados + 2 calendários: 5 cargas por mês, cada mês uma vez, todas em paralelo; esqueleto até chegar', async () => {
    const meses = ['2026-09', '2026-10', '2026-11'];
    const resumos = Object.fromEntries(meses.map(m => [chaveResumo('competencia', 'pagamento', m), { status: 'ok', resumo: resumirMes([], m, 'competencia', 'pagamento') }]));
    useStore.setState({ mesAno: '2026-11', empresaSelecionada: 'Todas', dataReferencia: 'pagamento', agregados: [], resumos, cargas: {}, empresas: [], bancos: [] } as any);
    render(<Comparativo />);
    // Nada respondeu ainda e já há 21 consultas em andamento: 5 cargas × 3 meses + 6 de lançamentos dos calendários, todas ao mesmo tempo.
    await waitFor(() => expect(sb.consultas).toHaveLength(21));
    await act(async () => { await new Promise(r => setTimeout(r, 50)); });
    expect(sb.consultas).toHaveLength(21);
    const porMes = sb.consultas.reduce<Record<string, number>>((t, f) => { const m = mesDaConsulta(f); t[m] = (t[m] ?? 0) + 1; return t; }, {});
    // '?' = lançamentos brutos dos 2 calendários (o filtro não traz o mês): 6 consultas, sem repetir.
    expect(porMes).toEqual({ '?': 6, '2026-09': 5, '2026-10': 5, '2026-11': 5 });
    expect(screen.getByTestId('total-receitas-2026-11').textContent).not.toMatch(/R\$/); // esqueleto
    await act(async () => { for (const ok of sb.liberar) ok(); });
    await waitFor(() => expect(screen.getByTestId('total-receitas-2026-11').textContent).toMatch(/R\$/));
    await act(async () => { await new Promise(r => setTimeout(r, 50)); });
    expect(sb.consultas).toHaveLength(21); // os calendários (nov e out) reaproveitaram: nenhuma consulta a mais (cargas e lançamentos já estavam no cache)
  });
});
