'use client';
// Seleção com busca para o app inteiro. É o próprio <select> (mesmo visual, seta à direita, mesmo valor gravado e o
// mesmo onChange de cada tela); ao focar, clicar ou digitar nele, abre a lista com busca:
//   - a lista inteira aparece (com rolagem); digitar só filtra; apagar o texto volta a lista inteira;
//   - busca sem acento/maiúsculas, sem o prefixo "Filial - ", no texto, no valor e em data-busca (ex.: código do plano);
//   - setas navegam, Enter escolhe, Esc fecha, Tab escolhe o destacado e vai para o próximo campo (Shift+Tab, o anterior);
//   - só aceita itens da lista; escolher grava no <select> e dispara o change normal (as regras da tela não mudam);
//   - listas longas: os recentes do usuário (no navegador) no topo, sem repetir na lista completa;
//   - opções com o mesmo texto visível aparecem uma vez (a primeira); o <select> continua com todas.
// <select multiple> fica como está (as seleções múltiplas usam SelecaoMultipla, que também tem busca).
import { Children, createContext, Fragment, forwardRef, useContext, isValidElement, useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type FocusEvent, type ReactNode, type SelectHTMLAttributes } from 'react';
import { flushSync } from 'react-dom';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { filtrarOpcoes, lerRecentes, MIN_ITENS_COM_RECENTES, registrarRecente, rotuloVisivel, semRotulosRepetidos, type OpcaoBusca } from '@/lib/busca-opcoes';

/** Tela atual (app-shell): entra na chave padrão dos recentes ("<tela>:<rótulo>"), para "Empresa" ou "Filial" de telas
 *  diferentes não dividirem a mesma lista. A prop `recentes` do campo, quando existe, é usada como está. */
export const TelaDosRecentes = createContext('');

type Props = SelectHTMLAttributes<HTMLSelectElement> & {
  /** Nome único da lista para guardar os recentes (padrão: "<tela>:<rótulo do campo>"). */
  recentes?: string;
};
type Linha = OpcaoBusca & { chave: string; recente?: boolean };

const textoDe = (n: ReactNode): string => Children.toArray(n).map(c => (typeof c === 'string' || typeof c === 'number' ? String(c) : isValidElement(c) ? textoDe((c.props as any).children) : '')).join('');
/** Opções a partir dos filhos do campo, a cada render (nunca uma cópia guardada): campo dependente (Filial da
 *  Empresa, Plano da Classificação) mostra sempre a lista do valor atual do pai. */
function opcoesDosFilhos(filhos: ReactNode, grupo?: string): OpcaoBusca[] {
  return Children.toArray(filhos).flatMap((c): OpcaoBusca[] => {
    if (!isValidElement(c)) return [];
    const p = c.props as any;
    if (c.type === Fragment) return opcoesDosFilhos(p.children, grupo);
    if (c.type === 'optgroup') return opcoesDosFilhos(p.children, p.label);
    if (c.type !== 'option') return [];
    const label = textoDe(p.children);
    return [{ value: p.value === undefined ? label : String(p.value), label, disabled: !!p.disabled, busca: p['data-busca'] === undefined ? undefined : String(p['data-busca']), grupo: grupo ?? undefined }];
  });
}
function rotuloDo(sel: HTMLSelectElement): string {
  const doLabel = sel.labels?.[0] ? (sel.labels[0].textContent ?? '').replace(sel.textContent ?? '', '').trim() : '';
  return sel.getAttribute('aria-label') || doLabel || sel.name || 'opções';
}
/** Grava o valor no <select> e dispara o change: o onChange do campo roda e a tela atualiza NA HORA (flushSync),
 *  antes de o foco ir para o próximo campo (Tab), que já abre com as opções do novo valor. */
function escolherNoSelect(sel: HTMLSelectElement, valor: string) {
  if (sel.value === valor) return;
  flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(sel, valor);
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
// Foco pelo teclado (Tab/Shift+Tab) abre a lista; foco automático (ex.: um diálogo que abre) não.
let ultimoTab = 0;
if (typeof document !== 'undefined') document.addEventListener('keydown', e => { if (e.key === 'Tab') ultimoTab = Date.now(); }, true);
const focoPeloTab = () => Date.now() - ultimoTab < 500;

const FOCAVEIS = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
/** Próximo (ou anterior) campo focável depois do <select>, na ordem da página. */
function focarVizinho(el: HTMLElement, passo: 1 | -1): boolean {
  const escopo = (el.closest('[role="dialog"],[role="alertdialog"]') as HTMLElement | null) ?? document.body;
  const lista = Array.from(escopo.querySelectorAll<HTMLElement>(FOCAVEIS)).filter(x => x.tabIndex >= 0 && !x.closest('[data-select-busca-lista]'));
  const i = lista.indexOf(el);
  const alvo = i >= 0 ? lista[i + passo] : undefined;
  if (alvo) { alvo.focus(); return true; }
  return false;
}

export const SelectBusca = forwardRef<HTMLSelectElement, Props>(function SelectBusca({ recentes, onMouseDown, onKeyDown, onFocus, children, ...props }, refExterno) {
  const ref = useRef<HTMLSelectElement | null>(null);
  const setRef = useCallback((el: HTMLSelectElement | null) => {
    ref.current = el;
    if (typeof refExterno === 'function') refExterno(el); else if (refExterno) refExterno.current = el;
  }, [refExterno]);
  const [aberto, setAberto] = useState(false);
  const [busca, setBusca] = useState('');
  const [rotulo, setRotulo] = useState('opções');
  const [destaque, setDestaque] = useState(0);
  // Foco devolvido ao <select> por esta lista (ao fechar): não reabre.
  const semReabrir = useRef(false);
  const idLista = useId();
  const tela = useContext(TelaDosRecentes);
  const chaveRecentes = recentes ?? (tela ? `${tela}:${rotulo}` : rotulo);
  // Todas as opções (para achar o texto do valor gravado) e as mostradas: uma por texto visível.
  const todasOpcoes = useMemo(() => opcoesDosFilhos(children), [children]);
  const opcoes = useMemo(() => semRotulosRepetidos(todasOpcoes), [todasOpcoes]);

  const abrir = (texto = '') => {
    const sel = ref.current;
    if (!sel || sel.disabled) return;
    setRotulo(rotuloDo(sel));
    setBusca(texto);
    setAberto(true);
  };
  const fechar = (foco: 'select' | 'nenhum' = 'select') => {
    setAberto(false);
    setBusca('');
    if (foco === 'select' && ref.current && document.activeElement !== ref.current) { semReabrir.current = true; ref.current.focus(); }
  };

  // Lista na tela: recentes no topo (listas longas, sem texto digitado), depois as demais opções que casam — sem as que
  // já estão em Recentes. Com texto digitado, sem o bloco Recentes.
  const linhas = useMemo<Linha[]>(() => {
    if (!aberto) return [];
    const casam = filtrarOpcoes(opcoes, busca);
    const comChave = (lista: OpcaoBusca[]) => lista.map((o, i) => ({ ...o, chave: `o${i}-${o.value}` }));
    if (busca.trim() || opcoes.length < MIN_ITENS_COM_RECENTES) return comChave(casam);
    // Recente gravado com o valor de uma opção repetida: vale a opção mantida com o mesmo texto.
    const mantida = (v: string) => { const r = rotuloVisivel(todasOpcoes.find(o => o.value === v)?.label); return opcoes.find(o => rotuloVisivel(o.label) === r && !o.disabled); };
    const recentes = [...new Map(lerRecentes(chaveRecentes, todasOpcoes).map(mantida).filter((o): o is OpcaoBusca => !!o).map(o => [o.value, o])).values()];
    const nosRecentes = new Set(recentes.map(o => o.value));
    return [...recentes.map(o => ({ ...o, grupo: 'Recentes', recente: true, chave: `r-${o.value}` })), ...comChave(casam.filter(o => !nosRecentes.has(o.value)))];
  }, [aberto, opcoes, todasOpcoes, busca, chaveRecentes]);
  const valorAtual = ref.current?.value ?? String(props.value ?? '');
  // Valor gravado numa opção repetida (removida da lista): a mantida com o mesmo texto fica destacada.
  const rotuloAtual = rotuloVisivel(todasOpcoes.find(o => o.value === valorAtual)?.label);
  const ehAtual = (l: Linha) => l.value === valorAtual || (!!rotuloAtual && !todasOpcoes.some(o => o.value === valorAtual && opcoes.includes(o)) && rotuloVisivel(l.label) === rotuloAtual);
  // Destaque: o valor atual ao abrir (em Recentes ou na lista); depois de digitar, o primeiro que casa.
  useEffect(() => {
    if (!aberto) return;
    const atual = linhas.findIndex(l => ehAtual(l) && !l.disabled);
    const primeiro = linhas.findIndex(l => !l.disabled);
    setDestaque(busca.trim() ? primeiro : atual >= 0 ? atual : primeiro);
  }, [aberto, busca, linhas.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!aberto) return;
    document.getElementById(`${idLista}-${destaque}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [aberto, destaque, idLista]);

  const escolher = (l: Linha | undefined, foco: 'select' | 'nenhum' = 'select') => {
    const sel = ref.current;
    if (!sel || !l || l.disabled) { fechar(foco); return; }
    // Mesmo texto do valor gravado (opção repetida): mantém o valor gravado.
    const valor = ehAtual(l) ? valorAtual : l.value;
    escolherNoSelect(sel, valor);
    registrarRecente(chaveRecentes, valor, todasOpcoes);
    fechar(foco);
  };
  const mover = (passo: number) => {
    if (!linhas.length) return;
    let i = destaque;
    for (let n = 0; n < linhas.length; n++) {
      i = (i + passo + linhas.length) % linhas.length;
      if (!linhas[i]!.disabled) { setDestaque(i); return; }
    }
  };
  const teclaNaBusca = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); mover(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); mover(-1); }
    else if (e.key === 'Home') { e.preventDefault(); setDestaque(linhas.findIndex(l => !l.disabled)); }
    else if (e.key === 'End') { e.preventDefault(); for (let i = linhas.length - 1; i >= 0; i--) if (!linhas[i]!.disabled) { setDestaque(i); break; } }
    else if (e.key === 'Enter') { e.preventDefault(); escolher(linhas[destaque]); }
    else if (e.key === 'Escape') { e.preventDefault(); fechar(); }
    else if (e.key === 'Tab') {
      // Tab: escolhe o destacado e vai para o próximo campo (Shift+Tab: o anterior), na ordem do formulário.
      e.preventDefault();
      const sel = ref.current;
      escolher(linhas[destaque], 'nenhum');
      if (sel && !focarVizinho(sel, e.shiftKey ? -1 : 1) && document.activeElement !== sel) { semReabrir.current = true; sel.focus(); }
    }
  };

  if (props.multiple) return <select ref={setRef} onMouseDown={onMouseDown} onKeyDown={onKeyDown} onFocus={onFocus} {...props}>{children}</select>;

  const aoClicar = (e: MouseEvent<HTMLSelectElement>) => {
    onMouseDown?.(e);
    if (e.defaultPrevented || e.button !== 0 || props.disabled) return;
    e.preventDefault(); // sem a lista nativa
    if (aberto) { fechar(); return; }
    if (ref.current && document.activeElement !== ref.current) { semReabrir.current = true; ref.current.focus(); }
    abrir();
  };
  const aoTeclar = (e: KeyboardEvent<HTMLSelectElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented || props.disabled) return;
    const abre = e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ' || e.key === 'F4';
    const letra = e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
    if (abre || letra) { e.preventDefault(); abrir(letra && e.key !== ' ' ? e.key : ''); }
  };
  const aoFocar = (e: FocusEvent<HTMLSelectElement>) => {
    onFocus?.(e);
    if (semReabrir.current) { semReabrir.current = false; return; }
    if (!aberto && !props.disabled && focoPeloTab()) abrir();
  };

  return (
    <Popover open={aberto} onOpenChange={o => { if (!o) fechar('nenhum'); }}>
      <PopoverAnchor asChild>
        <select ref={setRef} {...props} onMouseDown={aoClicar} onKeyDown={aoTeclar} onFocus={aoFocar} aria-haspopup="listbox" aria-expanded={aberto}>{children}</select>
      </PopoverAnchor>
      <PopoverContent align="start" sideOffset={2} data-select-busca-lista role="presentation"
        className="p-1 w-[var(--radix-popover-trigger-width)] min-w-[220px] max-w-[min(90vw,560px)]"
        onCloseAutoFocus={e => e.preventDefault()}
        onInteractOutside={e => { if (ref.current && ref.current.contains(e.target as Node)) e.preventDefault(); }}>
        <input type="text" autoFocus value={busca} onChange={e => setBusca(e.target.value)} onKeyDown={teclaNaBusca}
          role="combobox" aria-expanded="true" aria-controls={idLista} aria-autocomplete="list" aria-label={`Buscar em ${rotulo}`}
          aria-activedescendant={linhas[destaque] ? `${idLista}-${destaque}` : undefined}
          placeholder="Digite para buscar…" className="field w-full text-sm mb-1" autoComplete="off" />
        <div role="listbox" id={idLista} aria-label={`Opções de ${rotulo}`} className="max-h-72 overflow-y-auto text-sm">
          {linhas.length === 0 && <p className="px-2 py-1.5 text-xs text-muted-foreground">Nada encontrado.</p>}
          {linhas.map((l, i) => (
            <div key={l.chave}>
              {l.grupo && l.grupo !== linhas[i - 1]?.grupo && <p className="px-2 pt-1.5 pb-0.5 text-[11px] font-semibold uppercase text-muted-foreground" aria-hidden="true">{l.grupo}</p>}
              <div id={`${idLista}-${i}`} role="option" aria-selected={ehAtual(l)} aria-disabled={l.disabled || undefined}
                data-destaque={i === destaque || undefined}
                onMouseDown={e => e.preventDefault()} onMouseMove={() => { if (!l.disabled && i !== destaque) setDestaque(i); }} onClick={() => escolher(l)}
                className={`px-2 py-1.5 rounded cursor-pointer break-words ${l.disabled ? 'opacity-50 cursor-not-allowed' : ''} ${i === destaque ? 'bg-accent text-accent-foreground' : ''} ${ehAtual(l) ? 'font-medium' : ''}`}>
                {l.label || '—'}
              </div>
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
});
