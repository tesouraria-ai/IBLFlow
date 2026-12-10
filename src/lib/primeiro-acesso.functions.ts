import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { mensagemErroAuth, senhaNova, telefoneE164, validar } from './admin.functions';

const JA_EXISTE_ADMIN = 'Já existe um administrador. Entre com seu telefone e senha.';

type ClienteAdmin = {
  auth: { admin: { createUser: (dados: any) => Promise<any>; deleteUser: (id: string) => Promise<any> } };
  from: (tabela: string) => any;
  rpc: (funcao: string, args: any) => Promise<any>;
};

export const primeiroAdminSchema = z.object({
  nome: z.string().trim().min(2, 'Informe o nome.').max(120),
  telefone: telefoneE164,
  senha: senhaNova,
  confirmacao: z.string(),
}).refine((dados) => dados.confirmacao === dados.senha, {
  message: 'As senhas não conferem.',
  path: ['confirmacao'],
});

export async function executarExisteAdmin(admin: ClienteAdmin): Promise<boolean> {
  const { count, error } = await admin.from('user_roles').select('user_id', { count: 'exact', head: true }).eq('role', 'admin');
  if (error) throw error;
  return (count ?? 0) > 0;
}

export async function executarCriarPrimeiroAdmin(input: unknown, admin: ClienteAdmin): Promise<{ ok: true }> {
  const data = validar(primeiroAdminSchema, input);
  if (await executarExisteAdmin(admin)) throw new Error(JA_EXISTE_ADMIN);

  let resposta: any;
  try {
    resposta = await admin.auth.admin.createUser({
      phone: data.telefone,
      password: data.senha,
      phone_confirm: true,
      user_metadata: { nome: data.nome },
    });
  } catch (erro: any) {
    throw new Error(mensagemErroAuth(erro));
  }
  const { data: criado, error } = resposta ?? {};
  if (error || !criado?.user) throw new Error(mensagemErroAuth(error));

  const id = criado.user.id as string;
  let promocao: any;
  try {
    promocao = await admin.rpc('promover_primeiro_admin', { _user_id: id });
  } catch (erro) {
    await admin.auth.admin.deleteUser(id);
    throw erro;
  }
  if (promocao?.error || promocao?.data !== true) {
    await admin.auth.admin.deleteUser(id);
    if (promocao?.error) throw new Error(promocao.error.message ?? 'Não foi possível promover o administrador.');
    throw new Error(JA_EXISTE_ADMIN);
  }
  return { ok: true };
}

const clienteAdmin = async (): Promise<ClienteAdmin> => {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  return supabaseAdmin as unknown as ClienteAdmin;
};

export const existeAdmin = createServerFn({ method: 'GET' }).handler(async () => {
  try {
    return { existe: await executarExisteAdmin(await clienteAdmin()) };
  } catch (erro) {
    console.error('[primeiro-acesso] falha ao verificar administrador', erro);
    return { existe: true };
  }
});

export const criarPrimeiroAdmin = createServerFn({ method: 'POST' })
  .inputValidator((input: { nome: string; telefone: string; senha: string; confirmacao: string }) => input)
  .handler(async ({ data }) => executarCriarPrimeiroAdmin(data, await clienteAdmin()));
