import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';

// Supabase simulado: auth.users + gatilho on_auth_user_created_role (grava "user") + user_roles (UNIQUE user_id, role)
const sb = vi.hoisted(() => ({ isAdmin: true, usuarios: [] as any[], papeis: [] as { user_id: string; role: string }[], atividades: [] as any[], temAcessoAprovador: true, erroCriar: null as any, toasts: [] as string[], logs: [] as unknown[] }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getUser: async () => ({ data: { user: null } }) } } }));
vi.mock('@/integrations/supabase/auth-middleware', () => ({ requireSupabaseAuth: {} }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => sb.isAdmin, useUserEmail: () => 'adm' }));
vi.mock('sonner', () => ({ toast: { success: (m: string) => sb.toasts.push(`ok: ${m}`), error: (m: string) => sb.toasts.push(`erro: ${m}`) } }));

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U1 = uid(1);

function clienteAdmin() {
  return {
    auth: { admin: {
      createUser: vi.fn(async ({ phone, password, phone_confirm, user_metadata }: any) => {
        if (sb.erroCriar) return { data: { user: null }, error: sb.erroCriar };
        if (!phone_confirm) return { data: { user: null }, error: { code: 'sms_send_failed', status: 500, message: 'Error sending confirmation sms' } };
        if (String(password).length < 8) return { data: { user: null }, error: { code: 'weak_password', status: 422, message: 'Password should be at least 8 characters.' } };
        if (sb.usuarios.some(u => u.phone === String(phone).replace(/^\+/, ''))) return { data: { user: null }, error: { code: 'phone_exists', status: 422, message: 'Phone number already registered by another user' } };
        const user = { id: uid(sb.usuarios.length + 1), phone: String(phone).replace(/^\+/, ''), email: null, user_metadata, created_at: '2026-11-03T12:00:00Z' };
        sb.usuarios.push(user);
        sb.papeis.push({ user_id: user.id, role: 'user' }); // gatilho handle_new_user_role (email nulo)
        return { data: { user }, error: null };
      }),
      updateUserById: vi.fn(async () => ({ data: {}, error: null })),
      getUserById: vi.fn(async (id: string) => ({ data: { user: sb.usuarios.find(u => u.id === id) ?? null }, error: null })),
    } },
    // tem_acesso do banco: admin OU user (OU aprovador, depois do SQL pendente)
    rpc: async (_fn: string, { _user_id }: any) => ({ data: sb.papeis.some(p => p.user_id === _user_id && (p.role === 'admin' || p.role === 'user' || (sb.temAcessoAprovador && p.role === 'aprovador'))), error: null }),
    from: (t: string) => t === 'atividades'
      ? { insert: async (linha: any) => { sb.atividades.push(linha); return { error: null }; } }
      : {
        upsert: async (linha: any) => { if (!sb.papeis.some(p => p.user_id === linha.user_id && p.role === linha.role)) sb.papeis.push(linha); return { error: null }; },
        select: async () => ({ data: sb.papeis.map(p => ({ ...p })), error: null }),
        delete: () => {
          const f: Record<string, string> = {}; const n: Record<string, string> = {};
          const q: any = {
            eq: (c: string, v: string) => { f[c] = v; return q; },
            neq: (c: string, v: string) => { n[c] = v; return q; },
            then: (ok: any) => { sb.papeis = sb.papeis.filter(p => !(Object.entries(f).every(([c, v]) => (p as any)[c] === v) && Object.entries(n).every(([c, v]) => (p as any)[c] !== v))); return Promise.resolve({ error: null }).then(ok); },
          };
          return q;
        },
      },
  };
}
const contexto = () => ({ userId: 'adm', supabase: { rpc: async () => ({ data: sb.isAdmin, error: null }) } });
const cliente = vi.hoisted(() => ({ atual: null as any }));
vi.mock('@tanstack/react-start', async () => {
  const real = await vi.importActual<any>('@tanstack/react-start');
  return {
    ...real,
    useServerFn: (fn: any) => async (args?: any) => {
      const admin = await import('@/lib/admin.functions');
      if (fn === admin.criarUsuario) return admin.executarCriarUsuario(contexto() as any, args.data, cliente.atual);
      if (fn === admin.alterarPapelUsuario) return admin.executarAlterarPapel(contexto() as any, args.data, cliente.atual);
      if (fn === admin.listarUsuarios) return sb.usuarios.map(u => {
        const roles = sb.papeis.filter(p => p.user_id === u.id).map(p => p.role);
        return { id: u.id, nome: u.user_metadata?.nome ?? '', telefone: u.phone, email: '', confirmado: false, admin: roles.includes('admin'), papel: admin.papelDe(roles), criadoEm: u.created_at };
      });
      return {};
    },
  };
});

import { executarAlterarPapel, executarCriarUsuario, mensagemErroAuth } from '@/lib/admin.functions';
import { telefoneParaGravar } from '@/lib/telefone';
import { UsuariosAdmin } from '@/components/usuarios-admin';

const novo: { nome: string; telefone: string; papel: 'user' | 'aprovador' | 'admin'; senha: string } = { nome: 'Maria Teste', telefone: '(99) 99188-1991', papel: 'user', senha: 'senhaForte1' };
beforeEach(() => { cleanup(); sb.isAdmin = true; sb.usuarios = []; sb.papeis = []; sb.atividades = []; sb.temAcessoAprovador = true; sb.erroCriar = null; sb.toasts = []; cliente.atual = clienteAdmin(); });

async function criarPelaTela(campos: Partial<typeof novo> & { papelRotulo?: string }) {
  render(<UsuariosAdmin />);
  const form = screen.getByRole('form', { name: 'Novo usuário' });
  fireEvent.change(within(form).getByLabelText('Nome'), { target: { value: campos.nome ?? novo.nome } });
  fireEvent.change(within(form).getByLabelText('Telefone'), { target: { value: campos.telefone ?? novo.telefone } });
  if (campos.papel) fireEvent.change(within(form).getByLabelText('Papel'), { target: { value: campos.papel } });
  fireEvent.change(within(form).getByLabelText('Senha inicial'), { target: { value: campos.senha ?? novo.senha } });
  fireEvent.submit(form);
}

describe('criar usuário em Configurações > Usuários', () => {
  it('telefone novo e senha válida: cria, aparece na lista, papel Usuário; telefone vai como 55 + DDD + número', async () => {
    await criarPelaTela({});
    await waitFor(() => expect(sb.toasts.some(t => t.startsWith('ok: Acesso criado para Maria Teste'))).toBe(true));
    expect(cliente.atual.auth.admin.createUser).toHaveBeenCalledWith({ phone: '5599991881991', password: 'senhaForte1', phone_confirm: true, user_metadata: { nome: 'Maria Teste' } });
    await waitFor(() => expect(screen.getByText('Maria Teste')).toBeTruthy());
    expect(sb.papeis).toEqual([{ user_id: U1, role: 'user' }]);
  });

  it('telefone com máscara é normalizado para 55 + DDD + número (só dígitos)', () => {
    expect(telefoneParaGravar('(99) 99188-1991')).toBe('5599991881991');
    expect(telefoneParaGravar('+55 99 99188-1991')).toBe('5599991881991');
    expect(telefoneParaGravar('5599991881991')).toBe('5599991881991');
    expect(telefoneParaGravar('(99) 9188-1991')).toBeNull();
  });

  it('telefone já cadastrado: "telefone já cadastrado" (com o código do Supabase)', async () => {
    await executarCriarUsuario(contexto() as any, novo, cliente.atual);
    await expect(executarCriarUsuario(contexto() as any, novo, cliente.atual)).rejects.toThrow(/Telefone já cadastrado para outro usuário\. \(código phone_exists: Phone number already registered by another user\)/);
    await criarPelaTela({});
    await waitFor(() => expect(sb.toasts.some(t => /erro: Telefone já cadastrado/.test(t))).toBe(true));
  });

  it('senha curta: mensagem de senha (na tela, antes de enviar; e se o Supabase recusar)', async () => {
    await criarPelaTela({ senha: '1234567' });
    await waitFor(() => expect(sb.toasts).toContain('erro: A senha inicial precisa ter pelo menos 8 caracteres.'));
    expect(cliente.atual.auth.admin.createUser).not.toHaveBeenCalled();
    expect(mensagemErroAuth({ code: 'weak_password', status: 422, message: 'Password should be at least 10 characters.' }))
      .toBe('Senha curta: a senha precisa ter pelo menos 8 caracteres (e cumprir a política de senha do Supabase). (código weak_password: Password should be at least 10 characters.)');
  });

  it('papel Administrador: um papel por usuário (o "user" do gatilho é trocado por admin)', async () => {
    await criarPelaTela({ papel: 'admin' });
    await waitFor(() => expect(sb.papeis).toEqual([{ user_id: U1, role: 'admin' }]));
  });

  it('criar com Aprovador: grava só "aprovador" e a lista mostra Aprovador no Perfil', async () => {
    render(<UsuariosAdmin />);
    const opcoes = within(screen.getByLabelText('Papel')).getAllByRole('option').map(o => o.textContent);
    expect(opcoes).toEqual(['Usuário', 'Aprovador', 'Administrador']);
    cleanup();
    await criarPelaTela({ papel: 'aprovador' });
    await waitFor(() => expect(sb.papeis).toEqual([{ user_id: U1, role: 'aprovador' }]));
    const linha = (await screen.findByText('Maria Teste')).closest('tr')!;
    await waitFor(() => expect(linha.querySelector('[data-perfil]')!.textContent).toBe('Aprovador'));
  });

  it('erro desconhecido: mostra o código e o texto retornados, não a mensagem genérica; registra no console', async () => {
    const espiao = vi.spyOn(console, 'error').mockImplementation(() => {});
    sb.erroCriar = { code: 'unexpected_failure', status: 500, message: 'Database error creating new user' };
    await criarPelaTela({});
    await waitFor(() => expect(sb.toasts.some(t => t.startsWith('erro: '))).toBe(true));
    const msg = sb.toasts.find(t => t.startsWith('erro: '))!;
    expect(msg).toBe('erro: Erro do banco ao gravar o usuário (gatilho de papel em auth.users). (código unexpected_failure: Database error creating new user)');
    expect(msg).not.toBe('erro: Não foi possível criar o usuário.');
    sb.erroCriar = { code: 'over_request_rate_limit', status: 429, message: 'Request rate limit reached' };
    await expect(executarCriarUsuario(contexto() as any, novo, cliente.atual)).rejects.toThrow('Não foi possível criar o usuário: código over_request_rate_limit: Request rate limit reached');
    expect(espiao).toHaveBeenCalled();
    espiao.mockRestore();
  });

  it('mapeia os erros comuns para texto claro', () => {
    expect(mensagemErroAuth({ code: 'sms_send_failed', message: 'Error sending confirmation sms' })).toMatch(/^Falha no envio de SMS/);
    expect(mensagemErroAuth({ code: 'phone_provider_disabled', message: 'Phone signups are disabled' })).toMatch(/^Cadastro por telefone desativado/);
    expect(mensagemErroAuth({ code: 'validation_failed', message: 'Invalid phone number format (E.164 required)' })).toMatch(/^Telefone inválido para o Supabase/);
    expect(mensagemErroAuth({ code: 'not_admin', status: 403, message: 'User not allowed' })).toMatch(/^Sem permissão/);
    expect(mensagemErroAuth(null)).toBe('Não foi possível criar o usuário (o Supabase não informou o motivo).');
  });

  it('só administrador cria: não-admin é recusado antes de chamar o Supabase', async () => {
    sb.isAdmin = false;
    await expect(executarCriarUsuario(contexto() as any, novo, cliente.atual)).rejects.toThrow('Apenas o administrador pode fazer isso.');
    expect(cliente.atual.auth.admin.createUser).not.toHaveBeenCalled();
  });
});

describe('alterar papel em Configurações > Usuários', () => {
  const pessoa = async (nome: string, telefone: string, papel: 'user' | 'aprovador' | 'admin') => {
    const { id } = await executarCriarUsuario(contexto() as any, { ...novo, nome, telefone, papel }, cliente.atual);
    return id;
  };
  const abrirAlterar = async (nome: string) => {
    fireEvent.click(await screen.findByRole('button', { name: `Alterar papel de ${nome}` }));
    return screen.findByRole('dialog');
  };

  it('Usuário → Aprovador pela tela: mostra nome, papel anterior e novo; um papel só; registra em atividades', async () => {
    await pessoa('Ana Admin', '(99) 99111-1111', 'admin');
    const id = await pessoa('Bruno', '(99) 99222-2222', 'user');
    render(<UsuariosAdmin />);
    const dlg = await abrirAlterar('Bruno');
    expect(dlg.textContent).toContain('Papel atual: Usuário');
    expect(within(dlg).getAllByRole('option').map(o => o.textContent)).toEqual(['Usuário', 'Aprovador', 'Administrador']);
    fireEvent.change(within(dlg).getByLabelText('Novo papel'), { target: { value: 'aprovador' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Continuar' }));
    expect(dlg.querySelector('[data-resumo-papel]')!.textContent).toMatch(/Bruno: Usuário → Aprovador/);
    fireEvent.click(within(dlg).getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(sb.toasts).toContain('ok: Papel de Bruno: Usuário → Aprovador.'));
    expect(sb.papeis.filter(p => p.user_id === id)).toEqual([{ user_id: id, role: 'aprovador' }]);
    expect(sb.atividades).toHaveLength(1);
    expect(sb.atividades[0]).toMatchObject({ created_by: 'adm', dados: { descricao: 'Papel de Bruno: Usuário → Aprovador', papelAnterior: 'user', papelNovo: 'aprovador', alvoId: id } });
  });

  it('enquanto tem_acesso não aceita aprovador: não troca (desfaz) e avisa; ninguém fica sem acesso', async () => {
    sb.temAcessoAprovador = false;
    await pessoa('Ana Admin', '(99) 99111-1111', 'admin');
    const id = await pessoa('Bruno', '(99) 99222-2222', 'user');
    await expect(executarAlterarPapel(contexto() as any, { id, papel: 'aprovador' }, cliente.atual)).rejects.toThrow(/Nada foi alterado: o papel continua Usuário/);
    expect(sb.papeis.filter(p => p.user_id === id)).toEqual([{ user_id: id, role: 'user' }]);
    expect(sb.atividades).toEqual([]);
    await expect(executarCriarUsuario(contexto() as any, { ...novo, nome: 'Dani', telefone: '(99) 99444-4444', papel: 'aprovador' }, cliente.atual)).rejects.toThrow(/continua Usuário/);
    expect(sb.papeis.find(p => p.user_id === uid(3))!.role).toBe('user');
  });

  it('Aprovador → Usuário: remove o anterior e não duplica (inclusive repetindo)', async () => {
    await pessoa('Ana Admin', '(99) 99111-1111', 'admin');
    const id = await pessoa('Carla', '(99) 99333-3333', 'aprovador');
    render(<UsuariosAdmin />);
    const dlg = await abrirAlterar('Carla');
    expect(dlg.textContent).toContain('Papel atual: Aprovador');
    fireEvent.change(within(dlg).getByLabelText('Novo papel'), { target: { value: 'user' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Continuar' }));
    fireEvent.click(within(dlg).getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(sb.toasts).toContain('ok: Papel de Carla: Aprovador → Usuário.'));
    expect(sb.papeis.filter(p => p.user_id === id)).toEqual([{ user_id: id, role: 'user' }]);
    // repetir o mesmo papel não duplica nem registra de novo
    const r = await executarAlterarPapel(contexto() as any, { id, papel: 'user' }, cliente.atual);
    expect(r.alterado).toBe(false);
    expect(sb.papeis.filter(p => p.user_id === id)).toHaveLength(1);
    expect(sb.atividades).toHaveLength(1);
  });

  it('último administrador não pode se rebaixar (tela bloqueia e o servidor recusa)', async () => {
    const id = await pessoa('Ana Admin', '(99) 99111-1111', 'admin');
    render(<UsuariosAdmin />);
    const dlg = await abrirAlterar('Ana Admin');
    fireEvent.change(within(dlg).getByLabelText('Novo papel'), { target: { value: 'aprovador' } });
    expect(within(dlg).getByRole('alert').textContent).toMatch(/último administrador/);
    expect((within(dlg).getByRole('button', { name: 'Continuar' }) as HTMLButtonElement).disabled).toBe(true);
    // servidor: mesmo chamando direto
    await expect(executarAlterarPapel(contexto() as any, { id, papel: 'user' }, cliente.atual)).rejects.toThrow(/último administrador/);
    expect(sb.papeis).toEqual([{ user_id: id, role: 'admin' }]);
    expect(sb.atividades).toEqual([]);
  });

  it('usuário que não é admin não vê a ação (nem a seção) e o servidor recusa', async () => {
    await pessoa('Ana Admin', '(99) 99111-1111', 'admin');
    const id = await pessoa('Bruno', '(99) 99222-2222', 'user');
    sb.isAdmin = false;
    const { container } = render(<UsuariosAdmin />);
    expect(container.innerHTML).toBe('');
    expect(screen.queryByRole('button', { name: /Alterar papel/ })).toBeNull();
    await expect(executarAlterarPapel(contexto() as any, { id, papel: 'admin' }, cliente.atual)).rejects.toThrow('Apenas o administrador pode fazer isso.');
    expect(sb.papeis.find(p => p.user_id === id)!.role).toBe('user');
  });
});
