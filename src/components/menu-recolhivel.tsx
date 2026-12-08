'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { LimiteErroSecao } from './limite-erro-secao';

function ler(chave: string, padrao: boolean): boolean {
  try { const v = localStorage.getItem(chave); return v === null ? padrao : v === '1'; } catch { return padrao; }
}
function salvar(chave: string, aberto: boolean) {
  try { localStorage.setItem(chave, aberto ? '1' : '0'); } catch { /* sem armazenamento: vale só nesta sessão */ }
}

/** Seção que abre e fecha ao clicar. O estado fica no localStorage (chave por usuário), com try/catch. `memoria`: o estado
 *  vale só enquanto a tela estiver aberta (sem localStorage). `icone`: ícone antes do título. */
export function MenuRecolhivel({ titulo, descricao, chave, padraoAberto = false, memoria = false, icone, children }: {
  titulo: string; descricao?: string; chave: string; padraoAberto?: boolean; memoria?: boolean; icone?: ReactNode; children: ReactNode;
}) {
  const [aberto, setAberto] = useState(padraoAberto);
  useEffect(() => { if (!memoria) setAberto(ler(chave, padraoAberto)); }, [chave, padraoAberto, memoria]);
  const alternar = () => setAberto(a => { if (!memoria) salvar(chave, !a); return !a; });
  const id = `menu-${chave.replace(/[^\w-]+/g, '-')}`;
  return (
    <div className="bg-card rounded-xl border shadow-sm">
      <button type="button" onClick={alternar} aria-expanded={aberto} aria-controls={id} className="w-full flex items-center justify-between gap-3 p-5 text-left hover:bg-muted/40 rounded-xl">
        <span>
          <span className={icone ? 'flex items-center gap-2 font-display font-semibold' : 'block font-display font-semibold'}>{icone}{titulo}</span>
          {descricao && <span className="block text-xs text-muted-foreground mt-0.5">{descricao}</span>}
        </span>
        <ChevronDown className={`w-5 h-5 text-muted-foreground transition-transform ${aberto ? 'rotate-180' : ''}`} />
      </button>
      {aberto && <div id={id} className="px-5 pb-5 space-y-4"><LimiteErroSecao titulo={titulo}>{children}</LimiteErroSecao></div>}
    </div>
  );
}
