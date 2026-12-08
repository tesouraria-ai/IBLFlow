'use client';
import { RefreshCw } from 'lucide-react';
import { AVISO_ALTERADO_POR_OUTRO } from '@/lib/tempo-real';

/** Aviso discreto na edição: o lançamento aberto foi alterado por outra pessoa (tempo real). Nada é sobrescrito até a
 *  pessoa clicar em "Atualizar" (recarrega o formulário com a versão nova; o que foi digitado é descartado). */
export function AvisoAlteradoPorOutro({ onAtualizar }: { onAtualizar: () => void }) {
  return (
    <div role="status" data-aviso-alterado className="flex flex-wrap items-center gap-2 px-3 py-1.5 border-b text-xs bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
      <span>{AVISO_ALTERADO_POR_OUTRO}</span>
      <button type="button" onClick={onAtualizar} className="inline-flex items-center gap-1 underline hover:no-underline"><RefreshCw className="w-3 h-3" /> Atualizar</button>
    </div>
  );
}
