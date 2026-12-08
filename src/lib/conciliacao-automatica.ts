import { foraDaConciliacao } from './conta-conciliacao';

// Conciliação automática das contas FORA da conciliação (cadastro: entraConciliacao = false, p.ex. Dinheiro, Ficha Sócio,
// Depósitos). Essas contas não têm extrato: um lançamento pago nelas entra conciliado com a própria conta.
//
// Regra única, usada por TODOS os caminhos de gravação de movimentos (cliente e servidor: lançamento manual, edição,
// planilha, IXC, extrato, pagamento, exclusão). Não fixa nomes de conta: a lista vem do cadastro (predicado `fora`,
// de foraDaConciliacao, em conta-conciliacao.ts).
//
// - Tem data de pagamento e o banco é fora da conciliação → conciliado, conciliacaoManual, conciliadoPor = origem,
//   conciliadoCom = "AUTO-<banco sem espaços>-<id>", conciliadoEm = data às 12:00Z.
// - Já é AUTO e deixou de qualificar (trocou o banco para uma conta com extrato, ou tirou a data): desfaz a marca
//   (pago não conciliado com data; pendente sem data).
// - Conciliado de outro jeito (MANUAL-…, IXC-CAIXA-…, SISGP-CAIXA-…, vínculo com extrato, status conciliado sem AUTO)
//   nunca é tocado.

/** Prefixo do vínculo gerado por esta regra. */
export const PREFIXO_AUTO = 'AUTO-';

/** Quem gravou a alteração sem ser um servidor (e-mail do usuário), para o campo conciliadoPor do caminho manual/edição. */
let emailDaGravacao: string | null = null;
export function definirEmailDaGravacao(email: string | null | undefined): void { emailDaGravacao = String(email ?? '').trim() || null; }
export function emailDoUsuarioGravacao(): string { return emailDaGravacao ?? 'USUARIO'; }

/** Conciliação AUTO já gravada (pela regra, não por conciliação de verdade). */
export const ehConciliacaoAuto = (d: Record<string, any> | null | undefined): boolean => String(d?.conciliadoCom ?? '').startsWith(PREFIXO_AUTO);

/** Aplica a regra num lançamento (dados do movimento). `fora(banco)` diz se a conta está fora da conciliação.
 *  Devolve um objeto novo (o original não muda). `origem` é "IXC", "SISGP", "PLANILHA" ou o e-mail do usuário. */
export function aplicarConciliacaoAutomatica<T extends Record<string, any>>(dados: T, id: string, fora: (banco?: string | null) => boolean, origem: string): T {
  const cc = String(dados.conciliadoCom ?? '').trim();
  const auto = ehConciliacaoAuto(dados);
  // Conciliado de outro jeito: não mexe. (Vínculo com extrato, lote, MANUAL-, IXC-CAIXA-, SISGP-CAIXA-, ou status conciliado.)
  if (!auto && (cc || dados.vinculadoA || dados.status === 'conciliado')) return dados;
  const pagoEmData = !!String(dados.dataPagamento ?? '').trim();
  const naoCancelado = dados.status !== 'rejeitado' && dados.situacaoPagamento !== 'cancelada';
  const qualifica = pagoEmData && naoCancelado && !!dados.banco && fora(String(dados.banco));
  if (qualifica) {
    const { ixcBaixa: _ixcBaixa, ...resto } = dados as Record<string, any>; // "baixada no IXC, falta conciliar" deixa de valer
    return {
      ...resto, status: 'conciliado', conciliacaoManual: true, conciliadoPor: origem,
      conciliadoCom: `${PREFIXO_AUTO}${String(dados.banco).replace(/\s+/g, '')}-${id}`,
      conciliadoEm: `${String(dados.dataPagamento).slice(0, 10)}T12:00:00.000Z`,
    } as unknown as T;
  }
  if (auto) {
    // Saiu da regra (banco com extrato ou sem data): volta a pago não conciliado, ou a pendente.
    const { conciliadoCom: _c, conciliadoPor: _p, conciliadoEm: _e, conciliacaoManual: _m, ...semMarca } = dados as Record<string, any>;
    return { ...semMarca, status: pagoEmData ? 'pago' : 'pendente' } as unknown as T;
  }
  return dados;
}

/** Contas do cadastro lidas do banco (servidor: a store não existe aqui). Erro de leitura não grava nada às cegas. */
export async function contasDoCadastroDb(db: { from: (t: string) => any }): Promise<{ nome: string; entraConciliacao?: boolean }[]> {
  const { data, error } = await db.from('bancos').select('id, dados');
  if (error) throw new Error('Não foi possível ler as contas do cadastro para a conciliação automática.');
  return (data ?? []).map((b: any) => ({ ...(b.dados ?? {}) }));
}

/** Versão para o cliente: lê a lista de contas da store e aplica a mesma regra. */
export async function aplicarConciliacaoDoCadastro<T extends Record<string, any>>(dados: T, id: string, origem?: string): Promise<T> {
  const { useStore } = await import('./store');
  return aplicarConciliacaoAutomatica(dados, id, foraDaConciliacao(useStore.getState().bancos), origem ?? emailDoUsuarioGravacao());
}

/** Versão para o servidor: lê as contas do banco (db) e aplica a mesma regra. */
export async function aplicarConciliacaoNoServidor<T extends Record<string, any>>(db: { from: (t: string) => any }, dados: T, id: string, origem: string): Promise<T> {
  return aplicarConciliacaoAutomatica(dados, id, foraDaConciliacao(await contasDoCadastroDb(db)), origem);
}
