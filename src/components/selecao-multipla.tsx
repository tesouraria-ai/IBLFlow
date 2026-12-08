'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

import { opcaoCasa } from '@/lib/busca-opcoes';

/** Seletor de múltipla escolha com busca e "Selecionar todos / Limpar". Grupos opcionais (título + itens). */
export function SelecaoMultipla({ rotulo, grupos, selecionados, onChange }: {
  rotulo: string; grupos: { grupo?: string; itens: string[] }[]; selecionados: string[]; onChange: (v: string[]) => void;
}) {
  const [aberto, setAberto] = useState(false);
  const [busca, setBusca] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setAberto(false); };
    document.addEventListener('mousedown', fora);
    return () => document.removeEventListener('mousedown', fora);
  }, [aberto]);
  // Mesma busca das listas de seleção: sem acento, sem maiúsculas, sem "Filial - "; também pelo nome do grupo.
  const filtrados = useMemo(() => grupos.map(g => ({ ...g, itens: g.itens.filter(i => opcaoCasa({ value: i, label: i, busca: g.grupo }, busca)) })).filter(g => g.itens.length), [grupos, busca]);
  const visiveis = filtrados.flatMap(g => g.itens);
  const marcado = new Set(selecionados);
  const alternar = (i: string) => onChange(marcado.has(i) ? selecionados.filter(x => x !== i) : [...selecionados, i]);
  const todos = () => onChange([...new Set([...selecionados, ...visiveis])]);
  const limpar = () => onChange(busca ? selecionados.filter(x => !visiveis.includes(x)) : []);
  return (
    <div className="relative text-sm space-y-1" ref={ref}>
      <span className="block">{rotulo}</span>
      <button type="button" onClick={() => setAberto(a => !a)} aria-expanded={aberto} aria-label={`Filtro ${rotulo}`}
        className="field min-w-[200px] max-w-[260px] flex items-center justify-between gap-2 text-left">
        <span className="truncate">{selecionados.length === 0 ? 'Todos' : selecionados.length === 1 ? selecionados[0] : `${selecionados.length} selecionados`}</span>
        <ChevronDown className="w-4 h-4 shrink-0 opacity-60" />
      </button>
      {aberto && (
        <div role="listbox" aria-multiselectable="true" aria-label={rotulo} className="absolute z-30 mt-1 w-80 max-w-[90vw] rounded-lg border bg-card shadow-lg p-2 space-y-2">
          <input autoFocus value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar…" className="field w-full" aria-label={`Buscar em ${rotulo}`} />
          <div className="flex justify-between text-xs">
            <button type="button" onClick={todos} className="text-primary hover:underline">Selecionar todos</button>
            <button type="button" onClick={limpar} className="text-primary hover:underline">Limpar</button>
          </div>
          <div className="max-h-72 overflow-y-auto space-y-1">
            {filtrados.length === 0 && <p className="text-xs text-muted-foreground px-1">Nada encontrado.</p>}
            {filtrados.map((g, gi) => (
              <div key={g.grupo ?? gi}>
                {g.grupo && <p className="text-[11px] font-semibold uppercase text-muted-foreground px-1 pt-1">{g.grupo}</p>}
                {g.itens.map(i => (
                  <label key={`${g.grupo ?? ''}|${i}`} className="flex items-center gap-2 px-1 py-0.5 rounded hover:bg-muted cursor-pointer text-xs">
                    <input type="checkbox" checked={marcado.has(i)} onChange={() => alternar(i)} aria-label={i} /> <span className="break-words">{i}</span>
                  </label>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
