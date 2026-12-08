// Rejeitar um lançamento (Conciliação ou Receitas): status "rejeitado" com motivo, quem e quando. A data de pagamento
// fica gravada só para o histórico: rejeitado não é pago/recebido nem soma em nenhum total (foraDosTotais, aprovacoes.ts;
// no banco, as funções de saldo e resumo também o ignoram). Desfazer a rejeição volta a "pendente".
import type { Movimento } from './types';
import { lancamentoRejeitado } from './aprovacoes';

export const MSG_MOTIVO_REJEICAO = 'Para rejeitar, escreva o motivo.';
export const MSG_REJEITAR_CONCILIADO = 'Lançamento conciliado: desfaça a conciliação antes de rejeitar.';
export const MSG_NAO_REJEITADO = 'Este lançamento não está rejeitado.';

/** Campos da rejeição. Conciliado não é rejeitado (desfazer a conciliação antes). */
export function alteracoesDaRejeicao(m: Partial<Movimento>, motivo: string, por: string | null, agora = new Date()): Partial<Movimento> {
  if (!String(motivo ?? '').trim()) throw new Error(MSG_MOTIVO_REJEICAO);
  if (m.status === 'conciliado') throw new Error(MSG_REJEITAR_CONCILIADO);
  return { status: 'rejeitado', motivoRejeicao: String(motivo).trim(), rejeitadoPor: por ?? undefined, rejeitadoEm: agora.toISOString() } as Partial<Movimento>;
}

/** Desfazer a rejeição: volta a "pendente" e limpa motivo/quem/quando (o histórico de auditoria guarda a rejeição). A
 *  data de pagamento que estava gravada volta a valer. */
export function desfazerRejeicao(m: Partial<Movimento>): Partial<Movimento> {
  if (!lancamentoRejeitado(m)) throw new Error(MSG_NAO_REJEITADO);
  return { status: 'pendente', motivoRejeicao: undefined, rejeitadoPor: undefined, rejeitadoEm: undefined } as Partial<Movimento>;
}
