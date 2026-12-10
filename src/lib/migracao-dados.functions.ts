// Funções de servidor da migração temporária (ver migracao-dados.ts). Lêem o ambiente e o cliente de serviço.
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { executarCopiarLote, executarResumo, exigirAdminMigracao, lerConfigMigracao, type ClienteMigracao, type ContextoMigracao } from './migracao-dados';

const ambiente = () => process.env as Record<string, string | undefined>;

async function clienteServico(): Promise<ClienteMigracao> {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  return supabaseAdmin as unknown as ClienteMigracao;
}

/** Se a ferramenta está ligada (só para a tela decidir se mostra a seção). Exige administrador. */
export const migracaoStatus = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await exigirAdminMigracao(context as ContextoMigracao);
    return { ativa: lerConfigMigracao(ambiente()).ativa };
  });

export const migracaoResumo = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => executarResumo(context as ContextoMigracao, {
    config: lerConfigMigracao(ambiente()), fetchFn: fetch, cliente: await clienteServico(),
  }));

const pedidoLote = z.object({
  tabela: z.string().max(60),
  cursor: z.string().max(4000).nullable().optional(),
});

export const migracaoCopiarLote = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { tabela: string; cursor?: string | null }) => pedidoLote.parse(input))
  .handler(async ({ data, context }) => executarCopiarLote(context as ContextoMigracao, data, {
    config: lerConfigMigracao(ambiente()), fetchFn: fetch, cliente: await clienteServico(),
  }));
