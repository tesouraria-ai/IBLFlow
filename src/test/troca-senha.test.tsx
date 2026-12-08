import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

// Supabase Auth simulado: guarda a senha e o user_metadata do usuário logado (telefone gravado sem "+").
const sb = vi.hoisted(() => ({
  senha: 'Antiga123', metadata: {} as Record<string, unknown>, logins: [] as any[], auditoria: [] as any[], toasts: [] as string[], erroAuditoria: false,
  updates: [] as any[], erroUpdate: null as null | { message: string; code?: string },
}));
const USER_ID = '00000000-0000-4000-8000-000000000001';
const auth = vi.hoisted(() => ({
  getUser: async () => ({ data: { user: { id: '00000000-0000-4000-8000-000000000001', phone: '5591988887777', email: null, user_metadata: { ...sb.metadata } } } }),
  signInWithPassword: async (c: any) => {
    sb.logins.push({ ...c, password: '***' });
    return c.phone === '+5591988887777' && c.password === sb.senha ? { data: {}, error: null } : { data: {}, error: { message: 'Invalid login credentials', code: 'invalid_credentials', status: 400 } };
  },
  // Troca segura de senha ligada: a nova senha só é gravada com current_password correto.
  updateUser: async (attrs: any) => {
    const { password, current_password, data } = attrs;
    sb.updates.push(attrs);
    if (sb.erroUpdate) return { data: {}, error: sb.erroUpdate };
    if (password && current_password !== sb.senha) return { data: {}, error: { message: 'Current password required when setting new password.', code: 'current_password_required', status: 400 } };
    if (password) sb.senha = password;
    if (data) sb.metadata = { ...sb.metadata, ...data };
    return { data: {}, error: null };
  },
  signOut: async () => ({ error: null }),
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth } }));
vi.mock('@/integrations/supabase/auth-middleware', () => ({ requireSupabaseAuth: {} }));
vi.mock('@tanstack/react-start', async (orig) => ({ ...(await orig<any>()), useServerFn: (f: any) => f }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => () => {} }));
vi.mock('sonner', () => ({ toast: { success: (m: string) => sb.toasts.push(`ok: ${m}`), error: (m: string) => sb.toasts.push(`erro: ${m}`) } }));

import { MSG_CONFIRME_SENHA_ATUAL, MSG_SENHA_ALTERADA, MSG_SENHA_INCORRETA, precisaTrocarSenha, trocarPropriaSenha, validarNovaSenha } from '@/lib/troca-senha';
import { EVENTO_SENHA_ALTERADA, executarExigirTrocaSenha, executarRegistrarSenhaAlterada } from '@/lib/senha.functions';

// Servidor da auditoria: o mesmo executar da função de servidor, com o cliente de serviço simulado.
const servico = {
  auth: { admin: {
    getUserById: vi.fn(async () => ({ data: { user: { id: USER_ID, user_metadata: { ...sb.metadata } } }, error: null })),
    updateUserById: vi.fn(async (_id: string, { user_metadata }: any) => { sb.metadata = user_metadata; return { data: {}, error: null }; }),
  } },
  from: (t: string) => ({ insert: async (linha: any) => {
    if (sb.erroAuditoria) return { error: { message: 'falhou' } };
    sb.auditoria.push({ t, ...linha }); return { error: null };
  } }),
};
const registrar = () => executarRegistrarSenhaAlterada({ userId: USER_ID, supabase: {} }, servico);
vi.mock('@/lib/senha.functions', async (orig) => {
  const real = await orig<any>();
  return { ...real, registrarSenhaAlterada: () => real.executarRegistrarSenhaAlterada({ userId: '00000000-0000-4000-8000-000000000001', supabase: {} }, {
    from: () => ({ insert: async (linha: any) => { if (sb.erroAuditoria) return { error: { message: 'falhou' } }; sb.auditoria.push({ t: 'auditoria', ...linha }); return { error: null }; } }),
  }) };
});

const dados = (p: Partial<{ atual: string; nova: string; confirmacao: string }> = {}) => ({ atual: 'Antiga123', nova: 'NovaSenha9', confirmacao: 'NovaSenha9', ...p });

beforeEach(() => { sb.senha = 'Antiga123'; sb.metadata = {}; sb.logins = []; sb.auditoria = []; sb.toasts = []; sb.erroAuditoria = false; sb.updates = []; sb.erroUpdate = null; });
afterEach(cleanup);

describe('regras da nova senha', () => {
  it('fraca: curta, sem número, sem letra', () => {
    expect(validarNovaSenha(dados({ nova: 'Ab1', confirmacao: 'Ab1' }))).toMatch(/pelo menos 8/);
    expect(validarNovaSenha(dados({ nova: 'SomenteLetras', confirmacao: 'SomenteLetras' }))).toMatch(/letras e números/);
    expect(validarNovaSenha(dados({ nova: '12345678', confirmacao: '12345678' }))).toMatch(/letras e números/);
  });
  it('igual à atual e confirmação diferente', () => {
    expect(validarNovaSenha(dados({ nova: 'Antiga123', confirmacao: 'Antiga123' }))).toMatch(/diferente da atual/);
    expect(validarNovaSenha(dados({ confirmacao: 'NovaSenha8' }))).toMatch(/confirmação não confere/);
  });
  it('válida', () => { expect(validarNovaSenha(dados())).toBeNull(); });
});

describe('trocarPropriaSenha', () => {
  it('senha atual errada: "Senha atual incorreta" e nada é gravado', async () => {
    await expect(trocarPropriaSenha({ auth } as any, dados({ atual: 'Errada123' }), registrar)).rejects.toThrow(MSG_SENHA_INCORRETA);
    expect(sb.senha).toBe('Antiga123');
    expect(sb.auditoria).toHaveLength(0);
    expect(sb.logins[0].phone).toBe('+5591988887777'); // reautentica pelo telefone do usuário logado
  });
  it('confirmação diferente e senha fraca: não chega a reautenticar', async () => {
    await expect(trocarPropriaSenha({ auth } as any, dados({ confirmacao: 'Outra1234' }), registrar)).rejects.toThrow(/confirmação/);
    await expect(trocarPropriaSenha({ auth } as any, dados({ nova: 'fraca', confirmacao: 'fraca' }), registrar)).rejects.toThrow(/pelo menos 8/);
    expect(sb.logins).toHaveLength(0);
    expect(sb.senha).toBe('Antiga123');
  });
  it('sucesso: grava a nova, limpa a marca, registra a auditoria sem a senha; login com a nova funciona e com a antiga não', async () => {
    sb.metadata = { nome: 'Ana', trocarSenha: true };
    const r = await trocarPropriaSenha({ auth } as any, dados(), registrar);
    expect(r).toEqual({ ok: true, avisoAuditoria: null });
    // troca segura de senha: a senha atual vai junto com a nova
    expect(sb.updates).toEqual([{ password: 'NovaSenha9', current_password: 'Antiga123', data: { trocarSenha: false } }]);
    expect(sb.metadata).toEqual({ nome: 'Ana', trocarSenha: false });
    expect(sb.auditoria).toEqual([{ t: 'auditoria', tabela: 'usuarios', registro_id: USER_ID, acao: 'UPDATE', usuario_id: USER_ID, antes: null, depois: { evento: EVENTO_SENHA_ALTERADA } }]);
    expect(JSON.stringify(sb.auditoria)).not.toMatch(/NovaSenha9|Antiga123/);
    expect((await auth.signInWithPassword({ phone: '+5591988887777', password: 'NovaSenha9' })).error).toBeNull();
    expect((await auth.signInWithPassword({ phone: '+5591988887777', password: 'Antiga123' })).error).not.toBeNull();
  });
  it('Supabase pede a senha atual ("Current password required" / reautenticação): mensagem em português, nada gravado', async () => {
    for (const erro of [{ message: 'Current password required when setting new password.', code: 'current_password_required' }, { message: 'Password update requires reauthentication', code: 'reauthentication_needed' }]) {
      sb.erroUpdate = erro;
      await expect(trocarPropriaSenha({ auth } as any, dados(), registrar)).rejects.toThrow(MSG_CONFIRME_SENHA_ATUAL);
    }
    expect(MSG_CONFIRME_SENHA_ATUAL).toBe('Confirme a senha atual e tente de novo.');
    expect(sb.senha).toBe('Antiga123');
    expect(sb.auditoria).toHaveLength(0);
  });
  it('falha da auditoria não desfaz a troca, mas avisa', async () => {
    sb.erroAuditoria = true;
    const r = await trocarPropriaSenha({ auth } as any, dados(), registrar);
    expect(sb.senha).toBe('NovaSenha9');
    expect(r.avisoAuditoria).toMatch(/auditoria falhou/);
  });
});

describe('exigir troca no próximo login (admin)', () => {
  it('só o administrador; mantém o restante do user_metadata', async () => {
    sb.metadata = { nome: 'Ana' };
    await expect(executarExigirTrocaSenha({ userId: 'x', supabase: { rpc: async () => ({ data: false, error: null }) } }, { id: USER_ID, exigir: true }, servico)).rejects.toThrow(/administrador/);
    expect(sb.metadata).toEqual({ nome: 'Ana' });
    await executarExigirTrocaSenha({ userId: 'x', supabase: { rpc: async () => ({ data: true, error: null }) } }, { id: USER_ID, exigir: true }, servico);
    expect(sb.metadata).toEqual({ nome: 'Ana', trocarSenha: true });
    expect(precisaTrocarSenha({ user_metadata: sb.metadata })).toBe(true);
  });
});

describe('telas', () => {
  const preencher = (atual: string, nova: string, conf: string) => {
    fireEvent.change(screen.getByLabelText('Senha atual'), { target: { value: atual } });
    fireEvent.change(screen.getByLabelText('Nova senha'), { target: { value: nova } });
    fireEvent.change(screen.getByLabelText('Confirmar nova senha'), { target: { value: conf } });
    fireEvent.click(screen.getByRole('button', { name: 'Alterar senha' }));
  };
  it('formulário: mostrar/ocultar, senha atual incorreta e sucesso', async () => {
    const { AlterarSenhaForm } = await import('@/components/alterar-senha-dialog');
    const concluir = vi.fn();
    render(<AlterarSenhaForm onConcluir={concluir} onCancelar={() => {}} />);
    const campo = screen.getByLabelText('Nova senha') as HTMLInputElement;
    expect(campo.type).toBe('password');
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar nova senha' }));
    expect(campo.type).toBe('text');
    preencher('Errada123', 'NovaSenha9', 'NovaSenha9');
    expect(await screen.findByRole('alert')).toHaveTextContent(MSG_SENHA_INCORRETA);
    preencher('Antiga123', 'NovaSenha9', 'NovaSenha9');
    await waitFor(() => expect(concluir).toHaveBeenCalled());
    expect(sb.toasts).toContain(`ok: ${MSG_SENHA_ALTERADA}`);
    expect(sb.auditoria).toHaveLength(1);
  });
  it('login com a marca: abre a troca antes do sistema e libera depois de trocar', async () => {
    const { TrocaSenhaObrigatoria } = await import('@/components/troca-senha-obrigatoria');
    sb.metadata = { trocarSenha: true };
    render(<TrocaSenhaObrigatoria><div>sistema</div></TrocaSenhaObrigatoria>);
    expect(await screen.findByText('Troque sua senha')).toBeTruthy();
    expect(screen.queryByText('sistema')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancelar' })).toBeNull();
    preencher('Antiga123', 'NovaSenha9', 'NovaSenha9');
    expect(await screen.findByText('sistema')).toBeTruthy();
    expect(sb.metadata.trocarSenha).toBe(false);
  });
  it('sem a marca: entra direto', async () => {
    const { TrocaSenhaObrigatoria } = await import('@/components/troca-senha-obrigatoria');
    render(<TrocaSenhaObrigatoria><div>sistema</div></TrocaSenhaObrigatoria>);
    expect(await screen.findByText('sistema')).toBeTruthy();
  });
});
