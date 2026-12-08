'use client';
import { Menu, HelpCircle, Wifi, WifiOff } from 'lucide-react';
import { useStore } from '@/lib/store';

interface TopBarProps {
  toggleSidebar: () => void;
}

export function TopBar({ toggleSidebar }: TopBarProps) {
  const { empresaSelecionada, setEmpresa, mesAno, setMesAno, modoLocal, empresas } = useStore();

  return (
    <header className="sticky top-0 z-30 bg-white/90 backdrop-blur border-b border-border px-4 py-2.5 flex items-center gap-3">
      <button onClick={toggleSidebar} className="p-2 hover:bg-muted rounded-lg md:hidden">
        <Menu className="w-5 h-5" />
      </button>

      <div className="flex items-center gap-3 flex-1 flex-wrap">
        {/* Empresa selector */}
        <select
          value={empresaSelecionada}
          onChange={e => setEmpresa(e.target.value)}
          className="text-sm border border-border rounded-lg px-3 py-1.5 bg-white focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none"
        >
          <option value="Todas">Todas as empresas</option>
          {(empresas ?? []).map((e: any) => (
            <option key={e.id} value={e.nome}>{e.nome}</option>
          ))}
        </select>

        {/* Period selector */}
        <input
          type="month"
          value={mesAno}
          onChange={e => setMesAno(e.target.value)}
          className="text-sm border border-border rounded-lg px-3 py-1.5 bg-white focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none"
        />
      </div>

      {/* Right side */}
      <div className="flex items-center gap-2">
        <div className={`flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full ${modoLocal ? 'bg-amber-50 text-amber-700' : 'bg-green-50 text-green-700'}`}>
          {modoLocal ? <WifiOff className="w-3 h-3" /> : <Wifi className="w-3 h-3" />}
          <span>{modoLocal ? 'Modo local' : 'Conectado'}</span>
        </div>
        <button className="p-2 hover:bg-muted rounded-lg" title="Ajuda">
          <HelpCircle className="w-5 h-5 text-muted-foreground" />
        </button>
      </div>
    </header>
  );
}
