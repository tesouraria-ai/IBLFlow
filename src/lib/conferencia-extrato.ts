// Conferência de um extrato bancário do mês com o app, dia a dia e lançamento a lançamento. Só confere: nada é gravado.
// - Resumo por dia: SEMPRE pela data da operação (o app grava a liquidação no dia em que cai no banco).
// - Pareamento lançamento a lançamento: liquidação de cobrança também pela referência D-1 (dataReferenciaDoExtrato),
//   com tolerância de 1 dia.
// - Linhas depois do corte (dataDeCorte) são informativas: ficam fora do total do dia (mas entram no pareamento).
// - Linhas de outro mês são ignoradas (com aviso).
// - Lado do app: totais por dia do Calendário (mesma base); para o pareamento, só os lançamentos pagos da conta.
import type { Movimento } from './types';
import { aposOCorte, dataReferenciaDoExtrato } from './extrato-corte';
import { normalizarDataExtrato, valorExtrato } from './extrato-parser';
import { semelhanca } from './conciliacao-extrato';
import { mesmaConta, sentidoDoLancamento, valorLancamento } from './utils';
import { valorDataExcel, textoNormalizado, type XlsxSheetData } from './xlsx-parser';

const cent = (v: number) => Math.round(v * 100) / 100;
const centavos = (v: number) => Math.round(Math.abs(v) * 100);
const dia = (d?: string | null) => String(d ?? '').slice(0, 10);
const ehData = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);
const somarDias = (data: string, n: number) => { const d = new Date(`${data}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const distancia = (a: string, b: string) => Math.round(Math.abs(Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86400000);

export type Sentido = 'entrada' | 'saida';
export type LinhaExtratoConferencia = {
  idx: number;
  /** Data da operação (do extrato). */
  data: string;
  /** Só para o pareamento: D-1 na liquidação de cobrança; senão a data da operação. O resumo por dia usa `data`. */
  dataPareamento: string;
  descricao: string; sentido: Sentido; valor: number;
  /** Depois do corte: informativa, fora do total do dia. */
  informativa: boolean;
  /** Data fora do mês conferido: ignorada. */
  foraDoMes: boolean;
};

/** Linhas cruas do parser (CSV/PDF: dataLancamento/item/valor/fluxo ou DATA/LANCAMENTO/VALOR/FLUXO) → linhas da conferência. */
export function linhasDoExtrato(rows: Record<string, unknown>[], opcoes: { mes: string; corte: string }): LinhaExtratoConferencia[] {
  return (rows ?? []).map((row, idx) => {
    const get = (...k: string[]) => String(k.map(c => row[c]).find(v => v !== undefined && v !== null && String(v) !== '') ?? '');
    const descricao = get('item', 'LANCAMENTO', 'HISTORICO', 'DESCRICAO', 'lançamento').trim();
    const credito = get('CREDITO', 'CRÉDITO'); const debito = get('DEBITO', 'DÉBITO');
    const bruto = valorExtrato(get('valor', 'VALOR') || credito || debito);
    const fluxo = textoNormalizado(get('fluxo', 'FLUXO'));
    const sentido: Sentido = fluxo === 'SAIDA' || (debito && !credito) ? 'saida' : fluxo === 'ENTRADA' ? 'entrada' : bruto >= 0 ? 'entrada' : 'saida';
    const data = normalizarDataExtrato(get('dataLancamento', 'DATA', 'Data'));
    const dataPareamento = dataReferenciaDoExtrato(descricao, data) ?? data;
    return {
      idx, data, dataPareamento, descricao, sentido, valor: cent(Math.abs(bruto)),
      informativa: aposOCorte(data, opcoes.corte), foraDoMes: !ehData(data) || data.slice(0, 7) !== opcoes.mes,
    };
  }).filter(l => l.valor > 0);
}

/** Extrato em XLSX (aba com Data e Histórico/Lançamento/Descrição, e Valor ou Crédito/Débito) → linhas no formato do parser. */
export function rowsDoExtratoXlsx(abas: XlsxSheetData[]): Record<string, string>[] {
  for (const aba of abas) {
    const col = (...nomes: string[]) => aba.cabecalhos.find(c => nomes.includes(textoNormalizado(c)));
    const cData = col('DATA', 'DATA LANCAMENTO', 'DATA DO LANCAMENTO', 'DATA MOVIMENTO');
    const cDesc = col('LANCAMENTO', 'HISTORICO', 'DESCRICAO', 'HISTORICO LANCAMENTO');
    const cValor = col('VALOR', 'VALOR R'); const cCred = col('CREDITO', 'CREDITO R'); const cDeb = col('DEBITO', 'DEBITO R');
    if (!cData || !cDesc || !(cValor || cCred || cDeb)) continue;
    const out: Record<string, string>[] = [];
    for (const l of aba.linhas) {
      const desc = String(l[cDesc] ?? '').trim();
      if (!desc || /^SALDO/i.test(textoNormalizado(desc))) continue;
      const num = (c?: string) => { const v = c ? l[c] : ''; return typeof v === 'number' ? v : valorExtrato(String(v ?? '')); };
      const cred = Math.abs(num(cCred)); const deb = Math.abs(num(cDeb)); const valor = cValor ? num(cValor) : cred || -deb;
      if (!valor) continue;
      out.push({ DATA: valorDataExcel(l[cData]), LANCAMENTO: desc, VALOR: String(valor), FLUXO: (cValor ? valor < 0 : deb > 0 && !cred) ? 'SAÍDA' : 'ENTRADA' });
    }
    if (out.length) return out;
  }
  return [];
}

// ---------- Comparação por dia ----------
export type DiaApp = { data: string; entradas: number; saidas: number; resultado?: number; acumulado?: number };
export type SituacaoDia = 'Bate' | 'Diverge' | 'Só no extrato' | 'Só no app';
export type LinhaDia = {
  data: string;
  extrato: { entradas: number; saidas: number; resultado: number; acumulado: number; informativas: number };
  app: { entradas: number; saidas: number; resultado: number };
  dif: { entradas: number; saidas: number; resultado: number };
  situacao: SituacaoDia;
};

/** Uma linha por dia do mês: totais do extrato (sem informativas e sem fora do mês) × totais do app (Calendário). */
export function compararPorDia(linhas: LinhaExtratoConferencia[], app: DiaApp[], opcoes: { dataInicial: string; dataFinal: string; saldoAbertura: number }): LinhaDia[] {
  const porDia = new Map<string, { entradas: number; saidas: number; informativas: number }>();
  for (const l of linhas) {
    if (l.foraDoMes) continue;
    const d = l.data; // data da operação, sem D-1
    const t = porDia.get(d) ?? { entradas: 0, saidas: 0, informativas: 0 };
    if (l.informativa) t.informativas += l.valor;
    else if (l.sentido === 'entrada') t.entradas += l.valor; else t.saidas += l.valor;
    porDia.set(d, t);
  }
  const appPorDia = new Map(app.map(a => [a.data, a]));
  const out: LinhaDia[] = [];
  let acumulado = opcoes.saldoAbertura;
  for (let d = opcoes.dataInicial; d <= opcoes.dataFinal; d = somarDias(d, 1)) {
    const e = porDia.get(d) ?? { entradas: 0, saidas: 0, informativas: 0 };
    const a = appPorDia.get(d);
    const ex = { entradas: cent(e.entradas), saidas: cent(e.saidas), resultado: cent(e.entradas - e.saidas), informativas: cent(e.informativas) };
    acumulado = cent(acumulado + ex.resultado);
    const ap = { entradas: cent(a?.entradas ?? 0), saidas: cent(a?.saidas ?? 0), resultado: cent((a?.entradas ?? 0) - (a?.saidas ?? 0)) };
    const dif = { entradas: cent(ex.entradas - ap.entradas), saidas: cent(ex.saidas - ap.saidas), resultado: cent(ex.resultado - ap.resultado) };
    const temExtrato = ex.entradas > 0 || ex.saidas > 0; const temApp = ap.entradas > 0 || ap.saidas > 0;
    const zero = Math.abs(dif.entradas) < 0.005 && Math.abs(dif.saidas) < 0.005 && Math.abs(dif.resultado) < 0.005;
    const situacao: SituacaoDia = zero ? 'Bate' : temExtrato && !temApp ? 'Só no extrato' : temApp && !temExtrato ? 'Só no app' : 'Diverge';
    out.push({ data: d, extrato: { ...ex, acumulado }, app: ap, dif, situacao });
  }
  return out;
}

export function totaisDoMes(dias: LinhaDia[]) {
  const s = (f: (d: LinhaDia) => number) => cent(dias.reduce((t, d) => t + f(d), 0));
  return {
    extrato: { entradas: s(d => d.extrato.entradas), saidas: s(d => d.extrato.saidas), resultado: s(d => d.extrato.resultado), informativas: s(d => d.extrato.informativas) },
    app: { entradas: s(d => d.app.entradas), saidas: s(d => d.app.saidas), resultado: s(d => d.app.resultado) },
    dif: { entradas: s(d => d.dif.entradas), saidas: s(d => d.dif.saidas), resultado: s(d => d.dif.resultado) },
  };
}

// ---------- Pareamento um a um ----------
const temPagamento = (m: Partial<Movimento>) => ehData(dia(m.dataPagamento));

/** Lançamentos do app que entram no pareamento: da conta, pagos (data de pagamento, como no Calendário em modo
 *  Pagamento) ou conciliados, sem a linha do extrato já vinculada a outro lançamento, com data no mês. */
export function lancamentosDoAppParaConferir(movimentos: Partial<Movimento>[], conta: string, opcoes: { dataInicial: string; dataFinal: string }): Partial<Movimento>[] {
  return (movimentos ?? []).filter(m => {
    if (!m || !mesmaConta(m.banco, conta)) return false;
    if (m.origem === 'extrato' && (m as any).vinculadoA) return false;
    if (!temPagamento(m) && m.status !== 'conciliado') return false;
    const d = dia(m.dataPagamento) || dia(m.dataLancamento);
    return d >= opcoes.dataInicial && d <= opcoes.dataFinal && Math.abs(valorLancamento(m as Movimento)) > 0;
  });
}

export type ItemSoApp = { id: string; data: string; item: string; classificacao: string; plano: string; sentido: Sentido; valor: number; status: string };
export type ResultadoPareamento = {
  pares: { linha: LinhaExtratoConferencia; lancamento: Partial<Movimento> }[];
  soExtrato: LinhaExtratoConferencia[];
  soApp: ItemSoApp[];
  encontrados: Set<number>;
};

/** Cada linha do extrato procura um lançamento do app com o mesmo sentido, o mesmo valor em centavos e até 1 dia de
 *  diferença (pela data da operação ou, na liquidação de cobrança, pela referência D-1). Empate: descrição mais parecida, depois a data mais
 *  próxima. Cada lançamento do app é usado uma vez. Linhas de outro mês ficam de fora. */
export function parearLancamentos(linhas: LinhaExtratoConferencia[], app: Partial<Movimento>[]): ResultadoPareamento {
  const livres = new Set(app.map((_, i) => i));
  const pares: ResultadoPareamento['pares'] = [];
  const soExtrato: LinhaExtratoConferencia[] = [];
  const encontrados = new Set<number>();
  const ordem = linhas.filter(l => !l.foraDoMes).sort((a, b) => a.dataPareamento.localeCompare(b.dataPareamento) || a.idx - b.idx);
  for (const l of ordem) {
    let melhor = -1; let melhorSem = -1; let melhorDist = Infinity;
    for (const i of livres) {
      const m = app[i];
      if (sentidoDoLancamento(m) !== l.sentido || centavos(valorLancamento(m as Movimento)) !== centavos(l.valor)) continue;
      const d = dia(m.dataPagamento) || dia(m.dataLancamento);
      const dist = Math.min(distancia(d, l.dataPareamento), distancia(d, l.data));
      if (dist > 1) continue;
      const sem = semelhanca(l.descricao, `${m.item ?? ''} ${(m as any).historicoBanco ?? ''}`);
      if (sem > melhorSem || (sem === melhorSem && dist < melhorDist)) { melhor = i; melhorSem = sem; melhorDist = dist; }
    }
    if (melhor < 0) { soExtrato.push(l); continue; }
    livres.delete(melhor);
    encontrados.add(l.idx);
    pares.push({ linha: l, lancamento: app[melhor] });
  }
  const soApp = [...livres].map(i => app[i]).map(m => ({
    id: String(m.id ?? ''), data: dia(m.dataPagamento) || dia(m.dataLancamento), item: String(m.item ?? ''), classificacao: String(m.classificacao ?? ''),
    plano: String(m.planoContas ?? ''), sentido: sentidoDoLancamento(m), valor: cent(Math.abs(valorLancamento(m as Movimento))), status: String(m.status ?? ''),
  })).sort((a, b) => a.data.localeCompare(b.data) || a.id.localeCompare(b.id));
  soExtrato.sort((a, b) => a.data.localeCompare(b.data) || a.idx - b.idx);
  return { pares, soExtrato, soApp, encontrados };
}

/** Detalhe de um dia (para rastrear a diferença): as linhas do extrato desse dia (pela data da operação), com a
 *  situação no app, e os lançamentos do app sem par pagos nesse dia. */
export function detalheDoDia(data: string, linhas: LinhaExtratoConferencia[], par: ResultadoPareamento) {
  const extrato = linhas.filter(l => !l.foraDoMes && l.data === data).sort((a, b) => a.idx - b.idx)
    .map(l => ({ ...l, encontrado: par.encontrados.has(l.idx) }));
  const soApp = par.soApp.filter(a => a.data === data);
  const soma = (xs: { sentido: Sentido; valor: number }[]) => cent(xs.reduce((t, x) => t + (x.sentido === 'entrada' ? x.valor : -x.valor), 0));
  return {
    extrato, soApp,
    /** Resultado (entradas − saídas) das linhas do extrato sem par no app (fora as informativas) e dos lançamentos do app sem par. */
    semParExtrato: soma(extrato.filter(l => !l.encontrado && !l.informativa)), semParApp: soma(soApp),
  };
}

// ---------- Exportação ----------
const rotuloSentido = (s: Sentido) => (s === 'entrada' ? 'Entrada' : 'Saída');
const br = (d: string) => (ehData(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d);

/** Três abas: Resumo por dia, Só no extrato e Só no app. */
export function abasDaConferencia(dias: LinhaDia[], par: ResultadoPareamento): { nome: string; linhas: (string | number)[][] }[] {
  const t = totaisDoMes(dias);
  const resumo: (string | number)[][] = [
    ['Data', 'Entradas extrato', 'Entradas app', 'Dif. entradas', 'Saídas extrato', 'Saídas app', 'Dif. saídas', 'Resultado extrato', 'Resultado app', 'Dif. resultado', 'Acumulado extrato', 'Informativas (após o corte)', 'Situação'],
    ...dias.map(d => [br(d.data), d.extrato.entradas, d.app.entradas, d.dif.entradas, d.extrato.saidas, d.app.saidas, d.dif.saidas, d.extrato.resultado, d.app.resultado, d.dif.resultado, d.extrato.acumulado, d.extrato.informativas, d.situacao]),
    ['Total', t.extrato.entradas, t.app.entradas, t.dif.entradas, t.extrato.saidas, t.app.saidas, t.dif.saidas, t.extrato.resultado, t.app.resultado, t.dif.resultado, '', t.extrato.informativas, ''],
  ];
  const soExtrato: (string | number)[][] = [['Data', 'Descrição', 'Sentido', 'Valor'], ...par.soExtrato.map(l => [br(l.data), l.descricao, rotuloSentido(l.sentido), l.valor]),
    ['Total', '', '', cent(par.soExtrato.reduce((s, l) => s + l.valor, 0))]];
  const soApp: (string | number)[][] = [['Data de pagamento', 'Item', 'Classificação', 'Plano', 'Sentido', 'Valor', 'Status'], ...par.soApp.map(a => [br(a.data), a.item, a.classificacao, a.plano, rotuloSentido(a.sentido), a.valor, a.status]),
    ['Total', '', '', '', '', cent(par.soApp.reduce((s, a) => s + a.valor, 0)), '']];
  return [{ nome: 'Resumo por dia', linhas: resumo }, { nome: 'Só no extrato', linhas: soExtrato }, { nome: 'Só no app', linhas: soApp }];
}

/** O extrato original com a coluna "Situação no app" (Encontrado / Não encontrado; linhas de outro mês: ignoradas). */
export function extratoComSituacao(linhas: LinhaExtratoConferencia[], par: ResultadoPareamento): (string | number)[][] {
  return [['Data', 'Descrição', 'Sentido', 'Valor', 'Situação no app'], ...[...linhas].sort((a, b) => a.idx - b.idx).map(l => [
    br(l.data), l.descricao, rotuloSentido(l.sentido), l.valor,
    l.foraDoMes ? 'Fora do mês (ignorada)' : par.encontrados.has(l.idx) ? 'Encontrado' : 'Não encontrado',
  ])];
}
