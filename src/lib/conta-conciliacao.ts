// "Entra na conciliação" por conta (dados.entraConciliacao; ausente = sim). A opção controla apenas as telas de
// conciliação: Calendário (conta para análise, saldos e pendências) e Conciliação. A conta fora da conciliação continua
// recebendo lançamentos e aparecendo em Apuração de Saldos, Contas a Pagar, Receitas, Relatórios e Fechamento.
import { mesmaConta } from './utils';
import type { ContaBancaria } from './types';

export const AVISO_FORA_DA_CONCILIACAO = 'Conta fora da conciliação: os lançamentos entram normalmente, mas a conta não aparece no Calendário nem na Conciliação.';

/** A conta entra na conciliação? (padrão: sim) */
export const entraNaConciliacao = (c: Pick<ContaBancaria, 'entraConciliacao'> | null | undefined) => (c as any)?.entraConciliacao !== false;

/** Só as contas marcadas para a conciliação. */
export const contasDaConciliacao = <T extends Pick<ContaBancaria, 'entraConciliacao'>>(contas: T[]): T[] => (contas ?? []).filter(entraNaConciliacao);

/** Teste do banco de um lançamento: true quando ele é de uma conta fora da conciliação (e de nenhuma conta marcada com
 *  o mesmo nome/número). Lançamento sem conta não sai. */
export function foraDaConciliacao(bancos: Pick<ContaBancaria, 'nome' | 'entraConciliacao'>[]): (banco?: string | null) => boolean {
  const fora = (bancos ?? []).filter(b => !entraNaConciliacao(b));
  if (!fora.length) return () => false;
  const dentro = (bancos ?? []).filter(entraNaConciliacao);
  const cache = new Map<string, boolean>();
  return (banco) => {
    const b = String(banco ?? '').trim();
    if (!b) return false;
    let r = cache.get(b);
    if (r === undefined) { r = fora.some(c => mesmaConta(b, c.nome)) && !dentro.some(c => mesmaConta(b, c.nome)); cache.set(b, r); }
    return r;
  };
}
