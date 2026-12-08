'use client';
import { useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatCurrency, valorLancamento } from '@/lib/utils';
import type { Movimento } from '@/lib/types';

/** Rejeitar (Conciliação e Receitas): pede o motivo; o lançamento sai de todos os totais (fica no filtro "Rejeitadas"). */
export function RejeitarDialog({ itens, onCancelar, onConfirmar, ignorados = 0, progresso }: { itens: Partial<Movimento>[]; onCancelar: () => void; onConfirmar: (motivo: string) => void | Promise<void>; ignorados?: number; progresso?: string }) {
  const [motivo, setMotivo] = useState('');
  const [salvando, setSalvando] = useState(false);
  const confirmar = async () => {
    if (!motivo.trim() || salvando) return;
    setSalvando(true);
    try { await onConfirmar(motivo.trim()); } finally { setSalvando(false); }
  };
  return (
    <div className="fixed inset-0 z-50 bg-overlay flex items-center justify-center p-4" onClick={onCancelar}>
      <div className="bg-card rounded-xl border shadow-lg w-full max-w-md p-5 space-y-4" onClick={e => e.stopPropagation()} role="dialog" aria-label="Rejeitar">
        <div className="flex items-center gap-2"><h2 className="font-display font-semibold text-lg flex-1">Rejeitar {itens.length > 1 ? `${itens.length} lançamentos` : 'lançamento'}</h2><button type="button" onClick={onCancelar} aria-label="Fechar" className="p-1 rounded hover:bg-muted"><X className="w-4 h-4" /></button></div>
        {ignorados > 0 && <p className="text-xs text-amber-700 dark:text-amber-400" data-ignorados>{ignorados} ignorado(s): não estão pendentes, ou estão conciliados ou vinculados. Não serão rejeitados.</p>}
        <ul className="text-sm space-y-0.5 max-h-56 overflow-y-auto">{itens.map(m => <li key={String(m.id)} className="truncate" title={m.item}>{m.item || m.id} · {formatCurrency(valorLancamento(m as Movimento))}</li>)}</ul>
        <label className="text-sm space-y-1 block"><span>Motivo *</span>
          <textarea value={motivo} onChange={e => setMotivo(e.target.value)} rows={3} className="field w-full" aria-label="Motivo da rejeição" />
        </label>
        <p className="text-xs text-muted-foreground">Rejeitado não conta como pago/recebido e sai de todos os totais e saldos. A data de pagamento fica só para o histórico.</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancelar}>Cancelar</Button>
          <Button type="button" variant="destructive" onClick={() => void confirmar()} disabled={!motivo.trim() || salvando}>{salvando ? (progresso ?? 'Salvando…') : 'Rejeitar'}</Button>
        </div>
      </div>
    </div>
  );
}
