// Horários das rotinas agendadas, para o "próxima" do Painel de status (/painel e GET /api/painel/status).
// ATENÇÃO: esta lista precisa acompanhar o pg_cron do banco (tabela cron.job; nomes e horários reais em docs/agendamentos.md).
// Os horários do cron estão em UTC; Brasília = UTC−3 (sem horário de verão). Rotina sem job: crons vazio (o painel mostra "—").
// Uma rotina pode ter mais de um horário (ex.: Programação SISGP de manhã e ao meio-dia): a próxima é a mais cedo.
export type ChaveRotina = 'ixc-ibl-mes' | 'ixc-ibl-completa' | 'ixc-mlnet-mes' | 'ixc-mlnet-completa'
  | 'receitas-sisgp' | 'despesas-sisgp' | 'programacao-sisgp' | 'exportacao-sheets' | 'cobranca-baixas';

export type RotinaAgenda = { chave: ChaveRotina; nome: string; crons: string[] };

export const AGENDA_PAINEL: RotinaAgenda[] = [
  { chave: 'ixc-ibl-mes', nome: 'IXC IBL NET (mês)', crons: ['5 10,12,14,16,18,20,22 * * 1-6'] },          // ixc-mes-ibl
  { chave: 'ixc-ibl-completa', nome: 'IXC IBL NET (completa)', crons: ['10 9 * * *'] },                     // ixc-completa-ibl
  { chave: 'ixc-mlnet-mes', nome: 'IXC ML NET (mês)', crons: ['0 10,12,14,16,18,20,22 * * 1-6'] },          // ixc-mes-mlnet
  { chave: 'ixc-mlnet-completa', nome: 'IXC ML NET (completa)', crons: ['0 9 * * *'] },                     // ixc-completa-mlnet
  { chave: 'receitas-sisgp', nome: 'Receitas SISGP', crons: ['35 11,14 * * 1-6'] },                        // sisgp-importacao
  { chave: 'despesas-sisgp', nome: 'Despesas SISGP', crons: [] },                                          // sem job no cron
  { chave: 'programacao-sisgp', nome: 'Programação SISGP', crons: ['45 10 * * 1-6', '30 15 * * 1-6'] },    // programacao-sisgp, programacao-sisgp-meiodia
  { chave: 'exportacao-sheets', nome: 'Exportação Sheets', crons: ['20 10-22 * * 1-6'] },                   // sheets-exportacao
  // Uma rotina só: a rodada recalcula IXC e SISGP juntos, então os três jobs aparecem na mesma linha.
  { chave: 'cobranca-baixas', nome: 'Cobrança de baixas', crons: ['25 10,12,14,16,18,20,22 * * 1-6', '55 10 * * 1-6', '40 15 * * 1-6'] }, // cobranca-baixas-ixc, cobranca-baixas-sisgp, cobranca-baixas-sisgp-meiodia
];

/** Valores de um campo do cron ("*", "5", "1-6", "10,12", "10-22"). */
function valores(campo: string, min: number, max: number): number[] {
  if (campo === '*') return Array.from({ length: max - min + 1 }, (_, i) => min + i);
  const out = new Set<number>();
  for (const parte of campo.split(',')) {
    const [a, b] = parte.split('-').map(Number);
    if (!Number.isFinite(a)) continue;
    for (let v = a; v <= (Number.isFinite(b) ? b : a); v++) if (v >= min && v <= max) out.add(v);
  }
  return [...out].sort((x, y) => x - y);
}

/** Próxima execução (estritamente depois de `agora`) de um cron "min hora * * dow" em UTC. null sem cron. */
export function proximaExecucao(cron: string | null | undefined, agora: Date): Date | null {
  if (!cron) return null;
  const [m, h, , , d] = cron.trim().split(/\s+/);
  const minutos = valores(m, 0, 59); const horas = valores(h, 0, 23);
  const dias = new Set(valores(d ?? '*', 0, 7).map(v => v % 7));
  const base = Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth(), agora.getUTCDate());
  for (let dia = 0; dia <= 8; dia++) {
    const inicioDia = new Date(base + dia * 86_400_000);
    if (!dias.has(inicioDia.getUTCDay())) continue;
    for (const hh of horas) for (const mm of minutos) {
      const t = inicioDia.getTime() + hh * 3_600_000 + mm * 60_000;
      if (t > agora.getTime()) return new Date(t);
    }
  }
  return null;
}

/** Próxima execução de uma rotina (entre os seus horários). null se não tem nenhum horário. */
export function proximaDaRotina(crons: readonly string[], agora: Date): Date | null {
  let melhor: Date | null = null;
  for (const c of crons) {
    const p = proximaExecucao(c, agora);
    if (p && (!melhor || p < melhor)) melhor = p;
  }
  return melhor;
}

/** ISO-8601 no horário de Brasília: 2026-11-29T16:02:00-03:00. */
export function isoBrasilia(d: Date): string {
  return new Date(d.getTime() - 3 * 3_600_000).toISOString().slice(0, 19) + '-03:00';
}
