// Sincronização automática do IXC (despesas) no servidor: a MESMA leitura e a MESMA gravação dos botões (planoDoAcesso e
// gravarOperacoes), com a trava por acesso, a configuração (ligada/pausada) e o registro de cada execução. Só grava o que
// é seguro: criar, atualizar, pagar e cancelar. Pendências, conflitos e informativas ficam de fora (contados no registro).
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { adquirirTrava, comTrava, creditoDaFichaNoServidor, gravarOperacoes, lerInicioTrava, planoDoAcesso, MENSAGEM_TRAVA_OCUPADA } from './ixc-sincronizacao.functions';
import type { AcessoChave, ModoLeitura, Operacao, PeriodoLeitura, TravasGravacao } from './ixc-sincronizacao';
import { MODOS_LEITURA } from './ixc-sincronizacao';
import { RECURSO } from './ixc-campos';
import type { Buscar, Env } from './ixc';
import { ehContaFicha } from './socios';
import { isoBrasilia } from './painel-agenda';
import { ACESSOS_AGENDA, HISTORICO_AGENDA, ORIGEM_MANUAL, POR_AGENDA, PRAZO_EXECUCAO_MS, TIPO_AGENDA, TIPO_AGENDA_RECEITAS, TIPO_EXECUCAO, contarGravadas, type ReceitasExecucao, type ResumoAtualizacao, type RegistroExecucao, type StatusAgenda, type TemposExecucao } from './ixc-agenda';

type Db = any;
/** Mensagem da trava (comTrava): quando a trava está ocupada, a execução sai sem fazer nada. */
const PREFIXO_TRAVA = 'Já existe uma sincronização deste acesso em andamento';

/** Travas da execução automática: despesas como na tela; RECEBIMENTOS SEMPRE desligados aqui. Só a gravação manual (botão
 *  "Gravar sincronização", com a prévia) grava recebimentos, mesmo com GRAVACAO_IXC.receitas ligada. */
export const TRAVAS_AGENDA: Readonly<TravasGravacao> = { despesas: true, receitas: false };

export type ConfigAgenda = { automatica: boolean; pausada: boolean };
export type ResultadoAgenda = { acesso: AcessoChave; status: StatusAgenda; criados: number; atualizados: number; pagos: number; cancelados: number;
  pendencias: number; conflitos: number; informativas: number; erro: string | null; receitas?: ReceitasExecucao | null; tempos?: TemposExecucao | null };
const vazio = (acesso: AcessoChave, status: StatusAgenda): ResultadoAgenda => ({ acesso, status, criados: 0, atualizados: 0, pagos: 0, cancelados: 0, pendencias: 0, conflitos: 0, informativas: 0, erro: null });

/** Configuração do acesso (catalogos, tipo ixc_agenda). Sem registro: desligada e não pausada (padrão). */
export async function lerConfigAgenda(db: Db, acesso: AcessoChave, tipo: string = TIPO_AGENDA): Promise<ConfigAgenda> {
  const { data, error } = await db.from('catalogos').select('dados').eq('tipo', tipo).eq('dados->>acesso', acesso);
  if (error) throw new Error('Não foi possível ler a configuração da sincronização automática.');
  const d = (data ?? [])[0]?.dados ?? {};
  return { automatica: d.automatica === true, pausada: d.pausada === true };
}

/** Grava só os campos informados (a linha do acesso é criada na primeira vez). */
export async function salvarConfigAgenda(db: Db, acesso: AcessoChave, patch: Partial<ConfigAgenda>, tipo: string = TIPO_AGENDA): Promise<ConfigAgenda> {
  const { data, error } = await db.from('catalogos').select('id, dados').eq('tipo', tipo).eq('dados->>acesso', acesso);
  if (error) throw new Error('Não foi possível ler a configuração da sincronização automática.');
  const atual = (data ?? [])[0] as { id: string; dados: any } | undefined;
  const dados = { ...(atual?.dados ?? {}), acesso, ...patch };
  const { error: e2 } = atual
    ? await db.from('catalogos').update({ dados }).eq('id', atual.id)
    : await db.from('catalogos').insert({ tipo, posicao: 0, dados });
  if (e2) throw new Error('Não foi possível gravar a configuração da sincronização automática.');
  return { automatica: dados.automatica === true, pausada: dados.pausada === true };
}

/** Últimas execuções do acesso, da mais recente para a mais antiga. */
export async function lerHistoricoAgenda(db: Db, acesso: AcessoChave, limite = HISTORICO_AGENDA): Promise<RegistroExecucao[]> {
  const { data, error } = await db.from('catalogos').select('dados').eq('tipo', TIPO_EXECUCAO).eq('dados->>acesso', acesso);
  if (error) throw new Error('Não foi possível ler o histórico da sincronização automática.');
  return ((data ?? []) as { dados: RegistroExecucao }[]).map(r => r.dados).sort((a, b) => b.inicio.localeCompare(a.inicio)).slice(0, limite);
}

/** Registra uma execução no histórico (catalogos, tipo ixc_sync_execucao). */
export async function registrar(db: Db, reg: RegistroExecucao): Promise<void> {
  const { error } = await db.from('catalogos').insert({ tipo: TIPO_EXECUCAO, posicao: 0, dados: reg });
  if (error) throw new Error('Não foi possível registrar a execução da sincronização automática.');
}

/** Travas da gravação automática dos recebimentos: só recebimentos (o interruptor deles ligado). */
export const TRAVAS_RECEITAS_AGENDA: Readonly<TravasGravacao> = { despesas: false, receitas: true };

/** Uma execução para um acesso. Despesas e recebimentos têm interruptores e gravações próprios: um erro numa parte não
 *  desfaz nem impede a outra. Não grava nada quando: desligada/pausada (as duas), sem vínculo concluído, trava ocupada,
 *  leitura de títulos com erro ou incompleta (despesas), leitura de recebimentos incompleta (recebimentos), prazo
 *  esgotado antes de gravar recebimentos (ficam para a próxima). Cada execução que chega à leitura é registrada. */
export async function executarSincronizacaoAutomatica(db: Db, acesso: AcessoChave, env: Env, buscar: Buscar,
  opcoes: { agora?: () => string; creditoFicha?: (id: string) => Promise<unknown>; modo?: ModoLeitura;
    /** "Atualizar agora": a origem e o autor entram no registro; a trava já foi adquirida por quem chamou. */
    origem?: string; iniciadoPor?: string | null; travaAdquirida?: boolean } = {}): Promise<ResultadoAgenda> {
  const modo: ModoLeitura = opcoes.modo ?? 'completa';
  const agora = opcoes.agora ?? (() => new Date().toISOString());
  const cfg = await lerConfigAgenda(db, acesso);
  const cfgRec = await lerConfigAgenda(db, acesso, TIPO_AGENDA_RECEITAS);
  const despesasOn = cfg.automatica && !cfg.pausada;
  const receitasOn = cfgRec.automatica && !cfgRec.pausada;
  if (!despesasOn && !receitasOn) return vazio(acesso, !cfg.automatica && !cfgRec.automatica ? 'desligada' : 'pausada');
  const inicio = agora();
  const fazer = async (): Promise<ResultadoAgenda> => {
    // Relógio real para o prazo (o endpoint é medido em tempo real, não pela data da execução).
    const tInicio = Date.now();
    let leitura: { modo: ModoLeitura | null; periodo: PeriodoLeitura | null; lidos: number } = { modo, periodo: null, lidos: 0 };
    const encerrar = async (status: StatusAgenda, extra: Partial<ResultadoAgenda> = {}, erro: string | null = null,
      receitas: ReceitasExecucao | null = null, tempos: TemposExecucao | null = null): Promise<ResultadoAgenda> => {
      const r = { ...vazio(acesso, status), ...extra, erro, receitas, tempos };
      // `em` (horário de Brasília, ISO -03:00) é gravado junto com `fim`; registros antigos ficam sem ele.
      const fim = agora();
      await registrar(db, { acesso, inicio, fim, em: isoBrasilia(new Date(fim)), status, criados: r.criados, atualizados: r.atualizados, pagos: r.pagos, cancelados: r.cancelados,
        pendencias: r.pendencias, conflitos: r.conflitos, informativas: r.informativas, erro, ...leitura, receitas, tempos,
        ...(opcoes.origem ? { origem: opcoes.origem, iniciadoPor: opcoes.iniciadoPor ?? null } : {}) });
      return r;
    };
    let plano;
    try {
      // Recebimentos entram na leitura só com o interruptor ligado; o prazo vale para a leitura deles (não corta página).
      plano = await planoDoAcesso(db, acesso, env, buscar, inicio, undefined, modo, receitasOn, undefined, { prazoRecebimentosMs: tInicio + PRAZO_EXECUCAO_MS });
    } catch {
      return encerrar('erro_ixc', {}, 'Falha na leitura do IXC',
        receitasOn ? { status: 'erro_leitura', criados: 0, atualizados: 0, estornados: 0, pendencias: 0, erro: 'Falha na leitura do IXC' } : null);
    }
    leitura = { modo: plano.leitura.modo, periodo: plano.leitura.periodo, lidos: plano.leitura.lidos };
    if (!plano.vinculoConcluido) return vazio(acesso, 'sem_vinculo');
    const pendenciasTotais = plano.pendencias.length + (plano.vinculo?.revisao.length ?? 0);
    const mapear = (o: Operacao): Operacao => ({ ...o, dados: { ...o.dados, alteradoPor: POR_AGENDA } });
    const opsDesp = plano.operacoes.filter(o => o.recurso !== RECURSO.baixas).map(mapear);
    const opsRec = plano.operacoes.filter(o => o.recurso === RECURSO.baixas).map(mapear);
    const leituraBaixas = receitasOn ? (plano.leituras ?? []).find(l => l.recurso === RECURSO.baixas && l.papel === 'principal') : undefined;
    const pendRec = plano.pendencias.filter(p => p.recurso === RECURSO.baixas).length;
    const tempoReceitasMs = leituraBaixas?.tempoMs ?? null;

    // ---- Despesas (como antes): só criar, atualizar, pagar e cancelar, com a leitura de títulos completa ----
    let statusDesp: StatusAgenda = 'ok';
    let erroDesp: string | null = null;
    let contDesp: { criados: number; atualizados: number; pagos: number; cancelados: number } = { criados: 0, atualizados: 0, pagos: 0, cancelados: 0 };
    if (despesasOn) {
      if (!plano.completo) { statusDesp = 'leitura_incompleta'; erroDesp = 'Leitura do IXC incompleta'; }
      else {
        try {
          const g = await gravarOperacoes(db, [...opsDesp, ...plano.situacoes], agora(), TRAVAS_AGENDA);
          const falhas = new Set(g.falhas.map(f => f.id));
          contDesp = contarGravadas(opsDesp, falhas);
          if (opcoes.creditoFicha) {
            for (const o of opsDesp) {
              if (falhas.has(o.id) || !ehContaFicha(String(o.dados?.banco ?? ''))) continue;
              try { await opcoes.creditoFicha(o.id); } catch { /* o crédito de um lançamento não derruba os outros: aparece na conferência das fichas */ }
            }
          }
          if (falhas.size) erroDesp = `${falhas.size} lançamento(s) mudaram no meio da execução e não foram sobrescritos`;
        } catch { statusDesp = 'erro_gravacao'; erroDesp = 'Falha ao gravar'; }
      }
    }

    // ---- Recebimentos: mesma regra da gravação manual; só com leitura completa e antes do prazo ----
    let receitas: ReceitasExecucao | null = null;
    if (receitasOn) {
      const naoCompletos = plano.completoBaixas !== true;
      if (naoCompletos) {
        const prazoEsgotado = !!leituraBaixas?.formato?.includes('prazo da execução');
        const status: ReceitasExecucao['status'] = leituraBaixas?.resultado === 'erro' ? 'erro_leitura' : prazoEsgotado ? 'prazo' : 'leitura_incompleta';
        receitas = { status, criados: 0, atualizados: 0, estornados: 0, pendencias: pendRec,
          erro: leituraBaixas?.erro ?? (prazoEsgotado ? 'prazo da execução atingido: recebimentos ficam para a próxima' : 'Leitura de recebimentos incompleta: nada gravado') };
      } else if (Date.now() - tInicio > PRAZO_EXECUCAO_MS) {
        receitas = { status: 'prazo', criados: 0, atualizados: 0, estornados: 0, pendencias: pendRec, erro: 'prazo da execução atingido: recebimentos ficam para a próxima' };
      } else {
        try {
          const g = await gravarOperacoes(db, opsRec, agora(), TRAVAS_RECEITAS_AGENDA);
          const falhas = new Set(g.falhas.map(f => f.id));
          const c = contarGravadas(opsRec, falhas);
          receitas = { status: 'ok', criados: c.criados, atualizados: c.atualizados, estornados: c.cancelados, pendencias: pendRec,
            erro: falhas.size ? `${falhas.size} recebimento(s) mudaram no meio da execução` : null };
        } catch { receitas = { status: 'erro_gravacao', criados: 0, atualizados: 0, estornados: 0, pendencias: pendRec, erro: 'Falha ao gravar recebimentos' }; }
      }
    }

    const tempos: TemposExecucao = { totalMs: Date.now() - tInicio, receitasMs: tempoReceitasMs };
    return encerrar(despesasOn ? statusDesp : 'ok',
      { ...contDesp, pendencias: pendenciasTotais, conflitos: plano.conflitos.length, informativas: plano.diferencasInformativas.length },
      erroDesp, receitas, tempos);
  };
  try { return await (opcoes.travaAdquirida ? fazer() : comTrava(db, acesso, fazer, () => Date.parse(inicio))); }
  catch (e) {
    if (e instanceof Error && e.message.startsWith(PREFIXO_TRAVA)) return vazio(acesso, 'ja_rodando');
    throw e;
  }
}

/** "Atualizar agora" (admin): a MESMA execução da agendada, sem prévia. Respeita os interruptores (despesas e
 *  recebimentos), a pausa e as travas. A função espera a execução terminar e devolve o resultado ao botão: a função de
 *  servidor não pode responder antes, senão o runtime encerra o trabalho pendente (sem registro e com a trava presa).
 *  A trava é sempre liberada (finally); uma falha inesperada grava um registro com status "erro" no histórico. */
export type RetornoAtualizacao =
  | { status: 'concluida'; iniciadoEm: string; resumo: ResumoAtualizacao }
  | { status: 'erro'; iniciadoEm: string; erro: string }
  | { status: 'desligada' | 'pausada'; iniciadoEm: null }
  | { status: 'ja_rodando'; iniciadoEm: null; desde: string | null };
export async function iniciarAtualizacaoAgora(db: Db, acesso: AcessoChave, modo: ModoLeitura, usuarioId: string | null,
  env: Env, buscar: Buscar, opcoes: { agora?: () => string; creditoFicha?: (id: string) => Promise<unknown>;
    executar?: typeof executarSincronizacaoAutomatica } = {}): Promise<RetornoAtualizacao> {
  const agora = opcoes.agora ?? (() => new Date().toISOString());
  const cfg = await lerConfigAgenda(db, acesso);
  const cfgRec = await lerConfigAgenda(db, acesso, TIPO_AGENDA_RECEITAS);
  if (!(cfg.automatica && !cfg.pausada) && !(cfgRec.automatica && !cfgRec.pausada)) {
    return { status: !cfg.automatica && !cfgRec.automatica ? 'desligada' : 'pausada', iniciadoEm: null };
  }
  let liberar: () => Promise<void>;
  try { liberar = await adquirirTrava(db, acesso, () => Date.parse(agora()), { iniciadoPor: usuarioId }); }
  catch (e) {
    if (e instanceof Error && e.message === MENSAGEM_TRAVA_OCUPADA) return { status: 'ja_rodando', iniciadoEm: null, desde: await lerInicioTrava(db, acesso) };
    throw e;
  }
  const iniciadoEm = agora();
  const executar = opcoes.executar ?? executarSincronizacaoAutomatica;
  try {
    const r = await executar(db, acesso, env, buscar, { agora, modo, origem: ORIGEM_MANUAL, iniciadoPor: usuarioId, travaAdquirida: true, creditoFicha: opcoes.creditoFicha });
    return { status: 'concluida', iniciadoEm, resumo: { inicio: iniciadoEm, status: r.status, erro: r.erro, criados: r.criados, atualizados: r.atualizados,
      pagos: r.pagos, cancelados: r.cancelados, pendencias: r.pendencias, conflitos: r.conflitos, receitas: r.receitas } };
  } catch {
    // Falha antes de registrar: o histórico ganha um registro de erro (se a própria gravação do registro falhar, segue assim).
    await registrar(db, { acesso, inicio: iniciadoEm, fim: agora(), em: isoBrasilia(new Date(agora())), status: 'erro', modo, periodo: null, lidos: 0,
      criados: 0, atualizados: 0, pagos: 0, cancelados: 0, pendencias: 0, conflitos: 0, informativas: 0, erro: 'Falha inesperada',
      origem: ORIGEM_MANUAL, iniciadoPor: usuarioId }).catch(() => undefined);
    return { status: 'erro', iniciadoEm, erro: 'Falha inesperada na sincronização. Veja o histórico.' };
  } finally {
    await liberar().catch(() => undefined);
  }
}

// ---------- Tela (admin) ----------
export async function exigirAdminAgenda(context: { supabase: Db; userId: string }) {
  const { data, error } = await context.supabase.rpc('has_role', { _user_id: context.userId, _role: 'admin' });
  if (error || !data) throw new Error('Apenas o administrador pode mexer na sincronização automática.');
}

export const atualizarAgoraIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ acesso: z.enum(['ibl', 'mlnet']), modo: z.enum(MODOS_LEITURA as [ModoLeitura, ...ModoLeitura[]]) }).parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdminAgenda(context as any);
    const db = (context as any).supabase;
    return iniciarAtualizacaoAgora(db, data.acesso, data.modo, (context as any).userId ?? null, process.env as Env,
      fetch as unknown as Buscar, { creditoFicha: (id: string) => creditoDaFichaNoServidor(context as any, id) });
  });

export const lerAgendaIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({}).parse(d ?? {}))
  .handler(async ({ context }) => {
    await exigirAdminAgenda(context as any);
    const db = (context as any).supabase;
    const acessos = await Promise.all(ACESSOS_AGENDA.map(async a => ({ acesso: a, ...(await lerConfigAgenda(db, a)), receitasAutomaticas: await lerConfigAgenda(db, a, TIPO_AGENDA_RECEITAS), historico: await lerHistoricoAgenda(db, a) })));
    return { acessos };
  });

export const salvarAgendaReceitasIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ acesso: z.enum(['ibl', 'mlnet']), automatica: z.boolean().optional(), pausada: z.boolean().optional() }).parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdminAgenda(context as any);
    const { acesso, ...patch } = data;
    return salvarConfigAgenda((context as any).supabase, acesso, patch, TIPO_AGENDA_RECEITAS);
  });

export const salvarAgendaIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ acesso: z.enum(['ibl', 'mlnet']), automatica: z.boolean().optional(), pausada: z.boolean().optional() }).parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdminAgenda(context as any);
    const { acesso, ...patch } = data;
    return salvarConfigAgenda((context as any).supabase, acesso, patch);
  });

