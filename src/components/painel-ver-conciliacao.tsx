'use client';
import { useEffect, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { supabase } from '@/integrations/supabase/client';
import { DesfazerConciliacao } from '@/components/desfazer-conciliacao';
import { carregarVinculosDoId } from '@/lib/consulta-conciliacao-carga';
import { fornecedorDe, montarConciliacoes, ROTULO_TIPO, TEXTO_DIRETO, tituloDe, type Conciliacao } from '@/lib/consulta-conciliacao';
import { loteDe } from '@/lib/conciliacao-extrato';
import { formatCurrency, formatDate, valorLancamento } from '@/lib/utils';

/** Painel "Ver conciliação": os dois lados (linha do extrato e lançamento) de uma conciliação. Pode receber a conciliação
 *  já montada (consulta) ou o id de um lançamento (Contas a Pagar): nesse caso lê os vínculos. Só o admin desfaz. */
export function PainelVerConciliacao({ aberto, onFechar, conciliacao, lancamentoId, isAdmin, onDesfeito }: {
  aberto: boolean; onFechar: () => void; conciliacao?: Conciliacao | null; lancamentoId?: string | null;
  isAdmin: boolean; onDesfeito?: () => void;
}) {
  const [carregando, setCarregando] = useState(false);
  const [lido, setLido] = useState<Conciliacao | null>(null);
  const [erro, setErro] = useState('');

  useEffect(() => {
    if (!aberto || conciliacao || !lancamentoId) return;
    let vivo = true;
    setCarregando(true); setErro(''); setLido(null);
    carregarVinculosDoId(supabase, [lancamentoId])
      .then(movs => {
        if (!vivo) return;
        const rows = montarConciliacoes(movs as any);
        setLido(rows.find(r => [...r.lancamentos, ...r.extratos].some(m => String(m.id) === lancamentoId)) ?? null);
      })
      .catch(e => { if (vivo) setErro(e instanceof Error ? e.message : 'Não foi possível ler a conciliação.'); })
      .finally(() => { if (vivo) setCarregando(false); });
    return () => { vivo = false; };
  }, [aberto, conciliacao, lancamentoId]);

  const c = conciliacao ?? lido;

  return (
    <Sheet open={aberto} onOpenChange={o => { if (!o) onFechar(); }}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-2xl" data-painel-ver-conciliacao>
        <SheetHeader>
          <SheetTitle>Ver conciliação</SheetTitle>
          <SheetDescription>Os dois lados da conciliação: a linha do extrato e o lançamento.</SheetDescription>
        </SheetHeader>
        <div className="mt-4">
          {carregando ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Carregando…</p>
            : erro ? <p role="alert" className="text-sm text-red-700">{erro}</p>
            : !c ? <p className="text-sm">Sem conciliação: este lançamento não está conciliado com nenhuma linha do extrato.</p>
            : <Conteudo c={c} isAdmin={isAdmin} onDesfeito={onDesfeito} />}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Conteudo({ c, isAdmin, onDesfeito }: { c: Conciliacao; isAdmin: boolean; onDesfeito?: () => void }) {
  const idDesfazer = String(c.lancamentos[0]?.id ?? c.extratos[0]?.id ?? '');
  return (
    <div className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full border px-2 py-0.5 text-xs font-medium">{ROTULO_TIPO[c.tipo]}</span>
        {c.tipo === 'quebrado' && <span className="inline-flex items-center gap-1 text-xs text-amber-800"><AlertTriangle className="h-3.5 w-3.5" aria-hidden />{c.motivo}</span>}
        {c.tipo === 'direto' && <span className="text-xs text-muted-foreground">{TEXTO_DIRETO}</span>}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <section aria-label="Linha do extrato" className="space-y-2">
          <h3 className="font-semibold">Linha do extrato</h3>
          {c.extratos.length ? c.extratos.map(e => (
            <Bloco key={String(e.id)} linhas={[
              ['Data', formatDate(String(e.dataPagamento ?? ''))],
              ['Banco/conta', String(e.banco ?? '—')],
              ['Histórico do banco', String(e.historicoBanco || e.item || '—')],
              ['Valor', formatCurrency(Math.abs(Number(e.valorOriginal ?? valorLancamento(e as any))))],
              ['Id', String(e.id)],
              ['Lote', loteDe(e) || '—'],
            ]} />
          )) : <p className="text-muted-foreground">Sem linha do extrato.</p>}
        </section>
        <section aria-label="Lançamento" className="space-y-2">
          <h3 className="font-semibold">Lançamento{c.lancamentos.length > 1 ? 's' : ''}</h3>
          {c.lancamentos.length ? c.lancamentos.map(m => (
            <Bloco key={String(m.id)} linhas={[
              ['Id', String(m.id)],
              ['Nº título SISGP', tituloDe(m) || '—'],
              ['Fornecedor/descrição', fornecedorDe(m) || String(m.item ?? '—')],
              ['Vencimento', formatDate(String(m.dataVencimento ?? ''))],
              ['Valor', formatCurrency(Math.abs(valorLancamento(m as any)))],
              ['Origem', String(m.origem ?? '—')],
              ['Situação', String(m.status ?? '—')],
              ['Plano/classificação', String(m.planoContas || m.classificacao || '—')],
            ]} />
          )) : <p className="text-muted-foreground">Nenhum lançamento: {c.tipo === 'direto' ? 'a linha do extrato é o próprio lançamento.' : 'sem vínculo.'}</p>}
        </section>
      </div>
      <p className="text-xs text-muted-foreground">
        Conciliado por {c.conciliadoPor || '—'}{c.conciliadoEm && ` em ${formatDate(c.conciliadoEm.slice(0, 10))}`}
        {c.codigo && ` · grupo ${c.codigo}`}{c.lote && ` · lote ${c.lote}`}
      </p>
      {isAdmin && idDesfazer && (
        <div className="flex justify-end">
          <DesfazerConciliacao id={idDesfazer} isAdmin={isAdmin} variante="texto" onDesfeito={onDesfeito} />
        </div>
      )}
    </div>
  );
}

function Bloco({ linhas }: { linhas: [string, string][] }) {
  return (
    <dl className="rounded-md border bg-muted/30 p-3 text-xs">
      {linhas.map(([k, v]) => (
        <div key={k} className="grid grid-cols-[9rem_1fr] gap-2 py-0.5">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="break-words font-medium">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
