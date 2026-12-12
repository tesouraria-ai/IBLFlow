import type { ReactNode } from 'react';
import { HelpCircle } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

/** Cabeçalho padrão de tela: grupo do menu (13px), título (h1 28px, sem ícone), uma linha de contexto e, à direita,
 *  as ações (no máximo um botão principal). O "?" abre a explicação da tela, que não fica no topo. */
export function CabecalhoTela({ grupo, titulo, contexto, ajuda, acoes }: {
  grupo?: string; titulo: string; contexto?: ReactNode; ajuda?: ReactNode; acoes?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {grupo && <p className="text-[13px] text-muted-foreground">{grupo}</p>}
        <div className="flex items-center gap-2">
          <h1 className="font-display text-[28px] font-bold leading-tight tracking-[-0.025em] text-foreground">{titulo}</h1>
          {ajuda && (
            <Popover>
              <PopoverTrigger asChild>
                <button type="button" aria-label="Como funciona esta tela" className="w-[26px] h-[26px] shrink-0 rounded-full border bg-card text-[13px] font-semibold text-muted-foreground flex items-center justify-center hover:bg-muted transition-transform duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] motion-reduce:active:scale-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                  <HelpCircle className="w-4 h-4" aria-hidden="true" />
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-80 max-w-[90vw] text-sm leading-relaxed text-foreground/90 space-y-2">{ajuda}</PopoverContent>
            </Popover>
          )}
        </div>
        {contexto && <div className="text-sm text-muted-foreground mt-1">{contexto}</div>}
      </div>
      {acoes && <div className="flex flex-wrap items-center gap-2">{acoes}</div>}
    </div>
  );
}
