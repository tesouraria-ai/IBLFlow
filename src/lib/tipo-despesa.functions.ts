// Lembrança do tipo de despesa por fornecedor + plano (catálogo tipo_despesa_escolha). A tabela catalogos aceita
// INSERT/UPDATE/DELETE só de administrador (RLS), então o analista grava por aqui: a sessão só confere que está logada e
// tem acesso ao app; a gravação usa o cliente administrativo, e só aceita o tipo de catálogo permitido, a chave do
// fornecedor + plano e o valor 'fixa' | 'variavel'.
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { TIPO_CATALOGO_TIPO_DESPESA, gravarLembrancaPorChave } from './tipo-despesa';

export const ENTRADA_LEMBRANCA_TIPO_DESPESA = z.object({
  tipo: z.literal(TIPO_CATALOGO_TIPO_DESPESA),
  // Chave = "c:<código>|<plano>" ou "t:<fornecedor>|<plano>" (ver chaveTipoDespesa).
  chave: z.string().min(3).max(300).regex(/^[ct]:[^|]+\|.+$/, 'chave inválida'),
  valor: z.enum(['fixa', 'variavel']),
}).strict();
export type EntradaLembrancaTipoDespesa = z.infer<typeof ENTRADA_LEMBRANCA_TIPO_DESPESA>;

/** Operação (testável com bancos simulados): confere a sessão e grava com o cliente administrativo. */
export async function operacaoSalvarLembrancaTipoDespesa(
  sessao: { supabase: any; userId: string }, admin: any, entrada: unknown,
): Promise<{ ok: true }> {
  const d = ENTRADA_LEMBRANCA_TIPO_DESPESA.parse(entrada ?? {});
  const { data: acesso, error } = await sessao.supabase.rpc('tem_acesso', { _user_id: sessao.userId });
  if (error || !acesso) throw new Error('Sem acesso ao app: a lembrança do tipo não foi gravada.');
  const ok = await gravarLembrancaPorChave(admin, d.chave, d.valor);
  if (!ok) throw new Error('Não foi possível gravar a lembrança do tipo de despesa.');
  return { ok: true };
}

/** Grava a lembrança de fornecedor + plano para os próximos lançamentos. Só pelo servidor. */
export const salvarLembrancaTipoDespesa = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => ENTRADA_LEMBRANCA_TIPO_DESPESA.parse(d ?? {}))
  .handler(async ({ context, data }) => {
    const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
    return operacaoSalvarLembrancaTipoDespesa(context as any, supabaseAdmin, data);
  });
