'use client';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AlertTriangle, Download, FileSpreadsheet, Loader2, RefreshCw } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useStore } from '@/lib/store';
import { buscarCompetenciaLeve, buscarCompetenciasAnteriores } from '@/lib/store';
import { consultarPodeAprovar } from '@/hooks/use-can-aprovar';
import { useBaseAbatimento } from '@/hooks/use-base-abatimento';
import { useOrcamentoDoMes } from '@/hooks/use-orcamento';
import { useTiposReceita } from '@/components/resumo-por-tipo';
import { SeletorCompetencia, useFichas } from './fichas';
import { IndicadorCarregamento } from '@/components/indicador-carregamento';
import { Paginacao } from '@/components/paginacao';
import { paginar } from '@/lib/paginacao';
import { formatCompetencia, formatCurrency } from '@/lib/utils';

const normalizarTexto = (t: unknown) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
import { normalizarCompetencia } from '@/lib/competencia';
import { gerarXlsxFormatadoAbas } from '@/lib/xlsx-writer';
import { mensagemDeCarga } from '@/lib/consulta';
import {
  abasDoFechamento, COLUNAS_ABERTO, COLUNAS_ANALITICO_FECHAMENTO, linhaAberto, linhaAnalitico, MESES_ROTULO, montarFechamento, nomeArquivoFechamento,
  percentual, periodoFechamento, ROTULO_PERIODO, tituloPeriodo, type ComparativoMensal, type Fechamento as DadosFechamento, type TipoPeriodo,
} from '@/lib/fechamento';
import { GRUPO_FORA_DA_ESTRUTURA } from '@/lib/orcamento';
import { carregarHistorico, type LinhaHistorico } from '@/lib/fechamento-historico';
import { entraNoSaldoDoFechamento, salvarEntraSaldoFechamento, type Ficha } from '@/lib/fichas';
import { useIsAdmin } from '@/hooks/use-is-admin';
import { useApuracaoDoMes } from '@/hooks/use-apuracao-mes';
import type { Apuracao, ApuracaoEmpresa } from '@/lib/apuracao-saldos';
import { carregarTolerancia, conferirComApuracao, salvarTolerancia, TOLERANCIA_PADRAO } from '@/lib/conferencia-apuracao';
import { ResumoSaldosFechamento } from '@/components/fechamento-resumo-saldos';
import { carregarLinhasResumo, type LinhaResumo } from '@/lib/fechamento-resumo';

const COR_RECEITA = '#16a34a';
const COR_DESPESA = '#dc2626';
const hojeLocal = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const ultimoDiaDoMes = (mes: string) => { const [ano, numero] = mes.split('-').map(Number); return `${mes}-${String(new Date(ano!, numero!, 0).getDate()).padStart(2, '0')}`; };
const br = (d: string) => (d ? d.split('-').reverse().join('/') : '');
const compacto = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', notation: 'compact', maximumFractionDigits: 1 });
const moedaOuTraco = (v?: number) => (v === undefined ? '—' : formatCurrency(v));
type Aba = 'resultados' | 'execucao' | 'analitico' | 'abertos' | 'resumo';
const ABAS: [Aba, string][] = [['resultados', 'Resultados financeiros'], ['execucao', 'Execução orçamentária'], ['analitico', 'Analítico'], ['abertos', 'Despesas em aberto'], ['resumo', 'Resumo saldos']];

/** Lançamentos da competência (leitura leve, em cache) e, em segundo plano, os meses anteriores do ano. */
function useDadosFechamento(mes: string, versao: number) {
  const [mesDados, setMesDados] = useState<{ carregando: boolean; erro?: string; movimentos: any[] }>({ carregando: true, movimentos: [] });
  const [anteriores, setAnteriores] = useState<{ carregando: boolean; erro?: string; dados: Record<string, { movimentos: any[]; base: any[] }> }>({ carregando: true, dados: {} });
  useEffect(() => {
    let ativo = true;
    setMesDados({ carregando: true, movimentos: [] });
    buscarCompetenciaLeve(mes, versao > 0).then(movimentos => { if (ativo) setMesDados({ carregando: false, movimentos }); })
      .catch(e => { if (ativo) setMesDados({ carregando: false, movimentos: [], erro: mensagemDeCarga(`os lançamentos de ${formatCompetencia(mes)}`, e) }); });
    setAnteriores({ carregando: true, dados: {} });
    (async () => {
      const porMes = await buscarCompetenciasAnteriores(mes, versao > 0);
      const { carregarBaseDoAbatimento } = await import('@/lib/resumo-mes');
      const dados: Record<string, { movimentos: any[]; base: any[] }> = {};
      for (const [m, movimentos] of Object.entries(porMes)) dados[m] = { movimentos, base: await carregarBaseDoAbatimento(m).catch(() => []) };
      return dados;
    })().then(dados => { if (ativo) setAnteriores({ carregando: false, dados }); })
      .catch(e => { if (ativo) setAnteriores({ carregando: false, dados: {}, erro: mensagemDeCarga('os meses anteriores do comparativo', e) }); });
    return () => { ativo = false; };
  }, [mes, versao]);
  return { mesDados, anteriores };
}

/** Tela Fechamento (Relatórios): sempre por competência. Admin e aprovador. Só leitura. */
export function Fechamento({ onNavigate }: { onNavigate?: (pagina: string) => void } = {}) {
  const [pode, setPode] = useState<boolean | null>(null);
  useEffect(() => { let ativo = true; consultarPodeAprovar().then(v => { if (ativo) setPode(v); }).catch(() => { if (ativo) setPode(false); }); return () => { ativo = false; }; }, []);
  if (pode === null) return <IndicadorCarregamento ativo texto="Verificando acesso…" />;
  if (!pode) return <div className="bg-card rounded-xl border p-6 text-sm" role="alert" data-sem-acesso>O Fechamento é restrito a administrador e aprovador.</div>;
  return <TelaFechamento onNavigate={onNavigate} />;
}

/** Carrega a Apuração de Saldos da competência (a mesma da tela Apuração de Saldos) e devolve o resultado por empresa. */
function CarregadorApuracao({ mes, corte, onDados }: { mes: string; corte: string; onDados: (d: { apuracao: Apuracao; empresas: ApuracaoEmpresa[]; carregando: boolean; erro?: string }) => void }) {
  const { apuracao, carregando, estadoCarga } = useApuracaoDoMes(mes, corte);
  // Só avisa a tela quando os números mudam (a Apuração recalcula a cada renderização da tela pai).
  const assinatura = JSON.stringify([!!carregando, estadoCarga.erro ?? '', apuracao.empresas.map(e => [e.empresa, e.totalEntradas, e.totalSaidas, !!e.calculando])]);
  useEffect(() => { onDados({ apuracao, empresas: apuracao.empresas, carregando: !!carregando, erro: estadoCarga.erro }); }, [assinatura]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

function TelaFechamento({ onNavigate }: { onNavigate?: (pagina: string) => void }) {
  const mesTopo = useStore(s => s.mesAno);
  const [mes, setMes] = useState(() => normalizarCompetencia(mesTopo) || hojeLocal().slice(0, 7));
  const [tipo, setTipo] = useState<TipoPeriodo>('mes');
  const [personalizado, setPersonalizado] = useState(() => ({ de: `${mes}-01`, ate: `${mes}-16` }));
  const [aba, setAba] = useState<Aba>('resultados');
  const [versao, setVersao] = useState(0);
  const [configurar, setConfigurar] = useState(false);
  const isAdminTela = useIsAdmin();
  const hoje = hojeLocal();
  const periodo = useMemo(() => periodoFechamento(mes, tipo, hoje, personalizado), [mes, tipo, hoje, personalizado]);
  const { mesDados, anteriores } = useDadosFechamento(mes, versao);
  const base = useBaseAbatimento(mes);
  const { tipos } = useTiposReceita(versao);
  const orc = useOrcamentoDoMes(mes, versao);
  const { dados: fichas, recarregar: recarregarFichas } = useFichas();
  // Totais históricos (meses sem dados no app) para o comparativo mensal.
  const [historico, setHistorico] = useState<LinhaHistorico[]>([]);
  useEffect(() => { let ativo = true; carregarHistorico().then(r => { if (ativo) setHistorico(r.linhas); }); return () => { ativo = false; }; }, [versao]);
  // Linhas manuais (histórico) do Resumo saldos; sem a tabela, o histórico da planilha.
  const [versaoResumo, setVersaoResumo] = useState(0);
  const [resumoManual, setResumoManual] = useState<{ linhas: LinhaResumo[]; disponivel: boolean } | null>(null);
  useEffect(() => { let ativo = true; carregarLinhasResumo().then(r => { if (ativo) setResumoManual(r); }); return () => { ativo = false; }; }, [versao, versaoResumo]);
  // Conferência com a Apuração de Saldos (mesma competência; a Apuração é mensal) e a tolerância (admin edita).
  const [dadosApuracao, setDadosApuracao] = useState<{ apuracao: Apuracao; empresas: ApuracaoEmpresa[]; carregando: boolean; erro?: string } | null>(null);
  useEffect(() => { setDadosApuracao(null); }, [mes, versao]);
  const [tolerancia, setTolerancia] = useState(TOLERANCIA_PADRAO);
  useEffect(() => { let ativo = true; carregarTolerancia().then(v => { if (ativo) setTolerancia(v); }); return () => { ativo = false; }; }, [versao]);
  const carregando = mesDados.carregando || orc.carregando || fichas.carregando;
  const f = useMemo(() => (mesDados.carregando ? null : montarFechamento({
    periodo, hoje, movimentos: mesDados.movimentos, base, tipos, orcamento: orc.linhas, anteriores: anteriores.dados, historico, resumoManual: resumoManual?.linhas,
    fichas: { fichas: fichas.fichas, lancamentos: fichas.lancamentos, ajustes: fichas.ajustes, movimentos: fichas.movimentos, fechamentos: fichas.fechamentos, saldosIniciais: fichas.saldosIniciais },
  })), [mesDados, periodo, hoje, base, tipos, orc.linhas, anteriores.dados, historico, resumoManual, fichas]);

  const conferencia = useMemo(() => (f && dadosApuracao && !dadosApuracao.carregando && !dadosApuracao.erro ? conferirComApuracao({
    competencia: mes, saldoFechamento: f.resumoSaldos.saldo, empresas: dadosApuracao.empresas, receitasMes: f.receitas.total, tolerancia, quinzena: tipo !== 'mes',
  }) : null), [f, dadosApuracao, mes, tolerancia, tipo]);
  const exportar = () => {
    if (!f) return;
    const url = URL.createObjectURL(new Blob([gerarXlsxFormatadoAbas(abasDoFechamento(f, conferencia ?? undefined))], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = document.createElement('a'); a.href = url; a.download = nomeArquivoFechamento(periodo); a.click(); URL.revokeObjectURL(url);
  };
  const atualizar = () => { setVersao(v => v + 1); recarregarFichas(); };

  return (
    <div className="space-y-5">
      <IndicadorCarregamento ativo={carregando} texto="Carregando o fechamento…" />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2"><FileSpreadsheet className="w-6 h-6 text-primary" /> Fechamento</h1>
          <p className="text-sm text-muted-foreground mt-1" data-periodo-fechamento>
            Sempre por competência · {tituloPeriodo(periodo)} · pagos/recebidos até {br(periodo.corte)}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm space-y-1"><span className="block">Competência</span><SeletorCompetencia value={mes} onChange={v => { setMes(v); setPersonalizado({ de: `${v}-01`, ate: `${v}-16` }); }} rotulo="Competência do fechamento" /></label>
          <div className="flex rounded-lg border overflow-hidden text-sm" role="radiogroup" aria-label="Período do fechamento">
            {(['mes', 'quinzena', 'personalizado'] as TipoPeriodo[]).map(t => (
              <button key={t} type="button" role="radio" aria-checked={tipo === t} onClick={() => setTipo(t)}
                className={`px-3 py-1.5 ${tipo === t ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}>{ROTULO_PERIODO[t]}</button>
            ))}
          </div>
          {tipo === 'personalizado' && <div className="flex items-end gap-2" role="group" aria-label="Intervalo personalizado do fechamento">
            <label className="text-sm space-y-1"><span className="block">De</span><input type="date" value={personalizado.de} min={`${mes}-01`} max={ultimoDiaDoMes(mes)} onChange={e => setPersonalizado(p => ({ de: e.target.value, ate: e.target.value > p.ate ? e.target.value : p.ate }))} className="field" aria-label="Data inicial do fechamento" /></label>
            <label className="text-sm space-y-1"><span className="block">Até</span><input type="date" value={personalizado.ate} min={personalizado.de} max={ultimoDiaDoMes(mes)} onChange={e => setPersonalizado(p => ({ de: e.target.value < p.de ? e.target.value : p.de, ate: e.target.value }))} className="field" aria-label="Data final do fechamento" /></label>
          </div>}
          <button type="button" onClick={atualizar} className="text-sm px-3 py-1.5 rounded-lg border flex items-center gap-1.5 hover:bg-muted"><RefreshCw className="w-4 h-4" /> Atualizar</button>
          <button type="button" onClick={exportar} disabled={!f || carregando} className="text-sm px-3 py-1.5 rounded-lg bg-primary text-primary-foreground flex items-center gap-1.5 disabled:opacity-50"><Download className="w-4 h-4" /> Exportar Excel</button>
        </div>
      </div>

      {mesDados.erro && <p className="text-sm text-destructive" role="alert">{mesDados.erro}</p>}
      {fichas.erro && <p className="text-sm text-amber-700 dark:text-amber-400" role="status">{fichas.erro} As retiradas dos sócios ficam zeradas até as fichas carregarem.</p>}
      {f && !f.conferencia.ok && (
        <div className="rounded-xl border border-red-300 bg-red-50 dark:bg-red-950/40 dark:border-red-900 p-3 text-sm text-red-800 dark:text-red-200" role="alert" data-conferencia-erro>
          <p className="font-semibold flex items-center gap-1.5"><AlertTriangle className="w-4 h-4" /> Conferência não bate: diferença de {formatCurrency(f.conferencia.diferenca)}</p>
          <p className="mt-1">Resultados {formatCurrency(f.conferencia.resultados)} · Execução {formatCurrency(f.conferencia.execucao)} · Analítico {formatCurrency(f.conferencia.analitico)}</p>
          {f.conferencia.planosFora.length > 0 && <p className="mt-1">Planos fora da Execução: {f.conferencia.planosFora.map(p => `${p.plano} (${formatCurrency(p.valor)})`).join(' · ')}</p>}
        </div>
      )}
      {f && f.conferencia.ok && f.conferencia.planosFora.length > 0 && (
        <p className="text-xs text-amber-800 dark:text-amber-300 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 px-3 py-2" data-planos-fora>
          Totais conferem ({formatCurrency(f.conferencia.resultados)}). Planos fora da estrutura do orçamento, em "{GRUPO_FORA_DA_ESTRUTURA}": {f.conferencia.planosFora.map(p => `${p.plano} (${formatCurrency(p.valor)})`).join(' · ')}
        </p>
      )}
      {f && f.conferencia.ok && <p className="text-xs text-emerald-700 dark:text-emerald-400" data-conferencia-ok>Conferência: Resultados = Execução = Analítico = {formatCurrency(f.conferencia.resultados)}.</p>}

      <div className="flex flex-wrap border-b border-border gap-1 text-sm" role="tablist" aria-label="Guias do fechamento">
        <CarregadorApuracao key={`${mes}|${periodo.corte}|${versao}`} mes={mes} corte={periodo.corte} onDados={setDadosApuracao} />
        {ABAS.map(([valor, rotulo]) => (
          <button key={valor} type="button" role="tab" aria-selected={aba === valor} onClick={() => setAba(valor)}
            className={`cf-aba px-4 py-2 -mb-px border-b-2 ${aba === valor ? 'border-primary text-primary font-medium' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>{rotulo}</button>
        ))}
      </div>

      {!f ? <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Carregando os lançamentos da competência…</p>
        : aba === 'resultados' ? <><Resultados f={f} carregandoComparativo={anteriores.carregando} erroComparativo={anteriores.erro} onConfigurar={() => setConfigurar(c => !c)} />
          {configurar && <RetiradasPorSocio ret={f.retiradas} periodo={periodo} fichas={fichas.fichas} onGravado={recarregarFichas} />}</>
        : aba === 'execucao' ? <Execucao f={f} />
        : aba === 'resumo' ? (anteriores.carregando || !resumoManual ? <IndicadorCarregamento ativo texto="Carregando o resumo (meses anteriores)…" />
          : <ResumoSaldosFechamento f={f} manual={resumoManual} isAdmin={isAdminTela} apuracao={dadosApuracao?.apuracao} onGravado={() => setVersaoResumo(v => v + 1)}
              conferencia={{ dados: conferencia, carregando: !dadosApuracao || dadosApuracao.carregando, erro: dadosApuracao?.erro, tolerancia,
                onTolerancia: async v => { await salvarTolerancia(isAdminTela, v); setTolerancia(v); },
                onAbrirApuracao: onNavigate ? () => { useStore.getState().setMesAno(mes); onNavigate('apuracao-saldos'); } : undefined }} />)
        : aba === 'analitico' ? <ListaLancamentos titulo="Analítico" total={f.totalAnalitico} linhas={f.analitico} colunas={COLUNAS_ANALITICO_FECHAMENTO} linha={linhaAnalitico} colValor={7} colDatas={[0, 8]} chave={`${mes}|${tipo}|a`} />
        : <ListaLancamentos titulo="Despesas em aberto" subtitulo={`Vencimento até ${br(periodo.fim)}, sem pagamento até ${br(periodo.corte)}; canceladas ficam de fora.`} total={f.totalAbertos} linhas={f.abertos} colunas={COLUNAS_ABERTO} linha={linhaAberto} colValor={5} colDatas={[0]} chave={`${mes}|${tipo}|b`} />}
    </div>
  );
}

const Secao = ({ titulo, children, extra }: { titulo: string; children: ReactNode; extra?: ReactNode }) => (
  <section className="bg-card rounded-xl border shadow-sm overflow-hidden">
    <h2 className="px-4 py-3 border-b font-display font-semibold text-sm flex flex-wrap items-center justify-between gap-2">{titulo}{extra}</h2>
    {children}
  </section>
);
const th = 'py-2 px-3 font-medium text-right whitespace-nowrap';
const td = 'py-1.5 px-3 text-right font-mono text-xs whitespace-nowrap';

function TabelaEmpresa({ rotulo, linhas, total, aria }: { rotulo: string; linhas: { empresa: string; total: number }[]; total: number; aria: string }) {
  return (
    <table className="w-full text-sm" aria-label={aria}>
      <thead className="bg-muted text-muted-foreground"><tr><th className="py-2 px-3 font-medium text-left">Empresa</th><th className={th}>{rotulo}</th></tr></thead>
      <tbody>
        {linhas.length === 0 && <tr><td colSpan={2} className="py-3 text-center text-xs text-muted-foreground">Nada no período.</td></tr>}
        {linhas.map(l => <tr key={l.empresa} className="border-t border-border/50"><td className="py-1.5 px-3 text-xs">{l.empresa}</td><td className={td}>{formatCurrency(l.total)}</td></tr>)}
      </tbody>
      <tfoot className="bg-muted font-semibold"><tr><td className="py-2 px-3 text-xs">Total</td><td className={td} data-total>{formatCurrency(total)}</td></tr></tfoot>
    </table>
  );
}

function TabelaComparativo({ c, aria, mesAtual }: { c: ComparativoMensal; aria: string; mesAtual: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" aria-label={aria}>
        <thead className="bg-muted text-muted-foreground"><tr><th className="py-2 px-3 font-medium text-left sticky left-0 bg-muted">Empresa</th>{MESES_ROTULO.map((m, i) => <th key={m} className={`${th} ${c.meses[i] === mesAtual ? 'text-primary' : ''}`} title={c.fontes[c.meses[i]!] === 'historico' ? 'Total histórico (mês sem dados no app)' : undefined} data-fonte={c.fontes[c.meses[i]!]}>{m}{c.fontes[c.meses[i]!] === 'historico' ? '*' : ''}</th>)}<th className={th}>Total</th></tr></thead>
        <tbody>
          {c.empresas.map(e => (
            <tr key={e} className="border-t border-border/50"><td className="py-1.5 px-3 text-xs sticky left-0 bg-card">{e}</td>
              {c.meses.map(m => <td key={m} className={td}>{moedaOuTraco(c.valores[e]?.[m])}</td>)}
              <td className={`${td} font-semibold`}>{formatCurrency(c.meses.reduce((s, m) => s + (c.valores[e]?.[m] ?? 0), 0))}</td></tr>
          ))}
        </tbody>
        <tfoot className="bg-muted font-semibold"><tr><td className="py-2 px-3 text-xs sticky left-0 bg-muted">Total</td>{c.meses.map(m => <td key={m} className={td}>{moedaOuTraco(c.totais[m])}</td>)}<td className={td}>{formatCurrency(Object.values(c.totais).reduce((s, v) => s + v, 0))}</td></tr></tfoot>
      </table>
      {Object.values(c.fontes).includes('historico') && <p className="px-3 py-1.5 text-[11px] text-muted-foreground" data-legenda-historico>* Mês sem dados no app: total histórico do grupo (Configurações → Fechamento: totais históricos).</p>}
    </div>
  );
}

function Resultados({ f, carregandoComparativo, erroComparativo, onConfigurar }: { f: DadosFechamento; carregandoComparativo: boolean; erroComparativo?: string; onConfigurar?: () => void }) {
  const p = f.periodo;
  const avisoComparativo = carregandoComparativo ? <span className="text-xs font-normal text-muted-foreground flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> carregando os meses anteriores…</span>
    : erroComparativo ? <span className="text-xs font-normal text-destructive">{erroComparativo}</span> : undefined;
  const graficoEmpresas = f.porEmpresa.map(l => ({ nome: l.empresa, Receita: l.receita, Despesa: l.despesa }));
  const graficoMeses = f.comparativoReceitas.meses.map((m, i) => ({ nome: MESES_ROTULO[i], Receita: f.comparativoReceitas.totais[m] ?? 0, Despesa: f.comparativoDespesas.totais[m] ?? 0 }));
  const r = f.resultado; const ret = f.retiradas;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Secao titulo="Receitas por empresa"><TabelaEmpresa rotulo="Receita" linhas={f.receitas.porEmpresa} total={f.receitas.total} aria="Receitas por empresa" /></Secao>
        <Secao titulo="Despesas por empresa"><TabelaEmpresa rotulo="Despesa" linhas={f.despesasPorEmpresa} total={f.totalDespesas} aria="Despesas por empresa" /></Secao>
      </div>
      {f.receitas.abatido > 0 && <p className="text-xs text-muted-foreground -mt-2">Receitas com o Retorno já abatido de depósitos via boleto ({formatCurrency(f.receitas.abatido)}); fora transferências, depósitos e outras receitas.</p>}
      <Secao titulo="Comparativo mensal de receitas" extra={avisoComparativo}><TabelaComparativo c={f.comparativoReceitas} aria="Comparativo mensal de receitas" mesAtual={p.mes} /></Secao>
      <Secao titulo="Comparativo mensal de despesas" extra={avisoComparativo}><TabelaComparativo c={f.comparativoDespesas} aria="Comparativo mensal de despesas" mesAtual={p.mes} /></Secao>
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Secao titulo="Receita × despesa × resultado por empresa">
          <table className="w-full text-sm" aria-label="Receita x despesa x resultado por empresa">
            <thead className="bg-muted text-muted-foreground"><tr><th className="py-2 px-3 font-medium text-left">Empresa</th><th className={th}>Receita</th><th className={th}>Despesa</th><th className={th}>Resultado</th></tr></thead>
            <tbody>{f.porEmpresa.map(l => (
              <tr key={l.empresa} className="border-t border-border/50" data-empresa={l.empresa}><td className="py-1.5 px-3 text-xs">{l.empresa}</td><td className={td}>{formatCurrency(l.receita)}</td><td className={td}>{formatCurrency(l.despesa)}</td>
                <td className={`${td} font-semibold ${l.resultado < 0 ? 'text-red-600 dark:text-red-400' : ''}`}>{formatCurrency(l.resultado)}</td></tr>
            ))}</tbody>
            <tfoot className="bg-muted font-semibold"><tr><td className="py-2 px-3 text-xs">Total</td><td className={td}>{formatCurrency(r.receitas)}</td><td className={td}>{formatCurrency(r.despesas)}</td><td className={td}>{formatCurrency(r.lucroBruto)}</td></tr></tfoot>
          </table>
        </Secao>
        <Secao titulo="Resultado do mês">
          <table className="w-full text-sm" aria-label="Resultado do mês"><tbody>
            {([['Receitas', r.receitas], ['Despesas', r.despesas], ['Lucro bruto', r.lucroBruto, 'forte'], ['Retiradas dos sócios', r.retiradas, 'forte'], ['Saldo final geral', r.saldoFinal, 'destaque']] as [string, number, string?][]).map(([rot, v, k]) => (
              <tr key={rot} className={`border-t border-border/50 ${k === 'destaque' ? 'bg-emerald-50 dark:bg-emerald-950/30 font-bold' : k === 'forte' ? 'font-semibold' : ''}`}>
                <td className="py-1.5 px-3 text-xs">{rot}</td><td className={`${td} ${v < 0 ? 'text-red-600 dark:text-red-400' : ''}`} data-resultado={rot}>{formatCurrency(v)}</td></tr>
            ))}
          </tbody></table>
          {onConfigurar && <div className="px-3 py-2 border-t"><button type="button" onClick={onConfigurar} className="text-xs underline text-primary">Quem entra no saldo de retirada</button></div>}
        </Secao>
      </div>
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Secao titulo="Receita e despesa por empresa">
          <div className="p-2"><ResponsiveContainer width="100%" height={300}>
            <BarChart data={graficoEmpresas} margin={{ top: 12, right: 8, left: 8, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5e7eb" />
              <XAxis dataKey="nome" tickLine={false} axisLine={false} fontSize={11} interval={0} />
              <YAxis tickFormatter={compacto} tickLine={false} axisLine={false} fontSize={11} width={72} />
              <Tooltip formatter={v => formatCurrency(Number(v))} cursor={{ fill: 'rgba(0,0,0,0.04)' }} /><Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="Receita" fill={COR_RECEITA} radius={[4, 4, 0, 0]} maxBarSize={36} /><Bar dataKey="Despesa" fill={COR_DESPESA} radius={[4, 4, 0, 0]} maxBarSize={36} />
            </BarChart>
          </ResponsiveContainer></div>
        </Secao>
        <Secao titulo={`Comparativo mensal ${p.mes.slice(0, 4)}`}>
          <div className="p-2"><ResponsiveContainer width="100%" height={300}>
            <BarChart data={graficoMeses} margin={{ top: 12, right: 8, left: 8, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5e7eb" />
              <XAxis dataKey="nome" tickLine={false} axisLine={false} fontSize={11} />
              <YAxis tickFormatter={compacto} tickLine={false} axisLine={false} fontSize={11} width={72} />
              <Tooltip formatter={v => formatCurrency(Number(v))} cursor={{ fill: 'rgba(0,0,0,0.04)' }} /><Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="Receita" fill={COR_RECEITA} radius={[4, 4, 0, 0]} maxBarSize={24} /><Bar dataKey="Despesa" fill={COR_DESPESA} radius={[4, 4, 0, 0]} maxBarSize={24} />
            </BarChart>
          </ResponsiveContainer></div>
        </Secao>
      </div>
      <Secao titulo="Demonstrativo sintético por classificação">
        <table className="w-full text-sm" aria-label="Demonstrativo sintético por classificação"><tbody>
          {f.sintetico.map(l => (
            <tr key={l.rotulo} className={`border-t border-border/50 ${l.destaque ? 'font-semibold bg-muted/40' : ''}`}><td className="py-1.5 px-3 text-xs">{l.rotulo}</td><td className={`${td} ${l.valor < 0 ? 'text-red-600 dark:text-red-400' : ''}`}>{formatCurrency(l.valor)}</td></tr>
          ))}
        </tbody></table>
      </Secao>
    </div>
  );
}

function Execucao({ f }: { f: DadosFechamento }) {
  const [soComValor, setSoComValor] = useState(false);
  const pct = (e: number, o?: number) => { const v = percentual(e, o); return v === undefined ? '—' : `${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`; };
  return (
    <Secao titulo="Execução orçamentária · realizado por classificação e plano de contas" extra={
      <label className="text-xs font-normal flex items-center gap-1.5"><input type="checkbox" checked={soComValor} onChange={e => setSoComValor(e.target.checked)} /> Só planos com orçado ou realizado</label>}>
      <div className="overflow-x-auto"><table className="w-full text-sm" aria-label="Execução orçamentária">
        <thead className="bg-muted text-muted-foreground"><tr><th className="py-2 px-3 font-medium text-left">Classificação / plano de contas</th><th className={th}>Orçado</th><th className={th}>Realizado</th><th className={th}>%</th></tr></thead>
        {f.execucao.grupos.map(g => (
          <tbody key={g.grupo} data-grupo={g.grupo}>
            <tr className="border-t bg-muted/50 font-semibold"><td className="py-2 px-3 text-xs">{g.grupo}</td><td className={td}>{formatCurrency(g.orcado)}</td><td className={td}>{formatCurrency(g.executado)}</td><td className={td}>{pct(g.executado, g.orcado)}</td></tr>
            {g.planos.filter(pl => !soComValor || pl.executado !== 0 || (pl.orcado ?? 0) !== 0).map(pl => (
              <tr key={pl.plano} className="border-t border-border/50"><td className="py-1.5 px-3 pl-6 text-xs">{pl.plano}</td><td className={td}>{moedaOuTraco(pl.orcado)}</td><td className={td}>{formatCurrency(pl.executado)}</td>
                <td className={`${td} ${pl.orcado !== undefined && pl.executado > pl.orcado ? 'text-red-600 dark:text-red-400' : ''}`}>{pct(pl.executado, pl.orcado)}</td></tr>
            ))}
          </tbody>
        ))}
        <tfoot className="bg-muted font-semibold"><tr><td className="py-2 px-3 text-xs">Total geral</td><td className={td}>{formatCurrency(f.execucao.totais.orcado)}</td><td className={td} data-total-execucao>{formatCurrency(f.execucao.totais.executado)}</td><td className={td}>{pct(f.execucao.totais.executado, f.execucao.totais.orcado)}</td></tr></tfoot>
      </table></div>
    </Secao>
  );
}

function ListaLancamentos({ titulo, subtitulo, total, linhas, colunas, linha, colValor, colDatas, chave }: {
  titulo: string; subtitulo?: string; total: number; linhas: any[]; colunas: readonly string[]; linha: (m: any) => (string | number)[]; colValor: number; colDatas: number[]; chave: string;
}) {
  const [busca, setBusca] = useState('');
  const [pagina, setPagina] = useState(1);
  useEffect(() => { setPagina(1); }, [chave, busca]);
  const filtradas = useMemo(() => { const b = normalizarTexto(busca); return b ? linhas.filter(m => normalizarTexto(linha(m).join(' ')).includes(b)) : linhas; }, [linhas, busca, linha]);
  const pag = paginar(filtradas, pagina);
  return (
    <Secao titulo={titulo} extra={<span className="text-sm">Total: <strong className="font-mono" data-total-lista>{formatCurrency(total)}</strong> · {linhas.length} lançamento(s)</span>}>
      {subtitulo && <p className="px-4 pt-2 text-xs text-muted-foreground">{subtitulo}</p>}
      <div className="px-4 py-2"><input type="search" value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar…" aria-label={`Buscar em ${titulo}`} className="field w-full max-w-sm" /></div>
      <div className="overflow-auto max-h-[70vh]"><table className="w-full text-sm" aria-label={titulo}>
        <thead className="bg-muted text-muted-foreground sticky top-0"><tr>{colunas.map((c, i) => <th key={c} className={`py-2 px-2 font-medium whitespace-nowrap ${i === colValor ? 'text-right' : 'text-left'}`}>{c}</th>)}</tr></thead>
        <tbody>
          {pag.itens.length === 0 && <tr><td colSpan={colunas.length} className="py-4 text-center text-xs text-muted-foreground">Nenhum lançamento.</td></tr>}
          {pag.itens.map((m, i) => (
            <tr key={String(m.id ?? i)} className="border-t border-border/50 hover:bg-muted/30">
              {linha(m).map((v, j) => <td key={j} className={`py-1.5 px-2 text-xs ${j === colValor ? 'text-right font-mono whitespace-nowrap' : colDatas.includes(j) ? 'whitespace-nowrap' : ''}`}>{j === colValor ? formatCurrency(Number(v)) : colDatas.includes(j) ? br(String(v)) : String(v)}</td>)}
            </tr>
          ))}
        </tbody>
      </table></div>
      <Paginacao {...pag} rotulo="lançamentos" onPagina={setPagina} />
    </Secao>
  );
}

/** Retiradas dos sócios por sócio: Sócio | Retirado | Créditos | Saldo do mês | Entra no saldo? | Cálculo, com a linha
 *  Total = valor da linha "Retiradas dos sócios". "Entra no saldo?": padrão sim (Edgar Ribeiro não); só o administrador
 *  altera, depois da migração da coluna entra_saldo_fechamento. */
function RetiradasPorSocio({ ret, periodo, fichas, onGravado }: { ret: DadosFechamento['retiradas']; periodo: DadosFechamento['periodo']; fichas: Ficha[]; onGravado: () => void }) {
  const isAdmin = useIsAdmin();
  const colunaExiste = fichas.some(f => typeof f.entraSaldoFechamento === 'boolean');
  const [gravando, setGravando] = useState<number | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const alternar = async (f: Ficha, entra: boolean) => {
    setErro(null); setGravando(f.id);
    try { await salvarEntraSaldoFechamento(f.id, !entra, isAdmin); onGravado(); }
    catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível gravar.'); }
    finally { setGravando(null); }
  };
  const tot = (k: 'retirado' | 'creditos' | 'saldoMes') => ret.porSocio.reduce((s, x) => s + x[k], 0);
  return (
    <Secao titulo="Quem entra no saldo de retirada">
      <div className="overflow-x-auto"><table className="w-full text-sm" aria-label="Retiradas dos sócios por sócio" data-config-saldo>
        <thead className="bg-muted text-muted-foreground"><tr><th className="py-2 px-3 font-medium text-left">Sócio</th><th className={th}>Retirado</th><th className={th}>Créditos</th><th className={th}>Saldo do mês</th><th className="py-2 px-3 font-medium text-center">Entra no saldo?</th><th className={th}>Cálculo</th></tr></thead>
        <tbody>{ret.porSocio.map(x => (
          <tr key={x.ficha.id} className="border-t border-border/50" data-socio={x.nome}>
            <td className="py-1.5 px-3 text-xs">{x.nome}</td><td className={td}>{formatCurrency(x.retirado)}</td><td className={td}>{formatCurrency(x.creditos)}</td>
            <td className={`${td} ${x.entra ? '' : 'text-muted-foreground line-through'}`}>{formatCurrency(x.saldoMes)}</td>
            <td className="py-1.5 px-3 text-center"><label className="inline-flex items-center gap-1.5 text-xs">
              <input type="checkbox" checked={x.entra} disabled={!isAdmin || !colunaExiste || gravando !== null} onChange={() => alternar(x.ficha, x.entra)} aria-label={`${x.nome} entra no saldo de retirada`} />{x.entra ? 'Sim' : 'Não'}
            </label></td>
            <td className={`${td} font-semibold`} title={x.entra ? 'retirado − créditos + saldo do mês' : 'retirado − créditos'}>{formatCurrency(x.calculo)}</td>
          </tr>
        ))}</tbody>
        <tfoot className="bg-muted font-semibold"><tr><td className="py-2 px-3 text-xs">Total</td><td className={td}>{formatCurrency(tot('retirado'))}</td><td className={td}>{formatCurrency(tot('creditos'))}</td>
          <td className={td}>{formatCurrency(ret.saldoMes)}</td><td /><td className={td} data-total-retiradas>{formatCurrency(ret.total)}</td></tr></tfoot>
      </table></div>
      <p className="px-3 py-2 text-[11px] text-muted-foreground">Cálculo = retirado − créditos + saldo do mês; quem não entra no saldo: só retirado − créditos. Fichas da competência {formatCompetencia(periodo.mes)}{periodo.tipo !== 'mes' ? `, retiradas e créditos até ${br(periodo.corte)}` : ''}.</p>
      {!colunaExiste && <p className="px-3 pb-3 text-xs text-muted-foreground">Usando o padrão (todos entram, menos Edgar Ribeiro). Para alterar, falta aplicar a migração 20261113090200 (coluna entra_saldo_fechamento), pendente de aprovação.</p>}
      {colunaExiste && !isAdmin && <p className="px-3 pb-3 text-xs text-muted-foreground">Só o administrador altera.</p>}
      {erro && <p className="px-3 pb-3 text-xs text-destructive" role="alert">{erro}</p>}
    </Secao>
  );
}
