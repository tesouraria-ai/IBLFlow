'use client';
// Totais de receitas e despesas de um mês com a regra da Visão Geral (src/lib/resumo-mes.ts → resumosDosTotais).
// Usado pela Visão Geral e pelo Comparativo (3 meses comparados e 2 calendários em lista): o resumo do mês e as cargas
// extras ficam no cache do store por mês e são reaproveitados (nunca se busca o mesmo mês duas vezes).
import { useEffect, useMemo } from 'react';
import { chaveCargas, useStore } from '@/lib/store';
import { useResumoMes } from '@/hooks/use-periodo';
import { resumosDosTotais, type CargasDoMes, type ResumoMes } from '@/lib/resumo-mes';
import type { CriterioPeriodo } from '@/lib/periodo';
import type { DataReferencia } from '@/lib/calendar-utils';

/** Cargas extras do mês (transferências, em aberto, depósitos/outras receitas, base do abatimento, retiradas). */
export function useCargasDoMes(mes: string): { cargas?: CargasDoMes; carregando: boolean } {
  const chave = /^\d{4}-\d{2}$/.test(mes) ? chaveCargas(mes) : '';
  const entrada = useStore(s => (chave ? s.cargas[chave] : undefined));
  const carregarCargas = useStore(s => s.carregarCargas);
  const fixarPeriodos = useStore(s => s.fixarPeriodos);
  const pedir = !entrada || !!entrada.falhou;
  useEffect(() => {
    if (!chave) return;
    const soltar = fixarPeriodos([chave]);
    if (pedir) void carregarCargas(mes);
    return soltar;
  }, [chave]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (chave && !entrada) void carregarCargas(mes); }, [chave, entrada, carregarCargas, mes]); // saiu do cache (invalidação): pede de novo
  return { cargas: entrada?.status === 'ok' ? entrada.cargas : undefined, carregando: !!chave && entrada?.status !== 'ok' };
}

/** Resumo do mês e os resumos dos totais (`resumo`: sem transferências; `resumoPago`: base dos totais). */
export function useTotaisDoMes(criterio: CriterioPeriodo, referencia: DataReferencia, mes: string): {
  bruto?: ResumoMes; cargas?: CargasDoMes; resumo?: ResumoMes; resumoPago?: ResumoMes; carregando: boolean; erro?: string;
} {
  const r = useResumoMes(criterio, referencia, mes);
  const c = useCargasDoMes(mes);
  const resumos = useMemo(() => (r.resumo && c.cargas ? resumosDosTotais(r.resumo, c.cargas) : {}), [r.resumo, c.cargas]);
  return { bruto: r.resumo, cargas: c.cargas, ...resumos, carregando: r.carregando || c.carregando, erro: r.erro };
}
