// Linhas de extrato enviadas sem classificação: gravadas com classificação vazia e a marca `aClassificar`. Regras puras,
// usadas pela gravação (servidor), pela store (ao classificar), pela tela (filtro, destaque e aprovação) e pela exportação.
import type { Movimento } from './types';

/** Rótulo mostrado nas abas da exportação e nos relatórios para lançamento sem classificação. */
export const ROTULO_A_CLASSIFICAR = 'A CLASSIFICAR';

export const MSG_CLASSIFIQUE_ANTES = 'Classifique antes de aprovar: esta linha ainda não tem classificação.';

/** Sem classificação (vazia ou só espaços). */
export const semClassificacao = (m: { classificacao?: string | null } | null | undefined): boolean =>
  !String(m?.classificacao ?? '').trim();

/** Marca da gravação: linha sem classificação recebe `aClassificar: true`; com classificação, nenhuma marca. */
export function marcarSemClassificacao<T extends { classificacao?: string | null }>(m: T): T & { aClassificar?: boolean } {
  if (!semClassificacao(m)) return m;
  return { ...m, classificacao: '', planoContas: '', aClassificar: true } as T & { aClassificar?: boolean };
}

/** Linha que ainda precisa ser classificada (marca e sem classificação). */
export const aClassificarDe = (m: Partial<Movimento> | null | undefined): boolean => m?.aClassificar === true && semClassificacao(m);

/** Aprovação sozinha de linha de extrato sem classificação: não pode (é preciso classificar antes). Pares seguem normais. */
export const aprovacaoBloqueadaSemClassificacao = (m: Partial<Movimento> | null | undefined): boolean =>
  m?.origem === 'extrato' && semClassificacao(m);

/** Ao escolher a classificação, a marca sai. Vale para qualquer atualização que traga classificação preenchida. */
export function atualizacaoComClassificacao<T extends { classificacao?: string | null }>(updates: T): T {
  if (String(updates?.classificacao ?? '').trim()) return { ...updates, aClassificar: false } as T;
  return updates;
}

/** Classificação exibida: a gravada, ou "A CLASSIFICAR" quando não há. */
export const classificacaoExibida = (m: { classificacao?: string | null } | null | undefined): string =>
  String(m?.classificacao ?? '').trim() || ROTULO_A_CLASSIFICAR;
