import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, cleanup, waitFor } from '@testing-library/react';

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { getUser: async () => ({ data: { user: { id: 'u1', phone: '5599991881991', user_metadata: { nome: 'Ana' } } } }), signOut: async () => ({}) }, rpc: async () => ({ data: false }) },
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));

import { TopBar } from '@/components/top-bar';
import { AvisoConexao } from '@/components/aviso-conexao';
import { useStore } from '@/lib/store';
import { _reiniciarConexao, definirVerificador } from '@/lib/conexao';

const indicador = () => document.querySelector('[data-conexao]') as HTMLElement;

describe('indicador de conexão da barra superior', () => {
  beforeEach(() => { cleanup(); _reiniciarConexao(); useStore.setState({ modoLocal: false } as any); });

  it('verificação com o servidor falhando (navigator.onLine true): "Sem conexão", junto com a faixa', async () => {
    definirVerificador(async () => false);
    render(<><TopBar toggleSidebar={() => {}} /><AvisoConexao /></>);
    await waitFor(() => expect(indicador().textContent).toBe('Sem conexão'));
    expect(indicador().getAttribute('data-conexao')).toBe('sem_conexao');
    expect(document.querySelector('[data-aviso-conexao]')!.textContent).toContain('Sem conexão: os dados podem estar desatualizados.');
  });

  it('começa "Conectado"; evento offline vira "Sem conexão" na hora; online com verificação ok volta a "Conectado"', async () => {
    definirVerificador(async () => true);
    render(<TopBar toggleSidebar={() => {}} />);
    expect(indicador().textContent).toBe('Conectado');
    await act(async () => {});
    act(() => { window.dispatchEvent(new Event('offline')); });
    expect(indicador().textContent).toBe('Sem conexão');
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(indicador().textContent).toBe('Conectado');
  });

  it('modo local: continua "Modo local", sem o indicador de conexão', async () => {
    useStore.setState({ modoLocal: true } as any);
    definirVerificador(async () => false);
    render(<TopBar toggleSidebar={() => {}} />);
    await act(async () => {});
    expect(indicador().getAttribute('data-conexao')).toBe('local');
    expect(indicador().textContent).toBe('Modo local');
  });
});
