// Painel de status SOMENTE LEITURA: GET /api/painel/status (celular em standby e Xerife Deck). Token no cabeçalho
// x-painel-token ou em ?token=, comparado com PAINEL_TOKEN (tokenConfere). Lê com o cliente de serviço e nunca grava.
// Só totais e status: nada de credenciais, URLs do IXC/SISGP, nomes de clientes ou lançamentos individuais.
// Totais: a mesma regra da Visão Geral (resumosDosTotais → totaisDoResumo); conciliação: conciliacaoDoMes (card da
// Visão Geral e aviso do Calendário); vencidas/hoje: resumo.abertas (alertas da Visão Geral); aprovações: montarLinhas.
import { lerPorChave } from './leitura-por-chave';
import { tokenConfere, TIPO_EXECUCAO as TIPO_EXECUCAO_IXC } from './ixc-agenda';
import { TIPO_EXECUCAO_RECEITAS_SISGP } from './receitas-sisgp-run';
import { TIPO_EXECUCAO_DESPESAS_SISGP } from './despesas-sisgp-run';
import { TIPO_EXECUCAO_PROGRAMACAO_SISGP } from './programacao-sisgp-run';
import { TIPO_EXECUCAO_EXPORTACAO } from './exportacao-sheets';
import { TIPO_EXECUCAO_COBRANCA } from './cobranca-baixas-run';
import {
  carregarBaseDoAbatimento, carregarEmAbertoDoMes, carregarReceitasForaDoMes, carregarRetiradasDoMes, carregarTransferenciasDoMes,
  resumoDoSql, resumosDosTotais, totaisDoResumo, type CargasDoMes, type ResumoMes,
} from './resumo-mes';
import { conciliacaoDoMes } from './pendencias-calendario';
import { foraDaConciliacao } from './conta-conciliacao';
import { contasDoCadastroDb } from './conciliacao-automatica';
import { montarLinhas, type EventoAprovacao } from './aprovacoes-regras';
import { mesAtual } from './mes-atual';
import { AGENDA_PAINEL, isoBrasilia, proximaDaRotina, type ChaveRotina } from './painel-agenda';
import type { CriterioPeriodo } from './periodo';

export const SEGREDO_PAINEL = 'PAINEL_TOKEN';
export const HEADER_TOKEN_PAINEL = 'x-painel-token';
export const CAMPOS_PAINEL = ['receitas', 'despesas', 'retiradas', 'resultado', 'pendentes', 'percentual', 'aprovacoes_pendentes'] as const;
export type CampoPainel = typeof CAMPOS_PAINEL[number];
/** Sem nenhuma sincronização depois disso: alerta. */
export const LIMITE_SEM_SINCRONIZAR_MS = 26 * 3_600_000;
export const CACHE_PAINEL_MS = 3 * 60_000;
export const LIMITE_ANTERIOR_PAINEL_MS = 30 * 60_000;
export const RETENTATIVA_PAINEL_MS = 1_000;

export type NivelSync = 'ok' | 'aviso' | 'erro' | 'rodando' | 'sem_registro';
export type LinhaSync = { chave: ChaveRotina; nome: string; ultima: string | null; status: NivelSync; resumo: string; erro: string | null; proxima: string | null };
export type StatusPainel = {
  mes: string; atualizado_em: string; calculado_em: string; cache: boolean; desatualizado: boolean;
  resultado: { receitas: number; despesas: number; retiradas: number; resultado: number } | null;
  conciliacao: { total: number; conciliados: number; pendentes: number; percentual: number } | null;
  sincronizacoes: LinhaSync[];
  alertas: string[];
  extras: { aprovacoes_pendentes: number | null; contas_pagar_vencidas: number | null; contas_pagar_hoje: number | null };
  falhas: FalhaPainel[];
};
/** Leitura que falhou: o bloco vem null e o restante do painel continua. */
export type FalhaPainel = { etapa: string; motivo: string };

type Db = { from: (t: string) => any; rpc: (f: string, a: any) => any };
/** Leituras do painel (injetáveis nos testes). */
export type LeiturasPainel = {
  resumo: (db: Db, mes: string, criterio: CriterioPeriodo) => Promise<ResumoMes>;
  cargas: (db: Db, mes: string) => Promise<CargasDoMes>;
  contas: (db: Db) => Promise<{ nome: string; entraConciliacao?: boolean }[]>;
  execucoes: (db: Db, tipo: string) => Promise<Record<string, any>[]>;
  aprovacoesPendentes: (db: Db, mes: string) => Promise<number>;
};
export type CachePainel = Map<string, { valor?: StatusPainel; emCurso?: Promise<StatusPainel> }>;
export const criarCachePainel = (): CachePainel => new Map();
// Memória por instância do servidor, nunca um cache HTTP público ou persistência de dados.
const CACHE_PAINEL = criarCachePainel();
export type DepsPainel = { env: Record<string, string | undefined>; db?: Db; agora?: () => Date; leituras?: Partial<LeiturasPainel>; log?: (m: string) => void; cachePainel?: CachePainel };

/** Uma única repetição, apenas para cancelamento 57014; nunca altera o timeout do banco. */
export async function comRetentativaPainel<T>(ler: () => Promise<T>): Promise<T> {
  try { return await ler(); }
  catch (e) {
    const timeout = String((e as any)?.code ?? '') === '57014' || /^57014\b/.test(e instanceof Error ? e.message : '');
    if (!timeout) throw e;
    await new Promise<void>(resolve => setTimeout(resolve, RETENTATIVA_PAINEL_MS));
    return ler();
  }
}

/** Todos os campos usam o mesmo cálculo por mês, inclusive durante a atualização. */
export function obterStatusPainel(mes: string, calcular: () => Promise<StatusPainel>, agora: () => Date, cache: CachePainel = CACHE_PAINEL): Promise<StatusPainel> {
  const instante = agora().getTime();
  // Limita a retenção em memória mesmo se os clientes pedirem muitos meses distintos.
  for (const [chave, entrada] of cache) {
    if (!entrada.emCurso && (!entrada.valor || instante - Date.parse(entrada.valor.calculado_em) >= LIMITE_ANTERIOR_PAINEL_MS)) cache.delete(chave);
  }
  const entrada = cache.get(mes) ?? {};
  if (entrada.emCurso) return entrada.emCurso;
  const anterior = entrada.valor;
  if (anterior && instante - Date.parse(anterior.calculado_em) < CACHE_PAINEL_MS) return Promise.resolve({ ...anterior, cache: true });
  cache.set(mes, entrada);
  entrada.emCurso = Promise.resolve().then(calcular).then(novo => {
    if (novo.falhas.length) {
      if (anterior && agora().getTime() - Date.parse(anterior.calculado_em) < LIMITE_ANTERIOR_PAINEL_MS) {
        return { ...anterior, cache: true, desatualizado: true, falhas: novo.falhas };
      }
      return novo;
    }
    const valor = { ...novo, calculado_em: isoBrasilia(agora()), cache: false, desatualizado: false };
    entrada.valor = valor;
    return valor;
  }).catch(e => {
    // Protege também contra falhas inesperadas do cálculo, não apenas blocos rejeitados.
    if (anterior && agora().getTime() - Date.parse(anterior.calculado_em) < LIMITE_ANTERIOR_PAINEL_MS) {
      return { ...anterior, cache: true, desatualizado: true, falhas: [{ etapa: 'calculo', motivo: motivoDe(e) }] };
    }
    throw e;
  }).finally(() => { delete entrada.emCurso; if (!entrada.valor) cache.delete(mes); });
  return entrada.emCurso;
}

const cent = (v: number) => Math.round((Number(v) || 0) * 100) / 100;
const ultimoDia = (mes: string) => { const [a, m] = mes.split('-').map(Number); return `${mes}-${String(new Date(a, m, 0).getDate()).padStart(2, '0')}`; };

/** Totais do mês com a regra da Visão Geral (a mesma função dos cards e do Comparativo). */
export function totaisDoMes(bruto: ResumoMes | null | undefined, cargas: CargasDoMes) {
  const t = totaisDoResumo(resumosDosTotais(bruto, cargas).resumoPago);
  return { receitas: cent(t.receitas), despesas: cent(t.despesas), retiradas: cent(t.retiradas), resultado: cent(t.resultado) };
}

/** Erro do PostgREST/Postgres com code e message (passa depois pelo erroSeguro). */
export function erroDoBanco(etapa: string, e: any): Error {
  const code = String(e?.code ?? '').trim(); const msg = String(e?.message ?? '').trim();
  return new Error([code, msg].filter(Boolean).join(' ') || etapa);
}

// ---------- Leituras padrão (cliente de serviço, só select/rpc de leitura) ----------
const LEITURAS: LeiturasPainel = {
  async resumo(db, mes, criterio) {
    const r = await db.rpc('resumo_mes_movimentos', { _mes: mes, _criterio: criterio, _referencia: 'pagamento' });
    if (r?.error) throw erroDoBanco('resumo', r.error);
    if (!r?.data) throw new Error('resumo vazio');
    return resumoDoSql(r.data, mes, criterio, 'pagamento');
  },
  async cargas(db, mes) {
    // Cinco cargas pesadas em sequência; cada uma pode repetir uma vez no 57014.
    const transferencias = await comRetentativaPainel(() => carregarTransferenciasDoMes(mes, db));
    const emAberto = await comRetentativaPainel(() => carregarEmAbertoDoMes(mes, db));
    const receitasFora = await comRetentativaPainel(() => carregarReceitasForaDoMes(mes, db));
    const baseAbatimento = await comRetentativaPainel(() => carregarBaseDoAbatimento(mes, db));
    const retiradas = await comRetentativaPainel(() => carregarRetiradasDoMes(mes, db));
    return { transferencias, emAberto, receitasFora, baseAbatimento, retiradas };
  },
  contas: db => contasDoCadastroDb(db),
  async execucoes(db, tipo) {
    const { data, error } = await db.from('catalogos').select('dados, created_at').eq('tipo', tipo).order('created_at', { ascending: false }).limit(60);
    if (error) throw erroDoBanco('catalogos', error);
    return (data ?? []).map((r: any) => ({ ...(r.dados ?? {}), _criado: r.created_at }));
  },
  async aprovacoesPendentes(db, mes) {
    const movs: any[] = (await lerPorChave(() => db.from('movimentos').select('id, dados').eq('dados->>marcadoPagamento', 'true')
      .gte('dados->>dataVencimento', `${mes}-01`).lte('dados->>dataVencimento', `${ultimoDia(mes)}~`), e => erroDoBanco('aprovacoes', e)))
      .map(r => ({ ...(r.dados ?? {}), id: String(r.id) }));
    const eventos: EventoAprovacao[] = [];
    const ids = movs.map(m => m.id);
    for (let i = 0; i < ids.length; i += 300) {
      const { data, error } = await db.from('aprovacoes_pagamento').select('id, movimento_id, status, fotografia, criado_em').in('movimento_id', ids.slice(i, i + 300));
      if (error) throw erroDoBanco('aprovacoes', error);
      for (const r of data ?? []) eventos.push({ id: Number(r.id), movimentoId: String(r.movimento_id), empresaNome: '', status: r.status, motivo: null,
        fotografia: r.fotografia ?? { valor: 0, dataVencimento: '', banco: '', dadosPagamento: '' }, usuarioId: null, usuarioNome: null, criadoEm: String(r.criado_em ?? '') } as EventoAprovacao);
    }
    return montarLinhas(movs, eventos).filter(l => l.statusAprovacao === 'pendente').length;
  },
};

// ---------- Sincronizações ----------
const quando = (r: Record<string, any>) => String(r.fim ?? r.em ?? r.inicio ?? r._criado ?? '');
const tempo = (r: Record<string, any>) => { const t = Date.parse(quando(r)); return Number.isFinite(t) ? t : 0; };

export function nivelDoStatus(status: unknown): NivelSync {
  const s = String(status ?? '');
  if (s === 'ok') return 'ok';
  if (s === 'em_andamento' || s === 'ja_rodando' || s === 'ja_em_andamento') return 'rodando';
  if (/erro|interrompida|leitura_incompleta/.test(s)) return 'erro';
  return 'aviso';
}
/** Erro seguro: sem URLs, e-mails ou tokens; curto. */
export function erroSeguro(e: unknown): string | null {
  const t = String(e ?? '').trim();
  if (!t) return null;
  return t.replace(/https?:\/\/\S+/gi, '[endereço]').replace(/\S+@\S+/g, '[e-mail]').replace(/\b[A-Za-z0-9_\-]{24,}\b/g, '[código]').slice(0, 120);
}
const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
function resumoContagens(chave: ChaveRotina, r: Record<string, any>): string {
  const p = (pares: [unknown, string][]) => pares.filter(([v]) => n(v) > 0).map(([v, rot]) => `${n(v)} ${rot}`).join(' · ') || 'nada novo';
  if (chave.startsWith('ixc-')) return p([[r.criados, 'criados'], [r.atualizados, 'atualizados'], [r.pagos, 'pagos'], [r.cancelados, 'cancelados'], [r.pendencias, 'pendências']]);
  if (chave === 'receitas-sisgp') return p([[r.lidas, 'lidas'], [r.criadas, 'criadas'], [r.falhas, 'falhas']]);
  if (chave === 'despesas-sisgp') return p([[r.lidas, 'lidas'], [r.criadas, 'criadas'], [r.pagas, 'pagas'], [r.falhas, 'falhas']]);
  if (chave === 'programacao-sisgp') return p([[r.lidas, 'lidas'], [r.criar, 'a criar'], [r.pagar, 'a pagar'], [r.falhas, 'falhas']]);
  if (chave === 'cobranca-baixas') return p([[r.novas, 'novas'], [r.fechadas, 'fechadas'], [r.abertas, 'abertas']]);
  const abas = Array.isArray(r.abas) ? r.abas : [];
  return abas.length ? `${abas.filter((a: any) => a?.status === 'ok').length}/${abas.length} abas` : 'nada novo';
}

const FONTE: Record<ChaveRotina, { tipo: string; filtro?: (r: Record<string, any>) => boolean }> = {
  'ixc-ibl-mes': { tipo: TIPO_EXECUCAO_IXC, filtro: r => r.acesso === 'ibl' && r.modo === 'mes' },
  'ixc-ibl-completa': { tipo: TIPO_EXECUCAO_IXC, filtro: r => r.acesso === 'ibl' && r.modo === 'completa' },
  'ixc-mlnet-mes': { tipo: TIPO_EXECUCAO_IXC, filtro: r => r.acesso === 'mlnet' && r.modo === 'mes' },
  'ixc-mlnet-completa': { tipo: TIPO_EXECUCAO_IXC, filtro: r => r.acesso === 'mlnet' && r.modo === 'completa' },
  'receitas-sisgp': { tipo: TIPO_EXECUCAO_RECEITAS_SISGP },
  'despesas-sisgp': { tipo: TIPO_EXECUCAO_DESPESAS_SISGP },
  'programacao-sisgp': { tipo: TIPO_EXECUCAO_PROGRAMACAO_SISGP },
  'exportacao-sheets': { tipo: TIPO_EXECUCAO_EXPORTACAO },
  'cobranca-baixas': { tipo: TIPO_EXECUCAO_COBRANCA },
};

export function linhasDeSincronizacao(porTipo: Map<string, Record<string, any>[]>, agora: Date): LinhaSync[] {
  return AGENDA_PAINEL.map(a => {
    const f = FONTE[a.chave];
    const regs = (porTipo.get(f.tipo) ?? []).filter(r => !f.filtro || f.filtro(r));
    const ultimo = regs.reduce<Record<string, any> | null>((m, r) => (!m || tempo(r) > tempo(m) ? r : m), null);
    const prox = proximaDaRotina(a.crons, agora);
    if (!ultimo) return { chave: a.chave, nome: a.nome, ultima: null, status: 'sem_registro', resumo: 'sem registro', erro: null, proxima: prox ? isoBrasilia(prox) : null };
    const t = tempo(ultimo);
    return { chave: a.chave, nome: a.nome, ultima: t ? isoBrasilia(new Date(t)) : null, status: nivelDoStatus(ultimo.status),
      resumo: resumoContagens(a.chave, ultimo), erro: erroSeguro(ultimo.erro), proxima: prox ? isoBrasilia(prox) : null };
  });
}

export function alertasDoPainel(syncs: LinhaSync[], pendentes: number, agora: Date): string[] {
  const alertas: string[] = [];
  for (const s of syncs) if (s.status === 'erro') alertas.push(`${s.nome}: erro na última execução`);
  const ultima = Math.max(0, ...syncs.map(s => (s.ultima ? Date.parse(s.ultima) : 0)));
  if (!ultima || agora.getTime() - ultima > LIMITE_SEM_SINCRONIZAR_MS) alertas.push('Nenhuma sincronização há mais de 26h');
  if (pendentes > 0) alertas.push(`${pendentes} ${pendentes === 1 ? 'lançamento pendente' : 'lançamentos pendentes'} de conciliação`);
  return alertas;
}

const hojeBrasilia = (agora: Date) => new Date(agora.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);

const motivoDe = (e: unknown) => erroSeguro(e instanceof Error ? e.message : (e as any)?.message !== undefined ? erroDoBanco('', e).message : e) ?? 'erro desconhecido';

export async function montarStatusPainel(db: Db, mes: string, agora: Date, leituras: Partial<LeiturasPainel> = {}, log: (m: string) => void = () => {}): Promise<StatusPainel> {
  const L = { ...LEITURAS, ...leituras };
  const tipos = [...new Set(Object.values(FONTE).map(f => f.tipo))];
  // Cada leitura é independente: uma que falhar não derruba as outras.
  const leves = Promise.allSettled([
    comRetentativaPainel(() => L.contas(db)), ...tipos.map(t => comRetentativaPainel(() => L.execucoes(db, t))),
  ]);
  const assentar = async <T,>(ler: () => Promise<T>) => (await Promise.allSettled([ler()]))[0];
  // Competência → pagamento → cargas → aprovações: nunca ~12 leituras pesadas juntas.
  const rComp = await assentar(() => comRetentativaPainel(() => L.resumo(db, mes, 'competencia')));
  const rPag = await assentar(() => comRetentativaPainel(() => L.resumo(db, mes, 'pagamento')));
  // As cargas padrão já fazem a retentativa de cada consulta individualmente.
  const rCargas = await assentar(() => leituras.cargas ? comRetentativaPainel(() => L.cargas(db, mes)) : L.cargas(db, mes));
  const rAprov = await assentar(() => comRetentativaPainel(() => L.aprovacoesPendentes(db, mes)));
  const [rContas, ...rExecs] = await leves;
  const falhas: FalhaPainel[] = [];
  const valor = <T,>(r: PromiseSettledResult<T>, etapa: string): T | null => {
    if (r.status === 'fulfilled') return r.value;
    const motivo = motivoDe(r.reason); falhas.push({ etapa, motivo }); log(`[painel] falha ${etapa}: ${motivo}`);
    return null;
  };
  const brutoCompetencia = valor(rComp, 'resumo_competencia') as ResumoMes | null;
  const brutoPagamento = valor(rPag, 'resumo_pagamento') as ResumoMes | null;
  const cargas = valor(rCargas, 'cargas') as CargasDoMes | null;
  const contas = valor(rContas, 'contas') as { nome: string; entraConciliacao?: boolean }[] | null;
  const aprovacoes = valor(rAprov, 'aprovacoes') as number | null;
  const porTipo = new Map<string, Record<string, any>[]>();
  const tiposFalhos = new Set<string>();
  tipos.forEach((t, i) => { const v = valor(rExecs[i], `execucoes:${t}`); if (v === null) tiposFalhos.add(t); else porTipo.set(t, v as Record<string, any>[]); });
  const hoje = hojeBrasilia(agora);
  // Visão Geral: totais na visão Competência (o app abre nela); conciliação pelo resumo de pagamento (bruto).
  const totaisOk = brutoCompetencia !== null && cargas !== null;
  const resultado = totaisOk ? totaisDoMes(brutoCompetencia, cargas) : null;
  const c = brutoPagamento !== null && contas !== null ? conciliacaoDoMes(brutoPagamento, hoje, () => true, foraDaConciliacao(contas as any)) : null;
  const abertas = totaisOk ? (resumosDosTotais(brutoCompetencia, cargas).resumo?.abertas ?? []) : null;
  const sincronizacoes = linhasDeSincronizacao(porTipo, agora).map(l => (tiposFalhos.has(FONTE[l.chave].tipo)
    ? { ...l, status: 'erro' as NivelSync, resumo: 'falha na leitura', erro: null } : l));
  const alertas = alertasDoPainel(sincronizacoes, c?.pendentes ?? 0, agora);
  return {
    mes, atualizado_em: isoBrasilia(agora), calculado_em: isoBrasilia(agora), cache: false, desatualizado: false, resultado,
    conciliacao: c ? { total: c.pagos, conciliados: c.conciliadosPagos, pendentes: c.pendentes, percentual: c.pct ?? 0 } : null,
    sincronizacoes,
    alertas,
    extras: {
      aprovacoes_pendentes: aprovacoes,
      contas_pagar_vencidas: abertas ? abertas.filter(a => a.vencimento < hoje).reduce((t, a) => t + a.qtd, 0) : null,
      contas_pagar_hoje: abertas ? abertas.filter(a => a.vencimento === hoje).reduce((t, a) => t + a.qtd, 0) : null,
    },
    falhas,
  };
}

/** Etapas das quais cada campo depende (para responder 503 com a etapa quando o bloco falhou). */
const ETAPAS_DO_CAMPO: Record<CampoPainel, string[]> = {
  receitas: ['resumo_competencia', 'cargas'], despesas: ['resumo_competencia', 'cargas'], retiradas: ['resumo_competencia', 'cargas'], resultado: ['resumo_competencia', 'cargas'],
  pendentes: ['resumo_pagamento', 'contas'], percentual: ['resumo_pagamento', 'contas'], aprovacoes_pendentes: ['aprovacoes'],
};
export const falhaDoCampo = (s: StatusPainel, campo: CampoPainel) => s.falhas.find(f => ETAPAS_DO_CAMPO[campo].includes(f.etapa));

export function valorDoCampo(s: StatusPainel, campo: CampoPainel): number | null {
  if (campo === 'pendentes' || campo === 'percentual') return s.conciliacao ? s.conciliacao[campo] : null;
  if (campo === 'aprovacoes_pendentes') return s.extras.aprovacoes_pendentes;
  return s.resultado ? s.resultado[campo] : null;
}

const CABECALHOS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

export async function tratarPainelStatus(request: Request, deps: DepsPainel): Promise<Response> {
  if (request.method !== 'GET') return new Response('Method Not Allowed', { status: 405, headers: { ...CABECALHOS, Allow: 'GET' } });
  const url = new URL(request.url);
  const token = request.headers.get(HEADER_TOKEN_PAINEL) || url.searchParams.get('token');
  if (!tokenConfere(token, deps.env[SEGREDO_PAINEL])) return new Response('Unauthorized', { status: 401, headers: CABECALHOS });
  const agora = deps.agora ? deps.agora() : new Date();
  const mesParam = url.searchParams.get('mes');
  if (mesParam && !/^\d{4}-(0[1-9]|1[0-2])$/.test(mesParam)) return Response.json({ erro: 'mes inválido (AAAA-MM)' }, { status: 400, headers: CABECALHOS });
  const campo = url.searchParams.get('campo');
  if (campo && !(CAMPOS_PAINEL as readonly string[]).includes(campo)) return Response.json({ erro: 'campo inválido' }, { status: 400, headers: CABECALHOS });
  const log = deps.log ?? ((m: string) => console.info(m));
  const mes = mesParam || mesAtual(agora);
  const status = await obterStatusPainel(mes, async () => {
    try {
      const db = deps.db ?? ((await import('@/integrations/supabase/client.server')).supabaseAdmin as unknown as Db);
      return await montarStatusPainel(db, mes, agora, deps.leituras, log);
    } catch (e) {
      const motivo = motivoDe(e); log(`[painel] falha cliente: ${motivo}`);
      return { mes, atualizado_em: isoBrasilia(agora), calculado_em: isoBrasilia(agora), cache: false, desatualizado: false,
        resultado: null, conciliacao: null, sincronizacoes: [], alertas: [],
        extras: { aprovacoes_pendentes: null, contas_pagar_vencidas: null, contas_pagar_hoje: null }, falhas: [{ etapa: 'cliente', motivo }] };
    }
  }, deps.agora ?? (() => new Date()), deps.cachePainel);
  const total = 5 + new Set(Object.values(FONTE).map(f => f.tipo)).size;
  if (!status.desatualizado && (status.falhas.length >= total || status.falhas.some(f => f.etapa === 'cliente'))) {
    log('[painel] erro: todas as leituras falharam');
    return Response.json({ erro: 'Painel indisponível', falhas: status.falhas }, { status: 503, headers: CABECALHOS });
  }
  log(status.falhas.length ? `[painel] parcial (${status.falhas.length} falhas)` : '[painel] ok');
  if (campo) {
    const f = falhaDoCampo(status, campo as CampoPainel);
    if (f && !status.desatualizado) return Response.json({ erro: 'Painel indisponível', etapa: f.etapa, motivo: f.motivo }, { status: 503, headers: CABECALHOS });
    const valor = valorDoCampo(status, campo as CampoPainel) ?? 0;
    if (url.searchParams.get('formato') === 'texto') return new Response(String(valor), { headers: { ...CABECALHOS, 'Content-Type': 'text/plain; charset=utf-8' } });
    return Response.json({ valor, followers: valor, count: valor, calculado_em: status.calculado_em, cache: status.cache, desatualizado: status.desatualizado, falhas: status.falhas }, { headers: CABECALHOS });
  }
  return Response.json(status, { headers: CABECALHOS });
}
