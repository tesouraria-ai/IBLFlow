'use client';
import { useStore } from '@/lib/store';
import { formatCurrency, formatDate, movimentoPertenceEmpresa } from '@/lib/utils';
import { NovoLancamentoDialog } from './novo-lancamento-dialog';
import { Receipt, Filter, Plus, CheckCircle, Send, Clock, Edit2, Save, X } from 'lucide-react';
import { useMemo, useState } from 'react';

function executada(m: any): boolean {
  return m?.origem === 'extrato' || Boolean(m?.dataPagamento) || m?.status === 'conciliado';
}

export function ContasPagar() {
  const { movimentos, empresaSelecionada, updateMovimento, planoDespesas } = useStore();
  const hoje = new Date().toISOString().slice(0, 10);
  const [statusFilter, setStatusFilter] = useState('Todos');
  const [searchTerm, setSearchTerm] = useState('');
  const [dataInicial, setDataInicial] = useState(`${hoje.slice(0, 8)}01`);
  const [dataFinal, setDataFinal] = useState(hoje);
  const [showForm, setShowForm] = useState(false);
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<any>({});

  const despesas = useMemo(() => (movimentos ?? []).filter((m: any) => {
    if (!m?.dataLancamento) return false;
    const cl = (m?.classificacao ?? '').toUpperCase();
    if (!cl || cl.includes('RECEITA') || cl.includes('REPASSES ( C )')) return false;
    const vencimento = m?.dataVencimento ?? '';
    if (dataInicial && vencimento < dataInicial) return false;
    if (dataFinal && vencimento > dataFinal) return false;
    if (!movimentoPertenceEmpresa(m, empresaSelecionada)) return false;
    const pago = executada(m);
    const vencido = !pago && vencimento < hoje;
    const aVencer = !pago && vencimento >= hoje;
    if (statusFilter === 'Vencidos' && !vencido) return false;
    if (statusFilter === 'A vencer' && !aVencer) return false;
    if (statusFilter === 'Pagos' && !pago) return false;
    if (statusFilter === 'Em aberto' && pago) return false;
    if (searchTerm) {
      const term = searchTerm.toLowerCase();
      const texto = `${m?.item ?? ''} ${m?.banco ?? ''} ${m?.planoContas ?? ''}`.toLowerCase();
      if (!texto.includes(term)) return false;
    }
    return true;
  }), [movimentos, empresaSelecionada, statusFilter, searchTerm, dataInicial, dataFinal, hoje]);

  const totalVencido = despesas.filter((m: any) => !executada(m) && (m?.dataVencimento ?? '') < hoje).reduce((s: number, m: any) => s + Math.abs(m?.valor ?? 0), 0);
  const totalAberto = despesas.filter((m: any) => !executada(m)).reduce((s: number, m: any) => s + Math.abs(m?.valor ?? 0), 0);
  const totalPago = despesas.filter(executada).reduce((s: number, m: any) => s + Math.abs(m?.valor ?? 0), 0);

  const iniciarEdicao = (m: any) => {
    setEditandoId(m.id);
    setEditForm({ item: m.item, classificacao: m.classificacao, planoContas: m.planoContas, formaPagamento: m.formaPagamento, banco: m.banco, centroCusto: m.centroCusto, filial: m.filial });
  };

  const salvarEdicao = (id: string) => {
    updateMovimento(id, editForm);
    setEditandoId(null);
    setEditForm({});
  };

  const cancelarEdicao = () => {
    setEditandoId(null);
    setEditForm({});
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3"><div><h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2"><Receipt className="w-6 h-6 text-primary" /> Contas a Pagar</h1><p className="text-sm text-muted-foreground mt-1">Analise vencimentos e acompanhe o que já foi enviado ao banco.</p></div><button onClick={() => setShowForm(true)} className="flex items-center gap-2 bg-primary text-primary-foreground px-4 py-2 rounded-lg text-sm font-medium hover:bg-primary/90"><Plus className="w-4 h-4" /> Novo Lançamento</button></div>
      {showForm && <NovoLancamentoDialog tipo="despesa" onClose={() => setShowForm(false)} />}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3"><MiniCard label="Vencido sem pagamento" value={formatCurrency(totalVencido)} color="text-red-700" /><MiniCard label="Em aberto" value={formatCurrency(totalAberto)} color="text-amber-700" /><MiniCard label="Pago/conciliado" value={formatCurrency(totalPago)} color="text-green-700" /><MiniCard label="Lançamentos exibidos" value={String(despesas.length)} color="text-foreground" /></div>

      <div className="bg-card rounded-xl border shadow-sm p-4 space-y-3"><div className="flex items-center gap-2"><Filter className="w-4 h-4 text-muted-foreground" /><span className="text-sm font-medium">Filtros de vencimento</span></div><div className="flex items-end gap-3 flex-wrap"><label className="text-sm space-y-1"><span>Vencimento inicial</span><input type="date" value={dataInicial} onChange={e => setDataInicial(e.target.value)} className="field" /></label><label className="text-sm space-y-1"><span>Vencimento final</span><input type="date" value={dataFinal} onChange={e => setDataFinal(e.target.value)} className="field" /></label><label className="text-sm space-y-1"><span>Status</span><select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="field"><option>Todos</option><option>Vencidos</option><option>A vencer</option><option>Pagos</option><option>Em aberto</option></select></label><input type="text" placeholder="Buscar descrição, banco ou plano..." value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className="field flex-1 min-w-[240px]" /></div><p className="text-xs text-muted-foreground">Operações originadas do extrato ou com data de pagamento não entram como vencidas. A marcação “Enviado ao banco” não confirma pagamento.</p></div>

      <div className="bg-card rounded-xl shadow-sm border border-border overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1500px] text-sm">
            <thead className="bg-muted/50">
              <tr className="text-muted-foreground">
                <th className="text-left py-2.5 px-3 font-medium">Vencimento</th>
                <th className="text-left py-2.5 px-3 font-medium min-w-[260px]">Descrição</th>
                <th className="text-left py-2.5 px-3 font-medium">Classificação</th>
                <th className="text-left py-2.5 px-3 font-medium">Plano</th>
                <th className="text-left py-2.5 px-3 font-medium">Forma de pagamento</th>
                <th className="text-left py-2.5 px-3 font-medium">Banco</th>
                <th className="text-left py-2.5 px-3 font-medium">C. de custo</th>
                <th className="text-left py-2.5 px-3 font-medium">Filial</th>
                <th className="text-right py-2.5 px-3 font-medium">Valor</th>
                <th className="text-left py-2.5 px-3 font-medium">Data de pagamento</th>
                <th className="text-center py-2.5 px-3 font-medium">Pagamento</th>
                <th className="text-center py-2.5 px-3 font-medium">Status</th>
                <th className="text-center py-2.5 px-3 font-medium">Ações</th>
              </tr>
            </thead>
            <tbody>
              {despesas.slice(0, 100).map((m: any, i: number) => {
                const pago = executada(m);
                const vencido = !pago && (m?.dataVencimento ?? '') < hoje;
                const editando = editandoId === m.id;
                return (
                  <tr key={m?.id ?? i} className="border-t border-border/50 hover:bg-muted/30">
                    <td className={`py-2.5 px-3 font-mono text-xs ${vencido ? 'text-red-700 font-medium' : ''}`}>
                      {formatDate(m?.dataVencimento)}
                    </td>
                    <td className="py-2.5 px-3 max-w-[320px]">
                      {editando ? (
                        <input
                          type="text"
                          value={editForm.item || ''}
                          onChange={e => setEditForm({...editForm, item: e.target.value})}
                          className="w-full text-xs border border-border rounded px-2 py-1"
                        />
                      ) : (
                        <span className="whitespace-pre-wrap break-words">{m?.item ?? '-'}</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-xs">
                      {editando ? (
                        <input
                          type="text"
                          value={editForm.classificacao || ''}
                          onChange={e => setEditForm({...editForm, classificacao: e.target.value})}
                          className="w-full text-xs border border-border rounded px-2 py-1"
                        />
                      ) : (
                        m?.classificacao ?? '-'
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-xs">
                      {editando ? (
                        <select
                          value={editForm.planoContas || ''}
                          onChange={e => setEditForm({...editForm, planoContas: e.target.value})}
                          className="w-full text-xs border border-border rounded px-2 py-1"
                        >
                          <option value="">Selecione</option>
                          {(planoDespesas || []).map((p: any) => (
                            <option key={`${p.codigo}-${p.nome}`} value={p.nome}>{p.codigo} - {p.nome}</option>
                          ))}
                        </select>
                      ) : (
                        m?.planoContas ?? '-'
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-xs">
                      {editando ? (
                        <input
                          type="text"
                          value={editForm.formaPagamento || ''}
                          onChange={e => setEditForm({...editForm, formaPagamento: e.target.value})}
                          className="w-full text-xs border border-border rounded px-2 py-1"
                        />
                      ) : (
                        m?.formaPagamento ?? '-'
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-xs">
                      {editando ? (
                        <input
                          type="text"
                          value={editForm.banco || ''}
                          onChange={e => setEditForm({...editForm, banco: e.target.value})}
                          className="w-full text-xs border border-border rounded px-2 py-1"
                        />
                      ) : (
                        m?.banco ?? '-'
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-xs">
                      {editando ? (
                        <input
                          type="text"
                          value={editForm.centroCusto || ''}
                          onChange={e => setEditForm({...editForm, centroCusto: e.target.value})}
                          className="w-full text-xs border border-border rounded px-2 py-1"
                        />
                      ) : (
                        m?.centroCusto ?? '-'
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-xs">
                      {editando ? (
                        <input
                          type="text"
                          value={editForm.filial || ''}
                          onChange={e => setEditForm({...editForm, filial: e.target.value})}
                          className="w-full text-xs border border-border rounded px-2 py-1"
                        />
                      ) : (
                        m?.filial ?? '-'
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-red-700">
                      {formatCurrency(m?.valor)}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-xs">{formatDate(m?.dataPagamento)}</td>
                    <td className="py-2.5 px-3 text-center">
                      <label className="inline-flex items-center gap-1.5 text-xs whitespace-nowrap cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(m?.marcadoPagamento)}
                          disabled={pago}
                          onChange={e => updateMovimento(m.id, { marcadoPagamento: e.target.checked })}
                        />
                        {m?.marcadoPagamento ? (
                          <>
                            <Send className="w-3 h-3 text-blue-600" />Enviado
                          </>
                        ) : (
                          'Marcar'
                        )}
                      </label>
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <StatusBadge pago={pago} vencido={vencido} marcado={Boolean(m?.marcadoPagamento)} />
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      {editando ? (
                        <div className="flex items-center justify-center gap-1">
                          <button
                            onClick={() => salvarEdicao(m.id)}
                            className="p-1 hover:bg-green-50 rounded text-green-700"
                            title="Salvar"
                          >
                            <Save className="w-4 h-4" />
                          </button>
                          <button
                            onClick={cancelarEdicao}
                            className="p-1 hover:bg-red-50 rounded text-red-700"
                            title="Cancelar"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => iniciarEdicao(m)}
                          className="p-1 hover:bg-blue-50 rounded text-blue-700"
                          title="Editar"
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {despesas.length === 0 && (
                <tr>
                  <td colSpan={13} className="py-8 text-center text-muted-foreground">
                    Nenhuma despesa encontrada com os filtros selecionados.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {despesas.length > 100 && (
          <div className="text-center py-3 text-sm text-muted-foreground border-t">
            Mostrando 100 de {despesas.length} lançamentos
          </div>
        )}
      </div>
    </div>
  );
}

function MiniCard({ label, value, color }: { label: string; value: string; color: string }) { return <div className="bg-card rounded-lg p-3 border border-border shadow-sm"><p className="text-xs text-muted-foreground">{label}</p><p className={`text-lg font-bold font-mono ${color}`}>{value}</p></div>; }
function StatusBadge({ pago, vencido, marcado }: { pago: boolean; vencido: boolean; marcado: boolean }) { if (pago) return <span className="text-xs px-2 py-0.5 rounded-full bg-green-50 text-green-700 inline-flex items-center gap-1"><CheckCircle className="w-3 h-3" />Pago/conciliado</span>; if (vencido) return <span className="text-xs px-2 py-0.5 rounded-full bg-red-50 text-red-700">Vencido</span>; if (marcado) return <span className="text-xs px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 inline-flex items-center gap-1"><Send className="w-3 h-3" />Enviado ao banco</span>; return <span className="text-xs px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 inline-flex items-center gap-1"><Clock className="w-3 h-3" />A vencer</span>; }
