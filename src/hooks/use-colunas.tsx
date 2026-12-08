'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Columns3 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import {
  aplicarPreferencia, colunasEscolhidas, colunasPadrao, deslocamentosEsquerda, gravarPreferencia, LARGURA_ESTREITA, larguraDisponivel, larguraMinima,
  lerPreferencia, type Coluna, type PreferenciaColunas,
} from '@/lib/colunas';

/** Colunas da tabela: visíveis, ordem e largura escolhidas pelo usuário (salvas no navegador, por usuário e tabela);
 *  sem escolha, as que cabem na largura da tela (na tela estreita, só as essenciais), recalculadas quando a tela muda.
 *  Escolhidas que não cabem aparecem assim mesmo: a tabela rola na horizontal dentro do quadro (`rolagem`). */
export function useColunas(tabela: string, colunas: Coluna[]) {
  const [largura, setLargura] = useState(() => (typeof window === 'undefined' ? 1920 : window.innerWidth));
  const [usuario, setUsuario] = useState<string | null>(null);
  const [preferencia, setPreferencia] = useState<PreferenciaColunas | null>(() => lerPreferencia(tabela));
  useEffect(() => {
    const medir = () => setLargura(window.innerWidth);
    window.addEventListener('resize', medir);
    return () => window.removeEventListener('resize', medir);
  }, []);
  // Preferência por usuário (a do navegador vale até saber quem está logado).
  useEffect(() => {
    let ativo = true;
    try {
      Promise.resolve(supabase?.auth?.getUser?.()).then((r: any) => {
        const id = r?.data?.user?.id ?? null;
        if (!ativo || !id) return;
        setUsuario(id);
        const p = lerPreferencia(tabela, id);
        if (p) setPreferencia(p);
      }).catch(() => {});
    } catch { /* sem sessão */ }
    return () => { ativo = false; };
  }, [tabela]);

  const util = larguraDisponivel(largura);
  const estreita = util < LARGURA_ESTREITA;
  const ordenadas = useMemo(() => aplicarPreferencia(colunas, preferencia), [colunas, preferencia]);
  const visiveis = useMemo(() => {
    if (preferencia?.visiveis) return colunasEscolhidas(ordenadas, preferencia.visiveis);
    if (estreita && ordenadas.some(c => c.essencial)) return new Set(ordenadas.filter(c => c.essencial).map(c => c.id));
    return colunasPadrao(ordenadas, util);
  }, [preferencia, ordenadas, util, estreita]);
  const minima = larguraMinima(ordenadas, visiveis);
  const esquerda = useMemo(() => deslocamentosEsquerda(ordenadas, visiveis, util / 2), [ordenadas, visiveis, util]);

  const salvar = (p: PreferenciaColunas | null) => { setPreferencia(p); gravarPreferencia(tabela, p, usuario); };
  const base = () => ({ ...preferencia, visiveis: preferencia?.visiveis ?? ordenadas.filter(c => visiveis.has(c.id)).map(c => c.id) });
  const alternar = (id: string) => {
    if (colunas.find(c => c.id === id)?.fixa) return; // Valor, Vencimento, Descrição, Status e Ações não somem
    const b = base();
    const atual = new Set(b.visiveis);
    if (atual.has(id)) atual.delete(id); else atual.add(id);
    salvar({ ...b, visiveis: ordenadas.filter(c => atual.has(c.id)).map(c => c.id) });
  };
  const mover = (id: string, delta: -1 | 1) => {
    const moveis = ordenadas.filter(c => !c.fixa).map(c => c.id);
    const i = moveis.indexOf(id); const j = i + delta;
    if (i < 0 || j < 0 || j >= moveis.length) return;
    [moveis[i], moveis[j]] = [moveis[j], moveis[i]];
    salvar({ ...base(), ordem: moveis });
  };
  const definirLargura = (id: string, px: number) => {
    const c = colunas.find(x => x.id === id);
    if (!c || c.fixa) return;
    const larguras = { ...(preferencia?.larguras ?? {}) };
    if (!px || px <= c.largura) delete larguras[id]; else larguras[id] = Math.min(600, Math.round(px));
    salvar({ ...base(), larguras });
  };
  const restaurar = () => salvar(null);
  return {
    visiveis, ver: (id: string) => visiveis.has(id), alternar, mover, definirLargura, restaurar, ordenadas, estreita,
    larguraMinima: minima, personalizado: !!preferencia,
    /** As colunas visíveis passam da largura útil: a tabela rola na horizontal dentro do quadro. */
    rolagem: minima > util,
    /** Coluna parada à esquerda durante a rolagem: estilo `left` (px) para `position: sticky`; undefined = não fixa. */
    fixaEsquerda: (id: string) => esquerda.get(id),
  };
}

/** Botão "Colunas": mostrar/ocultar, ordem e largura (a escolha fica salva no navegador, por usuário). */
export function SeletorColunas({ colunas, ctl }: { colunas: Coluna[]; ctl: ReturnType<typeof useColunas> }) {
  const [aberto, setAberto] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setAberto(false); };
    document.addEventListener('mousedown', fora);
    return () => document.removeEventListener('mousedown', fora);
  }, [aberto]);
  const moveis = (ctl.ordenadas ?? colunas).filter(c => !c.fixa);
  const padrao = new Map(colunas.map(c => [c.id, c.largura]));
  return (
    <div className="relative" ref={ref}>
      <button type="button" onClick={() => setAberto(a => !a)} aria-expanded={aberto} className="text-sm px-3 py-1.5 rounded-lg border flex items-center gap-1.5 hover:bg-muted"><Columns3 className="w-4 h-4" /> Colunas</button>
      {aberto && (
        <div role="menu" aria-label="Colunas visíveis" className="absolute right-0 z-30 mt-1 w-80 rounded-lg border bg-card shadow-lg p-2 space-y-1">
          <p className="text-[11px] text-muted-foreground px-1">Sempre visíveis: {colunas.filter(c => c.fixa && c.id !== 'selecao').map(c => c.rotulo).join(', ')}.</p>
          {moveis.map((c, i) => (
            <div key={c.id} className="flex items-center gap-1 text-sm px-1 py-0.5 rounded hover:bg-muted">
              <label className="flex items-center gap-2 flex-1 min-w-0 cursor-pointer">
                <input type="checkbox" checked={ctl.ver(c.id)} onChange={() => ctl.alternar(c.id)} aria-label={`Mostrar ${c.rotulo}`} />
                <span className="truncate">{c.rotulo}</span>
              </label>
              <input type="number" min={padrao.get(c.id)} max={600} step={10} defaultValue={c.largura} onBlur={e => ctl.definirLargura?.(c.id, Number(e.target.value))}
                className="w-16 text-xs border rounded px-1 py-0.5 bg-background" aria-label={`Largura de ${c.rotulo} (px)`} title="Largura (px)" />
              <button type="button" disabled={i === 0} onClick={() => ctl.mover?.(c.id, -1)} className="p-0.5 rounded hover:bg-background disabled:opacity-30" aria-label={`Subir ${c.rotulo}`}><ArrowUp className="w-3.5 h-3.5" /></button>
              <button type="button" disabled={i === moveis.length - 1} onClick={() => ctl.mover?.(c.id, 1)} className="p-0.5 rounded hover:bg-background disabled:opacity-30" aria-label={`Descer ${c.rotulo}`}><ArrowDown className="w-3.5 h-3.5" /></button>
            </div>
          ))}
          <button type="button" onClick={() => { ctl.restaurar(); setAberto(false); }} className="w-full text-left text-xs text-primary hover:underline px-1 pt-1 border-t">Restaurar padrão (ajustar à largura da tela)</button>
        </div>
      )}
    </div>
  );
}
