'use client';

import { useMemo, useState } from 'react';
import { useStore } from '@/lib/store';
import { formatCurrency, formatDate, movimentoPertenceEmpresa, contaPertenceEmpresa, grupoCanonico, filiaisDoGrupo } from '@/lib/utils';
import { BarChart3, Download, FileText } from 'lucide-react';

type TipoRelatorio = 'receitas' | 'despesas' | 'extrato';

export function Relatorios() {
  const { movimentos, empresas, bancos, planoDespesas, planoReceitas } = useStore();
  const hoje = new Date().toISOString().slice(0, 10);
  const [tipo, setTipo] = useState<TipoRelatorio>('extrato');
  const [dataInicial, setDataInicial] = useState(`${hoje.slice(0, 8)}01`);
  const [dataFinal, setDataFinal] = useState(hoje);
  const [empresa, setEmpresa] = useState('Todas');
  const [filial, setFilial] = useState('Todas');
  const [contaFiltro, setContaFiltro] = useState('Todas');
  const [classificacoesSelecionadas, setClassificacoesSelecionadas] = useState<string[]>([]);
  const [planosSelecionados, setPlanosSelecionados] = useState<string[]>([]);
  const [situacao, setSituacao] = useState('Todos');

  const empresasOpcoes = useMemo(() => [...new Set((empresas ?? []).map(e => grupoCanonico(e.nome) ?? e.nome))].sort(), [empresas]);
  const contasEmpresa = useMemo(() => (bancos ?? []).filter((b: any) => contaPertenceEmpresa(b, empresa)), [bancos, empresa]);
  const filiais = useMemo(() => [...new Set([...filiaisDoGrupo(empresa), ...contasEmpresa.map((b: any) => b.filial).filter(Boolean)])].sort(), [empresa, contasEmpresa]);
  const classificacoes = useMemo(() => [...new Set((movimentos ?? []).map((m: any) => m.classificacao).filter(Boolean))].sort(), [movimentos]);
  const planos = useMemo(() => {
    const catalogo = [...(planoDespesas ?? []), ...(planoReceitas ?? [])];
    const porClassificacao = classificacoesSelecionadas.length ? catalogo.filter(p => classificacoesSelecionadas.includes(p.categoria) || classificacoesSelecionadas.includes(p.codigoCategoria)) : catalogo;
    return [...new Set([...porClassificacao.map(p => p.nome), ...(movimentos ?? []).filter((m: any) => !classificacoesSelecionadas.length || classificacoesSelecionadas.includes(m.classificacao)).map((m: any) => m.planoContas)].filter(Boolean))].sort();
  }, [planoDespesas, planoReceitas, movimentos, classificacoesSelecionadas]);

  const alternar = (valor: string, lista: string[], setLista: (v: string[]) => void) => setLista(lista.includes(valor) ? lista.filter(v => v !== valor) : [...lista, valor]);
  const selecionarEmpresa = (valor: string) => { setEmpresa(valor); setFilial('Todas'); setContaFiltro('Todas'); };

  const filtrados = useMemo(() => (movimentos ?? []).filter((m: any) => {
    const data = m?.dataLancamento ?? '';
    if (!data || data < dataInicial || data > dataFinal) return false;
    const cl = (m?.classificacao ?? '').toUpperCase();
    const receita = cl.includes('RECEITA') || cl.includes('REPASSES ( C )');
    if (tipo === 'receitas' && !receita) return false;
    if (tipo === 'despesas' && receita) return false;
    if (!movimentoPertenceEmpresa(m, empresa)) return false;
    if (filial !== 'Todas' && m?.filial !== filial) return false;
    if (contaFiltro !== 'Todas' && m?.banco !== contaFiltro) return false;
    if (classificacoesSelecionadas.length && !classificacoesSelecionadas.includes(m?.classificacao)) return false;
    if (planosSelecionados.length && !planosSelecionados.includes(m?.planoContas)) return false;
    const pago = m?.status === 'conciliado' || m?.origem === 'extrato' || Boolean(m?.dataPagamento);
    if (situacao === 'Pagas' && !pago) return false;
    if (situacao === 'Em aberto' && pago) return false;
    return true;
  }), [movimentos, dataInicial, dataFinal, tipo, empresa, filial, contaFiltro, classificacoesSelecionadas, planosSelecionados, situacao]);

  const isReceita = (m: any) => { const cl = (m?.classificacao ?? '').toUpperCase(); return cl.includes('RECEITA') || cl.includes('REPASSES ( C )'); };
  const entradas = filtrados.filter(isReceita).reduce((s: number, m: any) => s + Math.abs(m?.valor ?? 0), 0);
  const saidas = filtrados.filter((m: any) => !isReceita(m)).reduce((s: number, m: any) => s + Math.abs(m?.valor ?? 0), 0);
  const csvCell = (value: unknown) => `"${String(value ?? '').replace(/[\r\n]+/g, ' ').replace(/"/g, '""')}"`;
  const csvNumber = (value: unknown) => Number(value ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const exportCSV = () => {
    const header = 'Data;Vencimento;Classificação;Plano de Contas;Descrição;Forma de Pagamento;Banco;C. de Custo;Filial;Valor;Data de Pagamento;Status\n';
    const rows = filtrados.map((m: any) => [m.dataLancamento, m.dataVencimento, m.classificacao || '-', m.planoContas || '-', m.item || '-', m.formaPagamento || '-', m.banco || '-', m.centroCusto || '-', m.filial || '-', csvNumber(Math.abs(m.valor)), m.dataPagamento || '-', m.origem === 'extrato' ? 'Executado' : m.status].map(csvCell).join(';')).join('\n');
    const blob = new Blob(['\ufeff' + header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `relatorio_${tipo}_${dataInicial}_${dataFinal}.csv`; a.click(); URL.revokeObjectURL(url);
  };

  return <div className="space-y-6">
    <div className="flex items-center justify-between flex-wrap gap-3"><div><h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2"><BarChart3 className="w-6 h-6 text-primary" /> Relatórios</h1><p className="text-sm text-muted-foreground mt-1">Filtros por empresa, conta, filial, classificação e plano de contas.</p></div><button onClick={exportCSV} className="flex items-center gap-2 bg-primary text-primary-foreground px-4 py-2 rounded-lg text-sm font-medium"><Download className="w-4 h-4" /> Exportar CSV</button></div>
    <div className="bg-card rounded-xl border shadow-sm p-5 space-y-4">
      <div className="flex gap-2 flex-wrap">{([['extrato', 'Extrato (entradas e saídas)'], ['receitas', 'Receitas'], ['despesas', 'Despesas']] as [TipoRelatorio, string][]).map(([v, l]) => <button key={v} onClick={() => setTipo(v)} className={`px-3 py-2 rounded-lg text-sm ${tipo === v ? 'bg-primary text-primary-foreground' : 'border hover:bg-muted'}`}>{l}</button>)}</div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"><label className="text-sm space-y-1"><span>Data inicial</span><input type="date" value={dataInicial} onChange={e => setDataInicial(e.target.value)} className="field" /></label><label className="text-sm space-y-1"><span>Data final</span><input type="date" value={dataFinal} onChange={e => setDataFinal(e.target.value)} className="field" /></label><label className="text-sm space-y-1"><span>Empresa</span><select value={empresa} onChange={e => selecionarEmpresa(e.target.value)} className="field"><option>Todas</option>{empresasOpcoes.map(e => <option key={e}>{e}</option>)}</select></label><label className="text-sm space-y-1"><span>Filial</span><select value={filial} onChange={e => setFilial(e.target.value)} className="field"><option>Todas</option>{filiais.map(f => <option key={f}>{f}</option>)}</select></label><label className="text-sm space-y-1 lg:col-span-2"><span>Conta ou caixa da empresa</span><select value={contaFiltro} onChange={e => setContaFiltro(e.target.value)} className="field"><option value="Todas">Todas as contas e caixas da empresa</option>{contasEmpresa.map((b: any) => <option key={b.id} value={b.nome}>{b.nome}</option>)}</select></label><label className="text-sm space-y-1"><span>Situação</span><select value={situacao} onChange={e => setSituacao(e.target.value)} className="field"><option>Todos</option><option>Pagas</option><option>Em aberto</option></select></label></div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4"><MultiSelect title="1. Classificação" options={classificacoes} selected={classificacoesSelecionadas} onToggle={v => { alternar(v, classificacoesSelecionadas, setClassificacoesSelecionadas); setPlanosSelecionados([]); }} /><MultiSelect title="2. Plano de contas" options={planos} selected={planosSelecionados} onToggle={v => alternar(v, planosSelecionados, setPlanosSelecionados)} /></div>
    </div>
    <div className="grid grid-cols-2 md:grid-cols-5 gap-3"><Metric label="Movimentos" value={String(filtrados.length)} /><Metric label="Entradas" value={formatCurrency(entradas)} color="text-green-700" /><Metric label="Saídas" value={formatCurrency(saidas)} color="text-red-700" /><Metric label="Saldo" value={formatCurrency(entradas - saidas)} color={entradas >= saidas ? 'text-green-700' : 'text-red-700'} /><Metric label="Executados" value={String(filtrados.filter((m: any) => m?.origem === 'extrato' || m?.status === 'conciliado').length)} color="text-green-700" /></div>
    <div className="bg-card rounded-xl border shadow-sm overflow-hidden"><div className="p-4 border-b flex items-center gap-2"><FileText className="w-4 h-4 text-primary" /><span className="font-medium">Resultado do relatório</span><span className="text-sm text-muted-foreground">{dataInicial} até {dataFinal}</span></div><div className="overflow-x-auto"><table className="w-full min-w-[1100px] text-sm table-fixed"><thead className="bg-muted/50"><tr><th className="text-left p-2 w-[90px]">Data</th><th className="text-left p-2 w-[260px]">Descrição</th><th className="text-left p-2">Classificação</th><th className="text-left p-2">Plano</th><th className="text-left p-2">Banco</th><th className="text-left p-2">Filial</th><th className="text-right p-2 w-[130px]">Valor</th><th className="text-center p-2 w-[100px]">Status</th></tr></thead><tbody>{filtrados.slice(0, 100).map((m: any, i: number) => { const entrada = isReceita(m); return <tr key={m.id ?? i} className="border-t border-border/50"><td className="p-2 font-mono text-xs whitespace-nowrap">{formatDate(m.dataLancamento)}</td><td className="p-2 max-w-[260px] truncate whitespace-nowrap" title={m.item || '-'}>{m.item || '-'}</td><td className="p-2 text-xs truncate whitespace-nowrap" title={m.classificacao || '-'}>{m.classificacao || '-'}</td><td className="p-2 text-xs truncate whitespace-nowrap" title={m.planoContas || '-'}>{m.planoContas || '-'}</td><td className="p-2 text-xs truncate whitespace-nowrap" title={m.banco || '-'}>{m.banco || '-'}</td><td className="p-2 text-xs truncate whitespace-nowrap" title={m.filial || '-'}>{m.filial || '-'}</td><td className={`p-2 text-right font-mono font-medium whitespace-nowrap ${entrada ? 'text-green-700' : 'text-red-700'}`}>{formatCurrency(Math.abs(m.valor))}</td><td className="p-2 text-center text-xs whitespace-nowrap">{m.origem === 'extrato' ? 'Executado' : m.status}</td></tr>; })}</tbody></table>{filtrados.length === 0 && <p className="p-8 text-center text-muted-foreground">Nenhum movimento encontrado.</p>}</div></div>
  </div>;
}

function MultiSelect({ title, options, selected, onToggle }: { title: string; options: string[]; selected: string[]; onToggle: (v: string) => void }) { return <div><div className="text-sm font-medium mb-2">{title} <span className="text-xs text-muted-foreground">(múltipla escolha)</span></div><div className="max-h-36 overflow-y-auto rounded-lg border p-2 space-y-1">{options.length ? options.map(o => <label key={o} className="flex items-center gap-2 text-xs cursor-pointer"><input type="checkbox" checked={selected.includes(o)} onChange={() => onToggle(o)} />{o}</label>) : <span className="text-xs text-muted-foreground">Selecione uma classificação primeiro.</span>}</div></div>; }
function Metric({ label, value, color = 'text-foreground' }: { label: string; value: string; color?: string }) { return <div className="bg-card rounded-lg p-4 border shadow-sm"><p className="text-xs text-muted-foreground">{label}</p><p className={`text-xl font-bold font-mono ${color}`}>{value}</p></div>; }
