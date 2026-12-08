'use client';
import { useState } from 'react';
import { Loader2, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { useStore } from '@/lib/store';
import { confirmacaoDesfazerConciliacao } from '@/lib/conciliacao-regras';
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';

const mensagem = (e: unknown) => (e instanceof Error ? e.message : 'Não foi possível desfazer a conciliação.');

/** Botão "Desfazer conciliação" (só administrador; para os demais não renderiza nada). Abre uma confirmação que lista o
 *  que volta a pendente (lançamento, linhas do extrato e o ajuste que sai). A regra e a gravação ficam no servidor, que
 *  confere o papel de novo. Sem mudar a data de pagamento. Quando a regra recusa (ex.: conciliação automática), a
 *  confirmação mostra o motivo e não grava. */
export function DesfazerConciliacao({ id, isAdmin, variante = 'icone', onDesfeito }: {
  id: string; isAdmin: boolean; variante?: 'icone' | 'texto'; onDesfeito?: () => void;
}) {
  const aplicarMovimentos = useStore(s => s.aplicarMovimentos);
  const removerMovimentosLocal = useStore(s => s.removerMovimentosLocal);
  const [aberto, setAberto] = useState(false);
  const [lendo, setLendo] = useState(false);
  const [gravando, setGravando] = useState(false);
  const [lista, setLista] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  if (!isAdmin) return null;

  const abrir = async () => {
    setAberto(true); setLendo(true); setLista(null); setErro(null);
    try {
      // Import dinâmico (como no restante da tela): o servidor não entra no carregamento da página.
      const { previaDesfazerConciliacao } = await import('@/lib/desfazer-conciliacao.functions');
      setLista((await previaDesfazerConciliacao({ data: { id } })).lista);
    }
    catch (e) { setErro(mensagem(e)); }
    finally { setLendo(false); }
  };
  const desfazer = async () => {
    setGravando(true);
    try {
      const { confirmarDesfazerConciliacao } = await import('@/lib/desfazer-conciliacao.functions');
      const r = await confirmarDesfazerConciliacao({ data: { id } });
      // Só depois de o servidor confirmar: a tela recebe os lançamentos e linhas gravados e tira o ajuste removido.
      if (r.alterados.length) aplicarMovimentos(r.alterados);
      if (r.removidos.length) removerMovimentosLocal(r.removidos);
      toast.success(`Conciliação ${r.codigo} desfeita: ${r.alterados.length} voltou(aram) a pendente${r.removidos.length ? ` e ${r.removidos.length} ajuste(s) removido(s)` : ''}. A data de pagamento não mudou.`);
      setAberto(false);
      onDesfeito?.();
    } catch (e) {
      toast.error(mensagem(e));
    } finally { setGravando(false); }
  };

  return (
    <>
      {variante === 'texto'
        ? <button type="button" onClick={() => void abrir()} className="text-xs px-3 py-1.5 rounded-lg border border-amber-400 text-amber-800 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-500/10" data-desfazer-conciliacao>Desfazer conciliação</button>
        : <button type="button" onClick={() => void abrir()} className="p-1 hover:bg-amber-50 rounded text-amber-800 dark:text-amber-300" title="Desfazer conciliação" aria-label="Desfazer conciliação" data-desfazer-conciliacao><Undo2 className="w-4 h-4" /></button>}
      <AlertDialog open={aberto} onOpenChange={setAberto}>
        <AlertDialogContent aria-label="Desfazer conciliação">
          <AlertDialogHeader>
            <AlertDialogTitle>Desfazer conciliação</AlertDialogTitle>
            <AlertDialogDescription className="break-words" data-confirmacao>
              {lendo ? 'Lendo a conciliação…' : erro ? erro : lista ? confirmacaoDesfazerConciliacao(lista) : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{erro ? 'Fechar' : 'Cancelar'}</AlertDialogCancel>
            {lista && !erro && (
              <button type="button" onClick={() => void desfazer()} disabled={gravando || lendo}
                className="inline-flex items-center justify-center gap-2 rounded-md bg-amber-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50" data-confirmar-desfazer>
                {gravando && <Loader2 className="w-4 h-4 animate-spin" />}Desfazer conciliação
              </button>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
