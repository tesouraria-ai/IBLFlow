// Contas a Pagar: filtro por período de data de pagamento (com opções rápidas), ordenação por coluna e total exibido.
// Puro (sem tela).

import { valorLancamento } from './utils';

const dia = (d?: string | null) => (/^\d{4}-\d{2}-\d{2}/.test(String(d ?? '')) ? String(d).slice(0, 10) : '');
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const doIso = (s: string) => { const [a, m, d] = s.split('-').map(Number); return new Date(a, m - 1, d, 12); };
/** Data de hoje no calendário de Brasília (AAAA-MM-DD). Nunca usar toISOString() para "hoje": é a data UTC e erra à noite. */
export function hojeBrasilia(agora: Date = new Date()): string {
  try {
    const partes = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(agora);
    const a = partes.find(p => p.type === 'year')?.value; const m = partes.find(p => p.type === 'month')?.value; const d = partes.find(p => p.type === 'day')?.value;
    if (a && m && d) return `${a}-${m}-${d}`;
  } catch { /* Intl sem fuso: usa o relógio local */ }
  return iso(agora);
}
/** Dia anterior a um AAAA-MM-DD (calendário, sem fuso). */
export function diaAnterior(dia: string): string { const d = doIso(dia); d.setDate(d.getDate() - 1); return iso(d); }

export type OpcaoPeriodo = 'hoje' | 'ontem' | 'semana' | 'mes' | 'mes_anterior' | 'tudo' | 'personalizado';
/** Ordem do seletor (Contas a Pagar): Vencimento e Data de pagamento. */
export const ROTULO_PERIODO: Record<OpcaoPeriodo, string> = { hoje: 'Hoje', ontem: 'Ontem', semana: 'Esta semana', mes: 'Mês atual', mes_anterior: 'Mês anterior', tudo: 'Tudo', personalizado: 'Personalizado' };

/** Período da opção rápida (semana de segunda a domingo). Personalizado e Tudo: sem datas (undefined). */
export function periodoRapido(opcao: OpcaoPeriodo, hoje: string): { de: string; ate: string } | undefined {
  const h = doIso(hoje);
  if (opcao === 'hoje') return { de: hoje, ate: hoje };
  if (opcao === 'ontem') { const o = diaAnterior(hoje); return { de: o, ate: o }; }
  if (opcao === 'semana') {
    const seg = new Date(h); seg.setDate(h.getDate() - ((h.getDay() + 6) % 7));
    const dom = new Date(seg); dom.setDate(seg.getDate() + 6);
    return { de: iso(seg), ate: iso(dom) };
  }
  if (opcao === 'mes') return { de: iso(new Date(h.getFullYear(), h.getMonth(), 1, 12)), ate: iso(new Date(h.getFullYear(), h.getMonth() + 1, 0, 12)) };
  if (opcao === 'mes_anterior') return { de: iso(new Date(h.getFullYear(), h.getMonth() - 1, 1, 12)), ate: iso(new Date(h.getFullYear(), h.getMonth(), 0, 12)) };
  return undefined;
}

/** Filtro de pagamento: ativo com início ou fim. Sem data de pagamento fica fora (e é contado para o aviso). */
export function filtrarPorPagamento<T extends { dataPagamento?: string | null }>(lista: T[], de?: string, ate?: string): { dentro: T[]; semData: T[] } {
  if (!de && !ate) return { dentro: lista, semData: [] };
  const dentro: T[] = []; const semData: T[] = [];
  for (const m of lista) {
    const p = dia(m.dataPagamento);
    if (!p) { semData.push(m); continue; }
    if (de && p < de) continue;
    if (ate && p > ate) continue;
    dentro.push(m);
  }
  return { dentro, semData };
}
export const avisoSemDataPagamento = (n: number) => `${n} lançamentos sem data de pagamento ficaram fora do filtro`;

/** 'dataLancamento': coluna Data de Receitas. */
export type ColunaOrdem = 'valor' | 'vencimento' | 'dataPagamento' | 'dataLancamento' | 'item' | 'classificacao' | 'planoContas' | 'formaPagamento' | 'banco' | 'competencia' | 'filial' | 'status' | 'situacaoPagamento' | 'origemAprovacao';
export type Ordem = { coluna: ColunaOrdem; direcao: 'asc' | 'desc' } | null;

/** Clique no título: crescente → decrescente → ordem padrão. Outra coluna começa em crescente. */
export function proximaOrdem(atual: Ordem, coluna: ColunaOrdem): Ordem {
  if (!atual || atual.coluna !== coluna) return { coluna, direcao: 'asc' };
  return atual.direcao === 'asc' ? { coluna, direcao: 'desc' } : null;
}

/** Ordena (cópia): valor numérico; datas cronológicas, sem data sempre no fim. Sem ordem: a lista como veio. Empate:
 *  mantém a ordem original. */
export function ordenarLancamentos<T extends { valor?: any; dataVencimento?: string | null; dataPagamento?: string | null; dataLancamento?: string | null }>(lista: T[], ordem: Ordem, texto?: (m: T, coluna: ColunaOrdem) => string): T[] {
  if (!ordem) return lista;
  const sinal = ordem.direcao === 'asc' ? 1 : -1;
  const comIndice = lista.map((m, i) => ({ m, i }));
  comIndice.sort((a, b) => {
    if (ordem.coluna === 'valor') return sinal * (valorLancamento(a.m as any) - valorLancamento(b.m as any)) || a.i - b.i;
    if (!['vencimento', 'dataLancamento', 'dataPagamento'].includes(ordem.coluna)) {
      const valor = (m: T) => texto ? texto(m, ordem.coluna) : String((m as Record<string, unknown>)[ordem.coluna] ?? '');
      return sinal * valor(a.m).localeCompare(valor(b.m), 'pt-BR', { numeric: true, sensitivity: 'base' }) || a.i - b.i;
    }
    const data = (m: T) => (ordem.coluna === 'vencimento' ? m.dataVencimento : ordem.coluna === 'dataLancamento' ? m.dataLancamento : m.dataPagamento);
    const da = dia(data(a.m)); const db = dia(data(b.m));
    if (!da && !db) return a.i - b.i;
    if (!da) return 1; // sem data no fim, nos dois sentidos
    if (!db) return -1;
    return sinal * (da < db ? -1 : da > db ? 1 : 0) || a.i - b.i;
  });
  return comIndice.map(x => x.m);
}

/** Compara datas AAAA-MM-DD em ordem cronológica; sem data fica no fim. */
const compararDia = (a?: string | null, b?: string | null) => {
  const da = dia(a), db = dia(b);
  if (!da || !db) return !da && !db ? 0 : !da ? 1 : -1;
  return da < db ? -1 : da > db ? 1 : 0;
};
/** Ordem padrão das despesas em aberto de Contas a Pagar (sem coluna escolhida): vencimento crescente, sem vencimento
 *  no fim; empate: data de pagamento (sem data no fim), depois id. Devolve uma cópia. */
export function ordemPadraoPorVencimento<T extends { id?: unknown; dataVencimento?: string | null; dataPagamento?: string | null }>(lista: T[]): T[] {
  return [...(lista ?? [])].sort((a, b) => compararDia(a.dataVencimento, b.dataVencimento)
    || compararDia(a.dataPagamento, b.dataPagamento)
    || String(a.id ?? '').localeCompare(String(b.id ?? ''), 'pt-BR', { numeric: true }));
}

export const totalExibido = (lista: { valor?: any }[]) => Math.round(lista.reduce((s, m) => s + valorLancamento(m as any), 0) * 100) / 100;
