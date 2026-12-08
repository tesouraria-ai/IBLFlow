// Contas a Pagar: filtros de Classificação e Plano de contas (seleção múltipla; dentro de cada um vale "OU") e a
// memória dos filtros enquanto o app está aberto (não passa para outra sessão).
import type { OpcaoPeriodo, Ordem } from './filtro-pagamento';

const norm = (s?: string | null) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

/** O lançamento atende às classificações e aos planos marcados (vazio = não filtra). */
export function passaClassificacaoEPlano(m: { classificacao?: string | null; planoContas?: string | null }, classificacoes: string[], planos: string[]): boolean {
  if (classificacoes.length && !classificacoes.some(c => norm(c) === norm(m.classificacao))) return false;
  if (planos.length && !planos.some(p => norm(p) === norm(m.planoContas))) return false;
  return true;
}

/** Classificações existentes nos lançamentos (sem repetir), em ordem alfabética. */
export function classificacoesDosLancamentos(lista: { classificacao?: string | null }[]): string[] {
  const porChave = new Map<string, string>();
  for (const m of lista ?? []) { const c = String(m.classificacao ?? '').trim(); if (c && !porChave.has(norm(c))) porChave.set(norm(c), c); }
  return [...porChave.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/** Planos do cadastro agrupados pela classificação (categoria), sem repetir nomes. */
export function planosAgrupados(planos: { nome: string; categoria?: string }[]): { grupo: string; itens: string[] }[] {
  const grupos = new Map<string, Set<string>>();
  const vistos = new Set<string>();
  for (const p of planos ?? []) {
    const nome = String(p?.nome ?? '').trim();
    if (!nome || vistos.has(norm(nome))) continue;
    vistos.add(norm(nome));
    const g = String(p.categoria ?? '').trim() || 'Sem classificação';
    if (!grupos.has(g)) grupos.set(g, new Set());
    grupos.get(g)!.add(nome);
  }
  return [...grupos.entries()].sort(([a], [b]) => a.localeCompare(b, 'pt-BR')).map(([grupo, s]) => ({ grupo, itens: [...s].sort((a, b) => a.localeCompare(b, 'pt-BR')) }));
}

export type FiltrosContasPagar = {
  mes: string; dataInicial: string; dataFinal: string; status: string; situacao?: string; busca: string;
  opcaoPag: OpcaoPeriodo | ''; pagDe: string; pagAte: string; classificacoes: string[]; planos: string[]; ordem: Ordem;
};
let memoria: FiltrosContasPagar | null = null;
/** Filtros guardados enquanto o app está aberto (voltar à tela mantém os filtros; nova sessão começa do padrão). */
export const lerFiltrosContasPagar = () => memoria;
/** Valor guardado do filtro Pagamento: os antigos ("Pagos", "Não pagas", "Enviado ao banco", "Cancelada"…) ou
 *  desconhecidos viram "Todos". "Em aberto" continua válido (vencidos + a vencer). */
export function pagamentoSalvo(v: unknown, opcoes: readonly string[]): string {
  const s = String(v ?? '');
  return opcoes.includes(s) ? s : 'Todos';
}
/** Valor guardado do filtro Situação: os antigos ("em_aberto") ou desconhecidos viram "todas". */
export function situacaoSalva(v: unknown, opcoes: readonly string[]): string {
  const s = String(v ?? '');
  return opcoes.includes(s) ? s : 'todas';
}
export const guardarFiltrosContasPagar = (f: FiltrosContasPagar | null) => { memoria = f; };
