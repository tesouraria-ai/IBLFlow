import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';

const sb = vi.hoisted(() => ({ user: null as any }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { getUser: async () => ({ data: { user: sb.user } }), signOut: async () => ({}) }, rpc: async () => ({ data: false }) },
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));

import { nomeDeExibicao } from '@/hooks/use-is-admin';
import { TopBar } from '@/components/top-bar';

const nomeNoCabecalho = () => screen.findByText((_t, el) => !!el?.hasAttribute('data-usuario-logado'));
beforeEach(() => { cleanup(); });

describe('nome do usuário logado no cabeçalho', () => {
  it('usuário com nome mostra o nome (não o telefone)', async () => {
    sb.user = { id: 'u1', phone: '5599991881991', email: null, user_metadata: { nome: 'Jhonatan' } };
    render(<TopBar toggleSidebar={() => {}} />);
    const el = await nomeNoCabecalho();
    expect(el.textContent).toBe('Jhonatan');
    expect(el.getAttribute('title')).toBe('Jhonatan');
    expect(screen.queryByText('(99) 99188-1991')).toBeNull();
    expect(nomeDeExibicao({ phone: '5599974007824', user_metadata: { nome: 'Muriell' } })).toBe('Muriell');
  });

  it('sem nome mostra o telefone formatado', async () => {
    sb.user = { id: 'u2', phone: '5599974007824', email: null, user_metadata: {} };
    render(<TopBar toggleSidebar={() => {}} />);
    expect((await nomeNoCabecalho()).textContent).toBe('(99) 97400-7824');
    expect(nomeDeExibicao({ phone: '5599974007824', user_metadata: { nome: '   ' } })).toBe('(99) 97400-7824');
    expect(nomeDeExibicao({ email: 'antigo@x.com', user_metadata: {} })).toBe('antigo@x.com');
  });

  it('nome longo é truncado com reticências e o nome completo fica no título', async () => {
    const longo = 'Otavio Socorro Alves Santa Rosa de Albuquerque e Mello';
    sb.user = { id: 'u3', phone: '5599991881991', user_metadata: { nome: longo } };
    render(<TopBar toggleSidebar={() => {}} />);
    const el = await nomeNoCabecalho();
    await waitFor(() => expect(el.getAttribute('title')).toBe(longo));
    expect(el.className).toContain('truncate');        // text-overflow: ellipsis
    expect(el.className).toMatch(/max-w-\[\d+px\]/);   // largura máxima: o excesso vira "…"
  });
});
