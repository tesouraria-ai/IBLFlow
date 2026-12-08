import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react';

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { getUser: async () => ({ data: { user: null } }), signOut: async () => ({}) }, rpc: async () => ({ data: false }) },
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));

import { mesAtual } from '@/lib/mes-atual';

beforeEach(() => { cleanup(); });

describe('mês padrão: sempre o mês atual', () => {
  it('mês atual pela data do dispositivo no fuso de São Paulo', () => {
    expect(mesAtual(new Date('2026-11-01T02:00:00Z'))).toBe('2026-10'); // 31/10 23h em São Paulo
    expect(mesAtual(new Date('2026-11-01T03:00:00Z'))).toBe('2026-11');
    expect(mesAtual(new Date('2027-01-15T12:00:00Z'))).toBe('2027-01');
  });

  it('mês inicial é o atual, mesmo com um mês antigo gravado no navegador', async () => {
    for (const k of ['mesAno', 'cf-mes', 'cf-mesAno', 'conciliaflow-store']) localStorage.setItem(k, k === 'conciliaflow-store' ? JSON.stringify({ state: { mesAno: '2025-01' } }) : '2025-01');
    sessionStorage.setItem('mesAno', '2025-01');
    vi.resetModules();
    const { useStore } = await import('@/lib/store');
    const { mesAtual: atual } = await import('@/lib/mes-atual');
    expect(useStore.getState().mesAno).toBe(atual());
    expect(useStore.getState().mesAno).not.toBe('2025-01');
    localStorage.clear(); sessionStorage.clear();
  });

  it('troca de mês funciona na sessão e não é gravada no navegador', async () => {
    vi.resetModules();
    const { useStore } = await import('@/lib/store');
    act(() => useStore.getState().setMesAno('2026-03'));
    expect(useStore.getState().mesAno).toBe('2026-03');
    expect(Object.keys(localStorage).some(k => (localStorage.getItem(k) ?? '').includes('2026-03'))).toBe(false);
    vi.resetModules();
    const novo = await import('@/lib/store');
    expect(novo.useStore.getState().mesAno).toBe(mesAtual()); // nova sessão: volta ao atual
  });

  it('"Voltar ao mês atual" só aparece com outro mês selecionado', async () => {
    vi.resetModules();
    const { useStore } = await import('@/lib/store');
    const { TopBar } = await import('@/components/top-bar');
    render(<TopBar toggleSidebar={() => {}} />);
    expect(screen.queryByText('Voltar ao mês atual')).toBeNull();
    act(() => useStore.getState().setMesAno('2025-06'));
    const botao = await screen.findByText('Voltar ao mês atual');
    fireEvent.click(botao);
    expect(useStore.getState().mesAno).toBe(mesAtual());
    expect(screen.queryByText('Voltar ao mês atual')).toBeNull();
  });
});
