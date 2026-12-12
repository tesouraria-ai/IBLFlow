'use client';
import { BadgeCheck, LayoutDashboard, Receipt, DollarSign, Upload, FileSpreadsheet, GitCompareArrows, Calendar, Landmark, BookUser, BookOpen, BarChart3, Columns3, HandCoins, Settings, Target, Scale, FileSpreadsheet as IconeFechamento, ChevronLeft, ClipboardList, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useEffect, useState } from 'react';
import { carregarMenu, EVENTO_MENU, MENU_PADRAO, menuEmGrupos, type ItemMenu } from '@/lib/menu';
import { useCanAprovar } from '@/hooks/use-can-aprovar';
import { useIsAdmin } from '@/hooks/use-is-admin';
import { useServerFn } from '@tanstack/react-start';
import { lerAcessoCobranca } from '@/lib/cobranca-baixas.functions';

/** Cobrança de baixas: admin sempre; analistas e aprovadores só quando a liberação estiver ligada. */
function useCobrancaVisivel() {
  const ler = useServerFn(lerAcessoCobranca);
  const [pode, setPode] = useState(false);
  useEffect(() => {
    let ativo = true;
    ler().then((r: any) => { if (ativo) setPode(!!r?.podeVer); }).catch(() => { if (ativo) setPode(false); });
    return () => { ativo = false; };
  }, []);
  return pode;
}

/** Itens do menu só para administrador e aprovador. */
const SO_QUEM_APROVA = new Set(['fechamento']);
/** Itens só para administrador (Atividades: liberação para os demais perfis depois, pelas flags do banco). */
const SO_ADMIN = new Set(['atividades']);

// Ícones de cada item; a ordem e os grupos vêm de src/lib/menu.ts (configuração no banco, ou a ordem padrão).
const ICONES: Record<string, typeof LayoutDashboard> = {
  'visao-geral': LayoutDashboard, 'contas-pagar': Receipt, 'aprovacao-pagamentos': BadgeCheck, receitas: DollarSign, importar: Upload, 'importar-contas-pagar': FileSpreadsheet,
  conciliacao: GitCompareArrows, 'cobranca-baixas': HandCoins, calendario: Calendar, atividades: ClipboardList, 'contas-bancarias': Landmark, fichas: BookUser, 'plano-contas': BookOpen,
  relatorios: BarChart3, comparativo: Columns3, retiradas: HandCoins, orcamento: Target, fechamento: IconeFechamento, 'apuracao-saldos': Scale, configuracoes: Settings,
};

/** Itens do menu (configuração do banco; ordem padrão enquanto carrega ou se falhar). Atualiza quando o admin salva. */
export function useMenu() {
  const [itens, setItens] = useState<ItemMenu[]>([...MENU_PADRAO]);
  useEffect(() => {
    let ativo = true;
    const ler = () => carregarMenu().then(r => { if (ativo) setItens(r.itens); });
    ler();
    window.addEventListener(EVENTO_MENU, ler);
    return () => { ativo = false; window.removeEventListener(EVENTO_MENU, ler); };
  }, []);
  return itens;
}

interface SidebarProps {
  page: string;
  setPage: (p: string) => void;
  open: boolean;
  setOpen: (o: boolean) => void;
}

export function Sidebar({ page, setPage, open, setOpen }: SidebarProps) {
  const todos = useMenu();
  // Fechamento: só administrador e aprovador (a tela também confere).
  const podeAprovar = useCanAprovar();
  const podeCobranca = useCobrancaVisivel();
  const podeAdmin = useIsAdmin();
  const itens = todos.filter(i => (podeAprovar || !SO_QUEM_APROVA.has(i.id)) && (i.id !== 'cobranca-baixas' || podeCobranca) && (podeAdmin || !SO_ADMIN.has(i.id)));
  return (
    <>
      {/* Mobile overlay */}
      {open && (
        <div className="fixed inset-0 bg-black/40 z-40 md:hidden" onClick={() => setOpen(false)} />
      )}
      {/* Fundo grafite nos dois temas (token --grafite); o verde da marca só no logo e no item ativo. */}
      <aside
        className={cn(
          'cf-sidebar fixed md:sticky top-0 left-0 z-50 h-screen text-white flex flex-col transition-all duration-300',
          open ? 'w-64' : 'w-0 md:w-16',
          !open && 'overflow-hidden md:overflow-visible'
        )}
      >
        {/* Logo: ícone verde com check + nome do app */}
        <div className={cn('flex items-center border-b border-white/10 py-4', open ? 'justify-between px-4' : 'flex-col gap-2 px-2')}>
          <div className={cn('flex items-center min-w-0 gap-2.5', !open && 'hidden md:flex')} data-logo>
            <LogoIcone />
            {open && <span className="font-display text-lg font-bold tracking-tight text-white truncate">IBLFlow</span>}
          </div>
          <button onClick={() => setOpen(!open)} className="p-1 hover:bg-white/10 rounded hidden md:block" aria-label={open ? 'Recolher menu' : 'Expandir menu'}>
            <ChevronLeft className={cn('w-4 h-4 transition-transform', !open && 'rotate-180')} />
          </button>
          <button onClick={() => setOpen(false)} className="p-1 hover:bg-white/10 rounded md:hidden" aria-label="Fechar menu">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Menu: três grupos de uso (Acompanhar, Operar, Analisar) e os de cadastro e sistema. */}
        <nav className="flex-1 py-2 overflow-y-auto">
          {menuEmGrupos(itens).map(({ grupo, itens: doGrupo }, gi) => (
            <div key={grupo} role="group" aria-label={grupo} className={gi ? 'mt-3' : ''}>
              {open && <p className="px-4 pt-2 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-white/60">{grupo}</p>}
              {doGrupo.map(item => {
            const Icon = ICONES[item.id] ?? Settings;
            const label = item.rotulo;
            const active = page === item.id;
            return (
              <button
                key={item.id}
                onClick={() => { setPage(item.id); if (window.innerWidth < 768) setOpen(false); }}
                className={cn(
                  'relative w-full flex items-center gap-3 px-4 py-2 text-sm transition-colors',
                  active ? 'bg-white/10 text-white font-semibold' : 'text-white/70 hover:bg-white/10 hover:text-white'
                )}
                aria-current={active ? 'page' : undefined}
                title={!open ? label : undefined}
              >
                {/* Indicador verde do item ativo (única marca de cor do menu, além do logo). */}
                <span aria-hidden className={cn('absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-marca transition-opacity duration-200', active ? 'opacity-100' : 'opacity-0')} />
                <Icon className="w-[18px] h-[18px] flex-shrink-0" />
                {open && <span>{label}</span>}
              </button>
            );
          })}
            </div>
          ))}
        </nav>

        {/* Footer */}
        {open && (
          <div className="px-4 py-3 border-t border-white/10 text-xs text-white/60">
            IBLFlow v1.0
          </div>
        )}
      </aside>
    </>
  );
}

/** Ícone da marca: quadrado verde com check (só SVG, sem imagem externa). */
function LogoIcone() {
  return (
    <span className="grid place-items-center h-8 w-8 flex-shrink-0 rounded-lg bg-marca" aria-hidden>
      <svg viewBox="0 0 24 24" className="h-[18px] w-[18px] text-white" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 12.5l4.2 4.2L19 7" />
      </svg>
    </span>
  );
}
