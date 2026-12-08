// Transferências entre contas do grupo: plano "Transferencias bancarias entre filiais", "Repasse" ou "Aporte" (nome exato,
// sem acento e sem diferenciar maiúsculas), ou classificação
// "REPASSES ( D )" / "REPASSES ( C )" (sem acento e sem diferenciar maiúsculas). Não são receita nem despesa: ficam
// fora dos totais da Visão Geral, do Resumo por tipo e do Orçamento; continuam na Conciliação, no Calendário e em
// Contas a Pagar (para conciliar e para o histórico).

const norm = (s?: string | null) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
export const PLANOS_TRANSFERENCIA = ['Transferencias bancarias entre filiais', 'Repasse', 'Aporte'] as const;
const PLANOS = new Set(PLANOS_TRANSFERENCIA.map(norm));
/** Plano "Aporte" pelo nome exato (sem acento, sem diferenciar maiúsculas): "Aporte de capital" não casa. */
export const ehPlanoAporte = (plano?: string | null) => norm(plano) === 'APORTE';

export function ehTransferenciaDoGrupo(m: { classificacao?: string | null; planoContas?: string | null; plano?: string | null } | null | undefined): boolean {
  if (!m) return false;
  if (PLANOS.has(norm(m.planoContas ?? m.plano))) return true;
  const c = norm(m.classificacao).replace(/[^A-Z]+/g, ' ').trim();
  return c === 'REPASSES C' || c === 'REPASSES D';
}
