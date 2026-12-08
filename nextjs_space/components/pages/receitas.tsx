'use client';
import { useStore } from '@/lib/store';
import { formatCurrency, formatDate, movimentoPertenceEmpresa } from '@/lib/utils';
import { NovoLancamentoDialog } from './novo-lancamento-dialog';
import { DollarSign, Filter, Plus, CheckCircle, Clock, Edit2, Save, X } from 'lucide-react';
import { useMemo, useState } from 'react';

function receitaExecutada(m: any): boolean { return m?.origem === 'extrato' || Boolean(m?.dataPagamento) || m?.status === 'conciliado'; }

export function Receitas() {
  const { movimentos, empresaSelecionada, updateMovimento, planoReceitas } = useStore();
  const hoje = new Date().toISOString().slice(0, 10);
  const [statusFilter, setStatusFilter] = useState('Todos');
  const [searchTerm, setSearchTerm] = useState('');
  const [dataInicial, setDataInicial] = useState(`${hoje.slice(0, 8)}01`);
  const [dataFinal, setDataFinal] = useState(hoje);
  const [planoFiltro, setPlanoFiltro] = useState('Todos');
  const [showForm, setShowForm] = useState(false);
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<any>({});

  const planos = useMemo(() => [...new Set((movimentos ?? []).filter((m: any) => {
    const cl = (m?.classificacao ?? '').toUpperCase();
    return cl.includes('RECEITA') || cl.includes('REPASSES ( C )');
  }).map((m: any) => m.planoContas).filter(Boolean))].sort(), [movimentos]);

  const receitas = useMemo(() => (movimentos ?? []).filter((m: any) => {
    if (!m?.dataLancamento) return false;
    const cl = (m?.classificacao ?? '').toUpperCase();
    if (!cl.includes('RECEITA') && !cl.includes('REPASSES ( C )')) return false;
    const data = m?.dataLancamento ?? '';
    if (dataInicial && data < dataInicial) return false;
    if (dataFinal && data > dataFinal) return false;
    if (!movimentoPertenceEmpresa(m, empresaSelecionada)) return false;
    if (planoFiltro !== 'Todos' && m?.planoContas !== planoFiltro) return false;
    const recebido = receitaExecutada(m);
    if (statusFilter === 'Recebidas' && !recebido) return false;
    if (statusFilter === 'Previstas' && recebido) return false;
    if (searchTerm && !(m?.item ?? '').toLowerCase().includes(searchTerm.toLowerCase())) return false;
    return true;
  }), [movimentos, empresaSelecionada, statusFilter, searchTerm, dataInicial, dataFinal, planoFiltro]);

  const recebidas = receitas.filter(receitaExecutada).reduce((s: number, m: any) => s + Math.abs(m?.valor ?? 0), 0);
  const previstas = receitas.filter((m: any) => !receitaExecutada(m)).reduce((s: number, m: any) => s + Math.abs(m?.valor ?? 0), 0);

  const iniciarEdicao = (m: any) => {
    setEditandoId(m.id);
    setEditForm({ item: m.item, classificacao: m.classificacao, planoContas: m.planoContas, filial: m.filial, banco: m.banco });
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
      <div className="flex items-center justify-between flex-wrap gap-3"><div><h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2"><DollarSign className="w-6 h-6 text-green-600" /> Receitas</h1><p className="text-sm text-muted-foreground mt-1">Operações do extrato são consideradas recebidas porque já estão na conta.</p></div><button onClick={() => setShowForm(true)} className="flex items-center gap-2 bg-primary text-primary-foreground px-4 py-2 rounded-lg text-sm font-medium hover:bg-primary/90"><Plus className="w-4 h-4" /> Nova Receita</button></div>
      {showForm && <NovoLancamentoDialog tipo="receita" onClose={() => setShowForm(false)} />}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3"><MiniCard label="Total do período" value={formatCurrency(recebidas + previstas)} color="text-foreground" /><MiniCard label="Recebidas/extrato" value={formatCurrency(recebidas)} color="text-green-700" /><MiniCard label="Previstas" value={formatCurrency(previstas)} color="text-blue-700" /><MiniCard label="Receitas exibidas" value={String(receitas.length)} color="text-foreground" /></div>
      <div className="bg-card rounded-xl border shadow-sm p-4 space-y-3"><div className="flex items-center gap-2"><Filter className="w-4 h-4 text-muted-foreground" /><span className="text-sm font-medium">Filtros de receitas</span></div><div className="flex items-end gap-3 flex-wrap"><label className="text-sm space-y-1"><span>Data inicial</span><input type="date" value={dataInicial} onChange={e => setDataInicial(e.target.value)} className="field" /></label><label className="text-sm space-y-1"><span>Data final</span><input type="date" value={dataFinal} onChange={e => setDataFinal(e.target.value)} className="field" /></label><label className="text-sm space-y-1"><span>Tipo/status</span><select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="field"><option>Todos</option><option>Recebidas</option><option>Previstas</option></select></label><label className="text-sm space-y-1"><span>Plano de contas</span><select value={planoFiltro} onChange={e => setPlanoFiltro(e.target.value)} className="field"><option>Todos</option>{planos.map(p => <option key={p}>{p}</option>)}</select></label><input type="text" placeholder="Buscar descrição..." value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className="field flex-1 min-w-[220px]" /></div></div>
      <div className="bg-card rounded-xl shadow-sm border border-border overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr className="text-muted-foreground">
                <th className="text-left py-2.5 px-3 font-medium">Data</th>
                <th className="text-left py-2.5 px-3 font-medium">Descrição</th>
                <th className="text-left py-2.5 px-3 font-medium">Classificação</th>
                <th className="text-left py-2.5 px-3 font-medium">Plano</th>
                <th className="text-left py-2.5 px-3 font-medium">Banco</th>
                <th className="text-left py-2.5 px-3 font-medium">Filial</th>
                <th className="text-right py-2.5 px-3 font-medium">Valor</th>
                <th className="text-center py-2.5 px-3 font-medium">Status</th>
                <th className="text-center py-2.5 px-3 font-medium">Ações</th>
              </tr>
            </thead>
            <tbody>
              {receitas.slice(0, 100).map((m: any, i: number) => {
                const recebido = receitaExecutada(m);
                const editando = editandoId === m.id;
                return (
                  <tr key={m?.id ?? i} className="border-t border-border/50 hover:bg-muted/30">
                    <td className="py-2.5 px-3 font-mono text-xs">{formatDate(m?.dataLancamento)}</td>
                    <td className="py-2.5 px-3 max-w-[280px]">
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
                        <select
                          value={editForm.classificacao || ''}
                          onChange={e => setEditForm({...editForm, classificacao: e.target.value})}
                          className="w-full text-xs border border-border rounded px-2 py-1"
                        >
                          <option value="">Selecione</option>
                          <option value="RECEITAS">RECEITAS</option>
                          <option value="REPASSES ( C )">REPASSES ( C )</option>
                        </select>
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
                          {(planoReceitas || []).map((p: any) => (
                            <option key={p} value={p}>{p}</option>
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
                          value={editForm.filial || ''}
                          onChange={e => setEditForm({...editForm, filial: e.target.value})}
                          className="w-full text-xs border border-border rounded px-2 py-1"
                        />
                      ) : (
                        m?.filial ?? '-'
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-green-700">{formatCurrency(m?.valor)}</td>
                    <td className="py-2.5 px-3 text-center">
                      {recebido ? (
                        <span className="text-xs px-2 py-0.5 rounded-full bg-green-50 text-green-700 inline-flex items-center gap-1">
                          <CheckCircle className="w-3 h-3" />Recebida
                        </span>
                      ) : (
                        <span className="text-xs px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />Prevista
                        </span>
                      )}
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
              {receitas.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-muted-foreground">
                    Nenhuma receita encontrada com os filtros selecionados.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {receitas.length > 100 && (
          <div className="text-center py-3 text-sm text-muted-foreground border-t">
            Mostrando 100 de {receitas.length} receitas
          </div>
        )}
      </div>
    </div>
  );
}
function MiniCard({ label, value, color }: { label: string; value: string; color: string }) { return <div className="bg-card rounded-lg p-3 border border-border shadow-sm"><p className="text-xs text-muted-foreground">{label}</p><p className={`text-lg font-bold font-mono ${color}`}>{value}</p></div>; }
