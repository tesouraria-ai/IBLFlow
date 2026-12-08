'use client';
// Card "Comparativo de receitas por período" (tela Comparativo): Mês A × Mês B (competências), do dia X ao dia Y, com o
// Retorno D+1 opcional. Por empresa (ordem do Fechamento), com a mesma regra de receitas do Fechamento/Visão Geral.
import { useEffect, useMemo, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { SelectBusca } from '@/components/select-busca';
import { buscarCompetenciaLeve } from '@/lib/store';
import { useBaseAbatimento } from '@/hooks/use-base-abatimento';
import { useTiposReceita } from '@/components/resumo-por-tipo';
import { comparativoReceitasPeriodo, csvReceitasPeriodo, linhasPlanilhaReceitas, nomeMesCurto, receitasDoPeriodo, tituloComparativoReceitas, type LinhaComparativoReceitas, type LinhaReceitasPeriodo } from '@/lib/comparativo-receitas-periodo';
import { gerarXlsxFormatado, type CelulaFormatada } from '@/lib/xlsx-writer';
import { formatCurrency } from '@/lib/utils';

/** Lançamentos da competência (a mesma leitura leve e em cache do Fechamento). */
function useCompetencia(mes: string, ativo0: boolean) {
  const [estado, setEstado] = useState<{ carregando: boolean; erro?: string; movimentos: any[] }>({ carregando: true, movimentos: [] });
  useEffect(() => {
    if (!ativo0) return;
    let ativo = true;
    setEstado({ carregando: true, movimentos: [] });
    buscarCompetenciaLeve(mes).then(movimentos => { if (ativo) setEstado({ carregando: false, movimentos }); })
      .catch(() => { if (ativo) setEstado({ carregando: false, movimentos: [], erro: `Não foi possível carregar a competência ${nomeMesCurto(mes)}.` }); });
    return () => { ativo = false; };
  }, [mes, ativo0]);
  return estado;
}

const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const baixar = (nome: string, dados: BlobPart, tipo: string) => {
  const url = URL.createObjectURL(new Blob([dados], { type: tipo }));
  const a = document.createElement('a'); a.href = url; a.download = nome; a.click(); URL.revokeObjectURL(url);
};

export function ComparativoReceitasPeriodo({ mesInicialA, mesInicialB, meses }: { mesInicialA: string; mesInicialB: string; meses: string[] }) {
  const [mesA, setMesA] = useState(mesInicialA);
  const [mesB, setMesB] = useState(mesInicialB);
  const [deDia, setDeDia] = useState(1);
  const [ateDia, setAteDia] = useState(18);
  const [incluirRetorno, setIncluirRetorno] = useState(true);
  // As duas competências inteiras são uma carga grande: só são buscadas depois do "Calcular" (depois, cada troca de mês
  // ou de dia recalcula sozinha; a leitura fica em cache, a mesma do Fechamento).
  const [ativo, setAtivo] = useState(false);
  const { tipos } = useTiposReceita();
  const A = useCompetencia(mesA, ativo), B = useCompetencia(mesB, ativo);
  const baseA = useBaseAbatimento(ativo ? mesA : ''), baseB = useBaseAbatimento(ativo ? mesB : '');
  const ra = useMemo(() => receitasDoPeriodo(A.movimentos, baseA, tipos, { mes: mesA, deDia, ateDia, incluirRetorno }), [A.movimentos, baseA, tipos, mesA, deDia, ateDia, incluirRetorno]);
  const rb = useMemo(() => receitasDoPeriodo(B.movimentos, baseB, tipos, { mes: mesB, deDia, ateDia, incluirRetorno }), [B.movimentos, baseB, tipos, mesB, deDia, ateDia, incluirRetorno]);
  const comp = useMemo(() => comparativoReceitasPeriodo(ra, rb), [ra, rb]);
  const carregando = A.carregando || B.carregando;
  const opcoes = (m: string) => (meses.includes(m) ? meses : [m, ...meses]);
  const dias = Array.from({ length: 31 }, (_, i) => i + 1);
  const nomeArquivo = `comparativo_receitas_${mesA}_x_${mesB}_dias_${String(deDia).padStart(2, '0')}_a_${String(ateDia).padStart(2, '0')}${incluirRetorno ? '_com_retorno' : ''}`;
  const exportarXlsx = () => {
    const linhas = linhasPlanilhaReceitas(ra, rb);
    const cel = (v: string | number | null, i: number, ultima: boolean): CelulaFormatada => (i === 0 ? { v, e: ultima ? 'negrito' : 'texto' } : i === 6 ? (v === null ? '' : { v, e: 'normal' }) : { v, e: ultima ? 'moedaNegrito' : 'moeda' });
    const formatadas: CelulaFormatada[][] = [[{ v: linhas[0]![0], e: 'titulo' }], linhas[1]!.map(v => ({ v, e: 'cabecalho' as const })),
      ...linhas.slice(2).map((l, k, todas) => l.map((v, i) => cel(v, i, k === todas.length - 1)))];
    baixar(`${nomeArquivo}.xlsx`, gerarXlsxFormatado({ nome: 'Comparativo receitas', linhas: formatadas, larguras: [22, 16, 16, 16, 16, 18, 12], mesclas: ['A1:G1'] }), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  };
  const exportarCsv = () => baixar(`${nomeArquivo}.csv`, csvReceitasPeriodo(ra, rb), 'text/csv;charset=utf-8;');

  const celulaMes = (l: LinhaReceitasPeriodo | null, dataRetorno: string | null, negrito = false) => (
    <td className={`p-2 text-right align-top ${negrito ? 'font-semibold' : ''}`}>
      <span className="block font-mono">{formatCurrency(l?.total ?? 0)}</span>
      {!!l?.retorno && dataRetorno && <span className="block text-[11px] text-muted-foreground font-normal" data-retorno>retorno {ddmm(dataRetorno)}: {formatCurrency(l.retorno)}</span>}
    </td>
  );
  const celulaDif = (l: LinhaComparativoReceitas, negrito = false) => (
    <td className={`p-2 text-right align-top ${l.diferenca < 0 ? 'text-red-700 dark:text-red-400' : ''} ${negrito ? 'font-semibold' : ''}`} data-diferenca>
      <span className="block font-mono">{formatCurrency(l.diferenca)}</span>
      <span className="block text-[11px] font-normal">{l.pct === null ? '—' : `${l.pct.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`}</span>
    </td>
  );
  return (
    <div className="bg-card rounded-xl border shadow-sm overflow-hidden" role="region" aria-label="Comparativo de receitas por período">
      <div className="p-4 border-b flex flex-wrap items-end gap-3">
        <h3 className="font-display font-semibold w-full">Comparativo de receitas por período</h3>
        <label className="text-sm space-y-1"><span className="block">Mês A</span>
          <SelectBusca value={mesA} onChange={e => setMesA(e.target.value)} className="field min-w-[120px]" aria-label="Mês A (receitas)">{opcoes(mesA).map(m => <option key={m} value={m}>{nomeMesCurto(m)}</option>)}</SelectBusca></label>
        <label className="text-sm space-y-1"><span className="block">Mês B</span>
          <SelectBusca value={mesB} onChange={e => setMesB(e.target.value)} className="field min-w-[120px]" aria-label="Mês B (receitas)">{opcoes(mesB).map(m => <option key={m} value={m}>{nomeMesCurto(m)}</option>)}</SelectBusca></label>
        <label className="text-sm space-y-1"><span className="block">Do dia</span>
          <SelectBusca value={String(deDia)} onChange={e => { const v = Number(e.target.value); setDeDia(v); if (ateDia < v) setAteDia(v); }} className="field w-20" aria-label="Do dia">{dias.map(d => <option key={d} value={d}>{d}</option>)}</SelectBusca></label>
        <label className="text-sm space-y-1"><span className="block">Ao dia</span>
          <SelectBusca value={String(ateDia)} onChange={e => { const v = Number(e.target.value); setAteDia(v); if (deDia > v) setDeDia(v); }} className="field w-20" aria-label="Ao dia">{dias.map(d => <option key={d} value={d}>{d}</option>)}</SelectBusca></label>
        <label className="text-sm flex items-center gap-2 pb-2"><input type="checkbox" checked={incluirRetorno} onChange={e => setIncluirRetorno(e.target.checked)} /> Incluir retorno D+1</label>
        <div className="ml-auto flex gap-2">
          <button type="button" onClick={exportarXlsx} disabled={!ativo || carregando} className="text-xs px-3 py-1.5 rounded-lg border flex items-center gap-1.5 disabled:opacity-50"><Download className="w-3.5 h-3.5" /> Excel</button>
          <button type="button" onClick={exportarCsv} disabled={!ativo || carregando} className="text-xs px-3 py-1.5 rounded-lg border flex items-center gap-1.5 disabled:opacity-50"><Download className="w-3.5 h-3.5" /> CSV</button>
        </div>
        <p className="text-xs text-muted-foreground w-full" data-titulo>{tituloComparativoReceitas(ra)} · Por competência: receitas de cada competência pagas entre os dias escolhidos{incluirRetorno ? ', mais o Retorno da mesma competência pago no próximo dia útil (sábado e domingo pulados)' : ''}. Mesma regra do Fechamento (sem repasses, transferências, aportes e depósitos; Retorno abatido dos depósitos via boleto).</p>
      </div>
      {!ativo && <div className="p-4 flex items-center gap-3 text-sm">
        <button type="button" onClick={() => setAtivo(true)} className="px-4 py-2 rounded-lg bg-primary text-primary-foreground font-medium">Calcular comparativo</button>
        <span className="text-xs text-muted-foreground">Carrega as duas competências (pode levar alguns segundos).</span>
      </div>}
      {ativo && (A.erro || B.erro) && <p className="px-4 py-2 text-sm text-red-700" role="alert">{A.erro ?? B.erro}</p>}
      {ativo && <div className="overflow-x-auto">
        <table className="w-full text-sm" aria-label="Receitas por empresa no período">
          <thead className="bg-muted/50"><tr>
            <th className="text-left p-2 font-medium">Empresa</th>
            <th className="text-right p-2 font-medium">{nomeMesCurto(mesA)} <span className="block text-[11px] font-normal text-muted-foreground">{ddmm(ra.inicio)} a {ddmm(ra.fim)}</span></th>
            <th className="text-right p-2 font-medium">{nomeMesCurto(mesB)} <span className="block text-[11px] font-normal text-muted-foreground">{ddmm(rb.inicio)} a {ddmm(rb.fim)}</span></th>
            <th className="text-right p-2 font-medium">Diferença (B − A)</th>
          </tr></thead>
          <tbody>
            {carregando && <tr><td colSpan={4} className="p-4 text-center text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin inline mr-2" />carregando as competências…</td></tr>}
            {!carregando && comp.linhas.map(l => (
              <tr key={l.empresa} className="border-t" data-empresa={l.empresa}>
                <td className="p-2 align-top">{l.empresa}</td>
                {celulaMes(l.a, ra.dataRetorno)}{celulaMes(l.b, rb.dataRetorno)}{celulaDif(l)}
              </tr>
            ))}
            {!carregando && !comp.linhas.length && <tr><td colSpan={4} className="p-4 text-center text-muted-foreground">Sem receitas no período.</td></tr>}
          </tbody>
          {!carregando && <tfoot><tr className="border-t-2 bg-muted/30" data-total>
            <td className="p-2 font-semibold align-top">TOTAL</td>
            {celulaMes(comp.total.a, ra.dataRetorno, true)}{celulaMes(comp.total.b, rb.dataRetorno, true)}{celulaDif(comp.total, true)}
          </tr></tfoot>}
        </table>
      </div>}
    </div>
  );
}
