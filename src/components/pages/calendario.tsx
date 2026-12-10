'use client';
import { SelectBusca } from '@/components/select-busca';
import { contasDaConciliacao, entraNaConciliacao, foraDaConciliacao } from '@/lib/conta-conciliacao';
import { IndicadorCarregamento } from '@/components/indicador-carregamento';
import { mesAtual } from '@/lib/mes-atual';
import { ehVinculoDeExtrato } from '@/lib/conciliacao-extrato';
import { FiltroEmpresaDaConta, empresasParaFiltro, useEmpresaDaConta } from '../filtro-empresa-conta';
import { valorLancamento } from '@/lib/utils';
import { foraDosTotais } from '@/lib/aprovacoes';
import { useStore } from '@/lib/store';
import { dataDeReferencia, filtroConta, limitesDoMes, ultimoDiaConciliado } from '@/lib/calendar-utils';
import { ConferenciaPlanilha } from '@/components/conferencia-planilha';
import { formatCurrency, formatDate, ordenarContasBancarias, sentidoDoLancamento } from '@/lib/utils';
import { saldoAntesDe, saldoConciliadoDaConta } from '@/lib/periodo';
import { useMovimentosDoDia, useResumoMes, useSaldoDiarioConta } from '@/hooks/use-periodo';
import { AlertaPlanilhaSisgp } from '@/components/alerta-planilha-sisgp';
import { temPagamento } from '@/lib/resumo-mes';
import { calendarioDoResumo, transferenciasDoResumo } from '@/lib/resumo-mes';
import type { Movimento } from '@/lib/types';
import { contaDoLancamento, contaPertenceEmpresa, contasDasTelas, saldoInicialNoContexto } from '@/lib/utils';
import { Calendar, CheckCircle, AlertTriangle, Clock, XCircle, Info, Loader2 } from 'lucide-react';
import { useMemo, useState, useEffect } from 'react';
import { pendenciasCalendario } from '@/lib/pendencias-calendario';
import { useAcessoStore } from '@/hooks/use-acesso';
import { formatoCarga } from '@/components/valor-carga';

const DIAS_SEMANA = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

/** Hoje no fuso do navegador (AAAA-MM-DD), o mesmo do status dos dias. */
const hojeLocal = () => { const h = new Date(); return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}-${String(h.getDate()).padStart(2, '0')}`; };

export function CalendarioConciliacao() {
  const { mesAno, setMesAno, bancoSelecionado, setBanco, bancos, filialSelecionada, empresaSelecionada, agregados, empresas } = useStore();
  // O Calendário usa sempre a data de pagamento (sem o seletor de data de referência); o estado global continua valendo
  // para Conciliação, Relatórios e Comparativo.
  const dataReferencia = 'pagamento' as const;
  // Só o RESUMO do mês (totais por dia e conta, calculado no servidor); o que veio antes entra pelo resumo de saldos
  // (agregados). Os lançamentos de um dia só são buscados quando o dia é aberto.
  const { resumo: resumoMes, carregando, erro: erroResumo } = useResumoMes(dataReferencia, dataReferencia, mesAno);
  // Números do mês: esqueleto enquanto carrega, "—" depois de erro (nunca R$ 0,00 falso).
  const v = formatoCarga({ carregando, erro: erroResumo });
  const versaoAcesso = useAcessoStore(s => s.versao);
  // Contas fora da conciliação (Contas Bancárias → "Entra na conciliação"): saem do Calendário inteiro.
  const fora = useMemo(() => foraDaConciliacao((bancos ?? []) as any[]), [bancos]);
  const avisosPendencia = useMemo(() => pendenciasCalendario(resumoMes, hojeLocal(), (empresas ?? []).map((e: any) => String(e?.nome ?? '')), fora), [resumoMes, versaoAcesso, empresas, fora]);
  const [diaSelecionado, setDiaSelecionado] = useState<number | null>(null);
  const [ano, mes] = (mesAno ?? mesAtual()).split('-').map(Number);
  const contaSelecionada = useMemo(() => {
    if (!bancoSelecionado || bancoSelecionado === 'Todos') return undefined;
    const achada = (bancos ?? []).find((b: any) => String(b.id) === String(bancoSelecionado) && contaPertenceEmpresa(b, empresaSelecionada))
      ?? (bancos ?? []).find((b: any) => b.nome === bancoSelecionado && contaPertenceEmpresa(b, empresaSelecionada));
    // Conta inativa com uma ativa de mesmo nome (ex.: "Dinheiro" antigo da LA, salvo na seleção): usa a ativa.
    if (achada && (achada as any).ativa === false) return contaDoLancamento({ banco: (achada as any).nome, empresaNome: empresaSelecionada !== 'Todas' ? empresaSelecionada : undefined }, bancos as any[]) ?? achada;
    // Conta fora da conciliação (seleção antiga): volta para "Todas as contas".
    return achada && entraNaConciliacao(achada as any) ? achada : undefined;
  }, [bancos, bancoSelecionado, empresaSelecionada]);
  const bancoFiltroNome = contaSelecionada?.nome;
  // Conta "Todas" (Dinheiro, Ficha Sócio): filtro próprio de empresa, pela empresa do lançamento.
  const { compartilhada, empresa: empresaDaVisao, setEmpresa: setEmpresaDaConta } = useEmpresaDaConta(contaSelecionada, empresaSelecionada);
  const empresasFiltro = useMemo(() => empresasParaFiltro(empresas as any), [empresas]);
  const nomeContaExibicao = (b: any) => {
    const empresa = b?.empresaNome || 'Empresa não identificada';
    const nome = String(b?.nome ?? '-').replace(/^Pagbank$/i, 'PagBank').replace(/^Indique e ganhe$/i, 'Indique e Ganhe');
    return `${empresa} — ${nome}`;
  };

  const saldoInicial = useMemo(() => {
    if (contaSelecionada) {
      return saldoInicialNoContexto(contaSelecionada, empresaDaVisao);
    }
    return contasDaConciliacao(contasDasTelas((bancos ?? []).filter((b: any) => contaPertenceEmpresa(b, empresaSelecionada)))).reduce((s: number, b: any) => s + saldoInicialNoContexto(b, empresaSelecionada), 0);
  }, [bancos, bancoSelecionado, empresaSelecionada, contaSelecionada, empresaDaVisao]);

  // Visão de várias contas: transferências entre elas se anulam e ficam fora das entradas/saídas do dia.
  const separarTransferencias = !contaSelecionada;
  const filtroVisao = useMemo(() => {
    const base = filtroConta(bancoFiltroNome, filialSelecionada, empresaDaVisao);
    return (m: Movimento) => base(m) && !fora(m.banco);
  }, [bancoFiltroNome, filialSelecionada, empresaDaVisao, fora]);
  const { dataInicial } = limitesDoMes(ano, mes);
  // Saldo inicial da conta + tudo o que veio antes do mês (mesma regra de data), sem baixar o histórico.
  // Uma conta: a função saldo_diario_conta já devolve o saldo de abertura (saldo inicial + tudo antes do mês).
  const { saldo: saldoDaConta } = // Conta "Todas" (Dinheiro, Ficha Sócio) não usa saldo_diario_conta: no servidor ela filtra pela empresa da conta
  // ("Todas") e perderia os lançamentos das empresas; o saldo vem do resumo de saldos, pela empresa do lançamento.
  useSaldoDiarioConta(mesAno, contaSelecionada && !compartilhada ? Number(contaSelecionada.id) : null, dataReferencia);
  const saldoAnterior = useMemo(() => saldoDaConta ? Math.round((saldoDaConta.saldoAbertura - saldoInicial) * 100) / 100 : saldoAntesDe(agregados, dataInicial, dataReferencia, filtroVisao),
    [saldoDaConta, saldoInicial, agregados, dataInicial, dataReferencia, filtroVisao]);
  const aberturaBase = saldoInicial + saldoAnterior;
  const saldoAnteriorPronto = !!saldoDaConta || !!agregados;
  // O Calendário usa sempre a data de pagamento e só os pagos: só lançamentos com data de pagamento entram em entradas,
  // saídas e acumulado; os em aberto aparecem à parte no vencimento.
  const soPagos = true;
  const dias = useMemo(() => calendarioDoResumo(resumoMes, ano, mes, { filtro: filtroVisao, saldoAbertura: aberturaBase, separarTransferencias, soPagos }),
    [resumoMes, ano, mes, filtroVisao, aberturaBase, separarTransferencias, soPagos]);
  const aguardandoBanco = soPagos && !!resumoMes && resumoMes.separaAbertos === false;
  // Mesmos números, no formato da conferência com planilha.
  const resumo = useMemo(() => ({
    saldoAbertura: Math.round(aberturaBase * 100) / 100,
    dias: dias.map(d => ({ data: d.data, entradas: d.entradas, saidas: d.saidas, resultado: d.saldoDia, acumulado: d.saldoAcumulado, transferencias: d.transferencias ?? 0, movimentos: [] as Movimento[] })),
  }), [dias, aberturaBase]);
  const selectedDay = diaSelecionado ? dias.find(d => d.dia === diaSelecionado) ?? null : null;
  // Lista do dia: busca só o dia aberto, com filtro no servidor.
  const { movimentos: movsDoDia, carregando: carregandoDia } = useMovimentosDoDia(selectedDay?.data ?? null, dataReferencia, resumoMes ? 1 : 0);
  const movsVisao = useMemo(() => movsDoDia.filter(m => !ehVinculoDeExtrato(m as any) && filtroVisao(m)), [movsDoDia, filtroVisao]);
  // Modo "Pagamento": a lista do dia só tem os pagos; os sem data de pagamento (vencendo neste dia) vão para "Em aberto".
  const movsDiaSelecionado = useMemo(() => (soPagos ? movsVisao.filter(m => temPagamento(m)) : movsVisao), [movsVisao, soPagos]);
  // Canceladas não pagas não são despesa em aberto: ficam fora da lista informativa (o resumo do mês já as tira).
  const movsEmAberto = useMemo(() => (soPagos ? movsVisao.filter(m => !temPagamento(m) && !foraDosTotais(m)) : []), [movsVisao, soPagos]);
  // Transferências do dia: as mesmas que o resumo do mês separou.
  const idsTransferenciaDia = useMemo(() => separarTransferencias && resumoMes ? new Set(transferenciasDoResumo(resumoMes, filtroVisao, soPagos).map(t => t.id)) : new Set<string>(), [separarTransferencias, resumoMes, filtroVisao, soPagos]);

  const ultimoConciliado = useMemo(() => ultimoDiaConciliado(dias), [dias]);
  // Sem as contas inativas que têm uma ativa de mesmo nome (os "Dinheiro" antigos por empresa → "Dinheiro" Todas).
  const contasEmpresa = useMemo(() => ordenarContasBancarias(contasDaConciliacao(contasDasTelas((bancos ?? []).filter((b: any) => contaPertenceEmpresa(b, empresaSelecionada))))), [bancos, empresaSelecionada]);
  const saldoExibido = useMemo(() => contasEmpresa
    .filter((b: any) => !contaSelecionada || b.id === contaSelecionada.id)
    .reduce((s: number, b: any) => s + saldoConciliadoDaConta(b, agregados).saldo, 0), [contasEmpresa, contaSelecionada, agregados]);
  // Resumo por conta: cada conta a partir do resumo do mês (sem percorrer lançamentos).
  const resumoPorConta = useMemo(() => contasEmpresa.filter((b: any) => !contaSelecionada || b.id === contaSelecionada.id).map((b: any) => {
    const bancoDias = calendarioDoResumo(resumoMes, ano, mes, { filtro: filtroConta(b?.nome, 'Todas', empresaSelecionada), soPagos });
    return {
      b, uc: ultimoDiaConciliado(bancoDias),
      totalE: bancoDias.reduce((s: number, d: any) => s + (d?.entradas ?? 0), 0),
      totalS: bancoDias.reduce((s: number, d: any) => s + (d?.saidas ?? 0), 0),
      diasConc: bancoDias.filter((d: any) => d?.status === 'conciliado').length,
      diasPend: bancoDias.filter((d: any) => d?.status === 'pendente' || d?.status === 'parcial').length,
    };
  }), [resumoMes, contasEmpresa, contaSelecionada, ano, mes, empresaSelecionada, soPagos]);

  // Calendar grid
  const primeiroDia = new Date(ano, mes - 1, 1).getDay();
  const offset = primeiroDia === 0 ? 6 : primeiroDia - 1; // Monday start

  // Trocar de mês (seletor no topo ou aqui) fecha o dia aberto.
  useEffect(() => { setDiaSelecionado(null); }, [mesAno]);

  const statusColor = (s: string) => {
    switch (s) {
      case 'conciliado': return 'bg-green-50 border-green-200';
      case 'parcial': return 'bg-amber-50 border-amber-200';
      case 'pendente': return 'bg-amber-50 border-amber-200';
      case 'divergente': return 'bg-red-50 border-red-200';
      case 'futuro': return 'bg-blue-50 border-blue-200';
      default: return 'bg-gray-50 border-gray-200';
    }
  };

  const statusIcon = (s: string) => {
    switch (s) {
      case 'conciliado': return <CheckCircle className="w-3 h-3 text-green-600" />;
      case 'parcial': return <Clock className="w-3 h-3 text-amber-600" />;
      case 'pendente': return <AlertTriangle className="w-3 h-3 text-amber-600" />;
      case 'divergente': return <XCircle className="w-3 h-3 text-red-600" />;
      case 'futuro': return <Info className="w-3 h-3 text-blue-600" />;
      default: return null;
    }
  };

  const statusLabel = (s: string) => {
    switch (s) {
      case 'conciliado': return 'Conciliado';
      case 'parcial': return 'Parcial';
      case 'pendente': return 'Pendente de conciliação';
      case 'divergente': return 'Divergente';
      case 'futuro': return 'Futuro';
      default: return 'Sem movimento';
    }
  };

  return (
    <div className="space-y-6">
      <IndicadorCarregamento ativo={!!carregando} texto="Carregando o mês…" />
      <AlertaPlanilhaSisgp />
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2">
            <Calendar className="w-6 h-6 text-primary" /> Calendário de Conciliação
          </h1>
          <p className="text-sm text-muted-foreground mt-1">Visão mensal do status de conciliação por dia{carregando && <span className="inline-flex items-center gap-1 ml-2"><Loader2 className="w-3.5 h-3.5 animate-spin" /> carregando o mês…</span>}</p>
        </div>
      </div>

      {/* Status message */}
      {ultimoConciliado > 0 && (
        <div className="bg-green-50 border border-green-200 rounded-lg p-3 flex items-center gap-2">
          <CheckCircle className="w-4 h-4 text-green-600 flex-shrink-0" />
          <p className="text-sm text-green-800">Conciliação em dia até <strong>{String(ultimoConciliado).padStart(2, '0')}/{String(mes).padStart(2, '0')}/{ano}</strong></p>
        </div>
      )}
      {avisosPendencia.length > 0 && <div role="status" className="border border-border rounded-lg p-3 flex items-start gap-2 bg-muted">
        <AlertTriangle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
        <div className="text-sm space-y-1">{avisosPendencia.map(p => <p key={p.empresa}><strong>{p.empresa}</strong>: {p.quantidade} pendência(s) de conciliação a partir de <strong>{formatDate(p.desde)}</strong>.</p>)}</div>
      </div>}

      <div className="bg-card rounded-xl border shadow-sm p-4 flex flex-wrap items-end gap-4">
        <label className="text-sm space-y-1 min-w-[320px]"><span>Conta para análise</span><SelectBusca value={contaSelecionada ? String(contaSelecionada.id) : 'Todos'} onChange={e => setBanco(e.target.value)} className="field"><option value="Todos">Todas as contas da empresa</option>{contasEmpresa.map((b: any) => <option key={b.id} value={String(b.id)}>{nomeContaExibicao(b)}{b.filial ? ` — ${b.filial}` : ''}</option>)}</SelectBusca></label>
        {compartilhada && <FiltroEmpresaDaConta empresa={empresaDaVisao} setEmpresa={setEmpresaDaConta} empresas={empresasFiltro} />}
        {aguardandoBanco && <div className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-500/10 px-4 py-2 text-xs text-amber-900 dark:text-amber-200" role="note">Modo "Pagamento" só com pagos: o banco ainda devolveu o resumo no formato antigo (recarregue a página). Até lá, os totais ainda incluem os lançamentos sem data de pagamento pelo vencimento.</div>}
        <div className="rounded-lg bg-muted/40 border px-4 py-2"><div className="text-xs text-muted-foreground">Saldo de abertura do mês</div><div className="font-mono font-semibold text-lg">{formatoCarga({ carregando: carregando || !saldoAnteriorPronto, erro: erroResumo })(resumo.saldoAbertura)}</div><div className="text-[11px] text-muted-foreground">{saldoAnteriorPronto ? <>saldo inicial {formatCurrency(saldoInicial)} + movimentos anteriores {formatCurrency(saldoAnterior)}</> : <span className="flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> calculando movimentos anteriores…</span>}</div></div>
        <div className="rounded-lg bg-primary/5 border border-primary/20 px-4 py-2"><div className="text-xs text-muted-foreground">Saldo das contas exibidas</div><div className="font-mono font-semibold text-lg">{v(saldoExibido)}</div></div>
        <p className="text-xs text-muted-foreground max-w-md">Selecione uma conta para visualizar apenas suas movimentações ou mantenha “Todas” para acompanhar o total do grupo {empresaSelecionada !== 'Todas' ? empresaSelecionada : 'selecionado'}.</p>
      </div>

      <div className="flex flex-col lg:flex-row gap-4">
        {/* Calendar grid */}
        <div className="flex-1">
          <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
            {/* Header */}
            <div className="grid grid-cols-7 bg-muted/50">
              {DIAS_SEMANA.map(d => <div key={d} className="text-center text-xs font-medium text-muted-foreground py-2">{d}</div>)}
            </div>
            {/* Days */}
            <div className="grid grid-cols-7">
              {Array.from({ length: offset }).map((_, i) => <div key={`e${i}`} className="border-t border-r border-border/30 min-h-[80px] md:min-h-[100px]" />)}
              {dias.map(dia => (
                <div
                  key={dia.dia}
                  onClick={() => setDiaSelecionado(dia.dia)}
                  className={`border-t border-r border-border/30 min-h-[80px] md:min-h-[100px] p-1.5 cursor-pointer transition hover:shadow-md ${statusColor(dia.status)} ${diaSelecionado === dia.dia ? 'ring-2 ring-primary' : ''}`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-sm font-semibold">{dia.dia}</span>
                    {statusIcon(dia.status)}
                  </div>
                  {dia.movimentos > 0 && (
                    <div className="space-y-0.5 text-[10px] hidden md:block">
                      <div className="text-green-700">+{formatCurrency(dia.entradas)}</div>
                      <div className="text-red-700">-{formatCurrency(dia.saidas)}</div>
                      {(dia.transferencias ?? 0) > 0 && <div className="text-slate-500" title="Transferências entre contas (fora do resultado)">⇄ {formatCurrency(dia.transferencias)}</div>}
                      <div className="font-medium">{formatCurrency(dia.saldoDia)}</div>
                      <div className="text-blue-700">Acum.: {formatCurrency(dia.saldoAcumulado)}</div>
                      <div className="text-muted-foreground">{dia.movimentos} mov.</div>
                    </div>
                  )}
                  {dia.movimentos > 0 && (
                    <div className="md:hidden text-[10px] text-muted-foreground">{dia.movimentos}m</div>
                  )}
                  {dia.emAberto && dia.emAberto.qtd > 0 && (
                    <div className="mt-0.5 text-[10px] text-muted-foreground flex items-center gap-0.5" data-em-aberto
                      title={`Em aberto (sem data de pagamento), só informativo: fora das somas e do status do dia. ${dia.emAberto.qtd} lançamento(s) · entradas ${formatCurrency(dia.emAberto.entradas)} · saídas ${formatCurrency(dia.emAberto.saidas)}`}>
                      <Clock className="w-3 h-3 shrink-0" /><span>{dia.emAberto.qtd} em aberto (informativo)</span><span className="hidden md:inline">· {formatCurrency(dia.emAberto.saidas - dia.emAberto.entradas)}</span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Legend */}
          <div className="flex items-center gap-4 mt-3 flex-wrap">
            {['conciliado', 'parcial', 'pendente', 'divergente', 'futuro', 'sem_movimento'].map(s => (
              <div key={s} className="flex items-center gap-1.5 text-xs">
                {statusIcon(s) ?? <div className="w-3 h-3 rounded-full bg-gray-200" />}
                <span className="text-muted-foreground">{statusLabel(s)}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Day detail panel */}
        {selectedDay && (
          <div className="w-full lg:w-80 bg-card rounded-xl border shadow-sm p-4 space-y-4 lg:sticky lg:top-20 h-fit">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-semibold">Dia {String(selectedDay.dia).padStart(2, '0')}/{String(mes).padStart(2, '0')}/{ano}</h3>
              <button onClick={() => setDiaSelecionado(null)} className="p-1 hover:bg-muted rounded"><XCircle className="w-4 h-4 text-muted-foreground" /></button>
            </div>
            <div className="flex items-center gap-1.5">
              {statusIcon(selectedDay.status)}
              <span className="text-sm font-medium">{statusLabel(selectedDay.status)}</span>
            </div>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between"><span className="text-muted-foreground">Entradas</span><span className="font-mono text-green-700">{formatCurrency(selectedDay.entradas)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Saídas</span><span className="font-mono text-red-700">{formatCurrency(selectedDay.saidas)}</span></div>
              {separarTransferencias && <div className="flex justify-between text-slate-600" title="Saem de uma conta e entram em outra do grupo no mesmo dia: não entram no resultado"><span>Transferências entre contas</span><span className="font-mono">{formatCurrency(selectedDay.transferencias ?? 0)}</span></div>}
              <div className="border-t border-border pt-2 flex justify-between font-medium"><span>Saldo do dia</span><span className="font-mono">{formatCurrency(selectedDay.saldoDia)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Acumulado</span><span className="font-mono">{formatCurrency(selectedDay.saldoAcumulado)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Movimentos</span><span>{selectedDay.movimentos}</span></div>
              {selectedDay.emAberto && selectedDay.emAberto.qtd > 0 && (
                <div className="border-t border-border pt-2 space-y-1 text-muted-foreground" data-painel-em-aberto>
                  <div className="font-medium flex items-center gap-1"><Clock className="w-3.5 h-3.5" /> Em aberto (informativo: fora das somas e do status)</div>
                  <div className="flex justify-between"><span>Lançamentos</span><span>{selectedDay.emAberto.qtd}</span></div>
                  <div className="flex justify-between"><span>Entradas</span><span className="font-mono">{formatCurrency(selectedDay.emAberto.entradas)}</span></div>
                  <div className="flex justify-between"><span>Saídas</span><span className="font-mono">{formatCurrency(selectedDay.emAberto.saidas)}</span></div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {selectedDay && (
        <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
          <div className="p-4 border-b flex flex-wrap items-center gap-2">
            <h3 className="font-display font-semibold">Lançamentos de {formatDate(selectedDay.data)}</h3>
            <span className="text-xs text-muted-foreground">por data de pagamento (só pagos) · {carregandoDia ? 'carregando…' : `${movsDiaSelecionado.length} lançamento(s)`}{bancoFiltroNome ? ` · ${bancoFiltroNome}` : ''}</span>
          </div>
          <div className="overflow-x-auto max-h-[420px]">
            <table className="w-full text-xs">
              <thead className="bg-muted/50 sticky top-0"><tr>
                <th className="text-left p-2">Id</th><th className="text-left p-2">Descrição</th><th className="text-left p-2">Classificação</th>
                <th className="text-right p-2">Valor</th><th className="text-left p-2">Lançamento</th><th className="text-left p-2">Vencimento</th><th className="text-left p-2">Pagamento</th>
              </tr></thead>
              <tbody>
                {movsDiaSelecionado.map((m: any) => {
                  const outraData = dataDeReferencia(m, 'lancamento') !== selectedDay.data;
                  return (
                    <tr key={m.id} className={`border-t ${outraData ? 'bg-amber-50/60' : ''}`} title={outraData ? 'Pela outra data de referência, este lançamento cai em outro dia' : undefined}>
                      <td className="p-2 font-mono">{m.id}</td>
                      <td className="p-2 max-w-[420px]"><div className="line-clamp-2" title={m.item}>{m.item || '-'}</div></td>
                      <td className="p-2">{m.classificacao || '-'}{idsTransferenciaDia.has(m.id) && <span className="ml-1 text-[10px] px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600" title="Transferência entre contas do grupo: fora do resultado do dia">⇄ entre contas</span>}</td>
                      <td className={`p-2 text-right font-mono ${sentidoDoLancamento(m) === 'entrada' ? 'text-green-700' : 'text-red-700'}`}>{formatCurrency(valorLancamento(m))}</td>
                      <td className="p-2 font-mono">{formatDate(m.dataLancamento)}</td>
                      <td className="p-2 font-mono">{formatDate(m.dataVencimento)}</td>
                      <td className="p-2 font-mono">{formatDate(m.dataPagamento)}</td>
                    </tr>
                  );
                })}
                {!carregandoDia && movsDiaSelecionado.length === 0 && <tr><td colSpan={7} className="p-4 text-center text-muted-foreground">Nenhum lançamento neste dia.</td></tr>}
              </tbody>
            </table>
          </div>
          <p className="px-4 py-2 text-[11px] text-muted-foreground border-t">Linhas em amarelo mudam de dia se a data de referência for trocada.</p>
          {soPagos && movsEmAberto.length > 0 && (
            <div className="border-t" aria-label="Em aberto (sem data de pagamento)">
              <div className="px-4 py-2 flex flex-wrap items-center gap-2 bg-muted/50">
                <h4 className="text-sm font-semibold text-muted-foreground">Em aberto (sem data de pagamento) · informativo</h4>
                <span className="text-xs text-muted-foreground">vencimento em {formatDate(selectedDay.data)} · {movsEmAberto.length} lançamento(s) · não entram em entradas, saídas nem acumulado</span>
              </div>
              <table className="w-full text-xs"><tbody>
                {movsEmAberto.map((m: any) => (
                  <tr key={m.id} className="border-t" data-em-aberto-linha>
                    <td className="p-2 font-mono">{m.id}</td>
                    <td className="p-2 max-w-[420px]"><div className="line-clamp-2" title={m.item}>{m.item || '-'}</div></td>
                    <td className="p-2">{m.classificacao || '-'}</td>
                    <td className={`p-2 text-right font-mono ${sentidoDoLancamento(m) === 'entrada' ? 'text-green-700' : 'text-red-700'}`}>{formatCurrency(valorLancamento(m))}</td>
                    <td className="p-2 font-mono">Venc. {formatDate(m.dataVencimento)}</td>
                  </tr>
                ))}
              </tbody></table>
            </div>
          )}
        </div>
      )}

      <ConferenciaPlanilha dias={resumo.dias} saldoAbertura={resumo.saldoAbertura} conta={bancoFiltroNome} ano={ano} mes={mes} referencia={dataReferencia}
        filtro={filtroVisao}  separarTransferencias={separarTransferencias} bancos={bancos ?? []} onVerDia={d => setDiaSelecionado(d)} />

      {/* Resumo por conta */}
      <div className="bg-card rounded-xl border shadow-sm p-5">
        <h3 className="font-display font-semibold mb-3">Resumo por Conta</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr className="text-muted-foreground">
                <th className="text-left py-2 px-2 font-medium">Conta</th>
                <th className="text-center py-2 px-2 font-medium">Último Conciliado</th>
                <th className="text-center py-2 px-2 font-medium">Dias Conc.</th>
                <th className="text-center py-2 px-2 font-medium">Pendentes</th>
                <th className="text-right py-2 px-2 font-medium">Entradas</th>
                <th className="text-right py-2 px-2 font-medium">Saídas</th>
              </tr>
            </thead>
            <tbody>
              {resumoPorConta.map(({ b, uc, totalE, totalS, diasConc, diasPend }) => {
                return (
                  <tr key={b?.id} className="border-t border-border/50">
                    <td className="py-2 px-2 font-medium"><div>{nomeContaExibicao(b)}</div>{b?.filial && <div className="text-xs text-muted-foreground">{b.filial}</div>}</td>
                    <td className="py-2 px-2 text-center font-mono text-xs">{uc > 0 ? `${String(uc).padStart(2, '0')}/${String(mes).padStart(2, '0')}` : '-'}</td>
                    <td className="py-2 px-2 text-center">{diasConc}</td>
                    <td className="py-2 px-2 text-center">{diasPend > 0 ? <span className="text-amber-700">{diasPend}</span> : '0'}</td>
                    <td className="py-2 px-2 text-right font-mono text-green-700">{formatCurrency(totalE)}</td>
                    <td className="py-2 px-2 text-right font-mono text-red-700">{formatCurrency(totalS)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
