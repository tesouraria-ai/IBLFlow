// Comparativo de 3 meses (mês de referência e os dois anteriores), por classificação (despesas) ou plano de contas
// (receitas). O mês de cada lançamento é a COMPETÊNCIA (coluna Competencia da planilha; vazia → mês do pagamento).
// Filtro de empresa/conta e, na visão de várias contas, transferências entre contas do grupo fora do total.
import { valorLancamento } from './utils';
import type { Movimento } from './types';
import { dataDeReferencia, tipoDoMovimento, transferenciasInternas, type DataReferencia } from './calendar-utils';
import { competenciaDe, ehReceita, sentidoDoLancamento } from './utils';

/** true quando o lançamento foi pago em um mês diferente da sua competência (ex.: despesa de janeiro paga em fevereiro). */
export function pagoEmOutroMes(m: Partial<Movimento> | null | undefined): boolean {
  const pagamento = m?.dataPagamento && /^\d{4}-\d{2}-\d{2}/.test(m.dataPagamento) ? m.dataPagamento.slice(0, 7) : '';
  return Boolean(pagamento) && pagamento !== competenciaDe(m);
}

export type TipoComparativo = 'receitas' | 'despesas';
/** Plano de contas dentro de uma classificação (sublinha do Comparativo de despesas). */
export type LinhaPlano = { plano: string; valores: [number, number, number]; variacoes: [number | null, number | null] };
export type LinhaComparativo = {
  grupo: string; valores: [number, number, number]; variacoes: [number | null, number | null];
  planos?: LinhaPlano[]; // despesas: planos de contas da classificação (somam o valor da linha)
};
export const SEM_PLANO = 'Sem plano definido';
type Tripla = [number, number, number];

/** Sublinhas por plano de uma classificação: arredonda, põe a diferença para o total da linha (se houver) em
 *  "Sem plano definido" — nada some — e ordena pelo valor da competência mais recente (maior primeiro). */
export function linhasDePlanos(porPlano: Map<string, Tripla>, totalLinha: Tripla): LinhaPlano[] {
  const mapa = new Map<string, Tripla>();
  for (const [plano, v] of porPlano) mapa.set(plano || SEM_PLANO, v.map(cent) as Tripla);
  const soma: Tripla = [0, 0, 0];
  for (const v of mapa.values()) v.forEach((x, i) => { soma[i] += x; });
  const diferenca = totalLinha.map((t, i) => cent(t - soma[i])) as Tripla;
  if (diferenca.some(d => Math.abs(d) >= 0.005)) {
    const atual = mapa.get(SEM_PLANO) ?? [0, 0, 0];
    mapa.set(SEM_PLANO, atual.map((x, i) => cent(x + diferenca[i])) as Tripla);
  }
  return [...mapa.entries()]
    .filter(([, v]) => v.some(x => Math.abs(x) >= 0.005))
    .map(([plano, valores]) => ({ plano, valores, variacoes: [variacaoPercentual(valores[0], valores[1]), variacaoPercentual(valores[1], valores[2])] as [number | null, number | null] }))
    .sort((a, b) => b.valores[2] - a.valores[2] || b.valores[1] - a.valores[1] || b.valores[0] - a.valores[0] || a.plano.localeCompare(b.plano, 'pt-BR'));
}
export type Comparativo = {
  meses: [string, string, string];
  totais: [number, number, number];
  variacoes: [number | null, number | null];
  linhas: LinhaComparativo[];
  transferenciasForaDoTotal: [number, number, number];
  quantidades: [number, number, number];
  pagosEmOutroMes: [number, number, number]; // lançamentos do total cuja data de pagamento é de outro mês
};

const cent = (v: number) => Math.round(v * 100) / 100;

/** AAAA-MM deslocado n meses. */
export function somarMeses(mes: string, n: number): string {
  const [a, m] = mes.split('-').map(Number);
  const d = new Date(Date.UTC(a, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Variação percentual de a para b; null quando a base é zero. */
export function variacaoPercentual(a: number, b: number): number | null {
  if (!a) return null;
  return Math.round(((b - a) / Math.abs(a)) * 1000) / 10;
}

/** Mês usado no comparativo: competência (padrão) ou o mês da data de referência. */
export type MesDoComparativo = 'competencia' | 'data';

export function calcularComparativo(movimentos: Movimento[], opcoes: {
  mesReferencia: string; tipo: TipoComparativo; filtro: (m: Movimento) => boolean; separarTransferencias: boolean;
  referencia?: DataReferencia; // data usada para casar as transferências entre contas (e para o mês, se mesPor = 'data')
  mesPor?: MesDoComparativo;
}): Comparativo {
  const referencia = opcoes.referencia ?? 'pagamento';
  const mesDe = (m: Movimento) => (opcoes.mesPor ?? 'competencia') === 'competencia' ? competenciaDe(m) : dataDeReferencia(m, referencia).slice(0, 7);
  const meses: [string, string, string] = [somarMeses(opcoes.mesReferencia, -2), somarMeses(opcoes.mesReferencia, -1), opcoes.mesReferencia];
  const indice = new Map(meses.map((m, i) => [m, i]));
  const naVisao = (movimentos ?? []).filter(m => m && m.status !== 'rejeitado' && m.classificacao && opcoes.filtro(m) && indice.has(mesDe(m)));
  const internas = opcoes.separarTransferencias ? transferenciasInternas(naVisao, referencia) : new Set<string>();
  const porGrupo = new Map<string, [number, number, number]>();
  const porPlano = new Map<string, Map<string, Tripla>>(); // despesas: classificação → plano → valores
  const totais: [number, number, number] = [0, 0, 0];
  const transf: [number, number, number] = [0, 0, 0];
  const qtd: [number, number, number] = [0, 0, 0];
  const outroMes: [number, number, number] = [0, 0, 0];
  for (const m of naVisao) {
    const receita = sentidoDoLancamento(m) === 'entrada'; // extrato: pela coluna de fluxo (C1)
    if (receita !== (opcoes.tipo === 'receitas')) continue;
    const i = indice.get(mesDe(m))!;
    const valor = valorLancamento(m);
    if (internas.has(m.id)) { transf[i] += valor; continue; }
    const grupo = (opcoes.tipo === 'despesas' ? m.classificacao : m.planoContas)?.trim() || (opcoes.tipo === 'despesas' ? 'Sem classificação' : 'Sem plano de contas');
    const v = porGrupo.get(grupo) ?? [0, 0, 0];
    v[i] += valor;
    porGrupo.set(grupo, v);
    if (opcoes.tipo === 'despesas') {
      const planos = porPlano.get(grupo) ?? new Map<string, Tripla>();
      const p = planos.get(m.planoContas?.trim() || SEM_PLANO) ?? [0, 0, 0];
      p[i] += valor;
      planos.set(m.planoContas?.trim() || SEM_PLANO, p);
      porPlano.set(grupo, planos);
    }
    totais[i] += valor;
    qtd[i]++;
    if (pagoEmOutroMes(m)) outroMes[i]++;
  }
  const t = totais.map(cent) as [number, number, number];
  const linhas = [...porGrupo.entries()].map(([grupo, v]) => {
    const valores = v.map(cent) as [number, number, number];
    const planos = opcoes.tipo === 'despesas' ? linhasDePlanos(porPlano.get(grupo) ?? new Map(), valores) : undefined;
    return { grupo, valores, variacoes: [variacaoPercentual(valores[0], valores[1]), variacaoPercentual(valores[1], valores[2])] as [number | null, number | null], planos };
  }).sort((a, b) => b.valores[2] - a.valores[2] || b.valores[1] - a.valores[1] || a.grupo.localeCompare(b.grupo, 'pt-BR'));
  return {
    meses, totais: t, variacoes: [variacaoPercentual(t[0], t[1]), variacaoPercentual(t[1], t[2])], linhas,
    transferenciasForaDoTotal: transf.map(cent) as [number, number, number], quantidades: qtd, pagosEmOutroMes: outroMes,
  };
}

// ---------- Calendário em lista por competência ----------
export type DiaCompetencia = {
  data: string; // data de referência (pagamento ou lançamento); pode ser de outro mês
  foraDoMes: boolean; // o dia é de outro mês (ex.: pago em fevereiro, competência janeiro)
  entradas: number; saidas: number; transferencias: number; resultado: number; acumulado: number;
  movimentos: Movimento[]; pagosEmOutroMes: number;
};

/** Lançamentos de UMA competência, distribuídos pelo dia da data de referência (pagamento ou lançamento).
 *  O acumulado parte de zero (resultado da competência, sem saldo bancário). Totais = soma da competência,
 *  com as transferências entre contas da visão fora das entradas/saídas (como no Calendário). */
export function resumoPorCompetencia(movimentos: Movimento[], opcoes: {
  competencia: string; referencia: DataReferencia; filtro: (m: Movimento) => boolean; separarTransferencias: boolean;
}): { dias: DiaCompetencia[]; entradas: number; saidas: number; transferencias: number; semData: Movimento[]; pagosEmOutroMes: Movimento[] } {
  const naVisao = (movimentos ?? []).filter(m => m && m.status !== 'rejeitado' && competenciaDe(m) === opcoes.competencia && opcoes.filtro(m));
  const internas = opcoes.separarTransferencias ? transferenciasInternas(naVisao, opcoes.referencia) : new Set<string>();
  const porDia = new Map<string, Movimento[]>();
  const semData: Movimento[] = [];
  for (const m of naVisao) {
    const data = dataDeReferencia(m, opcoes.referencia);
    if (!data) { semData.push(m); continue; }
    const l = porDia.get(data);
    if (l) l.push(m); else porDia.set(data, [m]);
  }
  let acumulado = 0;
  let entradasTotal = 0; let saidasTotal = 0; let transfTotal = 0;
  const dias: DiaCompetencia[] = [...porDia.keys()].sort().map(data => {
    const movs = porDia.get(data)!;
    let entradas = 0; let saidas = 0; let transferencias = 0;
    for (const m of movs) {
      const valor = valorLancamento(m);
      if (internas.has(m.id)) { if (!ehReceita(m)) transferencias += valor; continue; }
      const tipo = tipoDoMovimento(m);
      if (tipo === 'entrada') entradas += valor; else if (tipo === 'saida') saidas += valor;
    }
    entradas = cent(entradas); saidas = cent(saidas); transferencias = cent(transferencias);
    const resultado = cent(entradas - saidas);
    acumulado = cent(acumulado + resultado);
    entradasTotal += entradas; saidasTotal += saidas; transfTotal += transferencias;
    return { data, foraDoMes: data.slice(0, 7) !== opcoes.competencia, entradas, saidas, transferencias, resultado, acumulado, movimentos: movs, pagosEmOutroMes: movs.filter(pagoEmOutroMes).length };
  });
  return { dias, entradas: cent(entradasTotal), saidas: cent(saidasTotal), transferencias: cent(transfTotal), semData, pagosEmOutroMes: naVisao.filter(pagoEmOutroMes) };
}

/** CSV do calendário em lista por competência. */
export function csvCalendarioCompetencia(competencia: string, referencia: DataReferencia, dias: DiaCompetencia[]): string {
  const n = (v: number) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const cel = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const linhas = [
    [`Competência ${competencia.slice(5, 7)}/${competencia.slice(0, 4)} · dia pela data de ${referencia === 'pagamento' ? 'pagamento' : 'lançamento'}`],
    ['Data', 'Outro mês', 'Pagos em outro mês', 'Entradas', 'Saídas', 'Transferências entre contas', 'Resultado do dia', 'Acumulado da competência'],
    ...dias.map(d => [d.data.split('-').reverse().join('/'), d.foraDoMes ? 'sim' : '', d.pagosEmOutroMes || '', n(d.entradas), n(d.saidas), n(d.transferencias), n(d.resultado), n(d.acumulado)]),
  ];
  return '\ufeff' + linhas.map(l => l.map(cel).join(';')).join('\n');
}

/** Fora dos totais (só conferência), por mês, na mesma ordem de `c.meses` (mesma forma de foraDosTotais). */
type ForaCsv = { retiradas: number; repasses: { entradas: number; saidas: number }; aporte: { entradas: number; saidas: number }; depositos: number; outrasReceitas: number } | null;
export function csvComparativo(c: Comparativo, tipo: TipoComparativo, nomeMes: (m: string) => string, fora?: ForaCsv[]): string {
  const cel = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const n = (v: number) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const p = (v: number | null) => (v === null ? '' : `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`);
  const cab = [tipo === 'despesas' ? 'Classificação' : 'Plano de contas', ...c.meses.map(nomeMes), `Var. ${nomeMes(c.meses[0])}→${nomeMes(c.meses[1])}`, `Var. ${nomeMes(c.meses[1])}→${nomeMes(c.meses[2])}`];
  const linhas = c.linhas.map(l => [l.grupo, ...l.valores.map(n), p(l.variacoes[0]), p(l.variacoes[1])]);
  const total = ['Total', ...c.totais.map(n), p(c.variacoes[0]), p(c.variacoes[1])];
  // Mesma regra da Visão Geral: o que ficou fora dos totais vai abaixo, só para conferência (não soma no Total).
  const foraLinhas = fora?.length ? [[], ['Fora dos totais (só conferência)'],
    ...([['Retiradas dos sócios', (f: NonNullable<ForaCsv>) => n(f.retiradas)],
      ['Repasses / transferências (entradas)', (f: NonNullable<ForaCsv>) => n(f.repasses.entradas)], ['Repasses / transferências (saídas)', (f: NonNullable<ForaCsv>) => n(f.repasses.saidas)],
      ['Depósitos', (f: NonNullable<ForaCsv>) => n(f.depositos)], ['Aporte (entradas)', (f: NonNullable<ForaCsv>) => n(f.aporte.entradas)], ['Aporte (saídas)', (f: NonNullable<ForaCsv>) => n(f.aporte.saidas)],
      ['Outras receitas', (f: NonNullable<ForaCsv>) => n(f.outrasReceitas)]] as const).map(([rot, v]) => [rot, ...fora.map(f => (f ? v(f) : ''))])] : [];
  return '﻿' + [cab, ...linhas, total, ...foraLinhas].map(l => l.map(cel).join(';')).join('\n');
}

/** CSV de um calendário em lista (dias com lançamento): data, entradas, saídas, transferências, resultado e acumulado. */
export function csvCalendarioLista(dias: { data: string; entradas: number; saidas: number; transferencias: number; resultado: number; acumulado: number }[], saldoAbertura: number): string {
  const n = (v: number) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const cel = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const linhas = [
    ['Data', 'Entradas', 'Saídas', 'Transferências entre contas', 'Resultado do dia', 'Acumulado'],
    ['Saldo de abertura', '', '', '', '', n(saldoAbertura)],
    ...dias.map(d => [d.data.split('-').reverse().join('/'), n(d.entradas), n(d.saidas), n(d.transferencias), n(d.resultado), n(d.acumulado)]),
  ];
  return '﻿' + linhas.map(l => l.map(cel).join(';')).join('\n');
}
