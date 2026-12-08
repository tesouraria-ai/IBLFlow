// Carga de lançamentos por período (mês) e saldos acumulados de tudo o que veio antes.
// O navegador não guarda mais o histórico inteiro: guarda só os meses em uso (no máximo 3, além dos que uma tela
// aberta estiver usando) e um resumo compacto por conta e por dia (agregados) para o saldo de abertura.
import { valorLancamento } from './utils';
import type { Movimento } from './types';
import { dataDeReferencia, type DataReferencia } from './calendar-utils';
import { competenciaDe, ehReceita, mesmaConta, sentidoDoLancamento } from './utils';

/** Como o lançamento cai em um mês: pela data de pagamento (padrão), pela data de lançamento ou pela competência. */
export type CriterioPeriodo = DataReferencia | 'competencia';

export const LIMITE_MESES_EM_CACHE = 3;
export const TAMANHO_PAGINA = 1000;

export function chavePeriodo(criterio: CriterioPeriodo, mes: string): string { return `${criterio}:${mes}`; }

export function mesDoMovimento(m: Partial<Movimento>, criterio: CriterioPeriodo): string {
  return criterio === 'competencia' ? competenciaDe(m) : dataDeReferencia(m, criterio).slice(0, 7);
}

/** Mês seguinte (AAAA-MM). */
export function proximoMes(mes: string): string {
  const [a, m] = mes.split('-').map(Number);
  return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`;
}

/** Meses entre duas datas/meses (inclusive), em ordem. */
export function mesesEntre(inicio: string, fim: string): string[] {
  const out: string[] = [];
  const ini = inicio.slice(0, 7);
  const ult = fim.slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(ini) || !/^\d{4}-\d{2}$/.test(ult) || ini > ult) return out;
  for (let m = ini; m <= ult && out.length < 120; m = proximoMes(m)) out.push(m);
  return out;
}

/** Campo do JSON usado no filtro do servidor para cada critério. */
export const CAMPO_DO_CRITERIO: Record<CriterioPeriodo, string> = {
  pagamento: 'dataPagamento',
  lancamento: 'dataLancamento',
  competencia: 'competencia',
};

// ---------- Agregados (saldo de abertura e saldo conciliado) ----------
// Uma linha por conta/empresa/filial/dia/situação, com o valor já somado. O sinal segue as mesmas regras do
// Calendário: entrada (+) para receitas e REPASSES ( C ), saída (−) para as demais; sem classificação não conta
// (valor = 0). "valorSaldo" segue a regra do saldo atual conciliado (sem classificação conta como saída).
export type Agregado = {
  banco: string; empresaNome: string; filial: string;
  dataPagamento: string; // data de referência "pagamento" (pagamento → vencimento → lançamento)
  dataLancamento: string; // data de referência "lançamento" (lançamento → pagamento → vencimento)
  conciliado: boolean; // status = conciliado
  pago?: boolean; // tem data de pagamento (sem o campo: função SQL antiga — conta como antes)
  contaNoSaldo: boolean; // conciliado ou veio de extrato
  valor: number; valorSaldo: number; quantidade: number;
};

const cent = (v: number) => Math.round(v * 100) / 100;

function chaveAgregado(a: Omit<Agregado, 'valor' | 'valorSaldo' | 'quantidade'>) {
  return [a.banco, a.empresaNome, a.filial, a.dataPagamento, a.dataLancamento, a.conciliado ? 1 : 0, a.contaNoSaldo ? 1 : 0, a.pago === undefined ? '' : a.pago ? 1 : 0].join('\u0001');
}

/** Agrega lançamentos (sinal: +1 soma, −1 subtrai — usado para tirar a versão antiga de um lançamento editado). */
export function agregar(movimentos: Partial<Movimento>[], sinal: 1 | -1 = 1): Agregado[] {
  const mapa = new Map<string, Agregado>();
  for (const m of movimentos ?? []) {
    if (!m || m.status === 'rejeitado') continue; // rejeitado fora dos saldos (mesma regra de saldos_grupos_aplicar)
    const valor = valorLancamento(m);
    const entrada = sentidoDoLancamento(m) === 'entrada'; // extrato: pela coluna de fluxo (C1)
    const base = {
      banco: m.banco ?? '', empresaNome: m.empresaNome || (m as any).empresa || '', filial: m.filial ?? '',
      dataPagamento: dataDeReferencia(m, 'pagamento'), dataLancamento: dataDeReferencia(m, 'lancamento'),
      conciliado: m.status === 'conciliado', contaNoSaldo: m.status === 'conciliado' || m.origem === 'extrato',
      pago: /^\d{4}-\d{2}-\d{2}/.test(String(m.dataPagamento ?? '')),
    };
    const chave = chaveAgregado(base);
    const atual = mapa.get(chave) ?? { ...base, valor: 0, valorSaldo: 0, quantidade: 0 };
    atual.valor += sinal * (m.classificacao ? (entrada ? valor : -valor) : 0);
    // Saldo da conta: sentido real (linha do extrato pela coluna ENTRADA/SAÍDA), como saldoAtualCalculado.
    atual.valorSaldo += sinal * (sentidoDoLancamento(m) === 'entrada' ? valor : -valor);
    atual.quantidade += sinal;
    mapa.set(chave, atual);
  }
  return [...mapa.values()];
}

/** Junta agregados (soma as linhas de mesma chave e descarta as que zeraram). */
export function juntarAgregados(...listas: Agregado[][]): Agregado[] {
  const mapa = new Map<string, Agregado>();
  for (const lista of listas) for (const a of lista ?? []) {
    const chave = chaveAgregado(a);
    const atual = mapa.get(chave);
    if (!atual) { mapa.set(chave, { ...a }); continue; }
    atual.valor += a.valor; atual.valorSaldo += a.valorSaldo; atual.quantidade += a.quantidade;
  }
  return [...mapa.values()].filter(a => a.quantidade !== 0 || Math.abs(a.valor) > 0.000001 || Math.abs(a.valorSaldo) > 0.000001);
}

/** Saldo de tudo o que veio ANTES de uma data (mesma regra do resumoDiario), para a visão filtrada. */
export function saldoAntesDe(agregados: Agregado[] | null | undefined, data: string, referencia: DataReferencia, filtro?: (m: Movimento) => boolean): number {
  let total = 0;
  for (const a of agregados ?? []) {
    const d = referencia === 'lancamento' ? a.dataLancamento : a.dataPagamento;
    if (!d || d >= data || !a.valor) continue;
    if (referencia === 'pagamento' && a.pago === false) continue; // modo Pagamento: só o que foi pago
    if (filtro && !filtro({ banco: a.banco, empresaNome: a.empresaNome, filial: a.filial } as Movimento)) continue;
    total += a.valor;
  }
  return cent(total);
}

/** Saldo atual conciliado de uma conta: saldo inicial + entradas − saídas conciliadas (ou de extrato) até o
 *  último dia com lançamento conciliado. Mesma regra de saldoAtualCalculado, sem precisar do histórico inteiro. */
export function saldoConciliadoDaConta(conta: { nome?: string; saldoInicial?: number }, agregados: Agregado[] | null | undefined): { saldo: number; dataConciliada?: string } {
  const daConta = (agregados ?? []).filter(a => mesmaConta(a.banco, conta.nome));
  let dataConciliada: string | undefined;
  for (const a of daConta) if (a.conciliado && a.quantidade > 0 && a.dataLancamento && (!dataConciliada || a.dataLancamento > dataConciliada)) dataConciliada = a.dataLancamento;
  const ate = dataConciliada ? daConta.filter(a => a.contaNoSaldo && a.dataLancamento <= dataConciliada!) : [];
  return { saldo: cent((conta.saldoInicial ?? 0) + ate.reduce((s, a) => s + a.valorSaldo, 0)), dataConciliada };
}

/** Meses (AAAA-MM, pela data de pagamento) que têm lançamentos, segundo os agregados. */
export function mesesComLancamentos(agregados: Agregado[] | null | undefined): string[] {
  const s = new Set<string>();
  for (const a of agregados ?? []) if (a.dataPagamento && a.quantidade > 0) s.add(a.dataPagamento.slice(0, 7));
  return [...s].sort();
}

/** Converte a linha devolvida pela função resumo_saldos_movimentos (SQL) para Agregado. */
export function agregadoDaLinhaSql(r: any): Agregado {
  return {
    banco: r.banco ?? '', empresaNome: r.empresa_nome ?? '', filial: r.filial ?? '',
    dataPagamento: r.data_pagamento ?? '', dataLancamento: r.data_lancamento ?? '',
    conciliado: !!r.conciliado, contaNoSaldo: !!r.conta_no_saldo, ...(r.pago === undefined || r.pago === null ? {} : { pago: !!r.pago }),
    valor: Number(r.valor) || 0, valorSaldo: Number(r.valor_saldo) || 0, quantidade: Number(r.quantidade) || 0,
  };
}

// ---------- Medição (desligada por padrão) ----------
// Para medir no navegador: no console, localStorage.setItem('cf-medir', '1') e recarregue a página.
export function medicaoLigada(): boolean {
  try { return typeof localStorage !== 'undefined' && localStorage.getItem('cf-medir') === '1'; } catch { return false; }
}
export function medirInicio(rotulo: string) { if (medicaoLigada()) { try { console.time(rotulo); } catch { /* */ } } }
export function medirFim(rotulo: string) { if (medicaoLigada()) { try { console.timeEnd(rotulo); } catch { /* */ } } }
