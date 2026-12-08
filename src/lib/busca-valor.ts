// Busca de lançamentos pelo valor: o texto digitado bate com o valor se for o mesmo número em reais.
// Função pura (sem React nem banco). Usa valorDoTexto só para ler o valor guardado (número ou texto "683.58").

import { valorDoTexto } from './valor-reais';

type ValorBuscado = { negativo: boolean; inteiro: number; centavos: number | null };

/**
 * Lê o texto digitado como valor em reais. Aceita, com ou sem "R$" e com espaços à vontade:
 * "683,58", "683.58", "1.234,56", "1234,56", "1234.56", "1.234" (milhar sem centavos) e só a parte inteira ("683").
 * `centavos` é null quando só a parte inteira foi digitada (ou a vírgula sem dígitos depois). Texto que não é número → null.
 */
export function lerValorBuscado(texto: string): ValorBuscado | null {
  let s = String(texto ?? '').replace(/\s+/g, '').replace(/R\$/gi, '');
  let negativo = false;
  if (s.startsWith('-')) {
    negativo = true;
    s = s.slice(1);
  }
  if (!s) return null;

  let inteiro: number;
  let centavos: number | null = null;
  let m: RegExpExecArray | null;

  if (s.includes(',')) {
    // Com vírgula, os pontos são milhar: "1.234,56" → 1234 + 56 centavos.
    m = /^(\d{1,3}(?:\.\d{3})+|\d+),(\d{0,2})$/.exec(s);
    if (!m) return null;
    inteiro = Number(m[1]!.replace(/\./g, ''));
    if (m[2]) centavos = Number(m[2].padEnd(2, '0'));
  } else if (/^\d{1,3}(?:\.\d{3})+$/.test(s)) {
    // Ponto seguido de três dígitos é milhar: "1.234" → 1234.
    inteiro = Number(s.replace(/\./g, ''));
  } else if ((m = /^(\d+)\.(\d{1,2})$/.exec(s))) {
    // Sem vírgula, ponto com 1 ou 2 dígitos no fim é decimal: "683.58", "1234.5".
    inteiro = Number(m[1]!);
    centavos = Number(m[2]!.padEnd(2, '0'));
  } else if (/^\d+$/.test(s)) {
    inteiro = Number(s);
  } else {
    return null;
  }
  return { negativo, inteiro, centavos };
}

/**
 * Diz se o texto digitado bate com o valor do lançamento (`valor`: número, ou texto como "683.58").
 * - Sem sinal, bate com o valor positivo ou negativo de mesmo módulo. Com "-", só bate com valor negativo.
 * - Com centavos digitados, compara o valor exato em centavos ("1234,56" = "1.234,56").
 * - Só a parte inteira digitada ("683") bate com qualquer valor cuja parte inteira seja 683 (683,58 incluso).
 * - Texto vazio, que não é número, ou valor ausente/inválido → false.
 */
export function buscaBateValor(texto: string, valor: unknown): boolean {
  const alvo = lerValorBuscado(texto);
  if (!alvo) return false;
  const n = valorDoTexto(valor);
  if (n === null) return false;
  if (alvo.negativo && n >= 0) return false;
  const centavosValor = Math.round(Math.abs(n) * 100);
  if (alvo.centavos !== null) return centavosValor === alvo.inteiro * 100 + alvo.centavos;
  return Math.floor(centavosValor / 100) === alvo.inteiro;
}
