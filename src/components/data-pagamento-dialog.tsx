'use client';
import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { dataFutura, dataHoje, dataValida, exibirData } from '@/lib/pagamento';

/** Data de pagamento (individual ou em lote). Pré-preenche com hoje (ou a data atual do lançamento); aceita qualquer
 *  data, inclusive retroativa; data futura só gera aviso. A competência do lançamento não muda. */
export function DataPagamentoDialog({ aberto, onAbertoChange, quantidade, dataInicial, onConfirmar, onRemover }: {
  aberto: boolean; onAbertoChange: (a: boolean) => void; quantidade: number; dataInicial?: string;
  onConfirmar: (data: string) => void; onRemover?: () => void;
}) {
  const [data, setData] = useState(dataInicial || dataHoje());
  useEffect(() => { if (aberto) setData(dataInicial || dataHoje()); }, [aberto, dataInicial]);
  return (
    <Dialog open={aberto} onOpenChange={onAbertoChange}>
      <DialogContent aria-label="Data de pagamento">
        <DialogHeader>
          <DialogTitle>{quantidade > 1 ? `Marcar ${quantidade} lançamentos como pagos` : dataInicial ? 'Alterar data de pagamento' : 'Marcar como pago'}</DialogTitle>
          <DialogDescription>A competência do lançamento não muda. Pode ser uma data passada (pagamento registrado depois).</DialogDescription>
        </DialogHeader>
        <label className="text-sm space-y-1 block"><span>Data de pagamento</span>
          <input type="date" value={data} onChange={e => setData(e.target.value)} className="field" aria-label="Data de pagamento" required />
          {dataValida(data) && <span className="block text-xs text-muted-foreground">{exibirData(data)}</span>}
        </label>
        {dataFutura(data) && <p className="text-xs text-amber-700 flex items-center gap-1" role="status"><AlertTriangle className="w-3.5 h-3.5" /> A data é posterior a hoje. Confira antes de confirmar.</p>}
        <DialogFooter className="gap-2">
          {onRemover && <button type="button" onClick={onRemover} className="px-4 py-2 rounded-md border text-sm text-red-700 mr-auto">Remover data</button>}
          <button type="button" onClick={() => onAbertoChange(false)} className="px-4 py-2 rounded-md border text-sm">Cancelar</button>
          <button type="button" disabled={!dataValida(data)} onClick={() => onConfirmar(data)} className="px-4 py-2 rounded-md bg-primary text-primary-foreground text-sm font-medium disabled:opacity-50">Confirmar</button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
