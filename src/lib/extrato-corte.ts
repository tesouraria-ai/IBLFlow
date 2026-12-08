// Importação de extratos: data de corte, competência pela data da descrição, referência D-1 da liquidação de cobrança
// e checagem do saldo no corte. Regras puras (sem tela), usadas por Importar Extratos e pela Conciliação.

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const doIso = (s: string) => { const [a, m, d] = s.split('-').map(Number); return new Date(a, (m || 1) - 1, d || 1, 12); };
const cent = (v: number) => Math.round(v * 100) / 100;
const norm = (s?: string | null) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

/** Dia anterior (AAAA-MM-DD). */
export function diaAnterior(data: string): string {
  const d = doIso(data.slice(0, 10)); d.setDate(d.getDate() - 1); return iso(d);
}

/** Data de corte: o dia anterior à "Data da operação" do extrato (gerado em 04/11 → corte 03/11). Sem a data da
 *  operação no arquivo: hoje − 1 dia. */
export function dataDeCorte(dataOperacao?: string | null, hoje = new Date()): string {
  const base = /^\d{4}-\d{2}-\d{2}/.test(String(dataOperacao ?? '')) ? String(dataOperacao).slice(0, 10) : iso(hoje);
  return diaAnterior(base);
}

/** Linha com data depois do corte: vai no próximo fechamento (entra na lista desmarcada). */
export const aposOCorte = (data: string | undefined | null, corte: string) => !!corte && String(data ?? '').slice(0, 10) > corte;

/** Competência da linha do extrato: a data do lançamento é sempre a do extrato; se a descrição trouxer uma data DD/MM
 *  (ex.: "PIX RECEBIDO REM: … 31/10") de outro mês, a competência é o mês dessa data (AAAA-MM). Sem data na descrição:
 *  o mês da data do extrato. Datas completas (DD/MM/AAAA) também valem. */
export function competenciaDoExtrato(descricao: string | undefined | null, dataExtrato: string): string {
  const mesExtrato = String(dataExtrato ?? '').slice(0, 7);
  const texto = String(descricao ?? '');
  const achados = [...texto.matchAll(/(?<![\d/])(\d{2})\/(\d{2})(?:\/(\d{2,4}))?(?![\d/])/g)]
    .map(m => ({ dia: Number(m[1]), mes: Number(m[2]), ano: m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : undefined }))
    .filter(d => d.dia >= 1 && d.dia <= 31 && d.mes >= 1 && d.mes <= 12);
  const d = achados[achados.length - 1]; // a data costuma vir no fim da descrição
  if (!d || !/^\d{4}-\d{2}$/.test(mesExtrato)) return mesExtrato;
  const [anoExtrato, mesNum] = mesExtrato.split('-').map(Number);
  // Sem ano: o mesmo do extrato; mês da descrição depois do mês do extrato = ano anterior (ex.: extrato 01/2027, "31/12").
  const ano = d.ano ?? (d.mes > mesNum ? anoExtrato - 1 : anoExtrato);
  const comp = `${ano}-${String(d.mes).padStart(2, '0')}`;
  return comp === mesExtrato ? mesExtrato : comp;
}

/** "LIQUIDACAO DE COBRANCA" (com ou sem acento). */
export const ehLiquidacaoCobranca = (descricao?: string | null) => /\bLIQUIDACAO DE COBRANCA\b/.test(norm(descricao));

/** Data de referência para a conciliação: a liquidação de cobrança casa com as vendas do dia anterior (D-1). A data
 *  do lançamento não muda. Outras linhas: sem referência própria (vale a data do lançamento). */
export function dataReferenciaDoExtrato(descricao: string | undefined | null, dataExtrato: string): string | undefined {
  return ehLiquidacaoCobranca(descricao) && /^\d{4}-\d{2}-\d{2}/.test(dataExtrato) ? diaAnterior(dataExtrato) : undefined;
}

export type LinhaSaldo = { data: string; valor: number /* com sinal: entrada +, saída − */; saldo?: number };
export type ChecagemSaldo = { confere: boolean; diferenca: number; saldoExtrato: number; saldoCalculado: number; data: string };

/** Saldo no corte: compara o saldo da última linha até o corte (coluna Saldo do extrato) com o calculado (saldo
 *  inicial + entradas − saídas até essa linha). Saldo inicial: a linha "SALDO ANTERIOR"; sem ela, o saldo da primeira
 *  linha menos o valor dela. Sem coluna Saldo: não há como checar (null). */
export function checarSaldoNoCorte(linhas: LinhaSaldo[], corte: string, saldoAnterior?: number): ChecagemSaldo | null {
  const ate = linhas.filter(l => !aposOCorte(l.data, corte));
  let ultima = -1;
  ate.forEach((l, i) => { if (typeof l.saldo === 'number' && Number.isFinite(l.saldo)) ultima = i; });
  if (ultima < 0) return null;
  const primeiraComSaldo = ate.find(l => typeof l.saldo === 'number');
  const inicial = saldoAnterior ?? (primeiraComSaldo ? cent(primeiraComSaldo.saldo! - ate.slice(0, ate.indexOf(primeiraComSaldo) + 1).reduce((s, l) => s + l.valor, 0)) : undefined);
  if (inicial === undefined) return null;
  const saldoCalculado = cent(inicial + ate.slice(0, ultima + 1).reduce((s, l) => s + l.valor, 0));
  const saldoExtrato = cent(ate[ultima].saldo!);
  const diferenca = cent(saldoExtrato - saldoCalculado);
  return { confere: Math.abs(diferenca) < 0.005, diferenca, saldoExtrato, saldoCalculado, data: ate[ultima].data };
}
