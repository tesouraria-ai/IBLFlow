// "Receber" (Receitas): efetiva uma receita lançada à mão, espelhando o "Pagar" de Contas a Pagar.
//  - conta de banco: grava a conta e a data de recebimento (dados.dataPagamento). NÃO vai para a Aprovação de
//    pagamentos; o status continua "pendente" até conciliar com o extrato (a receita passa a aparecer no lado interno
//    da Conciliação, como uma despesa paga);
//  - caixa Dinheiro ou ficha de sócio (ehSemBanco): pagarNoCaixa — recebida e conciliada na data, sem extrato.
// Quem recebeu e quando ficam no lançamento (recebidoPor, recebidoEm) e entram no histórico do lançamento.
// "Desfazer recebimento": desfazerPagamento (bloqueia se já houver conciliação) e limpa recebidoPor/Em.
import type { ContaBancaria, Movimento } from './types';
import { contaAtual, dataValida, desfazerPagamento, ehSemBanco, pagarNoCaixa } from './pagamento';
import { lancamentoCancelado, lancamentoRejeitado } from './aprovacoes';

export const MSG_CONTA_RECEBIMENTO = 'Selecione a conta bancária para receber.';
export const MSG_RECEBER_SEM_BANCO = 'Caixa Dinheiro e ficha recebem direto, sem conta bancária.';
export const MSG_DATA_RECEBIMENTO = 'Informe uma data de recebimento válida.';

/** Receita que pode ser recebida: lançada à mão (não é do extrato), sem data de recebimento, não conciliada, cancelada nem rejeitada. */
export const podeReceber = (m: Partial<Movimento> | null | undefined) => !!m && m.origem !== 'extrato'
  && !dataValida(String(m.dataPagamento ?? '').slice(0, 10)) && m.status !== 'conciliado' && !lancamentoCancelado(m) && !lancamentoRejeitado(m);

/** Receita recebida que pode ter o recebimento desfeito (lançada à mão, com data de recebimento). */
export const recebidaManual = (m: Partial<Movimento> | null | undefined) => !!m && m.origem !== 'extrato' && !!String(m.dataPagamento ?? '').trim() && !lancamentoRejeitado(m);

const quem = (por: string | null, agora: Date) => ({ recebidoPor: por ?? undefined, recebidoEm: agora.toISOString() }) as Partial<Movimento>;

/** Recebimento em conta de banco: conta + data; status pendente (concilia com o extrato depois). Sem aprovação. */
export function receberNoBanco(conta: ContaBancaria | undefined, data: string, por: string | null, agora = new Date()): Partial<Movimento> {
  if (!conta) throw new Error(MSG_CONTA_RECEBIMENTO);
  if (ehSemBanco(conta)) throw new Error(MSG_RECEBER_SEM_BANCO);
  if (!dataValida(data)) throw new Error(MSG_DATA_RECEBIMENTO);
  return { banco: conta.nome, dataPagamento: data, ...quem(por, agora) };
}

/** Recebimento no caixa Dinheiro ou na ficha: recebida e conciliada na data (pagarNoCaixa). */
export function receberNoCaixa(data: string, por: string | null, agora = new Date()): Partial<Movimento> {
  if (!dataValida(data)) throw new Error(MSG_DATA_RECEBIMENTO);
  return { ...pagarNoCaixa(data, por, agora), ...quem(por, agora) };
}

export type ResultadoRecebimento = { alteracoes: { id: string; campos: Partial<Movimento> }[]; ignorados: Movimento[]; caixa: number; banco: number };

/** "Receber" de uma ou várias receitas (mesma data e conta para todas): a que já está no caixa Dinheiro ou na ficha é
 *  recebida no caixa; as demais, na conta escolhida. Linhas do extrato e as que não podem ser recebidas ficam de fora. */
export function alteracoesDeRecebimento(itens: Movimento[], p: { data: string; conta?: ContaBancaria; bancos: ContaBancaria[]; por: string | null; agora?: Date }): ResultadoRecebimento {
  if (!dataValida(p.data)) throw new Error(MSG_DATA_RECEBIMENTO);
  const agora = p.agora ?? new Date();
  const r: ResultadoRecebimento = { alteracoes: [], ignorados: [], caixa: 0, banco: 0 };
  const noCaixa = (m: Movimento) => ehSemBanco(contaAtual(m, p.bancos));
  for (const m of itens ?? []) {
    if (!podeReceber(m)) { r.ignorados.push(m); continue; }
    if (noCaixa(m)) { r.alteracoes.push({ id: String(m.id), campos: receberNoCaixa(p.data, p.por, agora) }); r.caixa++; }
    else { r.alteracoes.push({ id: String(m.id), campos: receberNoBanco(p.conta, p.data, p.por, agora) }); r.banco++; }
  }
  return r;
}

/** Desfazer o recebimento: o mesmo desfazerPagamento (bloqueia conciliado), limpando também quem recebeu. */
export function desfazerRecebimento(m: Movimento, por: string | null, agora = new Date()): ReturnType<typeof desfazerPagamento> {
  const r = desfazerPagamento(m, [], por, agora);
  return r.ok ? { ok: true, alteracoes: { ...r.alteracoes, recebidoPor: undefined, recebidoEm: undefined } as Partial<Movimento> } : r;
}
