// "Comparativo de receitas por período" (tela Comparativo): receitas de duas competências, por empresa, só com o que
// foi pago entre os dias escolhidos ("Do dia" a "Ao dia"). Sempre por COMPETÊNCIA (o Retorno do dia 1 que é da
// competência anterior já fica de fora pela competência).
// Regra das receitas = a do Fechamento/Visão Geral (resumoReceitasCompleto + resumoEmpresasVisivel): sem repasses,
// transferências entre contas, aportes, depósitos e "Outras Receitas"; Retorno já abatido dos depósitos via boleto.
// "Incluir retorno D+1": soma também o Retorno (plano "Retorno") da MESMA competência pago no próximo dia útil depois
// do "Ao dia" (sexta → segunda; sábado e domingo pulados; o app não tem lista de feriados).
import { competenciaDe } from './utils';
import { ehRetornoPago } from './abatimento-retorno';
import { resumoEmpresasVisivel, resumoReceitasCompleto, type TipoReceita } from './tipos-receita';
import { compararEmpresas } from './fechamento';

const cent = (v: number) => Math.round(v * 100) / 100;
const dataValida = (d?: string | null) => (/^\d{4}-\d{2}-\d{2}/.test(String(d ?? '')) ? String(d).slice(0, 10) : '');
const diasNoMes = (mes: string) => { const [a, m] = mes.split('-').map(Number); return new Date(Date.UTC(a!, m!, 0)).getUTCDate(); };
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Próximo dia útil depois de `data` (AAAA-MM-DD): pula sábado, domingo e as datas de `feriados`. */
export function proximoDiaUtil(data: string, feriados: string[] = []): string {
  const d = new Date(`${data}T12:00:00Z`);
  do { d.setUTCDate(d.getUTCDate() + 1); } while (d.getUTCDay() === 0 || d.getUTCDay() === 6 || feriados.includes(iso(d)));
  return iso(d);
}

export type PeriodoReceitas = { mes: string; deDia: number; ateDia: number; incluirRetorno: boolean };
export type LinhaReceitasPeriodo = { empresa: string; total: number; retorno: number };
export type ReceitasDoPeriodo = { mes: string; inicio: string; fim: string; dataRetorno: string | null; porEmpresa: LinhaReceitasPeriodo[]; total: number; retorno: number };

/** Datas do período no mês (os dias passam do fim do mês → último dia) e a data do retorno D+1. */
export function datasDoPeriodo(p: PeriodoReceitas, feriados: string[] = []) {
  const ultimo = diasNoMes(p.mes);
  const de = Math.min(Math.max(1, Math.trunc(p.deDia) || 1), ultimo);
  const ate = Math.min(Math.max(de, Math.trunc(p.ateDia) || de), ultimo);
  const inicio = `${p.mes}-${String(de).padStart(2, '0')}`;
  const fim = `${p.mes}-${String(ate).padStart(2, '0')}`;
  return { inicio, fim, dataRetorno: p.incluirRetorno ? proximoDiaUtil(fim, feriados) : null };
}

/** Receitas da competência pagas no período, por empresa (ordem do Fechamento), com o Retorno D+1 separado.
 *  `retorno` de cada empresa = quanto o Retorno D+1 acrescentou (já com o abatimento dos depósitos via boleto). */
export function receitasDoPeriodo(movimentos: any[], base: any[], tipos: TipoReceita[], p: PeriodoReceitas, feriados: string[] = []): ReceitasDoPeriodo {
  const { inicio, fim, dataRetorno } = datasDoPeriodo(p, feriados);
  const noPeriodo = (m: any) => { const d = dataValida(m?.dataPagamento); return !!d && d >= inicio && d <= fim; };
  const retornoD1 = (m: any) => !!dataRetorno && ehRetornoPago(m) && dataValida(m?.dataPagamento) === dataRetorno && competenciaDe(m) === p.mes;
  const calcular = (entra: (m: any) => boolean) => {
    const r = resumoReceitasCompleto((movimentos ?? []).filter(entra), tipos, p.mes, 'competencia', 'Todas', null, (base ?? []).filter(entra));
    const vis = resumoEmpresasVisivel(r);
    return { porEmpresa: new Map(vis.empresas.map(e => [e.empresa, e.total])), total: vis.total };
  };
  const sem = calcular(noPeriodo);
  const com = dataRetorno ? calcular(m => noPeriodo(m) || retornoD1(m)) : sem;
  const empresas = [...new Set([...sem.porEmpresa.keys(), ...com.porEmpresa.keys()])].sort(compararEmpresas);
  const porEmpresa = empresas.map(empresa => {
    const total = cent(com.porEmpresa.get(empresa) ?? 0);
    return { empresa, total, retorno: cent(total - (sem.porEmpresa.get(empresa) ?? 0)) };
  });
  return { mes: p.mes, inicio, fim, dataRetorno, porEmpresa, total: cent(com.total), retorno: cent(com.total - sem.total) };
}

export type LinhaComparativoReceitas = { empresa: string; a: LinhaReceitasPeriodo | null; b: LinhaReceitasPeriodo | null; diferenca: number; pct: number | null };

/** Tabela por empresa: A, B e a diferença B − A (valor e % sobre A); linha TOTAL no fim. */
export function comparativoReceitasPeriodo(a: ReceitasDoPeriodo, b: ReceitasDoPeriodo): { linhas: LinhaComparativoReceitas[]; total: LinhaComparativoReceitas } {
  const empresas = [...new Set([...a.porEmpresa.map(e => e.empresa), ...b.porEmpresa.map(e => e.empresa)])].sort(compararEmpresas);
  const linha = (empresa: string, la: LinhaReceitasPeriodo | null, lb: LinhaReceitasPeriodo | null): LinhaComparativoReceitas => {
    const va = la?.total ?? 0, vb = lb?.total ?? 0;
    return { empresa, a: la, b: lb, diferenca: cent(vb - va), pct: va ? Math.round(((vb - va) / Math.abs(va)) * 10000) / 100 : null };
  };
  return {
    linhas: empresas.map(e => linha(e, a.porEmpresa.find(x => x.empresa === e) ?? null, b.porEmpresa.find(x => x.empresa === e) ?? null)),
    total: linha('TOTAL', { empresa: 'TOTAL', total: a.total, retorno: a.retorno }, { empresa: 'TOTAL', total: b.total, retorno: b.retorno }),
  };
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const nomeMesCurto = (m: string) => { const [a, mm] = m.split('-').map(Number); return `${MESES[mm! - 1]}/${a}`; };
const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/** "Comparativo receitas 01 a 18 – com retorno do dia 19" (sem retorno: só o período). */
export function tituloComparativoReceitas(a: ReceitasDoPeriodo): string {
  const de = a.inicio.slice(8, 10), ate = a.fim.slice(8, 10);
  return `Comparativo receitas ${de} a ${ate}${a.dataRetorno ? ` – com retorno do dia ${a.dataRetorno.slice(8, 10)}` : ''}`;
}

/** Linhas da planilha (Excel e CSV): título, cabeçalho, uma linha por empresa e o TOTAL; total e retorno separados. */
export function linhasPlanilhaReceitas(a: ReceitasDoPeriodo, b: ReceitasDoPeriodo): (string | number | null)[][] {
  const c = comparativoReceitasPeriodo(a, b);
  const ret = (r: ReceitasDoPeriodo) => (r.dataRetorno ? ` (${ddmm(r.dataRetorno)})` : '');
  const cab = ['Empresa', `${nomeMesCurto(a.mes)} total`, `${nomeMesCurto(a.mes)} retorno${ret(a)}`, `${nomeMesCurto(b.mes)} total`, `${nomeMesCurto(b.mes)} retorno${ret(b)}`, 'Diferença (B − A)', 'Diferença %'];
  const linha = (l: LinhaComparativoReceitas) => [l.empresa, l.a?.total ?? 0, l.a?.retorno ?? 0, l.b?.total ?? 0, l.b?.retorno ?? 0, l.diferenca, l.pct];
  return [[tituloComparativoReceitas(a)], cab, ...c.linhas.map(linha), linha(c.total)];
}

export function csvReceitasPeriodo(a: ReceitasDoPeriodo, b: ReceitasDoPeriodo): string {
  const fmt = (v: string | number | null) => (typeof v === 'number' ? v.toFixed(2).replace('.', ',') : v ?? '');
  return linhasPlanilhaReceitas(a, b).map(r => r.map(fmt).join(';')).join('\n');
}
