// Data de vencimento na edição de lançamento (Contas a Pagar e Receitas).
// - Editável em qualquer lançamento (manual ou importado) que ainda não foi pago nem conciliado.
// - Pago (tem data de pagamento) ou conciliado: bloqueado, com o motivo na tela.
// - Grava só dados.dataVencimento (AAAA-MM-DD, como as outras datas). Não mexe em data de pagamento, status, valor
//   nem conciliação. Lançamento manual com lançamento = vencimento continua acompanhando (regra que já existia).
import type { Movimento } from './types';
import { dataValida } from './pagamento';
import { ehLancamentoManual } from './exclusao-lancamento';

type M = Partial<Movimento> | null | undefined;

export const MSG_VENCIMENTO_CONCILIADO = 'Lançamento conciliado: o vencimento não pode ser alterado.';
export const MSG_VENCIMENTO_PAGO = 'Lançamento pago: o vencimento não pode ser alterado.';
export const MSG_VENCIMENTO_INVALIDO = 'Informe uma data de vencimento válida.';

/** Motivo de o vencimento estar bloqueado na edição (conciliado ou pago); null = editável. */
export function motivoVencimentoBloqueado(m: M): string | null {
  if (!m) return null;
  if (m.status === 'conciliado') return MSG_VENCIMENTO_CONCILIADO;
  if (String(m.dataPagamento ?? '').trim()) return MSG_VENCIMENTO_PAGO;
  return null;
}

/** Campos a gravar para o vencimento digitado. Sem mudança ou bloqueado: nada. Data inválida: erro (não grava). */
export function alteracaoDoVencimento(original: M, novo?: string | null): { erro?: string; campos: Partial<Movimento> } {
  const valor = String(novo ?? '').trim();
  if (!original || !valor || valor === String(original.dataVencimento ?? '')) return { campos: {} };
  if (motivoVencimentoBloqueado(original)) return { campos: {} };
  if (!dataValida(valor)) return { erro: MSG_VENCIMENTO_INVALIDO, campos: {} };
  const acompanhaLancamento = ehLancamentoManual(original) && original.dataLancamento === original.dataVencimento;
  return { campos: { dataVencimento: valor, ...(acompanhaLancamento ? { dataLancamento: valor } : {}) } };
}
