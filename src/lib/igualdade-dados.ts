// Comparação de dados lidos do banco. O jsonb do PostgreSQL devolve as chaves em outra ordem (por tamanho e bytes), então
// comparar JSON.stringify de um objeto gravado com o que o código monta causa regravações sem mudança real. Aqui as chaves
// são ordenadas antes; campos undefined não contam (como o JSON).
export function assinaturaEstavel(valor: unknown): string {
  return JSON.stringify(valor, (_chave, x) => (x && typeof x === 'object' && !Array.isArray(x)
    ? Object.fromEntries(Object.keys(x).sort().map(k => [k, (x as Record<string, unknown>)[k]]))
    : x)) ?? 'null';
}

/** Igualdade de conteúdo entre o gravado e o novo (ordem das chaves não importa; ausente = null). */
export const mesmoDado = (a: unknown, b: unknown): boolean => assinaturaEstavel(a ?? null) === assinaturaEstavel(b ?? null);
