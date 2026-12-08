'use client';
import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useStore } from '@/lib/store';
import { mesAtual } from '@/lib/mes-atual';

export const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

/** Mês (AAAA-MM) somado de `delta` meses. */
export function somarMes(mes: string, delta: number): string {
  const [a, m] = mes.split('-').map(Number);
  const d = new Date(a, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
export const nomeDoMes = (mes: string) => { const [a, m] = mes.split('-').map(Number); return `${MESES[(m || 1) - 1]} ${a}`; };

/** Navegação de mês (← Outubro 2026 →), a mesma do Calendário, para todas as abas. O mês é único (estado global);
 *  clicar no nome abre o seletor de mês/ano. "Voltar ao mês atual" só aparece fora do mês atual. */
export function SeletorMes({ comVoltar = true }: { comVoltar?: boolean }) {
  const { mesAno, setMesAno } = useStore();
  const [escolhendo, setEscolhendo] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!escolhendo) return;
    const fora = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setEscolhendo(false); };
    document.addEventListener('mousedown', fora);
    return () => document.removeEventListener('mousedown', fora);
  }, [escolhendo]);
  const atual = mesAtual();
  return (
    <div className="flex items-center gap-1 flex-wrap" ref={ref} data-seletor-mes>
      <button type="button" onClick={() => setMesAno(somarMes(mesAno, -1))} className="p-1.5 hover:bg-muted rounded-lg" aria-label="Mês anterior" title="Mês anterior"><ChevronLeft className="w-5 h-5" /></button>
      <div className="relative">
        <button type="button" onClick={() => setEscolhendo(e => !e)} className="font-display font-semibold min-w-[150px] text-center px-2 py-1 rounded-lg hover:bg-muted" aria-label="Escolher mês" data-mes-exibido>{nomeDoMes(mesAno)}</button>
        {escolhendo && (
          <div className="absolute left-1/2 -translate-x-1/2 z-40 mt-1 rounded-lg border bg-card shadow-lg p-2">
            <input type="month" value={mesAno} autoFocus onChange={e => { if (e.target.value) { setMesAno(e.target.value); setEscolhendo(false); } }} className="field" aria-label="Mês" />
          </div>
        )}
      </div>
      <button type="button" onClick={() => setMesAno(somarMes(mesAno, 1))} className="p-1.5 hover:bg-muted rounded-lg" aria-label="Próximo mês" title="Próximo mês"><ChevronRight className="w-5 h-5" /></button>
      {comVoltar && mesAno !== atual && (
        <button type="button" onClick={() => setMesAno(atual)} className="text-sm px-3 py-1.5 rounded-lg border border-primary/40 text-primary hover:bg-primary/10 whitespace-nowrap">Voltar ao mês atual</button>
      )}
    </div>
  );
}
