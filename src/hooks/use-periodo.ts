import { useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { buscarMovimentosDoDia, chaveResumo, useStore, type Periodo } from '@/lib/store';
import type { DataReferencia } from '@/lib/calendar-utils';
import type { ResumoMes } from '@/lib/resumo-mes';
import { chavePeriodo, type CriterioPeriodo } from '@/lib/periodo';
import type { Movimento } from '@/lib/types';
import { buscarSaldoDiarioConta, type SaldoConta } from '@/lib/saldo-conta';

/** Lançamentos de um ou mais meses, buscados sob demanda (e guardados em memória). Enquanto a tela estiver
 *  aberta, esses meses não são descartados do cache. Trocar de aba não refaz a consulta se o mês já foi lido. */
export function useMovimentosDoPeriodo(criterio: CriterioPeriodo, meses: string[]): { movimentos: Movimento[]; carregando: boolean; erro?: string } {
  const assinatura = `${criterio}|${meses.filter(m => /^\d{4}-\d{2}$/.test(m)).join(',')}`;
  const chaves = useMemo(() => {
    const [c, lista] = assinatura.split('|');
    return [...new Set(lista ? lista.split(',') : [])].map(m => chavePeriodo(c as CriterioPeriodo, m));
  }, [assinatura]);
  const carregarPeriodo = useStore(s => s.carregarPeriodo);
  const fixarPeriodos = useStore(s => s.fixarPeriodos);
  useEffect(() => {
    const soltar = fixarPeriodos(chaves);
    for (const k of chaves) { const i = k.indexOf(':'); carregarPeriodo(k.slice(0, i) as CriterioPeriodo, k.slice(i + 1)); }
    return soltar;
  }, [chaves, carregarPeriodo, fixarPeriodos]);

  // Só os meses pedidos: mudanças em outros meses do cache não recalculam esta tela.
  const entradas = useStore(useShallow(s => chaves.map(k => s.periodos[k])));
  const anterior = useRef<{ entradas: (Periodo | undefined)[]; resultado: { movimentos: Movimento[]; carregando: boolean; erro?: string } } | null>(null);
  const iguais = anterior.current && anterior.current.entradas.length === entradas.length && anterior.current.entradas.every((e, i) => e === entradas[i]);
  if (!iguais) {
    const movimentos = entradas.length === 1 ? (entradas[0]?.movimentos ?? []) : entradas.flatMap(e => e?.movimentos ?? []);
    anterior.current = {
      entradas,
      resultado: { movimentos, carregando: entradas.some(e => !e || e.status === 'carregando'), erro: entradas.find(e => e?.status === 'erro')?.erro },
    };
  }
  return anterior.current!.resultado;
}

/** Resumo de um mês (totais por dia/conta, classificações, transferências candidatas, despesas em aberto), da função
 *  do banco ou calculado das colunas mínimas. Cache de 3 meses; trocar de aba ou voltar a um mês já visto não refaz
 *  a consulta. Se um lançamento do mês for alterado, o resumo é pedido de novo. */
export function useResumoMes(criterio: CriterioPeriodo, referencia: DataReferencia, mes: string): { resumo?: ResumoMes; carregando: boolean; erro?: string } {
  const valido = /^\d{4}-\d{2}$/.test(mes);
  const chave = valido ? chaveResumo(criterio, referencia, mes) : '';
  const entrada = useStore(s => (chave ? s.resumos[chave] : undefined));
  const carregarResumo = useStore(s => s.carregarResumo);
  const fixarPeriodos = useStore(s => s.fixarPeriodos);
  const ausente = !entrada;
  useEffect(() => {
    if (!chave) return;
    const soltar = fixarPeriodos([chave]);
    if (ausente) carregarResumo(criterio, referencia, mes);
    return soltar;
  }, [chave, ausente, criterio, referencia, mes, carregarResumo, fixarPeriodos]);
  return { resumo: entrada?.resumo, carregando: !!chave && (!entrada || entrada.status === 'carregando'), erro: entrada?.erro };
}

/** Lançamentos de um dia (lista do dia), buscados só quando o dia é aberto, com filtro no servidor. */
export function useMovimentosDoDia(dia: string | null, referencia: DataReferencia, versao = 0): { movimentos: Movimento[]; carregando: boolean } {
  const [estado, setEstado] = useState<{ chave: string; movimentos: Movimento[] }>({ chave: '', movimentos: [] });
  const chave = dia ? `${referencia}:${dia}:${versao}` : '';
  useEffect(() => {
    if (!dia) return;
    let ativo = true;
    buscarMovimentosDoDia(dia, referencia).then(movimentos => { if (ativo) setEstado({ chave, movimentos }); }).catch(e => { console.error(e); if (ativo) setEstado({ chave, movimentos: [] }); });
    return () => { ativo = false; };
  }, [chave]); // eslint-disable-line react-hooks/exhaustive-deps
  return { movimentos: estado.chave === chave ? estado.movimentos : [], carregando: !!chave && estado.chave !== chave };
}

/** Saldo dia a dia de uma conta no mês (função saldo_diario_conta, ~30 linhas, cache por mês). Sem a função no
 *  banco, devolve null e a tela usa o cálculo anterior (resumo de saldos). */
export function useSaldoDiarioConta(mes: string, contaId: number | null | undefined, referencia: DataReferencia): { saldo: SaldoConta | null; carregando: boolean } {
  const chave = contaId != null && /^\d{4}-\d{2}$/.test(mes) ? `${mes}|${contaId}|${referencia}` : '';
  const [estado, setEstado] = useState<{ chave: string; saldo: SaldoConta | null }>({ chave: '', saldo: null });
  useEffect(() => {
    if (!chave || contaId == null) return;
    let ativo = true;
    buscarSaldoDiarioConta(mes, contaId, referencia).then(saldo => { if (ativo) setEstado({ chave, saldo }); });
    return () => { ativo = false; };
  }, [chave]); // eslint-disable-line react-hooks/exhaustive-deps
  return { saldo: estado.chave === chave ? estado.saldo : null, carregando: !!chave && estado.chave !== chave };
}
