// Funções de servidor da Cobrança de baixas. O escopo de quem vê (admin, aprovador, analista) é decidido AQUI, no
// servidor, e não só na tela. Cadastro e liberação: só admin. Atribuição manual: admin e aprovador.
import { createServerFn } from '@tanstack/react-start';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { escopoCobranca, filtrarPorEscopo, indicadores, type PapelCobranca, type EscopoCobranca, type PendenciaCobranca } from './cobranca-baixas';
import {
  atribuirPendenciaCobranca, carregarCadastroCompleto, carregarRegistrosCobranca, gravarCadastroCobranca, gravarLiberacaoCobranca,
  lerUltimaExecucaoCobranca, registrarDecisaoPlanoCobranca, corrigirPlanoNoAppCobranca as corrigirPlanoNoAppRun, type CadastroCompleto,
} from './cobranca-baixas-run';
import type { CadastroCobranca } from './cobranca-cadastro';

type Contexto = { supabase: any; userId: string };

async function dbAdmin() {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  return supabaseAdmin;
}

async function temPapel(context: Contexto, papel: 'admin' | 'aprovador'): Promise<boolean> {
  // "aprovador" pode não existir no enum do banco: erro vira "não tem o papel".
  const { data, error } = await context.supabase.rpc('has_role', { _user_id: context.userId, _role: papel });
  return !error && !!data;
}

async function exigirAdmin(context: Contexto) {
  if (!(await temPapel(context, 'admin'))) throw new Error('Apenas o administrador pode fazer isso.');
}

/** Papel do usuário na cobrança: admin, aprovador, analista (está no cadastro) ou outro. */
async function papelDaCobranca(context: Contexto, cad: CadastroCompleto): Promise<PapelCobranca> {
  if (await temPapel(context, 'admin')) return 'admin';
  if (await temPapel(context, 'aprovador')) return 'aprovador';
  if (cad.analistas.some(a => a.usuario === context.userId)) return 'analista';
  return 'outro';
}

const PODE_ATRIBUIR: PapelCobranca[] = ['admin', 'aprovador'];

/** Para o menu: quem vê o item "Cobrança de baixas" (admin sempre; os outros só com a liberação). */
export const lerAcessoCobranca = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const db = await dbAdmin();
    const cad = await carregarCadastroCompleto(db);
    const papel = await papelDaCobranca(context, cad);
    const escopo = escopoCobranca(papel, cad.liberadaParaAnalistas);
    return { papel, liberada: cad.liberadaParaAnalistas, podeVer: escopo !== 'nenhum' };
  });

/** Dados da tela, já filtrados pelo escopo de quem pediu. */
export const lerCobranca = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const db = await dbAdmin();
    const cad = await carregarCadastroCompleto(db);
    const papel = await papelDaCobranca(context, cad);
    const escopo: EscopoCobranca = escopoCobranca(papel, cad.liberadaParaAnalistas);
    if (escopo === 'nenhum') throw new Error('Sem acesso à Cobrança de baixas.');
    const registros = await carregarRegistrosCobranca(db);
    const agora = new Date();
    const agoraIso = agora.toISOString();
    const abertas = registros.filter(r => !r.fechadaEm).map(r => r.pendencia);
    const visiveis = filtrarPorEscopo(abertas, escopo, context.userId);
    // Indicadores: do mesmo escopo (o analista vê só os próprios números).
    const doEscopo = escopo === 'proprias' ? registros.filter(r => r.pendencia.responsavel.usuario === context.userId) : registros;
    const ultima = await lerUltimaExecucaoCobranca(db);
    return {
      papel, escopo, liberada: cad.liberadaParaAnalistas, podeAtribuir: PODE_ATRIBUIR.includes(papel),
      pendencias: visiveis as PendenciaCobranca[],
      analistas: cad.analistas.map(a => ({ usuario: a.usuario, nome: a.nome ?? a.nomes[0] ?? '' })),
      indicadores: indicadores(doEscopo, agoraIso),
      atualizadoEm: ultima?.em ?? null,
      leituras: ultima?.leituras ?? null,
      execucaoStatus: ultima?.status ?? null,
      agora: agoraIso,
    };
  });

/** Cadastro para a tela de Configurações (admin). */
export const lerCadastroCobranca = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await exigirAdmin(context);
    return carregarCadastroCompleto(await dbAdmin());
  });

/** Grava o cadastro (analistas, atribuições e feriados) depois de validar. Admin. */
export const salvarCadastroCobranca = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: CadastroCobranca) => input)
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    await gravarCadastroCobranca(await dbAdmin(), data);
    return { ok: true };
  });

/** Liga ou desliga a visão dos analistas. Admin. Desligada por padrão (só admin vê). */
export const definirLiberacaoCobranca = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { liberada: boolean }) => input)
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    await gravarLiberacaoCobranca(await dbAdmin(), data.liberada);
    return { ok: true };
  });

/** Atribuição manual de uma pendência (admin ou aprovador). O responsável precisa ser um analista do cadastro. */
export const atribuirCobranca = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { chave: string; usuario: string | null }) => input)
  .handler(async ({ context, data }) => {
    const db = await dbAdmin();
    const cad = await carregarCadastroCompleto(db);
    const papel = await papelDaCobranca(context, cad);
    if (!PODE_ATRIBUIR.includes(papel)) throw new Error('Sem permissão para atribuir pendências.');
    if (data.usuario && !cad.analistas.some(a => a.usuario === data.usuario)) throw new Error('Esse usuário não é analista da cobrança.');
    if (!String(data.chave ?? '').trim()) throw new Error('Pendência não informada.');
    await atribuirPendenciaCobranca(db, data.chave, data.usuario);
    return { ok: true };
  });

/** "O app está certo — corrigir no sistema": grava a decisão de gestão sobre o plano (admin ou aprovador). */
export const decidirPlanoCobranca = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { chave: string }) => input)
  .handler(async ({ context, data }) => {
    const db = await dbAdmin();
    const papel = await papelDaCobranca(context, await carregarCadastroCompleto(db));
    if (!PODE_ATRIBUIR.includes(papel)) throw new Error('Sem permissão para decidir sobre o plano.');
    await registrarDecisaoPlanoCobranca(db, String(data.chave ?? ''), context.userId, new Date());
    return { ok: true };
  });

/** "O sistema está certo — corrigir no app": troca o plano do lançamento no app e fecha a pendência (admin ou aprovador). */
export const corrigirPlanoNoAppCobranca = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { chave: string }) => input)
  .handler(async ({ context, data }) => {
    const db = await dbAdmin();
    const papel = await papelDaCobranca(context, await carregarCadastroCompleto(db));
    if (!PODE_ATRIBUIR.includes(papel)) throw new Error('Sem permissão para corrigir o plano no app.');
    return corrigirPlanoNoAppRun(db, String(data.chave ?? ''), context.userId, new Date());
  });
