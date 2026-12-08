'use client';
import { useMemo } from 'react';
import { Target } from 'lucide-react';
import { useMovimentosDoPeriodo } from '@/hooks/use-periodo';
import { useOrcamentoDoMes } from '@/hooks/use-orcamento';
import { useTiposReceita } from '@/components/resumo-por-tipo';
import { formatCompetencia, formatCurrency } from '@/lib/utils';
import { orcamentoConsolidado, pedirAbaOrcamento, planosExtrapolados, type Extrapolado, type ResumoReceita } from '@/lib/orcamento';

/** Conteúdo do card (sem carga): lista até 5 extrapolados e a linha da receita. */
export function ConteudoCardOrcamento({ mes, extrapolados, total, receita, onVerTodos }: {
  mes: string; extrapolados: Extrapolado[]; total: number; receita: ResumoReceita | null; onVerTodos: () => void;
}) {
  return (
    <div className="bg-card rounded-xl border shadow-sm p-4 space-y-3" aria-label="Orçamento do mês">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="font-display font-semibold flex items-center gap-2"><Target className="w-4 h-4 text-primary" /> Planos que extrapolaram em {formatCompetencia(mes)}</h3>
        <button type="button" onClick={onVerTodos} className="text-xs text-primary hover:underline">Ver todos{total > extrapolados.length ? ` (${total})` : ''}</button>
      </div>
      {extrapolados.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum plano extrapolou este mês</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" aria-label="Planos extrapolados">
            <thead><tr className="text-muted-foreground text-xs"><th className="text-left py-1 pr-2 font-medium">Plano</th><th className="text-right py-1 px-2 font-medium">Orçado</th><th className="text-right py-1 px-2 font-medium">Executado</th><th className="text-right py-1 pl-2 font-medium">Passou</th></tr></thead>
            <tbody>
              {extrapolados.map(e => (
                <tr key={e.plano} className="border-t" data-extrapolado={e.plano}>
                  <td className="py-1.5 pr-2 text-xs break-words [overflow-wrap:anywhere]">{e.plano}</td>
                  <td className="py-1.5 px-2 text-right font-mono text-xs whitespace-nowrap">{formatCurrency(e.orcado)}</td>
                  <td className="py-1.5 px-2 text-right font-mono text-xs whitespace-nowrap">{formatCurrency(e.executado)}</td>
                  <td className="py-1.5 pl-2 text-right font-mono text-xs whitespace-nowrap text-red-700 dark:text-red-400 font-semibold">{formatCurrency(e.passou)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {receita && (receita.situacao === 'sem_orcamento'
        ? <p className="text-xs text-muted-foreground" data-receita="sem">Sem orçamento de receita</p>
        : receita.situacao === 'abaixo' && <p className="text-sm text-red-700 dark:text-red-400 font-medium" data-receita="abaixo">Receita abaixo do orçado em {formatCurrency(-(receita.diferenca ?? 0))}</p>)}
    </div>
  );
}

/** Card da Visão Geral: mês da barra do topo, consolidado de todas as empresas liberadas (o orçado é único, "Todas").
 *  Só baixa os lançamentos do mês se houver orçamento gravado. */
export function CardOrcamento({ mes, onNavigate }: { mes: string; onNavigate: (p: string) => void }) {
  const orc = useOrcamentoDoMes(mes);
  const temOrcamento = orc.linhas.length > 0;
  const modo = 'competencia' as const; // o Executado do Orçamento é sempre por competência
  const { movimentos } = useMovimentosDoPeriodo('competencia', temOrcamento ? [mes] : []);
  const { tipos } = useTiposReceita();
  const { extrap, receita } = useMemo(() => {
    const c = orcamentoConsolidado({ movimentos: movimentos ?? [], tipos, linhas: orc.linhas, outras: orc.outras, catalogo: [], mes, modo });
    return { extrap: planosExtrapolados(c.grupos, 5), receita: c.receita };
  }, [movimentos, mes, modo, orc.linhas, orc.outras, tipos]);
  if (orc.carregando) return null;
  return <ConteudoCardOrcamento mes={mes} extrapolados={extrap.itens} total={extrap.total} receita={receita} onVerTodos={() => { pedirAbaOrcamento('resumo'); onNavigate('orcamento'); }} />;
}
