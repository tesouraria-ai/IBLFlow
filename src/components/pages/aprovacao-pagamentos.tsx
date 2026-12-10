'use client';
import { SelectBusca } from '@/components/select-busca';
import { useEffect, useMemo, useState } from 'react';
import { BadgeCheck, Download, Loader2, RefreshCw, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import { useStore } from '@/lib/store';
import { supabase } from '@/integrations/supabase/client';
import { devolverRecusados } from '@/lib/situacao-pagamento';
import { useCanAprovar } from '@/hooks/use-can-aprovar';
import { HistoricoLancamento } from '@/components/historico-lancamento';
import { avisoSisgpAposValidacao } from '@/lib/sisgp-alteracoes';
import { empresasParaFiltro } from '@/components/filtro-empresa-conta';
import { limitesDoMes } from '@/lib/calendar-utils';
import { contaPertenceEmpresa, contasDasTelas, formatCurrency, formatDate, movimentoPertenceEmpresa, ordenarContasBancarias, valorLancamento } from '@/lib/utils';
import {
  carregarEnviados, carregarEventos, csvAprovacoes, nomeParaRegistro, filtrarAprovacoes, gravarDecisoes, linhasExportacao, montarLinhas, totaisAprovacao,
  type EventoAprovacao, type FiltrosAprovacao, type LinhaAprovacao, type StatusAprovacao, ROTULO_EVENTO } from '@/lib/aprovacoes';
import { gerarXlsx } from '@/lib/xlsx-writer';
import type { Movimento } from '@/lib/types';
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useNomesUsuarios } from '@/hooks/use-nomes-usuarios';

const ROTULO: Record<StatusAprovacao, string> = { pendente: 'Pendente', aprovado: 'Aprovado', recusado: 'Recusado' };
const COR: Record<StatusAprovacao, string> = { pendente: 'bg-amber-500/15 text-amber-800 dark:text-amber-300', aprovado: 'bg-green-500/15 text-green-800 dark:text-green-300', recusado: 'bg-red-500/15 text-red-800 dark:text-red-300' };
const dataHora = (iso?: string | null) => (iso ? `${formatDate(String(iso).slice(0, 10))} ${String(iso).slice(11, 16)}` : '—');

function baixar(nome: string, conteudo: BlobPart, tipo: string) {
  const url = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
  const a = document.createElement('a'); a.href = url; a.download = nome; a.click(); URL.revokeObjectURL(url);
}

/** Aprovação de pagamentos: lançamentos "Enviado ao banco" (Contas a Pagar) para o administrador ou o aprovador aprovar ou recusar. */
export function AprovacaoPagamentos() {
  const { mesAno, empresas, bancos, empresaSelecionada } = useStore();
  const podeAprovar = useCanAprovar();
  const limites = useMemo(() => limitesDoMes(Number(mesAno.slice(0, 4)), Number(mesAno.slice(5, 7))), [mesAno]);
  const [f, setF] = useState<FiltrosAprovacao>({ empresa: empresaSelecionada || 'Todas', conta: 'Todas', vencDe: limites.dataInicial, vencAte: limites.dataFinal, pagDe: '', pagAte: '', status: 'pendente', busca: '' });
  useEffect(() => { setF(x => ({ ...x, vencDe: limites.dataInicial, vencAte: limites.dataFinal })); }, [limites]);
  const [dados, setDados] = useState<{ carregando: boolean; movimentos: Movimento[]; eventos: EventoAprovacao[]; ausente: boolean; erro?: string }>({ carregando: true, movimentos: [], eventos: [], ausente: false });
  const [versao, setVersao] = useState(0);
  useEffect(() => {
    let ativo = true;
    setDados(d => ({ ...d, carregando: true, erro: undefined }));
    (async () => {
      const movimentos = (await carregarEnviados(f.vencDe || '0000-01-01', f.vencAte || '9999-12-31')).filter(m => movimentoPertenceEmpresa(m, 'Todas'));
      const { eventos, ausente } = await carregarEventos(movimentos.map(m => String(m.id)));
      if (ativo) setDados({ carregando: false, movimentos, eventos, ausente });
    })().catch(e => { if (ativo) setDados(d => ({ ...d, carregando: false, erro: e?.message ?? String(e) })); });
    return () => { ativo = false; };
  }, [f.vencDe, f.vencAte, versao]);

  const linhas = useMemo(() => montarLinhas(dados.movimentos, dados.eventos), [dados]);
  const filtradas = useMemo(() => filtrarAprovacoes(linhas, f), [linhas, f]);
  const totais = useMemo(() => totaisAprovacao(filtradas), [filtradas]);
  const empresasOpcoes = useMemo(() => empresasParaFiltro(empresas as any), [empresas]);
  const contasOpcoes = useMemo(() => [...new Set(ordenarContasBancarias(contasDasTelas((bancos ?? []).filter(b => contaPertenceEmpresa(b, f.empresa)))).map(b => b.nome))], [bancos, f.empresa]);

  const [sel, setSel] = useState<Set<string>>(new Set());
  useEffect(() => { const ids = new Set(filtradas.map(l => String(l.id))); setSel(s => new Set([...s].filter(id => ids.has(id)))); }, [filtradas]);
  const selecionadas = filtradas.filter(l => sel.has(String(l.id)));
  const todas = filtradas.length > 0 && selecionadas.length === filtradas.length;
  const [detalhe, setDetalhe] = useState<LinhaAprovacao | null>(null);
  // Quem enviou/decidiu: nome do usuário do app no lugar do id/e-mail (lista em cache na sessão).
  const contatosQuem = useMemo(() => [...new Set([...filtradas.map(l => (l as any).marcadoPagamentoPor as string | undefined), ...(detalhe ? detalhe.linhaDoTempo.map(e => e.por) : [])]
    .filter((t): t is string => !!t))], [filtradas, detalhe]);
  const { quem } = useNomesUsuarios(contatosQuem);
  const [confirmarAprovacao, setConfirmarAprovacao] = useState<LinhaAprovacao[] | null>(null);
  const [recusar, setRecusar] = useState<LinhaAprovacao[] | null>(null);
  const [motivo, setMotivo] = useState('');
  const [gravando, setGravando] = useState(false);

  const decidir = async (lista: LinhaAprovacao[], status: 'aprovado' | 'recusado', m?: string) => {
    setGravando(true);
    try {
      const n = await gravarDecisoes(lista, status, m, podeAprovar);
      if (status === 'recusado') {
        // Recusado: volta para "Em aberto" (motivo da recusa), sem data de pagamento e fora do envio ao banco.
        let nome: string | null = null;
        try { const { data: { user } } = await supabase.auth.getUser(); nome = nomeParaRegistro(user as any); } catch { /* sem usuário */ }
        const atualizados = await devolverRecusados(lista.map(l => String(l.id)), nome, m ?? '');
        if (atualizados.length) useStore.getState().aplicarMovimentos(atualizados);
      }
      toast.success(`${n} pagamento(s) ${status === 'aprovado' ? 'aprovado(s)' : 'recusado(s): voltaram para Em aberto, sem data de pagamento'}.`);
      setConfirmarAprovacao(null); setRecusar(null); setMotivo(''); setSel(new Set()); setDetalhe(null); setVersao(v => v + 1);
    } catch (e: any) { console.error('[aprovação]', e); toast.error(e?.message ?? String(e)); }
    finally { setGravando(false); }
  };
  const soma = (ls: LinhaAprovacao[]) => formatCurrency(Math.round(ls.reduce((t, l) => t + valorLancamento(l), 0) * 100) / 100);
  const nomeArquivo = `aprovacao_pagamentos_${f.vencDe || 'inicio'}_${f.vencAte || 'fim'}`;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2"><BadgeCheck className="w-6 h-6 text-primary" /> Aprovação de pagamentos</h1>
          <p className="text-sm text-muted-foreground mt-1">Lançamentos marcados "Enviado ao banco" em Contas a Pagar.{podeAprovar ? '' : ' Somente o administrador ou o aprovador aprova ou recusa.'}
            {dados.carregando && <span className="inline-flex items-center gap-1 ml-2"><Loader2 className="w-3.5 h-3.5 animate-spin" /> carregando…</span>}</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => setVersao(v => v + 1)} className="text-sm px-3 py-1.5 rounded-lg border flex items-center gap-1.5 hover:bg-muted"><RefreshCw className="w-4 h-4" /> Atualizar</button>
          <button type="button" onClick={() => baixar(`${nomeArquivo}.csv`, csvAprovacoes(filtradas), 'text/csv;charset=utf-8;')} className="text-sm px-3 py-1.5 rounded-lg border flex items-center gap-1.5 hover:bg-muted"><Download className="w-4 h-4" /> CSV</button>
          <button type="button" onClick={() => baixar(`${nomeArquivo}.xlsx`, gerarXlsx(linhasExportacao(filtradas), 'Aprovação'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')} className="text-sm px-3 py-1.5 rounded-lg border flex items-center gap-1.5 hover:bg-muted"><Download className="w-4 h-4" /> XLSX</button>
        </div>
      </div>
      {dados.ausente && <p className="text-sm text-amber-800 dark:text-amber-300 bg-amber-500/10 border border-amber-300 rounded-lg p-3">A tabela aprovacoes_pagamento ainda não existe no banco: todos aparecem como pendentes e não é possível aprovar. O SQL está em supabase/migrations/20261113090000_aprovacoes_pagamento.sql, aguardando aprovação.</p>}
      {dados.erro && <p className="text-sm text-destructive">{dados.erro}</p>}

      {/* Filtros */}
      <div className="bg-card rounded-xl border shadow-sm p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <label className="text-sm space-y-1"><span className="block">Empresa</span>
          <SelectBusca value={f.empresa} onChange={e => setF({ ...f, empresa: e.target.value, conta: 'Todas' })} className="field" aria-label="Empresa"><option value="Todas">Todas</option>{empresasOpcoes.map(e => <option key={e} value={e}>{e}</option>)}</SelectBusca>
        </label>
        <label className="text-sm space-y-1"><span className="block">Conta bancária</span>
          <SelectBusca value={f.conta} onChange={e => setF({ ...f, conta: e.target.value })} className="field" aria-label="Conta bancária"><option value="Todas">Todas</option>{contasOpcoes.map(c => <option key={c} value={c}>{c}</option>)}</SelectBusca>
        </label>
        <label className="text-sm space-y-1"><span className="block">Status</span>
          <SelectBusca value={f.status} onChange={e => setF({ ...f, status: e.target.value as FiltrosAprovacao['status'] })} className="field" aria-label="Status de aprovação">
            <option value="pendente">Pendente</option><option value="aprovado">Aprovado</option><option value="recusado">Recusado</option><option value="todos">Todos</option>
          </SelectBusca>
        </label>
        <label className="text-sm space-y-1"><span className="block">Busca</span>
          <span className="relative block"><Search className="w-3.5 h-3.5 absolute left-2 top-2.5 text-muted-foreground" />
            <input value={f.busca} onChange={e => setF({ ...f, busca: e.target.value })} placeholder="Descrição, favorecido, valor ou id" className="field pl-7" aria-label="Busca" /></span>
        </label>
        <div className="text-sm space-y-1"><span className="block">Vencimento</span>
          <div className="flex gap-1"><input type="date" value={f.vencDe} onChange={e => setF({ ...f, vencDe: e.target.value })} className="field" aria-label="Vencimento de" /><input type="date" value={f.vencAte} onChange={e => setF({ ...f, vencAte: e.target.value })} className="field" aria-label="Vencimento até" /></div>
        </div>
        <div className="text-sm space-y-1"><span className="block">Pagamento</span>
          <div className="flex gap-1"><input type="date" value={f.pagDe} onChange={e => setF({ ...f, pagDe: e.target.value })} className="field" aria-label="Pagamento de" /><input type="date" value={f.pagAte} onChange={e => setF({ ...f, pagAte: e.target.value })} className="field" aria-label="Pagamento até" /></div>
        </div>
      </div>

      {/* Totais */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-3" data-totais>
        <Cartao titulo="Total do filtro" qtd={totais.total.qtd} valor={totais.total.valor} />
        <Cartao titulo="Pendentes" qtd={totais.pendente.qtd} valor={totais.pendente.valor} cor="text-amber-700 dark:text-amber-300" />
        <Cartao titulo="Aprovados" qtd={totais.aprovado.qtd} valor={totais.aprovado.valor} cor="text-green-700 dark:text-green-300" />
        <Cartao titulo="Recusados" qtd={totais.recusado.qtd} valor={totais.recusado.valor} cor="text-red-700 dark:text-red-300" />
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <Quebra titulo="Por empresa" linhas={totais.porEmpresa} rotulo="Totais por empresa" />
        <Quebra titulo="Por conta bancária" linhas={totais.porConta} rotulo="Totais por conta bancária" />
      </div>

      {/* Ações em lote (admin) */}
      {podeAprovar && selecionadas.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-lg border bg-primary/5" role="toolbar" aria-label="Ações nos selecionados">
          <span className="text-sm font-medium">{selecionadas.length} selecionado(s) · {soma(selecionadas)}</span>
          <button type="button" onClick={() => setConfirmarAprovacao(selecionadas)} className="text-sm px-3 py-1.5 rounded-lg bg-green-600 text-white">Aprovar selecionados</button>
          <button type="button" onClick={() => setRecusar(selecionadas)} className="text-sm px-3 py-1.5 rounded-lg border border-red-300 text-red-700">Recusar selecionados</button>
          <button type="button" onClick={() => setSel(new Set())} className="text-sm px-3 py-1.5 rounded-lg hover:bg-muted">Limpar seleção</button>
        </div>
      )}

      <div className="bg-card rounded-xl border shadow-sm overflow-auto max-h-[70vh]">
        <table className="w-full text-xs" aria-label="Pagamentos para aprovação">
          <thead className="bg-muted sticky top-0 z-10"><tr className="text-muted-foreground">
            {podeAprovar && <th className="p-2"><input type="checkbox" aria-label="Selecionar todos" checked={todas} onChange={() => setSel(todas ? new Set() : new Set(filtradas.map(l => String(l.id))))} /></th>}
            {['Vencimento', 'Pagamento', 'Empresa', 'Filial', 'Conta', 'Plano', 'Classificação', 'Descrição', 'Dados para pagamento', 'Forma', 'Valor', 'Status', 'Enviado por', 'Enviado em'].map(c => <th key={c} className={`p-2 font-medium ${c === 'Valor' ? 'text-right' : 'text-left'}`}>{c}</th>)}
          </tr></thead>
          <tbody>
            {filtradas.slice(0, 500).map(l => (
              <tr key={l.id} onClick={() => setDetalhe(l)} className="border-t align-top cursor-pointer hover:bg-muted/30" data-status={l.statusAprovacao}>
                {podeAprovar && <td className="p-2" onClick={e => e.stopPropagation()}><input type="checkbox" checked={sel.has(String(l.id))} onChange={() => setSel(s => { const n = new Set(s); if (n.has(String(l.id))) n.delete(String(l.id)); else n.add(String(l.id)); return n; })} aria-label={`Selecionar ${l.item}`} /></td>}
                <td className="p-2 whitespace-nowrap">{formatDate(l.dataVencimento)}</td>
                <td className="p-2 whitespace-nowrap">{l.dataPagamento ? formatDate(l.dataPagamento) : '—'}</td>
                <td className="p-2">{l.empresaNome}</td>
                <td className="p-2">{l.filial}</td>
                <td className="p-2">{l.banco}</td>
                <td className="p-2">{l.planoContas}</td>
                <td className="p-2">{l.classificacao}</td>
                <td className="p-2 min-w-[180px] break-words [overflow-wrap:anywhere]">{l.item}</td>
                <td className="p-2 max-w-[200px] break-all text-[10px] font-mono">{l.dados.codigoBarras ? `Boleto ${l.dados.codigoBarras}` : l.dados.pix ? 'Pix copia e cola' : '—'}</td>
                <td className="p-2">{l.formaPagamento}</td>
                <td className="p-2 text-right font-mono whitespace-nowrap">{formatCurrency(valorLancamento(l))}</td>
                <td className="p-2"><span className={`px-2 py-0.5 rounded-full ${COR[l.statusAprovacao]}`}>{ROTULO[l.statusAprovacao]}</span>{l.alteradoAposDecisao.length > 0 && <span className="block text-[10px] text-amber-700" title={`Alterado após a decisão: ${l.alteradoAposDecisao.join(', ')}`}>alterado após {l.ultimoEvento?.status === 'recusado' ? 'recusa' : 'aprovação'}</span>}</td>
                <td className="p-2">{quem(String((l as any).marcadoPagamentoPor ?? '')) || '—'}</td>
                <td className="p-2 whitespace-nowrap">{dataHora((l as any).marcadoPagamentoEm)}</td>
              </tr>
            ))}
            {!filtradas.length && <tr><td colSpan={15} className="p-6 text-center text-muted-foreground">{dados.carregando ? 'Carregando…' : 'Nenhum pagamento com estes filtros.'}</td></tr>}
          </tbody>
        </table>
      </div>

      {/* Detalhes */}
      <Dialog open={!!detalhe} onOpenChange={a => { if (!a) setDetalhe(null); }}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto" aria-label="Detalhes do pagamento">
          {detalhe && <>
            <DialogHeader>
              <DialogTitle>{formatCurrency(valorLancamento(detalhe))} · {ROTULO[detalhe.statusAprovacao]}</DialogTitle>
              <DialogDescription className="break-words">{detalhe.item}</DialogDescription>
            </DialogHeader>
            <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 text-sm">
              {([['ID', String(detalhe.id)], ['Vencimento', formatDate(detalhe.dataVencimento)], ['Pagamento', detalhe.dataPagamento ? formatDate(detalhe.dataPagamento) : '—'], ['Competência', detalhe.competencia], ['Empresa', detalhe.empresaNome], ['Filial', detalhe.filial], ['Conta', detalhe.banco], ['Classificação', detalhe.classificacao], ['Plano', detalhe.planoContas], ['Forma', detalhe.formaPagamento], ['Favorecido', detalhe.dados.favorecido], ['Código de barras', detalhe.dados.codigoBarras], ['Pix', detalhe.dados.pix]] as [string, unknown][]).map(([k, v]) => (
                <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="break-all">{String(v ?? '') || '—'}</dd></div>
              ))}
            </dl>
            <div className="space-y-1 text-sm">
              <p className="font-medium">Histórico</p>
              <ul className="text-xs space-y-1" aria-label="Histórico de aprovação">
                <li>Lançamento {String((detalhe as any).lote ?? '').startsWith('MANUAL-') ? 'criado manualmente' : 'importado'}{(detalhe as any).lote ? ` (lote ${(detalhe as any).lote})` : ''}</li>
                {detalhe.linhaDoTempo.map((e, i) => <li key={i} data-evento={e.tipo}>{ROTULO_EVENTO[e.tipo]} por {quem(e.por) || '—'} em {dataHora(e.em)}{e.tipo === 'recusado' ? ` — motivo: ${e.motivo || '—'}` : ''}{e.tipo === 'alterado' && e.campos?.length ? ` — ${e.campos.join(', ')}` : ''}</li>)}
                {detalhe.alteradoAposDecisao.length > 0 && <li className="text-amber-700">Alterado depois da decisão ({detalhe.alteradoAposDecisao.join(', ')}): voltou para pendente.</li>}
              </ul>
              {(() => {
                // Aviso visível: o SISGP mudou o lançamento depois da validação (valor, vencimento ou descrição).
                const aviso = avisoSisgpAposValidacao(detalhe as any);
                return aviso ? <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200" data-aviso-sisgp-validacao>
                  <p className="font-semibold">{aviso.titulo}</p>
                  <ul className="list-disc pl-4">{aviso.detalhes.map((d, i) => <li key={i}>{d}</li>)}</ul>
                </div> : null;
              })()}
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">Criação e edições (auditoria): <HistoricoLancamento id={String(detalhe.id)} titulo={detalhe.item} lote={(detalhe as any).lote} lancamento={detalhe} /></span>
            </div>
            {podeAprovar && <DialogFooter className="gap-2">
              <button type="button" onClick={() => { setRecusar([detalhe]); }} className="px-4 py-2 rounded-md border border-red-300 text-red-700 text-sm">Recusar</button>
              <button type="button" disabled={gravando} onClick={() => decidir([detalhe], 'aprovado')} className="px-4 py-2 rounded-md bg-green-600 text-white text-sm disabled:opacity-50">Aprovar</button>
            </DialogFooter>}
          </>}
        </DialogContent>
      </Dialog>

      {/* Aprovação em lote */}
      <AlertDialog open={!!confirmarAprovacao} onOpenChange={a => { if (!a) setConfirmarAprovacao(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Aprovar {confirmarAprovacao?.length ?? 0} pagamento(s)?</AlertDialogTitle>
            <AlertDialogDescription>Total: <strong>{soma(confirmarAprovacao ?? [])}</strong>. Fica registrado quem aprovou e quando.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <button type="button" disabled={gravando} onClick={() => confirmarAprovacao && decidir(confirmarAprovacao, 'aprovado')} className="inline-flex items-center gap-2 justify-center rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{gravando && <Loader2 className="w-4 h-4 animate-spin" />}Aprovar</button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Recusa (motivo obrigatório) */}
      <Dialog open={!!recusar} onOpenChange={a => { if (!a) { setRecusar(null); setMotivo(''); } }}>
        <DialogContent aria-label="Recusar pagamento">
          <DialogHeader>
            <DialogTitle>Recusar {recusar?.length ?? 0} pagamento(s)</DialogTitle>
            <DialogDescription>Total: {soma(recusar ?? [])}. O motivo é obrigatório e fica no histórico.</DialogDescription>
          </DialogHeader>
          <label className="text-sm space-y-1 block"><span>Motivo *</span>
            <textarea value={motivo} onChange={e => setMotivo(e.target.value)} rows={3} className="field" aria-label="Motivo da recusa" />
          </label>
          <DialogFooter className="gap-2">
            <button type="button" onClick={() => { setRecusar(null); setMotivo(''); }} className="px-4 py-2 rounded-md border text-sm"><X className="w-4 h-4 inline" /> Cancelar</button>
            <button type="button" disabled={gravando || !motivo.trim()} onClick={() => recusar && decidir(recusar, 'recusado', motivo)} className="px-4 py-2 rounded-md bg-red-600 text-white text-sm disabled:opacity-50">Recusar</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Cartao({ titulo, qtd, valor, cor = '' }: { titulo: string; qtd: number; valor: number; cor?: string }) {
  return (
    <div className="bg-card rounded-lg p-3 border shadow-sm min-w-0" aria-label={titulo}>
      <p className="text-xs text-muted-foreground">{titulo}</p>
      <p className={`text-base sm:text-lg font-bold font-mono break-words ${cor}`}>{formatCurrency(valor)}</p>
      <p className="text-xs text-muted-foreground">{qtd} lançamento(s)</p>
    </div>
  );
}

function Quebra({ titulo, linhas, rotulo }: { titulo: string; linhas: ReturnType<typeof totaisAprovacao>['porEmpresa']; rotulo: string }) {
  return (
    <div className="bg-card rounded-xl border shadow-sm overflow-auto max-h-64">
      <table className="w-full text-xs" aria-label={rotulo}>
        <thead className="bg-muted sticky top-0"><tr><th className="text-left p-2">{titulo}</th><th className="text-right p-2">Pendente</th><th className="text-right p-2">Aprovado</th><th className="text-right p-2">Total</th></tr></thead>
        <tbody>{linhas.map(l => (
          <tr key={l.nome} className="border-t" data-nome={l.nome}>
            <td className="p-2">{l.nome}</td>
            <td className="p-2 text-right font-mono">{formatCurrency(l.pendente.valor)} <span className="text-muted-foreground">({l.pendente.qtd})</span></td>
            <td className="p-2 text-right font-mono">{formatCurrency(l.aprovado.valor)} <span className="text-muted-foreground">({l.aprovado.qtd})</span></td>
            <td className="p-2 text-right font-mono font-medium">{formatCurrency(l.total.valor)} <span className="text-muted-foreground">({l.total.qtd})</span></td>
          </tr>
        ))}{!linhas.length && <tr><td colSpan={4} className="p-3 text-center text-muted-foreground">—</td></tr>}</tbody>
      </table>
    </div>
  );
}
