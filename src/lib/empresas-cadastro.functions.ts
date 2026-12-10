// Auditoria do cadastro de empresas (razão social/CNPJ). A RLS de `auditoria` só aceita inclusão do cliente para
// importações; por isso a linha é gravada aqui, no servidor: quem chama precisa estar autenticado e ser admin.
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';

const CamposAuditados = z.object({
  razaoSocial: z.string().max(300).optional(),
  cnpj: z.string().max(40).optional(),
});

export const registroAuditoriaEmpresaSchema = z.object({
  registroId: z.string().min(1).max(40),
  apelido: z.string().min(1).max(120),
  antes: CamposAuditados,
  depois: CamposAuditados,
});
export type RegistroAuditoriaEmpresa = z.infer<typeof registroAuditoriaEmpresaSchema>;

type ContextoAuditoria = { supabase: any; userId: string };
type ClienteServico = { from: (tabela: string) => any };

/** Regra testável: só administrador; grava uma linha em auditoria (tabela 'catalogos') com quem alterou. */
export async function executarRegistrarAuditoriaEmpresa(context: ContextoAuditoria, data: RegistroAuditoriaEmpresa, cliente: ClienteServico) {
  const { data: ehAdmin, error } = await context.supabase.rpc('has_role', { _user_id: context.userId, _role: 'admin' });
  if (error || !ehAdmin) throw new Error('Apenas o administrador pode fazer isso.');
  const { error: erroInsert } = await cliente.from('auditoria').insert({
    tabela: 'catalogos',
    registro_id: data.registroId,
    acao: 'UPDATE',
    usuario_id: context.userId,
    antes: { nome: data.apelido, ...data.antes },
    depois: { nome: data.apelido, ...data.depois },
  });
  if (erroInsert) throw new Error(erroInsert.message);
  return { ok: true as const };
}

export const registrarAuditoriaEmpresa = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: RegistroAuditoriaEmpresa) => registroAuditoriaEmpresaSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
    return executarRegistrarAuditoriaEmpresa(context as ContextoAuditoria, data, supabaseAdmin as unknown as ClienteServico);
  });
