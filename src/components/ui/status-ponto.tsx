import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/utils';

export type TomStatus = 'positivo' | 'negativo' | 'alerta' | 'info' | 'neutro' | 'roxo' | 'apagado';

// Cores do ponto. Positivo, negativo e alerta vêm dos tokens do tema; info e roxo têm variante escura própria.
const PONTO: Record<TomStatus, string> = {
  positivo: 'bg-positivo',
  negativo: 'bg-negativo',
  alerta: 'bg-alerta',
  info: 'bg-sky-600 dark:bg-sky-400',
  neutro: 'bg-muted-foreground',
  roxo: 'bg-violet-600 dark:bg-violet-400',
  apagado: 'bg-muted-foreground/40',
};

/** Status em texto com ponto colorido de 7px, sem fundo colorido. O texto fica em text-foreground/80 e herda o
 *  tamanho do contexto (12–13px). Atributos extras (data-status, title…) vão para o elemento raiz. */
export function StatusPonto({ tom, texto, className, ...resto }: { tom: TomStatus; texto: ReactNode } & HTMLAttributes<HTMLSpanElement>) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 max-w-full text-[12px] leading-tight text-foreground/80', className)} {...resto}>
      <span aria-hidden="true" className={cn('w-[7px] h-[7px] rounded-full shrink-0', PONTO[tom])} />
      <span className="min-w-0">{texto}</span>
    </span>
  );
}
