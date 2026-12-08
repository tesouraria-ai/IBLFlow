// Tempo real da tabela movimentos (Supabase Realtime): inclusão, alteração e exclusão atualizam só o lançamento no cache
// local (src/lib/store.ts → aplicarTempoReal), sem recarregar o histórico. Eventos que chegam no mesmo intervalo
// (300 ms) viram uma única atualização da tela. Lançamento aberto em edição não é sobrescrito: a mudança fica guardada
// e a tela mostra o aviso até a pessoa atualizar ou sair da edição. Conexão caída: tenta reconectar e, ao voltar,
// recarrega os dados uma vez. Só leitura do canal: nada é gravado aqui.
import { useEffect, useSyncExternalStore } from 'react';
import type { Movimento } from './types';

export const INTERVALO_AGRUPAMENTO_MS = 300;
export const AVISO_ALTERADO_POR_OUTRO = 'Este lançamento foi alterado por outra pessoa. Atualize antes de salvar.';
export const CANAL_MOVIMENTOS = 'movimentos-tempo-real';
/** Rajada de eventos (ex.: a programação gravando centenas de lançamentos): a tela espera o silêncio e entrega uma vez.
 *  Mesmo sem silêncio, nunca espera mais que a espera máxima (a tela não fica parada numa rajada longa). */
export const SILENCIO_TEMPO_REAL_MS = 2500;
export const ESPERA_MAXIMA_TEMPO_REAL_MS = 10000;

export type EventoMovimento = { tipo: 'salvar'; id: string; mov: Movimento } | { tipo: 'remover'; id: string };

/** Payload do Supabase (postgres_changes) → evento. A linha tem id e dados (jsonb com o lançamento). */
export function eventoDoPayload(payload: any): EventoMovimento | null {
  const tipo = String(payload?.eventType ?? payload?.type ?? '').toUpperCase();
  if (tipo === 'DELETE') {
    const id = payload?.old?.id ?? payload?.old_record?.id;
    return id != null ? { tipo: 'remover', id: String(id) } : null;
  }
  if (tipo === 'INSERT' || tipo === 'UPDATE') {
    const linha = payload?.new ?? payload?.record;
    if (!linha || linha.id == null) return null;
    return { tipo: 'salvar', id: String(linha.id), mov: { ...(linha.dados ?? {}), id: String(linha.id) } as Movimento };
  }
  return null;
}

/** Agrupa eventos. Padrão: o primeiro abre uma janela de `intervaloMs`; ao fim, entrega tudo de uma vez (o último evento
 *  de cada lançamento vale). Com `silencioMs`: cada evento reinicia a espera de silêncio, limitada a `esperaMaximaMs`
 *  desde o primeiro evento; assim uma rajada vira uma entrega só. */
export function criarAgrupador(entregar: (eventos: EventoMovimento[]) => void, intervaloMs = INTERVALO_AGRUPAMENTO_MS,
  opcoes: { silencioMs?: number; esperaMaximaMs?: number } = {}) {
  const pendentes = new Map<string, EventoMovimento>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let primeiro = 0;
  const descarregar = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    primeiro = 0;
    if (!pendentes.size) return;
    const lote = [...pendentes.values()];
    pendentes.clear();
    entregar(lote);
  };
  const silencio = opcoes.silencioMs;
  const maxima = opcoes.esperaMaximaMs ?? Number.POSITIVE_INFINITY;
  return {
    adicionar(e: EventoMovimento) {
      pendentes.delete(e.id); // mantém a ordem do último evento
      pendentes.set(e.id, e);
      if (silencio === undefined) {
        if (!timer) timer = setTimeout(descarregar, intervaloMs);
        return;
      }
      const agora = Date.now();
      if (!primeiro) primeiro = agora;
      if (timer) clearTimeout(timer);
      timer = setTimeout(descarregar, Math.min(silencio, Math.max(0, maxima - (agora - primeiro))));
    },
    descarregar,
    cancelar() { if (timer) clearTimeout(timer); timer = null; primeiro = 0; pendentes.clear(); },
  };
}

/** Uma chamada por rajada: cada disparo reinicia a espera de silêncio (`silencioMs`), limitada a `esperaMaximaMs`
 *  desde o primeiro disparo. Usada para reler uma tela depois de muitas mudanças seguidas. */
export function criarRajada(fazer: () => void, silencioMs = SILENCIO_TEMPO_REAL_MS, esperaMaximaMs = ESPERA_MAXIMA_TEMPO_REAL_MS) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let primeiro = 0;
  return {
    disparar() {
      const agora = Date.now();
      if (!primeiro) primeiro = agora;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; primeiro = 0; fazer(); }, Math.min(silencioMs, Math.max(0, esperaMaximaMs - (agora - primeiro))));
    },
    cancelar() { if (timer) clearTimeout(timer); timer = null; primeiro = 0; },
  };
}

// ---------- Lançamentos em edição (não sobrescrever) ----------

const emEdicao = new Map<string, number>();
const guardados = new Map<string, EventoMovimento>();
const ouvintesEdicao = new Set<() => void>();
let versaoEdicao = 0;
const avisarEdicao = () => { versaoEdicao++; for (const f of ouvintesEdicao) f(); };

type Aplicador = (salvar: Movimento[], remover: string[]) => void;
let aplicador: Aplicador | null = null;
let noCache: ((id: string) => Movimento | undefined) | null = null;
/** Onde aplicar as mudanças e onde ler a versão atual de um lançamento (o store registra os seus). */
export function definirAplicador(fn: Aplicador | null, lerDoCache?: (id: string) => Movimento | undefined) { aplicador = fn; noCache = lerDoCache ?? null; }

/** Igualdade de conteúdo (a ordem das chaves do jsonb pode mudar; campos undefined não contam). */
export function mesmoConteudo(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a as object).filter(k => (a as any)[k] !== undefined);
  const kb = Object.keys(b as object).filter(k => (b as any)[k] !== undefined);
  return ka.length === kb.length && ka.every(k => mesmoConteudo((a as any)[k], (b as any)[k]));
}

// Último lote aplicado (número e eventos): telas com lista própria (Contas a Pagar) conferem se a mudança as toca antes
// de reler tudo.
let numeroLote = 0;
let eventosDoLote: EventoMovimento[] = [];
export const ultimoLoteTempoReal = (): { numero: number; eventos: EventoMovimento[] } => ({ numero: numeroLote, eventos: eventosDoLote });
function aplicar(eventos: EventoMovimento[]) {
  numeroLote++; eventosDoLote = eventos;
  const salvar: Movimento[] = []; const remover: string[] = [];
  for (const e of eventos) if (e.tipo === 'salvar') salvar.push(e.mov); else remover.push(e.id);
  if ((salvar.length || remover.length) && aplicador) aplicador(salvar, remover);
}

/** Entrega um lote de eventos: os de lançamentos em edição ficam guardados (aviso); os demais vão para o cache. */
export function entregarEventos(eventos: EventoMovimento[]) {
  const agora: EventoMovimento[] = [];
  let guardou = false;
  for (const e of eventos) {
    // Igual ao que já está na tela (ex.: o eco da própria gravação): não é alteração de outra pessoa.
    const igual = e.tipo === 'salvar' && !!noCache && mesmoConteudo(noCache(e.id), e.mov);
    if (emEdicao.has(e.id) && !igual) { guardados.set(e.id, e); guardou = true; } else agora.push(e);
  }
  aplicar(agora);
  if (guardou) avisarEdicao();
}

/** Marca o lançamento como aberto em edição (formulário ou diálogo). Devolve a função que desmarca; ao desmarcar, a
 *  mudança guardada (se houver) vai para o cache. */
export function marcarEmEdicao(id: string): () => void {
  emEdicao.set(id, (emEdicao.get(id) ?? 0) + 1);
  return () => {
    const n = (emEdicao.get(id) ?? 1) - 1;
    if (n > 0) { emEdicao.set(id, n); return; }
    emEdicao.delete(id);
    const g = guardados.get(id);
    if (g) { guardados.delete(id); aplicar([g]); avisarEdicao(); }
  };
}

export const alteradoPorOutro = (id?: string | null) => !!id && guardados.has(String(id));

/** Aplica agora a mudança guardada do lançamento (botão "Atualizar"). Devolve a versão nova (undefined = foi excluído
 *  ou não havia mudança). */
export function atualizarGuardado(id: string): { mov?: Movimento; removido: boolean } {
  const g = guardados.get(id);
  if (!g) return { removido: false };
  guardados.delete(id);
  aplicar([g]);
  avisarEdicao();
  return g.tipo === 'salvar' ? { mov: g.mov, removido: false } : { removido: true };
}

/** Na tela de edição: marca o lançamento aberto (id) e diz se alguém o alterou enquanto isso. */
export function useEdicaoProtegida(id: string | null | undefined) {
  useSyncExternalStore(f => { ouvintesEdicao.add(f); return () => { ouvintesEdicao.delete(f); }; }, () => versaoEdicao, () => 0);
  useEffect(() => (id ? marcarEmEdicao(String(id)) : undefined), [id]);
  return { alterado: alteradoPorOutro(id), atualizar: () => (id ? atualizarGuardado(String(id)) : { removido: false }) };
}

// ---------- Estado do canal ----------

export type EstadoTempoReal = 'inativo' | 'conectando' | 'conectado' | 'reconectando';
let estado: EstadoTempoReal = 'inativo';
const ouvintesEstado = new Set<() => void>();
function definirEstado(e: EstadoTempoReal) { if (e === estado) return; estado = e; for (const f of ouvintesEstado) f(); }
export const estadoTempoReal = () => estado;
export function useTempoReal(): EstadoTempoReal {
  return useSyncExternalStore(f => { ouvintesEstado.add(f); return () => { ouvintesEstado.delete(f); }; }, () => estado, () => 'inativo' as EstadoTempoReal);
}

export const ESPERA_MAXIMA_MS = 30_000;
/** Espera antes da tentativa n (1, 2, 4… s, até 30 s). */
export const esperaReconexao = (tentativa: number) => Math.min(ESPERA_MAXIMA_MS, 1000 * 2 ** Math.max(0, tentativa - 1));

/** Assina os movimentos. `cliente` = cliente do Supabase; `aoVoltar` = recarga única quando o canal volta depois de
 *  cair. Devolve a função que para tudo. */
export function iniciarTempoReal(cliente: any, opcoes: { aoVoltar?: () => void; intervaloMs?: number; silencioMs?: number; esperaMaximaMs?: number } = {}): () => void {
  // Sem Realtime no cliente (servidor, testes): nada a assinar.
  if (typeof window === 'undefined' || typeof cliente?.channel !== 'function') return () => {};
  const agrupador = criarAgrupador(entregarEventos, opcoes.intervaloMs, { silencioMs: opcoes.silencioMs, esperaMaximaMs: opcoes.esperaMaximaMs });
  let canal: any = null;
  let parado = false;
  let caiu = false;
  let tentativa = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const conectar = () => {
    if (parado) return;
    definirEstado(caiu ? 'reconectando' : 'conectando');
    const este = cliente.channel(CANAL_MOVIMENTOS);
    canal = este;
    este
      .on('postgres_changes', { event: '*', schema: 'public', table: 'movimentos' }, (payload: any) => {
        if (canal !== este) return;
        const e = eventoDoPayload(payload);
        if (e) agrupador.adicionar(e);
      })
      .subscribe((status: string) => {
        // Só o canal atual conta (o anterior, ao ser removido, ainda avisa "CLOSED").
        if (parado || canal !== este) return;
        if (status === 'SUBSCRIBED') {
          tentativa = 0;
          definirEstado('conectado');
          if (caiu) { caiu = false; try { opcoes.aoVoltar?.(); } catch (err) { console.error('[tempo real] recarga ao voltar', err); } }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          if (timer) return; // já há uma tentativa agendada
          caiu = true;
          definirEstado('reconectando');
          canal = null;
          try { cliente.removeChannel(este); } catch { /* canal já fechado */ }
          tentativa++;
          timer = setTimeout(() => { timer = null; conectar(); }, esperaReconexao(tentativa));
        }
      });
  };
  conectar();
  return () => {
    parado = true;
    if (timer) clearTimeout(timer);
    agrupador.descarregar();
    try { if (canal) cliente.removeChannel(canal); } catch { /* */ }
    definirEstado('inativo');
  };
}
