import type { HTMLAttributes, ReactNode } from 'react';
import { AlertTriangle, Info, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

export type TomAviso = 'alerta' | 'negativo' | 'info';

const TOM: Record<TomAviso, { caixa: string; icone: string; Icone: typeof Info }> = {
  alerta: { caixa: 'bg-[hsl(var(--alerta)/0.08)] border-[hsl(var(--alerta)/0.25)]', icone: 'text-alerta', Icone: AlertTriangle },
  negativo: { caixa: 'bg-[hsl(var(--negativo)/0.08)] border-[hsl(var(--negativo)/0.25)]', icone: 'text-negativo', Icone: XCircle },
  info: { caixa: 'bg-[hsl(var(--marca)/0.06)] border-[hsl(var(--marca)/0.2)]', icone: 'text-marca', Icone: Info },
};

/** Faixa de aviso: fundo e borda suaves do tom (tokens do tema), ícone pequeno e texto na cor normal. */
export function Aviso({ tom = 'alerta', children, className, ...resto }: { tom?: TomAviso; children: ReactNode } & HTMLAttributes<HTMLDivElement>) {
  const { caixa, icone, Icone } = TOM[tom];
  return (
    <div className={cn('rounded-lg border px-3 py-2 text-sm text-foreground flex items-start gap-2', caixa, className)} {...resto}>
      <Icone className={cn('w-4 h-4 mt-0.5 shrink-0', icone)} aria-hidden="true" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
