// Campo de valor em reais: só dígitos e uma vírgula decimal (e "-" onde o campo aceita negativo), formatado em pt-BR
// enquanto digita (61.645,19), no máximo 2 casas. Só a digitação muda: o número gravado continua o mesmo de antes.

export const MSG_VALOR_INVALIDO = 'Informe um valor válido';
const cent = (v: number) => Math.round(v * 100) / 100;
const MAX_DIGITOS_INTEIROS = 13;

/** "1234567" → "1.234.567". */
const agrupar = (inteiro: string) => inteiro.replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/**
 * Formata o texto digitado: descarta letras e símbolos, aceita uma vírgula (as seguintes são ignoradas), corta em 2 casas
 * e agrupa os milhares com ponto. Os pontos digitados são separadores de milhar (descartados), exceto um ponto no fim
 * logo depois de digitado (`pontoFinalEhVirgula`), que vira a vírgula — teclado numérico que só tem ".".
 */
export function formatarDigitado(bruto: unknown, opts: { negativo?: boolean; pontoFinalEhVirgula?: boolean } = {}): string {
  let s = String(bruto ?? '');
  const negativo = !!opts.negativo && /^\s*(R\$\s*)?-/.test(s);
  if (opts.pontoFinalEhVirgula && !s.includes(',') && /\.\s*$/.test(s)) s = s.replace(/\.\s*$/, ',');
  s = s.replace(/[^\d,]/g, '');
  const iv = s.indexOf(',');
  const temVirgula = iv >= 0;
  let inteiro = temVirgula ? s.slice(0, iv) : s;
  const decimal = temVirgula ? s.slice(iv + 1).replace(/,/g, '').slice(0, 2) : '';
  inteiro = inteiro.replace(/^0+(?=\d)/, '').slice(0, MAX_DIGITOS_INTEIROS);
  if (temVirgula && !inteiro) inteiro = '0';
  const sinal = negativo ? '-' : '';
  if (!inteiro && !temVirgula) return sinal;
  return `${sinal}${agrupar(inteiro)}${temVirgula ? `,${decimal}` : ''}`;
}

/**
 * Texto colado ("R$ 1.234,56", "1234.56", "-61.645,19") → só dígitos e vírgula (com "-" se houver), pronto para
 * formatarDigitado. Com vírgula, os pontos são de milhar; sem vírgula, um ponto seguido de 1 ou 2 dígitos no fim é decimal.
 */
export function normalizarColado(texto: unknown): string {
  const s = String(texto ?? '').trim();
  const negativo = /^(R\$\s*)?-|^-\s*R\$/.test(s);
  let t = s.replace(/[^\d.,]/g, '');
  if (!t.includes(',')) {
    const m = /^(.*)\.(\d{1,2})$/.exec(t);
    t = m ? `${m[1]!.replace(/\./g, '')},${m[2]}` : t.replace(/\./g, '');
  } else t = t.replace(/\./g, '');
  return `${negativo ? '-' : ''}${t}`;
}

/**
 * Número do texto do campo. Aceita o formato do campo ("61.645,19", "-10,5", "12,") e o número cru vindo do banco
 * ("1200.5", "-10"). Vazio, só "-", só "," ou com letras → null.
 */
export function valorDoTexto(texto: unknown): number | null {
  if (typeof texto === 'number') return Number.isFinite(texto) ? cent(texto) : null;
  let s = String(texto ?? '').trim().replace(/\s|R\$/g, '');
  if (!s) return null;
  const negativo = s.startsWith('-');
  if (negativo) s = s.slice(1);
  if (s.includes(',')) {
    if (!/^\d{1,3}(\.\d{3})*,\d*$|^\d*,\d*$/.test(s)) return null;
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  else if (!/^\d+(\.\d+)?$/.test(s)) return null;
  if (!/\d/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? cent(negativo ? -n : n) : null;
}

/** Número (ou número cru em texto) → texto do campo, com 2 casas: 1200.5 → "1.200,50". Vazio → "". */
export function textoDoValor(v: unknown, opts: { negativo?: boolean } = {}): string {
  if (v === null || v === undefined || v === '') return '';
  const n = valorDoTexto(v);
  if (n === null) return formatarDigitado(v, opts);
  const abs = Math.abs(n).toFixed(2).replace('.', ',');
  return formatarDigitado(`${n < 0 ? '-' : ''}${abs}`, { negativo: opts.negativo ?? n < 0 });
}

/**
 * Validação ao salvar. Vazio, inválido, zero (se `zero` não for permitido) ou negativo (se `negativo` não for permitido)
 * → `{ erro: MSG_VALOR_INVALIDO }`. `vazio`: campo opcional (vazio → valor null, sem erro).
 */
export function validarValor(texto: unknown, opts: { zero?: boolean; negativo?: boolean; vazio?: boolean } = {}): { valor: number | null; erro?: string } {
  const vazio = texto === null || texto === undefined || String(texto).trim() === '';
  if (vazio) return opts.vazio ? { valor: null } : { valor: null, erro: MSG_VALOR_INVALIDO };
  const n = valorDoTexto(texto);
  if (n === null) return { valor: null, erro: MSG_VALOR_INVALIDO };
  if (n === 0 && !opts.zero) return { valor: null, erro: MSG_VALOR_INVALIDO };
  if (n < 0 && !opts.negativo) return { valor: null, erro: MSG_VALOR_INVALIDO };
  return { valor: n };
}
