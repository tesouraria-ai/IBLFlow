import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';

const sb = vi.hoisted(() => ({ navigate: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { signInWithPassword: vi.fn(), getUser: async () => ({ data: { user: null } }) } },
}));
vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (opcoes: any) => ({ options: opcoes }),
  useNavigate: () => sb.navigate,
  useSearch: () => ({}),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const servidor = vi.hoisted(() => ({ existe: vi.fn(), criar: vi.fn(), mapa: new Map<unknown, unknown>() }));
vi.mock('@tanstack/react-start', () => {
  const cadeia: any = { middleware: () => cadeia, inputValidator: () => cadeia, handler: (h: any) => h };
  return {
    createServerFn: () => cadeia,
    useServerFn: (fn: any) => servidor.mapa.get(fn) ?? fn,
  };
});
vi.mock('@/integrations/supabase/auth-middleware', () => ({ requireSupabaseAuth: {} }));

import { AuthPage } from '@/routes/auth';
import * as primeiroAcesso from '@/lib/primeiro-acesso.functions';

const ID = '11111111-1111-4111-8111-111111111111';
const entrada = { nome: 'Ana Souza', telefone: '+5598988887777', senha: 'senhaForte1', confirmacao: 'senhaForte1' };

function clienteFake(admins: number, promocao: { data: boolean | null; error: any } = { data: true, error: null }) {
  const eq = vi.fn(async () => ({ count: admins, error: null }));
  const select = vi.fn(() => ({ eq }));
  const createUser = vi.fn(async () => ({ data: { user: { id: ID } }, error: null }));
  const deleteUser = vi.fn(async () => ({ data: {}, error: null }));
  const rpc = vi.fn(async () => promocao);
  return { auth: { admin: { createUser, deleteUser } }, from: vi.fn(() => ({ select })), rpc, createUser, deleteUser, eq };
}

beforeEach(() => {
  cleanup();
  servidor.existe.mockReset();
  servidor.criar.mockReset();
  servidor.existe.mockResolvedValue({ existe: true });
  servidor.criar.mockResolvedValue({ ok: true });
  servidor.mapa = new Map<unknown, unknown>([
    [primeiroAcesso.existeAdmin, servidor.existe],
    [primeiroAcesso.criarPrimeiroAdmin, servidor.criar],
  ]);
});

describe('primeiro acesso na tela de login', () => {
  const abrirFormulario = async () => {
    servidor.existe.mockResolvedValue({ existe: false });
    render(<AuthPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Criar primeiro administrador' }));
  };

  it('sem admin mostra o link, valida senha e confirmação e envia os dados normalizados', async () => {
    await abrirFormulario();
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Ana Souza' } });
    fireEvent.change(screen.getByLabelText('Telefone'), { target: { value: '98988887777' } });
    fireEvent.change(screen.getByLabelText('Senha'), { target: { value: 'curta' } });
    fireEvent.change(screen.getByLabelText('Confirmar senha'), { target: { value: 'curta' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar administrador' }));
    expect(servidor.criar).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Senha'), { target: { value: 'senhaForte1' } });
    fireEvent.change(screen.getByLabelText('Confirmar senha'), { target: { value: 'senhaDiferente1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar administrador' }));
    expect(servidor.criar).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Confirmar senha'), { target: { value: 'senhaForte1' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Criar administrador' })); });
    expect(servidor.criar).toHaveBeenCalledWith({ data: entrada });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Criar primeiro administrador' })).toBeNull());
    expect((screen.getByLabelText('Telefone') as HTMLInputElement).value).toBe('(98) 98888-7777');
    expect((screen.getByLabelText('Senha') as HTMLInputElement).value).toBe('');
  });

  it('com admin não mostra o link', async () => {
    render(<AuthPage />);
    await waitFor(() => expect(servidor.existe).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('button', { name: 'Criar primeiro administrador' })).toBeNull();
  });
});

describe('primeiro acesso no servidor', () => {
  it('se já existe admin, rejeita antes de criar usuário', async () => {
    const admin = clienteFake(1);
    await expect(primeiroAcesso.executarCriarPrimeiroAdmin(entrada, admin)).rejects.toThrow(/Já existe um administrador/);
    expect(admin.createUser).not.toHaveBeenCalled();
  });

  it('sem admin cria o usuário confirmado, promove pelo banco e retorna somente ok', async () => {
    const admin = clienteFake(0);
    await expect(primeiroAcesso.executarCriarPrimeiroAdmin(entrada, admin)).resolves.toEqual({ ok: true });
    expect(admin.createUser).toHaveBeenCalledWith({
      phone: '5598988887777',
      password: 'senhaForte1',
      phone_confirm: true,
      user_metadata: { nome: 'Ana Souza' },
    });
    expect(admin.rpc).toHaveBeenCalledWith('promover_primeiro_admin', { _user_id: ID });
  });

  it('em corrida, apaga o usuário recém-criado se a promoção atômica retornar false', async () => {
    const admin = clienteFake(0, { data: false, error: null });
    await expect(primeiroAcesso.executarCriarPrimeiroAdmin(entrada, admin)).rejects.toThrow(/Já existe um administrador/);
    expect(admin.deleteUser).toHaveBeenCalledWith(ID);
  });
});
