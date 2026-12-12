import { plural } from '@/lib/utils';
import type { ReactNode } from 'react';

/** Faixa escura de ações em lote: aparece só com seleção. À esquerda, "N selecionados · total" (o total vem da tela,
 *  sem cálculo novo; sem total, mostra só a quantidade). À direita, as ações. Fica colada ao rodapé da área da tabela. */
export function BarraSelecao({ qtd, total, rotulo = 'Ações nos selecionados', children }: {
  qtd: number; total?: ReactNode; rotulo?: string; children?: ReactNode;
}) {
  if (qtd <= 0) return null;
  return (
    <div role="toolbar" aria-label={rotulo}
      className="sticky bottom-3 z-20 mx-3 my-2 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-grafite px-4 py-2.5 text-white shadow-lg">
      <span className="text-sm font-medium">
        {qtd} {plural(qtd, 'selecionado', 'selecionados')}{total !== undefined && <> · <span className="font-mono tabular-nums" data-resumo-selecao>{total}</span></>}
      </span>
      {/* Botões das ações ficam claros sobre a faixa escura (qualquer cor interna de botão é substituída). */}
      <div className="flex flex-wrap items-center gap-2 [&_button]:!bg-card [&_button]:!text-foreground [&_button]:!border-border [&_button:disabled]:opacity-60">{children}</div>
    </div>
  );
}
