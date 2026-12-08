'use client';
import { useState } from 'react';
import { toast } from 'sonner';
import { entraResumoFechamento, normalizarDescricaoResumo, sugerirDescricaoResumo } from '@/lib/fechamento-resumo';

/** Ação em lote (admin/aprovador): a mesma "Descrição no resumo" para os lançamentos selecionados que estão marcados
 *  "Entra no resumo do fechamento" (os não marcados são ignorados). */
export function DescricaoResumoEmLote({ selecionados, nomes, onAplicar }: { selecionados: any[]; nomes: string[]; onAplicar: (id: string, descricao: string) => void }) {
  const marcados = selecionados.filter(entraResumoFechamento);
  const [aberto, setAberto] = useState(false);
  const [texto, setTexto] = useState('');
  const aplicar = () => {
    const d = normalizarDescricaoResumo(texto);
    if (!d) { toast.error('Informe a descrição no resumo.'); return; }
    for (const m of marcados) onAplicar(String(m.id), d);
    toast.success(`"${d}" definida em ${marcados.length} lançamento(s) do resumo do fechamento.`);
    setAberto(false); setTexto('');
  };
  if (!aberto) return (
    <button type="button" disabled={!marcados.length} onClick={() => { setTexto(marcados[0] ? normalizarDescricaoResumo(marcados[0].descricaoResumoFechamento) || sugerirDescricaoResumo(marcados[0]) : ''); setAberto(true); }}
      className="text-sm px-3 py-1.5 rounded-lg border hover:bg-muted disabled:opacity-50" title={marcados.length ? undefined : 'Nenhum selecionado está marcado "Entra no resumo do fechamento"'} data-acao-descricao-resumo>
      Descrição no resumo{marcados.length ? ` (${marcados.length})` : ''}
    </button>
  );
  return (
    <span className="inline-flex flex-wrap items-center gap-1" data-lote-descricao-resumo>
      <input list="nomes-descricao-resumo-lote" aria-label="Descrição no resumo (em lote)" className="field py-1 text-sm uppercase w-64" value={texto} onChange={e => setTexto(e.target.value.toUpperCase())} />
      <datalist id="nomes-descricao-resumo-lote">{nomes.map(n => <option key={n} value={n} />)}</datalist>
      <button type="button" onClick={aplicar} className="text-sm px-3 py-1.5 rounded-lg border border-primary text-primary hover:bg-primary/10">Aplicar em {marcados.length}</button>
      <button type="button" onClick={() => setAberto(false)} className="text-sm px-2 py-1.5 rounded-lg hover:bg-muted">Cancelar</button>
    </span>
  );
}
