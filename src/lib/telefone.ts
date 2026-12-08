// Telefone de acesso (login): celular brasileiro, exibido como (XX) XXXXX-XXXX e gravado no formato E.164 (+55DDDNÚMERO).

/** Só os dígitos do telefone nacional (DDD + número), sem o +55. Aceita o que o usuário digitar ou colar. */
export function digitosNacionais(valor: string): string {
  let d = String(valor ?? '').replace(/\D/g, '');
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2); // colou com +55
  return d.slice(0, 11);
}

/** Máscara (XX) XXXXX-XXXX aplicada enquanto digita. */
export function mascararTelefone(valor: string): string {
  const d = digitosNacionais(valor);
  if (!d) return '';
  if (d.length <= 2) return `(${d}`;
  if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

/** Celular válido: DDD de 11 a 99 (sem zero) + 9 dígitos começando com 9. */
export function telefoneValido(valor: string): boolean {
  return /^[1-9]{2}9\d{8}$/.test(digitosNacionais(valor));
}

/** E.164 (+55 + DDD + número) ou null se inválido. */
export function paraE164(valor: string): string | null {
  return telefoneValido(valor) ? `+55${digitosNacionais(valor)}` : null;
}

/** Para exibir um telefone gravado (o Supabase guarda sem o "+"): (XX) XXXXX-XXXX. */
export function exibirTelefone(gravado?: string | null): string {
  if (!gravado) return '';
  const d = digitosNacionais(gravado);
  return d.length === 11 ? mascararTelefone(d) : `+${String(gravado).replace(/^\+/, '')}`;
}

/** Formato enviado ao Supabase ao criar ou alterar o acesso: 55 + DDD + número, só dígitos (ex.: "(99) 99188-1991" →
 *  "5599991881991"). Aceita máscara, espaços e +55. Inválido → null. */
export function telefoneParaGravar(valor: string): string | null {
  return telefoneValido(valor) ? `55${digitosNacionais(valor)}` : null;
}

export const SENHA_MINIMA = 8;
export const E164_BR = /^\+55[1-9]{2}9\d{8}$/;
