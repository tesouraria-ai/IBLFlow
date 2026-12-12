import { ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

/** Camadas flutuantes abertas a partir de um painel (listas do SelectBusca, popovers do Radix): clicar nelas não fecha o painel. */
const CAMADA_FLUTUANTE = '[data-radix-popper-content-wrapper], [data-select-busca-lista], [role="listbox"]';

/** Gatilho com painel suspenso. Fecha com Escape (se nenhuma lista interna tratou a tecla) ou com clique fora
 *  (exceto em camadas flutuantes abertas a partir do próprio painel). alinhar "auto" usa a direita quando o gatilho
 *  está na metade direita da tela. */
export function Disclosure({ nome, rotulo, alinhar = 'auto', painelClassName = '', children }: {
  nome: string; rotulo: ReactNode; alinhar?: 'esquerda' | 'direita' | 'auto'; painelClassName?: string; children: (fechar: () => void) => ReactNode;
}) {
  const [aberto, setAberto] = useState(false);
  const [aDireita, setADireita] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const gatilho = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => {
      const alvo = e.target as Element | null;
      if (alvo?.closest?.(CAMADA_FLUTUANTE)) return;
      if (ref.current && !ref.current.contains(e.target as Node)) setAberto(false);
    };
    const tecla = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return; // lista aberta (SelectBusca) já tratou o Escape
      setAberto(false); gatilho.current?.focus();
    };
    document.addEventListener('mousedown', fora);
    document.addEventListener('keydown', tecla);
    return () => { document.removeEventListener('mousedown', fora); document.removeEventListener('keydown', tecla); };
  }, [aberto]);
  const fechar = () => setAberto(false);
  const abrir = () => {
    if (!aberto && gatilho.current) setADireita(gatilho.current.getBoundingClientRect().left > window.innerWidth / 2);
    setAberto(a => !a);
  };
  const direita = alinhar === 'direita' || (alinhar === 'auto' && aDireita);
  return (
    <div className="relative" ref={ref}>
      <button type="button" ref={gatilho} aria-expanded={aberto} aria-haspopup="dialog" onClick={abrir}
        className="inline-flex items-center gap-2 min-h-10 px-3 py-2 rounded-lg border bg-card text-sm hover:bg-muted transition-transform duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100">
        {rotulo}
        <ChevronDown className="w-4 h-4 opacity-60" aria-hidden="true" />
      </button>
      <div role="dialog" aria-label={`Opções: ${nome}`} hidden={!aberto}
        className={`cf-painel absolute top-full mt-1 z-30 rounded-xl border bg-card shadow-lg p-4 ${direita ? 'right-0 origin-top-right' : 'left-0 origin-top-left'} ${painelClassName}`}>
        {children(fechar)}
      </div>
    </div>
  );
}
