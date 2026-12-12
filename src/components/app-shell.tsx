'use client';
import { IndicadorCarregamento } from '@/components/indicador-carregamento';
import { useState, useEffect, useCallback, lazy, Suspense } from 'react';
import { medicaoLigada } from '@/lib/periodo';
import { useStore } from '@/lib/store';
import { Sidebar } from './sidebar';
import { TopBar } from './top-bar';
import { TelaDosRecentes } from './select-busca';
import { useAcessoStore, useCarregarAcesso } from '@/hooks/use-acesso';
import { AvisoErroCarga } from '@/components/aviso-erro-carga';
import { AvisoAtividades } from '@/components/atividades-aviso';

// Telas sob demanda: cada uma vira um chunk próprio, fora do carregamento inicial (gráficos, PDF e Excel entram só com a tela).
const VisaoGeral = lazy(() => import('./pages/visao-geral').then(m => ({ default: m.VisaoGeral })));
const ContasPagar = lazy(() => import('./pages/contas-pagar').then(m => ({ default: m.ContasPagar })));
const AprovacaoPagamentos = lazy(() => import('./pages/aprovacao-pagamentos').then(m => ({ default: m.AprovacaoPagamentos })));
const Receitas = lazy(() => import('./pages/receitas').then(m => ({ default: m.Receitas })));
const ImportarExtratos = lazy(() => import('./pages/importar-extratos').then(m => ({ default: m.ImportarExtratos })));
const ImportarPlanilha = lazy(() => import('./pages/importar-planilha').then(m => ({ default: m.ImportarPlanilha })));
const Conciliacao = lazy(() => import('./pages/conciliacao').then(m => ({ default: m.Conciliacao })));
const CalendarioConciliacao = lazy(() => import('./pages/calendario').then(m => ({ default: m.CalendarioConciliacao })));
const ContasBancarias = lazy(() => import('./pages/contas-bancarias').then(m => ({ default: m.ContasBancarias })));
const Fichas = lazy(() => import('./pages/fichas').then(m => ({ default: m.Fichas })));
const PlanoContasPage = lazy(() => import('./pages/plano-contas').then(m => ({ default: m.PlanoContasPage })));
const Relatorios = lazy(() => import('./pages/relatorios').then(m => ({ default: m.Relatorios })));
const CobrancaBaixasTela = lazy(() => import('./pages/cobranca-baixas').then(m => ({ default: m.CobrancaBaixas })));
const Comparativo = lazy(() => import('./pages/comparativo').then(m => ({ default: m.Comparativo })));
const Fechamento = lazy(() => import('./pages/fechamento').then(m => ({ default: m.Fechamento })));
const Orcamento = lazy(() => import('./pages/orcamento').then(m => ({ default: m.Orcamento })));
const Retiradas = lazy(() => import('./pages/retiradas').then(m => ({ default: m.Retiradas })));
const ApuracaoSaldos = lazy(() => import('./pages/apuracao-saldos').then(m => ({ default: m.ApuracaoSaldos })));
const Configuracoes = lazy(() => import('./pages/configuracoes').then(m => ({ default: m.Configuracoes })));
const Atividades = lazy(() => import('./pages/atividades').then(m => ({ default: m.Atividades })));

/** Rota /atividades (filtro ?filtro=atrasadas) ou a aba inicial do app (/app). */
export function AppShell({ paginaInicial = 'visao-geral', filtroInicial }: { paginaInicial?: string; filtroInicial?: 'atrasadas' } = {}) {
  const [page, setPageState] = useState(paginaInicial);
  const [filtroAtividades, setFiltroAtividades] = useState<'atrasadas' | undefined>(filtroInicial);
  // Mesma instância com nova busca (/atividades?filtro=atrasadas, por exemplo, vindo do aviso): aplica o filtro.
  useEffect(() => {
    if (!filtroInicial) return;
    setFiltroAtividades(filtroInicial);
    setPageState('atividades');
  }, [filtroInicial]);
  // Medição da troca de aba (desligada por padrão; ligar com localStorage.setItem('cf-medir', '1')).
  const setPage = useCallback((p: string) => {
    if (medicaoLigada()) { try { console.time(`troca de aba → ${p}`); } catch { /* */ } }
    // Trocar de aba pelo menu não reaplica o filtro da URL.
    setFiltroAtividades(undefined);
    setPageState(p);
  }, []);
  useEffect(() => {
    if (!medicaoLigada()) return;
    // Depois do primeiro desenho da nova aba.
    const id = requestAnimationFrame(() => setTimeout(() => { try { console.timeEnd(`troca de aba → ${page}`); } catch { /* */ } }, 0));
    return () => cancelAnimationFrame(id);
  }, [page]);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const { loaded, loadSeedData } = useStore();
  // Empresas liberadas do usuário (grupos de acesso): carregadas antes de mostrar as telas.
  useCarregarAcesso();
  const acessoCarregado = useAcessoStore(s => s.carregado);
  const versaoAcesso = useAcessoStore(s => s.versao);

  useEffect(() => {
    loadSeedData();
  }, [loadSeedData]);

  if (!loaded || !acessoCarregado) {
    return <IndicadorCarregamento telaInteira texto="Carregando IBLFlow…" />;
  }

  const renderPage = () => {
    switch (page) {
      case 'visao-geral': return <VisaoGeral onNavigate={setPage} />;
      case 'contas-pagar': return <ContasPagar />;
      case 'aprovacao-pagamentos': return <AprovacaoPagamentos />;
      case 'receitas': return <Receitas />;
      case 'importar': return <ImportarExtratos />;
      case 'importar-contas-pagar': return <ImportarPlanilha onNavigate={setPage} />;
      case 'conciliacao': return <Conciliacao />;
      case 'cobranca-baixas': return <CobrancaBaixasTela />;
      case 'calendario': return <CalendarioConciliacao />;
      case 'contas-bancarias': return <ContasBancarias />;
      case 'fichas': return <Fichas />;
      case 'plano-contas': return <PlanoContasPage />;
      case 'relatorios': return <Relatorios />;
      case 'comparativo': return <Comparativo />;
      case 'retiradas': return <Retiradas />;
      case 'orcamento': return <Orcamento />;
      case 'fechamento': return <Fechamento onNavigate={setPage} />;
      case 'apuracao-saldos': return <ApuracaoSaldos />;
      case 'configuracoes': return <Configuracoes />;
      case 'atividades': return <Atividades filtroInicial={filtroAtividades} />;
      default: return <VisaoGeral onNavigate={setPage} />;
    }
  };

  return (
    <div className="min-h-screen flex bg-background">
      <Sidebar page={page} setPage={setPage} open={sidebarOpen} setOpen={setSidebarOpen} />
      <AvisoAtividades />
      <div className="flex-1 flex flex-col min-h-screen overflow-hidden">
        <TelaDosRecentes.Provider value="topo"><TopBar toggleSidebar={() => setSidebarOpen(!sidebarOpen)} avisoCompetencia={page === 'contas-pagar'} onAbrirAtividades={() => setPage('atividades')} paginaVisaoGeral={page === 'visao-geral'} /></TelaDosRecentes.Provider>
        <main className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden p-4 md:p-6">
          <div className="w-full min-w-0 max-w-[1700px] mx-auto">
            <AvisoErroCarga />
            {/* Recentes das listas com busca: por tela (ver SelectBusca). */}
            <TelaDosRecentes.Provider value={page}><div key={versaoAcesso}><Suspense fallback={<IndicadorCarregamento texto="Carregando tela…" />}>{renderPage()}</Suspense></div></TelaDosRecentes.Provider>
          </div>
        </main>
      </div>
    </div>
  );
}
