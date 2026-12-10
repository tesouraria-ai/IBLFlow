import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';

const sb = vi.hoisted(() => ({ signIn: vi.fn(), isAdmin: true, navigate: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { signInWithPassword: sb.signIn, getUser: async () => ({ data: { user: null } }) },
    rpc: async () => ({ data: sb.isAdmin, error: null }),
  },
}));
vi.mock('@tanstack/react-router', () => ({ createFileRoute: () => (opcoes: any) => ({ options: opcoes }), useNavigate: () => sb.navigate, useSearch: () => ({}) }));
const servidor = vi.hoisted(() => ({ criar: vi.fn(), redefinir: vi.fn(), definir: vi.fn(), listar: vi.fn(), existeAdmin: vi.fn(), mapa: new Map<unknown, unknown>() }));
vi.mock('@tanstack/react-start', () => {
  const cadeia: any = { middleware: () => cadeia, inputValidator: () => cadeia, handler: (h: any) => h };
  return {
    createServerFn: () => cadeia,
    useServerFn: (fn: any) => servidor.mapa.get(fn) ?? fn,
  };
});
vi.mock('@/integrations/supabase/auth-middleware', () => ({ requireSupabaseAuth: {} }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => sb.isAdmin, useUserEmail: () => '(98) 98888-7777' }));

import { digitosNacionais, exibirTelefone, mascararTelefone, paraE164, telefoneValido } from '@/lib/telefone';
import { AuthPage } from '@/routes/auth';
import * as admin from '@/lib/admin.functions';
import * as primeiroAcesso from '@/lib/primeiro-acesso.functions';
import { UsuariosAdmin } from '@/components/usuarios-admin';

beforeEach(() => {
  cleanup();
  sb.signIn.mockReset();
  sb.isAdmin = true;
  [servidor.criar, servidor.redefinir, servidor.definir, servidor.listar, servidor.existeAdmin].forEach(f => f.mockReset());
  servidor.existeAdmin.mockResolvedValue({ existe: true });
  servidor.mapa = new Map<unknown, unknown>([[primeiroAcesso.existeAdmin, servidor.existeAdmin]]);
});

describe('telefone', () => {
  it('máscara (XX) XXXXX-XXXX enquanto digita, inclusive colando com +55', () => {
    expect(mascararTelefone('9')).toBe('(9');
    expect(mascararTelefone('989')).toBe('(98) 9');
    expect(mascararTelefone('98988887777')).toBe('(98) 98888-7777');
    expect(mascararTelefone('+55 (98) 98888-7777')).toBe('(98) 98888-7777');
    expect(mascararTelefone('989888877779999')).toBe('(98) 98888-7777');
    expect(digitosNacionais('+5598988887777')).toBe('98988887777');
  });

  it('E.164 só para celular válido (DDD sem zero + 9 dígitos começando com 9)', () => {
    expect(paraE164('(98) 98888-7777')).toBe('+5598988887777');
    expect(paraE164('(11) 91234-5678')).toBe('+5511912345678');
    for (const invalido of ['', '(98) 9888-7777', '(98) 88888-7777', '(08) 98888-7777', '(98) 9888', 'abc']) {
      expect(telefoneValido(invalido)).toBe(false);
      expect(paraE164(invalido)).toBeNull();
    }
    expect(exibirTelefone('5598988887777')).toBe('(98) 98888-7777'); // o Supabase guarda sem "+"
  });
});

describe('tela de login', () => {
  const preencher = (telefone: string, senha: string) => {
    fireEvent.change(screen.getByLabelText('Telefone'), { target: { value: telefone } });
    fireEvent.change(screen.getByLabelText('Senha'), { target: { value: senha } });
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  };

  it('telefone com máscara; envia E.164 + senha para signInWithPassword', async () => {
    sb.signIn.mockResolvedValue({ error: null });
    render(<AuthPage />);
    fireEvent.change(screen.getByLabelText('Telefone'), { target: { value: '98988887777' } });
    expect((screen.getByLabelText('Telefone') as HTMLInputElement).value).toBe('(98) 98888-7777');
    preencher('98988887777', 'senhaForte1');
    await waitFor(() => expect(sb.signIn).toHaveBeenCalledWith({ phone: '+5598988887777', password: 'senhaForte1' }));
    await waitFor(() => expect(sb.navigate).toHaveBeenCalledWith({ to: '/app', replace: true }));
  });

  it('telefone inválido não é enviado', () => {
    render(<AuthPage />);
    preencher('9898888', 'senhaForte1');
    expect(sb.signIn).not.toHaveBeenCalled();
  });

  it('sem campo de email e sem recuperação por email', () => {
    render(<AuthPage />);
    expect(screen.queryByLabelText(/email/i)).toBeNull();
    expect(screen.queryByText(/esqueci minha senha/i)).toBeNull();
    expect(screen.queryByText(/enviar link/i)).toBeNull();
    expect(document.querySelector('input[type="email"]')).toBeNull();
  });
});

describe('criação e redefinição de acesso (servidor)', () => {
  const contexto = (ehAdmin: boolean) => ({ userId: 'u-1', supabase: { rpc: vi.fn(async () => ({ data: ehAdmin, error: null })) } });
  const clienteAdmin = () => {
    const upsert = vi.fn(async () => ({ error: null }));
    const neq = vi.fn(async () => ({ error: null }));
    const remover = vi.fn(() => ({ eq: () => ({ neq }) }));
    return {
      upsert, neq,
      auth: { admin: { createUser: vi.fn(async () => ({ data: { user: { id: '11111111-1111-4111-8111-111111111111' } }, error: null })), updateUserById: vi.fn(async () => ({ data: {}, error: null })) } },
      from: vi.fn(() => ({ upsert, delete: remover })),
    };
  };
  const novo = { nome: 'Ana Souza', telefone: '+5598988887777', papel: 'user' as const, senha: 'senhaForte1' };
  const ID = '22222222-2222-4222-8222-222222222222';

  it('cria com telefone confirmado, senha e nome; papel "user" fica com a trigger', async () => {
    const c = clienteAdmin();
    await admin.executarCriarUsuario(contexto(true), novo, c);
    expect(c.auth.admin.createUser).toHaveBeenCalledWith({ phone: '5598988887777', password: 'senhaForte1', phone_confirm: true, user_metadata: { nome: 'Ana Souza' } });
    expect(c.from).not.toHaveBeenCalled();
  });

  it('papel administrador: grava "admin" e remove o "user" da trigger (um papel por usuário, sem mexer na trigger)', async () => {
    const c = clienteAdmin();
    await admin.executarCriarUsuario(contexto(true), { ...novo, papel: 'admin' }, c);
    expect(c.from).toHaveBeenCalledWith('user_roles');
    expect(c.upsert).toHaveBeenCalledWith({ user_id: '11111111-1111-4111-8111-111111111111', role: 'admin' }, { onConflict: 'user_id,role', ignoreDuplicates: true });
    expect(c.neq).toHaveBeenCalledWith('role', 'admin');
  });

  it('telefone inválido e senha curta são recusados (nada é criado)', async () => {
    const c = clienteAdmin();
    await expect(admin.executarCriarUsuario(contexto(true), { ...novo, telefone: '9898888777' }, c)).rejects.toThrow(/Telefone inválido/); // 10 dígitos
    await expect(admin.executarCriarUsuario(contexto(true), { ...novo, telefone: '+5598888877777' }, c)).rejects.toThrow(/Telefone inválido/);
    await expect(admin.executarCriarUsuario(contexto(true), { ...novo, senha: '1234567' }, c)).rejects.toThrow(/pelo menos 8/);
    await expect(admin.executarRedefinirSenha(contexto(true), { id: ID, senha: 'curta' }, c)).rejects.toThrow(/pelo menos 8/);
    expect(c.auth.admin.createUser).not.toHaveBeenCalled();
    expect(c.auth.admin.updateUserById).not.toHaveBeenCalled();
  });

  it('quem não é administrador não cria, não redefine senha e não define telefone', async () => {
    const c = clienteAdmin();
    await expect(admin.executarCriarUsuario(contexto(false), novo, c)).rejects.toThrow('Apenas o administrador pode fazer isso.');
    await expect(admin.executarRedefinirSenha(contexto(false), { id: ID, senha: 'senhaForte1' }, c)).rejects.toThrow('Apenas o administrador pode fazer isso.');
    await expect(admin.executarDefinirTelefone(contexto(false), { id: ID, telefone: '+5598988887777' }, c)).rejects.toThrow('Apenas o administrador pode fazer isso.');
    expect(c.auth.admin.createUser).not.toHaveBeenCalled();
    expect(c.auth.admin.updateUserById).not.toHaveBeenCalled();
  });

  it('redefinir senha e definir telefone (migração de quem entrava por email)', async () => {
    const c = clienteAdmin();
    await admin.executarRedefinirSenha(contexto(true), { id: ID, senha: 'novaSenha99' }, c);
    expect(c.auth.admin.updateUserById).toHaveBeenCalledWith(ID, { password: 'novaSenha99' });
    await admin.executarDefinirTelefone(contexto(true), { id: ID, telefone: '+5511912345678' }, c);
    expect(c.auth.admin.updateUserById).toHaveBeenCalledWith(ID, { phone: '5511912345678', phone_confirm: true });
  });

  it('telefone já usado por outro acesso: mensagem clara', async () => {
    const c = clienteAdmin();
    c.auth.admin.createUser.mockResolvedValueOnce({ data: { user: null }, error: { message: 'Phone number already registered' } } as any);
    await expect(admin.executarCriarUsuario(contexto(true), novo, c)).rejects.toThrow(/Telefone já cadastrado para outro usuário/);
  });
});

describe('Configurações > Usuários', () => {
  const usuarios = [
    { id: 'a', nome: 'Ana', telefone: '5598988887777', email: '', confirmado: true, admin: true, criadoEm: '2026-11-01T00:00:00Z' },
    { id: 'b', nome: '', telefone: '', email: 'antigo@x.com', confirmado: true, admin: false, criadoEm: '2026-10-01T00:00:00Z' },
  ];
  const montar = () => {
    servidor.mapa = new Map<unknown, unknown>([
      [admin.listarUsuarios, async () => usuarios], [admin.criarUsuario, servidor.criar],
      [admin.redefinirSenhaUsuario, servidor.redefinir], [admin.definirTelefoneUsuario, servidor.definir],
    ]);
    return render(<UsuariosAdmin />);
  };

  it('pede nome, telefone, papel e senha inicial (sem email) e envia em E.164', async () => {
    servidor.criar.mockResolvedValue({ id: 'n' });
    const r = montar();
    await screen.findByText('Ana');
    expect(r.container.querySelector('form input[type="email"]')).toBeNull();
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Bruno Lima' } });
    fireEvent.change(screen.getByLabelText('Telefone'), { target: { value: '11912345678' } });
    fireEvent.change(screen.getByLabelText('Papel'), { target: { value: 'admin' } });
    fireEvent.change(screen.getByLabelText('Senha inicial'), { target: { value: 'curta' } });
    fireEvent.click(screen.getByRole('button', { name: /Criar usuário/ }));
    expect(servidor.criar).not.toHaveBeenCalled(); // senha curta
    fireEvent.change(screen.getByLabelText('Senha inicial'), { target: { value: 'senhaForte1' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Criar usuário/ })); });
    expect(servidor.criar).toHaveBeenCalledWith({ data: { nome: 'Bruno Lima', telefone: '+5511912345678', papel: 'admin', senha: 'senhaForte1' } });
  });

  it('Redefinir senha e Definir telefone (usuário antigo, só com email)', async () => {
    servidor.redefinir.mockResolvedValue({ ok: true });
    servidor.definir.mockResolvedValue({ ok: true });
    montar();
    await screen.findByText('antigo@x.com');
    expect(screen.getByText(/sem telefone/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: /Redefinir senha/ })[0]);
    fireEvent.change(screen.getByLabelText('Nova senha de Ana'), { target: { value: 'novaSenha99' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Salvar' })); });
    expect(servidor.redefinir).toHaveBeenCalledWith({ data: { id: 'a', senha: 'novaSenha99' } });
    fireEvent.click(screen.getByRole('button', { name: /Definir telefone/ }));
    fireEvent.change(screen.getByLabelText('Telefone de antigo@x.com'), { target: { value: '98988887777' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Salvar' })); });
    expect(servidor.definir).toHaveBeenCalledWith({ data: { id: 'b', telefone: '+5598988887777' } });
  });

  it('não administrador não vê a gestão de usuários', () => {
    sb.isAdmin = false;
    const r = montar();
    expect(r.container.textContent).toBe('');
  });
});
