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

/** Tamanho de cada gravação do lote de rejeição (cada lançamento segue com releitura e conferência de versão). */
export const TAMANHO_BLOCO_REJEICAO = 100;

/** Lote: só o pendente, sem conciliação e sem vínculo, é rejeitado. Parcial, aprovado, conciliado ou vinculado é pulado. */
export function podeRejeitarEmLote(m: (Partial<Movimento> & { vinculadoA?: string }) | null | undefined): boolean {
  return !!m && m.status === 'pendente' && !m.conciliadoCom && !m.vinculadoA;
}

/** Separa o que será rejeitado do que é pulado. Ausente da lista (não existe mais) também conta como ignorado. */
export function separarParaRejeicao<T extends Partial<Movimento> & { vinculadoA?: string }>(lista: (T | null | undefined)[]): { elegiveis: T[]; ignorados: number } {
  const elegiveis: T[] = [];
  let ignorados = 0;
  for (const m of lista) {
    if (m && podeRejeitarEmLote(m)) elegiveis.push(m);
    else ignorados++;
  }
  return { elegiveis, ignorados };
}

/** União dos ids das fontes, sem repetir, na ordem em que aparecem (uma linha marcada e clicada conta uma vez). */
export function uniaoDeIds(...fontes: (Iterable<string> | string | null | undefined)[]): string[] {
  const vistos = new Set<string>();
  for (const fonte of fontes) {
    if (fonte == null) continue;
    const ids: Iterable<string> = typeof fonte === 'string' ? [fonte] : fonte;
    for (const id of ids) if (id) vistos.add(String(id));
  }
  return [...vistos];
}

export interface ResultadoRejeicaoLote {
  /** Ids gravados como rejeitado (com motivo, quem e quando). */
  rejeitados: string[];
  /** Ids que não foram gravados (falha no bloco ou conflito de versão): seguem para revisão. */
  naoRejeitados: string[];
  /** Primeira mensagem de falha, se houve. */
  erro: string | null;
}

/** Rejeita em blocos de `tamanho` gravados por `gravar` (gravarPagamentoDoLote, com conferência de versão). Cada bloco
 *  que grava é aplicado logo (aoGravarBloco). Se um bloco falha, o que já foi gravado nele conta como rejeitado (o erro
 *  traz `gravados`), o restante dele e os blocos seguintes continuam sendo tentados, e o que falhar volta em naoRejeitados. */
export async function rejeitarEmBlocos(opcoes: {
  alvos: Partial<Movimento>[];
  motivo: string;
  por: string | null;
  gravar: (alteracoes: { id: string; campos: Partial<Movimento> }[]) => Promise<Movimento[]>;
  aoGravarBloco?: (gravados: Movimento[]) => void;
  aoProgredir?: (feitos: number, total: number) => void;
  tamanho?: number;
  agora?: Date;
}): Promise<ResultadoRejeicaoLote> {
  if (!String(opcoes.motivo ?? '').trim()) throw new Error(MSG_MOTIVO_REJEICAO);
  const tamanho = Math.max(1, Math.floor(opcoes.tamanho ?? TAMANHO_BLOCO_REJEICAO));
  const agora = opcoes.agora ?? new Date();
  // Validação antes de qualquer gravação: um alvo que não pode ser rejeitado interrompe o lote inteiro sem gravar nada.
  const alteracoes = opcoes.alvos.map(m => ({ id: String(m.id), campos: alteracoesDaRejeicao(m, opcoes.motivo, opcoes.por, agora) }));
  const rejeitados = new Set<string>();
  let erro: string | null = null;
  for (let i = 0; i < alteracoes.length; i += tamanho) {
    const bloco = alteracoes.slice(i, i + tamanho);
    try {
      const gravados = await opcoes.gravar(bloco);
      gravados.forEach(g => rejeitados.add(String(g.id)));
      opcoes.aoGravarBloco?.(gravados);
    } catch (e) {
      const parciais = (e as { gravados?: Movimento[] } | null)?.gravados;
      if (Array.isArray(parciais) && parciais.length) {
        parciais.forEach(g => rejeitados.add(String(g.id)));
        opcoes.aoGravarBloco?.(parciais);
      }
      erro ??= e instanceof Error ? e.message : 'Não foi possível rejeitar.';
    }
    opcoes.aoProgredir?.(Math.min(i + tamanho, alteracoes.length), alteracoes.length);
  }
  return {
    rejeitados: [...rejeitados],
    naoRejeitados: alteracoes.map(a => a.id).filter(id => !rejeitados.has(id)),
    erro,
  };
}
