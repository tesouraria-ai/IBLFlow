'use client';
import { useStore } from '@/lib/store';
import { formatCurrency, formatDate } from '@/lib/utils';
import { movimentoPertenceEmpresa } from '@/lib/utils';
import { GitCompareArrows, Check, X, RotateCcw, AlertCircle, ChevronsUpDown } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';

export function Conciliacao() {
  const { movimentos, mesAno, empresaSelecionada, bancoSelecionado, updateMovimento } = useStore();
  const [selectedBanco, setSelectedBanco] = useState<string | null>(null);
  const [selectedInterno, setSelectedInterno] = useState<string | null>(null);
  const [divisao, setDivisao] = useState(50);
  const [alturaLista, setAlturaLista] = useState(480);
  const arrastando = useRef(false);
  const arrastandoAltura = useRef(false);
  const inicioY = useRef(0);
  const inicioAltura = useRef(480);
  const [ano, mes] = (mesAno ?? '2026-10').split('-').map(Number);

  const filtered = useMemo(() => {
    return (movimentos ?? []).filter((m: any) => {
      if (!m?.dataLancamento) return false;
      if (!Number.isFinite(Number(m?.valor)) || Math.abs(Number(m?.valor)) === 0) return false;
      const [y, mo] = m.dataLancamento.split('-');
      if (parseInt(y) !== ano || parseInt(mo) !== mes) return false;
      return movimentoPertenceEmpresa(m, empresaSelecionada);
    });
  }, [movimentos, ano, mes, empresaSelecionada]);

  useEffect(() => {
    const mover = (e: PointerEvent) => {
      if (arrastandoAltura.current) {
        setAlturaLista(Math.min(900, Math.max(240, inicioAltura.current + e.clientY - inicioY.current)));
        return;
      }
      if (arrastando.current) {
        const area = document.getElementById('concilia-split');
        if (!area) return;
        const caixa = area.getBoundingClientRect();
        setDivisao(Math.min(75, Math.max(25, ((e.clientX - caixa.left) / caixa.width) * 100)));
      }
    };
    const parar = () => { arrastando.current = false; arrastandoAltura.current = false; };
    window.addEventListener('pointermove', mover);
    window.addEventListener('pointerup', parar);
    return () => { window.removeEventListener('pointermove', mover); window.removeEventListener('pointerup', parar); };
  }, []);

  const pendentes = filtered.filter((m: any) => m?.status === 'pendente' || m?.status === 'parcial');
  const conciliados = filtered.filter((m: any) => m?.status === 'conciliado');

  const isReceita = (m: any) => {
    const cl = (m?.classificacao ?? '').toUpperCase();
    return cl.includes('RECEITA') || cl.includes('REPASSES ( C )');
  };

  const ladoBanco = pendentes.filter((m: any) => m?.origem === 'extrato');
  const ladoInterno = pendentes.filter((m: any) => m?.origem !== 'extrato');

  const totalBanco = ladoBanco.reduce((s: number, m: any) => s + (isReceita(m) ? Math.abs(m?.valor ?? 0) : -Math.abs(m?.valor ?? 0)), 0);
  const totalInterno = ladoInterno.reduce((s: number, m: any) => s + (isReceita(m) ? Math.abs(m?.valor ?? 0) : -Math.abs(m?.valor ?? 0)), 0);

  const conciliar1para1 = () => {
    if (selectedBanco && selectedInterno) {
      updateMovimento(selectedBanco, { status: 'conciliado', conciliadoCom: selectedInterno });
      updateMovimento(selectedInterno, { status: 'conciliado', conciliadoCom: selectedBanco });
      setSelectedBanco(null);
      setSelectedInterno(null);
    }
  };

  const aprovar = (id: string) => updateMovimento(id, { status: 'conciliado' });
  const rejeitar = (id: string) => updateMovimento(id, { status: 'rejeitado' });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2">
          <GitCompareArrows className="w-6 h-6 text-primary" /> Conciliação
        </h1>
        <p className="text-sm text-muted-foreground mt-1">Compare movimentos bancários com lançamentos internos</p>
      </div>

      {/* Resumo */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-amber-50 rounded-lg p-3 border border-amber-200 shadow-sm">
          <p className="text-xs text-amber-700">Pendentes</p><p className="text-lg font-bold text-amber-700">{pendentes.length}</p>
        </div>
        <div className="bg-green-50 rounded-lg p-3 border border-green-200 shadow-sm">
          <p className="text-xs text-green-700">Conciliados</p><p className="text-lg font-bold text-green-700">{conciliados.length}</p>
        </div>
        <div className="bg-card rounded-lg p-3 border shadow-sm">
          <p className="text-xs text-muted-foreground">Total Banco</p><p className="text-sm font-bold font-mono">{formatCurrency(totalBanco)}</p>
        </div>
        <div className="bg-card rounded-lg p-3 border shadow-sm">
          <p className="text-xs text-muted-foreground">Diferença</p>
          <p className={`text-sm font-bold font-mono ${Math.abs(totalBanco - totalInterno) > 1 ? 'text-red-700' : 'text-green-700'}`}>
            {formatCurrency(totalBanco - totalInterno)}
          </p>
        </div>
      </div>

      {/* Ações */}
      <div className="flex items-center gap-3 flex-wrap">
        <button onClick={conciliar1para1} disabled={!selectedBanco || !selectedInterno}
          className="flex items-center gap-1.5 bg-primary text-primary-foreground px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50 hover:bg-primary/90 transition">
          <Check className="w-4 h-4" /> Conciliar 1:1
        </button>
        <button onClick={() => { if (selectedBanco) aprovar(selectedBanco); if (selectedInterno) aprovar(selectedInterno); }}
          disabled={!selectedBanco && !selectedInterno}
          className="flex items-center gap-1.5 border border-green-300 text-green-700 px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50 hover:bg-green-50 transition">
          <Check className="w-4 h-4" /> Aprovar
        </button>
        <button onClick={() => { if (selectedBanco) rejeitar(selectedBanco); if (selectedInterno) rejeitar(selectedInterno); }}
          disabled={!selectedBanco && !selectedInterno}
          className="flex items-center gap-1.5 border border-red-300 text-red-700 px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50 hover:bg-red-50 transition">
          <X className="w-4 h-4" /> Rejeitar
        </button>
        <span className="ml-auto text-xs text-muted-foreground">Passe o mouse na alça inferior e arraste para ajustar a altura: {alturaLista}px</span>
      </div>

      {/* Split view */}
      <div id="concilia-split" className="grid grid-cols-1 lg:grid-cols-[var(--divisao)_8px_var(--restante)] gap-0 items-stretch" style={{ '--divisao': `${divisao}%`, '--restante': `${100 - divisao}%` } as CSSProperties}>
        {/* Lado Banco */}
        <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
          <div className="bg-blue-50 px-4 py-2.5 border-b border-blue-100">
            <h3 className="text-sm font-semibold text-blue-800">Lado Banco</h3>
          </div>
          <div className="overflow-auto" style={{ height: `${alturaLista}px` }}>
            <table className="w-full text-xs">
              <thead className="bg-muted/50 sticky top-0">
                <tr><th className="text-left py-2 px-2">Data</th><th className="text-left py-2 px-2">Histórico</th><th className="text-right py-2 px-2">Valor</th><th className="text-center py-2 px-2">Status</th></tr>
              </thead>
              <tbody>
                {ladoBanco.map((m: any) => (
                  <tr key={m.id} onClick={() => setSelectedBanco(m.id)}
                    className={`border-t border-border/50 cursor-pointer transition ${selectedBanco === m.id ? 'bg-blue-50' : 'hover:bg-muted/30'}`}>
                    <td className="py-2 px-2 font-mono">{formatDate(m.dataLancamento)}</td>
                    <td className="py-2 px-2"><div className="max-w-[360px] whitespace-normal break-words line-clamp-3" title={m.item || '-'}>{m.item || '-'}</div></td>
                    <td className={`py-2 px-2 text-right font-mono ${isReceita(m) ? 'text-green-700' : 'text-red-700'}`}>{formatCurrency(m.valor)}</td>
                    <td className="py-2 px-2 text-center"><span className="px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-700 text-[10px]">Pendente</span></td>
                  </tr>
                ))}
                {ladoBanco.length === 0 && <tr><td colSpan={4} className="py-6 text-center text-muted-foreground">Nenhum movimento pendente</td></tr>}
              </tbody>
            </table>
          </div>
          <div onPointerDown={e => { e.preventDefault(); arrastandoAltura.current = true; inicioY.current = e.clientY; inicioAltura.current = alturaLista; }} className="group flex h-5 cursor-row-resize items-center justify-center border-t border-border bg-muted/30 hover:bg-red-50" title="Arraste para aumentar ou diminuir a altura">
            <ChevronsUpDown className="h-4 w-4 text-muted-foreground opacity-40 group-hover:text-red-500 group-hover:opacity-100" />
          </div>
        </div>

        <div role="separator" aria-label="Arraste para redimensionar os painéis" onPointerDown={e => { e.preventDefault(); arrastando.current = true; }} className="hidden lg:block cursor-col-resize bg-border hover:bg-primary transition-colors" title="Arraste para aumentar ou diminuir os painéis" />

        {/* Lado Interno */}
        <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
          <div className="bg-green-50 px-4 py-2.5 border-b border-green-100">
            <h3 className="text-sm font-semibold text-green-800">Lado Interno</h3>
          </div>
          <div className="overflow-auto" style={{ height: `${alturaLista}px` }}>
            <table className="w-full text-xs">
              <thead className="bg-muted/50 sticky top-0">
                <tr><th className="text-left py-2 px-2">Data</th><th className="text-left py-2 px-2">Histórico</th><th className="text-left py-2 px-2">Classificação</th><th className="text-right py-2 px-2">Valor</th></tr>
              </thead>
              <tbody>
                {ladoInterno.map((m: any) => (
                  <tr key={m.id} onClick={() => setSelectedInterno(m.id)}
                    className={`border-t border-border/50 cursor-pointer transition ${selectedInterno === m.id ? 'bg-green-50' : 'hover:bg-muted/30'}`}>
                    <td className="py-2 px-2 font-mono">{formatDate(m.dataLancamento)}</td>
                    <td className="py-2 px-2"><div className="max-w-[360px] whitespace-normal break-words line-clamp-3" title={m.item || '-'}>{m.item || '-'}</div></td>
                    <td className="py-2 px-2">{m.classificacao || '—'}</td>
                    <td className={`py-2 px-2 text-right font-mono ${isReceita(m) ? 'text-green-700' : 'text-red-700'}`}>{formatCurrency(m.valor)}</td>
                  </tr>
                ))}
                {ladoInterno.length === 0 && <tr><td colSpan={4} className="py-6 text-center text-muted-foreground">Nenhum lançamento pendente</td></tr>}
              </tbody>
            </table>
          </div>
          <div onPointerDown={e => { e.preventDefault(); arrastandoAltura.current = true; inicioY.current = e.clientY; inicioAltura.current = alturaLista; }} className="group flex h-5 cursor-row-resize items-center justify-center border-t border-border bg-muted/30 hover:bg-red-50" title="Arraste para aumentar ou diminuir a altura">
            <ChevronsUpDown className="h-4 w-4 text-muted-foreground opacity-40 group-hover:text-red-500 group-hover:opacity-100" />
          </div>
        </div>
      </div>
    </div>
  );
}
