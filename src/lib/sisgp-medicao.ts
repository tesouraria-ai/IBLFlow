// Medição de desempenho da programação SISGP: tempo de cada etapa, no console e na tela (para conferir os números).
export type RegistroTempo = { etapa: string; ms: number };
const registros: RegistroTempo[] = [];

export function registrarTempo(etapa: string, ms: number): void {
  const r = { etapa, ms: Math.round(ms) };
  registros.push(r);
  if (typeof console !== 'undefined') console.info(`[SISGP] ${etapa}: ${r.ms} ms`);
}
/** Mede uma etapa síncrona. */
export function medir<T>(etapa: string, fn: () => T): T {
  const t = performance.now();
  try { return fn(); } finally { registrarTempo(etapa, performance.now() - t); }
}
/** Mede uma etapa assíncrona (rede, leitura). */
export async function medirAsync<T>(etapa: string, fn: () => Promise<T>): Promise<T> {
  const t = performance.now();
  try { return await fn(); } finally { registrarTempo(etapa, performance.now() - t); }
}
export const temposRegistrados = (): RegistroTempo[] => [...registros];
export function limparTempos(): void { registros.length = 0; }
