'use client';
import { useEffect, useMemo, useState } from 'react';
import { Download, Loader2, RefreshCw, Search, X } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Paginacao } from '@/components/paginacao';
import { PainelVerConciliacao } from '@/components/painel-ver-conciliacao';
import { carregarConciliacoes, buscarExtratosPendentes, buscarIdsPorTitulo, carregarVinculosDoId } from '@/lib/consulta-conciliacao-carga';
import {
  abaConsulta, conciliacoesDoLancamento, fornecedorDe, filtrarConciliacoes, lancamentosComTitulo, montarConciliacoes, ordenarConciliacoes,
  ROTULO_TIPO, sugestoesParaLancamento, tituloDe, TEXTO_DIRETO,
  type Conciliacao, type ColunaConsulta, type FiltrosConsulta, type TipoVinculo,
} from '@/lib/consulta-conciliacao';
import type { ParSugerido } from '@/lib/conciliacao-extrato';
import { gerarXlsxFormatadoAbas } from '@/lib/xlsx-writer';
import { MIME_XLSX } from '@/lib/exportacao-lancamentos';
import { formatCurrency, formatDate } from '@/lib/utils';

const POR_PAGINA = 50;
const ORIGENS = ['extrato', 'manual', 'sisgp', 'ixc', 'planilha'];
const TIPOS = Object.keys(ROTULO_TIPO) as TipoVinculo[];
const msgErro = (e: unknown) => (e instanceof Error ? e.message : 'Não foi possível ler as conciliações.');

type Busca = { termo: string; achadas: Conciliacao[]; sugestoes: ParSugerido[]; encontrados: number; erro?: string };

/** Aba "Consultar conciliação" da tela Conciliação. Só leitura (o desfazer fica no painel, para o admin). */
export function ConsultaConciliacao({ isAdmin }: { isAdmin: boolean }) {
  const [movs, setMovs] = useState<any[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [versao, setVersao] = useState(0);
  const [filtros, setFiltros] = useState<FiltrosConsulta>({});
  const [ordem, setOrdem] = useState<{ coluna: ColunaConsulta; sentido: 1 | -1 }>({ coluna: 'dataExtrato', sentido: -1 });
  const [pagina, setPagina] = useState(1);
  const [selecionada, setSelecionada] = useState<Conciliacao | null>(null);
  const [termo, setTermo] = useState('');
  const [buscando, setBuscando] = useState(false);
  const [busca, setBusca] = useState<Busca | null>(null);

  useEffect(() => {
    let vivo = true;
    setCarregando(true); setErro('');
    carregarConciliacoes(supabase)
      .then(r => { if (vivo) { setMovs(r.movs); setAviso(r.aviso ?? ''); } })
      .catch(e => { if (vivo) setErro(msgErro(e)); })
      .finally(() => { if (vivo) setCarregando(false); });
    return () => { vivo = false; };
  }, [versao]);

  const rows = useMemo(() => montarConciliacoes(movs), [movs]);
  const filtradas = useMemo(() => ordenarConciliacoes(filtrarConciliacoes(rows, filtros), ordem.coluna, ordem.sentido), [rows, filtros, ordem]);
  const paginas = Math.max(1, Math.ceil(filtradas.length / POR_PAGINA));
  const pag = Math.min(pagina, paginas);
  const visiveis = filtradas.slice((pag - 1) * POR_PAGINA, pag * POR_PAGINA);
  const empresas = useMemo(() => [...new Set(rows.map(r => r.empresa).filter(Boolean))].sort(), [rows]);
  const bancos = useMemo(() => [...new Set(rows.map(r => r.banco).filter(Boolean))].sort(), [rows]);

  const mudar = (patch: FiltrosConsulta) => { setFiltros(f => ({ ...f, ...patch })); setPagina(1); };
  const ordenarPor = (coluna: ColunaConsulta) => {
    setOrdem(o => (o.coluna === coluna ? { coluna, sentido: o.sentido === 1 ? -1 : 1 } : { coluna, sentido: 1 }));
    setPagina(1);
  };
  const cabecalho = (rotulo: string, coluna: ColunaConsulta) => {
    const ativa = ordem.coluna === coluna;
    return (
      <th scope="col" aria-sort={ativa ? (ordem.sentido === 1 ? 'ascending' : 'descending') : 'none'} className="whitespace-nowrap px-2 py-2 text-left font-medium">
        <button type="button" onClick={() => ordenarPor(coluna)} className="hover:underline">
          {rotulo}{ativa ? (ordem.sentido === 1 ? ' ▲' : ' ▼') : ''}
        </button>
      </th>
    );
  };

  const pesquisar = async () => {
    const t = termo.trim();
    if (!t) return;
    setBuscando(true);
    try {
      let base = movs;
      let ids = lancamentosComTitulo(movs, t).map(m => String(m.id));
      if (!ids.length) {
        ids = await buscarIdsPorTitulo(supabase, t);
        if (ids.length) {
          const novos = await carregarVinculosDoId(supabase, ids);
          const porId = new Map(movs.map(m => [String(m.id), m] as const));
          for (const m of novos) porId.set(String(m.id), m);
          base = [...porId.values()];
          setMovs(base);
        }
      }
      const idSet = new Set(ids);
      const achadas = conciliacoesDoLancamento(montarConciliacoes(base), idSet);
      let sugestoes: ParSugerido[] = [];
      if (!achadas.length && ids.length) {
        const lancs = base.filter(m => idSet.has(String(m.id)));
        const pendentes = await buscarExtratosPendentes(supabase, lancs);
        sugestoes = sugestoesParaLancamento([...lancs, ...pendentes], idSet);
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
    a.download = `Conciliacoes_${new Date().toISOString().slice(0, 10)}.xlsx`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const campo = 'h-9 w-full rounded-md border bg-background px-2 text-sm';
  const temFiltro = Object.values(filtros).some(v => v !== undefined && v !== '');

  return (
    <div className="space-y-4" data-consulta-conciliacao>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-3xl text-sm text-muted-foreground">
          Uma linha por conciliação: a linha do extrato ao lado do lançamento (título, fornecedor, vencimento, plano). Só leitura.
        </p>
        <div className="flex gap-2">
          <button type="button" onClick={() => setVersao(v => v + 1)} className="inline-flex items-center gap-1 rounded-md border px-3 py-1.5 text-sm hover:bg-muted">
            <RefreshCw className="h-4 w-4" aria-hidden /> Atualizar
          </button>
          <button type="button" onClick={exportar} disabled={!filtradas.length} className="inline-flex items-center gap-1 rounded-md border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-40">
            <Download className="h-4 w-4" aria-hidden /> Exportar xlsx ({filtradas.length})
          </button>
        </div>
      </div>

      {aviso && <p role="status" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">{aviso}</p>}
      {erro && <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">{erro}</p>}

      <form onSubmit={e => { e.preventDefault(); void pesquisar(); }} className="rounded-lg border bg-card p-3 space-y-2">
        <label className="text-sm font-medium" htmlFor="consulta-busca-titulo">Busca reversa: nº do título SISGP ou id do lançamento</label>
        <div className="flex gap-2">
          <input id="consulta-busca-titulo" value={termo} onChange={e => setTermo(e.target.value)} className={campo} placeholder="Ex.: 5521" />
          <button type="submit" disabled={buscando || !termo.trim()} className="inline-flex shrink-0 items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground disabled:opacity-40">
            {buscando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Search className="h-4 w-4" aria-hidden />} Buscar
          </button>
        </div>
        {busca && <ResultadoBusca busca={busca} onVer={setSelecionada} onFechar={() => setBusca(null)} />}
      </form>

      <fieldset className="grid gap-2 rounded-lg border bg-card p-3 sm:grid-cols-2 lg:grid-cols-4">
        <legend className="px-1 text-sm font-medium">Filtros</legend>
        <label className="text-xs">Extrato de<input type="date" className={campo} value={filtros.extratoDe ?? ''} onChange={e => mudar({ extratoDe: e.target.value || undefined })} /></label>
        <label className="text-xs">Extrato até<input type="date" className={campo} value={filtros.extratoAte ?? ''} onChange={e => mudar({ extratoAte: e.target.value || undefined })} /></label>
        <label className="text-xs">Conciliado de<input type="date" className={campo} value={filtros.conciliadoDe ?? ''} onChange={e => mudar({ conciliadoDe: e.target.value || undefined })} /></label>
        <label className="text-xs">Conciliado até<input type="date" className={campo} value={filtros.conciliadoAte ?? ''} onChange={e => mudar({ conciliadoAte: e.target.value || undefined })} /></label>
        <label className="text-xs">Empresa<input list="consulta-empresas" className={campo} value={filtros.empresa ?? ''} onChange={e => mudar({ empresa: e.target.value || undefined })} /></label>
        <label className="text-xs">Banco/conta<input list="consulta-bancos" className={campo} value={filtros.banco ?? ''} onChange={e => mudar({ banco: e.target.value || undefined })} /></label>
        <label className="text-xs">Descrição ou histórico<input className={campo} value={filtros.texto ?? ''} onChange={e => mudar({ texto: e.target.value || undefined })} /></label>
        <label className="text-xs">Nº título SISGP<input className={campo} value={filtros.titulo ?? ''} onChange={e => mudar({ titulo: e.target.value || undefined })} /></label>
        <label className="text-xs">Valor mínimo<input type="number" step="0.01" className={campo} value={filtros.valorMin ?? ''} onChange={e => mudar({ valorMin: e.target.value === '' ? undefined : Number(e.target.value) })} /></label>
        <label className="text-xs">Valor máximo (igual ao mínimo = valor exato)<input type="number" step="0.01" className={campo} value={filtros.valorMax ?? ''} onChange={e => mudar({ valorMax: e.target.value === '' ? undefined : Number(e.target.value) })} /></label>
        <label className="text-xs">Fornecedor<input className={campo} value={filtros.fornecedor ?? ''} onChange={e => mudar({ fornecedor: e.target.value || undefined })} /></label>
        <label className="text-xs">Origem do lançamento
          <select className={campo} value={filtros.origem ?? ''} onChange={e => mudar({ origem: e.target.value || undefined })}>
            <option value="">Todas</option>
            {ORIGENS.map(o => <option key={o} value={o}>{o}</option>)}
          </select>
        </label>
        <label className="text-xs">Tipo do vínculo
          <select className={campo} value={filtros.tipo ?? ''} onChange={e => mudar({ tipo: (e.target.value || '') as TipoVinculo | '' })}>
            <option value="">Todos</option>
            {TIPOS.map(t => <option key={t} value={t}>{ROTULO_TIPO[t]}</option>)}
          </select>
        </label>
        <label className="text-xs">Conciliado por<input className={campo} value={filtros.conciliadoPor ?? ''} onChange={e => mudar({ conciliadoPor: e.target.value || undefined })} /></label>
        <label className="text-xs">Lote<input className={campo} value={filtros.lote ?? ''} onChange={e => mudar({ lote: e.target.value || undefined })} /></label>
        <div className="flex items-end">
          {temFiltro && <button type="button" onClick={() => mudar({})} className="inline-flex items-center gap-1 text-sm underline"><X className="h-3.5 w-3.5" aria-hidden /> Limpar filtros</button>}
        </div>
        <datalist id="consulta-empresas">{empresas.map(e => <option key={e} value={e} />)}</datalist>
        <datalist id="consulta-bancos">{bancos.map(b => <option key={b} value={b} />)}</datalist>
      </fieldset>

      <p className="text-sm text-muted-foreground" aria-live="polite">
        {carregando ? <span className="inline-flex items-center gap-1"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Carregando conciliações…</span>
          : <>{filtradas.length} de {rows.length} conciliação(ões)</>}
      </p>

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
            {visiveis.map(r => (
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
            {!carregando && !visiveis.length && (
              <tr><td colSpan={14} className="px-3 py-6 text-center text-muted-foreground">Nenhuma conciliação com esses filtros.</td></tr>
            )}
          </tbody>
        </table>
        <Paginacao pagina={pag} paginas={paginas} de={filtradas.length ? (pag - 1) * POR_PAGINA + 1 : 0}
          ate={Math.min(pag * POR_PAGINA, filtradas.length)} total={filtradas.length} rotulo="conciliações" onPagina={setPagina} />
      </div>

      <PainelVerConciliacao aberto={!!selecionada} conciliacao={selecionada} isAdmin={isAdmin}
        onFechar={() => setSelecionada(null)} onDesfeito={() => { setSelecionada(null); setVersao(v => v + 1); }} />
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
