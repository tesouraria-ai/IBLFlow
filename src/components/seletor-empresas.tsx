'use client';
// Filtro "Empresa" (múltipla escolha) da tela Relatórios: campo fechado do mesmo tamanho dos outros filtros, com o
// resumo da seleção; ao clicar abre um popover com busca, "Marcar todas / Limpar" e as caixas de marcar. A seleção vale
// na hora. Nenhuma marcada = todas (quem usa decide; aqui só a apresentação).
import { useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

/** Texto do campo fechado: "Todas" (nenhuma marcada), o nome (uma) ou "N empresas". */
export function resumoEmpresas(selecionadas: string[]): string {
  if (selecionadas.length === 0) return 'Todas';
  if (selecionadas.length === 1) return selecionadas[0]!;
  return `${selecionadas.length} empresas`;
}

export function SeletorEmpresas({ opcoes, selecionadas, onChange }: { opcoes: string[]; selecionadas: string[]; onChange: (lista: string[]) => void }) {
  const [aberto, setAberto] = useState(false);
  const [busca, setBusca] = useState('');
  const visiveis = useMemo(() => {
    const t = busca.trim().toLowerCase();
    return t ? opcoes.filter(o => o.toLowerCase().includes(t)) : opcoes;
  }, [opcoes, busca]);
  const alternar = (o: string) => onChange(selecionadas.includes(o) ? selecionadas.filter(v => v !== o) : [...selecionadas, o]);
  // "Marcar todas" marca as que estão na lista visível (a busca limita); "Limpar" desmarca todas.
  const marcarVisiveis = () => onChange([...new Set([...selecionadas, ...visiveis])]);
  const limpar = () => onChange([]);

  return (
    <Popover open={aberto} onOpenChange={v => { setAberto(v); if (!v) setBusca(''); }}>
      <PopoverTrigger asChild>
        <button type="button" aria-label="Empresa" aria-haspopup="dialog" aria-expanded={aberto}
          title={selecionadas.length > 1 ? selecionadas.join(', ') : undefined}
          className="field w-full flex items-center justify-between gap-2 text-left">
          <span className="truncate" data-resumo-empresas>{resumoEmpresas(selecionadas)}</span>
          <ChevronDown className="w-4 h-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-3 space-y-2">
        <input className="field text-xs w-full" placeholder="Buscar…" value={busca} onChange={e => setBusca(e.target.value)} aria-label="Buscar em Empresa" />
        <div className="flex items-center gap-3 text-xs">
          <button type="button" onClick={marcarVisiveis} className="text-primary hover:underline">Marcar todas</button>
          <button type="button" onClick={limpar} className="text-primary hover:underline">Limpar</button>
          <span className="ml-auto text-muted-foreground">{selecionadas.length} marcada(s)</span>
        </div>
        <div className="max-h-60 overflow-y-auto rounded-lg border p-2 space-y-1">
          {visiveis.length ? visiveis.map(o => (
            <label key={o} className="flex items-center gap-2 text-xs cursor-pointer">
              <input type="checkbox" checked={selecionadas.includes(o)} onChange={() => alternar(o)} />{o}
            </label>
          )) : <span className="text-xs text-muted-foreground">Nenhuma encontrada.</span>}
        </div>
        <p className="text-[11px] text-muted-foreground">Nenhuma marcada = todas as empresas.</p>
      </PopoverContent>
    </Popover>
  );
}
