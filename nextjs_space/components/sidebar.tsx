'use client';
import { LayoutDashboard, Receipt, DollarSign, Upload, FileSpreadsheet, GitCompareArrows, Calendar, Landmark, BookOpen, BarChart3, Settings, ChevronLeft, X } from 'lucide-react';
import { cn } from '@/lib/utils';

const menuItems = [
  { id: 'visao-geral', label: 'Visão Geral', icon: LayoutDashboard },
  { id: 'contas-pagar', label: 'Contas a Pagar', icon: Receipt },
  { id: 'receitas', label: 'Receitas', icon: DollarSign },
  { id: 'importar', label: 'Importar Extratos', icon: Upload },
  { id: 'importar-contas-pagar', label: 'Importar Contas a Pagar', icon: FileSpreadsheet },
  { id: 'conciliacao', label: 'Conciliação', icon: GitCompareArrows },
  { id: 'calendario', label: 'Calendário', icon: Calendar },
  { id: 'contas-bancarias', label: 'Contas Bancárias', icon: Landmark },
  { id: 'plano-contas', label: 'Plano de Contas', icon: BookOpen },
  { id: 'relatorios', label: 'Relatórios', icon: BarChart3 },
  { id: 'configuracoes', label: 'Configurações', icon: Settings },
];

interface SidebarProps {
  page: string;
  setPage: (p: string) => void;
  open: boolean;
  setOpen: (o: boolean) => void;
}

export function Sidebar({ page, setPage, open, setOpen }: SidebarProps) {
  return (
    <>
      {/* Mobile overlay */}
      {open && (
        <div className="fixed inset-0 bg-black/40 z-40 md:hidden" onClick={() => setOpen(false)} />
      )}
      <aside
        className={cn(
          'fixed md:sticky top-0 left-0 z-50 h-screen bg-[hsl(130,50%,18%)] text-white flex flex-col transition-all duration-300',
          open ? 'w-64' : 'w-0 md:w-16',
          !open && 'overflow-hidden md:overflow-visible'
        )}
      >
        {/* Logo */}
        <div className="flex items-center justify-between px-4 py-4 border-b border-white/10">
          {open && (
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-white/20 flex items-center justify-center font-bold text-sm">CF</div>
              <span className="font-display font-bold text-lg tracking-tight">ConciliaFlow</span>
            </div>
          )}
          <button onClick={() => setOpen(!open)} className="p-1 hover:bg-white/10 rounded hidden md:block">
            <ChevronLeft className={cn('w-4 h-4 transition-transform', !open && 'rotate-180')} />
          </button>
          <button onClick={() => setOpen(false)} className="p-1 hover:bg-white/10 rounded md:hidden">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Menu */}
        <nav className="flex-1 py-2 overflow-y-auto">
          {menuItems.map(item => {
            const Icon = item.icon;
            const active = page === item.id;
            return (
              <button
                key={item.id}
                onClick={() => { setPage(item.id); if (window.innerWidth < 768) setOpen(false); }}
                className={cn(
                  'w-full flex items-center gap-3 px-4 py-2.5 text-sm transition-colors',
                  active ? 'bg-white/15 text-white font-medium' : 'text-white/70 hover:bg-white/10 hover:text-white'
                )}
                title={!open ? item.label : undefined}
              >
                <Icon className="w-5 h-5 flex-shrink-0" />
                {open && <span>{item.label}</span>}
              </button>
            );
          })}
        </nav>

        {/* Footer */}
        {open && (
          <div className="px-4 py-3 border-t border-white/10 text-xs text-white/40">
            ConciliaFlow v1.0
          </div>
        )}
      </aside>
    </>
  );
}
