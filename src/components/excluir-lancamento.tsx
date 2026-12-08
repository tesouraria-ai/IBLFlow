'use client';
import { useState } from 'react';
import { Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useStore } from '@/lib/store';
import {
  AVISO_MOTIVO, avisoExclusaoConciliado, CONFIRMACAO, ehLancamentoManual, excluirEmLote, excluirLancamento, identificacaoConciliacao, MOTIVO_MINIMO,
  mostraBotaoExcluir, motivoValido, podeExcluir, resumoIgnorados, separarExclusaoEmLote, SO_ADMIN_LOTE,
} from '@/lib/exclusao-lancamento';
import { formatCurrency, valorLancamento } from '@/lib/utils';
import type { Movimento } from '@/lib/types';
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';

/** Motivo obrigatório da exclusão (importados): mínimo de 10 caracteres. */
function CampoMotivo({ valor, onChange }: { valor: string; onChange: (v: string) => void }) {
  return (
    <label className="block text-sm space-y-1">
      <span>Motivo da exclusão *</span>
      <textarea value={valor} onChange={e => onChange(e.target.value)} rows={2} aria-label="Motivo da exclusão" className="w-full border rounded-md px-2 py-1 text-sm bg-background"
        placeholder={`Mínimo de ${MOTIVO_MINIMO} caracteres`} />
      {!motivoValido(valor) && <span className="text-[11px] text-muted-foreground">{AVISO_MOTIVO}</span>}
    </label>
  );
}

/** Botão "Excluir" do lançamento. A confirmação é um AlertDialog (em portal no body, centralizado): nunca fica
 *  cortado pela tabela. Importado: o botão aparece para quem pode excluir (analista: não conciliado ou sem data de
 *  pagamento; administrador: qualquer um, com aviso se estiver conciliado); motivo obrigatório. */
/** `completar`: lê o lançamento completo antes de excluir (telas com lista leve, como Contas a Pagar). */
export function ExcluirLancamento({ lancamento, isAdmin, completar }: { lancamento: Movimento; isAdmin: boolean; completar?: (ms: Movimento[]) => Promise<Movimento[]> }) {
  const removerMovimentosLocal = useStore(s => s.removerMovimentosLocal);
  const aplicarMovimentos = useStore(s => s.aplicarMovimentos);
  const [aberto, setAberto] = useState(false);
  const [excluindo, setExcluindo] = useState(false);
  const [motivo, setMotivo] = useState('');
  const regra = podeExcluir(lancamento, { isAdmin });
  const pedeMotivo = regra.ok && regra.importado;
  const conciliado = regra.ok && regra.importado && regra.conciliado;
  if (!mostraBotaoExcluir(lancamento, isAdmin)) return null;
  const confirmar = async () => {
    if (pedeMotivo && !motivoValido(motivo)) { toast.error(AVISO_MOTIVO); return; }
    setExcluindo(true);
    try {
      const alvo = completar ? (await completar([lancamento]))[0] : lancamento;
      if (!alvo) throw new Error('Este lançamento não existe mais (excluído por outra pessoa?).');
      const { atualizados } = await excluirLancamento(alvo, isAdmin, motivo);
      removerMovimentosLocal([String(lancamento.id)]);
      if (atualizados.length) aplicarMovimentos?.(atualizados);
      toast.success(`Lançamento excluído (registrado na auditoria).${atualizados.length ? ` ${atualizados.length} item(ns) da conciliação atualizado(s).` : ''}`);
      setAberto(false);
    } catch (e: any) {
      console.error('[excluir lançamento]', e);
      toast.error(e?.message ?? String(e));
    } finally { setExcluindo(false); }
  };
  return (
    <>
      <button type="button" onClick={() => { setMotivo(''); setAberto(true); }} className="p-1 hover:bg-red-50 rounded text-red-700" title="Excluir" aria-label="Excluir lançamento"><Trash2 className="w-4 h-4" /></button>
      <AlertDialog open={aberto} onOpenChange={setAberto}>
        <AlertDialogContent aria-label="Excluir lançamento">
          <AlertDialogHeader>
            <AlertDialogTitle>{regra.ok ? CONFIRMACAO : 'Não é possível excluir'}</AlertDialogTitle>
            <AlertDialogDescription className="break-words">
              {regra.ok ? `${lancamento.item ?? ''} · ${lancamento.banco ?? ''} · ${formatCurrency(valorLancamento(lancamento))}` : regra.motivo}
            </AlertDialogDescription>
            {regra.ok && !regra.importado && !isAdmin && <p className="text-xs text-red-700">Somente o administrador pode excluir lançamentos.</p>}
          </AlertDialogHeader>
          {conciliado && <p className="text-sm font-medium text-amber-800 dark:text-amber-300 break-words" data-aviso-conciliado>{avisoExclusaoConciliado(lancamento)}</p>}
          {pedeMotivo && <><p className="text-xs text-muted-foreground">Lançamento vindo da importação.</p><CampoMotivo valor={motivo} onChange={setMotivo} /></>}
          <AlertDialogFooter>
            <AlertDialogCancel>{regra.ok ? 'Cancelar' : 'Fechar'}</AlertDialogCancel>
            {regra.ok && <button type="button" onClick={confirmar} disabled={excluindo || (!regra.importado && !isAdmin) || (pedeMotivo && !motivoValido(motivo))} className="inline-flex items-center justify-center gap-2 rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{excluindo && <Loader2 className="w-4 h-4 animate-spin" />}Excluir</button>}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** Exclusão em lote (só administrador): confirmação (AlertDialog) com a quantidade e o total do que será excluído.
 *  Conciliados com vínculo (extrato/planilha) não são excluídos: aparecem listados no aviso e ficam selecionados. */
export function ExcluirSelecionados({ lancamentos, isAdmin, aberto, onAbertoChange, onConcluir, completar }: {
  lancamentos: Movimento[]; isAdmin: boolean; aberto: boolean; onAbertoChange: (a: boolean) => void; onConcluir: (mantidos: string[]) => void;
  completar?: (ms: Movimento[]) => Promise<Movimento[]>;
}) {
  const removerMovimentosLocal = useStore(s => s.removerMovimentosLocal);
  const aplicarMovimentos = useStore(s => s.aplicarMovimentos);
  const [excluindo, setExcluindo] = useState(false);
  const [motivo, setMotivo] = useState('');
  const { excluir, ignorados } = separarExclusaoEmLote(lancamentos, isAdmin);
  const total = excluir.reduce((s, m) => s + valorLancamento(m), 0);
  const pedeMotivo = excluir.some(m => !ehLancamentoManual(m));
  const conciliados = excluir.filter(m => { const r = podeExcluir(m, { isAdmin }); return r.ok && r.importado && r.conciliado; });
  const confirmar = async () => {
    if (!excluir.length) return;
    if (pedeMotivo && !motivoValido(motivo)) { toast.error(AVISO_MOTIVO); return; }
    setExcluindo(true);
    try {
      const r = await excluirEmLote(completar ? await completar(lancamentos) : lancamentos, isAdmin, motivo);
      removerMovimentosLocal(r.excluidos);
      if (r.atualizados.length) aplicarMovimentos?.(r.atualizados);
      toast.success(`${r.excluidos.length} lançamento(s) excluído(s) (registrados na auditoria).${r.mantidos.length ? ` ${r.mantidos.length} mantido(s): conciliados com vínculo.` : ''}`);
      onAbertoChange(false);
      setMotivo('');
      onConcluir(r.mantidos.map(i => String(i.lancamento.id)));
    } catch (e: any) {
      console.error('[excluir em lote]', e);
      toast.error(e?.message ?? String(e));
    } finally { setExcluindo(false); }
  };
  return (
    <AlertDialog open={aberto} onOpenChange={onAbertoChange}>
      <AlertDialogContent aria-label="Excluir selecionados">
        <AlertDialogHeader>
          <AlertDialogTitle>{!isAdmin ? SO_ADMIN_LOTE : excluir.length ? `Excluir ${excluir.length} lançamento(s)? Esta ação não pode ser desfeita` : 'Nenhum lançamento será excluído'}</AlertDialogTitle>
          <AlertDialogDescription>
            {isAdmin && excluir.length > 0 && <>Quantidade: <strong data-qtd-excluir>{excluir.length}</strong> · Total: <strong data-total-excluir>{formatCurrency(Math.round(total * 100) / 100)}</strong>.</>}
            {isAdmin && !excluir.length && ignorados.length > 0 && <>Todos os selecionados estão conciliados com vínculo.</>}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {isAdmin && ignorados.length > 0 && (
          <div className="text-xs space-y-1" data-mantidos>
            <p className="font-medium text-amber-800 dark:text-amber-300">{ignorados.length} lançamento(s) não será(ão) excluído(s) ({resumoIgnorados(ignorados)}):</p>
            <ul className="max-h-48 overflow-auto space-y-1 border rounded-md p-2" aria-label="Lançamentos que não serão excluídos">
              {ignorados.map(i => <li key={String(i.lancamento.id)} className="break-words"><strong>{i.lancamento.item ?? i.lancamento.id}</strong> · {formatCurrency(valorLancamento(i.lancamento))}{identificacaoConciliacao(i.lancamento) ? ` · conciliação ${identificacaoConciliacao(i.lancamento)}` : ''} — {i.motivo}</li>)}
            </ul>
          </div>
        )}
        {isAdmin && conciliados.length > 0 && <p className="text-sm font-medium text-amber-800 dark:text-amber-300" data-aviso-conciliado>{conciliados.length} lançamento(s) marcado(s) como conciliado(s), sem vínculo com o extrato: serão excluídos. Confirme.</p>}
        {isAdmin && excluir.length > 0 && pedeMotivo && <CampoMotivo valor={motivo} onChange={setMotivo} />}
        <AlertDialogFooter>
          <AlertDialogCancel>{isAdmin && excluir.length ? 'Cancelar' : 'Fechar'}</AlertDialogCancel>
          {isAdmin && excluir.length > 0 && <button type="button" onClick={confirmar} disabled={excluindo || (pedeMotivo && !motivoValido(motivo))} className="inline-flex items-center justify-center gap-2 rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{excluindo && <Loader2 className="w-4 h-4 animate-spin" />}Excluir</button>}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
