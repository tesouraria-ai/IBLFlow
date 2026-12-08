// Leitura única de valores em texto (extratos e planilhas). Aceita os dois formatos e o sinal em qualquer posição.
//   - tem "," e "." → o último separador é o decimal ("1.234,56" e "1,234.56");
//   - só "," → vírgula decimal ("106,85"); mais de uma vírgula → separador de milhar;
//   - só "." → decimal se a parte depois do ponto tem 1 ou 2 dígitos ("106.85", "-0.2", "0.00");
//              milhar se tem exatamente 3 ("1.234", "12.345"); mais de um ponto → milhar ("12.345.678");
//   - sinal: "-" antes ou depois, "−" / "–" (tipográficos), parênteses "(0,01)", "R$" e espaços são ignorados na leitura.
// Devolve null quando não há número.

export function lerValorNumero(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v ?? '').replace(/ /g, ' ').trim();
  if (!s) return null;
  // Parênteses com o número dentro ((0,01), R$ (0,01)) ou sinal de menos em qualquer posição.
  const negativo = /\(\s*(?:R\$)?\s*[\d.,]+\s*\)/.test(s) || /[-−–]/.test(s);
  s = s.replace(/[^\d.,]/g, '');
  if (!/\d/.test(s)) return null;

  const temVirgula = s.includes(',');
  const temPonto = s.includes('.');
  let separadorDecimal: ',' | '.' | null = null;
  if (temVirgula && temPonto) {
    separadorDecimal = s.lastIndexOf(',') > s.lastIndexOf('.') ? ',' : '.';
  } else if (temVirgula) {
    separadorDecimal = s.split(',').length === 2 ? ',' : null;
  } else if (temPonto) {
    const partes = s.split('.');
    separadorDecimal = partes.length === 2 && partes[1]!.length !== 3 ? '.' : null;
  }

  let normal: string;
  if (separadorDecimal) {
    const i = s.lastIndexOf(separadorDecimal);
    const inteiro = s.slice(0, i).replace(/[.,]/g, '');
    const fracao = s.slice(i + 1).replace(/[.,]/g, '');
    normal = `${inteiro || '0'}.${fracao || '0'}`;
  } else {
    normal = s.replace(/[.,]/g, '');
  }
  const n = Number(normal);
  if (!Number.isFinite(n)) return null;
  return negativo ? -n : n;
}
