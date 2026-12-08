'use client';
import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

/** Números de página a mostrar: a primeira, a última e as vizinhas da atual ("…" nos saltos). */
function numerosDePagina(pagina: number, paginas: number): (number | '…')[] {
  const nums = new Set([1, paginas, pagina - 1, pagina, pagina + 1].filter(n => n >= 1 && n <= paginas));
  const ordem = [...nums].sort((a, b) => a - b);
  const out: (number | '…')[] = [];
  ordem.forEach((n, i) => { if (i && n - ordem[i - 1] > 1) out.push('…'); out.push(n); });
  return out;
}

/** Rodapé de paginação (igual nas telas de lista): contador, Anterior/Próxima, números de página e "Ir para página". */
export function Paginacao({ pagina, paginas, de, ate, total, rotulo = 'lançamentos', onPagina }: {
  pagina: number; paginas: number; de: number; ate: number; total: number; rotulo?: string; onPagina: (p: number) => void;
}) {
  const [irPara, setIrPara] = useState('');
  if (!total) return null;
  const ir = () => { const n = Number(irPara); if (Number.isFinite(n) && n >= 1) onPagina(Math.min(Math.floor(n), paginas)); setIrPara(''); };
  return (
    <div className="p-3 border-t flex flex-wrap items-center gap-3 text-sm" data-paginacao>
      <span className="text-muted-foreground" aria-live="polite">Mostrando {de} a {ate} de {total} {rotulo}</span>
      {paginas > 1 && (
        <nav className="ml-auto flex flex-wrap items-center gap-1" aria-label="Paginação">
          <button type="button" onClick={() => onPagina(pagina - 1)} disabled={pagina <= 1} className="px-2.5 py-1.5 rounded-lg border flex items-center gap-1 hover:bg-muted disabled:opacity-40"><ChevronLeft className="w-4 h-4" /> Anterior</button>
          {numerosDePagina(pagina, paginas).map((n, i) => n === '…'
            ? <span key={`s${i}`} className="px-1 text-muted-foreground">…</span>
            : <button key={n} type="button" onClick={() => onPagina(n)} aria-current={n === pagina ? 'page' : undefined} aria-label={`Página ${n}`}
                className={`min-w-[2rem] px-2 py-1.5 rounded-lg border ${n === pagina ? 'bg-primary text-primary-foreground border-primary' : 'hover:bg-muted'}`}>{n}</button>)}
          <button type="button" onClick={() => onPagina(pagina + 1)} disabled={pagina >= paginas} className="px-2.5 py-1.5 rounded-lg border flex items-center gap-1 hover:bg-muted disabled:opacity-40">Próxima <ChevronRight className="w-4 h-4" /></button>
          <label className="flex items-center gap-1 ml-2 text-xs text-muted-foreground">Ir para
            <input type="number" min={1} max={paginas} value={irPara} onChange={e => setIrPara(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') ir(); }}
              className="w-16 field py-1 text-xs" aria-label="Ir para página" />
            <button type="button" onClick={ir} className="px-2 py-1 rounded border hover:bg-muted">Ir</button>
          </label>
        </nav>
      )}
    </div>
  );
}
