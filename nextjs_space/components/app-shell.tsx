'use client';
import { useState, useEffect } from 'react';
import { useStore } from '@/lib/store';
import { Sidebar } from './sidebar';
import { TopBar } from './top-bar';
import { VisaoGeral } from './pages/visao-geral';
import { ContasPagar } from './pages/contas-pagar';
import { Receitas } from './pages/receitas';
import { ImportarExtratos } from './pages/importar-extratos';
import { ImportarContasPagar } from './pages/importar-contas-pagar';
import { Conciliacao } from './pages/conciliacao';
import { CalendarioConciliacao } from './pages/calendario';
import { ContasBancarias } from './pages/contas-bancarias';
import { PlanoContasPage } from './pages/plano-contas';
import { Relatorios } from './pages/relatorios';
import { Configuracoes } from './pages/configuracoes';
import { Loader2 } from 'lucide-react';

export function AppShell() {
  const [page, setPage] = useState('visao-geral');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const { loaded, loadSeedData } = useStore();

  useEffect(() => {
    loadSeedData();
  }, [loadSeedData]);

  if (!loaded) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center space-y-4">
          <Loader2 className="w-10 h-10 animate-spin text-primary mx-auto" />
          <p className="text-muted-foreground">Carregando ConciliaFlow...</p>
        </div>
      </div>
    );
  }

  const renderPage = () => {
    switch (page) {
      case 'visao-geral': return <VisaoGeral onNavigate={setPage} />;
      case 'contas-pagar': return <ContasPagar />;
      case 'receitas': return <Receitas />;
      case 'importar': return <ImportarExtratos />;
      case 'importar-contas-pagar': return <ImportarContasPagar />;
      case 'conciliacao': return <Conciliacao />;
      case 'calendario': return <CalendarioConciliacao />;
      case 'contas-bancarias': return <ContasBancarias />;
      case 'plano-contas': return <PlanoContasPage />;
      case 'relatorios': return <Relatorios />;
      case 'configuracoes': return <Configuracoes />;
      default: return <VisaoGeral onNavigate={setPage} />;
    }
  };

  return (
    <div className="min-h-screen flex bg-background">
      <Sidebar page={page} setPage={setPage} open={sidebarOpen} setOpen={setSidebarOpen} />
      <div className="flex-1 flex flex-col min-h-screen overflow-hidden">
        <TopBar toggleSidebar={() => setSidebarOpen(!sidebarOpen)} />
        <main className="flex-1 overflow-y-auto p-4 md:p-6">
          <div className="w-full max-w-[1700px] mx-auto">
            {renderPage()}
          </div>
        </main>
      </div>
    </div>
  );
}
