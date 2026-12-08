// Última proteção antes de gravar `movimentos.dados`: o valor sai sempre como número e chaves de leitura (projeção
// `updated_at`, `dados`) nunca entram no JSON. Origem do problema (03/12/2026): a leitura enxuta do caixa Dinheiro
// (`valor:dados->>valor`, texto) substituiu o lançamento completo e foi regravada como `dados`, com `valor: "50"`.
import { lerValorNumero } from './valor-numero';

/** Campos de valor em reais que precisam ser número no JSON gravado. */
export const CAMPOS_VALOR_NUMERO = ['valor', 'valorOriginal'] as const;
/** Chaves de leitura (colunas da linha ou o JSON inteiro) que nunca são campos de `dados`. */
const CHAVES_DE_LEITURA = ['updated_at', 'dados'] as const;

/** Valor em reais como número, com 2 casas: aceita 603, "603", "603.5", "1.234,56" e "R$ 1.234,56". Vazio ou sem
 *  número devolve null. */
export function valorEmReais(v: unknown): number | null {
  const n = lerValorNumero(v);
  return n === null ? null : Math.round(n * 100) / 100;
}

/** `dados` pronto para gravar: valor/valorOriginal em número (texto vira número; texto sem número fica como está, para
 *  não apagar informação) e sem as chaves de leitura. Não muda o objeto recebido. */
export function dadosParaGravar<T>(dados: T): T {
  if (!dados || typeof dados !== 'object' || Array.isArray(dados)) return dados;
  const out: Record<string, unknown> = { ...(dados as Record<string, unknown>) };
  for (const k of CHAVES_DE_LEITURA) delete out[k];
  for (const k of CAMPOS_VALOR_NUMERO) {
    const v = out[k];
    if (v === undefined || v === null || typeof v === 'number') continue;
    const n = valorEmReais(v);
    if (n !== null) out[k] = n;
  }
  return out as T;
}

const normalizarPayload = (p: unknown): unknown => {
  if (Array.isArray(p)) return p.map(normalizarPayload);
  if (p && typeof p === 'object' && 'dados' in (p as Record<string, unknown>)) {
    return { ...(p as Record<string, unknown>), dados: dadosParaGravar((p as Record<string, unknown>).dados) };
  }
  return p;
};

/** Tabela `movimentos` com insert/update/upsert passando por dadosParaGravar. Leituras e filtros ficam iguais. */
export function movimentosComDadosNormalizados<T extends object>(tabela: T): T {
  return new Proxy(tabela, {
    get(alvo, prop, receptor) {
      const v = Reflect.get(alvo, prop, receptor);
      if (typeof v !== 'function') return v;
      if (prop === 'insert' || prop === 'update' || prop === 'upsert') {
        return (payload: unknown, ...resto: unknown[]) => (v as (...a: unknown[]) => unknown).call(alvo, normalizarPayload(payload), ...resto);
      }
      return (v as (...a: unknown[]) => unknown).bind(alvo);
    },
  });
}
