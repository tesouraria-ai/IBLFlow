'use client';
import { useMemo, useState } from 'react';
import { useStore } from '@/lib/store';
import { contaPertenceEmpresa, formatCurrency, grupoCanonico, saldoAtualCalculado, ordenarContasBancarias } from '@/lib/utils';
import { Landmark, CheckCircle, CheckSquare, Square } from 'lucide-react';

export function ContasBancarias() {
  const { bancos, empresas, movimentos, updateBanco } = useStore();
  const [empresasSelecionadas, setEmpresasSelecionadas] = useState<string[]>([]);
  const empresasOpcoes = useMemo(() => [...new Set((empresas ?? []).map(e => grupoCanonico(e.nome) ?? e.nome))].sort(), [empresas]);
  const todasSelecionadas = empresasSelecionadas.length === 0 || empresasSelecionadas.length === empresasOpcoes.length;
  const bancosExibidos = useMemo(() => {
    if (todasSelecionadas) return ordenarContasBancarias(bancos ?? []);
    return ordenarContasBancarias((bancos ?? []).filter(b => empresasSelecionadas.some(empresa => contaPertenceEmpresa(b, empresa))));
  }, [bancos, empresasSelecionadas, todasSelecionadas]);

  const alternarEmpresa = (empresa: string) => {
    setEmpresasSelecionadas(prev => {
      const base = prev.length === 0 ? empresasOpcoes : prev;
      return base.includes(empresa) ? base.filter(e => e !== empresa) : [...base, empresa];
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2"><Landmark className="w-6 h-6 text-primary" /> Contas Bancárias</h1>
        <p className="text-sm text-muted-foreground mt-1">Visualize e gerencie as contas das empresas selecionadas.</p>
      </div>

      <div className="bg-card rounded-xl border shadow-sm p-4 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div><h2 className="font-medium">Empresas</h2><p className="text-xs text-muted-foreground">Selecione uma ou várias empresas para exibir somente suas contas.</p></div>
          <div className="flex gap-2"><button onClick={() => setEmpresasSelecionadas([])} className="text-xs px-3 py-1.5 rounded-md border hover:bg-muted">Todas</button><button onClick={() => setEmpresasSelecionadas(empresasOpcoes)} className="text-xs px-3 py-1.5 rounded-md border hover:bg-muted">Selecionar todas</button></div>
        </div>
        <div className="flex flex-wrap gap-2">
          {empresasOpcoes.map(empresa => { const checked = todasSelecionadas || empresasSelecionadas.includes(empresa); return <button key={empresa} type="button" onClick={() => alternarEmpresa(empresa)} className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition ${checked ? 'border-primary bg-primary/10 text-primary' : 'hover:bg-muted'}`}>{checked ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4" />}{empresa}</button>; })}
        </div>
        <div className="text-xs text-muted-foreground">{todasSelecionadas ? 'Todas as empresas selecionadas' : `${empresasSelecionadas.length} empresa(s) selecionada(s)`} · {bancosExibidos.length} conta(s) exibida(s)</div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {bancosExibidos.map((b: any) => {
          const calculado = saldoAtualCalculado(b, movimentos ?? []);
          return <div key={`${b?.id}-${b?.empresaNome ?? ''}`} className="bg-card rounded-xl p-5 border border-border shadow-sm hover:shadow-md transition">
            <div className="flex items-center gap-3 mb-3"><div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center"><Landmark className="w-5 h-5 text-primary" /></div><div><h3 className="font-medium text-sm">{b?.nome ?? '-'}</h3><p className="text-xs text-muted-foreground">{b?.tipo === 'caixa' ? `Caixa · ${b?.empresaNome ?? '-'}` : (b?.filial ?? 'Conta bancária')}</p><p className="text-[11px] text-primary/80">{b?.empresaNome ?? 'Sem grupo vinculado'}</p></div></div>
            <div className="space-y-2">
              <div className="flex justify-between text-sm"><label className="text-muted-foreground">Saldo inicial</label><input type="number" step="0.01" value={b?.saldoInicial ?? 0} onChange={e => updateBanco(b.id, { saldoInicial: Number(e.target.value) || 0 })} className="w-32 rounded-md border border-border px-2 py-1 text-right font-mono text-sm" /></div>
              <div className="flex justify-between text-sm"><label className="text-muted-foreground">Saldo atual conciliado</label><span className="font-mono">{formatCurrency(calculado.saldo)}</span></div>
              <div className="flex justify-between items-center text-sm"><label className="text-muted-foreground">Depósitos</label><input type="number" step="0.01" value={b?.depositos ?? 0} onChange={e => updateBanco(b.id, { depositos: Number(e.target.value) || 0 })} className="w-32 rounded-md border border-border px-2 py-1 text-right font-mono text-sm" /></div>
              <div className="flex justify-between text-sm border-t pt-2"><span className="text-muted-foreground">Previsão</span><span className="font-mono font-medium text-blue-700">{formatCurrency(calculado.saldo + (b?.depositos ?? 0))}</span></div>
              <div className="flex items-center gap-1.5 text-xs"><CheckCircle className="w-3 h-3 text-green-600" /><span className="text-green-700">Conta ativa</span></div>
            </div>
          </div>;
        })}
      </div>
      {bancosExibidos.length === 0 && <div className="bg-card rounded-xl border p-8 text-center text-sm text-muted-foreground">Nenhuma conta encontrada para as empresas selecionadas.</div>}
    </div>
  );
}
