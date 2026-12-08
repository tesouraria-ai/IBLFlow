// Troca da própria senha: valida as regras, confirma a senha atual entrando de novo (signInWithPassword com o telefone
// do usuário logado) e só então grava a nova com auth.updateUser. A mesma gravação limpa a marca "trocarSenha"
// (user_metadata), usada pelo administrador para exigir a troca no próximo login. Com a troca segura de senha do
// Supabase ligada, o updateUser também recebe a senha atual (current_password). Nenhuma senha é registrada.
import { SENHA_MINIMA } from './telefone';

export const MSG_SENHA_INCORRETA = 'Senha atual incorreta';
export const MSG_SENHA_ALTERADA = 'Senha alterada';
/** Supabase com troca segura de senha recusou por falta (ou erro) da senha atual / reautenticação. */
export const MSG_CONFIRME_SENHA_ATUAL = 'Confirme a senha atual e tente de novo.';
/** Chave em user_metadata: true = o usuário precisa trocar a senha antes de entrar no sistema. */
export const CHAVE_TROCAR_SENHA = 'trocarSenha';

export type DadosTrocaSenha = { atual: string; nova: string; confirmacao: string };

/** Regras: mínimo de 8 caracteres, com letra e número; diferente da atual; confirmação igual. Sem erro → null. */
export function validarNovaSenha({ atual, nova, confirmacao }: DadosTrocaSenha): string | null {
  if (!atual) return 'Informe a senha atual.';
  if (nova.length < SENHA_MINIMA) return `A nova senha precisa ter pelo menos ${SENHA_MINIMA} caracteres.`;
  if (nova.length > 72) return 'A nova senha pode ter no máximo 72 caracteres.';
  if (!/\p{L}/u.test(nova) || !/\d/.test(nova)) return 'A nova senha precisa ter letras e números.';
  if (nova === atual) return 'A nova senha precisa ser diferente da atual.';
  if (nova !== confirmacao) return 'A confirmação não confere com a nova senha.';
  return null;
}

/** O usuário logado precisa trocar a senha (marcado pelo administrador)? */
export const precisaTrocarSenha = (user: { user_metadata?: Record<string, unknown> | null } | null | undefined) =>
  user?.user_metadata?.[CHAVE_TROCAR_SENHA] === true;

type ClienteAuth = {
  auth: {
    getUser: () => Promise<{ data: { user: any }; error?: any }>;
    signInWithPassword: (c: any) => Promise<{ data?: any; error: any }>;
    updateUser: (a: any) => Promise<{ data?: any; error: any }>;
  };
};

/** Credencial de login do próprio usuário: o telefone (gravado sem "+") ou, sem telefone, o email. */
function credencial(user: { phone?: string | null; email?: string | null }, password: string) {
  const fone = String(user.phone ?? '').trim();
  if (fone) return { phone: fone.startsWith('+') ? fone : `+${fone}`, password };
  if (user.email) return { email: user.email, password };
  return null;
}

/**
 * Troca a senha do usuário logado. Erros saem como Error com a mensagem para a tela.
 * `registrar` grava a auditoria no servidor; a falha dela não desfaz a troca (volta em `avisoAuditoria`).
 */
export async function trocarPropriaSenha(cliente: ClienteAuth, dados: DadosTrocaSenha, registrar?: () => Promise<unknown>) {
  const erro = validarNovaSenha(dados);
  if (erro) throw new Error(erro);
  const { data: { user } } = await cliente.auth.getUser();
  if (!user) throw new Error('Sessão expirada. Entre de novo.');
  const cred = credencial(user, dados.atual);
  if (!cred) throw new Error('Usuário sem telefone ou email para confirmar a senha.');
  const { error: errLogin } = await cliente.auth.signInWithPassword(cred);
  if (errLogin) throw new Error(MSG_SENHA_INCORRETA);
  // current_password é exigido pela troca segura de senha do Supabase (pode não estar no tipo UserAttributes do
  // supabase-js; ClienteAuth aceita o objeto como está).
  const { error } = await cliente.auth.updateUser({ password: dados.nova, current_password: dados.atual, data: { [CHAVE_TROCAR_SENHA]: false } });
  if (error) {
    const msg = String(error.message ?? '');
    if (/current password|reauthenticat/i.test(msg) || /reauthentication/i.test(String(error.code ?? ''))) throw new Error(MSG_CONFIRME_SENHA_ATUAL);
    if (/same|different from the old/i.test(msg)) throw new Error('A nova senha precisa ser diferente da atual.');
    if (/weak|at least/i.test(msg) || error.code === 'weak_password') throw new Error('A nova senha não atende às regras de segurança.');
    throw new Error(`Não foi possível alterar a senha: ${msg || 'erro desconhecido'}`);
  }
  let avisoAuditoria: string | null = null;
  if (registrar) {
    try { await registrar(); }
    catch (e) { console.warn('[senha] auditoria', e); avisoAuditoria = 'Senha alterada, mas o registro na auditoria falhou.'; }
  }
  return { ok: true as const, avisoAuditoria };
}
