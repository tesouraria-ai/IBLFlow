'use client';
import { IndicadorCarregamento } from '@/components/indicador-carregamento';
import { useStore, chaveResumo, chaveCargas } from '@/lib/store';
import { foraDaConciliacao } from '@/lib/conta-conciliacao';
import { cn, formatCompetencia, formatCurrency, formatDate, movimentoPertenceEmpresa } from '@/lib/utils';
import { ChevronDown } from 'lucide-react';
import { useTotaisDoMes } from '@/hooks/use-totais-mes';
import { resumosDosTotais, totaisDoResumo } from '@/lib/resumo-mes';
import { conciliacaoDoMes } from '@/lib/pendencias-calendario';
import { CardOrcamento } from '@/components/card-orcamento';
import { OBS_RETORNO_ABATIDO } from '@/lib/abatimento-retorno';
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { Esqueleto, formatoCarga } from '@/components/valor-carga';
import { MESES, SeletorMes, somarMes } from '@/components/seletor-mes';

interface Props { onNavigate: (p: string) => void; }

const DIAS_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const CHAVE_ENTRADA = 'iblflow-visao-geral-entrada';
/** Quantas categorias aparecem antes de "ver todas". */
const CATEGORIAS_VISIVEIS = 8;

function hojeLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function somarDias(data: string, dias: number): string {
  const [y, m, d] = data.split('-').map(Number);
  const nova = new Date(y, m - 1, d + dias);
  return `${nova.getFullYear()}-${String(nova.getMonth() + 1).padStart(2, '0')}-${String(nova.getDate()).padStart(2, '0')}`;
}

/** Dias entre a data (AAAA-MM-DD, início do texto) e hoje; null se a data não for válida. */
function diasAte(data: string | undefined, hoje: string): number | null {
  const ds = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(data ?? ''));
  const dh = /^(\d{4})-(\d{2})-(\d{2})/.exec(hoje);
  if (!ds || !dh) return null;
  const a = new Date(Number(ds[1]), Number(ds[2]) - 1, Number(ds[3]));
  const b = new Date(Number(dh[1]), Number(dh[2]) - 1, Number(dh[3]));
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

/** Entrada coreografada só na primeira abertura da sessão (sessionStorage). Sem sessionStorage, não anima. */
function primeiraAberturaDaSessao(): boolean {
  try {
    if (sessionStorage.getItem(CHAVE_ENTRADA)) return false;
    sessionStorage.setItem(CHAVE_ENTRADA, '1');
    return true;
  } catch { return false; }
}

/** Mesmo texto de formatCurrency; "R$" menor e os centavos em cor mais suave. */
function ValorMoeda({ texto }: { texto: string }) {
  const m = texto.match(/^(.*?R\$\s*)(.*?)(,\d{2})$/);
  if (!m) return <>{texto}</>;
  return (
    <>
      <span className="text-[0.42em] font-semibold text-muted-foreground">{m[1]}</span>
      {m[2]}
      <span className="text-muted-foreground">{m[3]}</span>
    </>
  );
}

/** Ponto de cor do estado (só o ponto leva cor; o cartão fica neutro). */
function Ponto({ cor }: { cor: string }) {
  return <span aria-hidden className={cn('inline-block h-2 w-2 flex-shrink-0 rounded-full', cor)} />;
}

export function VisaoGeral({ onNavigate }: Props) {
  const { atividades, mesAno, empresaSelecionada, modoCompetencia } = useStore();
  const bancos = useStore(s => s.bancos);
  // Entrada coreografada: decidida uma vez por montagem (primeira abertura da sessão).
  const [animarEntrada] = useState(primeiraAberturaDaSessao);
  // Tabela diária: recolhida por padrão; "ver tabela" expande a tabela completa.
  const [tabelaAberta, setTabelaAberta] = useState(false);
  const [categoriaVisao, setCategoriaVisao] = useState<'despesas' | 'receitas'>('despesas');
  const [todasCategorias, setTodasCategorias] = useState(false);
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
  // Números: esqueleto enquanto carrega, "—" depois de erro (nunca R$ 0,00 / 0 lançamentos falsos).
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

  // Resultado do mês anterior: SÓ se já estiver no cache (nenhuma consulta nova). Sem ele, a linha de variação não aparece.
  const mesAnterior = somarMes(competencia, -1);
  const entradaResumoAnterior = useStore(s => s.resumos[chaveResumo(criterio, 'pagamento', mesAnterior)]);
  const entradaCargasAnterior = useStore(s => s.cargas[chaveCargas(mesAnterior)]);
  const resultadoAnterior = useMemo(() => {
    if (entradaResumoAnterior?.status !== 'ok' || entradaCargasAnterior?.status !== 'ok') return null;
    const r = resumosDosTotais(entradaResumoAnterior.resumo, entradaCargasAnterior.cargas);
    return totaisDoResumo(r.resumoPago, filtro).resultado;
  }, [entradaResumoAnterior, entradaCargasAnterior, filtro]);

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

  // Saldo por dia (barras): mesmos números do resumo diário. Escala = maior saldo absoluto do mês.
  const maiorSaldo = Math.max(0, ...resumoDiario.dias.map(d => Math.abs(d.receitas - d.despesas)));
  const variacao = resultadoAnterior === null || resultadoAnterior === 0 || carregando || erroResumo ? null
    : ((cards.resultado - resultadoAnterior) / Math.abs(resultadoAnterior)) * 100;
  const nomeMesAnterior = MESES[Number(mesAnterior.slice(5)) - 1]?.toLowerCase();
  const somaTotais = totalReceitas + cards.despesas + cards.retiradas;
  const pesoDe = (valor: number) => (somaTotais > 0 && !carregando && !erroResumo ? Math.max(0, valor) / somaTotais * 100 : 0);
  const atraso = (ms: number) => ({ '--cf-atraso': `${ms}ms` } as CSSProperties);
  const categorias = categoriaVisao === 'despesas' ? despesasPorClassificacao : receitasPorPlano;
  const maiorCategoria = Math.max(0, ...categorias.map(c => c.total));

  return (
    <div className={cn('space-y-6', animarEntrada && 'cf-vg-entrada')}>
      <IndicadorCarregamento ativo={!!carregando} texto="Carregando o mês…" />

      {/* Cabeçalho: título, navegação de mês (‹ Dezembro 2026 ›) e a visão. */}
      <div data-entrada style={atraso(0)} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">Visão Geral</h1>
          <SeletorMes />
        </div>
        <p className="text-sm text-muted-foreground" data-visao>{modoCompetencia ? 'Visão Competência' : 'Visão Caixa'}</p>
      </div>
      {pagosEmOutroMesQtd > 0 && <p className="-mt-4 text-xs text-alerta" data-entrada style={atraso(60)}>{pagosEmOutroMesQtd} lançamento(s) desta competência foram pagos em outro mês.</p>}

      {/* HERÓI: Resultado do mês e a composição receitas × despesas × retiradas. */}
      <section data-entrada style={atraso(0)} data-cards-totais data-carregando={!!carregando} className="cf-carga rounded-2xl border border-border bg-card p-6 md:p-8" aria-label="Resultado do mês">
        <div className="grid items-end gap-8 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <div className="@container min-w-0" data-card-total="Resultado" title="Receitas − Despesas − Retiradas">
            <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Resultado do mês</div>
            <p className={cn('mt-3 whitespace-nowrap font-sans font-bold leading-[1.02] tracking-[-0.02em] tabular-nums text-[clamp(1.75rem,10.5cqi,4rem)]', cards.resultado >= 0 ? 'text-positivo' : 'text-negativo')}>
              {carregando ? <Esqueleto largura="w-64" /> : erroResumo ? <span data-sem-valor title={erroResumo}>—</span> : (
                <span key={formatCurrency(cards.resultado)} className="cf-numero"><ValorMoeda texto={formatCurrency(cards.resultado)} /></span>
              )}
            </p>
            {variacao !== null && nomeMesAnterior && (
              <p className="mt-3 text-sm text-muted-foreground" data-variacao>
                <span className={variacao >= 0 ? 'text-positivo' : 'text-negativo'}>{variacao >= 0 ? '▲' : '▼'} {Math.abs(variacao).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</span> sobre {nomeMesAnterior}
              </p>
            )}
            {(resumoPago?.abatimentoRetorno ?? 0) !== 0 && <p className="mt-3 text-xs text-muted-foreground" data-obs-retorno>{OBS_RETORNO_ABATIDO}.</p>}
          </div>

          <div className="min-w-0 space-y-4">
            {/* Proporção receitas × despesas × retiradas (barra fina). */}
            <div role="img" aria-label={`Receitas ${formatCurrency(totalReceitas)}, despesas ${formatCurrency(cards.despesas)}, retiradas ${formatCurrency(cards.retiradas)}`}
              className="flex h-2 w-full overflow-hidden rounded-full bg-muted">
              <span className="h-full bg-positivo transition-[width] duration-200" style={{ width: `${pesoDe(totalReceitas)}%` }} />
              <span className="h-full bg-negativo transition-[width] duration-200" style={{ width: `${pesoDe(cards.despesas)}%` }} />
              <span className="h-full bg-alerta transition-[width] duration-200" style={{ width: `${pesoDe(cards.retiradas)}%` }} />
            </div>
            <dl className="flex flex-wrap gap-x-6 gap-y-3">
              {[
                { titulo: 'Receitas', valor: v(totalReceitas), cor: 'bg-positivo' },
                { titulo: 'Despesas', valor: v(cards.despesas), cor: 'bg-negativo' },
                { titulo: 'Retiradas', valor: v(cards.retiradas), cor: 'bg-alerta' },
              ].map(t => (
                <div key={t.titulo} className="min-w-0 flex-shrink-0" data-card-total={t.titulo}>
                  <dt className="flex items-center gap-1.5 text-xs text-muted-foreground"><Ponto cor={t.cor} />{t.titulo}</dt>
                  <dd className="mt-1 text-base font-semibold tabular-nums text-foreground whitespace-nowrap sm:text-lg"><p className="m-0 font-semibold">{t.valor}</p></dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </section>

      {/* ATENÇÃO HOJE: quatro cartões neutros; a cor fica só no ponto. */}
      <section data-entrada style={atraso(60)} aria-label="Atenção hoje" className="cf-carga space-y-3" data-carregando={!!carregando}>
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Atenção hoje</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <CartaoAtencao titulo="Vencidos" cor="bg-negativo" valor={v(alertas.vencidos.valor)}
            detalhe={<>{v(alertas.vencidos.count, String)} lançamentos</>} acao="ver" onAcao={() => onNavigate('contas-pagar')} />
          <CartaoAtencao titulo="Vencem hoje" cor="bg-alerta" valor={v(alertas.venceHoje.valor)}
            detalhe={<>{v(alertas.venceHoje.count, String)} lançamentos</>} acao="ver" onAcao={() => onNavigate('contas-pagar')} />
          <CartaoAtencao titulo="Próximos 7 dias" cor="bg-muted-foreground" valor={v(alertas.proximos7.valor)}
            detalhe={<>{v(alertas.proximos7.count, String)} previstos</>} acao="ver" onAcao={() => onNavigate('contas-pagar')} />
          <CartaoAtencao titulo="Conciliação"
            cor={alertas.conciliacao.pct === null ? 'bg-muted-foreground' : alertas.conciliacao.pct >= 80 ? 'bg-positivo' : alertas.conciliacao.pct >= 50 ? 'bg-alerta' : 'bg-negativo'}
            valor={v(alertas.conciliacao.pct ?? 0, n => (alertas.conciliacao.pct === null ? '—' : `${n}%`))}
            detalhe={<>{v(alertas.conciliacao.pendentes, String)} pendentes</>} acao="conciliar" onAcao={() => onNavigate('conciliacao')}
            progresso={carregando || erroResumo || alertas.conciliacao.pct === null ? null : alertas.conciliacao.pct} />
        </div>
      </section>

      {/* Orçamento: planos que extrapolaram e a receita abaixo do orçado (mesmo card de antes), num bloco discreto. */}
      <section data-entrada style={atraso(60)} aria-label="Orçamento" className="space-y-2">
        <CardOrcamento mes={competencia} onNavigate={onNavigate} />
      </section>

      {/* SALDO POR DIA: uma barra por dia; verde = entrou mais, terracota = saiu mais; tabela completa recolhida. */}
      <section data-entrada style={atraso(60)} className="cf-carga rounded-2xl border border-border bg-card p-5 md:p-6" data-carregando={!!carregando} aria-label="Saldo por dia">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-display font-semibold">Saldo por dia</h3>
            <p className="mt-1 text-xs text-muted-foreground">Entradas e saídas de cada dia de {formatCompetencia(competencia)}, pela data de pagamento (ou vencimento, quando ainda não pago).</p>
          </div>
          <button type="button" onClick={() => setTabelaAberta(a => !a)} aria-expanded={tabelaAberta} aria-controls="tabela-saldo-dia"
            className="cf-vg-pressiona inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-primary hover:bg-muted">
            {tabelaAberta ? 'ocultar tabela' : 'ver tabela'}
            <ChevronDown aria-hidden className={cn('h-3.5 w-3.5 transition-transform duration-200', tabelaAberta && 'rotate-180')} />
          </button>
        </div>

        <div className="mt-5 grid gap-[3px] pt-6 pb-1" style={{ gridTemplateColumns: `repeat(${resumoDiario.dias.length}, minmax(0, 1fr))` }} role="list" aria-label="Saldo de cada dia">
          {resumoDiario.dias.map(d => {
            const saldo = d.receitas - d.despesas;
            const movimento = d.receitas !== 0 || d.despesas !== 0;
            const futuro = d.data > hoje;
            const hojeDia = d.data === hoje;
            const altura = movimento && maiorSaldo > 0 && saldo !== 0 ? Math.max(4, (Math.abs(saldo) / maiorSaldo) * 100) : movimento ? 4 : 0;
            const opacidade = 0.35 + 0.65 * (maiorSaldo > 0 ? Math.abs(saldo) / maiorSaldo : 0);
            // Cor: futuro ou sem movimento → neutro; senão verde (entrou mais), terracota (saiu mais) ou cinza (empatou).
            const cor = futuro ? 'bg-muted-foreground/30' : !movimento ? 'bg-grade' : saldo > 0 ? 'bg-positivo' : saldo < 0 ? 'bg-negativo' : 'bg-muted-foreground/60';
            const numeroDia = Number(d.data.slice(8, 10));
            const rotulo = `${formatDate(d.data)}: entradas ${formatCurrency(d.receitas)}, saídas ${formatCurrency(d.despesas)}, saldo ${formatCurrency(saldo)}`;
            return (
              <div key={d.data} role="listitem" className={cn('group relative flex h-28 flex-col items-stretch justify-end rounded-sm', hojeDia && 'outline outline-1 outline-offset-2 outline-foreground/60')}>
                <button type="button" aria-label={rotulo} className={cn('cf-vg-barra w-full rounded-[2px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring', cor)}
                  style={{ height: `${altura}%`, opacity: futuro || !movimento ? 1 : opacidade }} />
                <span role="tooltip" className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 hidden w-44 -translate-x-1/2 rounded-lg border border-border bg-popover p-2.5 text-xs text-popover-foreground shadow-md group-hover:block group-focus-within:block">
                  <span className="block font-semibold">{formatDate(d.data)} · {d.semana}</span>
                  <span className="mt-1 flex justify-between gap-2"><span className="text-muted-foreground">Entradas</span><span className="tabular-nums">{formatCurrency(d.receitas)}</span></span>
                  <span className="flex justify-between gap-2"><span className="text-muted-foreground">Saídas</span><span className="tabular-nums">{formatCurrency(d.despesas)}</span></span>
                  <span className="mt-1 flex justify-between gap-2 border-t border-border pt-1 font-semibold"><span>Saldo</span><span className="tabular-nums">{formatCurrency(saldo)}</span></span>
                </span>
              </div>
            );
          })}
        </div>
        <div className="mt-1 grid gap-[3px]" style={{ gridTemplateColumns: `repeat(${resumoDiario.dias.length}, minmax(0, 1fr))` }} aria-hidden>
          {resumoDiario.dias.map(d => (
            <span key={d.data} className={cn('text-center text-[10px] tabular-nums', d.data === hoje ? 'font-semibold text-foreground' : 'text-muted-foreground')}>
              {Number(d.data.slice(8, 10)) === 1 || Number(d.data.slice(8, 10)) % 5 === 0 || d.data === hoje ? Number(d.data.slice(8, 10)) : ''}
            </span>
          ))}
        </div>

        {/* Tabela diária completa (mesmos números). Recolhida por padrão; continua no DOM para quem a lê por leitor de tela. */}
        <div id="tabela-saldo-dia" hidden={!tabelaAberta} className="mt-5 -mx-5 overflow-x-auto md:-mx-6">
          <table className="w-full text-sm" aria-label="Resumo por dia">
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
                    <td className="py-2 px-4 text-right tabular-nums text-positivo">{d.receitas ? formatCurrency(d.receitas) : '-'}</td>
                    <td className="py-2 px-4 text-right tabular-nums text-negativo">{d.despesas ? formatCurrency(d.despesas) : '-'}</td>
                    <td className={`py-2 px-4 text-right tabular-nums font-medium ${saldo > 0 ? 'text-positivo' : saldo < 0 ? 'text-negativo' : ''}`}>{vazio ? '-' : formatCurrency(saldo)}</td>
                  </tr>
                );
              })}
              {(resumoDiario.fora.receitas !== 0 || resumoDiario.fora.despesas !== 0) && (
                <tr className="border-t border-border/60 italic">
                  <td className="py-2 px-4" title="Lançamentos com competência alterada manualmente, cuja data cai fora do mês">Datas fora do mês (competência ajustada)</td>
                  <td className="py-2 px-4 text-right tabular-nums text-positivo">{formatCurrency(resumoDiario.fora.receitas)}</td>
                  <td className="py-2 px-4 text-right tabular-nums text-negativo">{formatCurrency(resumoDiario.fora.despesas)}</td>
                  <td className="py-2 px-4 text-right tabular-nums">{formatCurrency(resumoDiario.fora.receitas - resumoDiario.fora.despesas)}</td>
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr className="border-t-2 bg-muted/30 font-semibold">
                <td className="py-2 px-4">Total do mês</td>
                <td className="py-2 px-4 text-right tabular-nums text-positivo">{formatCurrency(totalReceitas)}</td>
                <td className="py-2 px-4 text-right tabular-nums text-negativo">{formatCurrency(totalDespesas)}</td>
                <td className={`py-2 px-4 text-right tabular-nums ${cards.resultado >= 0 ? 'text-positivo' : 'text-negativo'}`}>{formatCurrency(cards.resultado)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      {/* Duas colunas: categorias (barras) e atividade recente. */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section data-entrada style={atraso(60)} className="cf-carga rounded-2xl border border-border bg-card p-5 md:p-6 min-w-0" data-carregando={!!carregando} aria-label="Para onde foi o dinheiro">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-display font-semibold">Para onde foi o dinheiro</h3>
              <p className="mt-1 text-xs text-muted-foreground">{categoriaVisao === 'despesas' ? 'Despesas por classificação' : 'Receitas por plano de contas'} · {formatCompetencia(competencia)}</p>
            </div>
            <div role="group" aria-label="Tipo de categoria" className="inline-flex rounded-lg border border-border p-0.5 text-xs">
              {(['despesas', 'receitas'] as const).map(t => (
                <button key={t} type="button" aria-pressed={categoriaVisao === t} onClick={() => { setCategoriaVisao(t); setTodasCategorias(false); }}
                  className={cn('cf-vg-pressiona rounded-md px-2.5 py-1 font-medium', categoriaVisao === t ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}>
                  {t === 'despesas' ? 'Despesas' : 'Receitas'}
                </button>
              ))}
            </div>
          </div>
          {/* Lista única (a mesma nos dois tipos): data-barras traz os nomes na ordem exibida. */}
          <div className="mt-5" data-barras={categorias.map(c => c.nome).join('|')} data-tipo-categorias={categoriaVisao}>
            {categorias.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">Sem lançamentos nesta competência</p>
            ) : (
              <ul className="space-y-4">
                {categorias.map((c, i) => (
                  <li key={c.nome} className={cn(i >= CATEGORIAS_VISIVEIS && !todasCategorias && 'hidden')}>
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 text-sm [overflow-wrap:anywhere]">{c.nome}</span>
                      <span className="flex-shrink-0 text-sm font-semibold tabular-nums">{formatCurrency(c.total)}</span>
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
                      <div className={cn('h-full rounded-full', categoriaVisao === 'despesas' ? 'bg-negativo' : 'bg-positivo')}
                        style={{ width: `${maiorCategoria > 0 ? (c.total / maiorCategoria) * 100 : 0}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {categorias.length > CATEGORIAS_VISIVEIS && (
              <button type="button" onClick={() => setTodasCategorias(t => !t)} className="mt-4 text-xs font-medium text-primary hover:underline">
                {todasCategorias ? 'ver só as principais' : `ver todas (${categorias.length})`}
              </button>
            )}
          </div>
        </section>

        <section data-entrada style={atraso(60)} className="cf-carga rounded-2xl border border-border bg-card p-5 md:p-6 min-w-0" data-carregando={!!carregando} aria-label="Atividade recente">
          <h3 className="font-display font-semibold">Atividade recente</h3>
          <ul className="mt-4 divide-y divide-border/60">
            {(atividades ?? []).slice(0, 5).map((a: any) => {
              const dias = diasAte(a?.data, hoje);
              const quando = dias === null ? (a?.data ? formatDate(a.data) : '-') : dias <= 0 ? 'hoje' : dias === 1 ? 'ontem' : `há ${dias} dias`;
              return (
                <li key={a?.id} className="flex items-start gap-3 py-3 text-sm">
                  <span className="mt-1.5"><Ponto cor={a?.status === 'Pendente' ? 'bg-alerta' : 'bg-positivo'} /></span>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium [overflow-wrap:anywhere]">{a?.descricao ?? '-'}</p>
                    <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{a?.conta ?? '-'} · {a?.quantidade ?? 0} movimentos · {a?.status ?? '-'}</p>
                  </div>
                  <span className="flex-shrink-0 whitespace-nowrap text-xs text-muted-foreground">{quando}</span>
                </li>
              );
            })}
          </ul>
          {(atividades ?? []).length === 0 && <p className="text-sm text-muted-foreground">Nenhuma atividade registrada</p>}
        </section>
      </div>
    </div>
  );
}

/** Cartão de "Atenção hoje": fundo e borda neutros; a cor do estado vai só no ponto (e na barra da conciliação). */
function CartaoAtencao({ titulo, cor, valor, detalhe, acao, onAcao, progresso }: {
  titulo: string; cor: string; valor: ReactNode; detalhe: ReactNode; acao: 'ver' | 'conciliar'; onAcao: () => void; progresso?: number | null;
}) {
  return (
    <div className="@container flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-card p-4" data-atencao={titulo}>
      <div className="flex items-center gap-2 text-sm font-medium"><Ponto cor={cor} /><span>{titulo}</span></div>
      <p className="whitespace-nowrap text-[clamp(1.1rem,10cqi,1.5rem)] font-bold leading-tight tabular-nums">{valor}</p>
      <p className="text-xs text-muted-foreground">{detalhe}</p>
      {progresso !== undefined && (
        <div className="h-1 overflow-hidden rounded-full bg-muted" aria-hidden>
          <div className="h-full rounded-full bg-primary transition-[width] duration-200" style={{ width: `${progresso ?? 0}%` }} />
        </div>
      )}
      <button type="button" onClick={onAcao} className="cf-vg-pressiona mt-auto self-start rounded-md px-1 py-0.5 text-xs font-medium text-primary hover:underline">
        {acao === 'ver' ? 'ver' : 'conciliar'} →
      </button>
    </div>
  );
}
