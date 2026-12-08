import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { testarConexaoIxcCom, type Buscar, type BuscarIp } from './ixc';

/** Teste de conexão com o IXC (só leitura), restrito a admin no servidor. Lê os secrets do servidor (process.env) e
 *  devolve só presente/ausente, nomes de filial/conta e quantidades. Não grava nada e não registra URL nem cabeçalhos. */
export const testarConexaoIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ dia: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(d))
  .handler(async ({ context, data }) => {
    const { data: admin, error } = await context.supabase.rpc('has_role', { _user_id: context.userId, _role: 'admin' });
    if (error || !admin) throw new Error('Apenas o administrador pode testar a conexão com o IXC.');
    return testarConexaoIxcCom(process.env, fetch as unknown as Buscar, data.dia, fetch as unknown as BuscarIp);
  });
