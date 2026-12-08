'use client';

import { SelectBusca } from '@/components/select-busca';
import { SeletorEmpresas } from '@/components/seletor-empresas';
import { IndicadorCarregamento } from '@/components/indicador-carregamento';
import { ehVinculoDeExtrato } from '@/lib/conciliacao-extrato';
import { empresaLiberadaNoApp } from '@/lib/utils';
import { sentidoDoLancamento, valorLancamento } from '@/lib/utils';
import { useEffect, useMemo, useState } from 'react';
import { carregarEventos, foraDosTotais, lancamentoExecutado, origemDaAprovacao, type EventoAprovacao } from '@/lib/aprovacoes';
import { toast } from 'sonner';
import { csvRelatorio } from '@/lib/relatorio-csv';
import { useStore } from '@/lib/store';
import { formatCompetencia, formatCurrency, formatDate, mesmaConta, movimentoPertenceEmpresa, contaPertenceEmpresa, grupoCanonico, filiaisDoGrupo, ordenarContasBancarias, contaDeTodasEmpresas, contasSemDuplicarInativas } from '@/lib/utils';
import { BarChart3, Download, FileText } from 'lucide-react';
import { Paginacao } from '@/components/paginacao';
import { usePaginaComFiltros } from '@/lib/paginacao';
import { limitesDoMes, transferenciasInternas } from '@/lib/calendar-utils';
import { competenciaDoRelatorio, dataExibidaNoRelatorio, emAbertoDoRelatorio, mesesDoIntervalo, ordenarRelatorio, paginar, somaMeses, passaNoRelatorio, type ReferenciaRelatorio } from '@/lib/relatorio-ordem';
import { useMovimentosDeCompetencia } from '@/lib/relatorio-competencia';
import { useMovimentosDoPeriodo } from '@/hooks/use-periodo';
import { mesesComLancamentos } from '@/lib/periodo';
import { formatoCarga } from '@/components/valor-carga';

type TipoRelatorio = 'receitas' | 'despesas' | 'extrato';

/** Valor da caixa Competência que abre o intervalo (de / até). Vazio = Todas; "aaaa-mm" = um mês. */
const INTERVALO = 'intervalo';
const MESES_CURTOS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MESES_LONGOS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
/** "aaaa-mm" → "mm/aaaa" (o rótulo da opção). */
const rotuloMes = (ym: string) => `${ym.slice(5, 7)}/${ym.slice(0, 4)}`;
/** Texto da busca da opção: abreviação, nome, mm/aaaa e aaaa-mm (ex.: "out", "outubro", "10/2026"). */
const buscaDoMes = (ym: string) => { const i = Number(ym.slice(5, 7)) - 1; return `${MESES_CURTOS[i]} ${MESES_LONGOS[i]} ${rotuloMes(ym)} ${ym}`; };

export function Relatorios() {
  const { empresas, bancos, planoDespesas, planoReceitas, mesAno, agregados } = useStore();
  const hoje = new Date().toISOString().slice(0, 10);
  const [tipo, setTipo] = useState<TipoRelatorio>('extrato');
  const modoCompetencia = useStore(s => s.modoCompetencia);
  // Data de referência: sempre Pagamento ao abrir (não segue o topo e não altera o topo). Lançamento é a outra opção.
  const [referencia, setReferencia] = useState<ReferenciaRelatorio>('pagamento');
  // Período padrão: o mês do topo. Só os meses do período são buscados (sob demanda).
  const [dataInicial, setDataInicial] = useState(`${mesAno ?? hoje.slice(0, 7)}-01`);
  const [dataFinal, setDataFinal] = useState(() => limitesDoMes(Number((mesAno ?? hoje).slice(0, 4)), Number((mesAno ?? hoje).slice(5, 7))).dataFinal);
  // Competência: uma caixa (Todas | um mês | Intervalo…). Vazio = Todas (padrão). Intervalo mostra de / até.
  const [competenciaSel, setCompetenciaSel] = useState('');
  const [intervaloDe, setIntervaloDe] = useState('');
  const [intervaloAte, setIntervaloAte] = useState('');
  const emIntervalo = competenciaSel === INTERVALO;
  const competenciaInicial = emIntervalo ? intervaloDe : competenciaSel;
  const competenciaFinal = emIntervalo ? intervaloAte : competenciaSel;
  const comCompetencia = !!(competenciaInicial || competenciaFinal);
  // Opções: meses com lançamentos (pagamento e o mês anterior, pois a competência pode ser anterior), o mês atual e a
  // escolha atual. Enquanto o resumo carrega, os últimos 12 meses.
  const opcoesCompetencia = useMemo(() => {
    const s = new Set<string>([hoje.slice(0, 7)]);
    if (competenciaSel && competenciaSel !== INTERVALO) s.add(competenciaSel);
    if (agregados) for (const m of mesesComLancamentos(agregados)) { s.add(m); s.add(somaMeses(m, -1)); }
    else for (let i = 0; i < 12; i++) s.add(somaMeses(hoje.slice(0, 7), -i));
    return [...s].sort().reverse();
  }, [agregados, hoje, competenciaSel]);
  const comData = !!(dataInicial || dataFinal);
  // Busca: com datas, pelo período de datas (a competência é filtrada na tela, então um pagamento em outro mês da competência
  // também entra). Sem datas e com competência, pela competência (inclusive os pagos em outros meses). Sem nenhuma: nada.
  const mesesPeriodo = useMemo(() => (comData ? mesesDoIntervalo(dataInicial, dataFinal) : []), [comData, dataInicial, dataFinal]);
  const mesesCompetencia = useMemo(() => (!comData && comCompetencia ? mesesDoIntervalo(competenciaInicial, competenciaFinal) : []), [comData, comCompetencia, competenciaInicial, competenciaFinal]);
  const porPeriodo = useMovimentosDoPeriodo(referencia, mesesPeriodo);
  const porCompetencia = useMovimentosDeCompetencia(mesesCompetencia);
  const doModo = mesesCompetencia.length ? porCompetencia : porPeriodo;
  const mesesCarregados = mesesCompetencia.length ? mesesCompetencia : mesesPeriodo;
  const movimentos = doModo.movimentos;
  const carregando = doModo.carregando;
  const erroPeriodo = doModo.erro;
  const v = formatoCarga({ carregando, erro: erroPeriodo });
  // Empresas marcadas (várias). Nenhuma marcada = todas as liberadas.
  const [empresasMarcadas, setEmpresasMarcadas] = useState<string[]>([]);
  const [filial, setFilial] = useState('Todas');
  const [contaFiltro, setContaFiltro] = useState('Todas');
  const [classificacoesSelecionadas, setClassificacoesSelecionadas] = useState<string[]>([]);
  const [planosSelecionados, setPlanosSelecionados] = useState<string[]>([]);
  const [situacao, setSituacao] = useState('Todos');

  const empresasOpcoes = useMemo(() => [...new Set((empresas ?? []).map(e => grupoCanonico(e.nome) ?? e.nome))].filter(empresaLiberadaNoApp).sort(), [empresas]);
  const escopoEmpresas = empresasMarcadas.length ? empresasMarcadas : ['Todas'];
  const contasEmpresa = useMemo(() => contasSemDuplicarInativas(ordenarContasBancarias((bancos ?? []).filter((b: any) => escopoEmpresas.some(e => contaPertenceEmpresa(b, e))))), [bancos, empresasMarcadas]); // eslint-disable-line react-hooks/exhaustive-deps
  const filiais = useMemo(() => [...new Set([...escopoEmpresas.flatMap(e => filiaisDoGrupo(e)), ...contasEmpresa.map((b: any) => b.filial).filter(Boolean)])].sort(), [empresasMarcadas, contasEmpresa]); // eslint-disable-line react-hooks/exhaustive-deps
  const classificacoes = useMemo(() => [...new Set((movimentos ?? []).map((m: any) => m.classificacao).filter(Boolean))].sort(), [movimentos]);
  const planos = useMemo(() => {
    const catalogo = [...(planoDespesas ?? []), ...(planoReceitas ?? [])];
    const porClassificacao = classificacoesSelecionadas.length ? catalogo.filter(p => classificacoesSelecionadas.includes(p.categoria) || classificacoesSelecionadas.includes(p.codigoCategoria)) : catalogo;
    return [...new Set([...porClassificacao.map(p => p.nome), ...(movimentos ?? []).filter((m: any) => !classificacoesSelecionadas.length || classificacoesSelecionadas.includes(m.classificacao)).map((m: any) => m.planoContas)].filter(Boolean))].sort();
  }, [planoDespesas, planoReceitas, movimentos, classificacoesSelecionadas]);

  const alternar = (valor: string, lista: string[], setLista: (v: string[]) => void) => setLista(lista.includes(valor) ? lista.filter(v => v !== valor) : [...lista, valor]);
  // A seleção de empresas vale na hora e zera filial e conta (mesma regra de antes).
  const aplicarEmpresas = (lista: string[]) => { setEmpresasMarcadas(lista); setFilial('Todas'); setContaFiltro('Todas'); };

  const filtrados = useMemo(() => movimentos.filter((m: any) => {
    if (ehVinculoDeExtrato(m)) return false; // item do extrato vinculado a um lançamento da planilha
    return passaNoRelatorio(m, { dataReferencia: referencia, dataInicial, dataFinal, competenciaInicial, competenciaFinal, tipo, empresas: empresasMarcadas, filial, contaFiltro, classificacoes: classificacoesSelecionadas, planos: planosSelecionados, situacao });
  }), [movimentos, dataInicial, dataFinal, competenciaInicial, competenciaFinal, tipo, empresasMarcadas, filial, contaFiltro, classificacoesSelecionadas, planosSelecionados, situacao, referencia]);

  const contaDoRelatorio = useMemo(() => contaFiltro === 'Todas' ? undefined : contasEmpresa.find((b: any) => b.nome === contaFiltro), [contaFiltro, contasEmpresa]);
  // Título: "Pagamento 01/11/2026 a 30/11/2026 · Competência 11/2026" (a competência some quando é Todas).
  const tituloResultado = [
    `${referencia === 'lancamento' ? 'Lançamento' : 'Pagamento'} ${dataInicial ? formatDate(dataInicial) : '…'} a ${dataFinal ? formatDate(dataFinal) : '…'}`,
    ...(comCompetencia ? [`Competência ${competenciaInicial ? formatCompetencia(competenciaInicial) : '…'}${competenciaFinal !== competenciaInicial ? ` a ${competenciaFinal ? formatCompetencia(competenciaFinal) : '…'}` : ''}`] : []),
  ].join(' · ');
  // Resultado: pela data da coluna Data; no mesmo dia, entradas antes das saídas (src/lib/relatorio-ordem.ts). Paginado.
  const ordenados = useMemo(() => ordenarRelatorio(filtrados as any[], modoCompetencia, referencia), [filtrados, modoCompetencia, referencia]);
  const [pagina, setPagina] = usePaginaComFiltros(JSON.stringify([dataInicial, dataFinal, competenciaInicial, competenciaFinal, tipo, empresasMarcadas, filial, contaFiltro, classificacoesSelecionadas, planosSelecionados, situacao, modoCompetencia, referencia]));
  const pag = paginar(ordenados, pagina);

  const isReceita = (m: any) => sentidoDoLancamento(m) === 'entrada'; // C1: extrato pela coluna de fluxo
  // Várias contas: transferências entre elas se anulam e ficam fora de entradas/saídas (mesma regra do Calendário).
  const internas = useMemo(() => contaFiltro === 'Todas' ? transferenciasInternas(filtrados as any, referencia) : new Set<string>(), [filtrados, contaFiltro, referencia]);
  // Canceladas e rejeitadas (pagas ou não) ficam na lista, mas fora de entradas, saídas e saldo (fora de todos os totais).
  const semInternas = filtrados.filter((m: any) => !internas.has(m.id) && !foraDosTotais(m));
  const entradas = semInternas.filter(isReceita).reduce((s: number, m: any) => s + valorLancamento(m), 0);
  const saidas = semInternas.filter((m: any) => !isReceita(m)).reduce((s: number, m: any) => s + valorLancamento(m), 0);
  const transferenciasEntreContas = filtrados.filter((m: any) => internas.has(m.id) && !isReceita(m)).reduce((s: number, m: any) => s + valorLancamento(m), 0);

  // Origem da aprovação: decisões (aprovacoes_pagamento) só dos lançamentos da página exibida.
  const idsDaPagina = pag.itens.map((m: any) => String(m.id)).join('|');
  const [eventosPagina, setEventosPagina] = useState<{ chave: string; eventos: EventoAprovacao[] }>({ chave: '', eventos: [] });
  useEffect(() => {
    if (!idsDaPagina) { setEventosPagina({ chave: '', eventos: [] }); return; }
    let ativo = true;
    carregarEventos(idsDaPagina.split('|'))
      .then(r => { if (ativo) setEventosPagina({ chave: idsDaPagina, eventos: r.eventos }); })
      .catch(e => { console.warn('[relatórios] origem da aprovação', e); if (ativo) setEventosPagina({ chave: idsDaPagina, eventos: [] }); });
    return () => { ativo = false; };
  }, [idsDaPagina]);
  const origemNaTela = (m: any) => (eventosPagina.chave === idsDaPagina ? origemDaAprovacao(String(m.id), eventosPagina.eventos, m) : '…');

  const exportCSV = async () => {
    // CSV: decisões só dos lançamentos exportados.
    let eventos: EventoAprovacao[] = [];
    try { eventos = (await carregarEventos(ordenados.map((m: any) => String(m.id)))).eventos; }
    catch (e) { console.warn('[relatórios] origem da aprovação (CSV)', e); toast.warning('Não foi possível ler as aprovações; a coluna "Origem da aprovação" sai como "Sem aprovação".'); }
    const blob = new Blob([csvRelatorio(ordenados, comCompetencia, m => origemDaAprovacao(String(m.id), eventos, m))], { type: 'text/csv;charset=utf-8;' });
    const sufixoCompetencia = comCompetencia ? `_competencia_${competenciaInicial || 'inicio'}_${competenciaFinal || 'fim'}` : '';
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `relatorio_${tipo}${sufixoCompetencia}_${dataInicial || 'inicio'}_${dataFinal || 'fim'}.csv`; a.click(); URL.revokeObjectURL(url);
  };

  return <div className="space-y-6">
      <IndicadorCarregamento ativo={!!carregando} texto="Carregando o período…" />
    <div className="flex items-center justify-between flex-wrap gap-3"><div><h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2"><BarChart3 className="w-6 h-6 text-primary" /> Relatórios</h1><p className="text-sm text-muted-foreground mt-1">Filtros por empresa, conta, filial, classificação e plano de contas. Busca só os meses do período escolhido{mesesCarregados.length > 3 ? ` (${mesesCarregados.length} meses)` : ''}{carregando ? ' · carregando…' : ''}.</p></div><button onClick={exportCSV} className="flex items-center gap-2 bg-primary text-primary-foreground px-4 py-2 rounded-lg text-sm font-medium"><Download className="w-4 h-4" /> Exportar CSV</button></div>
    <div className="bg-card rounded-xl border shadow-sm p-5 space-y-4">
      <div className="flex gap-2 flex-wrap">{([['extrato', 'Extrato (entradas e saídas)'], ['receitas', 'Receitas'], ['despesas', 'Despesas']] as [TipoRelatorio, string][]).map(([v, l]) => <button key={v} onClick={() => setTipo(v)} className={`px-3 py-2 rounded-lg text-sm ${tipo === v ? 'bg-primary text-primary-foreground' : 'border hover:bg-muted'}`}>{l}</button>)}</div>
      {/* Linha de datas: Data de referência, Data inicial/final e Competência. Quebra em linhas em telas estreitas (flex-wrap). */}
      <div className="flex flex-wrap items-end gap-3" data-linha-datas>
        <SeletorReferenciaRelatorio valor={referencia} onChange={setReferencia} />
        <label className="text-sm space-y-1"><span>Data inicial</span><input type="date" value={dataInicial} onChange={e => setDataInicial(e.target.value)} className="field" aria-label="Data inicial" /></label>
        <label className="text-sm space-y-1"><span>Data final</span><input type="date" value={dataFinal} onChange={e => setDataFinal(e.target.value)} className="field" aria-label="Data final" /></label>
        <label className="text-sm space-y-1" data-filtro-competencia><span>Competência</span>
          <SelectBusca value={competenciaSel} onChange={e => setCompetenciaSel(e.target.value)} className="field min-w-[150px]" aria-label="Competência">
            <option value="">Todas</option>
            {opcoesCompetencia.map(m => <option key={m} value={m} data-busca={buscaDoMes(m)}>{rotuloMes(m)}</option>)}
            <option value={INTERVALO}>Intervalo…</option>
          </SelectBusca>
        </label>
        {emIntervalo && <>
          <label className="text-sm space-y-1"><span>De</span><input type="month" value={intervaloDe} onChange={e => setIntervaloDe(e.target.value)} className="field" aria-label="Competência de" /></label>
          <label className="text-sm space-y-1"><span>Até</span><input type="month" value={intervaloAte} onChange={e => setIntervaloAte(e.target.value)} className="field" aria-label="Competência até" /></label>
        </>}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"><div className="text-sm space-y-1"><span className="block">Empresa</span><SeletorEmpresas opcoes={empresasOpcoes} selecionadas={empresasMarcadas} onChange={aplicarEmpresas} /></div><label className="text-sm space-y-1"><span>Filial</span><SelectBusca value={filial} onChange={e => setFilial(e.target.value)} className="field"><option>Todas</option>{filiais.map(f => <option key={f}>{f}</option>)}</SelectBusca></label><label className="text-sm space-y-1 lg:col-span-2"><span>Conta ou caixa da empresa</span><SelectBusca value={contaFiltro} onChange={e => setContaFiltro(e.target.value)} className="field"><option value="Todas">Todas as contas e caixas da empresa</option>{contasEmpresa.map((b: any) => <option key={b.id} value={b.nome}>{b.nome}{contaDeTodasEmpresas(b) ? ' · todas as empresas' : ''}</option>)}</SelectBusca>{contaDoRelatorio && contaDeTodasEmpresas(contaDoRelatorio) && <span className="block text-xs text-muted-foreground">Conta de todas as empresas: entradas e saídas filtradas pela empresa do lançamento (filtro Empresa acima).</span>}</label><label className="text-sm space-y-1"><span>Situação</span><SelectBusca value={situacao} onChange={e => setSituacao(e.target.value)} className="field"><option>Todos</option><option>Pagas</option><option>Em aberto</option></SelectBusca></label></div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4"><MultiSelect title="1. Classificação" options={classificacoes} selected={classificacoesSelecionadas} onToggle={v => { alternar(v, classificacoesSelecionadas, setClassificacoesSelecionadas); setPlanosSelecionados([]); }} /><MultiSelect title="2. Plano de contas" options={planos} selected={planosSelecionados} onToggle={v => alternar(v, planosSelecionados, setPlanosSelecionados)} /></div>
    </div>
    <div className="grid grid-cols-2 md:grid-cols-6 gap-3"><Metric label="Movimentos" value={v(filtrados.length, String)} /><Metric label="Transferências entre contas" value={v(transferenciasEntreContas)} color="text-slate-600" /><Metric label="Entradas" value={v(entradas)} color="text-green-700" /><Metric label="Saídas" value={v(saidas)} color="text-red-700" /><Metric label="Saldo" value={v(entradas - saidas)} color={entradas >= saidas ? 'text-green-700' : 'text-red-700'} /><Metric label="Executados" value={v(filtrados.filter((m: any) => m?.origem === 'extrato' || m?.status === 'conciliado').length, String)} color="text-green-700" /></div>
    <div className="bg-card rounded-xl border shadow-sm overflow-hidden"><div className="p-4 border-b flex items-center gap-2"><FileText className="w-4 h-4 text-primary" /><span className="font-medium">Resultado do relatório</span><span className="text-sm text-muted-foreground" data-titulo-resultado>{tituloResultado}</span></div><div className="overflow-x-auto"><table className="w-full min-w-[1100px] text-sm table-fixed"><thead className="bg-muted/50"><tr><th className="text-left p-2 w-[90px]">Data</th><th className="text-left p-2 w-[100px]">Competência</th><th className="text-left p-2 w-[260px]">Descrição</th><th className="text-left p-2">Classificação</th><th className="text-left p-2">Plano</th><th className="text-left p-2">Banco</th><th className="text-left p-2">Filial</th><th className="text-right p-2 w-[130px]">Valor</th><th className="text-center p-2 w-[100px]">Status</th><th className="text-left p-2 min-w-[180px]" data-coluna="origem-aprovacao">Origem da aprovação</th></tr></thead><tbody>{pag.itens.map((m: any, i: number) => { const entrada = isReceita(m); return <tr key={m.id ?? i} className="border-t border-border/50" data-linha-relatorio data-data={dataExibidaNoRelatorio(m, modoCompetencia, referencia)} data-sentido={entrada ? 'entrada' : 'saida'}><td className="p-2 font-mono text-xs whitespace-nowrap" title={emAbertoDoRelatorio(m) ? 'em aberto: vencimento' : `Lançamento ${formatDate(m.dataLancamento)} · Pagamento ${formatDate(m.dataPagamento)}`}>{formatDate(dataExibidaNoRelatorio(m, modoCompetencia, referencia))}</td><td className="p-2 font-mono text-xs whitespace-nowrap" data-competencia>{formatCompetencia(competenciaDoRelatorio(m))}</td><td className="p-2 max-w-[260px] truncate whitespace-nowrap" title={m.item || '-'}>{m.item || '-'}</td><td className="p-2 text-xs truncate whitespace-nowrap" title={m.classificacao || '-'}>{m.classificacao || '-'}</td><td className="p-2 text-xs truncate whitespace-nowrap" title={m.planoContas || '-'}>{m.planoContas || '-'}</td><td className="p-2 text-xs truncate whitespace-nowrap" title={m.banco || '-'}>{m.banco || '-'}</td><td className="p-2 text-xs truncate whitespace-nowrap" title={m.filial || '-'}>{m.filial || '-'}</td><td className={`p-2 text-right font-mono font-medium whitespace-nowrap ${entrada ? 'text-green-700' : 'text-red-700'}`}>{formatCurrency(valorLancamento(m))}</td><td className="p-2 text-center text-xs whitespace-nowrap">{m.origem === 'extrato' ? 'Executado' : m.status}</td><td className="p-2 text-xs" data-origem-aprovacao>{origemNaTela(m)}</td></tr>; })}</tbody></table>{filtrados.length === 0 && <p className="p-8 text-center text-muted-foreground">{!comData && !comCompetencia ? 'Escolha uma data ou uma competência para ver o resultado.' : 'Nenhum movimento encontrado.'}</p>}</div>
      <Paginacao {...pag} onPagina={setPagina} />
    </div>
  </div>;
}

function MultiSelect({ title, options, selected, onToggle, buscavel = false }: { title: string; options: string[]; selected: string[]; onToggle: (v: string) => void; buscavel?: boolean }) {
  const [busca, setBusca] = useState('');
  const lista = buscavel && busca.trim() ? options.filter(o => o.toLowerCase().includes(busca.trim().toLowerCase())) : options;
  return <div><div className="text-sm font-medium mb-2">{title} <span className="text-xs text-muted-foreground">(múltipla escolha)</span></div>{buscavel && <input className="field mb-2 text-xs" placeholder="Buscar…" value={busca} onChange={e => setBusca(e.target.value)} aria-label={`Buscar em ${title}`} />}<div className="max-h-36 overflow-y-auto rounded-lg border p-2 space-y-1">{lista.length ? lista.map(o => <label key={o} className="flex items-center gap-2 text-xs cursor-pointer"><input type="checkbox" checked={selected.includes(o)} onChange={() => onToggle(o)} />{o}</label>) : <span className="text-xs text-muted-foreground">{options.length ? 'Nenhuma encontrada.' : 'Selecione uma classificação primeiro.'}</span>}</div></div>; }
function Metric({ label, value, color = 'text-foreground' }: { label: string; value: import('react').ReactNode; color?: string }) { return <div className="bg-card rounded-lg p-4 border shadow-sm"><p className="text-xs text-muted-foreground">{label}</p><p className={`text-xl font-bold font-mono ${color}`}>{value}</p></div>; }

/** Data de referência do Relatórios: Pagamento ou Lançamento (só deste relatório; não muda o topo). */
function SeletorReferenciaRelatorio({ valor, onChange }: { valor: ReferenciaRelatorio; onChange: (v: ReferenciaRelatorio) => void }) {
  const opcoes: [ReferenciaRelatorio, string, string][] = [
    ['pagamento', 'Pagamento', 'Data do pagamento; sem pagamento, a do vencimento'],
    ['lancamento', 'Lançamento', 'Data de lançamento'],
  ];
  return (
    <div className="text-sm space-y-1">
      <span className="block">Data de referência</span>
      <div className="flex border border-border rounded-lg overflow-hidden w-fit" role="group" aria-label="Data de referência">
        {opcoes.map(([v, rotulo, dica]) => (
          <button key={v} type="button" title={dica} onClick={() => onChange(v)}
            className={`px-3 py-1.5 ${valor === v ? 'bg-primary text-primary-foreground' : 'bg-card hover:bg-muted'}`}>{rotulo}</button>
        ))}
      </div>
    </div>
  );
}
