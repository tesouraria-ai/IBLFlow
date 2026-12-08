// Tema claro/escuro. Padrão: seguir o sistema operacional. A escolha do usuário fica no localStorage
// (acesso sempre em try/catch: pode falhar em janela privada ou com armazenamento bloqueado).
import { useEffect, useState } from 'react';

export type Tema = 'sistema' | 'claro' | 'escuro';
export const CHAVE_TEMA = 'cf-tema';
const EVENTO = 'cf-tema';

export function lerTema(): Tema {
  try {
    const v = localStorage.getItem(CHAVE_TEMA);
    return v === 'claro' || v === 'escuro' ? v : 'sistema';
  } catch {
    return 'sistema';
  }
}

function sistemaEscuro(): boolean {
  try { return window.matchMedia('(prefers-color-scheme: dark)').matches; } catch { return false; }
}

export function temaEscuro(tema: Tema): boolean {
  return tema === 'escuro' || (tema === 'sistema' && sistemaEscuro());
}

export function aplicarTema(tema: Tema) {
  if (typeof document === 'undefined') return;
  const escuro = temaEscuro(tema);
  document.documentElement.classList.toggle('dark', escuro);
  document.documentElement.style.colorScheme = escuro ? 'dark' : 'light';
}

export function salvarTema(tema: Tema) {
  try {
    if (tema === 'sistema') localStorage.removeItem(CHAVE_TEMA);
    else localStorage.setItem(CHAVE_TEMA, tema);
  } catch { /* sem armazenamento: vale só nesta sessão */ }
  aplicarTema(tema);
  try { window.dispatchEvent(new CustomEvent(EVENTO, { detail: tema })); } catch { /* ignora */ }
}

/** Script inline para o <head>: aplica o tema antes da primeira pintura (sem "piscar" claro). */
export const SCRIPT_TEMA_INICIAL = `(function(){try{var t=null;try{t=localStorage.getItem('${CHAVE_TEMA}')}catch(e){}var d=t==='escuro'||(t!=='claro'&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches);var r=document.documentElement;if(d){r.classList.add('dark')}r.style.colorScheme=d?'dark':'light'}catch(e){}})();`;

/** Tema escolhido, se está escuro agora, e a função para trocar. Acompanha a mudança do sistema quando o tema é "sistema". */
export function useTema(): { tema: Tema; escuro: boolean; definir: (t: Tema) => void } {
  const [tema, setTema] = useState<Tema>('sistema');
  const [escuro, setEscuro] = useState(false);
  useEffect(() => {
    const atual = lerTema();
    setTema(atual);
    setEscuro(temaEscuro(atual));
    aplicarTema(atual);
    const aoMudar = (e: Event) => { const t = (e as CustomEvent<Tema>).detail ?? lerTema(); setTema(t); setEscuro(temaEscuro(t)); };
    window.addEventListener(EVENTO, aoMudar);
    let mq: MediaQueryList | null = null;
    const aoMudarSistema = () => { const t = lerTema(); if (t === 'sistema') { aplicarTema(t); setEscuro(temaEscuro(t)); } };
    try { mq = window.matchMedia('(prefers-color-scheme: dark)'); mq.addEventListener('change', aoMudarSistema); } catch { mq = null; }
    return () => { window.removeEventListener(EVENTO, aoMudar); try { mq?.removeEventListener('change', aoMudarSistema); } catch { /* ignora */ } };
  }, []);
  return { tema, escuro, definir: salvarTema };
}
