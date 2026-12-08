// Comparativo dia a dia (tela Comparativo): duas competências lado a lado, linha a linha.
// Os números por dia são os mesmos das antigas tabelas "Competência atual/anterior" (diasDoResumo, com a regra da
// Visão Geral: data de pagamento/referência, competência, sem saldo bancário). Aqui só muda a arrumação:
//  - "Antes": uma linha por data real anterior ao mês (pagos antes da competência), no topo;
//  - dias 1 a 31 do mês (dia que não existe no mês → célula vazia, "—");
//  - dias 32, 33, …: pagos DEPOIS do mês. Dia 32 = 1º dia após o fim do mês daquela coluna, contando cada mês como se
//    tivesse 31 dias (as colunas ficam alinhadas; em mês de 30 dias o dia 31 fica "—").
// O acumulado segue a ordem das linhas (Antes → 1…31 → 32…), que é a ordem das datas: o mesmo das tabelas antigas.
import { variacaoPercentual } from './comparativo';
import { despesasDoExecutado, TODAS } from './orcamento';
import { resumoDasReceitas, type TipoReceita } from './tipos-receita';
import { valorLancamento } from './utils';

export type Metrica = 'resultado' | 'entradas' | 'saidas';
export const METRICAS: Metrica[] = ['resultado', 'entradas', 'saidas'];
export const ROTULO_METRICA: Record<Metrica, string> = { resultado: 'Resultado', entradas: 'Entradas', saidas: 'Saídas' };

/** Um dia do resumo (diasDoResumo). */
export type DiaDoResumo = { data: string; entradas: number; saidas: number; resultado: number; acumulado: number; outroMes?: number };
export type Celula = { data: string; entradas: number; saidas: number; resultado: number; acumulado: number; outroMes: boolean };
export type LinhaDiaADia = { chave: string; rotulo: string; tipo: 'antes' | 'dia' | 'depois'; a: Celula | null; b: Celula | null };

const cent = (v: number) => Math.round(v * 100) / 100;
const diasNoMes = (mes: string) => { const [a, m] = mes.split('-').map(Number); return new Date(Date.UTC(a, m, 0)).getUTCDate(); };
const ultimoDia = (mes: string) => `${mes}-${String(diasNoMes(mes)).padStart(2, '0')}`;
const diasEntre = (de: string, ate: string) => Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 864e5);

/** Linhas de UMA competência: data real de cada dia, com o acumulado em ordem de data. Dias do mês sem lançamento
 *  entram com 0 (o acumulado repete o anterior). Antes/depois do mês: só as datas que têm lançamento. */
function celulasDoMes(mes: string, dias: DiaDoResumo[]) {
  const porData = new Map(dias.map(d => [d.data, d]));
  const datasMes = Array.from({ length: diasNoMes(mes) }, (_, i) => `${mes}-${String(i + 1).padStart(2, '0')}`);
  const antes = dias.filter(d => d.data < `${mes}-01`).map(d => d.data).sort();
  const depois = dias.filter(d => d.data > ultimoDia(mes)).map(d => d.data).sort();
  let acumulado = 0;
  const celula = (data: string, outroMes: boolean): Celula => {
    const d = porData.get(data);
    const entradas = cent(d?.entradas ?? 0), saidas = cent(d?.saidas ?? 0);
    const resultado = cent(d?.resultado ?? entradas - saidas);
    acumulado = d ? cent(d.acumulado) : cent(acumulado);
    return { data, entradas, saidas, resultado, acumulado, outroMes };
  };
  const antesC = antes.map(d => celula(d, true));
  const diasC = datasMes.map(d => celula(d, false));
  const depoisC = depois.map(d => ({ n: 31 + diasEntre(ultimoDia(mes), d), c: celula(d, true) }));
  return { antes: antesC, dias: diasC, depois: depoisC };
}

/** Linhas do comparativo: "Antes" (alinhadas pela ordem), dias 1 a 31 e 32+ (alinhados pelo número do dia). */
export function linhasDiaADia(mesA: string, diasA: DiaDoResumo[], mesB: string, diasB: DiaDoResumo[]): LinhaDiaADia[] {
  const A = celulasDoMes(mesA, diasA), B = celulasDoMes(mesB, diasB);
  const linhas: LinhaDiaADia[] = [];
  for (let i = 0; i < Math.max(A.antes.length, B.antes.length); i++) linhas.push({ chave: `antes-${i}`, rotulo: 'Antes', tipo: 'antes', a: A.antes[i] ?? null, b: B.antes[i] ?? null });
  for (let d = 1; d <= 31; d++) linhas.push({ chave: `dia-${d}`, rotulo: String(d), tipo: 'dia', a: A.dias[d - 1] ?? null, b: B.dias[d - 1] ?? null });
  const nDepois = [...new Set([...A.depois, ...B.depois].map(x => x.n))].sort((x, y) => x - y);
  for (const n of nDepois) linhas.push({ chave: `dia-${n}`, rotulo: String(n), tipo: 'depois', a: A.depois.find(x => x.n === n)?.c ?? null, b: B.depois.find(x => x.n === n)?.c ?? null });
  return linhas;
}

/** Acumulado da métrica em cada linha, para um lado: começa em zero e soma linha a linha (Antes → 1…31 → 32…). Linha
 *  sem célula (dia que não existe no mês, ou sem "Antes"/32+ nesse mês) repete o acumulado anterior. */
export function acumulados(linhas: LinhaDiaADia[], lado: 'a' | 'b', metrica: Metrica): number[] {
  let soma = 0;
  return linhas.map(l => { const c = l[lado]; if (c) soma = cent(soma + c[metrica]); return soma; });
}

/** Total de cada coluna: soma de todas as linhas (Antes, dias e 32+) = o último acumulado. */
export function totalDaColuna(linhas: LinhaDiaADia[], lado: 'a' | 'b', metrica: Metrica): number {
  return acumulados(linhas, lado, metrica).at(-1) ?? 0;
}

/** Diferença A − B em valor e % (sobre B). `melhor`: em Saídas, menor é melhor; nas demais, maior é melhor. */
export function diferenca(a: number | null, b: number | null, metrica: Metrica): { valor: number; pct: number | null; melhor: boolean | null } | null {
  if (a === null || b === null) return null;
  const valor = cent(a - b);
  const melhor = valor === 0 ? null : metrica === 'saidas' ? valor < 0 : valor > 0;
  return { valor, pct: variacaoPercentual(b, a), melhor };
}

/** Dias de UMA competência com a regra do Orçamento e da aba Receitas, cada lançamento no dia da data de pagamento
 *  (receita sem pagamento: dia de vencimento/lançamento, como na aba Receitas):
 *  - Saídas = Executado do mês (despesasDoExecutado, modo competência): despesa do orçamento paga, sem retiradas,
 *    transferências, repasses e receitas; sem canceladas e rejeitadas.
 *  - Entradas = receitas validadas de resumoDasReceitas (sem Depósitos, Sem tipo e Outras Receitas), com o Retorno
 *    abatido dos depósitos via boleto (`baseAbatimento`, a mesma base da aba Receitas).
 *  - Resultado = Entradas − Saídas.
 *  `filtro`: conta/empresa da tela, aplicado aos lançamentos e à base do abatimento. Acumulado calculado em ordem de data. */
export function diasDoComparativo(movimentos: any[], tipos: TipoReceita[], mes: string, baseAbatimento: any[] = [], filtro: (m: any) => boolean = () => true): DiaDoResumo[] {
  const movs = (movimentos ?? []).filter(filtro);
  const base = (baseAbatimento ?? []).filter(filtro);
  const porDia = new Map<string, { entradas: number; saidas: number }>();
  const dia = (data: string) => { let d = porDia.get(data); if (!d) porDia.set(data, d = { entradas: 0, saidas: 0 }); return d; };
  for (const m of despesasDoExecutado(movs, mes, 'competencia', TODAS, tipos)) {
    const d = dia(String(m.dataPagamento).slice(0, 10));
    d.saidas = cent(d.saidas + valorLancamento(m));
  }
  for (const r of resumoDasReceitas(movs, tipos, mes, 'competencia', TODAS, null, base).dias) {
    const d = dia(r.data);
    d.entradas = cent(d.entradas + r.total);
  }
  let acumulado = 0;
  return [...porDia.keys()].sort().map(data => {
    const { entradas, saidas } = porDia.get(data)!;
    const resultado = cent(entradas - saidas);
    acumulado = cent(acumulado + resultado);
    return { data, entradas, saidas, resultado, acumulado };
  });
}

const DIAS_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
/** "dom 01/11" */
export const dataCurta = (data: string) => `${DIAS_SEMANA[new Date(`${data}T12:00:00Z`).getUTCDay()]} ${data.slice(8, 10)}/${data.slice(5, 7)}`;

/** CSV com as colunas da tabela: Dia; data e "pago em outro mês" de cada mês; e, para cada métrica, A do dia, A
 *  acumulado, B do dia, B acumulado, diferença do dia e diferença acumulada. Última linha: Total. */
export function csvDiaADia(linhas: LinhaDiaADia[], rotuloA: string, rotuloB: string): string {
  const num = (v: number | null | undefined) => (v === null || v === undefined ? '' : v.toFixed(2).replace('.', ','));
  const acc = Object.fromEntries(METRICAS.map(m => [m, { a: acumulados(linhas, 'a', m), b: acumulados(linhas, 'b', m) }])) as Record<Metrica, { a: number[]; b: number[] }>;
  const cab = ['Dia', `Data ${rotuloA}`, `Outro mês ${rotuloA}`, `Data ${rotuloB}`, `Outro mês ${rotuloB}`,
    ...METRICAS.flatMap(m => { const r = ROTULO_METRICA[m]; return [`${r} ${rotuloA} do dia`, `${r} ${rotuloA} acumulado`, `${r} ${rotuloB} do dia`, `${r} ${rotuloB} acumulado`, `${r} diferença do dia`, `${r} diferença acumulada`]; })];
  const data = (c: Celula | null) => c?.data.split('-').reverse().join('/') ?? '';
  const linha = (l: LinhaDiaADia, i: number) => [l.rotulo, data(l.a), l.a?.outroMes ? 'sim' : '', data(l.b), l.b?.outroMes ? 'sim' : '',
    ...METRICAS.flatMap(m => {
      const a = l.a ? l.a[m] : null, b = l.b ? l.b[m] : null, aa = acc[m].a[i]!, ab = acc[m].b[i]!;
      return [num(a), num(aa), num(b), num(ab), num(diferenca(a, b, m)?.valor), num(diferenca(aa, ab, m)?.valor)];
    })];
  const total = ['Total', '', '', '', '', ...METRICAS.flatMap(m => {
    const a = totalDaColuna(linhas, 'a', m), b = totalDaColuna(linhas, 'b', m), d = num(diferenca(a, b, m)?.valor);
    return [num(a), num(a), num(b), num(b), d, d];
  })];
  return [cab, ...linhas.map(linha), total].map(r => r.join(';')).join('\n');
}
