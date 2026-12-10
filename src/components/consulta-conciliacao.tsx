'use client';
import { useMemo, useRef, useState } from 'react';
import { Download, Loader2, RefreshCw, Search, X } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useStore } from '@/lib/store';
import { contasDaConciliacao } from '@/lib/conta-conciliacao';
import { Paginacao } from '@/components/paginacao';
import { PainelVerConciliacao } from '@/components/painel-ver-conciliacao';
import {
  buscarExtratosPendentes, buscarIdsPorTitulo, carregarPaginaConsulta, carregarVinculosDoId, comTempoLimite, ErroLimite,
  MAX_CONTAS, PAGINA_CONSULTA, periodoPadrao, type FiltrosServidor, type Periodo, validarBusca,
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
const MSG_INICIAL = 'Selecione uma ou mais contas e o período e clique em Buscar.';
const msgErro = (e: unknown) => (e instanceof Error ? e.message : 'Não foi possível ler as conciliações. Tente de novo.');
const dataBr = (iso: string, ano = false) => { const [a, m, d] = iso.split('-'); return a && m && d ? `${d}/${m}${ano ? `/${a}` : ''}` : iso; };
/** "04/12 a 10/12"; com ano só quando o período cruza anos. */
const rotuloPeriodo = (p: Periodo) => { const ano = p.de.slice(0, 4) !== p.ate.slice(0, 4); return `${dataBr(p.de, ano)} a ${dataBr(p.ate, ano)}`; };

/** Filtros de página: aplicados às linhas já carregadas da página atual. */
type FiltrosPagina = Pick<FiltrosConsulta, 'valorMin' | 'valorMax' | 'titulo' | 'fornecedor' | 'origem' | 'conciliadoPor' | 'lote' | 'tipo'>;
type Busca = { termo: string; achadas: Conciliacao[]; sugestoes: ParSugerido[]; encontrados: number; erro?: string };
type Resultado = { movs: any[]; total: number };

/** Aba "Consultar conciliação". Começa vazia: só consulta ao clicar em Buscar (ou Atualizar, que repete a última busca),
 *  com pelo menos 1 conta (até 5), período de até 15 dias e até 2.000 resultados. Sem carga automática. */
export function ConsultaConciliacao({ isAdmin }: { isAdmin: boolean }) {
  const bancos = useStore(s => s.bancos);
  const contas = useMemo(() => contasDaConciliacao((bancos ?? []) as any[]).map((c: any) => String(c.nome ?? '')).filter(Boolean).sort(), [bancos]);
  const padrao = useMemo(() => periodoPadrao(), []);
  const [rascunho, setRascunho] = useState<{ de: string; ate: string }>({ de: padrao.de, ate: padrao.ate });
  const [contasSel, setContasSel] = useState<string[]>([]);
  const [texto, setTexto] = useState('');
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [pagina, setPagina] = useState(1);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [ultima, setUltima] = useState<{ f: FiltrosServidor; p: number } | null>(null);
  const [filtrosPagina, setFiltrosPagina] = useState<FiltrosPagina>({});
  const [ordem, setOrdem] = useState<{ coluna: ColunaConsulta; sentido: 1 | -1 }>({ coluna: 'dataExtrato', sentido: -1 });
  const [selecionada, setSelecionada] = useState<Conciliacao | null>(null);
  const [termo, setTermo] = useState('');
  const [buscando, setBuscando] = useState(false);
  const [busca, setBusca] = useState<Busca | null>(null);
  // Uma busca por vez: enquanto uma roda, nenhuma outra começa (o botão também fica desabilitado).
  const emCurso = useRef(false);

  const periodoForm: Periodo | null = rascunho.de && rascunho.ate ? rascunho : null;
  const bloqueio = validarBusca({ periodo: periodoForm, contas: contasSel });

  const executar = async (f: FiltrosServidor, p: number) => {
    if (emCurso.current) return;
    emCurso.current = true;
    setUltima({ f, p });
    setCarregando(true); setErro(''); setAviso('');
    try {
      const r = await comTempoLimite(carregarPaginaConsulta(supabase, f, p));
      setResultado(r);
    } catch (e) {
      setResultado(null);
      if (e instanceof ErroLimite) setAviso(e.message);
      else setErro(msgErro(e));
    } finally {
      emCurso.current = false;
      setCarregando(false);
    }
  };

  /** Buscar: só com regras válidas. Reinicia na página 1. */
  const buscar = () => {
    if (bloqueio || !periodoForm || carregando) return;
    setPagina(1);
    void executar({ periodo: periodoForm, contas: contasSel, texto }, 1);
  };
  /** Atualizar: repete a última busca (mesmos filtros e página). */
  const atualizar = () => { if (ultima && !carregando) void executar(ultima.f, ultima.p); };
  const irPagina = (p: number) => { if (ultima && !carregando) { setPagina(p); void executar(ultima.f, p); } };

  const toggleConta = (nome: string) => setContasSel(s => s.includes(nome) ? s.filter(x => x !== nome) : [...s, nome]);

  const movs = resultado?.movs ?? [];
  const rows = useMemo(() => montarConciliacoes(movs), [resultado]);
  const filtradas = useMemo(
    () => ordenarConciliacoes(filtrarConciliacoes(rows, filtrosPagina as FiltrosConsulta), ordem.coluna, ordem.sentido),
    [rows, filtrosPagina, ordem],
  );
  const total = resultado?.total ?? 0;
  const paginas = Math.max(1, Math.ceil(total / PAGINA_CONSULTA));
  const pag = Math.min(ultima?.p ?? 1, paginas);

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

  /** Busca reversa: pontual, sem período, no máximo 50 resultados. Primeiro a página carregada; senão, o banco. */
  const pesquisar = async () => {
    const t = termo.trim();
    if (!t || buscando) return;
    setBuscando(true);
    try {
      let base: any[] = movs;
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
    a.download = `Conciliacoes_${ultima ? `${ultima.f.periodo.de}_${ultima.f.periodo.ate}` : 'sem-busca'}_pag${pag}.xlsx`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const campo = 'h-9 w-full rounded-md border bg-background px-2 text-sm';
  const temFiltroPagina = Object.values(filtrosPagina).some(v => v !== undefined && v !== '');
  const mudarPagina = (patch: FiltrosPagina) => setFiltrosPagina(f => ({ ...f, ...patch }));
  const limiteContas = contasSel.length >= MAX_CONTAS;

  return (
    <div className="space-y-4" data-consulta-conciliacao>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-3xl text-sm text-muted-foreground">
          Uma linha por conciliação: a linha do extrato ao lado do lançamento. Só leitura. A consulta roda só ao clicar em Buscar.
        </p>
        <div className="flex gap-2">
          <button type="button" onClick={atualizar} disabled={!ultima || carregando} className="inline-flex items-center gap-1 rounded-md border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-40">
            <RefreshCw className="h-4 w-4" aria-hidden /> Atualizar
          </button>
          <button type="button" onClick={exportar} disabled={!filtradas.length} className="inline-flex items-center gap-1 rounded-md border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-40">
            <Download className="h-4 w-4" aria-hidden /> Exportar página ({filtradas.length})
          </button>
        </div>
      </div>

      <fieldset className="space-y-3 rounded-lg border bg-card p-3">
        <legend className="px-1 text-sm font-medium">Contas, período e busca (até {MAX_CONTAS} contas e 15 dias)</legend>
        <div>
          <p className="mb-1 text-xs font-medium">Contas bancárias {limiteContas && <span className="text-muted-foreground">· máximo de {MAX_CONTAS} atingido</span>}</p>
          {contas.length === 0 ? <p className="text-xs text-muted-foreground">Nenhuma conta que entra na conciliação.</p> : (
            <div className="flex flex-wrap gap-2">
              {contas.map(nome => {
                const marcada = contasSel.includes(nome);
                return (
                  <label key={nome} className={`flex items-center gap-1 rounded-md border px-2 py-1 text-xs ${!marcada && limiteContas ? 'opacity-50' : ''}`}>
                    <input type="checkbox" checked={marcada} disabled={!marcada && limiteContas} onChange={() => toggleConta(nome)} />
                    {nome}
                  </label>
                );
              })}
            </div>
          )}
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="text-xs">Conciliado de<input type="date" className={campo} value={rascunho.de} onChange={e => setRascunho(r => ({ ...r, de: e.target.value }))} /></label>
          <label className="text-xs">Conciliado até<input type="date" className={campo} value={rascunho.ate} onChange={e => setRascunho(r => ({ ...r, ate: e.target.value }))} /></label>
          <label className="text-xs">Descrição ou histórico<input className={campo} value={texto} onChange={e => setTexto(e.target.value)} /></label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={buscar} disabled={!!bloqueio || carregando}
            className="inline-flex items-center gap-1 rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-40">
            {carregando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Search className="h-4 w-4" aria-hidden />} Buscar
          </button>
          {bloqueio && <p role="status" className="text-xs font-medium text-red-700">{bloqueio}</p>}
        </div>
      </fieldset>

      {carregando && (
        <p role="status" className="inline-flex items-center gap-1 text-sm text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Consultando…</p>
      )}
      {aviso && <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">{aviso}</p>}
      {erro && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">
          <span>{erro}</span>
          <button type="button" onClick={atualizar} className="rounded border border-red-400 px-2 py-0.5 hover:bg-red-100">Tentar de novo</button>
        </div>
      )}
      {!ultima && <p className="text-sm text-muted-foreground">{MSG_INICIAL}</p>}
      {ultima && resultado && !carregando && (
        <p className="text-sm font-medium" aria-live="polite">
          Mostrando conciliações de {rotuloPeriodo(ultima.f.periodo)} · {ultima.f.contas.length} conta(s) · {total} linha(s) de extrato conciliadas
        </p>
      )}

      <form onSubmit={e => { e.preventDefault(); void pesquisar(); }} className="rounded-lg border bg-card p-3 space-y-2">
        <label className="text-sm font-medium" htmlFor="consulta-busca-titulo">Busca reversa: nº do título SISGP ou id do lançamento (sem período, até 50 resultados)</label>
        <div className="flex gap-2">
          <input id="consulta-busca-titulo" value={termo} onChange={e => setTermo(e.target.value)} className={campo} placeholder="Ex.: 5521" />
          <button type="submit" disabled={buscando || !termo.trim()} className="inline-flex shrink-0 items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground disabled:opacity-40">
            {buscando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Search className="h-4 w-4" aria-hidden />} Buscar
          </button>
        </div>
        {busca && <ResultadoBusca busca={busca} onVer={setSelecionada} onFechar={() => setBusca(null)} />}
      </form>

      {resultado && (
        <>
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
                {!filtradas.length && (
                  <tr><td colSpan={13} className="px-3 py-6 text-center text-muted-foreground">Nenhuma conciliação nesta busca.</td></tr>
                )}
              </tbody>
            </table>
            {total > 0 && (
              <Paginacao pagina={pag} paginas={paginas} de={(pag - 1) * PAGINA_CONSULTA + 1} ate={Math.min(pag * PAGINA_CONSULTA, total)}
                total={total} rotulo="linhas de extrato" onPagina={irPagina} />
            )}
          </div>
        </>
      )}

      <PainelVerConciliacao aberto={!!selecionada} conciliacao={selecionada} isAdmin={isAdmin}
        onFechar={() => setSelecionada(null)} onDesfeito={() => { setSelecionada(null); atualizar(); }} />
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
