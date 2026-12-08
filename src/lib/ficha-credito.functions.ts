// Servidor: o crédito na ficha do sócio acompanha o lançamento "Ficha Sócio" (criar, editar, excluir). Só o
// administrador grava em fichas_lancamentos (RLS); por isso a gravação é aqui, com a chave de serviço, mas sempre a
// partir do lançamento como está no banco (lido com o cliente do próprio usuário) — nunca do que a tela mandou.
// Mês da ficha fechado: não altera e registra o aviso para o administrador (atividades).
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { acaoDoCredito, creditosDoLancamento, refDoCredito, SEM_SOCIO, type AcaoCredito, type CreditoGravado } from './ficha-credito';
import { ehContaFicha } from './socios';
import type { Movimento } from './types';

type Contexto = { supabase: any; userId: string };
type ClienteServico = { from: (t: string) => any };

export type ResultadoCreditoFicha = { acao: AcaoCredito['tipo'] | 'sem_acesso'; aviso?: string; creditoId?: number };

const paraCredito = (r: any): CreditoGravado => ({ id: Number(r.id), data: String(r.data ?? ''), competencia: String(r.competencia ?? ''), valor: Number(r.valor) || 0, descricao: String(r.descricao ?? ''), fichaId: Number(r.ficha_destino_id) });
const erro = (e: any, o_que: string) => new Error(`Não foi possível ${o_que}: ${[e?.code, e?.message].filter(Boolean).join(': ') || 'erro'}`);

async function exigirAcesso(context: Contexto) {
  const { data, error } = await context.supabase.rpc('tem_acesso', { _user_id: context.userId });
  if (error || !data) throw new Error('Sem acesso aos lançamentos.');
}
async function exigirAdmin(context: Contexto) {
  const { data, error } = await context.supabase.rpc('has_role', { _user_id: context.userId, _role: 'admin' });
  if (error || !data) throw new Error('Apenas o administrador pode fazer isso.');
}

async function carregarBase(admin: ClienteServico) {
  const [f, c, fe] = await Promise.all([
    admin.from('fichas_socios').select('id, nome'),
    admin.from('fichas_lancamentos').select('id, data, competencia, valor, descricao, ficha_destino_id').eq('tipo', 'credito').ilike('descricao', '%[ref:%'),
    admin.from('fichas_fechamentos').select('socio_id, competencia'),
  ]);
  if (f.error) throw erro(f.error, 'ler as fichas');
  if (c.error) throw erro(c.error, 'ler os créditos das fichas');
  if (fe.error) throw erro(fe.error, 'ler os meses fechados das fichas');
  const fechados = new Set((fe.data ?? []).map((r: any) => `${r.socio_id}|${r.competencia}`));
  return {
    fichas: ((f.data ?? []) as any[]).map((r: any) => ({ id: Number(r.id), nome: String(r.nome) })) as { id: number; nome: string }[],
    creditos: ((c.data ?? []) as any[]).map(paraCredito) as CreditoGravado[],
    fechado: (fichaId: number, competencia: string) => fechados.has(`${fichaId}|${competencia}`),
  };
}

async function registrar(admin: ClienteServico, context: Contexto, tipo: 'ficha' | 'aviso_ficha', descricao: string, extra: Record<string, unknown>) {
  const quando = new Date().toISOString();
  const id = `FICHA-${tipo === 'aviso_ficha' ? 'AVISO-' : ''}${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const dados = { id, tipo, data: quando.slice(0, 10), quando, usuarioId: context.userId, descricao, conta: 'Ficha Sócio', quantidade: 1, status: tipo === 'aviso_ficha' ? 'Pendente (admin)' : 'Ajustado', ...extra };
  await admin.from('atividades').insert({ id, dados, created_by: context.userId });
}

/** Acerta o crédito do lançamento `id` (como ele está no banco). `anterior`: os dados do lançamento antes de ser
 *  excluído — só servem para achar créditos antigos da importação; nunca criam crédito. */
/** `sistema`: execução automática do IXC (sem usuário logado). Só pula a checagem de acesso; a gravação segue a mesma
 *  rotina, com a chave de serviço e a referência do lançamento. */
export async function executarSincronizarCreditoFicha(context: Contexto, input: unknown, admin: ClienteServico, opcoes: { sistema?: boolean } = {}): Promise<ResultadoCreditoFicha> {
  const dados = z.object({ id: z.string().min(1).max(200), anterior: z.record(z.string(), z.unknown()).optional() }).parse(input);
  if (!opcoes.sistema) await exigirAcesso(context);
  const { data: linha, error } = await context.supabase.from('movimentos').select('id, dados').eq('id', dados.id).maybeSingle();
  if (error) throw erro(error, 'ler o lançamento');
  const m: Partial<Movimento> | null = linha ? { ...(linha.dados ?? {}), id: String(linha.id) } : null;
  const base = await carregarBase(admin);
  let creditos = base.creditos;
  if (!m) {
    // Excluído: os dados "anterior" vêm da tela; só sai crédito que nenhum lançamento "Ficha Sócio" existente reivindica.
    const donos = await lancamentosFicha(context);
    creditos = creditos.filter(c => !donos.some(d => creditosDoLancamento(d, [c]).length));
  }
  // Excluído: só os créditos com a referência dele (o [ref:<id>] ou a chave antiga da mesma linha da planilha).
  const referencia = m ?? (dados.anterior && ehContaFicha((dados.anterior as any).banco) ? { ...(dados.anterior as any), id: dados.id } : { id: dados.id });
  let principal: AcaoCredito['tipo'] = 'nada'; // a ação aplicada (remover repetidos e depois ajustar → "atualizar")
  let creditoId: number | undefined;
  for (let passo = 0; passo < 3; passo++) {
    const ligados = creditosDoLancamento(referencia, creditos);
    const acao = acaoDoCredito(m, ligados, base.fichas, base.fechado);
    if (acao.tipo === 'nada') break;
    principal = acao.tipo;
    if (acao.tipo === 'sem_socio') return { acao: 'sem_socio', aviso: SEM_SOCIO };
    if (acao.tipo === 'fechado') {
      const aviso = `O mês ${acao.competencia} da ficha de ${acao.socio} está fechado: o crédito do lançamento ${dados.id} não foi ajustado. Reabra o mês ou ajuste a ficha.`;
      await registrar(admin, context, 'aviso_ficha', aviso, { lancamentoId: dados.id, competencia: acao.competencia, socio: acao.socio });
      return { acao: 'fechado', aviso };
    }
    if (acao.tipo === 'remover') {
      const { error: e } = await admin.from('fichas_lancamentos').delete().in('id', acao.ids);
      if (e) throw erro(e, 'remover o crédito da ficha');
      creditos = creditos.filter(c => !acao.ids.includes(c.id));
      await registrar(admin, context, 'ficha', `Crédito removido da ficha (lançamento ${dados.id})`, { lancamentoId: dados.id, creditos: acao.ids });
      continue; // repetidos removidos: confere de novo o que ficou
    }
    const linhaCredito = { tipo: 'credito', data: acao.credito.data, competencia: acao.credito.competencia, valor: acao.credito.valor, descricao: acao.credito.descricao, ficha_origem_id: null, ficha_destino_id: acao.fichaId };
    if (acao.tipo === 'criar') {
      const { data: novo, error: e } = await admin.from('fichas_lancamentos').insert({ ...linhaCredito, criado_por: context.userId }).select('id').single();
      if (e) throw erro(e, 'criar o crédito na ficha');
      creditoId = Number(novo?.id);
    } else {
      const { error: e } = await admin.from('fichas_lancamentos').update(linhaCredito).eq('id', acao.id);
      if (e) throw erro(e, 'ajustar o crédito na ficha');
      creditoId = acao.id;
    }
    await registrar(admin, context, 'ficha', `${acao.tipo === 'criar' ? 'Crédito criado' : 'Crédito ajustado'} na ficha de ${acao.credito.socio}: ${acao.credito.valor.toFixed(2)} (${acao.credito.competencia}) · lançamento ${dados.id}`,
      { lancamentoId: dados.id, creditoId, socio: acao.credito.socio, valor: acao.credito.valor, competencia: acao.credito.competencia });
    break;
  }
  return { acao: principal, ...(creditoId ? { creditoId } : {}) };
}

async function lancamentosFicha(context: Contexto): Promise<Partial<Movimento>[]> {
  const { data, error } = await context.supabase.from('movimentos').select('id, dados').ilike('dados->>banco', 'Ficha S%cio');
  if (error) throw erro(error, 'ler os lançamentos Ficha Sócio');
  return (data ?? []).map((r: any) => ({ ...(r.dados ?? {}), id: String(r.id) }) as Partial<Movimento>);
}

/** Conferência (só administrador): remove um crédito com [ref:...] que não tem mais lançamento que o gere. Confere de
 *  novo no banco antes de remover; mês fechado não é alterado. */
export async function executarRemoverCreditoSemLancamento(context: Contexto, input: unknown, admin: ClienteServico) {
  const { creditoId } = z.object({ creditoId: z.number().int().positive() }).parse(input);
  await exigirAdmin(context);
  const base = await carregarBase(admin);
  const credito = base.creditos.find(c => c.id === creditoId);
  if (!credito) throw new Error('Crédito não encontrado (ou sem referência de lançamento).');
  const ref = refDoCredito(credito.descricao)!;
  const lancamentos = await lancamentosFicha(context);
  const dono = lancamentos.find(m => creditosDoLancamento(m, [credito]).length && acaoDoCredito(m, [credito], base.fichas, () => false).tipo !== 'remover');
  if (dono) throw new Error(`O crédito ainda pertence ao lançamento ${dono.id}: corrija pelo lançamento.`);
  if (base.fechado(credito.fichaId, credito.competencia)) throw new Error(`O mês ${credito.competencia} desta ficha está fechado: reabra o mês para remover o crédito.`);
  const { error: e } = await admin.from('fichas_lancamentos').delete().eq('id', creditoId);
  if (e) throw erro(e, 'remover o crédito');
  await registrar(admin, context, 'ficha', `Crédito sem lançamento removido da ficha (ref ${ref})`, { creditoId, ref });
  return { ok: true };
}

const clienteServico = async () => {
  try { return (await import('@/integrations/supabase/client.server')).supabaseAdmin as unknown as ClienteServico; }
  catch (e: any) { console.error('[ficha] cliente de serviço indisponível', e); throw new Error('Sem permissão no servidor.'); }
};

export const sincronizarCreditoFicha = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { id: string; anterior?: Record<string, unknown> }) => input)
  .handler(async ({ data, context }) => executarSincronizarCreditoFicha(context as Contexto, data, await clienteServico()));

export const removerCreditoSemLancamento = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { creditoId: number }) => input)
  .handler(async ({ data, context }) => executarRemoverCreditoSemLancamento(context as Contexto, data, await clienteServico()));
