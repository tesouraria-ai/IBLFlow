import { useEffect, useMemo, useState } from 'react';
import { StatusPonto, type TomStatus } from '@/components/ui/status-ponto';
import { toast } from 'sonner';
import { Bell, ChevronLeft, ChevronRight, Plus, ShieldAlert, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AtividadeDialog } from '@/components/atividade-dialog';
import { useIsAdmin } from '@/hooks/use-is-admin';
import { useStore } from '@/lib/store';
import { usuarioAtual } from '@/lib/usuario-atual';
import {
  ehParaTodos, atribuidaA, concluidaDe, concluidaEmDe, dataCurta, diasEntre, feriadosPorData, gradeDoMes, hojeSP, iniciais,
  MESES_LONGOS, DIAS_SEMANA_CURTOS, mesSP, ordenarDemandas, situacaoDe, progressoDe, rotuloPrazo,
  type Demanda, type Situacao,
} from '@/lib/atividades';
import { marcarConclusao, type Pessoa } from '@/lib/atividades-banco';
import { useAtividades, useResumoAtividades } from '@/lib/atividades-store';
import { cn } from '@/lib/utils';

type Aba = 'todas' | 'atrasadas' | 'semana' | 'concluidas';

const TOM_SITUACAO: Record<Situacao, TomStatus> = { atrasada: 'negativo', vence: 'alerta', no_prazo: 'info', concluida: 'positivo' };
const COR_SITUACAO: Record<Situacao, { ponto: string; chip: string; barra: string; rotulo: string }> = {
  atrasada: { ponto: 'bg-red-600', barra: 'bg-red-600', chip: 'bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300', rotulo: 'Atrasada' },
  vence: { ponto: 'bg-amber-600', barra: 'bg-amber-600', chip: 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300', rotulo: 'Vence em breve' },
  no_prazo: { ponto: 'bg-blue-600', barra: 'bg-blue-600', chip: 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300', rotulo: 'No prazo' },
  concluida: { ponto: 'bg-green-600', barra: 'bg-green-600', chip: 'bg-green-50 text-green-700 dark:bg-green-500/15 dark:text-green-300', rotulo: 'Concluída' },
};
const COR_PRIORIDADE: Record<string, string> = {
  alta: 'bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300',
  media: 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
  baixa: 'bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300',
};
const ROTULO_PRIORIDADE: Record<string, string> = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };
const CORES_AVATAR = ['bg-blue-600', 'bg-teal-600', 'bg-purple-600', 'bg-orange-600', 'bg-pink-600', 'bg-indigo-600'];

const corDoAvatar = (id: string) => CORES_AVATAR[[...id].reduce((s, c) => s + c.charCodeAt(0), 0) % CORES_AVATAR.length];

type Item = Demanda & { concluida: boolean; concluidaEm: string | null; situacao: Situacao; diff: number; feitos: number; total: number; para: boolean };

/** Atividades (só administrador por enquanto). Calendário mensal, lista por prazo, faixa de atraso e modal de edição. */
export function Atividades({ filtroInicial }: { filtroInicial?: 'atrasadas' }) {
  const isAdmin = useIsAdmin();
  const { demandas, feriados, pessoas, analistas, carregado, carregando, erro, carregar } = useAtividades();
  const empresasCadastro = useStore(s => s.empresas);
  const resumo = useResumoAtividades();
  const [meuId, setMeuId] = useState<string | null>(null);
  const hoje = hojeSP();
  const [ano, setAno] = useState(Number(hoje.slice(0, 4)));
  const [mes, setMes] = useState(Number(hoje.slice(5, 7)));
  const [diaSel, setDiaSel] = useState<string | null>(null);
  const [aba, setAba] = useState<Aba>(filtroInicial === 'atrasadas' ? 'atrasadas' : 'todas');
  const [analista, setAnalista] = useState<string>('todos');
  const [dialogAberto, setDialogAberto] = useState(false);
  const [editando, setEditando] = useState<Demanda | null>(null);
  const [sinoAberto, setSinoAberto] = useState(false);
  const [gravando, setGravando] = useState<string | null>(null);

  useEffect(() => {
    if (!isAdmin) return;
    carregar();
    usuarioAtual().then(u => setMeuId(u?.id ?? null));
  }, [isAdmin, carregar]);

  // Chegou com ?filtro=atrasadas (aviso ao abrir): vai para a aba Atrasadas, mesmo se a tela já estava aberta.
  useEffect(() => {
    if (filtroInicial === 'atrasadas') { setAba('atrasadas'); setDiaSel(null); }
  }, [filtroInicial]);

  const nomes = useMemo(() => new Map(pessoas.map(p => [p.id, p.nome] as const)), [pessoas]);
  const nomeDe = (id: string | null) => (!id ? '—' : id === meuId ? 'Você' : nomes.get(id) ?? 'Usuário');
  const empresas = useMemo(() => [...new Set(empresasCadastro.map(e => e.nome))].sort((a, b) => a.localeCompare(b, 'pt-BR')), [empresasCadastro]);
  const pessoasAnalistas = useMemo(() => pessoas.filter(p => analistas.includes(p.id)), [pessoas, analistas]);

  const itens: Item[] = useMemo(() => demandas.map(d => {
    const concluida = concluidaDe(d, analistas);
    const prog = progressoDe(d, analistas);
    return {
      ...d,
      concluida,
      concluidaEm: concluidaEmDe(d, analistas),
      situacao: situacaoDe({ prazo: d.prazo, concluida, avisarDiasAntes: d.avisarDiasAntes }, hoje),
      diff: diasEntre(hoje, d.prazo),
      feitos: prog.feitos,
      total: prog.total,
      para: ehParaTodos(d),
    };
  }), [demandas, analistas, hoje]);

  const porAnalista = useMemo(() => (analista === 'todos' ? itens : itens.filter(i => atribuidaA(i, analista))), [itens, analista]);

  const cards = useMemo(() => {
    const mesHoje = hoje.slice(0, 7);
    return [
      { valor: porAnalista.filter(i => i.situacao === 'atrasada').length, rotulo: 'Atrasadas', dica: 'Prazo vencido', cor: 'bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300' },
      { valor: porAnalista.filter(i => i.situacao === 'vence').length, rotulo: 'Vencem em 2 dias', dica: 'Atenção', cor: 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300' },
      { valor: porAnalista.filter(i => !i.concluida).length, rotulo: 'Em aberto', dica: 'Todas as pendentes', cor: 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300' },
      { valor: porAnalista.filter(i => i.concluida && mesSP(i.concluidaEm) === mesHoje).length, rotulo: 'Concluídas no mês', dica: 'Neste mês', cor: 'bg-green-50 text-green-700 dark:bg-green-500/15 dark:text-green-300' },
    ];
  }, [porAnalista, hoje]);

  const contagemAbas: Record<Aba, number> = useMemo(() => ({
    todas: porAnalista.filter(i => !i.concluida).length,
    atrasadas: porAnalista.filter(i => i.situacao === 'atrasada').length,
    semana: porAnalista.filter(i => !i.concluida && i.diff >= 0 && i.diff <= 7).length,
    concluidas: porAnalista.filter(i => i.concluida).length,
  }), [porAnalista]);

  // Calendário
  const celulas = useMemo(() => gradeDoMes(ano, mes), [ano, mes]);
  const feriadoDoDia = useMemo(() => feriadosPorData(feriados), [feriados]);
  const porDia = useMemo(() => {
    const m = new Map<string, Item[]>();
    for (const i of porAnalista) m.set(i.prazo, [...(m.get(i.prazo) ?? []), i]);
    return m;
  }, [porAnalista]);

  // Lista
  const lista = useMemo(() => {
    const base = diaSel
      ? porAnalista.filter(i => i.prazo === diaSel)
      : aba === 'todas' ? porAnalista.filter(i => !i.concluida)
      : aba === 'atrasadas' ? porAnalista.filter(i => i.situacao === 'atrasada')
      : aba === 'semana' ? porAnalista.filter(i => !i.concluida && i.diff >= 0 && i.diff <= 7)
      : porAnalista.filter(i => i.concluida);
    return ordenarDemandas(base);
  }, [porAnalista, diaSel, aba]);

  if (!isAdmin) {
    return (
      <div className="max-w-xl mx-auto mt-16 rounded-2xl border border-border bg-card p-8 text-center flex flex-col items-center gap-3">
        <ShieldAlert className="w-10 h-10 text-muted-foreground" aria-hidden="true" />
        <h1 className="text-lg font-semibold">Atividades indisponível</h1>
        <p className="text-sm text-muted-foreground">Esta tela está disponível só para o administrador por enquanto.</p>
      </div>
    );
  }

  const mudarMes = (delta: number) => {
    const d = new Date(Date.UTC(ano, mes - 1 + delta, 1));
    setAno(d.getUTCFullYear());
    setMes(d.getUTCMonth() + 1);
  };
  const escolherDia = (iso: string) => {
    setDiaSel(diaSel === iso ? null : iso);
    setAba('todas');
  };
  const abrirNova = () => { setEditando(null); setDialogAberto(true); setSinoAberto(false); };
  const abrirEdicao = (d: Demanda) => { setEditando(d); setDialogAberto(true); };
  const verPendencias = () => { setAba('atrasadas'); setDiaSel(null); setSinoAberto(false); document.getElementById('lista-atividades')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };

  const alternarConclusao = async (i: Item) => {
    if (i.para) return;
    const alvo = i.atribuicoes.find(a => a.usuarioId !== null)?.usuarioId;
    if (!alvo) return;
    setGravando(i.id);
    try {
      await marcarConclusao(i.id, alvo, !i.concluida);
      await carregar();
    } catch (e: any) {
      toast.error(e?.message ?? 'Não foi possível atualizar a atividade.');
    } finally {
      setGravando(null);
    }
  };

  const responsavelDe = (i: Item): string => {
    if (i.para) return 'Todos os analistas';
    const ids = i.atribuicoes.map(a => a.usuarioId).filter((x): x is string => !!x);
    if (ids.length === 1) return nomeDe(ids[0]);
    return `${ids.length} analistas`;
  };

  const tabs: { id: Aba; rotulo: string }[] = [
    { id: 'todas', rotulo: 'Todas' },
    { id: 'atrasadas', rotulo: 'Atrasadas' },
    { id: 'semana', rotulo: 'Próximos 7 dias' },
    { id: 'concluidas', rotulo: 'Concluídas' },
  ];

  const mesLabel = `${MESES_LONGOS[mes - 1]} ${ano}`;
  const diaSelDate = diaSel ? diaSel.slice(8, 10) + '/' + diaSel.slice(5, 7) : '';

  return (
    <div className="flex flex-col gap-5">
      {/* Cabeçalho */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">IBLFlow</p>
          <h1 className="text-2xl font-bold tracking-tight">Atividades</h1>
          <p className="text-sm text-muted-foreground">Distribua e acompanhe as demandas da equipe de analistas.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <button
              type="button"
              onClick={() => setSinoAberto(v => !v)}
              aria-label={`Notificações: ${resumo.total} pendências`}
              aria-expanded={sinoAberto}
              className="relative w-11 h-11 rounded-xl border border-border bg-card flex items-center justify-center hover:bg-muted"
            >
              <Bell className="w-5 h-5" aria-hidden="true" />
              {resumo.total > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 px-1.5 rounded-full bg-red-600 text-white text-[11px] font-bold flex items-center justify-center border-2 border-background">
                  {resumo.total}
                </span>
              )}
            </button>
            {sinoAberto && (
              <div role="dialog" aria-label="Notificações" className="absolute right-0 top-12 z-20 w-[min(360px,86vw)] rounded-2xl border border-border bg-card shadow-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-border flex justify-between items-center">
                  <strong className="text-sm">Notificações</strong>
                  <span className="text-xs text-muted-foreground">{resumo.total} pendentes</span>
                </div>
                {resumo.itens.slice(0, 6).map(p => (
                  <div key={p.id} className="px-4 py-3 border-b border-border/60 flex gap-3 items-start">
                    <span className={cn('mt-1 w-2.5 h-2.5 rounded-full shrink-0', COR_SITUACAO[p.situacao].ponto)} />
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span className="text-sm font-semibold truncate">{p.titulo}</span>
                      <span className="text-xs text-muted-foreground">{rotuloPrazo(p.prazo, hoje, false)}</span>
                    </div>
                  </div>
                ))}
                {!resumo.total && <p className="px-4 py-4 text-sm text-muted-foreground">Tudo em dia. Nenhuma pendência.</p>}
                {resumo.total > 0 && (
                  <div className="px-4 py-3">
                    <Button size="sm" variant="outline" className="w-full" onClick={verPendencias}>Ver pendências</Button>
                  </div>
                )}
              </div>
            )}
          </div>
          <Button onClick={abrirNova} className="h-11 rounded-xl px-5">
            <Plus className="w-4 h-4 mr-2" aria-hidden="true" />Nova atividade
          </Button>
        </div>
      </header>

      {erro && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">{erro}</div>}

      {/* Faixa de atraso */}
      {cards[0].valor > 0 && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3.5 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
          <ShieldAlert className="w-5 h-5 shrink-0" aria-hidden="true" />
          <span className="flex-1 min-w-[200px] text-sm"><strong>{cards[0].valor} {cards[0].valor === 1 ? 'demanda atrasada' : 'demandas atrasadas'}</strong> na equipe. {cards[1].valor} vencem nos próximos 2 dias.</span>
          <Button variant="outline" size="sm" onClick={verPendencias} className="bg-white dark:bg-transparent">Ver pendências</Button>
        </div>
      )}

      {/* Cards de resumo */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {cards.map(c => (
          <div key={c.rotulo} className="rounded-2xl border border-border bg-card p-4 flex items-center gap-3.5">
            <span className={cn('w-11 h-11 rounded-xl flex items-center justify-center text-lg font-bold shrink-0', c.cor)}>{c.valor}</span>
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="text-sm font-semibold leading-tight">{c.rotulo}</span>
              <span className="text-xs text-muted-foreground">{c.dica}</span>
            </div>
          </div>
        ))}
      </div>

      {/* Calendário */}
      <section className="rounded-2xl border border-border bg-card p-4 sm:p-5 flex flex-col gap-4" aria-label="Calendário">
        <div className="flex flex-wrap justify-between items-center gap-3">
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => mudarMes(-1)} aria-label="Mês anterior" className="w-9 h-9 rounded-lg border border-border bg-card flex items-center justify-center hover:bg-muted"><ChevronLeft className="w-4 h-4" aria-hidden="true" /></button>
            <h2 className="mx-1 min-w-[150px] sm:min-w-[170px] text-center text-lg sm:text-xl font-bold">{mesLabel}</h2>
            <button type="button" onClick={() => mudarMes(1)} aria-label="Próximo mês" className="w-9 h-9 rounded-lg border border-border bg-card flex items-center justify-center hover:bg-muted"><ChevronRight className="w-4 h-4" aria-hidden="true" /></button>
            <button
              type="button"
              onClick={() => { setAno(Number(hoje.slice(0, 4))); setMes(Number(hoje.slice(5, 7))); }}
              className="h-9 px-3 ml-1 rounded-lg border border-border bg-card text-sm font-semibold hover:bg-muted"
            >Hoje</button>
          </div>
          <div className="flex flex-wrap gap-x-3.5 gap-y-1.5 text-xs text-muted-foreground">
            <Legenda cor="bg-red-600" rotulo="Atrasada" />
            <Legenda cor="bg-amber-600" rotulo="Vence em até 2 dias" />
            <Legenda cor="bg-blue-600" rotulo="No prazo" />
            <Legenda cor="bg-green-600" rotulo="Concluída" />
            <span className="flex items-center gap-1.5"><span className="w-3 h-2 rounded-sm bg-violet-100 border border-violet-300 dark:bg-violet-500/20 dark:border-violet-500/50" />Feriado nacional</span>
          </div>
        </div>

        <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
          {DIAS_SEMANA_CURTOS.map(d => (
            <span key={d} className="text-center text-[11px] sm:text-xs font-semibold text-muted-foreground py-1">{d}</span>
          ))}
          {celulas.map(c => {
            const itensDia = porDia.get(c.iso) ?? [];
            const feriado = feriadoDoDia.get(c.iso);
            const selecionado = diaSel === c.iso;
            const isHoje = c.iso === hoje;
            const nacional = feriado?.tipo === 'nacional';
            const rotuloDia = `${c.dia} de ${MESES_LONGOS[Number(c.iso.slice(5, 7)) - 1]}${feriado ? `, ${feriado.nome}` : ''}, ${itensDia.length} ${itensDia.length === 1 ? 'demanda' : 'demandas'}`;
            return (
              <button
                key={c.iso}
                type="button"
                onClick={() => escolherDia(c.iso)}
                aria-label={rotuloDia}
                aria-pressed={selecionado}
                className={cn(
                  'min-h-[58px] sm:min-h-[92px] rounded-xl border p-1 sm:p-2 flex flex-col items-start gap-1 text-left transition-colors hover:border-blue-300',
                  c.dentroDoMes ? '' : 'opacity-40',
                  selecionado ? 'border-primary bg-blue-50 ring-2 ring-primary/30 dark:bg-blue-500/10'
                    : nacional ? 'border-violet-300 bg-violet-100/70 dark:border-violet-500/50 dark:bg-violet-500/15'
                    : feriado ? 'border-violet-200 bg-violet-50 dark:border-violet-500/30 dark:bg-violet-500/10'
                    : c.fimDeSemana ? 'border-border/60 bg-muted/40' : 'border-border bg-card',
                )}
              >
                <span className={cn(
                  'w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold',
                  isHoje ? 'bg-primary text-primary-foreground' : nacional ? 'text-violet-800 dark:text-violet-300' : '',
                )}>{c.dia}</span>
                {feriado && <span className={cn('hidden sm:block text-[11px] font-semibold leading-tight line-clamp-2', nacional ? 'text-violet-800 dark:text-violet-300' : 'text-violet-600 dark:text-violet-400')}>{feriado.nome}</span>}
                <span className="flex flex-wrap gap-[3px] mt-auto">
                  {itensDia.slice(0, 6).map(i => (
                    <span key={i.id} className={cn('w-2 h-2 rounded-full', COR_SITUACAO[i.situacao].ponto)} />
                  ))}
                  {itensDia.length > 6 && <span className="text-[10px] font-semibold text-muted-foreground leading-none">+{itensDia.length - 6}</span>}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Lista */}
      <section id="lista-atividades" className="rounded-2xl border border-border bg-card overflow-hidden" aria-label="Lista de demandas">
        <div className="px-4 sm:px-5 py-4 flex flex-wrap gap-3 justify-between items-center border-b border-border">
          <div className="flex flex-col gap-0.5">
            <h2 className="text-lg font-bold">Demandas</h2>
            <span className="text-sm text-muted-foreground">Ordenadas do prazo mais próximo ao mais distante</span>
          </div>
          <div className="flex flex-wrap gap-2 items-center">
            {tabs.map(t => (
              <button
                key={t.id}
                type="button"
                onClick={() => { setAba(t.id); setDiaSel(null); }}
                aria-pressed={!diaSel && aba === t.id}
                className={cn(
                  'h-9 px-3 rounded-lg border text-sm font-semibold transition-colors',
                  !diaSel && aba === t.id ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground hover:bg-muted',
                )}
              >
                {t.rotulo} <span className="opacity-70">{contagemAbas[t.id]}</span>
              </button>
            ))}
            <label className="flex items-center gap-2 text-sm text-muted-foreground">Analista
              <select value={analista} onChange={e => setAnalista(e.target.value)} className="h-9 rounded-lg border border-border bg-card px-2.5 text-sm text-foreground">
                <option value="todos">Todos</option>
                {pessoasAnalistas.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
              </select>
            </label>
            {diaSel && (
              <button type="button" onClick={() => setDiaSel(null)} className="h-9 px-3 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 text-sm font-semibold flex items-center gap-1.5 dark:bg-blue-500/10 dark:text-blue-300 dark:border-blue-500/30">
                Dia {diaSelDate} <X className="w-3.5 h-3.5" aria-label="Limpar filtro do dia" />
              </button>
            )}
          </div>
        </div>

        {!carregado && carregando && <p className="px-5 py-10 text-center text-sm text-muted-foreground">Carregando atividades…</p>}

        <ul className="divide-y divide-border/70">
          {lista.map(i => {
            const cor = COR_SITUACAO[i.situacao];
            const concluidaAqui = i.concluida;
            const ocupado = gravando === i.id;
            const alvoUnico = i.atribuicoes.find(a => a.usuarioId !== null)?.usuarioId ?? null;
            return (
              <li key={i.id} className={cn('flex items-stretch gap-3 px-4 sm:px-5 py-3.5 hover:bg-muted/40', i.situacao === 'atrasada' && !concluidaAqui && 'bg-red-50/50 dark:bg-red-500/5')}>
                <button
                  type="button"
                  onClick={() => alternarConclusao(i)}
                  disabled={i.para || ocupado || !alvoUnico}
                  aria-label={i.para ? 'Cada analista marca a sua conclusão' : concluidaAqui ? 'Reabrir atividade' : 'Marcar como concluída'}
                  title={i.para ? 'Cada analista marca a sua conclusão' : undefined}
                  className={cn(
                    'mt-0.5 w-6 h-6 shrink-0 rounded-lg border-2 flex items-center justify-center self-start disabled:cursor-not-allowed',
                    concluidaAqui ? 'border-green-600 bg-green-600 text-white' : 'border-slate-300 bg-card text-transparent dark:border-slate-600',
                    i.para && !concluidaAqui && 'opacity-60',
                  )}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
                </button>
                <span className={cn('w-1 shrink-0 self-stretch rounded-full', cor.barra)} aria-hidden="true" />
                <button type="button" onClick={() => abrirEdicao(i)} className="flex-1 min-w-0 text-left flex flex-wrap items-start gap-x-6 gap-y-3">
                  <div className="flex-1 min-w-[220px] flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={cn('text-sm font-semibold', concluidaAqui && 'line-through text-muted-foreground')}>{i.titulo}</span>
                      {i.tipo === 'lembrete_pessoal' && <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300">Lembrete pessoal</span>}
                    </div>
                    <span className="text-xs text-muted-foreground">{i.empresa ?? 'Geral'} · Atribuída por {i.criadoPor === meuId ? 'você' : nomeDe(i.criadoPor)}</span>
                  </div>
                  <div className="flex items-center gap-2.5 min-w-[160px]">
                    {i.para ? (
                      <span className="w-8 h-8 rounded-full bg-slate-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0" aria-hidden="true">T</span>
                    ) : (
                      <span className={cn('w-8 h-8 rounded-full text-white text-[11px] font-bold flex items-center justify-center shrink-0', corDoAvatar(alvoUnico ?? i.id))} aria-hidden="true">
                        {iniciais(nomeDe(alvoUnico))}
                      </span>
                    )}
                    <div className="flex flex-col">
                      <span className="text-sm text-foreground">{responsavelDe(i)}</span>
                      {i.para && <span className="text-xs text-muted-foreground">{i.feitos} de {i.total} concluíram</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 flex-wrap sm:justify-end">
                    <span className={cn('text-xs font-semibold px-2.5 py-1 rounded-lg', COR_PRIORIDADE[i.prioridade])}>{ROTULO_PRIORIDADE[i.prioridade]}</span>
                    <div className="flex flex-col items-end gap-1 min-w-[140px]">
                      <StatusPonto tom={TOM_SITUACAO[i.situacao]} texto={rotuloPrazo(i.prazo, hoje, i.concluida)} className="whitespace-nowrap text-[13px]" />
                      <span className="text-xs text-muted-foreground">{dataCurta(i.prazo)}</span>
                    </div>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>

        {!lista.length && carregado && <p className="px-5 py-12 text-center text-sm text-muted-foreground">Nenhuma demanda neste filtro.</p>}
      </section>

      <AtividadeDialog
        aberto={dialogAberto}
        aoFechar={() => setDialogAberto(false)}
        demanda={editando}
        pessoas={pessoas as Pessoa[]}
        analistas={analistas}
        empresas={empresas}
        aoSalvar={() => setEditando(null)}
      />
    </div>
  );
}

function Legenda({ cor, rotulo }: { cor: string; rotulo: string }) {
  return <span className="flex items-center gap-1.5"><span className={cn('w-2 h-2 rounded-full', cor)} />{rotulo}</span>;
}

