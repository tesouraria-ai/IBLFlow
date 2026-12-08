'use client';
import { useStore } from '@/lib/store';

/** Escolhe a data que coloca o lançamento no dia: Pagamento (padrão, igual à planilha) ou Lançamento.
 *  A escolha vale para Conciliação, Relatórios e Comparativo (o Calendário usa sempre a data de pagamento). */
export function SeletorDataReferencia() {
  const { dataReferencia, setDataReferencia } = useStore();
  return (
    <div className="text-sm space-y-1">
      <span className="block">Data de referência</span>
      <div className="flex border border-border rounded-lg overflow-hidden w-fit" role="group" aria-label="Data de referência">
        <button type="button" onClick={() => setDataReferencia('pagamento')} title="Data do pagamento; sem pagamento, a do vencimento"
          className={`px-3 py-1.5 ${dataReferencia === 'pagamento' ? 'bg-primary text-primary-foreground' : 'bg-card hover:bg-muted'}`}>Pagamento</button>
        <button type="button" onClick={() => setDataReferencia('lancamento')} title="Data de lançamento"
          className={`px-3 py-1.5 ${dataReferencia === 'lancamento' ? 'bg-primary text-primary-foreground' : 'bg-card hover:bg-muted'}`}>Lançamento</button>
      </div>
    </div>
  );
}
