// Mês atual (AAAA-MM) pela data do dispositivo no fuso America/Sao_Paulo. É o mês inicial do app: o mês escolhido
// não é guardado entre sessões (nem no navegador); cada abertura começa no mês atual.

export const FUSO_PADRAO = 'America/Sao_Paulo';

export function mesAtual(agora: Date = new Date()): string {
  try {
    const partes = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO_PADRAO, year: 'numeric', month: '2-digit' }).formatToParts(agora);
    const ano = partes.find(p => p.type === 'year')?.value;
    const mes = partes.find(p => p.type === 'month')?.value;
    if (ano && mes) return `${ano}-${mes}`;
  } catch { /* Intl sem fuso: usa o relógio local */ }
  return `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}`;
}
