'use client';
import { SelectBusca } from '@/components/select-busca';
import { Menu, HelpCircle, Wifi, WifiOff, LogOut, Moon, Sun, RefreshCw, KeyRound, ChevronDown } from 'lucide-react';
import { useTema } from '@/lib/tema';
import { useNavigate } from '@tanstack/react-router';
import { supabase } from '@/integrations/supabase/client';
import { useNomeUsuario } from '@/hooks/use-is-admin';
import { useStore } from '@/lib/store';
import { useEffect, useMemo, useState } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { AlterarSenhaDialog } from '@/components/alterar-senha-dialog';
import { useAcesso } from '@/hooks/use-acesso';
import { empresaPermitida, empresasVisiveis } from '@/lib/acesso';
import { formatDate } from '@/lib/utils';
import { SeletorMes } from '@/components/seletor-mes';
import { useConexao, type EstadoConexao } from '@/lib/conexao';
import { useTempoReal } from '@/lib/tempo-real';
import { SinoAtividades } from '@/components/atividades-aviso';

interface TopBarProps {
  toggleSidebar: () => void;
  /** Só na tela de Contas a Pagar: a lista segue Vencimento e Data de pagamento, não Caixa/Competência. */
  avisoCompetencia?: boolean;
  /** Sino de Atividades (só administrador): abre a aba. */
  onAbrirAtividades?: () => void;
  /** Visão Geral: o mês fica no cabeçalho da própria tela e a barra mostra "Atualizado às HH:MM". */
  paginaVisaoGeral?: boolean;
}

export function TopBar({ toggleSidebar, avisoCompetencia = false, onAbrirAtividades, paginaVisaoGeral = false }: TopBarProps) {
  const { empresaSelecionada, setEmpresa, mesAno, setMesAno, modoLocal, empresas, clearData, modoCompetencia, setModoCompetencia, ultimaCargaEm } = useStore();
  // Nome do usuário logado (user_metadata.nome); sem nome, o telefone formatado.
  const nomeUsuario = useNomeUsuario();
  const { escuro, definir } = useTema();
  const navigate = useNavigate();
  const [alterarSenha, setAlterarSenha] = useState(false);
  // Só as empresas liberadas para o usuário (grupos de acesso). Empresa não liberada (ex.: link antigo) → primeira liberada.
  const acesso = useAcesso();
  const empresasDoUsuario = useMemo(() => empresasVisiveis(acesso, (empresas ?? []) as any[]), [acesso, empresas]);
  useEffect(() => {
    const valida = empresaPermitida(acesso, empresaSelecionada, empresasDoUsuario.map((e: any) => e.nome));
    if (valida !== empresaSelecionada) setEmpresa(valida);
  }, [acesso, empresaSelecionada, empresasDoUsuario, setEmpresa]);
  const sair = async () => {
    clearData();
    await supabase.auth.signOut();
    navigate({ to: '/auth', replace: true });
  };

  return (
    <header className="sticky top-0 z-30 bg-card/90 backdrop-blur border-b border-border px-4 py-2.5 flex items-center gap-3">
      <button onClick={toggleSidebar} className="p-2 hover:bg-muted rounded-lg md:hidden">
        <Menu className="w-5 h-5" />
      </button>

      <div className="flex items-center gap-3 flex-1 flex-wrap">
        {/* Empresa selector */}
        <SelectBusca
          recentes="topo-empresa"
          value={empresaSelecionada}
          onChange={e => setEmpresa(e.target.value)}
          className="text-sm border border-border rounded-lg px-3 py-1.5 bg-card focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none"
        >
          <option value="Todas">{acesso.semAcesso ? 'Sem acesso a empresas' : acesso.todas ? 'Todas as empresas' : 'Todas as empresas liberadas'}</option>
          {empresasDoUsuario.map((e: any) => (
            <option key={e.id} value={e.nome}>{e.nome}</option>
          ))}
        </SelectBusca>

        {/* Mês: o mesmo seletor do Calendário, para todas as abas (um mês só, global). Na Visão Geral ele fica no cabeçalho da tela. */}
        {!paginaVisaoGeral && <SeletorMes />}

        {/* Visão: caixa (dia do lançamento) ou competência (fechamento mensal) */}
        {/* O fundo verde é o ::before de .cf-segmentado e desliza para o botão escolhido (data-lado). */}
        <div className="cf-segmentado border border-border rounded-lg overflow-hidden text-sm bg-card" data-lado={modoCompetencia ? '2' : '1'}>
          <button type="button" aria-pressed={!modoCompetencia} onClick={() => setModoCompetencia(false)} className={`px-3 py-1.5 ${!modoCompetencia ? 'text-primary-foreground' : ''}`}>Caixa</button>
          <button type="button" aria-pressed={modoCompetencia} onClick={() => setModoCompetencia(true)} className={`px-3 py-1.5 ${modoCompetencia ? 'text-primary-foreground' : ''}`}>Competência</button>
        </div>
        {avisoCompetencia && <span className="text-xs text-muted-foreground" data-aviso-caixa-competencia>Em Contas a Pagar a lista segue Vencimento e Data de pagamento</span>}
      </div>

      {acesso.vencendo && acesso.expiraEm && (
        <span role="status" className="text-xs px-2.5 py-1 rounded-full bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-300" title={`Grupos: ${acesso.gruposAtivos.join(', ')}`}>
          Acesso temporário vence em {formatDate(acesso.expiraEm.slice(0, 10))}
        </span>
      )}
      {acesso.semAcesso && <span role="status" className="text-xs px-2.5 py-1 rounded-full bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-300">Sem acesso a empresas: peça ao administrador</span>}

      {/* Right side */}
      <div className="flex items-center gap-2">
        {modoLocal ? (
          <div className="flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full bg-amber-50 text-amber-700" data-conexao="local">
            <WifiOff className="w-3 h-3" /><span>Modo local</span>
          </div>
        ) : <IndicadorConexao />}
        {paginaVisaoGeral && ultimaCargaEm && (
          <span className="hidden text-xs tabular-nums text-muted-foreground md:inline" data-atualizado>Atualizado às {new Date(ultimaCargaEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
        )}
        {onAbrirAtividades && <SinoAtividades aoAbrir={onAbrirAtividades} />}
        <button onClick={() => definir(escuro ? 'claro' : 'escuro')} className="p-2 hover:bg-muted rounded-lg" title={escuro ? 'Usar modo claro' : 'Usar modo escuro'} aria-label={escuro ? 'Usar modo claro' : 'Usar modo escuro'}>
          {escuro ? <Sun className="w-5 h-5 text-muted-foreground" /> : <Moon className="w-5 h-5 text-muted-foreground" />}
        </button>
        <button className="p-2 hover:bg-muted rounded-lg" title="Ajuda">
          <HelpCircle className="w-5 h-5 text-muted-foreground" />
        </button>
        {/* Menu do usuário: nome no topo → Alterar senha. */}
        <DropdownMenu>
          <DropdownMenuTrigger className="flex items-center gap-2 text-sm font-medium px-1.5 py-1 rounded-lg hover:bg-muted" aria-label="Menu do usuário">
            <span aria-hidden className="grid h-7 w-7 flex-shrink-0 place-items-center rounded-full bg-muted text-[11px] font-semibold tracking-wide text-foreground" data-avatar>{iniciaisDo(nomeUsuario)}</span>
            {nomeUsuario && <span className="hidden sm:inline-block max-w-[180px] truncate" title={nomeUsuario} data-usuario-logado>{nomeUsuario}</span>}
            <ChevronDown className="w-4 h-4 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setAlterarSenha(true)}><KeyRound className="w-4 h-4 mr-2" />Alterar senha</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <AlterarSenhaDialog aberto={alterarSenha} setAberto={setAlterarSenha} />
        <button onClick={sair} className="flex items-center gap-1.5 text-sm px-2.5 py-1.5 rounded-lg hover:bg-muted" title="Sair">
          <LogOut className="w-4 h-4" /> <span className="hidden sm:inline">Sair</span>
        </button>
      </div>
    </header>
  );
}

/** Iniciais do nome (até duas letras); sem nome, um traço. */
export function iniciaisDo(nome?: string | null): string {
  const partes = String(nome ?? '').trim().split(/\s+/).filter(p => /\p{L}/u.test(p));
  return partes.slice(0, 2).map(p => p[0]!.toUpperCase()).join('') || '—';
}

const ROTULO_CONEXAO: Record<EstadoConexao, string> = { conectado: 'Conectado', sem_conexao: 'Sem conexão', reconectando: 'Reconectando' };
const COR_CONEXAO: Record<EstadoConexao, string> = {
  conectado: 'bg-green-50 text-green-700 dark:bg-green-500/15 dark:text-green-300',
  sem_conexao: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  reconectando: 'bg-muted text-muted-foreground',
};
/** Indicador da barra: o mesmo estado da faixa de aviso (src/lib/conexao.ts) e, com a conexão ok, o do tempo real
 *  (src/lib/tempo-real.ts): "Tempo real reconectando" enquanto o canal dos lançamentos volta. */
function IndicadorConexao() {
  const { estado: conexao } = useConexao();
  const tempoReal = useTempoReal();
  const reconectandoTempoReal = conexao === 'conectado' && tempoReal === 'reconectando';
  const estado: EstadoConexao = reconectandoTempoReal ? 'reconectando' : conexao;
  const Icone = estado === 'conectado' ? Wifi : estado === 'reconectando' ? RefreshCw : WifiOff;
  const rotulo = reconectandoTempoReal ? 'Tempo real reconectando' : ROTULO_CONEXAO[estado];
  return (
    <div aria-live="polite" className={`flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full ${COR_CONEXAO[estado]}`} data-conexao={conexao} data-tempo-real={tempoReal}
      title={tempoReal === 'conectado' ? 'Lançamentos atualizados em tempo real' : undefined}>
      <Icone className={`w-3 h-3 ${estado === 'reconectando' ? 'animate-spin' : ''}`} /><span>{rotulo}</span>
    </div>
  );
}
