import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { SENHA_MINIMA, telefoneParaGravar } from './telefone';

async function exigirAdmin(context: { supabase: any; userId: string }) {
  const { data, error } = await context.supabase.rpc('has_role', { _user_id: context.userId, _role: 'admin' });
  if (error || !data) throw new Error('Apenas o administrador pode fazer isso.');
}

/** Importa os dados iniciais para o banco uma única vez (somente admin, somente se estiver vazio). */
export const importarDadosIniciais = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await exigirAdmin(context);
    // Dados iniciais removidos do código: os lançamentos entram pelas telas de importação.
    return { importado: false };
  });

export const listarUsuarios = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await exigirAdmin(context);
    const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
    const { usuariosDoAuth } = await import('./nomes-usuarios.functions');
    const usuarios = await usuariosDoAuth(supabaseAdmin);
    const { data: papeis } = await supabaseAdmin.from('user_roles').select('user_id, role');
    return usuarios.map((u: any) => ({
      papel: papelDe((papeis ?? []).filter((p) => p.user_id === u.id).map((p) => String(p.role))),
      id: u.id,
      nome: String((u.user_metadata as any)?.nome ?? ''),
      trocarSenha: (u.user_metadata as any)?.trocarSenha === true,
      telefone: u.phone ?? '',
      email: u.email ?? '',
      confirmado: !!u.last_sign_in_at,
      admin: (papeis ?? []).some((p) => p.user_id === u.id && p.role === 'admin'),
      criadoEm: u.created_at,
    }));
  });

// ---------- Papéis (enum app_role: user, aprovador, admin) ----------
import { PAPEIS, ROTULO_PAPEL, papelDe, type Papel } from './papeis';
export { PAPEIS, ROTULO_PAPEL, papelDe, type Papel };

// ---------- Acesso por telefone + senha (somente admin) ----------
// O telefone pode chegar com máscara ("(99) 99188-1991"), com +55 ou só dígitos; é normalizado para 55 + DDD + número,
// só dígitos, antes de ir ao Supabase. A senha tem no mínimo 8 caracteres.
export const telefoneE164 = z.string().trim().transform((v, ctx) => {
  const t = telefoneParaGravar(v);
  if (!t) { ctx.addIssue({ code: 'custom', message: 'Telefone inválido. Use um celular com DDD: (XX) XXXXX-XXXX.' }); return z.NEVER; }
  return t;
});
export const senhaNova = z.string().min(SENHA_MINIMA, `A senha precisa ter pelo menos ${SENHA_MINIMA} caracteres.`).max(72, 'A senha pode ter no máximo 72 caracteres.');
export const novoUsuarioSchema = z.object({
  nome: z.string().trim().min(2, 'Informe o nome.').max(120),
  telefone: telefoneE164,
  papel: z.enum(PAPEIS),
  senha: senhaNova,
});
export const alterarPapelSchema = z.object({ id: z.string().uuid(), papel: z.enum(PAPEIS) });
export const redefinirSenhaSchema = z.object({ id: z.string().uuid(), senha: senhaNova });
export const definirTelefoneSchema = z.object({ id: z.string().uuid(), telefone: telefoneE164 });
export const validar = <T,>(schema: z.ZodType<T>, input: unknown): T => {
  const r = schema.safeParse(input);
  if (!r.success) throw new Error(r.error.issues[0]?.message ?? 'Dados inválidos.');
  return r.data;
};
/** Erro do Supabase Auth em texto claro, SEMPRE com o código e o texto originais (nada de mensagem fixa). */
export function mensagemErroAuth(e: { message?: string; code?: string; status?: number; name?: string } | null | undefined, acao = 'criar o usuário'): string {
  const texto = String(e?.message ?? '').trim();
  const codigo = String(e?.code ?? '').trim() || (e?.status ? String(e.status) : '');
  const t = `${codigo} ${texto}`.toLowerCase();
  const claro =
    /phone_exists|user_already_exists|email_exists|already (been )?registered|already exists|duplicate/.test(t) ? 'Telefone já cadastrado para outro usuário.'
    : /weak_password|password should be at least|password.*(short|characters)/.test(t) ? `Senha curta: a senha precisa ter pelo menos ${SENHA_MINIMA} caracteres (e cumprir a política de senha do Supabase).`
    : /sms_send_failed|error sending (confirmation )?sms|sms provider|twilio|messagebird|vonage|textlocal/.test(t) ? 'Falha no envio de SMS: o telefone precisa ir já confirmado (phone_confirm) ou o envio de SMS precisa estar configurado no Supabase.'
    : /phone_provider_disabled|phone signups are disabled|provider is disabled|signups not allowed/.test(t) ? 'Cadastro por telefone desativado no Supabase (Authentication > Providers > Phone).'
    : /validation_failed|invalid phone|phone.*(invalid|format)|unable to validate phone/.test(t) ? 'Telefone inválido para o Supabase. Use um celular com DDD: (XX) XXXXX-XXXX.'
    : /not_admin|user not allowed|forbidden|invalid api key|service_role|jwt|unauthori[sz]ed|\b40[13]\b/.test(t) ? 'Sem permissão para criar usuários (só administrador; no servidor, a chave de serviço do Supabase precisa estar configurada).'
    : /database error/.test(t) ? 'Erro do banco ao gravar o usuário (gatilho de papel em auth.users).'
    : '';
  const original = [codigo && `código ${codigo}`, texto].filter(Boolean).join(': ');
  if (claro) return original ? `${claro} (${original})` : claro;
  return original ? `Não foi possível ${acao}: ${original}` : `Não foi possível ${acao} (o Supabase não informou o motivo).`;
}

type ContextoAdmin = { supabase: any; userId: string };
type ClienteAdmin = { auth: { admin: any }; from: (t: string) => any; rpc?: (fn: string, args: any) => any };

const textoErro = (e: { code?: string; message?: string }) => [e.code, e.message].filter(Boolean).join(': ');

/** Um papel por usuário: grava o novo (sem duplicar) e depois remove os demais. Nessa ordem o usuário nunca
 *  fica sem papel no meio da troca. */
async function gravarPapelUnico(admin: ClienteAdmin, userId: string, papel: Papel, anterior: Papel) {
  const trocar = async (para: Papel) => {
    const { error: e1 } = await admin.from('user_roles').upsert({ user_id: userId, role: para }, { onConflict: 'user_id,role', ignoreDuplicates: true });
    if (e1) throw new Error(`Não foi possível gravar o papel ${ROTULO_PAPEL[para]}: ${textoErro(e1)}`);
    const { error: e2 } = await admin.from('user_roles').delete().eq('user_id', userId).neq('role', para);
    if (e2) throw new Error(`Papel ${ROTULO_PAPEL[para]} gravado, mas não foi possível remover o anterior: ${textoErro(e2)}`);
  };
  await trocar(papel);
  if (papel === 'aprovador' && admin.rpc) {
    // Só "aprovador" ainda pode ficar sem acesso aos dados se tem_acesso (no banco) não incluir esse papel.
    // Confere depois de gravar; se ficaria sem acesso, desfaz e avisa (o SQL de tem_acesso está pendente de aprovação).
    const { data, error } = await admin.rpc('tem_acesso', { _user_id: userId });
    if (!error && data === false) {
      await trocar(anterior);
      throw new Error(`O papel Aprovador ainda não dá acesso aos dados no banco (a função tem_acesso só aceita admin e user). Nada foi alterado: o papel continua ${ROTULO_PAPEL[anterior]}. Confira a função tem_acesso no banco.`);
    }
  }
}

/** Cria o acesso (já confirmado). A trigger handle_new_user_role dá o papel "user"; para Aprovador ou Administrador
 *  o papel é trocado (um papel por usuário). Exige administrador antes de qualquer coisa. */
export async function executarCriarUsuario(context: ContextoAdmin, input: unknown, admin: ClienteAdmin) {
  await exigirAdmin(context);
  const data = validar(novoUsuarioSchema, input);
  // phone_confirm: true → o Supabase não tenta enviar SMS de confirmação (o envio de SMS não está configurado).
  // Sem email: a trigger handle_new_user_role trata email nulo e grava o papel "user".
  let resposta: any;
  try {
    resposta = await admin.auth.admin.createUser({ phone: data.telefone, password: data.senha, phone_confirm: true, user_metadata: { nome: data.nome } });
  } catch (e: any) {
    console.error('[criarUsuario] falha ao chamar o Supabase', e);
    throw new Error(mensagemErroAuth(e));
  }
  const { data: criado, error } = resposta ?? {};
  if (error || !criado?.user) {
    console.error('[criarUsuario] Supabase recusou a criação', { code: error?.code, status: error?.status, message: error?.message });
    throw new Error(mensagemErroAuth(error));
  }
  if (data.papel !== 'user') {
    try { await gravarPapelUnico(admin, criado.user.id, data.papel, 'user'); }
    catch (e: any) { throw new Error(`Usuário criado, mas o papel ${ROTULO_PAPEL[data.papel]} não foi gravado. ${e?.message ?? ''}`.trim()); }
  }
  return { id: criado.user.id };
}

/** Troca o papel (somente admin). Não deixa o último administrador deixar de ser administrador.
 *  Registra em atividades: quem alterou, de quem, papel anterior e novo. */
export async function executarAlterarPapel(context: ContextoAdmin, input: unknown, admin: ClienteAdmin) {
  await exigirAdmin(context);
  const data = validar(alterarPapelSchema, input);
  const { data: linhas, error } = await admin.from('user_roles').select('user_id, role');
  if (error) throw new Error(`Não foi possível ler os papéis: ${textoErro(error)}`);
  const todas = (linhas ?? []) as { user_id: string; role: string }[];
  const anterior = papelDe(todas.filter(l => l.user_id === data.id).map(l => String(l.role)));
  const novo = data.papel;
  const { data: alvo } = await admin.auth.admin.getUserById(data.id);
  const nome = String(alvo?.user?.user_metadata?.nome || alvo?.user?.phone || alvo?.user?.email || data.id);
  if (anterior === novo) return { nome, anterior, novo, alterado: false };
  if (anterior === 'admin') {
    const admins = new Set(todas.filter(l => l.role === 'admin').map(l => l.user_id));
    if (admins.size <= 1) throw new Error('Não é possível rebaixar o último administrador. Dê o papel de Administrador a outra pessoa antes.');
  }
  await gravarPapelUnico(admin, data.id, novo, anterior);
  const { data: quem } = await admin.auth.admin.getUserById(context.userId);
  const autor = String(quem?.user?.user_metadata?.nome || quem?.user?.phone || quem?.user?.email || context.userId);
  const quando = new Date().toISOString();
  const registro = {
    id: `PAPEL-${data.id}-${Date.now()}`, tipo: 'ajuste', data: quando.slice(0, 10), quando, usuarioId: context.userId, usuario: autor,
    descricao: `Papel de ${nome}: ${ROTULO_PAPEL[anterior]} → ${ROTULO_PAPEL[novo]}`, conta: '-', quantidade: 0, status: 'Alterado',
    alvoId: data.id, alvoNome: nome, papelAnterior: anterior, papelNovo: novo,
  };
  const { error: e3 } = await admin.from('atividades').insert({ id: registro.id, dados: registro, created_by: context.userId });
  if (e3) throw new Error(`Papel alterado, mas o registro em atividades falhou: ${textoErro(e3)}`);
  return { nome, anterior, novo, alterado: true };
}

export async function executarRedefinirSenha(context: ContextoAdmin, input: unknown, admin: ClienteAdmin) {
  await exigirAdmin(context);
  const data = validar(redefinirSenhaSchema, input);
  const { error } = await admin.auth.admin.updateUserById(data.id, { password: data.senha });
  if (error) throw new Error(mensagemErroAuth(error, 'redefinir a senha'));
  return { ok: true };
}

/** Migração de quem entrava por email: grava o telefone (já confirmado) para passar a entrar por telefone + senha. */
export async function executarDefinirTelefone(context: ContextoAdmin, input: unknown, admin: ClienteAdmin) {
  await exigirAdmin(context);
  const data = validar(definirTelefoneSchema, input);
  const { error } = await admin.auth.admin.updateUserById(data.id, { phone: data.telefone, phone_confirm: true });
  if (error) throw new Error(mensagemErroAuth(error, 'definir o telefone'));
  return { ok: true };
}

const clienteAdmin = async () => {
  try { return (await import('@/integrations/supabase/client.server')).supabaseAdmin as unknown as ClienteAdmin; }
  catch (e: any) { console.error('[admin] cliente de serviço indisponível', e); throw new Error(`Sem permissão no servidor: ${e?.message ?? 'chave de serviço do Supabase ausente'}`); }
};

export const criarUsuario = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { nome: string; telefone: string; papel: Papel; senha: string }) => input)
  .handler(async ({ data, context }) => executarCriarUsuario(context as ContextoAdmin, data, await clienteAdmin()));

export const redefinirSenhaUsuario = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { id: string; senha: string }) => input)
  .handler(async ({ data, context }) => executarRedefinirSenha(context as ContextoAdmin, data, await clienteAdmin()));

export const alterarPapelUsuario = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { id: string; papel: Papel }) => input)
  .handler(async ({ data, context }) => executarAlterarPapel(context as ContextoAdmin, data, await clienteAdmin()));

export const definirTelefoneUsuario = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { id: string; telefone: string }) => input)
  .handler(async ({ data, context }) => executarDefinirTelefone(context as ContextoAdmin, data, await clienteAdmin()));

// ---------- Contas bancárias (somente admin) ----------

const contaSchema = z.object({
  id: z.number().int().positive().optional(),
  nome: z.string().trim().min(2).max(120),
  empresaNome: z.string().trim().min(1).max(60),
  filial: z.string().trim().max(120).optional(),
  saldoInicial: z.number().finite(),
  tipo: z.enum(['banco', 'caixa']),
  ativa: z.boolean(),
  entraConciliacao: z.boolean().optional(),
});

function mesmoTexto(a?: string, b?: string) {
  const n = (v?: string) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
  return n(a) === n(b);
}

/** Lançamentos da conta: busca pelo nome exato e pelo número da conta (outras grafias da mesma conta) e confirma
 *  com mesmaConta. Ordena por id para paginar sem perder nem repetir linhas. */
async function movimentosDaConta(supabase: any, nomeConta: string, colunas: string): Promise<any[]> {
  const { mesmaConta, numeroDaConta } = await import('./utils');
  const porId = new Map<string, any>();
  const { nomeContaEquivalente } = await import('./importacao');
  const consultas = [(q: any) => q.ilike('dados->>banco', nomeConta.replace(/[%_]/g, '\\$&'))];
  // Grafias equivalentes cadastradas (ex.: "CAIXA DINHEIRO" = "Dinheiro")
  for (const g of ['CAIXA DINHEIRO']) if (nomeContaEquivalente(g) && mesmaConta(g, nomeConta)) consultas.push((q: any) => q.ilike('dados->>banco', g));
  const numero = numeroDaConta(nomeConta);
  if (numero) consultas.push((q: any) => q.like('dados->>banco', `%${numero}%`));
  for (const filtrar of consultas) {
    for (let de = 0; ; de += 1000) {
      const { data, error } = await filtrar(supabase.from('movimentos').select(`id, banco:dados->>banco, ${colunas}`)).order('id').range(de, de + 999);
      if (error) throw new Error('Não foi possível ler os lançamentos da conta.');
      for (const l of data ?? []) if (mesmaConta(l.banco, nomeConta)) porId.set(l.id, l);
      if (!data || data.length < 1000) break;
    }
  }
  return [...porId.values()];
}

/** Conta os lançamentos LIGADOS à conta, pela mesma regra das telas (utils.contaDoLancamento): os movimentos guardam
 *  só o nome do banco e a empresa; cada um é ligado à conta ativa de mesmo nome (da empresa, senão a conta "Todas").
 *  Conta inativa com uma ativa de mesmo nome (ex.: os "Dinheiro" antigos por empresa) não tem lançamentos ligados → 0.
 *  Só lê; não altera nenhum lançamento. */
export async function contarLancamentos(supabase: any, conta: { id: number; nome: string; empresaNome?: string }): Promise<number> {
  const { lancamentosLigadosAConta } = await import('./utils');
  const { data: contas, error: e1 } = await supabase.from('bancos').select('id, dados');
  if (e1) throw new Error('Não foi possível verificar as contas.');
  const cadastro = (contas ?? []).map((b: any) => ({ ...(b.dados ?? {}), id: Number(b.id) }));
  if (!cadastro.some((b: any) => b.id === conta.id)) cadastro.push({ ...conta });
  const movimentos = await movimentosDaConta(supabase, conta.nome, 'empresaNome:dados->>empresaNome, empresa:dados->>empresa');
  return lancamentosLigadosAConta({ id: conta.id }, cadastro, movimentos).length;
}

/** Cadastra (sem id) ou edita (com id) uma conta. Renomear só é permitido se a conta não tiver lançamentos. */
export const salvarConta = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: z.input<typeof contaSchema>) => contaSchema.parse(input))
  .handler(async ({ data, context }) => {
    await exigirAdmin(context);
    const { supabase } = context as { supabase: any };
    const { data: todas, error } = await supabase.from('bancos').select('id, dados');
    if (error) throw new Error('Não foi possível ler as contas.');
    const duplicada = (todas ?? []).find((b: any) => b.id !== data.id && mesmoTexto(b.dados?.nome, data.nome) && mesmoTexto(b.dados?.empresaNome, data.empresaNome));
    if (duplicada) throw new Error(`Já existe a conta "${data.nome}" na empresa ${data.empresaNome}.`);
    // Conta de todas as empresas e filiais: grava empresaNome 'TODAS' e filial vazia (regra de contaDeTodasEmpresas).
    // Não exige empresa cadastrada nem cria empresa nova.
    const { contaDeTodasEmpresas } = await import('./utils');
    const todasEmpresas = contaDeTodasEmpresas(data);
    const campos = { nome: data.nome, empresaNome: todasEmpresas ? 'TODAS' : data.empresaNome, filial: todasEmpresas ? '' : (data.filial ?? ''), saldoInicial: Math.round(data.saldoInicial * 100) / 100, tipo: data.tipo, ativa: data.ativa, ...(data.entraConciliacao === undefined ? {} : { entraConciliacao: data.entraConciliacao }) };
    if (data.id) {
      const atual = (todas ?? []).find((b: any) => b.id === data.id);
      if (!atual) throw new Error('Conta não encontrada.');
      if (atual.dados?.nome !== data.nome) {
        const qtd = await contarLancamentos(supabase, { id: data.id, nome: atual.dados?.nome, empresaNome: atual.dados?.empresaNome });
        if (qtd > 0) throw new Error(`A conta tem ${qtd} lançamento(s) ligados ao nome atual; não é possível renomear.`);
      }
      const dados = { ...atual.dados, ...campos, id: data.id };
      const { error: e2 } = await supabase.from('bancos').update({ dados, updated_at: new Date().toISOString() }).eq('id', data.id);
      if (e2) throw new Error('Não foi possível salvar a conta.');
      return dados;
    }
    const id = Math.max(0, ...(todas ?? []).map((b: any) => Number(b.id) || 0)) + 1;
    const dados = { ...campos, id };
    const { error: e3 } = await supabase.from('bancos').insert({ id, dados });
    if (e3) throw new Error('Não foi possível cadastrar a conta.');
    return dados;
  });

// ---------- "Entra na conciliação" (só admin) ----------
export const marcarConciliacaoSchema = z.object({ ids: z.array(z.number().int().positive()).min(1).max(500), entra: z.boolean() });

/** Marca/desmarca "Entra na conciliação" em várias contas (só o campo dados.entraConciliacao muda). Devolve as contas. */
export async function executarMarcarConciliacao(context: ContextoAdmin, input: unknown) {
  await exigirAdmin(context);
  const { ids, entra } = validar(marcarConciliacaoSchema, input);
  const { data: contas, error } = await context.supabase.from('bancos').select('id, dados').in('id', ids);
  if (error) throw new Error('Não foi possível ler as contas.');
  const achadas = new Set((contas ?? []).map((b: any) => Number(b.id)));
  const faltam = ids.filter(id => !achadas.has(id));
  if (faltam.length) throw new Error(`Conta não encontrada: ${faltam.join(', ')}.`);
  const atualizadas: any[] = [];
  for (const b of contas ?? []) {
    const dados = { ...(b.dados ?? {}), id: Number(b.id), entraConciliacao: entra };
    const { error: e2 } = await context.supabase.from('bancos').update({ dados, updated_at: new Date().toISOString() }).eq('id', b.id);
    if (e2) throw new Error(`Não foi possível gravar a conta ${dados.nome ?? b.id}.`);
    atualizadas.push(dados);
  }
  return atualizadas;
}

export const marcarConciliacaoContas = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { ids: number[]; entra: boolean }) => input)
  .handler(async ({ data, context }) => executarMarcarConciliacao(context as ContextoAdmin, data));

/** Exclui a conta só se não houver lançamentos; caso contrário devolve a quantidade para a tela oferecer inativar. */
export const excluirConta = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { id: number }) => z.object({ id: z.number().int().positive() }).parse(input))
  .handler(async ({ data, context }) => {
    await exigirAdmin(context);
    const { supabase } = context as { supabase: any };
    const { data: conta, error } = await supabase.from('bancos').select('id, dados').eq('id', data.id).maybeSingle();
    if (error || !conta) throw new Error('Conta não encontrada.');
    const lancamentos = await contarLancamentos(supabase, { id: conta.id, nome: conta.dados?.nome, empresaNome: conta.dados?.empresaNome });
    if (lancamentos > 0) return { excluida: false, lancamentos };
    const { error: e2 } = await supabase.from('bancos').delete().eq('id', data.id);
    if (e2) throw new Error('Não foi possível excluir a conta.');
    return { excluida: true, lancamentos: 0 };
  });

// ---------- Conciliação em lote (somente admin) ----------
// O cliente divide seleções grandes em partes de até LIMITE_POR_CHAMADA ids e envia uma parte por vez,
// sempre com o mesmo identificador de lote. Reenviar uma parte já gravada não duplica nada: lançamentos
// já conciliados no MESMO lote contam como conciliados; os demais casos voltam em "ignorados" com o motivo.

const LIMITE_POR_CHAMADA = 500;
const idsSchema = z.array(z.string().min(1).max(200)).max(LIMITE_POR_CHAMADA);

type Ignorado = { id: string; motivo: string };

async function lerMovimentos(supabase: any, ids: string[]): Promise<Map<string, any>> {
  const porId = new Map<string, any>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data: parte, error } = await supabase.from('movimentos').select('id, dados').in('id', ids.slice(i, i + 200));
    if (error) throw new Error('Não foi possível ler os lançamentos.');
    for (const l of parte ?? []) porId.set(l.id, l.dados);
  }
  return porId;
}

/** Separa o que gravar, o que já está no mesmo lote (reenvio) e o que não pode ser conciliado. */
function separar(ids: string[], porId: Map<string, any>, lote: string, extrato: boolean) {
  const gravar: { id: string; dados: any }[] = [];
  const jaNoLote: any[] = [];
  const ignorados: Ignorado[] = [];
  for (const id of ids) {
    const m = porId.get(id);
    if (!m) ignorados.push({ id, motivo: 'não encontrado' });
    else if (m.status === 'conciliado' && m.conciliadoCom === lote) jaNoLote.push({ ...m, id });
    else if ((m.origem === 'extrato') !== extrato) ignorados.push({ id, motivo: extrato ? 'não é do lado banco' : 'não é do lado interno' });
    else if (!['pendente', 'parcial'].includes(m.status)) ignorados.push({ id, motivo: `status ${m.status ?? 'desconhecido'}` });
    else gravar.push({ id, dados: m });
  }
  return { gravar, jaNoLote, ignorados };
}

async function gravarConciliados(supabase: any, linhas: { id: string; dados: any }[], extras: Record<string, unknown>) {
  const agora = new Date().toISOString();
  const atualizados = linhas.map(l => ({ id: l.id, dados: { ...l.dados, id: l.id, status: 'conciliado', conciliadoEm: agora, ...extras }, updated_at: agora }));
  if (atualizados.length) {
    const { error } = await supabase.from('movimentos').upsert(atualizados, { onConflict: 'id' });
    if (error) throw new Error('Não foi possível gravar esta parte. Nada desta parte foi alterado.');
  }
  return { agora, movimentos: atualizados.map(a => a.dados) };
}

/** Concilia lançamentos do banco com internos (até 500 ids por chamada, somando os dois lados).
 *  Chamada única (parteDeLote = false): exige os dois lados, todos pendentes, e confere a diferença no servidor.
 *  Seleção grande (parteDeLote = true): o cliente já conferiu a diferença da seleção inteira e envia em partes. */
export const conciliarEmLote = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { bancoIds: string[]; internoIds: string[]; confirmarDiferenca: boolean; lote?: string; parteDeLote?: boolean; motivo?: string }) =>
    z.object({
      bancoIds: idsSchema,
      internoIds: idsSchema,
      confirmarDiferenca: z.boolean(),
      motivo: z.enum(['tarifa', 'juros', 'desconto', 'valor_a_mais', 'outro']).optional(),
      lote: z.string().regex(/^LOTE-\d{10,16}$/).optional(),
      parteDeLote: z.boolean().optional(),
    }).refine(d => d.bancoIds.length + d.internoIds.length >= 1, 'Nenhum lançamento enviado.')
      .refine(d => d.bancoIds.length + d.internoIds.length <= LIMITE_POR_CHAMADA, `No máximo ${LIMITE_POR_CHAMADA} lançamentos por chamada.`)
      .parse(input))
  .handler(async ({ data, context }) => {
    // Analista também concilia em lote (as permissões de gravação são as do próprio usuário); a diferença segue o
    // limite por lançamento do analista. Administrador não tem limite.
    const { supabase } = context as { supabase: any };
    const { data: ehAdm } = await supabase.rpc('has_role', { _user_id: context.userId, _role: 'admin' });
    const admin = !!ehAdm;
    if (!admin) {
      const { data: acesso, error: erroAcesso } = await supabase.rpc('tem_acesso', { _user_id: context.userId });
      if (erroAcesso || !acesso) throw new Error('Sem acesso para conciliar.');
    }
    const { sentidoDoLancamento } = await import('./utils');
    if (new Set([...data.bancoIds, ...data.internoIds]).size !== data.bancoIds.length + data.internoIds.length) throw new Error('Um lançamento foi enviado em duplicidade ou nos dois lados.');
    const lote = data.lote ?? `LOTE-${Date.now()}`;
    const porId = await lerMovimentos(supabase, [...data.bancoIds, ...data.internoIds]);
    const banco = separar(data.bancoIds, porId, lote, true);
    const interno = separar(data.internoIds, porId, lote, false);
    const sinal = (m: any) => (sentidoDoLancamento(m) === 'entrada' ? 1 : -1) * (Number(m?.valor) || 0); // valor com sinal (extrato: coluna de fluxo)
    const soma = (l: any[]) => Math.round(l.reduce((s, m) => s + sinal(m), 0) * 100) / 100;
    const totalBanco = soma(banco.gravar.map(l => l.dados));
    const totalInterno = soma(interno.gravar.map(l => l.dados));
    const diferenca = Math.round((totalBanco - totalInterno) * 100) / 100;
    if (!data.parteDeLote) {
      if (!data.bancoIds.length || !data.internoIds.length) throw new Error('Selecione lançamentos dos dois lados.');
      if (banco.ignorados.length || interno.ignorados.length) throw new Error('Há lançamentos selecionados que não estão pendentes ou estão no lado errado. Recarregue a tela.');
      if (diferenca !== 0 && !data.motivo) throw new Error(`Diferença de ${diferenca.toFixed(2)} entre banco e interno: informe o motivo.`);
    } else if (data.confirmarDiferenca && !admin) {
      throw new Error('Com diferença, o lote precisa ir de uma vez (até 500 lançamentos).');
    }
    // Diferença: cada lançamento interno é casado com uma linha do banco e fica com o valor dela (valor original guardado);
    // a diferença de cada lançamento é checada contra o limite do analista.
    if (diferenca !== 0 && !data.parteDeLote) {
      const { parearLote, checarLimite } = await import('./conciliacao-limite');
      const { pares, sobrasBanco, sobrasInterno } = parearLote(banco.gravar.map(l => ({ ...l.dados, id: l.id })), interno.gravar.map(l => ({ ...l.dados, id: l.id })));
      if (sobrasBanco.length || sobrasInterno.length) throw new Error(`${sobrasBanco.length + sobrasInterno.length} linha(s) sem par no lote: com diferença, cada lançamento precisa de uma linha do banco.`);
      const comDiferenca = pares.filter(p => p.diferenca !== 0);
      const porId = new Map(interno.gravar.map(l => [l.id, l]));
      const erros = checarLimite(comDiferenca.map(p => ({ descricao: String(porId.get(p.internoId)?.dados?.item ?? p.internoId), diferenca: p.diferenca })), admin);
      if (erros.length) throw new Error(erros.join(' '));
      for (const p of comDiferenca) {
        const l = porId.get(p.internoId)!;
        l.dados = { ...l.dados, valorOriginal: l.dados.valorOriginal ?? Number(l.dados.valor), valor: Math.abs(p.valorExtrato) };
      }
    }
    // Linha do extrato sem plano: herda o plano do lançamento pareado nesta parte (ou o plano comum dos lançamentos).
    const { planosHerdadosNoLote } = await import('./conciliacao-limite');
    const herdados = planosHerdadosNoLote(banco.gravar.map(l => ({ ...l.dados, id: l.id })), interno.gravar.map(l => ({ ...l.dados, id: l.id })));
    for (const l of banco.gravar) { const h = herdados.get(l.id); if (h) l.dados = { ...l.dados, ...h }; }
    // Conta: o lançamento interno passa a ser da conta do extrato quando era de outra (não vale para Dinheiro nem ficha).
    const { contaAlvoPorInterno, contaDaConciliacao, AVISO_CONTA_ALTERADA } = await import('./conciliacao-extrato');
    const alvosConta = contaAlvoPorInterno(banco.gravar.map(l => ({ ...l.dados, id: l.id })), interno.gravar.map(l => ({ ...l.dados, id: l.id })));
    const avisos: string[] = [];
    for (const l of interno.gravar) {
      const t = alvosConta.get(l.id);
      const troca = t ? contaDaConciliacao(l.dados, t) : null;
      if (troca) { l.dados = { ...l.dados, banco: troca.banco, contaAnterior: troca.contaAnterior }; avisos.push(AVISO_CONTA_ALTERADA(troca.contaAnterior, troca.banco)); }
    }
    // Linha do extrato conciliada em lote vira só o lado banco, como na tela (mesma mescla): vinculadoA = interno pareado
    // (sem par, o primeiro interno da parte; numa parte sem interno, o próprio lote), valor original guardado e valor zero.
    // Reenvio da mesma parte: essas linhas já estão no lote (jaNoLote) e não entram aqui de novo.
    const { ancorasDoLote } = await import('./conciliacao-limite');
    const { camposMesclaExtrato } = await import('./conciliacao-mescla');
    const agoraMescla = new Date().toISOString();
    const ancoras = ancorasDoLote(banco.gravar.map(l => ({ ...l.dados, id: l.id })), interno.gravar.map(l => ({ ...l.dados, id: l.id })), String(interno.gravar[0]?.id ?? lote));
    for (const l of banco.gravar) l.dados = { ...l.dados, ...camposMesclaExtrato(l.dados, ancoras.get(l.id) ?? lote, agoraMescla) };
    const conciliadoPor = String((context as any).claims?.email || (context as any).claims?.phone || context.userId);
    const { agora, movimentos } = await gravarConciliados(supabase, [...banco.gravar, ...interno.gravar], { conciliadoCom: lote, conciliadoPor });
    return {
      lote, conciliadoPor, conciliadoEm: agora, totalBanco, totalInterno, diferenca,
      movimentos: [...movimentos, ...banco.jaNoLote, ...interno.jaNoLote],
      ignorados: [...banco.ignorados, ...interno.ignorados],
      avisos,
    };
  });

/** Marca lançamentos internos como conciliados sem lado banco (meses antigos já conciliados fora do sistema).
 *  Somente admin; até 500 ids por chamada; grava quem marcou e quando. */
export const marcarConciliadoSemBanco = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { ids: string[]; lote?: string }) =>
    z.object({ ids: idsSchema.min(1), lote: z.string().regex(/^MANUAL-\d{10,16}$/).optional() }).parse(input))
  .handler(async ({ data, context }) => {
    await exigirAdmin(context);
    const { supabase } = context as { supabase: any };
    const ids = [...new Set(data.ids)];
    const lote = data.lote ?? `MANUAL-${Date.now()}`;
    const { gravar, jaNoLote, ignorados } = separar(ids, await lerMovimentos(supabase, ids), lote, false);
    const conciliadoPor = String((context as any).claims?.email || (context as any).claims?.phone || context.userId);
    const { agora, movimentos } = await gravarConciliados(supabase, gravar, { conciliadoCom: lote, conciliacaoManual: true, conciliadoPor });
    return { lote, conciliadoPor, conciliadoEm: agora, movimentos: [...movimentos, ...jaNoLote], ignorados };
  });

// ---------- Reimportar mês (somente admin) ----------

type CriterioMes = 'pagamento' | 'competencia';
type TipoLancamento = 'receitas' | 'despesas' | 'tudo';

/** Lançamentos (não extrato) da conta no mês. O mês é o do pagamento (senão vencimento) ou o da competência.
 *  Só entram os do tipo pedido: reimportar receitas nunca apaga despesas, e vice-versa. */
async function lancamentosDoMes(supabase: any, banco: string, mes: string, criterio: CriterioMes, tipo: TipoLancamento) {
  const { competenciaDe, ehReceita } = await import('./utils');
  const { dataDeReferencia } = await import('./calendar-utils');
  const achados: { id: string; conciliado: boolean }[] = [];
  // Inclui lançamentos gravados com outra grafia da mesma conta (ex.: "SANTA INES / 23280-7").
  for (const l of await movimentosDaConta(supabase, banco, 'dados')) {
    // Extratos bancários nunca são apagados aqui: só lançamentos importados/manuais.
    if (l.dados?.origem === 'extrato') continue;
    const doMes = criterio === 'pagamento' ? dataDeReferencia(l.dados, 'pagamento').slice(0, 7) === mes : competenciaDe(l.dados) === mes;
    if (!doMes) continue;
    if (tipo !== 'tudo' && ehReceita(l.dados) !== (tipo === 'receitas')) continue;
    achados.push({ id: l.id, conciliado: l.dados?.status === 'conciliado' });
  }
  return achados;
}

const mesSchema = z.object({
  banco: z.string().trim().min(1).max(200),
  competencia: z.string().regex(/^\d{4}-\d{2}$/), // mês AAAA-MM (de pagamento ou de competência, conforme o critério)
  criterio: z.enum(['pagamento', 'competencia']).default('pagamento'),
  tipo: z.enum(['receitas', 'despesas', 'tudo']).default('tudo'),
});

/** Quantos lançamentos (não extrato) existem para o banco e a competência, e quantos já estão conciliados. */
export const contarLancamentosDoMes = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { banco: string; competencia: string; criterio?: CriterioMes; tipo?: TipoLancamento }) => mesSchema.parse(input))
  .handler(async ({ data, context }) => {
    await exigirAdmin(context);
    const achados = await lancamentosDoMes((context as any).supabase, data.banco, data.competencia, data.criterio, data.tipo);
    return { quantidade: achados.length, conciliados: achados.filter(a => a.conciliado).length };
  });

/** Apaga os lançamentos (não extrato) do banco e competência. Exige que a quantidade confirmada na tela seja a atual. */
export const apagarLancamentosDoMes = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { banco: string; competencia: string; criterio?: CriterioMes; tipo?: TipoLancamento; quantidadeConfirmada: number }) =>
    mesSchema.extend({ quantidadeConfirmada: z.number().int().min(0) }).parse(input))
  .handler(async ({ data, context }) => {
    await exigirAdmin(context);
    const { supabase } = context as { supabase: any };
    const achados = await lancamentosDoMes(supabase, data.banco, data.competencia, data.criterio, data.tipo);
    if (achados.length !== data.quantidadeConfirmada) throw new Error(`A quantidade mudou (agora ${achados.length}). Confira de novo antes de apagar.`);
    const ids = achados.map(a => a.id);
    for (let i = 0; i < ids.length; i += 500) {
      const { error } = await supabase.from('movimentos').delete().in('id', ids.slice(i, i + 500));
      if (error) throw new Error(`Parou após apagar ${i} de ${ids.length}. Nada foi importado ainda; confira e tente de novo.`);
    }
    return { apagados: ids.length, ids };
  });

// ---------- Filiais (somente admin) ----------

/** Exclui uma filial do grupo só se nenhum lançamento a usar. Filial cadastrada pelo admin é apagada do catálogo;
 *  filial da lista do código é marcada em "filiais_removidas". Devolve quantos lançamentos usam a filial. */
export const excluirFilial = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { grupo: string; filial: string }) =>
    z.object({ grupo: z.string().trim().min(1).max(60), filial: z.string().trim().min(1).max(120) }).parse(input))
  .handler(async ({ data, context }) => {
    await exigirAdmin(context);
    const { supabase } = context as { supabase: any };
    // Contagem no banco (sem baixar lançamentos). Compara sem diferenciar maiúsculas; % e _ escapados.
    const padrao = data.filial.replace(/[\\%_]/g, c => `\\${c}`);
    const { count, error } = await supabase.from('movimentos').select('id', { count: 'exact', head: true }).ilike('dados->>filial', padrao);
    if (error) throw new Error('Não foi possível verificar os lançamentos da filial.');
    if ((count ?? 0) > 0) return { excluida: false, lancamentos: count ?? 0 };
    const { error: e1 } = await supabase.from('catalogos').delete().eq('tipo', 'filiais_extras').contains('dados', { [data.grupo]: [data.filial] });
    if (e1) throw new Error('Não foi possível excluir a filial.');
    const { filiaisDoGrupo } = await import('./utils');
    // Filial da lista fixa do código (ainda visível): registra a remoção no catálogo.
    if (filiaisDoGrupo(data.grupo).includes(data.filial)) {
      const { error: e2 } = await supabase.from('catalogos').insert({ tipo: 'filiais_removidas', posicao: 0, dados: { [data.grupo]: [data.filial] } });
      if (e2) throw new Error('Não foi possível excluir a filial.');
    }
    return { excluida: true, lancamentos: 0 };
  });
