'use client';
import { useStore } from '@/lib/store';
import { calcularCalendario, ultimoDiaConciliado } from '@/lib/calendar-utils';
import { formatCurrency, formatDate, saldoAtualCalculado } from '@/lib/utils';
import { contaPertenceEmpresa } from '@/lib/utils';
import { Calendar, ChevronLeft, ChevronRight, CheckCircle, AlertTriangle, Clock, XCircle, Info } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { DiaCalendario } from '@/lib/types';

const DIAS_SEMANA = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

export function CalendarioConciliacao() {
  const { movimentos, mesAno, setMesAno, bancoSelecionado, setBanco, bancos, filialSelecionada, empresaSelecionada } = useStore();
  const [selectedDay, setSelectedDay] = useState<DiaCalendario | null>(null);
  const [ano, mes] = (mesAno ?? '2026-10').split('-').map(Number);
  const contaSelecionada = useMemo(() => {
    if (!bancoSelecionado || bancoSelecionado === 'Todos') return undefined;
    return (bancos ?? []).find((b: any) => String(b.id) === String(bancoSelecionado) && contaPertenceEmpresa(b, empresaSelecionada))
      ?? (bancos ?? []).find((b: any) => b.nome === bancoSelecionado && contaPertenceEmpresa(b, empresaSelecionada));
  }, [bancos, bancoSelecionado, empresaSelecionada]);
  const bancoFiltroNome = contaSelecionada?.nome;
  const nomeContaExibicao = (b: any) => {
    const empresa = b?.empresaNome || 'Empresa não identificada';
    const nome = String(b?.nome ?? '-').replace(/^Pagbank$/i, 'PagBank').replace(/^Indique e ganhe$/i, 'Indique e Ganhe');
    return `${empresa} — ${nome}`;
  };

  const saldoInicial = useMemo(() => {
    if (contaSelecionada) {
      const banco = contaSelecionada;
      return banco?.saldoInicial ?? 0;
    }
    return (bancos ?? []).filter((b: any) => contaPertenceEmpresa(b, empresaSelecionada)).reduce((s: number, b: any) => s + (b?.saldoInicial ?? 0), 0);
  }, [bancos, bancoSelecionado, empresaSelecionada, contaSelecionada]);

  const dias = useMemo(() => {
    return calcularCalendario(movimentos ?? [], ano, mes, saldoInicial, bancoFiltroNome, filialSelecionada, empresaSelecionada);
  }, [movimentos, ano, mes, saldoInicial, bancoFiltroNome, filialSelecionada, empresaSelecionada]);

  const ultimoConciliado = useMemo(() => ultimoDiaConciliado(dias), [dias]);
  const contasEmpresa = useMemo(() => (bancos ?? []).filter((b: any) => contaPertenceEmpresa(b, empresaSelecionada)), [bancos, empresaSelecionada]);
  const saldoExibido = useMemo(() => contasEmpresa
    .filter((b: any) => !contaSelecionada || b.id === contaSelecionada.id)
    .reduce((s: number, b: any) => s + saldoAtualCalculado(b, movimentos ?? []).saldo, 0), [contasEmpresa, contaSelecionada, movimentos]);

  // Calendar grid
  const primeiroDia = new Date(ano, mes - 1, 1).getDay();
  const offset = primeiroDia === 0 ? 6 : primeiroDia - 1; // Monday start

  const navMes = (delta: number) => {
    let m = mes + delta;
    let a = ano;
    if (m < 1) { m = 12; a--; }
    if (m > 12) { m = 1; a++; }
    setMesAno(`${a}-${String(m).padStart(2, '0')}`);
  };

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
      case 'pendente': return 'Pendente';
      case 'divergente': return 'Divergente';
      case 'futuro': return 'Futuro';
      default: return 'Sem movimento';
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2">
            <Calendar className="w-6 h-6 text-primary" /> Calendário de Conciliação
          </h1>
          <p className="text-sm text-muted-foreground mt-1">Visão mensal do status de conciliação por dia</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => navMes(-1)} className="p-2 hover:bg-muted rounded-lg"><ChevronLeft className="w-5 h-5" /></button>
          <span className="font-display font-semibold text-lg min-w-[160px] text-center">{MESES[mes - 1]} {ano}</span>
          <button onClick={() => navMes(1)} className="p-2 hover:bg-muted rounded-lg"><ChevronRight className="w-5 h-5" /></button>
        </div>
      </div>

      {/* Status message */}
      {ultimoConciliado > 0 && (
        <div className="bg-green-50 border border-green-200 rounded-lg p-3 flex items-center gap-2">
          <CheckCircle className="w-4 h-4 text-green-600 flex-shrink-0" />
          <p className="text-sm text-green-800">Conciliação em dia até <strong>{String(ultimoConciliado).padStart(2, '0')}/{String(mes).padStart(2, '0')}/{ano}</strong></p>
        </div>
      )}
      {ultimoConciliado > 0 && ultimoConciliado < new Date(ano, mes, 0).getDate() && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0" />
          <p className="text-sm text-amber-800">Existem pendências a partir de <strong>{String(ultimoConciliado + 1).padStart(2, '0')}/{String(mes).padStart(2, '0')}/{ano}</strong></p>
        </div>
      )}

      <div className="bg-card rounded-xl border shadow-sm p-4 flex flex-wrap items-end gap-4">
        <label className="text-sm space-y-1 min-w-[320px]"><span>Conta para análise</span><select value={contaSelecionada ? String(contaSelecionada.id) : 'Todos'} onChange={e => setBanco(e.target.value)} className="field"><option value="Todos">Todas as contas da empresa</option>{contasEmpresa.map((b: any) => <option key={b.id} value={String(b.id)}>{nomeContaExibicao(b)}{b.filial ? ` — ${b.filial}` : ''}</option>)}</select></label>
        <div className="rounded-lg bg-primary/5 border border-primary/20 px-4 py-2"><div className="text-xs text-muted-foreground">Saldo das contas exibidas</div><div className="font-mono font-semibold text-lg">{formatCurrency(saldoExibido)}</div></div>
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
                  onClick={() => setSelectedDay(dia)}
                  className={`border-t border-r border-border/30 min-h-[80px] md:min-h-[100px] p-1.5 cursor-pointer transition hover:shadow-md ${statusColor(dia.status)} ${selectedDay?.dia === dia.dia ? 'ring-2 ring-primary' : ''}`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-sm font-semibold">{dia.dia}</span>
                    {statusIcon(dia.status)}
                  </div>
                  {dia.movimentos > 0 && (
                    <div className="space-y-0.5 text-[10px] hidden md:block">
                      <div className="text-green-700">+{formatCurrency(dia.entradas)}</div>
                      <div className="text-red-700">-{formatCurrency(dia.saidas)}</div>
                      <div className="font-medium">{formatCurrency(dia.saldoDia)}</div>
                      <div className="text-blue-700">Acum.: {formatCurrency(dia.saldoAcumulado)}</div>
                      <div className="text-muted-foreground">{dia.movimentos} mov.</div>
                    </div>
                  )}
                  {dia.movimentos > 0 && (
                    <div className="md:hidden text-[10px] text-muted-foreground">{dia.movimentos}m</div>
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
              <button onClick={() => setSelectedDay(null)} className="p-1 hover:bg-muted rounded"><XCircle className="w-4 h-4 text-muted-foreground" /></button>
            </div>
            <div className="flex items-center gap-1.5">
              {statusIcon(selectedDay.status)}
              <span className="text-sm font-medium">{statusLabel(selectedDay.status)}</span>
            </div>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between"><span className="text-muted-foreground">Entradas</span><span className="font-mono text-green-700">{formatCurrency(selectedDay.entradas)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Saídas</span><span className="font-mono text-red-700">{formatCurrency(selectedDay.saidas)}</span></div>
              <div className="border-t border-border pt-2 flex justify-between font-medium"><span>Saldo do dia</span><span className="font-mono">{formatCurrency(selectedDay.saldoDia)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Acumulado</span><span className="font-mono">{formatCurrency(selectedDay.saldoAcumulado)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Movimentos</span><span>{selectedDay.movimentos}</span></div>
            </div>
          </div>
        )}
      </div>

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
              {contasEmpresa.filter((b: any) => !contaSelecionada || b.id === contaSelecionada.id).map((b: any) => {
                const bancoDias = calcularCalendario(
                  movimentos ?? [], ano, mes, b?.saldoInicial ?? 0, b?.nome, 'Todas', empresaSelecionada
                );
                const uc = ultimoDiaConciliado(bancoDias);
                const totalE = bancoDias.reduce((s: number, d: any) => s + (d?.entradas ?? 0), 0);
                const totalS = bancoDias.reduce((s: number, d: any) => s + (d?.saidas ?? 0), 0);
                const diasConc = bancoDias.filter((d: any) => d?.status === 'conciliado').length;
                const diasPend = bancoDias.filter((d: any) => d?.status === 'pendente' || d?.status === 'parcial').length;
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
