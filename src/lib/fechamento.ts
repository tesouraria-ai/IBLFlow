// Fechamento (menu Relatórios) — cálculo puro, sempre por COMPETÊNCIA (ignora o botão Caixa/Competência do topo).
//
// Período: "Mês completo" = lançamentos da competência pagos/recebidos até hoje (inclusive os pagos no mês seguinte);
// "1ª quinzena" = lançamentos da competência pagos/recebidos até o dia 15 do mês.
// Receitas: as regras da tela Receitas (resumoReceitasCompleto: Retorno já abatido dos depósitos via boleto; fora
// transferências, Depósitos, Outras Receitas e Sem tipo). Despesas: as do Executado do Orçamento (ehDespesaDoOrcamento:
// fora receitas, transferências e retiradas dos sócios), pagas. Despesas em aberto: válidas (não canceladas), da
// competência, com vencimento até o fim do período e sem pagamento até a data de corte. Nada é gravado.

import { INICIO_AUTOMATICO, montarResumoSaldos, type LinhaResumo, type ResumoSaldos } from './fechamento-resumo';
import { competenciaDe, valorLancamento } from './utils';
import { resumoEmpresasVisivel, resumoReceitasCompleto, empresaDoLancamento, type TipoReceita } from './tipos-receita';
import { chavePlano, ehDespesaDoOrcamento, GRUPO_FORA_DA_ESTRUTURA, montarLinhas, PLANO_VAZIO, totaisGerais, type Executado, type GrupoOrcamento, type LinhaOrcamento } from './orcamento';
import { ehCancelada, colunaPagamento } from './situacao-pagamento';
import { entraNoSaldoDoFechamento, quadroDoMes, type AjusteMes, type Ficha, type FechamentoFicha, type LancamentoFicha, type SaldoInicialMes } from './fichas';
import type { Movimento } from './types';
import { dataExcel, type EstiloCelula, type GraficoAba } from './xlsx-writer';
import { ROTULO_SITUACAO, type ConferenciaApuracao } from './conferencia-apuracao';
import { historicoPorMes, type LinhaHistorico, type TotaisHistoricoMes } from './fechamento-historico';

export type TipoPeriodo = 'mes' | 'quinzena' | 'personalizado';
export const ROTULO_PERIODO: Record<TipoPeriodo, string> = { mes: 'Mês completo', quinzena: '1ª quinzena', personalizado: 'Personalizado' };

/** Período do fechamento: `corte` = pagos/recebidos até esta data; `fim` = último dia do período (vencimento dos
 *  em aberto). Mês completo: corte = hoje (os pagos no mês seguinte entram), fim = último dia do mês. */
export type PeriodoFechamento = { mes: string; tipo: TipoPeriodo; inicio: string; corte: string; fim: string };

const cent = (v: number) => Math.round(v * 100) / 100;
const dataValida = (d?: string | null) => (/^\d{4}-\d{2}-\d{2}/.test(String(d ?? '')) ? String(d).slice(0, 10) : '');
const ultimoDia = (mes: string) => { const [a, m] = mes.split('-').map(Number); return `${mes}-${String(new Date(a!, m!, 0).getDate()).padStart(2, '0')}`; };

export function periodoFechamento(mes: string, tipo: TipoPeriodo, hoje: string, personalizado?: { de?: string; ate?: string }): PeriodoFechamento {
  if (tipo === 'quinzena') return { mes, tipo, inicio: `${mes}-01`, corte: `${mes}-15`, fim: `${mes}-15` };
  if (tipo === 'personalizado') {
    const de = dataValida(personalizado?.de) || `${mes}-01`;
    const ate = dataValida(personalizado?.ate) || de;
    return { mes, tipo, inicio: de, corte: ate, fim: ate };
  }
  const fim = ultimoDia(mes);
  // Mês futuro (hoje antes do mês): o corte é o fim do mês (nada pago ainda); senão, hoje.
  return { mes, tipo, inicio: `${mes}-01`, corte: hoje < `${mes}-01` ? fim : hoje, fim };
}

/** Pago/recebido até a data de corte. */
export const pagoAte = (m: any, corte: string) => { const p = dataValida(m?.dataPagamento); return !!p && p <= corte; };
/** Pago/recebido dentro do intervalo escolhido. Os atalhos existentes mantêm o comportamento histórico. */
const pagoNoPeriodo = (m: any, p: PeriodoFechamento) => {
  if (p.tipo !== 'personalizado') return pagoAte(m, p.corte);
  const data = dataValida(m?.dataPagamento);
  return !!data && data >= p.inicio && data <= p.corte;
};

/** Ordem das empresas do modelo (FECHAMENTO GERAL GRUPO IBL); outras vão para o fim, em ordem alfabética. */
export const ORDEM_EMPRESAS = ['RA', 'OLIVEIRA', 'VE', 'ATALAIA', 'ML NET', 'M2', 'LA', 'H3', 'IBL NET', 'NET PARA'] as const;
export const compararEmpresas = (a: string, b: string) => {
  const ia = (ORDEM_EMPRESAS as readonly string[]).indexOf(a); const ib = (ORDEM_EMPRESAS as readonly string[]).indexOf(b);
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b, 'pt-BR');
};

const unicos = <T extends { id?: unknown }>(l: T[]) => { const v = new Set<string>(); return l.filter(m => { if (m?.id == null) return true; const k = String(m.id); if (v.has(k)) return false; v.add(k); return true; }); };

// ---------- Receitas ----------

export type ReceitasFechamento = { porEmpresa: { empresa: string; total: number }[]; total: number; abatido: number };

/** Receitas recebidas no período, por empresa (a regra da tela Receitas, modo Competência, só o recebido até o corte). */
export function receitasDoFechamento(movimentos: any[], base: any[], tipos: TipoReceita[], p: PeriodoFechamento): ReceitasFechamento {
  const recebidos = (movimentos ?? []).filter(m => pagoNoPeriodo(m, p));
  const baseNoCorte = (base ?? []).filter(m => pagoNoPeriodo(m, p));
  const r = resumoReceitasCompleto(recebidos, tipos, p.mes, 'competencia', 'Todas', null, baseNoCorte);
  const vis = resumoEmpresasVisivel(r);
  return { porEmpresa: vis.empresas.map(e => ({ empresa: e.empresa, total: e.total })).sort((a, b) => compararEmpresas(a.empresa, b.empresa)), total: vis.total, abatido: r.abatido };
}

// ---------- Despesas ----------

/** Despesas pagas no período (Executado do Orçamento: competência do mês, pagas até o corte, não canceladas). */
export function despesasDoFechamento(movimentos: any[], tipos: TipoReceita[], p: PeriodoFechamento): any[] {
  return unicos((movimentos ?? []).filter(m => ehDespesaDoOrcamento(m, tipos) && competenciaDe(m) === p.mes && pagoNoPeriodo(m, p) && !ehCancelada(m)));
}

export const somaPorEmpresa = (linhas: any[]) => {
  const mapa = new Map<string, number>();
  for (const m of linhas) { const e = empresaDoLancamento(m); mapa.set(e, cent((mapa.get(e) ?? 0) + valorLancamento(m))); }
  return [...mapa.entries()].map(([empresa, total]) => ({ empresa, total })).sort((a, b) => compararEmpresas(a.empresa, b.empresa));
};
export const somaTotal = (linhas: any[]) => cent((linhas ?? []).reduce((s, m) => s + valorLancamento(m), 0));

/** Executado por plano a partir das despesas do período. */
export function executadoDasDespesas(despesas: any[]): Executado {
  const r: Executado = new Map();
  for (const m of despesas) {
    const plano = String(m?.planoContas ?? '').trim() || PLANO_VAZIO;
    const k = chavePlano(plano);
    const atual = r.get(k) ?? { plano, grupo: String(m.classificacao ?? '').trim(), valor: 0 };
    atual.valor = cent(atual.valor + valorLancamento(m));
    r.set(k, atual);
  }
  return r;
}

/** Execução orçamentária: a estrutura e a ordem do Orçamento do app, com o orçado ao lado e o %. */
export function execucaoOrcamentaria(despesas: any[], orcamento: LinhaOrcamento[], mes: string): { grupos: GrupoOrcamento[]; totais: { orcado: number; executado: number } } {
  const grupos = montarLinhas([], executadoDasDespesas(despesas), orcamento, mes);
  return { grupos, totais: totaisGerais(grupos) };
}

/** % do realizado sobre o orçado (sem orçado: undefined). */
export const percentual = (executado: number, orcado?: number) => (orcado ? cent((executado / orcado) * 100) : undefined);

/** Analítico: as despesas pagas do período dos planos listados na Execução, na ordem de vencimento. */
export function analiticoDoFechamento(despesas: any[], grupos: GrupoOrcamento[]): any[] {
  const planos = new Set(grupos.flatMap(g => g.planos.map(pl => chavePlano(pl.plano))));
  return despesas.filter(m => planos.has(chavePlano(String(m?.planoContas ?? '').trim() || PLANO_VAZIO)))
    .sort((a, b) => dataValida(a.dataVencimento).localeCompare(dataValida(b.dataVencimento)) || String(a.planoContas ?? '').localeCompare(String(b.planoContas ?? ''), 'pt-BR'));
}

/** Colunas do Analítico (ordem do modelo). */
export const COLUNAS_ANALITICO_FECHAMENTO = ['Data De Vencimento', 'Classificação', 'Plano de Contas', 'Item', 'Forma de Pagamento', 'Banco', 'Filial', 'Valor', 'Data do Pagamento', 'Empresa'] as const;
export const linhaAnalitico = (m: any): (string | number)[] => [
  dataValida(m.dataVencimento), String(m.classificacao ?? ''), String(m.planoContas ?? '').trim() || PLANO_VAZIO, String(m.item ?? ''),
  String(m.formaPagamento ?? ''), String(m.banco ?? ''), String(m.filial ?? ''), valorLancamento(m), dataValida(m.dataPagamento), empresaDoLancamento(m),
];

// ---------- Despesas em aberto ----------

/** Despesas válidas (não canceladas) da competência, com vencimento até o fim do período e sem pagamento até o corte. */
export function despesasEmAberto(movimentos: any[], tipos: TipoReceita[], p: PeriodoFechamento): any[] {
  return unicos((movimentos ?? []).filter(m => {
    if (!ehDespesaDoOrcamento(m, tipos) || competenciaDe(m) !== p.mes || ehCancelada(m) || pagoNoPeriodo(m, p)) return false;
    const venc = dataValida(m.dataVencimento);
    return !!venc && venc <= p.fim;
  })).sort((a, b) => dataValida(a.dataVencimento).localeCompare(dataValida(b.dataVencimento)));
}
export const COLUNAS_ABERTO = ['Vencimento', 'Classificação', 'Plano de Contas', 'Item', 'Filial', 'Valor', 'Status'] as const;
export const linhaAberto = (m: any): (string | number)[] => [
  dataValida(m.dataVencimento), String(m.classificacao ?? ''), String(m.planoContas ?? '').trim() || PLANO_VAZIO, String(m.item ?? ''), String(m.filial ?? ''),
  valorLancamento(m), colunaPagamento(m).rotulo,
];

// ---------- Retiradas dos sócios (Fichas) ----------

export type RetiradasFechamento = {
  retirado: number; creditos: number;
  /** Soma do "Saldo do mês" das Fichas (o que sobrou depois da retirada), só dos sócios que entram no saldo. */
  saldoMes: number;
  total: number;
  /** Sócios fora do saldo de retirada (configuração da ficha) e o saldo do mês de cada um. */
  foraDoSaldo: { nome: string; saldoMes: number }[];
  /** Uma linha por sócio: cálculo = retirado − créditos + saldo do mês (ou só retirado − créditos se não entra). */
  porSocio: SocioFechamento[];
};
export type SocioFechamento = { ficha: Ficha; nome: string; saldoInicial: number; creditos: number; retirado: number; disponivel: number; ajuste: number; saldoMes: number; situacao: string; entra: boolean; calculo: number };

/** Retiradas dos sócios no período = (total retirado − total créditos) + soma do "Saldo do mês" das Fichas na
 *  competência, só dos sócios que entram no saldo de retirada (padrão: todos; Edgar Ribeiro não). Retirado e créditos
 *  somam todos os sócios. 1ª quinzena: só retiradas pagas e créditos com data até o dia 15; o fechamento gravado do
 *  próprio mês não substitui o cálculo. */
export function retiradasDoFechamento(d: { fichas: Ficha[]; lancamentos: LancamentoFicha[]; ajustes: AjusteMes[]; movimentos: Movimento[]; fechamentos: FechamentoFicha[]; saldosIniciais: SaldoInicialMes[] }, p: PeriodoFechamento): RetiradasFechamento {
  const parcial = p.tipo !== 'mes';
  const movs = (d.movimentos ?? []).filter(m => m.status !== 'rejeitado' && (!dataValida(m.dataPagamento) || pagoNoPeriodo(m, p)));
  const lanc = parcial ? (d.lancamentos ?? []).filter(l => String(l.competencia).slice(0, 7) !== p.mes || !dataValida(l.data) || dataValida(l.data) <= p.corte) : d.lancamentos;
  const fech = parcial ? (d.fechamentos ?? []).filter(f => String(f.competencia).slice(0, 7) !== p.mes) : d.fechamentos;
  const quadro = quadroDoMes(d.fichas ?? [], lanc ?? [], d.ajustes ?? [], movs, p.mes, fech ?? [], d.saldosIniciais ?? []);
  const retirado = cent(quadro.reduce((s, l) => s + l.retirado, 0));
  const creditos = cent(quadro.reduce((s, l) => s + l.creditos, 0));
  const entram = quadro.filter(l => entraNoSaldoDoFechamento(l.ficha));
  const saldoMes = cent(entram.reduce((s, l) => s + l.saldoMes, 0));
  const foraDoSaldo = quadro.filter(l => !entraNoSaldoDoFechamento(l.ficha)).map(l => ({ nome: l.ficha.nome, saldoMes: l.saldoMes }));
  const porSocio = quadro.map(l => {
    const entra = entraNoSaldoDoFechamento(l.ficha);
    return { ficha: l.ficha, nome: l.ficha.nome, saldoInicial: l.saldoInicial, creditos: l.creditos, retirado: l.retirado, disponivel: l.disponivel, ajuste: l.ajuste, saldoMes: l.saldoMes,
      situacao: l.situacao, entra, calculo: cent(l.retirado - l.creditos + (entra ? l.saldoMes : 0)) };
  });
  return { retirado, creditos, saldoMes, total: cent(retirado - creditos + saldoMes), foraDoSaldo, porSocio };
}

// ---------- Resultados ----------

export type LinhaResultadoEmpresa = { empresa: string; receita: number; despesa: number; resultado: number };

/** Receita × despesa × resultado por empresa (IBL NET e NET PARA separadas: o grupo de cada lançamento). */
export function resultadoPorEmpresa(receitas: { empresa: string; total: number }[], despesas: { empresa: string; total: number }[]): LinhaResultadoEmpresa[] {
  const nomes = [...new Set([...receitas.map(r => r.empresa), ...despesas.map(d => d.empresa)])].sort(compararEmpresas);
  return nomes.map(empresa => {
    const receita = receitas.find(r => r.empresa === empresa)?.total ?? 0;
    const despesa = despesas.find(d => d.empresa === empresa)?.total ?? 0;
    return { empresa, receita, despesa, resultado: cent(receita - despesa) };
  });
}

export type ResultadoDoMes = { receitas: number; despesas: number; lucroBruto: number; retiradas: number; saldoFinal: number };
export const resultadoDoMesFechamento = (receitas: number, despesas: number, retiradas: number): ResultadoDoMes => {
  const lucroBruto = cent(receitas - despesas);
  return { receitas, despesas, lucroBruto, retiradas, saldoFinal: cent(lucroBruto - retiradas) };
};

/** Demonstrativo sintético por classificação: receitas, cada classificação de despesa (ordem do Orçamento), totais. */
export function demonstrativoSintetico(receitas: number, grupos: GrupoOrcamento[], r: ResultadoDoMes): { rotulo: string; valor: number; destaque?: boolean }[] {
  return [
    { rotulo: 'RECEITAS', valor: receitas, destaque: true },
    ...grupos.filter(g => g.executado !== 0).map(g => ({ rotulo: g.grupo, valor: g.executado })),
    { rotulo: 'TOTAL DESPESAS', valor: r.despesas, destaque: true },
    { rotulo: 'LUCRO BRUTO', valor: r.lucroBruto, destaque: true },
    { rotulo: 'RETIRADAS DOS SÓCIOS', valor: r.retiradas },
    { rotulo: 'SALDO FINAL GERAL', valor: r.saldoFinal, destaque: true },
  ];
}

// ---------- Conferência ----------

export type Conferencia = { ok: boolean; resultados: number; execucao: number; analitico: number; diferenca: number; planosFora: { plano: string; valor: number }[] };

/** Despesa total de Resultados = total da Execução = total do Analítico. Planos fora da Execução: os das despesas que
 *  não aparecem nela; e os de "Sem grupo definido" (fora da estrutura do orçamento). */
export function conferirFechamento(despesas: any[], grupos: GrupoOrcamento[], analitico: any[]): Conferencia {
  const resultados = somaTotal(despesas);
  const execucao = totaisGerais(grupos).executado;
  const analiticoTotal = somaTotal(analitico);
  const naExecucao = new Set(grupos.filter(g => g.grupo !== GRUPO_FORA_DA_ESTRUTURA).flatMap(g => g.planos.map(pl => chavePlano(pl.plano))));
  const fora = new Map<string, { plano: string; valor: number }>();
  for (const m of despesas) {
    const plano = String(m?.planoContas ?? '').trim() || PLANO_VAZIO;
    const k = chavePlano(plano);
    if (naExecucao.has(k)) continue;
    const x = fora.get(k) ?? { plano, valor: 0 }; x.valor = cent(x.valor + valorLancamento(m)); fora.set(k, x);
  }
  const diferenca = cent(Math.max(Math.abs(resultados - execucao), Math.abs(resultados - analiticoTotal), Math.abs(execucao - analiticoTotal)));
  return { ok: diferenca < 0.005, resultados, execucao, analitico: analiticoTotal, diferenca, planosFora: [...fora.values()].sort((a, b) => b.valor - a.valor) };
}

// ---------- Comparativo mensal ----------

export const MESES_ROTULO = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'] as const;
export const mesesDoAno = (mes: string) => Array.from({ length: 12 }, (_, i) => `${mes.slice(0, 4)}-${String(i + 1).padStart(2, '0')}`);

export type ComparativoMensal = { meses: string[]; empresas: string[]; valores: Record<string, Record<string, number>>; totais: Record<string, number>;
  /** De onde veio cada mês: 'app' (lançamentos) ou 'historico' (tabela fechamento_historico, meses sem dados no app). */
  fontes: Record<string, 'app' | 'historico'> };

/** Tabela empresa × mês (jan–dez). Mês com dados no app: os totais por empresa calculados. Mês sem dados no app e
 *  anterior ao mês do fechamento: o histórico (total do grupo e, se houver, por empresa). Senão: fica de fora. */
export function comparativoMensal(mes: string, porMes: Record<string, { empresa: string; total: number }[] | undefined>, historico: Record<string, TotaisHistoricoMes> = {}): ComparativoMensal {
  const meses = mesesDoAno(mes);
  const valores: Record<string, Record<string, number>> = {};
  const totais: Record<string, number> = {};
  const fontes: Record<string, 'app' | 'historico'> = {};
  for (const m of meses) {
    if (porMes[m]) {
      for (const e of porMes[m] ?? []) (valores[e.empresa] ??= {})[m] = e.total;
      totais[m] = cent((porMes[m] ?? []).reduce((s, e) => s + e.total, 0)); fontes[m] = 'app';
    } else if (historico[m] && m < mes) {
      for (const e of historico[m]!.porEmpresa) (valores[e.empresa] ??= {})[m] = e.total;
      totais[m] = historico[m]!.total; fontes[m] = 'historico';
    }
  }
  return { meses, empresas: Object.keys(valores).sort(compararEmpresas), valores, totais, fontes };
}

// ---------- Nome do arquivo ----------
const MESES_EXTENSO = ['JANEIRO', 'FEVEREIRO', 'MARÇO', 'ABRIL', 'MAIO', 'JUNHO', 'JULHO', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO'] as const;
export const mesExtenso = (mes: string) => MESES_EXTENSO[Number(mes.slice(5, 7)) - 1] ?? mes;
/** "FECHAMENTO GERAL GRUPO IBL - NOVEMBRO 2026 - 1ª QUINZENA.xlsx" / "... - MÊS.xlsx". */
export const nomeArquivoFechamento = (p: { mes: string; tipo: TipoPeriodo; inicio?: string; fim?: string }) => {
  const faixa = p.tipo === 'quinzena' ? '1ª QUINZENA' : p.tipo === 'personalizado' ? `PERÍODO ${(p.inicio ?? `${p.mes}-01`).split('-').reverse().join('-')} A ${(p.fim ?? p.inicio ?? `${p.mes}-01`).split('-').reverse().join('-')}` : 'MÊS';
  return `FECHAMENTO GERAL GRUPO IBL - ${mesExtenso(p.mes)} ${p.mes.slice(0, 4)} - ${faixa}.xlsx`;
};

// ---------- Fechamento completo ----------

export type DadosFichas = Parameters<typeof retiradasDoFechamento>[0];
export type Fechamento = {
  periodo: PeriodoFechamento;
  receitas: ReceitasFechamento;
  despesas: any[]; despesasPorEmpresa: { empresa: string; total: number }[]; totalDespesas: number;
  porEmpresa: LinhaResultadoEmpresa[];
  retiradas: RetiradasFechamento;
  resultado: ResultadoDoMes;
  execucao: { grupos: GrupoOrcamento[]; totais: { orcado: number; executado: number } };
  sintetico: { rotulo: string; valor: number; destaque?: boolean }[];
  analitico: any[]; totalAnalitico: number;
  abertos: any[]; totalAbertos: number;
  conferencia: Conferencia;
  comparativoReceitas: ComparativoMensal; comparativoDespesas: ComparativoMensal;
  /** Guia Resumo saldos: ENTRADAS e SAÍDAS acumuladas até a competência. */
  resumoSaldos: ResumoSaldos;
};

/** Monta o fechamento do período. `anteriores`: lançamentos e base do abatimento dos meses anteriores do ano
 *  (comparativo; cada mês pela sua competência, mês completo). */
export function montarFechamento(e: {
  periodo: PeriodoFechamento; hoje: string; movimentos: any[]; base: any[]; tipos: TipoReceita[]; orcamento: LinhaOrcamento[]; fichas: DadosFichas;
  anteriores?: Record<string, { movimentos: any[]; base: any[] }>;
  /** Totais históricos (fechamento_historico) para os meses sem dados no app. */
  historico?: LinhaHistorico[];
  /** Linhas manuais do Resumo saldos (fechamento_resumo_linhas). Enquanto carregam, a guia mostra "carregando". */
  resumoManual?: LinhaResumo[];
}): Fechamento {
  const p = e.periodo;
  const receitas = receitasDoFechamento(e.movimentos, e.base, e.tipos, p);
  const despesas = despesasDoFechamento(e.movimentos, e.tipos, p);
  const despesasPorEmpresa = somaPorEmpresa(despesas);
  const totalDespesas = somaTotal(despesas);
  const retiradas = retiradasDoFechamento(e.fichas, p);
  const resultado = resultadoDoMesFechamento(receitas.total, totalDespesas, retiradas.total);
  const execucao = execucaoOrcamentaria(despesas, e.orcamento, p.mes);
  const analitico = analiticoDoFechamento(despesas, execucao.grupos);
  const abertos = despesasEmAberto(e.movimentos, e.tipos, p);
  const recPorMes: Record<string, { empresa: string; total: number }[] | undefined> = { [p.mes]: receitas.porEmpresa };
  const despPorMes: Record<string, { empresa: string; total: number }[] | undefined> = { [p.mes]: despesasPorEmpresa };
  // Resumo saldos: saldo final geral de cada competência desde 11/2026 (SALDO GRUPO / RET.SÓCIO) e o corte de pagamento de cada uma.
  const saldosFinais: Record<string, number> = { [p.mes]: resultado.saldoFinal };
  const cortes: Record<string, string> = { [p.mes]: p.corte };
  for (const [m, d] of Object.entries(e.anteriores ?? {})) {
    const pm = periodoFechamento(m, 'mes', e.hoje);
    const rec = receitasDoFechamento(d.movimentos, d.base, e.tipos, pm);
    const desp = despesasDoFechamento(d.movimentos, e.tipos, pm);
    recPorMes[m] = rec.porEmpresa;
    despPorMes[m] = somaPorEmpresa(desp);
    cortes[m] = pm.corte;
    if (m >= INICIO_AUTOMATICO && m < p.mes) saldosFinais[m] = resultadoDoMesFechamento(rec.total, somaTotal(desp), retiradasDoFechamento(e.fichas, pm).total).saldoFinal;
  }
  const resumoSaldos = montarResumoSaldos({
    mes: p.mes, manuais: e.resumoManual ?? [], saldosFinais, cortes,
    // Em andamento: o mês atual (ou posterior) e a 1ª quinzena escolhida → "(parcial)".
    parciais: Object.keys(saldosFinais).filter(m => m >= e.hoje.slice(0, 7) || (m === p.mes && p.tipo !== 'mes')),
    lancamentos: [...e.movimentos, ...Object.values(e.anteriores ?? {}).flatMap(d => d.movimentos)],
  });
  return {
    periodo: p, receitas, despesas, despesasPorEmpresa, totalDespesas,
    porEmpresa: resultadoPorEmpresa(receitas.porEmpresa, despesasPorEmpresa),
    retiradas, resultado, execucao, sintetico: demonstrativoSintetico(receitas.total, execucao.grupos, resultado),
    analitico, totalAnalitico: somaTotal(analitico), abertos, totalAbertos: somaTotal(abertos),
    conferencia: conferirFechamento(despesas, execucao.grupos, analitico),
    comparativoReceitas: comparativoMensal(p.mes, recPorMes, historicoPorMes(e.historico ?? [], 'receita')),
    comparativoDespesas: comparativoMensal(p.mes, despPorMes, historicoPorMes(e.historico ?? [], 'despesa')),
    resumoSaldos,
  };
}

// ---------- Excel (abas do modelo) ----------

type Cel = { v: string | number | null | undefined; e?: EstiloCelula; f?: string };
const br = (d: string) => (d ? d.split('-').reverse().join('/') : '');
const t = (v: string, e: EstiloCelula = 'texto'): Cel => ({ v, e });
const $ = (v: number | undefined, e: EstiloCelula = 'moeda'): Cel => ({ v: v ?? null, e });

export const tituloPeriodo = (p: PeriodoFechamento) => `${mesExtenso(p.mes)} ${p.mes.slice(0, 4)}${p.tipo === 'quinzena' ? ' - 1ª QUINZENA' : p.tipo === 'personalizado' ? ` - ${br(p.inicio)} A ${br(p.fim)}` : ''}`;

/** Rótulos dos blocos da Execução como no modelo (dois espaços em "DESPESAS  COM VEICULOS" e "OUTRAS DESPESAS  OPERACIONAIS"). */
const ROTULO_BLOCO_MODELO: Record<string, string> = { 'DESPESAS COM VEICULOS': 'DESPESAS  COM VEICULOS', 'OUTRAS DESPESAS OPERACIONAIS': 'OUTRAS DESPESAS  OPERACIONAIS' };
const rotuloBloco = (g: string) => ROTULO_BLOCO_MODELO[g] ?? g;
/** Ordem das empresas nos blocos 2.1 e 2.2 do modelo (alfabética), com IBL NET e NET PARA separadas. */
const alfabetica = <T extends { empresa: string }>(l: T[]): T[] => [...l].sort((a, b) => a.empresa.localeCompare(b.empresa, 'pt-BR'));

/** Planilha com posição fixa de células (linha, coluna 0 = A), como o modelo. */
class Folha {
  linhas: Cel[][] = []; mesclas: string[] = [];
  set(r: number, c: number, cel: Cel) { const l = (this.linhas[r - 1] ??= []); while (l.length < c) l.push(null as any); l[c] = cel; }
  faixa(r: number, texto: string, e: EstiloCelula = 'faixa') { this.set(r, 1, t(texto, e)); for (let c = 2; c <= 16; c++) this.set(r, c, { v: null, e }); this.mesclas.push(`B${r}:Q${r}`); }
  completa() { for (let i = 0; i < this.linhas.length; i++) this.linhas[i] = (this.linhas[i] ?? []).map(c => c ?? { v: null }); return this.linhas; }
}

/** Abas do arquivo, no layout do modelo FECHAMENTO GERAL GRUPO IBL: RESULTADOS FINANCEIROS GERAL (1. RECEITAS: 1.1 por
 *  filial e 1.2 comparativo mensal; 2. DESPESAS: 2.1 por filial, 2.2 comparativo mensal, 2.2 receita × despesa × saldo
 *  com o quadro LUCRO BRUTO / RET. SÓCIOS / SALDO GERAL e 2.3 demonstrativo sintético), EXECUÇÃO ORÇAMENTÁRIA GERAL,
 *  ANALITICO <MÊS> e DESPESAS EM ABERTO-<MÊS>. IBL NET e NET PARA ficam em linhas separadas. */
export function abasDoFechamento(f: Fechamento, conferencia?: ConferenciaApuracao): { nome: string; linhas: Cel[][]; larguras: number[]; mesclas?: string[]; paisagem?: boolean; graficos?: GraficoAba[]; ajustar?: number[] }[] {
  const p = f.periodo; const nomeMes = mesExtenso(p.mes); const ano = p.mes.slice(0, 4);
  // ---------- RESULTADOS FINANCEIROS GERAL ----------
  const R = new Folha();
  R.faixa(2, `GRUPO IBL - RESULTADOS FINANCEIROS - ${tituloPeriodo(p)}`);
  R.faixa(3, '1.  RECEITAS ');
  R.set(4, 1, t('GERAL ', 'negrito12')); R.set(4, 2, $(f.receitas.total, 'moedaNegrito12'));
  R.faixa(6, '1.1 RECEITAS POR FILIAL '); R.faixa(7, '', 'normal');
  // Gráficos nativos (apontam para as células desta aba): colunas ao lado de cada bloco, a partir da coluna D; pizzas
  // MARGENS FINANCEIRAS e PERCENTUAL DE LUCROS abaixo do comparativo receita × despesa × saldo.
  const G: GraficoAba[] = [];
  const ALTURA = 17; // linhas ocupadas por um gráfico
  const COR_RECEITA = '4472C4'; const COR_DESPESA = 'ED7D31';
  /** Gráfico de colunas de B{l1}:B{l2} × C{l1}:C{l2}, do topo `topo` (linha 1-based); devolve a última linha ocupada. */
  const colunas = (titulo: string, l1: number, l2: number, topo: number, cor: string) => {
    if (l2 >= l1) G.push({ tipo: 'colunas', titulo, nomeSerie: titulo, categorias: `B${l1}:B${l2}`, valores: `C${l1}:C${l2}`, de: { col: 3, lin: topo - 1 }, ate: { col: 10, lin: topo - 1 + ALTURA }, cor });
    return topo + ALTURA;
  };
  R.set(8, 1, t('CIDADES ', 'textoCentro')); R.set(8, 2, t('RECEITA ', 'textoCentro'));
  let r = 9;
  for (const e of f.receitas.porEmpresa) { R.set(r, 1, t(e.empresa)); R.set(r, 2, $(e.total)); r++; }
  R.set(r, 1, t('TOTAL ', 'textoCentro')); R.set(r, 2, $(f.receitas.total, 'moedaNegrito12'));
  let fim = colunas('RECEITA POR FILIAL', 9, r - 1, 6, COR_RECEITA);
  r = Math.max(r + 5, fim + 2);
  R.faixa(r, '1.2 COMPARATIVO MENSAL '); r++;
  R.set(r, 1, t('MÊS', 'negrito12')); R.set(r, 2, t('R$', 'negrito12')); r++;
  let ini = r;
  for (const m of f.comparativoReceitas.meses) { R.set(r, 1, t(`RECEITA ${mesExtenso(m)} ${ano}`)); R.set(r, 2, $(f.comparativoReceitas.totais[m] ?? 0)); r++; }
  fim = colunas(`RECEITA MENSAL ${ano}`, ini, r - 1, ini - 1, COR_RECEITA);
  r = Math.max(r + 1, fim + 2);
  R.faixa(r, '2. DESPESAS REALIZADAS NO PERÍODO '); r++;
  R.set(r, 1, t('GERAL ', 'negrito12')); R.set(r, 2, $(f.totalDespesas, 'moedaNegrito12')); r += 2;
  R.faixa(r, '2.1 DESPESAS POR  FILIAL '); r += 2;
  R.set(r, 1, t('GRUPO FINANCEIRO ', 'textoCentro')); R.set(r, 2, t('DESPESAS REALIZADA', 'textoCentro')); r++;
  ini = r;
  for (const e of alfabetica(f.despesasPorEmpresa)) { R.set(r, 1, t(e.empresa)); R.set(r, 2, $(e.total)); r++; }
  R.set(r, 1, t('TOTAL ', 'textoCentro')); R.set(r, 2, $(f.totalDespesas, 'moedaNegrito12'));
  fim = colunas('DESPESA POR FILIAL', ini, r - 1, ini - 1, COR_DESPESA);
  r = Math.max(r + 6, fim + 2);
  R.faixa(r, '2.2 COMPARATIVO MENSAL '); r++;
  R.set(r, 1, t('MÊS', 'negrito12')); R.set(r, 2, t('R$', 'negrito12')); r++;
  ini = r;
  for (const m of f.comparativoDespesas.meses) { R.set(r, 1, t(`DESPESA ${mesExtenso(m)} ${ano}`)); R.set(r, 2, $(f.comparativoDespesas.totais[m] ?? 0)); r++; }
  fim = colunas(`DESPESA MENSAL ${ano}`, ini, r - 1, ini - 1, COR_DESPESA);
  r = Math.max(r + 1, fim + 2);
  R.faixa(r, '2.2 COMPARATIVO DE RECEITA X DESPESAS X SALDO '); r++;
  R.faixa(r, '', 'normal'); r++;
  const cab = r;
  R.set(r, 1, t('FILIAL ', 'textoCentro')); R.set(r, 2, t('RECEITA ', 'textoCentro')); R.set(r, 3, t('DESPESA REALIZADA ', 'textoCentro'));
  R.set(r, 4, t('LUCRO BRUTO ', 'textoCentro')); R.set(r, 5, { v: null, e: 'textoCentro' }); R.set(r, 6, { v: null, e: 'textoCentro' }); R.mesclas.push(`E${r}:G${r}`);
  r++;
  const linhaDaEmpresa: { empresa: string; linha: number; resultado: number }[] = [];
  for (const l of alfabetica(f.porEmpresa)) {
    R.set(r, 1, t(l.empresa)); R.set(r, 2, $(l.receita)); R.set(r, 3, $(l.despesa));
    R.set(r, 4, $(l.resultado, 'moedaVermelho')); R.set(r, 5, { v: null, e: 'moedaVermelho' }); R.set(r, 6, { v: null, e: 'moedaVermelho' }); R.mesclas.push(`E${r}:G${r}`);
    linhaDaEmpresa.push({ empresa: l.empresa, linha: r, resultado: l.resultado }); r++;
  }
  const linhaTotal = r;
  R.set(r, 1, t('TOTAL', 'textoCentro')); R.set(r, 2, $(f.resultado.receitas, 'moedaNegrito12')); R.set(r, 3, $(f.resultado.despesas, 'moedaNegrito12'));
  R.set(r, 4, $(f.resultado.lucroBruto, 'moedaNegrito12')); R.set(r, 5, { v: null, e: 'moedaNegrito12' }); R.set(r, 6, { v: null, e: 'moedaNegrito12' }); R.mesclas.push(`E${r}:G${r}`);
  // Quadro LUCRO BRUTO / RET. SÓCIOS / SALDO GERAL (I:K, ao lado do comparativo).
  const quadro: [Cel, EstiloCelula][] = [
    [t('LUCRO BRUTO ', 'verdeClaro'), 'verdeClaro'], [$(f.resultado.lucroBruto, 'moedaVerdeClaro'), 'moedaVerdeClaro'],
    [t('RET. SÓCIOS ', 'laranja'), 'laranja'], [$(f.resultado.retiradas, 'moedaLaranja'), 'moedaLaranja'],
    [t('SALDO GERAL', 'vermelho'), 'vermelho'], [$(f.resultado.saldoFinal, 'moedaVermelho'), 'moedaVermelho'],
  ];
  quadro.forEach(([cel, e], i) => { const rr = cab + i; R.set(rr, 8, cel); R.set(rr, 9, { v: null, e }); R.set(rr, 10, { v: null, e }); R.mesclas.push(`I${rr}:K${rr}`); });
  // Pizzas abaixo do comparativo. Dados em M:N, por fórmula ligada às células da tabela (editar a tabela atualiza tudo).
  const topoPizza = linhaTotal + 2;
  R.set(topoPizza, 12, t('MARGENS FINANCEIRAS', 'negrito')); R.set(topoPizza, 13, t('R$', 'negrito'));
  R.set(topoPizza + 1, 12, t('TOTAL DE DESPESAS')); R.set(topoPizza + 1, 13, { v: f.resultado.despesas, e: 'moeda', f: `D${linhaTotal}` });
  // Lucro bruto negativo não vira fatia: MAX(0; lucro) e a nota abaixo do gráfico.
  R.set(topoPizza + 2, 12, t('LUCRO BRUTO')); R.set(topoPizza + 2, 13, { v: Math.max(0, f.resultado.lucroBruto), e: 'moeda', f: `MAX(0,E${linhaTotal})` });
  G.push({ tipo: 'pizza', titulo: 'MARGENS FINANCEIRAS', categorias: `M${topoPizza + 1}:M${topoPizza + 2}`, valores: `N${topoPizza + 1}:N${topoPizza + 2}`, de: { col: 1, lin: topoPizza - 1 }, ate: { col: 3, lin: topoPizza - 1 + ALTURA + 2 } });
  const positivas = linhaDaEmpresa.filter(x => x.resultado > 0);
  const negativas = linhaDaEmpresa.filter(x => x.resultado < 0);
  const topoLucros = topoPizza + 4;
  R.set(topoLucros, 12, t('PERCENTUAL DE LUCROS', 'negrito')); R.set(topoLucros, 13, t('LUCRO BRUTO', 'negrito'));
  positivas.forEach((x, i) => { R.set(topoLucros + 1 + i, 12, { v: x.empresa, e: 'texto', f: `B${x.linha}` }); R.set(topoLucros + 1 + i, 13, { v: x.resultado, e: 'moeda', f: `E${x.linha}` }); });
  const fimPizzas = topoPizza + ALTURA + 2;
  if (positivas.length) G.push({ tipo: 'pizza', titulo: 'PERCENTUAL DE LUCROS', categorias: `M${topoLucros + 1}:M${topoLucros + positivas.length}`, valores: `N${topoLucros + 1}:N${topoLucros + positivas.length}`, de: { col: 3, lin: topoPizza - 1 }, ate: { col: 11, lin: fimPizzas - 1 } });
  else R.set(topoPizza, 3, t('PERCENTUAL DE LUCROS: nenhuma empresa com lucro bruto positivo', 'negrito'));
  if (f.resultado.lucroBruto < 0) { R.set(fimPizzas + 1, 1, t('Lucro bruto do grupo negativo (fora do gráfico):', 'negrito')); R.set(fimPizzas + 2, 1, t('LUCRO BRUTO')); R.set(fimPizzas + 2, 2, { v: f.resultado.lucroBruto, e: 'moedaVermelho', f: `E${linhaTotal}` }); }
  // Empresas com lucro bruto negativo ficam fora da pizza: listadas abaixo dela.
  if (negativas.length) {
    R.set(fimPizzas + 1, 3, t('Fora do gráfico (lucro bruto negativo):', 'negrito'));
    negativas.forEach((x, i) => { R.set(fimPizzas + 2 + i, 3, t(x.empresa)); R.set(fimPizzas + 2 + i, 4, { v: x.resultado, e: 'moedaVermelho', f: `E${x.linha}` }); });
  }
  r = Math.max(linhaTotal + 24, fimPizzas + 3 + negativas.length, topoLucros + positivas.length + 2);
  R.faixa(r, '2.3 DEMONSTRATIVO SINTETICO DA DESPESA - GERAL'); r += 2;
  R.set(r, 1, t('CLASSIFICAÇÃO DAS DESPESAS ', 'faixaTexto')); R.set(r, 2, t('VALOR', 'faixaTexto'));
  const cab23 = r; r++;
  const blocos = f.execucao.grupos.filter(g => g.grupo !== GRUPO_FORA_DA_ESTRUTURA);
  blocos.forEach((g, i) => { R.set(r, 1, t(rotuloBloco(g.grupo), i % 2 ? 'faixaTexto' : 'texto')); R.set(r, 2, $(g.executado)); r++; });
  const fora = f.execucao.grupos.find(g => g.grupo === GRUPO_FORA_DA_ESTRUTURA);
  if (fora && fora.executado) { R.set(r, 1, t('FORA DOS BLOCOS (conferir)')); R.set(r, 2, $(fora.executado)); r++; }
  R.set(r, 1, t('TOTAL ', 'negrito12')); R.set(r, 2, $(f.execucao.totais.executado, 'moedaNegrito12'));
  colunas('DESPESA POR CLASSIFICAÇÃO', cab23 + 1, r - 1, cab23, COR_DESPESA);
  // ---------- EXECUÇÃO ORÇAMENTÁRIA GERAL ----------
  const E = new Folha();
  E.set(1, 0, t(`GRUPO IBL - EXECUÇÃO ORÇAMENTÁRIA - ${tituloPeriodo(p)}`, 'titulo18')); E.set(1, 1, { v: null, e: 'titulo18' });
  E.set(2, 0, { v: null, e: 'titulo18' }); E.set(2, 1, { v: null, e: 'titulo18' }); E.mesclas.push('A1:B2');
  E.set(3, 0, t('CUSTOS E DESPESAS - REALIZADO ', 'grupo')); E.set(3, 1, $(f.execucao.totais.executado, 'moedaGrupo'));
  E.set(5, 1, t('FECHAMENTO', 'textoCentro')); E.set(5, 3, t('ORÇADO', 'textoCentro')); E.set(5, 4, t('% REALIZADO', 'textoCentro'));
  let er = 6;
  const pct = (e: number, o?: number): Cel => { const v = percentual(e, o); return { v: v === undefined ? '—' : `${v.toFixed(2).replace('.', ',')}%`, e: 'texto' }; };
  for (const g of f.execucao.grupos) {
    E.set(er, 0, t(g.grupo === GRUPO_FORA_DA_ESTRUTURA ? 'FORA DOS BLOCOS (conferir)' : rotuloBloco(g.grupo), 'grupo')); E.set(er, 1, $(g.executado, 'moedaGrupo'));
    E.set(er, 3, $(g.orcado, 'moedaGrupo')); E.set(er, 4, pct(g.executado, g.orcado)); er++;
    for (const pl of g.planos) { E.set(er, 0, t(pl.plano, 'normal')); E.set(er, 1, $(pl.executado, 'moedaNegrito')); E.set(er, 3, $(pl.orcado)); E.set(er, 4, pct(pl.executado, pl.orcado)); er++; }
  }
  er++;
  E.set(er, 1, t('TOTAL PAGAS', 'totalVerde')); er++;
  E.set(er, 1, $(f.execucao.totais.executado, 'moedaTotalVerde')); E.set(er, 3, $(f.execucao.totais.orcado, 'moedaTotalVerde'));
  // ---------- ANALITICO <MÊS> ----------
  const A = new Folha();
  COLUNAS_ANALITICO_FECHAMENTO.forEach((c, i) => A.set(1, i, t(c === 'Empresa' ? 'EMPRESA' : c, i === 0 ? 'textoCentro' : 'normal')));
  A.set(1, 10, $(f.totalAnalitico, 'moedaSimples'));
  f.analitico.forEach((m, i) => {
    const l = linhaAnalitico(m);
    l.forEach((v, j) => A.set(i + 2, j, j === 0 || j === 8 ? { v: dataExcel(String(v)), e: 'data' } : j === 7 ? $(Number(v), 'moedaSimples') : { v: String(v) }));
  });
  // ---------- DESPESAS EM ABERTO-<MÊS> ----------
  const D = new Folha();
  ['Data De Vencimento', 'Classificação', 'Plano de Contas', 'Item', 'Filial', 'Valor', 'Status'].forEach((c, i) => D.set(1, i, t(c, 'negrito')));
  D.set(1, 8, t('TOTAL ', 'negrito12')); D.set(1, 9, $(f.totalAbertos));
  f.abertos.forEach((m, i) => {
    const l = linhaAberto(m);
    D.set(i + 2, 0, { v: dataExcel(String(l[0])), e: 'data' }); D.set(i + 2, 1, { v: String(l[1]) }); D.set(i + 2, 2, { v: String(l[2]) }); D.set(i + 2, 3, { v: String(l[3]) });
    D.set(i + 2, 4, { v: String(l[4]) }); D.set(i + 2, 5, $(Number(l[5]))); D.set(i + 2, 6, { v: String(l[6]) });
  });
  // ---------- RESUMO SALDOS ----------
  const S = new Folha();
  const rs = f.resumoSaldos;
  ['RECEITA', null, null].forEach((v, i) => S.set(1, i, { v, e: 'totalVerde' })); S.mesclas.push('A1:C1');
  ['DESPESA', null, null].forEach((v, i) => S.set(1, 4 + i, { v, e: 'cabecalhoDespesa' })); S.mesclas.push('E1:G1');
  ['MÊS', 'PLANO DE CONTAS', 'VALOR'].forEach((v, i) => { S.set(2, i, t(v, 'textoCentro')); S.set(2, 4 + i, t(v, 'textoCentro')); });
  const mesCel = (comp: string): Cel => ({ v: dataExcel(`${comp}-01`), e: 'mesAno' });
  rs.entradas.forEach((l, i) => { S.set(3 + i, 0, mesCel(l.competencia)); S.set(3 + i, 1, t(l.descricao)); S.set(3 + i, 2, $(l.valor)); });
  rs.saidas.forEach((l, i) => { S.set(3 + i, 4, mesCel(l.competencia)); S.set(3 + i, 5, t(l.descricao)); S.set(3 + i, 6, $(l.valor)); });
  const rt = 3 + Math.max(rs.entradas.length, rs.saidas.length);
  S.set(rt, 0, t('TOTAL RECEITA', 'totalReceita')); S.set(rt, 1, { v: null, e: 'totalReceita' }); S.mesclas.push(`A${rt}:B${rt}`); S.set(rt, 2, $(rs.totalEntradas, 'moedaTotalReceita'));
  S.set(rt, 4, t('TOTAL DESPESA', 'totalDespesa')); S.set(rt, 5, { v: null, e: 'totalDespesa' }); S.mesclas.push(`E${rt}:F${rt}`); S.set(rt, 6, $(rs.totalSaidas, 'moedaTotalDespesa'));
  S.set(rt + 2, 0, t('SALDO ACUMULADO CAIXA', 'saldoCaixa')); S.set(rt + 2, 1, { v: null, e: 'saldoCaixa' }); S.mesclas.push(`A${rt + 2}:B${rt + 2}`); S.set(rt + 2, 2, $(rs.saldo, 'moedaSaldoCaixa'));
  // Conferência com a Apuração de Saldos (mesma competência), abaixo do saldo acumulado.
  if (conferencia) {
    let rc = rt + 4;
    const linha = (rotulo: string, valor: Cel, e: EstiloCelula = 'texto') => { S.set(rc, 0, t(rotulo, e)); S.set(rc, 1, { v: null, e }); S.mesclas.push(`A${rc}:B${rc}`); S.set(rc, 2, valor); rc++; };
    S.set(rc, 0, t(`CONFERÊNCIA COM A APURAÇÃO DE SALDOS — COMPETÊNCIA ${p.mes.slice(5, 7)}/${p.mes.slice(0, 4)}`, 'negrito')); rc++;
    if (conferencia.quinzena) { S.set(rc, 0, t('1ª quinzena: a Apuração de Saldos é mensal; comparação válida no mês completo (valores da Apuração do mês até a data).')); rc++; }
    linha('Saldo acumulado caixa (Fechamento)', $(conferencia.saldoFechamento));
    linha('Resultado do mês — total do grupo (Apuração de Saldos)', $(conferencia.resultadoApuracao));
    linha('Diferença (Apuração − Fechamento)', $(conferencia.diferenca, 'moedaNegrito'), 'negrito');
    linha('Diferença sobre as receitas do mês', t(conferencia.percentual === null ? '—' : `${conferencia.percentual.toFixed(2).replace('.', ',')}%`));
    linha(`Situação (tolerância R$ ${conferencia.tolerancia.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`, t(ROTULO_SITUACAO[conferencia.situacao], 'negrito'), 'negrito');
    rc++;
    S.set(rc, 0, t('Resultado do mês por empresa (Apuração de Saldos)', 'negrito')); rc++;
    for (const x of conferencia.porEmpresa) linha(x.empresa, $(x.resultado));
  }
  return [
    { nome: 'RESULTADOS FINANCEIROS GERAL', linhas: R.completa(), mesclas: R.mesclas, larguras: [8.7, 30, 18, 22, 11.7, 8.7, 8.7, 8.7, 8.7, 8.7, 25, 8.7, 24, 16, 8.7, 8.7, 28.9], paisagem: true, graficos: G, ajustar: [1, 2, 3, 4, 12, 13] },
    { nome: 'EXECUÇÃO ORÇAMENTÁRIA GERAL', linhas: E.completa(), mesclas: E.mesclas, larguras: [42.4, 18, 10.7, 18, 14.9], ajustar: [0, 1, 3] },
    { nome: `ANALITICO ${nomeMes}`, linhas: A.completa(), larguras: [20.4, 29.3, 32.9, 35, 21.2, 28, 28.4, 14.9, 20.4, 19.7, 17.8], paisagem: true },
    { nome: `DESPESAS EM ABERTO-${nomeMes}`, linhas: D.completa(), larguras: [20.1, 28, 28, 49.8, 29.7, 15, 12, 8.7, 15.6, 15.6], paisagem: true },
    { nome: 'RESUMO SALDOS', linhas: S.completa(), mesclas: S.mesclas, larguras: [10.7, 40, 17.9, 3, 10.7, 40, 17.9], paisagem: true, ajustar: [1, 2, 5, 6] },
  ];
}
