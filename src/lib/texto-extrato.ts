// Leitura do texto de extratos e planilhas: codificação e acentos.
//   - Bytes: UTF-8 (com ou sem BOM); se não for UTF-8 válido, Windows-1252.
//   - Texto UTF-8 lido como Latin-1 ("DescriÃ§Ã£o", "ServiÃ§os", "TransaÃ§Ã£o"): desfeito, só se a volta for UTF-8 válido.

/** Desfaz o UTF-8 lido como Latin-1. Sem o padrão ou sem volta válida, devolve o texto como está. */
export function corrigirAcentos(texto: string): string {
  if (!/[ÃÂ][\u0080-¿]/.test(texto)) return texto;
  if (/[^\u0000-ÿ]/.test(texto)) return texto; // já tem caractere fora do Latin-1: não é esse caso
  try {
    const bytes = Uint8Array.from(texto, c => c.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return texto;
  }
}

/** Texto a partir dos bytes do arquivo: UTF-8 (sem o BOM) ou, se não for UTF-8 válido, Windows-1252. Acentos corrigidos. */
export function decodificarBytesExtrato(bytes: Uint8Array): string {
  let texto: string;
  try {
    texto = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try { texto = new TextDecoder('windows-1252').decode(bytes); }
    catch { texto = new TextDecoder('utf-8').decode(bytes); }
  }
  return corrigirAcentos(texto.replace(/^﻿/, ''));
}

/** Remove o BOM do início do texto (sem alterar o resto). */
export const semBom = (texto: string) => texto.replace(/^﻿/, '');
