'use client';
// Card "Comparativo dia a dia" (tela Comparativo): duas competências lado a lado, dia 1 a 31, com "Antes" (pagos antes
// do mês) no topo e 32, 33, … (pagos depois do mês) no fim. Por dia: Saídas = Executado do Orçamento; Entradas = receitas
// da aba Receitas (diasDoComparativo). Sem saldo bancário.
import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { SelectBusca } from '@/components/select-busca';
import { useTiposReceita } from '@/components/resumo-por-tipo';
import { useMovimentosDoPeriodo } from '@/hooks/use-periodo';
import { useCargasDoMes } from '@/hooks/use-totais-mes';
import { acumulados, csvDiaADia, dataCurta, diasDoComparativo, diferenca, linhasDiaADia, METRICAS, ROTULO_METRICA, totalDaColuna, type Celula, type Metrica } from '@/lib/comparativo-dia-a-dia';
import { formatCurrency } from '@/lib/utils';
import type { Movimento } from '@/lib/types';

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const nomeMes = (m: string) => { const [a, mm] = m.split('-').map(Number); return `${MESES[mm - 1]}/${a}`; };

/** Dias de uma competência: lançamentos do mês (competência), com a mesma regra do Executado e da aba Receitas. */
function useDiasDaCompetencia(mes: string, filtro: (m: Movimento) => boolean) {
  const { movimentos, carregando } = useMovimentosDoPeriodo('competencia', [mes]);
  const { tipos } = useTiposReceita();
  // Base do abatimento do Retorno: a mesma carga por mês do cache (não busca de novo o que os 3 meses já trazem).
  const { cargas, carregando: carregandoCargas } = useCargasDoMes(mes);
  const baseAbatimento = cargas?.baseAbatimento;
  const dias = useMemo(() => diasDoComparativo(movimentos ?? [], tipos, mes, baseAbatimento ?? [], filtro), [movimentos, tipos, mes, baseAbatimento, filtro]);
  return { dias, carregando: !!carregando || carregandoCargas };
}

export function ComparativoDiaADia({ mesA, setMesA, mesB, setMesB, meses, filtro, conta }: {
  mesA: string; setMesA: (m: string) => void; mesB: string; setMesB: (m: string) => void; meses: string[];
  filtro: (m: Movimento) => boolean; conta?: string;
}) {
  const [metrica, setMetrica] = useState<Metrica>('resultado');
  const A = useDiasDaCompetencia(mesA, filtro);
  const B = useDiasDaCompetencia(mesB, filtro);
  const linhas = useMemo(() => linhasDiaADia(mesA, A.dias, mesB, B.dias), [mesA, A.dias, mesB, B.dias]);
  const totalA = totalDaColuna(linhas, 'a', metrica), totalB = totalDaColuna(linhas, 'b', metrica);
  // Acumulado da métrica em cada linha (soma desde a primeira linha; dia que não existe repete o anterior).
  const accA = useMemo(() => acumulados(linhas, 'a', metrica), [linhas, metrica]);
  const accB = useMemo(() => acumulados(linhas, 'b', metrica), [linhas, metrica]);
  const opcoes = (m: string) => (meses.includes(m) ? meses : [m, ...meses]);
  const exportar = () => {
    const url = URL.createObjectURL(new Blob([csvDiaADia(linhas, nomeMes(mesA), nomeMes(mesB))], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a'); a.href = url; a.download = `comparativo_dia_a_dia_${mesA}_x_${mesB}${conta ? `_${conta.replace(/[^\w]+/g, '_')}` : ''}.csv`; a.click(); URL.revokeObjectURL(url);
  };
  const cor = (v: number) => (metrica === 'saidas' ? 'text-red-700 dark:text-red-400' : v >= 0 ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400');
  const acumulado = (v: number, lado: 'a' | 'b') => (
    <td className="p-1 sm:p-2 text-right align-top border-r" data-acumulado={lado}><span className={`block font-mono text-xs sm:text-sm ${cor(v)}`}>{formatCurrency(v)}</span></td>
  );
  const celula = (c: Celula | null) => c ? (
    <td className="p-1 sm:p-2 text-right align-top" data-data={c.data}>
      <span className={`block font-mono text-xs sm:text-sm ${cor(c[metrica])}`}>{formatCurrency(c[metrica])}</span>
      <span className="block text-[10px] text-muted-foreground whitespace-nowrap">{dataCurta(c.data)}</span>
      {c.outroMes && <span className="block text-[10px] text-muted-foreground/80 italic" data-pago-outro-mes>pago em outro mês</span>}
    </td>
  ) : <td className="p-1 sm:p-2 text-center text-muted-foreground align-top" data-sem-dia>—</td>;
  const dif = (a: number | null, b: number | null, tipo: 'dia' | 'acumulada') => {
    const d = diferenca(a, b, metrica);
    if (!d) return <td className="p-1 sm:p-2 text-center text-muted-foreground align-top" data-diferenca={tipo}>—</td>;
    const classe = d.melhor === null ? 'text-muted-foreground' : d.melhor ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400';
    return (
      <td className={`p-1 sm:p-2 text-right align-top ${classe}`} data-diferenca={tipo}>
        <span className="block font-mono text-xs sm:text-sm">{formatCurrency(d.valor)}</span>
        <span className="block text-[10px]">{d.pct === null ? '—' : `${d.pct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`}</span>
      </td>
    );
  };
  return (
    <div className="bg-card rounded-xl border shadow-sm overflow-hidden" aria-label="Comparativo dia a dia" role="region">
      <div className="p-4 border-b flex flex-wrap items-end gap-3">
        <h3 className="font-display font-semibold w-full">Comparativo dia a dia</h3>
        <label className="text-sm space-y-1"><span className="block">Mês A</span>
          <SelectBusca value={mesA} onChange={e => setMesA(e.target.value)} className="field min-w-[120px]" aria-label="Mês A">{opcoes(mesA).map(m => <option key={m} value={m}>{nomeMes(m)}</option>)}</SelectBusca>
        </label>
        <label className="text-sm space-y-1"><span className="block">Mês B</span>
          <SelectBusca value={mesB} onChange={e => setMesB(e.target.value)} className="field min-w-[120px]" aria-label="Mês B">{opcoes(mesB).map(m => <option key={m} value={m}>{nomeMes(m)}</option>)}</SelectBusca>
        </label>
        <div className="flex rounded-lg border overflow-hidden text-xs" role="group" aria-label="Métrica">
          {METRICAS.map(m => (
            <button key={m} type="button" aria-pressed={metrica === m} onClick={() => setMetrica(m)}
              className={`px-3 py-1.5 ${metrica === m ? 'bg-primary text-primary-foreground' : 'bg-card hover:bg-muted'}`}>{ROTULO_METRICA[m]}</button>
          ))}
        </div>
        <button onClick={exportar} className="ml-auto text-xs px-3 py-1.5 rounded-lg border flex items-center gap-1.5"><Download className="w-3.5 h-3.5" /> CSV</button>
        <p className="text-xs text-muted-foreground w-full">Competências {nomeMes(mesA)} e {nomeMes(mesB)}, cada lançamento no dia do pagamento (sem saldo bancário). Saídas: despesas do orçamento pagas, sem retiradas, transferências, repasses, canceladas e rejeitadas (= Executado do Orçamento). Entradas: receitas da aba Receitas, sem Depósitos, Sem tipo e Outras Receitas, com o Retorno abatido dos depósitos via boleto. Resultado = Entradas − Saídas. "Antes" e os dias 32 em diante são pagos fora do mês da competência. Diferença = A − B{metrica === 'saidas' ? ' (em Saídas, menor é melhor)' : ''}.</p>
      </div>
      {/* Só rolagem vertical: as colunas dos meses ficam lado a lado também em tela estreita. */}
      <div className="max-h-[560px] overflow-y-auto overflow-x-hidden">
        <table className="w-full table-fixed text-sm" aria-label="Comparativo dia a dia">
          <colgroup><col className="w-10 sm:w-14" /><col /><col /><col /><col /><col /><col /></colgroup>
          <thead className="bg-muted sticky top-0 z-10">
            <tr>
              <th rowSpan={2} className="text-left p-1 sm:p-2 font-medium align-bottom">Dia</th>
              <th colSpan={2} className="text-center p-1 sm:p-2 font-medium border-r">{nomeMes(mesA)}</th>
              <th colSpan={2} className="text-center p-1 sm:p-2 font-medium border-r">{nomeMes(mesB)}</th>
              <th colSpan={2} className="text-center p-1 sm:p-2 font-medium">Diferença (A − B)</th>
            </tr>
            <tr className="text-[11px] text-muted-foreground">
              <th className="text-right px-1 sm:px-2 pb-1 font-normal">do dia</th><th className="text-right px-1 sm:px-2 pb-1 font-normal border-r">acumulado</th>
              <th className="text-right px-1 sm:px-2 pb-1 font-normal">do dia</th><th className="text-right px-1 sm:px-2 pb-1 font-normal border-r">acumulado</th>
              <th className="text-right px-1 sm:px-2 pb-1 font-normal">do dia</th><th className="text-right px-1 sm:px-2 pb-1 font-normal">acumulada</th>
            </tr>
          </thead>
          <tbody>
            {(A.carregando || B.carregando) && <tr><td colSpan={7} className="p-3 text-center text-xs text-muted-foreground">carregando…</td></tr>}
            {linhas.map((l, i) => (
              <tr key={l.chave} className={`border-t ${l.tipo !== 'dia' ? 'bg-muted/30' : ''}`} data-linha={l.chave}>
                <td className={`p-1 sm:p-2 align-top ${l.tipo === 'dia' ? 'font-mono' : 'text-xs text-muted-foreground'}`}>{l.rotulo}</td>
                {celula(l.a)}{acumulado(accA[i]!, 'a')}
                {celula(l.b)}{acumulado(accB[i]!, 'b')}
                {dif(l.a ? l.a[metrica] : null, l.b ? l.b[metrica] : null, 'dia')}{dif(accA[i]!, accB[i]!, 'acumulada')}
              </tr>
            ))}
          </tbody>
          <tfoot><tr className="border-t-2 bg-muted/40 font-semibold" data-total>
            <td className="p-1 sm:p-2">Total</td>
            <td className={`p-1 sm:p-2 text-right font-mono text-xs sm:text-sm ${cor(totalA)}`}>{formatCurrency(totalA)}</td>
            {acumulado(totalA, 'a')}
            <td className={`p-1 sm:p-2 text-right font-mono text-xs sm:text-sm ${cor(totalB)}`}>{formatCurrency(totalB)}</td>
            {acumulado(totalB, 'b')}
            {dif(totalA, totalB, 'dia')}{dif(totalA, totalB, 'acumulada')}
          </tr></tfoot>
        </table>
      </div>
    </div>
  );
}
