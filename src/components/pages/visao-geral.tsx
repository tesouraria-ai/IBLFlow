'use client';
import { IndicadorCarregamento } from '@/components/indicador-carregamento';
import { useStore } from '@/lib/store';
import { foraDaConciliacao } from '@/lib/conta-conciliacao';
import { formatCompetencia, formatCurrency, formatDate, movimentoPertenceEmpresa } from '@/lib/utils';
import { AlertTriangle, Clock, CalendarDays, CheckCircle2, TrendingUp, TrendingDown, Scale, Activity, HandCoins } from 'lucide-react';
import { useTotaisDoMes } from '@/hooks/use-totais-mes';
import { totaisDoResumo } from '@/lib/resumo-mes';
import { conciliacaoDoMes } from '@/lib/pendencias-calendario';
import { CardOrcamento } from '@/components/card-orcamento';
import { OBS_RETORNO_ABATIDO } from '@/lib/abatimento-retorno';
import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import { formatoCarga } from '@/components/valor-carga';

interface Props { onNavigate: (p: string) => void; }

const COR_RECEITA = '#16a34a';
const COR_DESPESA = '#dc2626';
const DIAS_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

function hojeLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function somarDias(data: string, dias: number): string {
  const [y, m, d] = data.split('-').map(Number);
  const nova = new Date(y, m - 1, d + dias);
  return `${nova.getFullYear()}-${String(nova.getMonth() + 1).padStart(2, '0')}-${String(nova.getDate()).padStart(2, '0')}`;
}



function Vazio() {
  return <div className="h-[300px] flex items-center justify-center text-sm text-muted-foreground">Sem lançamentos nesta competência</div>;
}

// Gráficos sob demanda (recharts fora do carregamento inicial).
const GraficoReceitasDespesas = lazy(() => import('./visao-geral-graficos').then(m => ({ default: m.GraficoReceitasDespesas })));
const BarrasHorizontais = lazy(() => import('./visao-geral-graficos').then(m => ({ default: m.BarrasHorizontais })));

export function VisaoGeral({ onNavigate }: Props) {
  const { atividades, mesAno, setMesAno, empresaSelecionada, modoCompetencia } = useStore();
  const bancos = useStore(s => s.bancos);
  // Card de conciliação: só as contas que entram na conciliação (Contas Bancárias); os totais do mês não mudam.
  const fora = useMemo(() => foraDaConciliacao((bancos ?? []) as any[]), [bancos]);
  const competencia = mesAno ?? hojeLocal().slice(0, 7);
  // Visão Competência: mês = coluna Competencia (vazia → mês do pagamento). Visão Caixa: mês do pagamento.
  const criterio = modoCompetencia ? 'competencia' : 'pagamento';
  // Só o RESUMO do mês (totais calculados no servidor; cache de 3 meses): nenhum lançamento é baixado aqui.
  // Resumo do mês (servidor) + cargas extras do mês, com cache por mês (mesma regra e mesmo cache do Comparativo):
  //  - transferências entre contas do grupo (REPASSES / planos de transferência, inclusive Aporte) fora de tudo;
  //  - totais (cards, gráficos, categorias, resumo diário) só com PAGOS, sem REPASSES, sem os planos "Depósitos" e
  //    "Outras Receitas" (com o abatimento do Retorno pelos depósitos via boleto); alertas usam o resumo com os em aberto.
  const { resumo, resumoPago, carregando, erro: erroResumo } = useTotaisDoMes(criterio, 'pagamento', competencia);
  // Card de conciliação: o resumo de PAGAMENTO do mês (o mesmo do aviso do Calendário), qualquer que seja a visão.
  // Conciliação: o resumo BRUTO do mês (com as transferências entre contas do grupo), como o aviso do Calendário.
  const { bruto: brutoPagamento } = useTotaisDoMes('pagamento', 'pagamento', competencia);
  // Números dos cartões: esqueleto enquanto carrega, "—" depois de erro (nunca R$ 0,00 / 0 lançamentos falsos).
  const v = formatoCarga({ carregando, erro: erroResumo });
  const hoje = hojeLocal();
  const em7dias = somarDias(hoje, 7);
  const filtro = useMemo(() => (m: any) => movimentoPertenceEmpresa(m, empresaSelecionada), [empresaSelecionada]);
  const passa = (c: { banco: string; empresaNome: string; filial: string }) => filtro({ banco: c.banco, empresaNome: c.empresaNome, filial: c.filial });

  // Totais dos cards: a mesma função que o Comparativo usa (totaisDoResumo).
  const totais = useMemo(() => totaisDoResumo(resumoPago, filtro), [resumoPago, filtro]);
  const { classesReceitas, classesDespesas } = totais;
  const totalReceitas = classesReceitas.total;
  const totalDespesas = classesDespesas.total;
  const pagosEmOutroMesQtd = modoCompetencia ? classesReceitas.outroMes + classesDespesas.outroMes : 0;

  const alertas = useMemo(() => {
    const abertas = (resumo?.abertas ?? []).filter(passa);
    const somar = (l: typeof abertas) => ({ count: l.reduce((t, a) => t + a.qtd, 0), valor: Math.round(l.reduce((t, a) => t + a.total, 0) * 100) / 100 });
    return {
      vencidos: somar(abertas.filter(a => a.vencimento < hoje)),
      venceHoje: somar(abertas.filter(a => a.vencimento === hoje)),
      proximos7: somar(abertas.filter(a => a.vencimento > hoje && a.vencimento <= em7dias)),
      // Mesma regra do aviso do Calendário (conciliacaoDoMes, sobre o bruto): só pagos; em aberto não mexe no número.
      conciliacao: conciliacaoDoMes(brutoPagamento, hoje, passa, fora),
    };
  }, [resumo, brutoPagamento, filtro, hoje, em7dias, fora]); // eslint-disable-line react-hooks/exhaustive-deps

  const receitasXDespesas = [
    { nome: 'Receitas', total: Math.round(totalReceitas * 100) / 100, cor: COR_RECEITA },
    { nome: 'Despesas', total: Math.round(totalDespesas * 100) / 100, cor: COR_DESPESA },
  ];
  const paraBarras = (m: Map<string, number>) => [...m.entries()].map(([nome, total]) => ({ nome, total })).sort((a, b) => b.total - a.total);
  const despesasPorClassificacao = useMemo(() => paraBarras(classesDespesas.porGrupo), [classesDespesas]);
  const receitasPorPlano = useMemo(() => paraBarras(classesReceitas.porGrupo), [classesReceitas]);

  // Resumo diário: cada lançamento no dia da data de pagamento (ou vencimento / lançamento).
  const resumoDiario = useMemo(() => {
    const [ano, mes] = competencia.split('-').map(Number);
    const diasNoMes = new Date(ano, mes, 0).getDate();
    const dias = Array.from({ length: diasNoMes }, (_, i) => {
      const data = `${competencia}-${String(i + 1).padStart(2, '0')}`;
      return { data, semana: DIAS_SEMANA[new Date(ano, mes - 1, i + 1).getDay()], receitas: 0, despesas: 0 };
    });
    const fora = { receitas: 0, despesas: 0 };
    for (const g of resumoPago?.dias ?? []) {
      if (!passa(g)) continue;
      const alvo = g.dia.startsWith(competencia) ? dias[Number(g.dia.slice(8, 10)) - 1] : fora;
      if (!alvo) continue;
      alvo.receitas += g.receitas;
      alvo.despesas += g.despesas;
    }
    return { dias, fora };
  }, [resumoPago, filtro, competencia]); // eslint-disable-line react-hooks/exhaustive-deps

  // Cards do topo: RETIRADAS DOS SÓCIOS saem de Despesas e vão para o card Retiradas. Resultado = Receitas − Despesas −
  // Retiradas (resultadoDasTotais, em resumo-mes.ts). Gráficos e resumo diário continuam como estavam.
  const cards = useMemo(() => ({ despesas: totais.despesas, retiradas: totais.retiradas, resultado: totais.resultado }), [totais]);

  return (
    <div className="space-y-6">
      <IndicadorCarregamento ativo={!!carregando} texto="Carregando o mês…" />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">Visão Geral</h1>
          <p className="text-sm text-muted-foreground mt-1">{modoCompetencia ? 'Receitas e despesas por competência (coluna Competencia; vazia → mês do pagamento)' : 'Receitas e despesas pelo mês do pagamento (visão Caixa)'} · {formatCompetencia(competencia)}{carregando && ' · carregando…'}</p>
          {pagosEmOutroMesQtd > 0 && <p className="text-xs text-amber-800 mt-0.5">{pagosEmOutroMesQtd} lançamento(s) desta competência foram pagos em outro mês.</p>}
        </div>
      </div>

      {/* Totais da competência */}
      <div className="cf-carga grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4" data-cards-totais data-carregando={!!carregando}>
        <TotalCard titulo="Receitas" icon={TrendingUp} valor={v(totalReceitas)} cor="text-green-700" iconCor="text-green-600" />
        <TotalCard titulo="Despesas" icon={TrendingDown} valor={v(cards.despesas)} cor="text-red-700" iconCor="text-red-600" />
        <TotalCard titulo="Retiradas" icon={HandCoins} valor={v(cards.retiradas)} cor="text-amber-700 dark:text-amber-300" iconCor="text-amber-600" />
        <TotalCard titulo="Resultado" icon={Scale} valor={v(cards.resultado)} cor={cards.resultado >= 0 ? 'text-green-700' : 'text-red-700'} iconCor="text-primary" dica="Receitas − Despesas − Retiradas" />
      </div>
      {(resumoPago?.abatimentoRetorno ?? 0) !== 0 && <p className="text-xs text-muted-foreground -mt-3" data-obs-retorno>{OBS_RETORNO_ABATIDO}.</p>}

      {/* Alertas de despesas da competência */}
      <div className="cf-carga grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4" data-carregando={!!carregando}>
        <SummaryCard title="Vencidos" icon={AlertTriangle} color="destructive" value={v(alertas.vencidos.valor)} subtitle={<>{v(alertas.vencidos.count, String)} lançamentos</>} />
        <SummaryCard title="Vencendo Hoje" icon={Clock} color="warning" value={v(alertas.venceHoje.valor)} subtitle={<>{v(alertas.venceHoje.count, String)} lançamentos</>} />
        <SummaryCard title="Próximos 7 dias" icon={CalendarDays} color="info" value={v(alertas.proximos7.valor)} subtitle={<>{v(alertas.proximos7.count, String)} previstos</>} />
        <SummaryCard
          title="Conciliação" icon={CheckCircle2}
          color={alertas.conciliacao.pct === null ? 'info' : alertas.conciliacao.pct >= 80 ? 'success' : alertas.conciliacao.pct >= 50 ? 'warning' : 'destructive'}
          value={v(alertas.conciliacao.pct ?? 0, n => (alertas.conciliacao.pct === null ? '—' : `${n}%`))} subtitle={<>{v(alertas.conciliacao.pendentes, String)} pendentes</>}
        />
      </div>

      <CardOrcamento mes={competencia} onNavigate={onNavigate} />

      {/* Gráficos */}
      <div className="cf-carga grid grid-cols-1 xl:grid-cols-3 gap-4" data-carregando={!!carregando}>
        <ChartCard titulo="Receitas × Despesas" subtitulo={`Competência ${formatCompetencia(competencia)}`}>
          {totalReceitas + totalDespesas === 0 ? <Vazio /> : (
            <Suspense fallback={<div className="h-[300px]" />}>
              <GraficoReceitasDespesas dados={receitasXDespesas} />
            </Suspense>
          )}
        </ChartCard>

        <ChartCard titulo="Despesas por classificação" subtitulo="Centros de custo da competência">
          <Suspense fallback={<div className="h-[300px]" />}><BarrasHorizontais dados={despesasPorClassificacao} cor={COR_DESPESA} /></Suspense>
        </ChartCard>

        <ChartCard titulo="Receitas por plano de contas" subtitulo="Planos de receita da competência">
          <Suspense fallback={<div className="h-[300px]" />}><BarrasHorizontais dados={receitasPorPlano} cor={COR_RECEITA} /></Suspense>
        </ChartCard>
      </div>

      {/* Resumo diário (a tabela inteira esmaece enquanto carrega; as linhas não animam) */}
      <div className="cf-carga bg-card rounded-xl shadow-sm border border-border" data-carregando={!!carregando}>
        <div className="p-5 pb-3">
          <h3 className="font-display font-semibold">Resumo por dia</h3>
          <p className="text-xs text-muted-foreground mt-1">Totais diários de {formatCompetencia(competencia)}, pela data de pagamento (ou vencimento, quando ainda não pago).</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th className="text-left py-2 px-4 font-medium">Dia</th>
                <th className="text-right py-2 px-4 font-medium">Receitas</th>
                <th className="text-right py-2 px-4 font-medium">Despesas</th>
                <th className="text-right py-2 px-4 font-medium">Saldo do dia</th>
              </tr>
            </thead>
            <tbody>
              {resumoDiario.dias.map(d => {
                const saldo = d.receitas - d.despesas;
                const vazio = d.receitas === 0 && d.despesas === 0;
                return (
                  <tr key={d.data} className={`border-t border-border/60 ${vazio ? 'text-muted-foreground' : ''} ${d.data === hoje ? 'bg-primary/5' : ''}`}>
                    <td className="py-2 px-4 whitespace-nowrap">{formatDate(d.data)} <span className="text-xs text-muted-foreground">{d.semana}</span></td>
                    <td className="py-2 px-4 text-right font-mono text-green-700">{d.receitas ? formatCurrency(d.receitas) : '-'}</td>
                    <td className="py-2 px-4 text-right font-mono text-red-700">{d.despesas ? formatCurrency(d.despesas) : '-'}</td>
                    <td className={`py-2 px-4 text-right font-mono font-medium ${saldo > 0 ? 'text-green-700' : saldo < 0 ? 'text-red-700' : ''}`}>{vazio ? '-' : formatCurrency(saldo)}</td>
                  </tr>
                );
              })}
              {(resumoDiario.fora.receitas !== 0 || resumoDiario.fora.despesas !== 0) && (
                <tr className="border-t border-border/60 italic">
                  <td className="py-2 px-4" title="Lançamentos com competência alterada manualmente, cuja data cai fora do mês">Datas fora do mês (competência ajustada)</td>
                  <td className="py-2 px-4 text-right font-mono text-green-700">{formatCurrency(resumoDiario.fora.receitas)}</td>
                  <td className="py-2 px-4 text-right font-mono text-red-700">{formatCurrency(resumoDiario.fora.despesas)}</td>
                  <td className="py-2 px-4 text-right font-mono">{formatCurrency(resumoDiario.fora.receitas - resumoDiario.fora.despesas)}</td>
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr className="border-t-2 bg-muted/30 font-semibold">
                <td className="py-2 px-4">Total do mês</td>
                <td className="py-2 px-4 text-right font-mono text-green-700">{formatCurrency(totalReceitas)}</td>
                <td className="py-2 px-4 text-right font-mono text-red-700">{formatCurrency(totalDespesas)}</td>
                <td className={`py-2 px-4 text-right font-mono ${cards.resultado >= 0 ? 'text-green-700' : 'text-red-700'}`}>{formatCurrency(cards.resultado)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Atividade recente */}
      <div className="bg-card rounded-xl p-5 shadow-sm border border-border">
        <h3 className="font-display font-semibold mb-4">Atividade Recente</h3>
        <div className="space-y-3">
          {(atividades ?? []).slice(0, 5).map((a: any) => (
            <div key={a?.id} className="flex items-center gap-3 text-sm">
              <Activity className="w-4 h-4 text-muted-foreground flex-shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="font-medium truncate">{a?.descricao ?? '-'}</p>
                <p className="text-xs text-muted-foreground">{formatDate(a?.data)} · {a?.conta ?? '-'} · {a?.quantidade ?? 0} movimentos</p>
              </div>
              <span className={`text-xs px-2 py-0.5 rounded-full ${a?.status === 'Pendente' ? 'bg-amber-50 text-amber-700' : 'bg-green-50 text-green-700'}`}>
                {a?.status ?? '-'}
              </span>
            </div>
          ))}
          {(atividades ?? []).length === 0 && <p className="text-sm text-muted-foreground">Nenhuma atividade registrada</p>}
        </div>
      </div>
    </div>
  );
}

function ChartCard({ titulo, subtitulo, children }: { titulo: string; subtitulo: string; children: ReactNode }) {
  return (
    <div className="bg-card rounded-xl p-5 shadow-sm border border-border min-w-0">
      <h3 className="font-display font-semibold">{titulo}</h3>
      <p className="text-xs text-muted-foreground mb-3">{subtitulo}</p>
      {children}
    </div>
  );
}

function TotalCard({ titulo, icon: Icon, valor, cor, iconCor, dica }: { titulo: string; icon: any; valor: ReactNode; cor: string; iconCor: string; dica?: string }) {
  return (
    <div className="bg-card rounded-xl p-5 shadow-sm border border-border" data-card-total={titulo} title={dica}>
      <div className="flex items-center gap-2 mb-2">
        <Icon className={`w-5 h-5 ${iconCor}`} />
        <h3 className="font-medium text-sm">{titulo}</h3>
      </div>
      <p className={`text-2xl font-bold font-mono ${cor}`}>{valor}</p>
    </div>
  );
}

function SummaryCard({ title, icon: Icon, color, value, subtitle }: { title: string; icon: any; color: string; value: ReactNode; subtitle: ReactNode }) {
  const colorMap: Record<string, string> = {
    destructive: 'bg-red-50 text-red-700 border-red-200',
    warning: 'bg-amber-50 text-amber-700 border-amber-200',
    info: 'bg-blue-50 text-blue-700 border-blue-200',
    success: 'bg-green-50 text-green-700 border-green-200',
  };
  const iconColorMap: Record<string, string> = {
    destructive: 'text-red-600', warning: 'text-amber-600', info: 'text-blue-600', success: 'text-green-600',
  };
  return (
    <div className={`rounded-xl p-4 border shadow-sm ${colorMap[color] ?? colorMap.info}`}>
      <div className="flex items-center gap-2 mb-2">
        <Icon className={`w-5 h-5 ${iconColorMap[color] ?? ''}`} />
        <span className="text-sm font-medium">{title}</span>
      </div>
      <p className="text-xl font-bold font-mono">{value}</p>
      <p className="text-xs mt-1 opacity-75">{subtitle}</p>
    </div>
  );
}
