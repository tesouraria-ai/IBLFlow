// Ordem do "Resultado do relatório": pela data exibida na coluna Data (crescente); no mesmo dia, entradas antes das
// saídas; dentro de cada grupo, a ordem do extrato (campo ordemExtrato, quando existir), senão a ordem de importação
// (horário do lote, "LOTE-<ms>"/"CONC-<ms>"), senão o valor do maior para o menor. Só ordena: não filtra nem muda valores.
import type { Movimento } from './types';
import type { DataReferencia } from './calendar-utils';
import { mesmaConta, movimentoPertenceEmpresa, valorLancamento } from './utils';
import { foraDosTotais, lancamentoExecutado } from './aprovacoes';
import { ehLinhaEspelho, valorZero } from './exportacao-sheets';

/** Data de referência do Relatórios: Pagamento ou Lançamento. A competência é um filtro à parte (competenciaInicial/Final). */
export type ReferenciaRelatorio = DataReferencia;
/** Competência do lançamento no Relatórios: a competência preenchida; sem ela, o mês do vencimento (como na exportação). */
export function competenciaDoRelatorio(m: Partial<Movimento>): string {
  const c = String(m?.competencia ?? '');
  if (/^\d{4}-\d{2}$/.test(c)) return c;
  return diaValido(m?.dataVencimento).slice(0, 7);
}

const diaValido = (d?: string | null) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : '');

/** Data do Relatórios pela data de referência escolhida, SEM completar com outra data: Pagamento → só a data de
 *  pagamento; Lançamento → só a data de lançamento. Sem essa data: '' (o lançamento fica fora do período). */
export function dataDoRelatorio(m: Partial<Movimento>, referencia: ReferenciaRelatorio): string {
  // Em aberto (não pago e não cancelado/rejeitado): a data é o VENCIMENTO, nos dois casos.
  if (emAbertoDoRelatorio(m)) return diaValido(m?.dataVencimento);
  return referencia === 'lancamento' ? diaValido(m?.dataLancamento) : diaValido(m?.dataPagamento);
}
/** Não pago e não cancelado/rejeitado: entra no período pelo vencimento (Situação "Em aberto" e "Todos"). */
export const emAbertoDoRelatorio = (m: Partial<Movimento>): boolean => !lancamentoExecutado(m) && !foraDosTotais(m);

/** No período do Relatórios pela data de referência, inclusive (pelo dia). Data inicial ou final vazia = sem limite
 *  naquele lado. Sem nenhuma das duas, não filtra pela data. */
export function noPeriodoDoRelatorio(m: Partial<Movimento>, referencia: ReferenciaRelatorio, dataInicial: string, dataFinal: string): boolean {
  if (!dataInicial && !dataFinal) return true;
  const d = dataDoRelatorio(m, referencia);
  return !!d && (!dataInicial || d >= dataInicial) && (!dataFinal || d <= dataFinal);
}

/** Na competência do Relatórios: o mês da competência entre o inicial e o final (inclusive, aaaa-mm). Vazio = Todas. */
export function naCompetenciaDoRelatorio(m: Partial<Movimento>, competenciaInicial: string, competenciaFinal: string): boolean {
  if (!competenciaInicial && !competenciaFinal) return true;
  const c = competenciaDoRelatorio(m);
  return !!c && (!competenciaInicial || c >= competenciaInicial.slice(0, 7)) && (!competenciaFinal || c <= competenciaFinal.slice(0, 7));
}

export const somaMeses = (ym: string, n: number) => {
  const [y, m] = ym.split('-').map(Number);
  const t = Number(y) * 12 + (Number(m) - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
};
/** Meses (aaaa-mm) a buscar para um intervalo (datas ou competências). Um lado vazio: 12 meses antes do final ou depois
 *  do inicial. Os dois vazios: nenhum mês. */
export function mesesDoIntervalo(inicial: string, final: string): string[] {
  const a0 = inicial.slice(0, 7), b0 = final.slice(0, 7);
  if (!a0 && !b0) return [];
  const a = a0 || somaMeses(b0, -11);
  const b = b0 || somaMeses(a0, 11);
  const meses: string[] = [];
  for (let x = a; x <= b; x = somaMeses(x, 1)) meses.push(x);
  return meses;
}

/** A mesma data que a coluna Data mostra: a data de referência escolhida. */
export function dataExibidaNoRelatorio(m: Partial<Movimento>, _modoCompetencia: boolean, referencia: ReferenciaRelatorio): string {
  return dataDoRelatorio(m, referencia);
}

const ehEntrada = (m: Partial<Movimento>) => { const cl = String(m?.classificacao ?? '').toUpperCase(); return cl.includes('RECEITA') || cl.includes('REPASSES ( C )'); };
const numero = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
/** Horário da importação pelo lote (LOTE-1730000000000, CONC-…); sem horário: null. */
const horarioDoLote = (m: Partial<Movimento>) => { const x = String(m?.lote ?? '').match(/(\d{12,})/); return x ? Number(x[1]) : null; };

export function ordenarRelatorio<T extends Partial<Movimento>>(movimentos: T[], modoCompetencia: boolean, referencia: ReferenciaRelatorio): T[] {
  return movimentos
    .map((m, i) => ({ m, i, data: dataExibidaNoRelatorio(m, modoCompetencia, referencia) }))
    .sort((a, b) => {
      // 1) data exibida, crescente (sem data no fim)
      if (a.data !== b.data) return !a.data ? 1 : !b.data ? -1 : a.data < b.data ? -1 : 1;
      // 2) entradas antes das saídas
      const ea = ehEntrada(a.m), eb = ehEntrada(b.m);
      if (ea !== eb) return ea ? -1 : 1;
      // 3) ordem do extrato, quando os dois têm
      const oa = numero((a.m as any).ordemExtrato), ob = numero((b.m as any).ordemExtrato);
      if (oa !== null && ob !== null && oa !== ob) return oa - ob;
      // 4) ordem de importação (horário do lote)
      const la = horarioDoLote(a.m), lb = horarioDoLote(b.m);
      if (la !== null && lb !== null && la !== lb) return la - lb;
      // 5) valor, do maior para o menor; empate: a ordem em que chegaram
      const va = Math.abs(valorLancamento(a.m as Movimento)), vb = Math.abs(valorLancamento(b.m as Movimento));
      if (va !== vb) return vb - va;
      return a.i - b.i;
    })
    .map(x => x.m);
}

// Paginação: a mesma de Contas a Pagar e Receitas.
export { LINHAS_POR_PAGINA, paginar } from './paginacao';

export type TipoRelatorio = 'extrato' | 'receitas' | 'despesas';
export type FiltrosRelatorio = {
  dataReferencia: ReferenciaRelatorio; dataInicial: string; dataFinal: string;
  /** Competência (aaaa-mm) inicial e final; vazio = Todas. Combina (E) com o período de datas. */
  competenciaInicial: string; competenciaFinal: string;
  tipo: TipoRelatorio;
  /** Empresas marcadas: nenhuma = todas (as liberadas no app). Vale qualquer uma das marcadas. */
  empresas: string[]; filial: string; contaFiltro: string; classificacoes: string[]; planos: string[]; situacao: string;
};
/** Lançamento que entra no Relatórios: período de datas, competência, tipo, empresas marcadas (com qualquer uma), filial,
 *  conta, classificação, plano e situação. Canceladas/rejeitadas nunca são "Em aberto". */
export function passaNoRelatorio(m: Partial<Movimento>, f: FiltrosRelatorio): boolean {
  if (!noPeriodoDoRelatorio(m, f.dataReferencia, f.dataInicial, f.dataFinal)) return false;
  if (!naCompetenciaDoRelatorio(m, f.competenciaInicial, f.competenciaFinal)) return false;
  // Com competência escolhida: linhas-espelho do extrato e valor zero ficam fora, como na exportação.
  const comCompetencia = !!(f.competenciaInicial || f.competenciaFinal);
  if (comCompetencia && (ehLinhaEspelho(m as any) || valorZero(m as any))) return false;
  const cl = String(m?.classificacao ?? '').toUpperCase();
  const receita = cl.includes('RECEITA') || cl.includes('REPASSES ( C )');
  if (f.tipo === 'receitas' && !receita) return false;
  if (f.tipo === 'despesas' && receita) return false;
  if (!movimentoPertenceEmpresa(m as any, 'Todas')) return false; // empresas liberadas no app
  if (f.empresas.length && !f.empresas.some(e => movimentoPertenceEmpresa(m as any, e))) return false;
  if (f.filial !== 'Todas' && m?.filial !== f.filial) return false;
  if (f.contaFiltro !== 'Todas' && !mesmaConta(m?.banco, f.contaFiltro)) return false;
  if (f.classificacoes.length && !f.classificacoes.includes(m?.classificacao as string)) return false;
  if (f.planos.length && !f.planos.includes(m?.planoContas as string)) return false;
  const pago = lancamentoExecutado(m); // rejeitado não é pago
  if (f.situacao === 'Pagas' && !pago) return false;
  if (f.situacao === 'Em aberto' && (pago || foraDosTotais(m))) return false;
  return true;
}
