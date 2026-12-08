import { createServerFn } from '@tanstack/react-start';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { nomesDosContatos, paraNomes, type NomeUsuario } from './nomes-usuarios';

/** Usuários do Auth (mesma leitura da lista de Configurações), só no servidor, com a chave de serviço. */
export async function usuariosDoAuth(admin: any): Promise<any[]> {
  const { data, error } = await admin.auth.admin.listUsers({ perPage: 200 });
  if (error) throw new Error('Não foi possível listar os usuários.');
  return data?.users ?? [];
}

/** Qualquer usuário logado com acesso ao app (tem_acesso). */
async function exigirAcesso(context: { supabase: any; userId: string }) {
  const { data, error } = await context.supabase.rpc('tem_acesso', { _user_id: context.userId });
  if (error || !data) throw new Error('Sem acesso ao app.');
}

/** Lista de usuários só com id e nome (nunca telefone, e-mail ou outros dados). */
export const listarNomesUsuarios = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<NomeUsuario[]> => {
    await exigirAcesso(context);
    const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
    return paraNomes(await usuariosDoAuth(supabaseAdmin));
  });

/** Nome do usuário dono de cada e-mail/telefone já mostrado na tela ("Conciliado por"). Devolve só nomes, para as chaves pedidas. */
export const nomesPorContato = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { contatos: string[] }) => ({
    contatos: (Array.isArray(input?.contatos) ? input.contatos : []).filter(c => typeof c === 'string' && c.length <= 200).slice(0, 200),
  }))
  .handler(async ({ context, data }): Promise<Record<string, string>> => {
    await exigirAcesso(context);
    const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
    return nomesDosContatos(await usuariosDoAuth(supabaseAdmin), data.contatos);
  });
