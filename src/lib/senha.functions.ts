// Servidor: auditoria da troca da própria senha e marca "exigir troca no próximo login" (somente admin).
// Sem mudança de estrutura: a auditoria aceita tabela 'usuarios' / acao 'UPDATE' pela chave de serviço; a marca fica
// em user_metadata.trocarSenha. Nenhuma senha passa por aqui.
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { CHAVE_TROCAR_SENHA } from './troca-senha';

export const EVENTO_SENHA_ALTERADA = 'senha alterada pelo próprio usuário';

type Contexto = { supabase: any; userId: string };
type ClienteServico = { auth: { admin: any }; from: (t: string) => any };

const clienteServico = async () => {
  try { return (await import('@/integrations/supabase/client.server')).supabaseAdmin as unknown as ClienteServico; }
  catch (e: any) { console.error('[senha] cliente de serviço indisponível', e); throw new Error('Sem permissão no servidor.'); }
};

/** Grava o evento para o próprio usuário autenticado (o id vem da sessão, nunca do navegador). */
export async function executarRegistrarSenhaAlterada(context: Contexto, admin: ClienteServico) {
  const { error } = await admin.from('auditoria').insert({
    tabela: 'usuarios', registro_id: context.userId, acao: 'UPDATE', usuario_id: context.userId,
    antes: null, depois: { evento: EVENTO_SENHA_ALTERADA },
  });
  if (error) throw new Error(`Falha ao registrar na auditoria: ${error.message ?? error.code ?? 'erro'}`);
  return { ok: true };
}

export const exigirTrocaSchema = z.object({ id: z.string().uuid(), exigir: z.boolean() });

export async function executarExigirTrocaSenha(context: Contexto, input: unknown, admin: ClienteServico) {
  const { data: ehAdmin, error: e0 } = await context.supabase.rpc('has_role', { _user_id: context.userId, _role: 'admin' });
  if (e0 || !ehAdmin) throw new Error('Apenas o administrador pode fazer isso.');
  const r = exigirTrocaSchema.safeParse(input);
  if (!r.success) throw new Error(r.error.issues[0]?.message ?? 'Dados inválidos.');
  const { id, exigir } = r.data;
  const { data: atual, error: e1 } = await admin.auth.admin.getUserById(id);
  if (e1 || !atual?.user) throw new Error('Usuário não encontrado.');
  const user_metadata = { ...(atual.user.user_metadata ?? {}), [CHAVE_TROCAR_SENHA]: exigir };
  const { error } = await admin.auth.admin.updateUserById(id, { user_metadata });
  if (error) throw new Error(`Não foi possível gravar: ${error.message ?? 'erro'}`);
  return { ok: true, exigir };
}

export const registrarSenhaAlterada = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => executarRegistrarSenhaAlterada(context as Contexto, await clienteServico()));

export const exigirTrocaSenha = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { id: string; exigir: boolean }) => input)
  .handler(async ({ data, context }) => executarExigirTrocaSenha(context as Contexto, data, await clienteServico()));
