import type { ReactNode } from 'react';
import { Minus } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Estado sem itens: centralizado, com traço de ícone (verde quando é "tudo certo"), título e texto opcionais. */
export function EstadoVazio({ titulo, texto, acao, tudoCerto = false, className }: {
  titulo: ReactNode; texto?: ReactNode; acao?: ReactNode; tudoCerto?: boolean; className?: string;
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center text-center gap-1.5 py-8 px-4', className)}>
      <Minus className={cn('w-9 h-9', tudoCerto ? 'text-positivo' : 'text-muted-foreground')} strokeWidth={2.5} aria-hidden="true" />
      <p className="text-[15px] font-semibold text-foreground">{titulo}</p>
      {texto && <p className="text-[13px] text-muted-foreground max-w-md">{texto}</p>}
      {acao && <div className="mt-2">{acao}</div>}
    </div>
  );
}
