// Resumo de UM mês calculado no servidor (função SQL resumo_mes_movimentos) ou, enquanto ela não existir, aqui a
// partir das colunas mínimas dos lançamentos. O navegador recebe totais por dia/conta (algumas centenas de linhas),
// não os milhares de lançamentos do mês. Calendário, Comparativo e Visão Geral usam só este resumo; a lista de
// lançamentos de um dia é buscada à parte, só quando o dia é aberto.
//
// Mesmas regras do resto do app (manter em sincronia com sql/2026-11-03_resumo_mes.sql):
//   mês do lançamento: competência (coluna Competencia; vazia → mês do pagamento) ou mês da data de referência
//   dia: data de referência (pagamento → vencimento → lançamento, ou lançamento → pagamento → vencimento)
//   entrada = classificação contém RECEITA ou REPASSES ( C ); sem classificação não entra nas somas
//   valor COM sinal (estornos negativos reduzem o total da sua classificação)
import { ehPlanoAporte, ehTransferenciaDoGrupo } from './transferencias-grupo';
import type { Movimento, DiaCalendario, StatusConciliacao } from './types';
import { dataDeReferencia, transferenciasInternas, type DataReferencia } from './calendar-utils';
import { competenciaDe, ehReceita, sentidoDoLancamento, temSentidoDoExtrato, valorLancamento } from './utils';
import { linhasDePlanos, pagoEmOutroMes, SEM_PLANO } from './comparativo';
import type { CriterioPeriodo } from './periodo';
/** Cliente do banco (o do app); as cargas o recebem de quem já o importou, ou importam sob demanda. */
type ClienteBanco = { from: (tabela: string) => any };
import { abatimentosDoMes, ehOutrasReceitas, ehPlanoDepositos, ehPlanoForaDasReceitas, ehRetorno } from './abatimento-retorno';

export type ChaveConta = { banco: string; empresaNome: string; filial: string };
/** Totais de um dia (data de referência) para uma conta/empresa/filial. */
export type GrupoDia = ChaveConta & {
  dia: string; receitas: number; despesas: number;
  qtd: number; conciliados: number; divergentes: number; pendentes: number; outroMes: number;
  /** Parte do dia SEM data de pagamento (em aberto). No modo "Pagamento" do Calendário não entra nas somas. */
  receitasAbertas?: number; despesasAbertas?: number; qtdAbertos?: number;
  /** Em aberto que já estão com status conciliado (ex.: "conciliado sem banco" sem data). Só no cálculo local. */
  conciliadosAbertos?: number;
};
/** Totais do mês por classificação e plano de contas, para uma conta/empresa/filial. */
export type GrupoClasse = ChaveConta & { receita: boolean; classificacao: string; plano: string; total: number; qtd: number; outroMes: number };
/** Repasse (C ou D) que pode formar par de transferência entre contas (há C e D com o mesmo dia e valor no mês). */
export type CandidatoTransferencia = ChaveConta & { id: string; dia: string; sentido: 'C' | 'D'; valor: number; classificacao: string; plano: string; pago?: boolean };
/** Despesas em aberto (sem pagamento, não conciliadas, não extrato) por vencimento: alertas da Visão Geral. */
export type DespesaAberta = ChaveConta & { vencimento: string; total: number; qtd: number };

export type ResumoMes = {
  mes: string; criterio: CriterioPeriodo; referencia: DataReferencia;
  dias: GrupoDia[]; classes: GrupoClasse[]; candidatos: CandidatoTransferencia[]; abertas: DespesaAberta[];
  /** O resumo separa o que está em aberto (sem data de pagamento). Falso: função SQL antiga, sem esses campos. */
  separaAbertos?: boolean;
  /** Visão Geral: total abatido do Retorno por depósitos via boleto (só visualização). */
  abatimentoRetorno?: number;
};

/** Tem data de pagamento válida (AAAA-MM-DD). */
export const temPagamento = (m: Partial<Movimento>) => /^\d{4}-\d{2}-\d{2}/.test(String(m?.dataPagamento ?? ''));

const cent = (v: number) => Math.round(v * 100) / 100;
const chaveConta = (m: Partial<Movimento>): ChaveConta => ({ banco: m.banco ?? '', empresaNome: m.empresaNome || (m as any).empresa || '', filial: m.filial ?? '' });
const k = (c: ChaveConta, ...resto: unknown[]) => [c.banco, c.empresaNome, c.filial, ...resto].join('\u0001');

export function sentidoRepasse(classificacao?: string): 'C' | 'D' | null {
  const c = String(classificacao ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z]+/g, ' ').trim();
  return c === 'REPASSES C' ? 'C' : c === 'REPASSES D' ? 'D' : null;
}

/** Colunas mínimas lidas quando a função SQL ainda não existe (sem item, forma de pagamento etc.). */
export const COLUNAS_RESUMO = 'id, banco:dados->>banco, empresaNome:dados->>empresaNome, empresa:dados->>empresa, filial:dados->>filial, classificacao:dados->>classificacao, planoContas:dados->>planoContas, valor:dados->>valor, dataPagamento:dados->>dataPagamento, dataVencimento:dados->>dataVencimento, dataLancamento:dados->>dataLancamento, competencia:dados->>competencia, status:dados->>status, origem:dados->>origem, situacaoPagamento:dados->>situacaoPagamento';

/** Lançamento com situação de pagamento "Cancelada" (Contas a Pagar) ou rejeitado, pago ou não: fora de todos os totais do resumo.
 *  A função do banco resumo_mes_movimentos exclui todas as canceladas; resumirMes (cálculo local) aplica a mesma regra.
 *  Como o resumo já vem sem elas, os descontos (transferências, lançamentos sem pagamento) também não as descontam de
 *  novo. */
export const canceladaForaDosTotais = (m: Partial<Movimento>) =>
  !!m && (String((m as any).situacaoPagamento ?? '').trim().toLowerCase() === 'cancelada' || m.status === 'rejeitado'); // rejeitado também (mesma regra no banco)

/** Calcula o resumo do mês a partir dos lançamentos (mesma saída da função SQL). */
export function resumirMes(movimentos: Partial<Movimento>[], mes: string, criterio: CriterioPeriodo, referencia: DataReferencia): ResumoMes {
  const dias = new Map<string, GrupoDia>();
  const classes = new Map<string, GrupoClasse>();
  const abertas = new Map<string, DespesaAberta>();
  const repasses: CandidatoTransferencia[] = [];
  for (const m of movimentos ?? []) {
    if (!m || canceladaForaDosTotais(m)) continue; // mesma regra da função do banco: cancelada (paga ou não) fica fora
    const mesDoLanc = criterio === 'competencia' ? competenciaDe(m) : dataDeReferencia(m, criterio).slice(0, 7);
    if (mesDoLanc !== mes) continue;
    const conta = chaveConta(m);
    const dia = dataDeReferencia(m, referencia);
    const valor = valorLancamento(m);
    const temClasse = Boolean(m.classificacao);
    const entrada = sentidoDoLancamento(m) === 'entrada'; // extrato: pela coluna de fluxo (C1)
    const outro = pagoEmOutroMes(m);
    const kd = k(conta, dia);
    const g = dias.get(kd) ?? { ...conta, dia, receitas: 0, despesas: 0, qtd: 0, conciliados: 0, divergentes: 0, pendentes: 0, outroMes: 0, receitasAbertas: 0, despesasAbertas: 0, qtdAbertos: 0, conciliadosAbertos: 0 };
    const pago = temPagamento(m);
    // Totais por dia: com classificação, e a linha do extrato com ENTRADA/SAÍDA mesmo sem classificação (C2).
    const noTotal = temClasse || temSentidoDoExtrato(m);
    if (noTotal) { if (entrada) g.receitas += valor; else g.despesas += valor; }
    if (!pago) { if (temClasse) { if (entrada) g.receitasAbertas! += valor; else g.despesasAbertas! += valor; } g.qtdAbertos!++; if (m.status === 'conciliado') g.conciliadosAbertos!++; }
    g.qtd++;
    if (m.status === 'conciliado') g.conciliados++;
    if (m.status === 'divergente') g.divergentes++;
    if (m.status === 'pendente') g.pendentes++;
    if (outro) g.outroMes++;
    dias.set(kd, g);
    if (temClasse) {
      const classificacao = (m.classificacao ?? '').trim();
      const plano = (m.planoContas ?? '').trim();
      const kc = k(conta, entrada, classificacao, plano);
      const c = classes.get(kc) ?? { ...conta, receita: entrada, classificacao, plano, total: 0, qtd: 0, outroMes: 0 };
      c.total += valor; c.qtd++; if (outro) c.outroMes++;
      classes.set(kc, c);
      const sentido = sentidoRepasse(m.classificacao);
      if (sentido && dia) repasses.push({ ...conta, id: String(m.id), dia, sentido, valor, classificacao, plano, pago });
      // Despesa em aberto (alertas Vencidos / Vence hoje / Próximos 7 dias). Canceladas já ficaram fora acima.
      if (!entrada && m.status !== 'conciliado' && m.origem !== 'extrato' && !m.dataPagamento) {
        const vencimento = (m.dataVencimento ?? '').slice(0, 10);
        const ka = k(conta, vencimento);
        const a = abertas.get(ka) ?? { ...conta, vencimento, total: 0, qtd: 0 };
        a.total += valor; a.qtd++;
        abertas.set(ka, a);
      }
    }
  }
  // Só os repasses com par possível (C e D no mesmo dia e mesmo valor absoluto) vão para o navegador.
  const lados = new Map<string, Set<'C' | 'D'>>();
  for (const r of repasses) { const kk = `${r.dia}|${Math.round(Math.abs(r.valor) * 100)}`; const s = lados.get(kk) ?? new Set(); s.add(r.sentido); lados.set(kk, s); }
  const candidatos = repasses.filter(r => lados.get(`${r.dia}|${Math.round(Math.abs(r.valor) * 100)}`)!.size === 2).sort((a, b) => a.id.localeCompare(b.id));
  const arred = <T extends { [x: string]: any }>(l: T[], campos: (keyof T)[]) => l.map(x => { const y = { ...x }; for (const c of campos) (y as any)[c] = cent(y[c]); return y; });
  return {
    mes, criterio, referencia,
    dias: arred([...dias.values()], ['receitas', 'despesas', 'receitasAbertas', 'despesasAbertas']).sort((a, b) => a.dia.localeCompare(b.dia) || a.banco.localeCompare(b.banco)),
    classes: arred([...classes.values()], ['total']),
    candidatos,
    abertas: arred([...abertas.values()], ['total']),
    separaAbertos: true,
  };
}

/** Resumo sem as transferências entre contas do grupo: tira as classes de transferência e desconta dos dias e das
 *  despesas em aberto a contribuição dos lançamentos de transferência do mês (mesma conta, dia e vencimento). */
export function resumoSemTransferencias(resumo: ResumoMes | null | undefined, transferencias: Partial<Movimento>[]): ResumoMes | undefined {
  if (!resumo) return undefined;
  const contrib = resumirMes((transferencias ?? []).filter(ehTransferenciaDoGrupo), resumo.mes, resumo.criterio, resumo.referencia);
  const diasT = new Map(contrib.dias.map(d => [k(d, d.dia), d]));
  const abertasT = new Map(contrib.abertas.map(a => [k(a, a.vencimento), a]));
  const menos = (a: number | undefined, b: number | undefined) => cent(Math.max(0, (a ?? 0) - (b ?? 0)));
  const dias = resumo.dias.map(g => {
    const t = diasT.get(k(g, g.dia));
    if (!t) return g;
    return { ...g, receitas: menos(g.receitas, t.receitas), despesas: menos(g.despesas, t.despesas), qtd: Math.max(0, g.qtd - t.qtd),
      conciliados: Math.max(0, g.conciliados - t.conciliados), divergentes: Math.max(0, g.divergentes - t.divergentes), pendentes: Math.max(0, g.pendentes - t.pendentes),
      outroMes: Math.max(0, g.outroMes - t.outroMes), receitasAbertas: menos(g.receitasAbertas, t.receitasAbertas), despesasAbertas: menos(g.despesasAbertas, t.despesasAbertas),
      qtdAbertos: Math.max(0, (g.qtdAbertos ?? 0) - (t.qtdAbertos ?? 0)) };
  }).filter(g => g.qtd > 0 || g.receitas !== 0 || g.despesas !== 0);
  const abertas = resumo.abertas.map(a => { const t = abertasT.get(k(a, a.vencimento)); return t ? { ...a, total: menos(a.total, t.total), qtd: Math.max(0, a.qtd - t.qtd) } : a; }).filter(a => a.qtd > 0);
  return { ...resumo, dias, abertas, classes: resumo.classes.filter(c => !ehTransferenciaDoGrupo({ classificacao: c.classificacao, planoContas: c.plano })), candidatos: [] };
}

/** Classificação que começa com "REPASSES" (transferência entre contas do grupo): nunca é receita nem despesa. */
export const ehClassificacaoRepasse = (classificacao?: string | null) => /^REPASSES/.test(String(classificacao ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim());

/** Totais de receitas e despesas da Visão Geral (visão Caixa): só lançamentos PAGOS e sem REPASSES. Tira das classes a
 *  contribuição dos lançamentos sem data de pagamento do mês (`emAberto`) e as classes REPASSES/sem classificação.
 *  Os dias ficam com receitas/despesas sem a parte em aberto. Alertas (despesas em aberto) não mudam. */
export function resumoSoPagos(resumo: ResumoMes | null | undefined, emAberto: Partial<Movimento>[]): ResumoMes | undefined {
  if (!resumo) return undefined;
  const contrib = resumirMes((emAberto ?? []).filter(m => !temPagamento(m)), resumo.mes, resumo.criterio, resumo.referencia);
  const classesT = new Map(contrib.classes.map(c => [k(c, c.receita, c.classificacao, c.plano), c]));
  const classes = resumo.classes
    .filter(c => String(c.classificacao ?? '').trim() && !ehClassificacaoRepasse(c.classificacao))
    .map(c => { const t = classesT.get(k(c, c.receita, c.classificacao, c.plano)); return t ? { ...c, total: cent(Math.max(0, c.total - t.total)), qtd: Math.max(0, c.qtd - t.qtd) } : c; })
    .filter(c => c.qtd > 0 || Math.abs(c.total) >= 0.005);
  const dias = resumo.dias.map(g => ({ ...g, receitas: cent(Math.max(0, g.receitas - (g.receitasAbertas ?? 0))), despesas: cent(Math.max(0, g.despesas - (g.despesasAbertas ?? 0))), receitasAbertas: 0, despesasAbertas: 0 }));
  return { ...resumo, classes, dias };
}

/** Lançamentos sem data de pagamento que podem cair no mês (vencimento, lançamento ou competência), com as colunas do
 *  resumo. O mês exato é decidido depois, pela mesma regra do resumo. */
export async function carregarEmAbertoDoMes(mes: string, cliente?: ClienteBanco): Promise<Partial<Movimento>[]> {
  const [a, m] = mes.split('-').map(Number);
  if (!a || !m) return [];
  const de = `${mes}-01`; const ate = `${mes}-${String(new Date(a, m, 0).getDate()).padStart(2, '0')}`;
  const semPagamento = ['dados->>dataPagamento.is.null', 'dados->>dataPagamento.eq.""'];
  const datas = [...['dataVencimento', 'dataLancamento'].map(c => `dados->>${c}.gte.${de},dados->>${c}.lte.${ate}~`), `dados->>competencia.eq.${mes}`];
  const grupos = semPagamento.flatMap(sp => datas.map(d => `and(${sp},${d})`));
  const linhas: Partial<Movimento>[] = [];
  const supabase = cliente ?? (await import('@/integrations/supabase/client')).supabase;
  for (let ini = 0; ini < 50000; ini += 1000) {
    const { data, error } = await (supabase.from('movimentos') as any).select(COLUNAS_RESUMO).or(grupos.join(',')).order('id').range(ini, ini + 999);
    if (error) throw error;
    linhas.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return linhas.filter(x => !temPagamento(x));
}

/** Lançamentos de transferência que podem cair no mês (pela classificação REPASSES ou pelo plano), com as colunas do
 *  resumo. O mês exato é decidido depois, pela mesma regra do resumo. */
export async function carregarTransferenciasDoMes(mes: string, cliente?: ClienteBanco): Promise<Partial<Movimento>[]> {
  const [a, m] = mes.split('-').map(Number);
  if (!a || !m) return [];
  const de = `${mes}-01`; const ate = `${mes}-${String(new Date(a, m, 0).getDate()).padStart(2, '0')}`;
  // ilike sem curinga = nome exato sem diferenciar maiúsculas (o filtro final, ehTransferenciaDoGrupo, ignora também acentos).
  const tipos = ['dados->>classificacao.ilike.REPASSES*', 'dados->>planoContas.ilike."transfer*ncias banc*rias entre filiais"', 'dados->>planoContas.ilike.repasse', 'dados->>planoContas.ilike.aporte'];
  const datas = ['dataPagamento', 'dataVencimento', 'dataLancamento'].map(c => [`dados->>${c}.gte.${de}`, `dados->>${c}.lte.${ate}~`]);
  const grupos = tipos.flatMap(t => [...datas.map(([x, y]) => `and(${t},${x},${y})`), `and(${t},dados->>competencia.eq.${mes})`]);
  const linhas: Partial<Movimento>[] = [];
  const supabase = cliente ?? (await import('@/integrations/supabase/client')).supabase;
  for (let ini = 0; ini < 20000; ini += 1000) {
    const { data, error } = await (supabase.from('movimentos') as any).select(COLUNAS_RESUMO).or(grupos.join(',')).order('id').range(ini, ini + 999);
    if (error) throw error;
    linhas.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return linhas.filter(ehTransferenciaDoGrupo);
}

/** Converte o JSON da função SQL (snake_case) para ResumoMes. */
export function resumoDoSql(j: any, mes: string, criterio: CriterioPeriodo, referencia: DataReferencia): ResumoMes {
  const conta = (r: any): ChaveConta => ({ banco: r.banco ?? '', empresaNome: r.empresa_nome ?? '', filial: r.filial ?? '' });
  const n = (v: any) => Number(v) || 0;
  return {
    mes, criterio, referencia,
    dias: (j?.dias ?? []).map((r: any) => ({ ...conta(r), dia: r.dia ?? '', receitas: n(r.receitas), despesas: n(r.despesas), qtd: n(r.qtd), conciliados: n(r.conciliados), divergentes: n(r.divergentes), pendentes: n(r.pendentes), outroMes: n(r.outro_mes),
      receitasAbertas: n(r.receitas_abertas), despesasAbertas: n(r.despesas_abertas), qtdAbertos: n(r.qtd_abertos),
      ...(r.conciliados_abertos === undefined ? {} : { conciliadosAbertos: n(r.conciliados_abertos) }) })),
    classes: (j?.classes ?? []).map((r: any) => ({ ...conta(r), receita: !!r.receita, classificacao: r.classificacao ?? '', plano: r.plano ?? '', total: n(r.total), qtd: n(r.qtd), outroMes: n(r.outro_mes) })),
    candidatos: (j?.candidatos ?? []).map((r: any) => ({ ...conta(r), id: String(r.id), dia: r.dia ?? '', sentido: r.sentido === 'D' ? 'D' : 'C', valor: n(r.valor), classificacao: r.classificacao ?? '', plano: r.plano ?? '', ...(r.pago === undefined ? {} : { pago: !!r.pago }) })),
    abertas: (j?.abertas ?? []).map((r: any) => ({ ...conta(r), vencimento: r.vencimento ?? '', total: n(r.total), qtd: n(r.qtd) })),
    // Função SQL nova devolve qtd_abertos em cada dia; a antiga não (o modo "só pagos" depende dela).
    separaAbertos: (j?.dias ?? []).length === 0 || (j?.dias ?? []).some((r: any) => r && 'qtd_abertos' in r),
  };
}

// ---------- Consumo do resumo (o filtro de conta/empresa/filial é o mesmo do resto do app) ----------
type Filtro = (m: Movimento) => boolean;
const comoMov = (c: ChaveConta) => ({ banco: c.banco, empresaNome: c.empresaNome, filial: c.filial } as Movimento);
const memoFiltro = (filtro?: Filtro) => {
  if (!filtro) return () => true;
  const cache = new Map<string, boolean>();
  return (c: ChaveConta) => { const kk = k(c); let r = cache.get(kk); if (r === undefined) { r = filtro(comoMov(c)); cache.set(kk, r); } return r; };
};

/** Pares de transferência entre contas da visão (mesma regra do Calendário), a partir dos candidatos. */
export function transferenciasDoResumo(resumo: ResumoMes, filtro?: Filtro, soPagos = false): CandidatoTransferencia[] {
  const passa = memoFiltro(filtro);
  const naVisao = resumo.candidatos.filter(c => passa(c) && !(soPagos && c.pago === false));
  const comoMovimentos = naVisao.map(c => ({ id: c.id, banco: c.banco, classificacao: c.classificacao, valor: c.valor, dataPagamento: c.dia, dataVencimento: c.dia, dataLancamento: c.dia } as Movimento));
  const ids = transferenciasInternas(comoMovimentos, 'pagamento');
  return naVisao.filter(c => ids.has(c.id));
}

export type DiaResumo = { data: string; entradas: number; saidas: number; transferencias: number; resultado: number; acumulado: number; qtd: number; conciliados: number; divergentes: number; outroMes: number;
  /** Para o status do dia: quantos estão em aberto (sem data de pagamento) e, desses, quantos já constam conciliados. */
  abertosStatus?: { qtd: number; conciliados?: number };
  /** Em aberto (sem data de pagamento), mostrado à parte no modo "só pagos": não entra nas somas nem no acumulado. */
  abertos?: { qtd: number; entradas: number; saidas: number } };

/** Dia a dia do mês (ou só os dias com lançamento, se `todosOsDias` for falso), com o acumulado a partir do saldo
 *  de abertura. Transferências entre contas da visão saem de entradas e saídas (se separarTransferencias). */
export function diasDoResumo(resumo: ResumoMes | null | undefined, opcoes: {
  filtro?: Filtro; saldoAbertura?: number; separarTransferencias?: boolean; dataInicial?: string; dataFinal?: string;
  /** Modo "Pagamento" do Calendário: só lançamentos com data de pagamento entram nas somas; os em aberto ficam à
   *  parte, no dia do vencimento (onde o resumo os agrupa). */
  soPagos?: boolean;
}): DiaResumo[] {
  if (!resumo) return [];
  const passa = memoFiltro(opcoes.filtro);
  const porDia = new Map<string, DiaResumo>();
  const pegar = (data: string) => {
    let d = porDia.get(data);
    if (!d) { d = { data, entradas: 0, saidas: 0, transferencias: 0, resultado: 0, acumulado: 0, qtd: 0, conciliados: 0, divergentes: 0, outroMes: 0 }; porDia.set(data, d); }
    return d;
  };
  for (const g of resumo.dias) {
    if (!g.dia || !passa(g)) continue;
    const d = pegar(g.dia);
    d.entradas += g.receitas; d.saidas += g.despesas; d.qtd += g.qtd; d.conciliados += g.conciliados; d.divergentes += g.divergentes; d.outroMes += g.outroMes;
    if ((g.qtdAbertos ?? 0) > 0) {
      const st = d.abertosStatus ?? { qtd: 0 };
      st.qtd += g.qtdAbertos!;
      if (g.conciliadosAbertos !== undefined) st.conciliados = (st.conciliados ?? 0) + g.conciliadosAbertos;
      d.abertosStatus = st;
    }
    if (opcoes.soPagos && (g.qtdAbertos ?? 0) > 0) {
      const ra = g.receitasAbertas ?? 0; const da = g.despesasAbertas ?? 0;
      d.entradas -= ra; d.saidas -= da; d.qtd -= g.qtdAbertos!;
      const a = d.abertos ?? { qtd: 0, entradas: 0, saidas: 0 };
      a.qtd += g.qtdAbertos!; a.entradas += ra; a.saidas += da; d.abertos = a;
    }
  }
  if (opcoes.separarTransferencias) {
    for (const t of transferenciasDoResumo(resumo, opcoes.filtro, opcoes.soPagos)) {
      const d = pegar(t.dia);
      if (t.sentido === 'C') d.entradas -= t.valor; else { d.saidas -= t.valor; d.transferencias += t.valor; }
    }
  }
  let datas: string[];
  if (opcoes.dataInicial && opcoes.dataFinal) {
    datas = [];
    for (let d = new Date(`${opcoes.dataInicial}T12:00:00Z`); ; d.setUTCDate(d.getUTCDate() + 1)) {
      const s = d.toISOString().slice(0, 10);
      if (s > opcoes.dataFinal) break;
      datas.push(s);
    }
  } else datas = [...porDia.keys()].sort();
  let acumulado = cent(opcoes.saldoAbertura ?? 0);
  return datas.map(data => {
    const d = porDia.get(data) ?? { data, entradas: 0, saidas: 0, transferencias: 0, resultado: 0, acumulado: 0, qtd: 0, conciliados: 0, divergentes: 0, outroMes: 0 };
    const entradas = cent(d.entradas); const saidas = cent(d.saidas);
    const resultado = cent(entradas - saidas);
    acumulado = cent(acumulado + resultado);
    const abertos = d.abertos ? { qtd: d.abertos.qtd, entradas: cent(d.abertos.entradas), saidas: cent(d.abertos.saidas) } : undefined;
    return { ...d, entradas, saidas, transferencias: cent(d.transferencias), resultado, acumulado, ...(abertos ? { abertos } : {}) };
  });
}

/** Status do dia: só os lançamentos PAGOS (com data de pagamento) contam. Em aberto não muda cor nem rótulo.
 *  Todos os pagos conciliados → Conciliado; parte → Parcial; nenhum → Pendente (de conciliação). Sem pagos: sem movimento. */
/**
 * Pagos (com data de pagamento) e, desses, os conciliados. Em aberto (sem data de pagamento) nunca contam; canceladas já
 * vêm fora do resumo. Regra única do status do dia, do "Conciliação em dia até" e do aviso de pendências do Calendário.
 */
export function pagosEConciliados(qtd: number, conciliados: number, abertos = 0, conciliadosAbertos = 0): { pagos: number; conciliadosPagos: number; pendentes: number } {
  const pagos = Math.max(0, qtd - abertos);
  // Conciliados entre os pagos: tira os em aberto que constam conciliados (quando o resumo informa) e nunca passa dos pagos.
  const conciliadosPagos = Math.max(0, Math.min(pagos, conciliados - conciliadosAbertos));
  return { pagos, conciliadosPagos, pendentes: pagos - conciliadosPagos };
}

export function statusDoDia(r: Pick<DiaResumo, 'data' | 'qtd' | 'conciliados' | 'divergentes' | 'abertosStatus'>, hojeStr: string, soPagos: boolean): StatusConciliacao {
  const ab = r.abertosStatus;
  // No modo "só pagos" a quantidade já vem sem os em aberto; nos outros, tira aqui.
  const { pagos, conciliadosPagos } = pagosEConciliados(r.qtd, r.conciliados, soPagos ? 0 : ab?.qtd ?? 0, ab?.conciliados ?? 0);
  if (r.data > hojeStr) return pagos > 0 ? 'futuro' : 'sem_movimento';
  if (pagos === 0) return 'sem_movimento';
  if (conciliadosPagos === pagos) return 'conciliado';
  if (conciliadosPagos > 0) return 'parcial';
  if (r.divergentes > 0) return 'divergente';
  return 'pendente';
}

/** Dias do Calendário (status de conciliação por dia) a partir do resumo. */
export function calendarioDoResumo(resumo: ResumoMes | null | undefined, ano: number, mes: number, opcoes: { filtro?: Filtro; saldoAbertura?: number; separarTransferencias?: boolean; soPagos?: boolean; corte?: string }): DiaCalendario[] {
  const mm = String(mes).padStart(2, '0');
  const dataInicial = `${ano}-${mm}-01`;
  const dataFinal = opcoes.corte && opcoes.corte.slice(0, 7) === `${ano}-${mm}` ? opcoes.corte.slice(0, 10) : `${ano}-${mm}-${String(new Date(ano, mes, 0).getDate()).padStart(2, '0')}`;
  const hoje = new Date();
  const hojeStr = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-${String(hoje.getDate()).padStart(2, '0')}`;
  return diasDoResumo(resumo, { ...opcoes, dataInicial, dataFinal }).map((r, i) => {
    const status = statusDoDia(r, hojeStr, !!opcoes.soPagos);
    return { dia: i + 1, data: r.data, entradas: r.entradas, saidas: r.saidas, saldoDia: r.resultado, saldoAcumulado: r.acumulado, transferencias: r.transferencias, saldoBancario: null, diferenca: null, movimentos: r.qtd, status, ...(r.abertos ? { emAberto: r.abertos } : {}) };
  });
}

/** Totais por classificação (despesas) ou plano (receitas) na visão, com transferências da visão à parte. */
export function classesDoResumo(resumo: ResumoMes | null | undefined, tipo: 'receitas' | 'despesas', opcoes: { filtro?: Filtro; separarTransferencias?: boolean;
  /** Tira as classes RETIRADAS DOS SÓCIOS (ficam em `retiradas`): mesmo valor que o card Retiradas da Visão Geral. */
  semRetiradas?: boolean }) {
  const porGrupo = new Map<string, number>();
  const porPlano = new Map<string, Map<string, number>>(); // despesas: classificação → plano de contas → valor
  const somarPlano = (grupo: string, plano: string, v: number) => {
    const m = porPlano.get(grupo) ?? new Map<string, number>();
    m.set(plano || SEM_PLANO, (m.get(plano || SEM_PLANO) ?? 0) + v);
    porPlano.set(grupo, m);
  };
  let total = 0; let qtd = 0; let outroMes = 0; let transferencias = 0; let retiradas = 0;
  if (!resumo) return { porGrupo, porPlano, total, qtd, outroMes, transferencias, retiradas };
  const passa = memoFiltro(opcoes.filtro);
  const receita = tipo === 'receitas';
  for (const c of resumo.classes) {
    if (c.receita !== receita || !passa(c)) continue;
    if (opcoes.semRetiradas && !receita && ehClassificacaoRetirada(c.classificacao)) { retiradas += c.total; continue; }
    const grupo = (receita ? c.plano : c.classificacao) || (receita ? 'Sem plano de contas' : 'Sem classificação');
    porGrupo.set(grupo, (porGrupo.get(grupo) ?? 0) + c.total);
    if (!receita) somarPlano(grupo, c.plano, c.total);
    total += c.total; qtd += c.qtd; outroMes += c.outroMes;
  }
  if (opcoes.separarTransferencias) {
    for (const t of transferenciasDoResumo(resumo, opcoes.filtro)) {
      if ((t.sentido === 'C') !== receita) continue;
      const grupo = (receita ? t.plano : t.classificacao) || (receita ? 'Sem plano de contas' : 'Sem classificação');
      porGrupo.set(grupo, (porGrupo.get(grupo) ?? 0) - t.valor);
      if (!receita) somarPlano(grupo, t.plano, -t.valor);
      total -= t.valor; qtd--; transferencias += t.valor;
    }
  }
  for (const [g, v] of porGrupo) { const r = cent(v); if (Math.abs(r) < 0.005) porGrupo.delete(g); else porGrupo.set(g, r); }
  return { porGrupo, porPlano, total: cent(total), qtd, outroMes, transferencias: cent(transferencias), retiradas: cent(retiradas) };
}

/** Comparativo de 3 competências a partir dos resumos de cada mês (mesma saída de calcularComparativo). */
export function comparativoDeResumos(resumos: (ResumoMes | undefined)[], meses: [string, string, string], tipo: 'receitas' | 'despesas', opcoes: { filtro?: Filtro; separarTransferencias?: boolean; semRetiradas?: boolean }) {
  const porGrupo = new Map<string, [number, number, number]>();
  const porPlano = new Map<string, Map<string, [number, number, number]>>();
  const totais: [number, number, number] = [0, 0, 0];
  const transf: [number, number, number] = [0, 0, 0];
  const qtd: [number, number, number] = [0, 0, 0];
  const outro: [number, number, number] = [0, 0, 0];
  resumos.forEach((r, i) => {
    const c = classesDoResumo(r, tipo, opcoes);
    for (const [g, v] of c.porGrupo) { const l = porGrupo.get(g) ?? [0, 0, 0]; l[i] = v; porGrupo.set(g, l); }
    for (const [g, planos] of c.porPlano) {
      const m = porPlano.get(g) ?? new Map<string, [number, number, number]>();
      for (const [plano, v] of planos) { const l = m.get(plano) ?? [0, 0, 0]; l[i] += v; m.set(plano, l); }
      porPlano.set(g, m);
    }
    totais[i] = c.total; transf[i] = c.transferencias; qtd[i] = c.qtd; outro[i] = c.outroMes;
  });
  const variacao = (a: number, b: number) => (!a ? null : Math.round(((b - a) / Math.abs(a)) * 1000) / 10);
  const linhas = [...porGrupo.entries()].map(([grupo, valores]) => ({
    grupo, valores, variacoes: [variacao(valores[0], valores[1]), variacao(valores[1], valores[2])] as [number | null, number | null],
    planos: tipo === 'despesas' ? linhasDePlanos(porPlano.get(grupo) ?? new Map(), valores) : undefined,
  }))
    .sort((a, b) => b.valores[2] - a.valores[2] || b.valores[1] - a.valores[1] || a.grupo.localeCompare(b.grupo, 'pt-BR'));
  return { meses, totais, variacoes: [variacao(totais[0], totais[1]), variacao(totais[1], totais[2])] as [number | null, number | null], linhas, transferenciasForaDoTotal: transf, quantidades: qtd, pagosEmOutroMes: outro };
}

/** Classificação de retirada dos sócios (mesma regra de ehRetirada: o nome contém "retirada"; receita nunca é retirada). */
export const ehClassificacaoRetirada = (classificacao?: string | null) =>
  String(classificacao ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().includes('retirada');

/** Cards da Visão Geral: separa do total de despesas (por classificação) o que é RETIRADAS DOS SÓCIOS. Mesmo valor, mesmo
 *  período e mesmo status das despesas — só muda em qual card entra. */
export function separarRetiradas(despesasPorClassificacao: Map<string, number>, totalDespesas: number): { despesas: number; retiradas: number } {
  let retiradas = 0;
  for (const [classificacao, v] of despesasPorClassificacao) if (ehClassificacaoRetirada(classificacao)) retiradas += v;
  retiradas = Math.round(retiradas * 100) / 100;
  return { despesas: Math.round((totalDespesas - retiradas) * 100) / 100, retiradas };
}

export { ehPlanoDepositos, ehPlanoForaDasReceitas };

/** Receita de plano fora das receitas ("Depósitos" ou "Outras Receitas") que entra nos totais pagos (crédito, com
 *  pagamento, não é repasse/transferência). */
export const ehReceitaForaPaga = (m: Partial<Movimento>) =>
  !!m && ehPlanoForaDasReceitas(m.planoContas) && ehReceita(m as Movimento) && !ehClassificacaoRepasse(m.classificacao) && !ehTransferenciaDoGrupo(m) && temPagamento(m);

/** Visão Geral sem os planos "Depósitos" e "Outras Receitas" (aplicar sobre o resumo só pagos): sai das classes de receita (card, gráficos) e
 *  das receitas de cada dia (Resumo por dia), para o total do mês bater com o card Receitas. Despesas e contagens não mudam.
 *  Depósitos via boleto também são abatidos do Retorno (abatimentosDoMes: no dia do depósito ou no próximo dia com
 *  Retorno da mesma empresa, até 5 dias; a mesma função da aba Receitas): sai do Retorno da conta e do dia em que foi
 *  descontado, nas classes e nas receitas do dia. `baseAbatimento`: Retorno e depósitos das bordas do mês
 *  (carregarBaseDoAbatimento). Só visualização. */
export function resumoSemReceitasFora(resumo: ResumoMes | null | undefined, receitasFora: Partial<Movimento>[], baseAbatimento: Partial<Movimento>[] = []): ResumoMes | undefined {
  if (!resumo) return undefined;
  const pagos = (receitasFora ?? []).filter(ehReceitaForaPaga);
  const contrib = resumirMes(pagos, resumo.mes, resumo.criterio, resumo.referencia);
  // Descontos que caem num dia/conta mostrado no resumo (o dia do desconto, a conta do Retorno descontado).
  const linhas = new Set(resumo.dias.map(d => k(d, d.dia)));
  const abat = abatimentosDoMes(pagos, { mes: resumo.mes, modo: resumo.criterio === 'competencia' ? 'competencia' : 'caixa', extras: baseAbatimento })
    .aplicados.filter(a => linhas.has(k(a, a.dia)));
  const menos = new Map(contrib.dias.map(d => [k(d, d.dia), d.receitas]));
  for (const a of abat) menos.set(k(a, a.dia), (menos.get(k(a, a.dia)) ?? 0) + a.valor);
  const dias = resumo.dias.map(g => { const v = menos.get(k(g, g.dia)); return v ? { ...g, receitas: cent(g.receitas - v) } : g; });
  const classes = resumo.classes.filter(c => !(c.receita && ehPlanoForaDasReceitas(c.plano)));
  // Retorno abatido: uma classe negativa de Retorno por conta (soma nos mesmos grupos do card e dos gráficos).
  const planoRetorno = (conta: ChaveConta) => resumo.classes.find(c => c.receita && ehRetorno(c.plano) && k(c) === k(conta))?.plano
    ?? resumo.classes.find(c => c.receita && ehRetorno(c.plano))?.plano ?? 'Retorno';
  const porConta = new Map<string, GrupoClasse>();
  for (const a of abat) {
    const conta = { banco: a.banco, empresaNome: a.empresaNome, filial: a.filial };
    const c = porConta.get(k(conta)) ?? { ...conta, receita: true, classificacao: 'RECEITAS', plano: planoRetorno(conta), total: 0, qtd: 0, outroMes: 0 };
    c.total = cent(c.total - a.valor);
    porConta.set(k(conta), c);
  }
  return { ...resumo, dias, classes: [...classes, ...porConta.values()], abatimentoRetorno: cent(abat.reduce((s, a) => s + a.valor, 0)) };
}

/** Receitas dos planos "Depósitos" e "Outras Receitas" que podem cair no mês, com as colunas do resumo. O mês exato é
 *  decidido depois, pela mesma regra do resumo. Só leitura. */
export async function carregarReceitasForaDoMes(mes: string, cliente?: ClienteBanco): Promise<Partial<Movimento>[]> {
  const [a, m] = mes.split('-').map(Number);
  if (!a || !m) return [];
  const de = `${mes}-01`; const ate = `${mes}-${String(new Date(a, m, 0).getDate()).padStart(2, '0')}`;
  const planos = ['dados->>planoContas.ilike.*dep*sito*', 'dados->>planoContas.ilike."*outras receitas*"'];
  const colunas = `${COLUNAS_RESUMO}, item:dados->>item, descricao:dados->>descricao, vinculadoA:dados->>vinculadoA`; // descrição: regra do BOLETO
  const grupos = planos.flatMap(plano => [
    ...['dataPagamento', 'dataVencimento', 'dataLancamento'].map(c => `and(${plano},dados->>${c}.gte.${de},dados->>${c}.lte.${ate}~)`),
    `and(${plano},dados->>competencia.eq.${mes})`,
  ]);
  const linhas: Partial<Movimento>[] = [];
  const vistos = new Set<string>();
  const supabase = cliente ?? (await import('@/integrations/supabase/client')).supabase;
  for (let ini = 0; ini < 50000; ini += 1000) {
    const { data, error } = await (supabase.from('movimentos') as any).select(colunas).or(grupos.join(',')).order('id').range(ini, ini + 999);
    if (error) throw error;
    for (const x of data ?? []) { const id = String(x.id); if (!vistos.has(id)) { vistos.add(id); linhas.push(x); } }
    if (!data || data.length < 1000) break;
  }
  return linhas.filter(ehReceitaForaPaga);
}

/** Retorno e depósitos via boleto pagos entre 10 dias antes do mês e 5 dias depois (inclui o mês): a base do
 *  abatimento que passa de um dia para o próximo dia com Retorno (abatimentosDoMes). Só leitura, poucas colunas. */
export async function carregarBaseDoAbatimento(mes: string, cliente?: ClienteBanco): Promise<Partial<Movimento>[]> {
  const [a, m] = mes.split('-').map(Number);
  if (!a || !m) return [];
  const dia = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const de = dia(new Date(a, m - 1, 1 - 10)); const ate = dia(new Date(a, m, 5));
  const colunas = `${COLUNAS_RESUMO}, item:dados->>item, descricao:dados->>descricao, vinculadoA:dados->>vinculadoA`;
  const filtros = ['dados->>planoContas.ilike.*retorno*', 'and(dados->>planoContas.ilike.*dep*sito*,dados->>item.ilike.*boleto*)'];
  const linhas: Partial<Movimento>[] = [];
  const vistos = new Set<string>();
  const supabase = cliente ?? (await import('@/integrations/supabase/client')).supabase;
  for (let ini = 0; ini < 50000; ini += 1000) {
    const { data, error } = await (supabase.from('movimentos') as any).select(colunas).or(filtros.join(','))
      .gte('dados->>dataPagamento', de).lte('dados->>dataPagamento', `${ate}~`).order('id').range(ini, ini + 999);
    if (error) throw error;
    for (const x of data ?? []) { const id = String(x.id); if (!vistos.has(id)) { vistos.add(id); linhas.push(x); } }
    if (!data || data.length < 1000) break;
  }
  return linhas;
}

// ---------- Totais da Visão Geral: regra única (Visão Geral e Comparativo) ----------
// Receitas e despesas = só lançamentos PAGOS, sem: transferências entre contas do grupo (REPASSES C/D, com ou sem par;
// planos "Transferencias bancarias entre filiais", "Repasse" e "Aporte"), planos "Depósitos" e "Outras Receitas" (com o
// abatimento do Retorno pelos depósitos via boleto) e, nas despesas, RETIRADAS DOS SÓCIOS (card à parte na Visão Geral).

/** Lançamentos extras de um mês para os totais (cada lista é um superconjunto: o mês exato é decidido pelo resumo). */
export type CargasDoMes = {
  transferencias: Partial<Movimento>[]; emAberto: Partial<Movimento>[]; receitasFora: Partial<Movimento>[];
  baseAbatimento: Partial<Movimento>[]; retiradas: Partial<Movimento>[];
};
export const CARGAS_VAZIAS: CargasDoMes = { transferencias: [], emAberto: [], receitasFora: [], baseAbatimento: [], retiradas: [] };

/** `resumo`: sem transferências (alertas de vencidos/próximos usam este, com os em aberto). `resumoPago`: base dos
 *  totais (cards, gráficos, Comparativo). É exatamente o encadeamento da Visão Geral. */
export function resumosDosTotais(bruto: ResumoMes | null | undefined, cargas: CargasDoMes = CARGAS_VAZIAS): { resumo?: ResumoMes; resumoPago?: ResumoMes } {
  const resumo = resumoSemTransferencias(bruto, cargas.transferencias);
  const resumoPago = resumoSemReceitasFora(resumoSoPagos(resumo, cargas.emAberto), cargas.receitasFora, cargas.baseAbatimento);
  return { resumo, resumoPago };
}

/** Resultado (card da Visão Geral e linha do Comparativo): Receitas − Despesas − Retiradas. As despesas recebidas aqui
 *  já são SEM retiradas (separarRetiradas), então a retirada não é descontada duas vezes. */
export const resultadoDasTotais = (receitas: number, despesas: number, retiradas: number): number => cent(receitas - despesas - retiradas);

/** Totais da Visão Geral (cards): Receitas, Despesas (sem retiradas), Retiradas e Resultado = Receitas − Despesas − Retiradas. */
export function totaisDoResumo(resumoPago: ResumoMes | null | undefined, filtro?: Filtro) {
  const classesReceitas = classesDoResumo(resumoPago, 'receitas', { filtro });
  const classesDespesas = classesDoResumo(resumoPago, 'despesas', { filtro });
  const { despesas, retiradas } = separarRetiradas(classesDespesas.porGrupo, classesDespesas.total);
  return { classesReceitas, classesDespesas, receitas: classesReceitas.total, despesas, retiradas, resultado: resultadoDasTotais(classesReceitas.total, despesas, retiradas) };
}

const retiradaPaga = (m: Partial<Movimento>) => !!m && ehClassificacaoRetirada(m.classificacao) && !ehReceita(m as Movimento) && !ehTransferenciaDoGrupo(m) && temPagamento(m);

/** Dias sem as retiradas dos sócios pagas (calendários em lista do Comparativo), pela mesma conta e dia do resumo. */
export function resumoSemRetiradasNosDias(resumo: ResumoMes | null | undefined, retiradas: Partial<Movimento>[]): ResumoMes | undefined {
  if (!resumo) return undefined;
  const contrib = resumirMes((retiradas ?? []).filter(retiradaPaga), resumo.mes, resumo.criterio, resumo.referencia);
  const menos = new Map(contrib.dias.map(d => [k(d, d.dia), d]));
  const dias = resumo.dias.map(g => {
    const t = menos.get(k(g, g.dia));
    return t ? { ...g, despesas: cent(g.despesas - t.despesas), qtd: Math.max(0, g.qtd - t.qtd), conciliados: Math.max(0, g.conciliados - t.conciliados),
      divergentes: Math.max(0, g.divergentes - t.divergentes), pendentes: Math.max(0, g.pendentes - t.pendentes), outroMes: Math.max(0, g.outroMes - t.outroMes) } : g;
  }).filter(g => g.qtd > 0 || g.receitas !== 0 || g.despesas !== 0);
  return { ...resumo, dias };
}

/** O que ficou fora dos totais no mês (só conferência; pagos, com o filtro da tela). */
export type ForaDosTotais = { retiradas: number; repasses: { entradas: number; saidas: number }; aporte: { entradas: number; saidas: number }; depositos: number; outrasReceitas: number };
export function foraDosTotais(bruto: ResumoMes | null | undefined, cargas: CargasDoMes, filtro?: Filtro): ForaDosTotais {
  const vazio: ForaDosTotais = { retiradas: 0, repasses: { entradas: 0, saidas: 0 }, aporte: { entradas: 0, saidas: 0 }, depositos: 0, outrasReceitas: 0 };
  if (!bruto) return vazio;
  const passa = memoFiltro(filtro);
  const { resumoPago } = resumosDosTotais(bruto, cargas);
  const f = { ...vazio, repasses: { entradas: 0, saidas: 0 }, aporte: { entradas: 0, saidas: 0 } };
  f.retiradas = classesDoResumo(resumoPago, 'despesas', { filtro, semRetiradas: true }).retiradas;
  const transf = resumirMes((cargas.transferencias ?? []).filter(m => ehTransferenciaDoGrupo(m) && temPagamento(m)), bruto.mes, bruto.criterio, bruto.referencia);
  for (const c of transf.classes) {
    if (!passa(c)) continue;
    const alvo = ehPlanoAporte(c.plano) ? f.aporte : f.repasses;
    if (c.receita) alvo.entradas += c.total; else alvo.saidas += c.total;
  }
  const fora = resumirMes((cargas.receitasFora ?? []).filter(ehReceitaForaPaga), bruto.mes, bruto.criterio, bruto.referencia);
  for (const c of fora.classes) {
    if (!passa(c)) continue;
    if (ehPlanoDepositos(c.plano)) f.depositos += c.total; else if (ehOutrasReceitas(c.plano)) f.outrasReceitas += c.total;
  }
  return { retiradas: cent(f.retiradas), repasses: { entradas: cent(f.repasses.entradas), saidas: cent(f.repasses.saidas) }, aporte: { entradas: cent(f.aporte.entradas), saidas: cent(f.aporte.saidas) },
    depositos: cent(f.depositos), outrasReceitas: cent(f.outrasReceitas) };
}

/** Retiradas dos sócios que podem cair no mês (classificação com "retirada"), com as colunas do resumo. */
export async function carregarRetiradasDoMes(mes: string, cliente?: ClienteBanco): Promise<Partial<Movimento>[]> {
  const [a, m] = mes.split('-').map(Number);
  if (!a || !m) return [];
  const de = `${mes}-01`; const ate = `${mes}-${String(new Date(a, m, 0).getDate()).padStart(2, '0')}`;
  const tipo = 'dados->>classificacao.ilike.*retirada*';
  const grupos = [...['dataPagamento', 'dataVencimento', 'dataLancamento'].map(c => `and(${tipo},dados->>${c}.gte.${de},dados->>${c}.lte.${ate}~)`), `and(${tipo},dados->>competencia.eq.${mes})`];
  const linhas: Partial<Movimento>[] = [];
  const supabase = cliente ?? (await import('@/integrations/supabase/client')).supabase;
  for (let ini = 0; ini < 20000; ini += 1000) {
    const { data, error } = await (supabase.from('movimentos') as any).select(COLUNAS_RESUMO).or(grupos.join(',')).order('id').range(ini, ini + 999);
    if (error) throw error;
    linhas.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return linhas;
}
