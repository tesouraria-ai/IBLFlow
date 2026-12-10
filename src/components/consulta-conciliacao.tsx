'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Download, Loader2, RefreshCw, Search, X } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Paginacao } from '@/components/paginacao';
import { PainelVerConciliacao } from '@/components/painel-ver-conciliacao';
import {
  buscarExtratosPendentes, buscarIdsPorTitulo, carregarPaginaConsulta, carregarVinculosDoId, comTempoLimite, PAGINA_CONSULTA,
  periodoPadrao, type FiltrosServidor, type Periodo,
} from '@/lib/consulta-conciliacao-carga';
import {
  abaConsulta, conciliacoesDoLancamento, fornecedorDe, filtrarConciliacoes, lancamentosComTitulo, montarConciliacoes, ordenarConciliacoes,
  ROTULO_TIPO, sugestoesParaLancamento, tituloDe, TEXTO_DIRETO,
  type Conciliacao, type ColunaConsulta, type FiltrosConsulta, type TipoVinculo,
} from '@/lib/consulta-conciliacao';
import type { ParSugerido } from '@/lib/conciliacao-extrato';
import { gerarXlsxFormatadoAbas } from '@/lib/xlsx-writer';
import { MIME_XLSX } from '@/lib/exportacao-lancamentos';
import { formatCurrency, formatDate } from '@/lib/utils';

const ORIGENS = ['extrato', 'manual', 'sisgp', 'ixc', 'planilha'];
const TIPOS = Object.keys(ROTULO_TIPO) as TipoVinculo[];
const msgErro = (e: unknown) => (e instanceof Error ? e.message : 'Não foi possível ler as conciliações. Tente de novo.');
const dataBr = (iso: string, ano = false) => { const [a, m, d] = iso.split('-'); return a && m && d ? `${d}/${m}${ano ? `/${a}` : ''}` : iso; };
/** "04/12 a 10/12"; com ano só quando o período cruza anos. */
const rotuloPeriodo = (p: Periodo) => { const ano = p.de.slice(0, 4) !== p.ate.slice(0, 4); return `${dataBr(p.de, ano)} a ${dataBr(p.ate, ano)}`; };

/** Rascunho dos filtros de servidor (só viram consulta ao clicar em Atualizar). */
type Rascunho = { de: string; ate: string; empresa: string; banco: string; texto: string };
/** Filtros de página: aplicados às linhas já carregadas da página atual. */
type FiltrosPagina = Pick<FiltrosConsulta, 'valorMin' | 'valorMax' | 'titulo' | 'fornecedor' | 'origem' | 'conciliadoPor' | 'lote' | 'tipo'>;
type Busca = { termo: string; achadas: Conciliacao[]; sugestoes: ParSugerido[]; encontrados: number; erro?: string };

/** Aba "Consultar conciliação": por período (padrão, últimos 7 dias), paginada no servidor (50 por página). */
export function ConsultaConciliacao({ isAdmin }: { isAdmin: boolean }) {
  const padrao = useMemo(() => periodoPadrao(), []);
  const [rascunho, setRascunho] = useState<Rascunho>({ de: padrao.de, ate: padrao.ate, empresa: '', banco: '', texto: '' });
  const [aplicado, setAplicado] = useState<FiltrosServidor>({ periodo: padrao });
  const [pagina, setPagina] = useState(1);
  const [dados, setDados] = useState<{ movs: any[]; total: number } | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [avisoRascunho, setAvisoRascunho] = useState('');
  const [filtrosPagina, setFiltrosPagina] = useState<FiltrosPagina>({});
  const [ordem, setOrdem] = useState<{ coluna: ColunaConsulta; sentido: 1 | -1 }>({ coluna: 'dataExtrato', sentido: -1 });
  const [selecionada, setSelecionada] = useState<Conciliacao | null>(null);
  const [termo, setTermo] = useState('');
  const [buscando, setBuscando] = useState(false);
  const [busca, setBusca] = useState<Busca | null>(null);
  // Último pedido: ignora respostas antigas e permite "Tentar de novo" e "Atualizar" sem refazer o estado.
  const pedido = useRef(0);
  const ultimo = useRef<{ f: FiltrosServidor; p: number }>({ f: { periodo: padrao }, p: 1 });

  const carregar = useCallback(async (f: FiltrosServidor, p: number) => {
    const id = ++pedido.current;
    ultimo.current = { f, p };
    setCarregando(true); setErro('');
    try {
      const r = await comTempoLimite(carregarPaginaConsulta(supabase, f, p));
      if (id === pedido.current) setDados(r);
    } catch (e) {
      if (id === pedido.current) { setDados(null); setErro(msgErro(e)); }
    } finally {
      if (id === pedido.current) setCarregando(false);
    }
  }, []);

  // Uma única carga ao abrir a aba (dependência estável: a função não muda entre renders).
  useEffect(() => { void carregar({ periodo: padrao }, 1); }, [carregar, padrao]);

  /** Atualizar: aplica o rascunho dos filtros de servidor e busca. Sem período, só busca aqui (nunca sozinho). */
  const atualizar = () => {
    if (!!rascunho.de !== !!rascunho.ate) { setAvisoRascunho('Preencha as duas datas do período, ou limpe as duas.'); return; }
    if (rascunho.de && rascunho.ate && rascunho.de > rascunho.ate) { setAvisoRascunho('A data inicial é posterior à final.'); return; }
    setAvisoRascunho('');
    const periodo: Periodo | null = rascunho.de && rascunho.ate ? { de: rascunho.de, ate: rascunho.ate } : null;
    const f: FiltrosServidor = { periodo, empresa: rascunho.empresa, banco: rascunho.banco, texto: rascunho.texto };
    setAplicado(f);
    setPagina(1);
    void carregar(f, 1);
  };
  const irPagina = (p: number) => { setPagina(p); void carregar(aplicado, p); };
  const tentarDeNovo = () => void carregar(ultimo.current.f, ultimo.current.p);

  const rows = useMemo(() => montarConciliacoes(dados?.movs ?? []), [dados]);
  const filtradas = useMemo(
    () => ordenarConciliacoes(filtrarConciliacoes(rows, filtrosPagina as FiltrosConsulta), ordem.coluna, ordem.sentido),
    [rows, filtrosPagina, ordem],
  );
  const total = dados?.total ?? 0;
  const paginas = Math.max(1, Math.ceil(total / PAGINA_CONSULTA));
  const pag = Math.min(pagina, paginas);
  const periodoTexto = aplicado.periodo ? `Mostrando conciliações de ${rotuloPeriodo(aplicado.periodo)}` : 'Sem período: todas as datas';

  const ordenarPor = (coluna: ColunaConsulta) => {
    setOrdem(o => (o.coluna === coluna ? { coluna, sentido: o.sentido === 1 ? -1 : 1 } : { coluna, sentido: 1 }));
  };
  const cabecalho = (rotulo: string, coluna: ColunaConsulta) => {
    const ativa = ordem.coluna === coluna;
    return (
      <th scope="col" aria-sort={ativa ? (ordem.sentido === 1 ? 'ascending' : 'descending') : 'none'} className="whitespace-nowrap px-2 py-2 text-left font-medium">
        <button type="button" onClick={() => ordenarPor(coluna)} className="hover:underline">{rotulo}{ativa ? (ordem.sentido === 1 ? ' ▲' : ' ▼') : ''}</button>
      </th>
    );
  };

  const pesquisar = async () => {
    const t = termo.trim();
    if (!t) return;
    setBuscando(true);
    try {
      // Busca pontual: não usa período. Primeiro a página carregada; senão, o banco pelo id/título.
      let base: any[] = dados?.movs ?? [];
      let ids = lancamentosComTitulo(base, t).map(m => String(m.id));
      if (!ids.length) {
        ids = await buscarIdsPorTitulo(supabase, t);
        if (ids.length) base = [...base, ...(await carregarVinculosDoId(supabase, ids))];
      }
      const idSet = new Set(ids);
      const achadas = conciliacoesDoLancamento(montarConciliacoes(base), idSet);
      let sugestoes: ParSugerido[] = [];
      if (!achadas.length && ids.length) {
        const lancs = base.filter(m => idSet.has(String(m.id)));
        sugestoes = sugestoesParaLancamento([...lancs, ...(await buscarExtratosPendentes(supabase, lancs))], idSet);
      }
      setBusca({ termo: t, achadas, sugestoes, encontrados: ids.length });
    } catch (e) {
      setBusca({ termo: t, achadas: [], sugestoes: [], encontrados: 0, erro: msgErro(e) });
    } finally {
      setBuscando(false);
    }
  };

  const exportar = () => {
    const bytes = gerarXlsxFormatadoAbas([abaConsulta(filtradas)]);
    const url = URL.createObjectURL(new Blob([bytes], { type: MIME_XLSX }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `Conciliacoes_${aplicado.periodo ? `${aplicado.periodo.de}_${aplicado.periodo.ate}` : 'sem-periodo'}_pag${pag}.xlsx`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const campo = 'h-9 w-full rounded-md border bg-background px-2 text-sm';
  const temFiltroPagina = Object.values(filtrosPagina).some(v => v !== undefined && v !== '');
  const mudarPagina = (patch: FiltrosPagina) => setFiltrosPagina(f => ({ ...f, ...patch }));

  return (
    <div className="space-y-4" data-consulta-conciliacao>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-3xl text-sm text-muted-foreground">
          Uma linha por conciliação: a linha do extrato ao lado do lançamento. Só leitura.
        </p>
        <div className="flex gap-2">
          <button type="button" onClick={atualizar} disabled={carregando} className="inline-flex items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground disabled:opacity-40">
            {carregando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <RefreshCw className="h-4 w-4" aria-hidden />} Atualizar
          </button>
          <button type="button" onClick={exportar} disabled={!filtradas.length} className="inline-flex items-center gap-1 rounded-md border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-40">
            <Download className="h-4 w-4" aria-hidden /> Exportar página ({filtradas.length})
          </button>
        </div>
      </div>

      <fieldset className="grid gap-2 rounded-lg border bg-card p-3 sm:grid-cols-2 lg:grid-cols-5">
        <legend className="px-1 text-sm font-medium">Período e filtros do servidor</legend>
        <label className="text-xs">Conciliado de<input type="date" className={campo} value={rascunho.de} onChange={e => setRascunho(r => ({ ...r, de: e.target.value }))} /></label>
        <label className="text-xs">Conciliado até<input type="date" className={campo} value={rascunho.ate} onChange={e => setRascunho(r => ({ ...r, ate: e.target.value }))} /></label>
        <label className="text-xs">Empresa<input className={campo} value={rascunho.empresa} onChange={e => setRascunho(r => ({ ...r, empresa: e.target.value }))} /></label>
        <label className="text-xs">Banco/conta<input className={campo} value={rascunho.banco} onChange={e => setRascunho(r => ({ ...r, banco: e.target.value }))} /></label>
        <label className="text-xs">Descrição ou histórico<input className={campo} value={rascunho.texto} onChange={e => setRascunho(r => ({ ...r, texto: e.target.value }))} /></label>
        {avisoRascunho && <p role="alert" className="text-xs text-red-700 sm:col-span-2 lg:col-span-5">{avisoRascunho}</p>}
        {!rascunho.de && !rascunho.ate && (
          <p role="status" className="flex items-center gap-1 text-xs text-amber-800 sm:col-span-2 lg:col-span-5">
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> Sem período: a consulta pode demorar. Clique em Atualizar para buscar.
          </p>
        )}
      </fieldset>

      {erro ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">
          <span>{erro}</span>
          <button type="button" onClick={tentarDeNovo} className="rounded border border-red-400 px-2 py-0.5 hover:bg-red-100">Tentar de novo</button>
        </div>
      ) : (
        <p className="text-sm font-medium" aria-live="polite">
          {carregando ? <span className="inline-flex items-center gap-1 text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Carregando conciliações…</span>
            : <>{periodoTexto} · {total} linha(s) de extrato conciliadas</>}
        </p>
      )}

      <form onSubmit={e => { e.preventDefault(); void pesquisar(); }} className="rounded-lg border bg-card p-3 space-y-2">
        <label className="text-sm font-medium" htmlFor="consulta-busca-titulo">Busca reversa: nº do título SISGP ou id do lançamento (sem período)</label>
        <div className="flex gap-2">
          <input id="consulta-busca-titulo" value={termo} onChange={e => setTermo(e.target.value)} className={campo} placeholder="Ex.: 5521" />
          <button type="submit" disabled={buscando || !termo.trim()} className="inline-flex shrink-0 items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground disabled:opacity-40">
            {buscando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Search className="h-4 w-4" aria-hidden />} Buscar
          </button>
        </div>
        {busca && <ResultadoBusca busca={busca} onVer={setSelecionada} onFechar={() => setBusca(null)} />}
      </form>

      <fieldset className="grid gap-2 rounded-lg border bg-card p-3 sm:grid-cols-2 lg:grid-cols-4">
        <legend className="px-1 text-sm font-medium">Filtros desta página (aplicados às linhas carregadas)</legend>
        <label className="text-xs">Valor mínimo<input type="number" step="0.01" className={campo} value={filtrosPagina.valorMin ?? ''} onChange={e => mudarPagina({ valorMin: e.target.value === '' ? undefined : Number(e.target.value) })} /></label>
        <label className="text-xs">Valor máximo (igual ao mínimo = exato)<input type="number" step="0.01" className={campo} value={filtrosPagina.valorMax ?? ''} onChange={e => mudarPagina({ valorMax: e.target.value === '' ? undefined : Number(e.target.value) })} /></label>
        <label className="text-xs">Nº título SISGP<input className={campo} value={filtrosPagina.titulo ?? ''} onChange={e => mudarPagina({ titulo: e.target.value || undefined })} /></label>
        <label className="text-xs">Fornecedor<input className={campo} value={filtrosPagina.fornecedor ?? ''} onChange={e => mudarPagina({ fornecedor: e.target.value || undefined })} /></label>
        <label className="text-xs">Origem do lançamento
          <select className={campo} value={filtrosPagina.origem ?? ''} onChange={e => mudarPagina({ origem: e.target.value || undefined })}>
            <option value="">Todas</option>
            {ORIGENS.map(o => <option key={o} value={o}>{o}</option>)}
          </select>
        </label>
        <label className="text-xs">Tipo do vínculo
          <select className={campo} value={filtrosPagina.tipo ?? ''} onChange={e => mudarPagina({ tipo: (e.target.value || '') as TipoVinculo | '' })}>
            <option value="">Todos</option>
            {TIPOS.map(t => <option key={t} value={t}>{ROTULO_TIPO[t]}</option>)}
          </select>
        </label>
        <label className="text-xs">Conciliado por<input className={campo} value={filtrosPagina.conciliadoPor ?? ''} onChange={e => mudarPagina({ conciliadoPor: e.target.value || undefined })} /></label>
        <label className="text-xs">Lote<input className={campo} value={filtrosPagina.lote ?? ''} onChange={e => mudarPagina({ lote: e.target.value || undefined })} /></label>
        <div className="flex items-end">
          {temFiltroPagina && <button type="button" onClick={() => setFiltrosPagina({})} className="inline-flex items-center gap-1 text-sm underline"><X className="h-3.5 w-3.5" aria-hidden /> Limpar filtros da página</button>}
        </div>
      </fieldset>

      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="min-w-full text-xs">
          <thead className="bg-muted/50">
            <tr>
              {cabecalho('Data extrato', 'dataExtrato')}
              {cabecalho('Banco/conta', 'banco')}
              <th scope="col" className="px-2 py-2 text-left font-medium">Histórico do banco</th>
              {cabecalho('Valor', 'valor')}
              {cabecalho('Tipo', 'tipo')}
              {cabecalho('Nº título', 'titulo')}
              {cabecalho('Fornecedor', 'fornecedor')}
              <th scope="col" className="px-2 py-2 text-left font-medium">Vencimento</th>
              <th scope="col" className="px-2 py-2 text-left font-medium">Origem</th>
              <th scope="col" className="px-2 py-2 text-left font-medium">Situação</th>
              {cabecalho('Conciliado por', 'conciliadoPor')}
              {cabecalho('Conciliado em', 'conciliadoEm')}
              {cabecalho('Lote', 'lote')}
              <th scope="col" className="px-2 py-2 text-left font-medium"><span className="sr-only">Ação</span></th>
            </tr>
          </thead>
          <tbody>
            {filtradas.map(r => (
              <tr key={r.chave} className="border-t align-top hover:bg-muted/30">
                <td className="whitespace-nowrap px-2 py-2">{r.dataExtrato ? formatDate(r.dataExtrato) : '—'}</td>
                <td className="px-2 py-2">{r.banco || '—'}</td>
                <td className="max-w-[16rem] px-2 py-2 break-words">{r.historico || '—'}</td>
                <td className="whitespace-nowrap px-2 py-2 text-right font-mono">{formatCurrency(r.valor)}</td>
                <td className="px-2 py-2" title={r.motivo || undefined}>
                  <span className={r.tipo === 'quebrado' ? 'font-semibold text-amber-800' : ''}>{ROTULO_TIPO[r.tipo]}</span>
                  {r.tipo === 'direto' && <div className="text-muted-foreground">{TEXTO_DIRETO}</div>}
                  {r.tipo === 'quebrado' && <div className="text-amber-800">{r.motivo}</div>}
                </td>
                <td className="px-2 py-2">{r.titulos.join(' | ') || '—'}</td>
                <td className="max-w-[14rem] px-2 py-2 break-words">{r.fornecedores.join(' | ') || r.lancamentos.map(m => String(m.item ?? '')).join(' | ') || '—'}</td>
                <td className="whitespace-nowrap px-2 py-2">{r.lancamentos.length ? r.lancamentos.map(m => formatDate(String(m.dataVencimento ?? ''))).join(' | ') : '—'}</td>
                <td className="px-2 py-2">{r.origens.join(' | ')}</td>
                <td className="px-2 py-2">{r.situacoes.join(' | ') || '—'}</td>
                <td className="px-2 py-2">{r.conciliadoPor || '—'}</td>
                <td className="whitespace-nowrap px-2 py-2">{r.conciliadoEm ? formatDate(r.conciliadoEm.slice(0, 10)) : '—'}</td>
                <td className="px-2 py-2">{r.lote || '—'}</td>
                <td className="px-2 py-2"><button type="button" onClick={() => setSelecionada(r)} className="rounded border px-2 py-1 hover:bg-muted">Ver conciliação</button></td>
              </tr>
            ))}
            {!carregando && !erro && !filtradas.length && (
              <tr><td colSpan={14} className="px-3 py-6 text-center text-muted-foreground">Nenhuma conciliação neste período.</td></tr>
            )}
          </tbody>
        </table>
        {total > 0 && (
          <Paginacao pagina={pag} paginas={paginas} de={(pag - 1) * PAGINA_CONSULTA + 1} ate={Math.min(pag * PAGINA_CONSULTA, total)}
            total={total} rotulo="linhas de extrato" onPagina={irPagina} />
        )}
      </div>

      <PainelVerConciliacao aberto={!!selecionada} conciliacao={selecionada} isAdmin={isAdmin}
        onFechar={() => setSelecionada(null)} onDesfeito={() => { setSelecionada(null); tentarDeNovo(); }} />
    </div>
  );
}

function ResultadoBusca({ busca, onVer, onFechar }: { busca: Busca; onVer: (c: Conciliacao) => void; onFechar: () => void }) {
  return (
    <div className="rounded-md border bg-muted/30 p-3 text-sm space-y-2" aria-live="polite">
      <div className="flex items-center justify-between">
        <span className="font-medium">Resultado para «{busca.termo}»</span>
        <button type="button" onClick={onFechar} className="text-xs underline">Fechar</button>
      </div>
      {busca.erro && <p role="alert" className="text-red-700">{busca.erro}</p>}
      {!busca.erro && !busca.encontrados && <p>Nenhum lançamento com este título ou id.</p>}
      {busca.achadas.map(c => (
        <div key={c.chave} className="flex flex-wrap items-center gap-2">
          <span>{ROTULO_TIPO[c.tipo]} · {formatDate(c.dataExtrato)} · {formatCurrency(c.valor)} · {c.lancamentos.map(m => `${m.id}${tituloDe(m) ? ` (título ${tituloDe(m)})` : ''} ${fornecedorDe(m)}`).join(' | ') || 'linha do extrato'}</span>
          <button type="button" onClick={() => onVer(c)} className="rounded border px-2 py-0.5 hover:bg-background">Ver conciliação</button>
        </div>
      ))}
      {busca.encontrados > 0 && !busca.achadas.length && (
        <div className="space-y-1">
          <p className="font-medium">Sem conciliação.</p>
          {busca.sugestoes.length ? busca.sugestoes.map(p => (
            <p key={`${p.extratoId}-${p.internoId}`}>Sugestão: linha do extrato {p.extratoId} ({formatCurrency(p.valor)} em {formatDate(p.data)}, {p.historicoBanco}) — {p.motivo}.</p>
          )) : <p>Nenhuma linha pendente do extrato com o mesmo valor e data.</p>}
        </div>
      )}
    </div>
  );
}
