'use client';
import { useStore } from '@/lib/store';
import { formatCurrency, formatDate, saldoAtualCalculado } from '@/lib/utils';
import { contaPertenceEmpresa, movimentoPertenceEmpresa } from '@/lib/utils';
import { AlertTriangle, Clock, CalendarDays, CheckCircle2, TrendingUp, TrendingDown, ArrowRight, Activity } from 'lucide-react';
import { useMemo } from 'react';

interface Props { onNavigate: (p: string) => void; }

export function VisaoGeral({ onNavigate }: Props) {
  const { movimentos, bancos, atividades, mesAno, empresaSelecionada, updateBanco } = useStore();
  const [ano, mes] = (mesAno ?? '2026-10').split('-').map(Number);
  const hoje = '2026-10-18';

  const filtered = useMemo(() => {
    return (movimentos ?? []).filter((m: any) => {
      if (!m?.dataLancamento) return false;
      const [y, mo] = m.dataLancamento.split('-');
      if (parseInt(y) !== ano || parseInt(mo) !== mes) return false;
      return movimentoPertenceEmpresa(m, empresaSelecionada);
    });
  }, [movimentos, ano, mes, empresaSelecionada]);

  const bancosFiltrados = useMemo(
    () => (bancos ?? []).filter(b => contaPertenceEmpresa(b, empresaSelecionada)),
    [bancos, empresaSelecionada]
  );

  const stats = useMemo(() => {
    const vencidos = filtered.filter((m: any) => (m?.dataVencimento ?? '') < hoje && m?.status !== 'conciliado' && m?.origem !== 'extrato' && !m?.dataPagamento);
    const venceHoje = filtered.filter((m: any) => m?.dataVencimento === hoje);
    const proximos7 = filtered.filter((m: any) => {
      const dv = m?.dataVencimento ?? '';
      return dv > hoje && dv <= '2026-10-25';
    });
    const conciliados = filtered.filter((m: any) => m?.status === 'conciliado');
    const pendentes = filtered.filter((m: any) => m?.status === 'pendente');
    const divergentes = filtered.filter((m: any) => m?.status === 'divergente');

    const isReceita = (m: any) => {
      const cl = (m?.classificacao ?? '').toUpperCase();
      return cl.includes('RECEITA') || cl.includes('REPASSES ( C )');
    };
    const totalEntradas = filtered.filter(isReceita).reduce((s: number, m: any) => s + Math.abs(m?.valor ?? 0), 0);
    const totalSaidas = filtered.filter((m: any) => !isReceita(m) && m?.classificacao).reduce((s: number, m: any) => s + Math.abs(m?.valor ?? 0), 0);

    // Categorias de despesas
    const catMap: Record<string, { total: number; count: number }> = {};
    filtered.filter((m: any) => !isReceita(m) && m?.classificacao).forEach((m: any) => {
      const cat = m?.classificacao ?? 'Outros';
      if (!catMap[cat]) catMap[cat] = { total: 0, count: 0 };
      catMap[cat].total += Math.abs(m?.valor ?? 0);
      catMap[cat].count++;
    });
    const categorias = Object.entries(catMap).map(([nome, v]) => ({ nome, ...v })).sort((a, b) => b.total - a.total).slice(0, 10);
    const totalDesp = categorias.reduce((s, c) => s + c.total, 0);

    return {
      vencidos: { count: vencidos.length, valor: vencidos.reduce((s: number, m: any) => s + Math.abs(m?.valor ?? 0), 0) },
      venceHoje: { count: venceHoje.length, valor: venceHoje.reduce((s: number, m: any) => s + Math.abs(m?.valor ?? 0), 0) },
      proximos7: { count: proximos7.length, valor: proximos7.reduce((s: number, m: any) => s + Math.abs(m?.valor ?? 0), 0) },
      conciliacao: { pct: filtered.length ? Math.round((conciliados.length / filtered.length) * 100) : 0, pendentes: pendentes.length, divergentes: divergentes.length },
      totalEntradas,
      totalSaidas,
      categorias,
      totalDesp,
    };
  }, [filtered, hoje]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">Visão Geral</h1>
        <p className="text-sm text-muted-foreground mt-1">Acompanhe as finanças do período selecionado</p>
      </div>

      {/* Cards de resumo */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <SummaryCard
          title="Vencidos" icon={AlertTriangle} color="destructive"
          value={formatCurrency(stats.vencidos.valor)}
          subtitle={`${stats.vencidos.count} lançamentos`}
        />
        <SummaryCard
          title="Vencendo Hoje" icon={Clock} color="warning"
          value={formatCurrency(stats.venceHoje.valor)}
          subtitle={`${stats.venceHoje.count} lançamentos`}
        />
        <SummaryCard
          title="Próximos 7 dias" icon={CalendarDays} color="info"
          value={formatCurrency(stats.proximos7.valor)}
          subtitle={`${stats.proximos7.count} previstos`}
        />
        <SummaryCard
          title="Conciliação" icon={CheckCircle2}
          color={stats.conciliacao.pct >= 80 ? 'success' : stats.conciliacao.pct >= 50 ? 'warning' : 'destructive'}
          value={`${stats.conciliacao.pct}%`}
          subtitle={`${stats.conciliacao.pendentes} pendentes`}
        />
      </div>

      {/* Entradas x Saídas */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-card rounded-xl p-5 shadow-sm border border-border">
          <div className="flex items-center gap-2 mb-3">
            <TrendingUp className="w-5 h-5 text-green-600" />
            <h3 className="font-medium text-sm">Total de Entradas</h3>
          </div>
          <p className="text-2xl font-bold font-mono text-green-700">{formatCurrency(stats.totalEntradas)}</p>
        </div>
        <div className="bg-card rounded-xl p-5 shadow-sm border border-border">
          <div className="flex items-center gap-2 mb-3">
            <TrendingDown className="w-5 h-5 text-red-600" />
            <h3 className="font-medium text-sm">Total de Saídas</h3>
          </div>
          <p className="text-2xl font-bold font-mono text-red-700">{formatCurrency(stats.totalSaidas)}</p>
        </div>
      </div>

      {/* Saldo das contas */}
      <div className="bg-card rounded-xl p-5 shadow-sm border border-border">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-display font-semibold">Saldo das Contas</h3>
          <button onClick={() => onNavigate('calendario')} className="text-sm text-primary hover:underline flex items-center gap-1">
            Ver calendário <ArrowRight className="w-4 h-4" />
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-muted-foreground border-b border-border">
                <th className="text-left py-2 px-2 font-medium">Conta</th>
                <th className="text-right py-2 px-2 font-medium">Saldo atual / previsão</th>
                <th className="text-center py-2 px-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {bancosFiltrados.map((b: any) => (
                <tr key={b?.id} className="border-b border-border/50 hover:bg-muted/50 cursor-pointer" onClick={() => onNavigate('calendario')}>
                  <td className="py-2.5 px-2 font-medium">
                    <div>{b?.nome ?? '-'}</div>
                    {b?.filial && <div className="text-xs text-muted-foreground mt-0.5">{b.filial}</div>}
                    {b?.empresaNome && <div className="text-[11px] text-primary/80 mt-0.5">{b.empresaNome}</div>}
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono">
                    <label className="flex items-center justify-end gap-2 text-xs text-muted-foreground font-sans font-normal">
                      <span>Saldo atual conciliado</span>
                      <span className="w-32 rounded-md border border-border bg-muted/40 px-2 py-1 text-right font-mono text-xs text-foreground">{formatCurrency(saldoAtualCalculado(b, movimentos ?? []).saldo)}</span>
                    </label>
                    <label className="mt-1 flex items-center justify-end gap-2 text-xs text-muted-foreground font-sans font-normal">
                      <span>Depósitos</span>
                      <input
                        type="number"
                        step="0.01"
                        value={b?.depositos ?? 0}
                        onClick={event => event.stopPropagation()}
                        onChange={event => updateBanco(b.id, { depositos: Number(event.target.value) || 0 })}
                        className="w-28 rounded-md border border-border bg-white px-2 py-1 text-right font-mono text-xs text-foreground"
                        aria-label={`Depósitos previstos para ${b?.nome ?? 'conta'}`}
                      />
                    </label>
                    <div className="mt-1 text-xs text-blue-700 font-sans font-medium">Previsão: {formatCurrency(saldoAtualCalculado(b, movimentos ?? []).saldo + (b?.depositos ?? 0))}</div>
                  </td>
                  <td className="py-2.5 px-2 text-center">
                    <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-green-50 text-green-700">
                      <CheckCircle2 className="w-3 h-3" /> Ativa
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Categorias de despesas */}
      <div className="bg-card rounded-xl p-5 shadow-sm border border-border">
        <h3 className="font-display font-semibold mb-4">Principais Categorias de Despesas</h3>
        <div className="space-y-3">
          {(stats.categorias ?? []).map((cat: any, i: number) => {
            const pct = stats.totalDesp > 0 ? (cat.total / stats.totalDesp) * 100 : 0;
            return (
              <div key={i} className="space-y-1">
                <div className="flex justify-between text-sm">
                  <span className="font-medium">{cat.nome}</span>
                  <span className="text-muted-foreground">{formatCurrency(cat.total)} ({pct.toFixed(1)}%) · {cat.count} lanç.</span>
                </div>
                <div className="h-2 bg-muted rounded-full overflow-hidden">
                  <div className="h-full bg-primary/70 rounded-full transition-all" style={{ width: `${Math.min(pct, 100)}%` }} />
                </div>
              </div>
            );
          })}
          {(stats.categorias ?? []).length === 0 && <p className="text-sm text-muted-foreground">Nenhuma despesa no período</p>}
        </div>
      </div>

      {/* Atividade recente */}
      <div className="bg-card rounded-xl p-5 shadow-sm border border-border">
        <h3 className="font-display font-semibold mb-4">Atividade Recente</h3>
        <div className="space-y-3">
          {(atividades ?? []).slice(0, 5).map((a: any) => (
            <div key={a?.id} className="flex items-center gap-3 text-sm">
              <Activity className="w-4 h-4 text-muted-foreground flex-shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="font-medium truncate">{a?.descricao ?? '-'}</p>
                <p className="text-xs text-muted-foreground">{formatDate(a?.data)} · {a?.conta ?? '-'} · {a?.quantidade ?? 0} movimentos</p>
              </div>
              <span className={`text-xs px-2 py-0.5 rounded-full ${a?.status === 'Pendente' ? 'bg-amber-50 text-amber-700' : 'bg-green-50 text-green-700'}`}>
                {a?.status ?? '-'}
              </span>
            </div>
          ))}
          {(atividades ?? []).length === 0 && <p className="text-sm text-muted-foreground">Nenhuma atividade registrada</p>}
        </div>
      </div>
    </div>
  );
}

function SummaryCard({ title, icon: Icon, color, value, subtitle }: { title: string; icon: any; color: string; value: string; subtitle: string }) {
  const colorMap: Record<string, string> = {
    destructive: 'bg-red-50 text-red-700 border-red-200',
    warning: 'bg-amber-50 text-amber-700 border-amber-200',
    info: 'bg-blue-50 text-blue-700 border-blue-200',
    success: 'bg-green-50 text-green-700 border-green-200',
  };
  const iconColorMap: Record<string, string> = {
    destructive: 'text-red-600', warning: 'text-amber-600', info: 'text-blue-600', success: 'text-green-600',
  };
  return (
    <div className={`rounded-xl p-4 border shadow-sm ${colorMap[color] ?? colorMap.info}`}>
      <div className="flex items-center gap-2 mb-2">
        <Icon className={`w-5 h-5 ${iconColorMap[color] ?? ''}`} />
        <span className="text-sm font-medium">{title}</span>
      </div>
      <p className="text-xl font-bold font-mono">{value}</p>
      <p className="text-xs mt-1 opacity-75">{subtitle}</p>
    </div>
  );
}
