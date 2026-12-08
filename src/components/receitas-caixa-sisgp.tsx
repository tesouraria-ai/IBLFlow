'use client';
// Receitas do SISGP (caixa das lojas) na tela de importação: prévia por empresa (nada é gravado sem confirmação),
// gravação em lote com "Desfazer lote", e o total de cada balde fechando com as linhas lidas.
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { useStore } from '@/lib/store';
import { formatCurrency } from '@/lib/utils';
import { montarContextoSisgp, desfazerLoteSisgp } from '@/lib/sisgp-gravacao';
import { lerReceitasCaixa, planejarReceitasCaixa, BALDES_RECEITAS, ROTULOS_BALDES_RECEITAS, somaBaldesReceitas, type ExistenteReceita, type ResumoReceitasEmpresa } from '@/lib/sisgp-receitas';
import { aplicarReceitasCaixa, carregarReceitasCaixaExistentes } from '@/lib/sisgp-receitas-gravacao';
import type { XlsxSheetData } from '@/lib/xlsx-parser';

const COLUNAS: (keyof ResumoReceitasEmpresa)[] = ['lidas', ...BALDES_RECEITAS];

export function ReceitasCaixaSisgp({ abas }: { abas: XlsxSheetData[] }) {
  const bancos = useStore(s => s.bancos) ?? [];
  const leitura = useMemo(() => lerReceitasCaixa(abas.flatMap(a => a.linhas as Record<string, unknown>[])), [abas]);
  const filiais = useMemo(() => montarContextoSisgp({
    bancos: bancos as any, planos: [], catalogos: { contaPrincipal: {}, deParaNatureza: {}, escolhas: {}, escolhasBanco: {} }, movimentos: [], inicio: '',
  }).filiais, [bancos]);
  const periodo = useMemo(() => {
    const datas = leitura.map(l => l.data).filter(Boolean).sort();
    return datas.length ? { inicio: datas[0]!, fim: datas[datas.length - 1]! } : null;
  }, [leitura]);

  const [existentes, setExistentes] = useState<ExistenteReceita[] | null>(null);
  const [erro, setErro] = useState('');
  const [recarga, setRecarga] = useState(0);
  const [gravando, setGravando] = useState(false);
  const [lote, setLote] = useState<string | null>(null);

  // Só o período do arquivo, nos bancos de caixa (cada prévia recarrega, para não contar o que acabou de ser gravado).
  useEffect(() => {
    if (!periodo) { setExistentes([]); return; }
    let vivo = true;
    setExistentes(null); setErro('');
    carregarReceitasCaixaExistentes(periodo.inicio, periodo.fim)
      .then(r => { if (vivo) setExistentes(r); })
      .catch(e => { if (vivo) setErro(e instanceof Error ? e.message : 'Não foi possível ler as receitas do caixa.'); });
    return () => { vivo = false; };
  }, [periodo, recarga]);

  const previa = useMemo(() => (existentes ? planejarReceitasCaixa(leitura, { filiais, existentes }) : null), [existentes, leitura, filiais]);

  const gravar = async () => {
    if (!previa || !previa.criar.length) return;
    const valor = previa.totais.valorCriar;
    if (!window.confirm(`Gravar ${previa.criar.length} receita(s) do caixa, somando ${formatCurrency(valor)}, conciliadas com o próprio caixa? Nada além disso é alterado.`)) return;
    setGravando(true);
    try {
      const r = await aplicarReceitasCaixa(previa.criar, new Date().toISOString());
      setLote(r.criadas ? r.lote : null);
      toast.success(`Receitas gravadas: ${r.criadas} criada(s).`);
      if (r.falhas.length) toast.error(`${r.falhas.length} não gravada(s): ${r.falhas.slice(0, 3).map(f => `${f.id} (${f.motivo})`).join('; ')}`);
      setRecarga(v => v + 1);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível gravar as receitas.'); }
    finally { setGravando(false); }
  };

  const desfazer = async () => {
    if (!lote) return;
    if (!window.confirm('Desfazer o lote? Saem só as receitas criadas neste lote que continuam conciliadas com o caixa SISGP.')) return;
    setGravando(true);
    try {
      const r = await desfazerLoteSisgp(lote);
      toast.success(`Lote desfeito: ${r.removidas} removido(s).`);
      if (r.falhas.length) toast.error(`${r.falhas.length} não removido(s): ${r.falhas.slice(0, 3).map(f => `${f.id} (${f.motivo})`).join('; ')}`);
      setLote(null); setRecarga(v => v + 1);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível desfazer o lote.'); }
    finally { setGravando(false); }
  };

  if (erro) return <div role="alert" className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-800">{erro}</div>;
  if (!previa) return <div role="status" className="flex items-center gap-2 text-sm"><Loader2 className="w-4 h-4 animate-spin" /> Buscando as receitas já existentes no período…</div>;

  const empresas = Object.keys(previa.porEmpresa).sort();
  const soma = somaBaldesReceitas(previa.totais);
  const fechaTotal = soma === previa.lidas && previa.totais.lidas === previa.lidas;

  return (
    <div className="space-y-5" data-receitas-caixa-sisgp>
      <div className="bg-card rounded-xl border shadow-sm p-4 space-y-3">
        <h2 className="font-display font-semibold">Prévia das receitas do caixa SISGP</h2>
        <p className="text-sm text-muted-foreground">
          {periodo ? `Período do arquivo: ${periodo.inicio} a ${periodo.fim}.` : 'Arquivo sem datas.'} Só créditos (tipo C) de empresas do grupo. Dinheiro e depósito entram em Dinheiro e Depósitos Sistema, já conciliados com o caixa.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm" aria-label="Prévia de receitas por empresa">
            <thead className="bg-muted/50"><tr>
              <th className="text-left p-2">Empresa</th>
              {COLUNAS.map(c => <th key={c} className="text-right p-2">{c === 'lidas' ? 'Linhas lidas' : ROTULOS_BALDES_RECEITAS[c as keyof typeof ROTULOS_BALDES_RECEITAS]}</th>)}
              <th className="text-right p-2">Valor a criar</th><th className="text-right p-2">Valor ignorado</th><th className="text-left p-2">Fecha</th>
            </tr></thead>
            <tbody>
              {empresas.map(e => { const r = previa.porEmpresa[e]!; const fecha = somaBaldesReceitas(r) === r.lidas; return (
                <tr key={e} className="border-t" data-receita-empresa={e} data-fecha={fecha ? 'sim' : 'não'}>
                  <td className="p-2">{e}</td>
                  {COLUNAS.map(c => <td key={c} className="p-2 text-right font-mono">{r[c]}</td>)}
                  <td className="p-2 text-right font-mono">{formatCurrency(r.valorCriar)}</td>
                  <td className="p-2 text-right font-mono">{formatCurrency(r.valorIgnorado)}</td>
                  <td className={`p-2 ${fecha ? 'text-emerald-700' : 'text-red-700 font-medium'}`}>{fecha ? 'fecha' : 'NÃO FECHA'}</td>
                </tr>); })}
              <tr className="border-t font-medium" data-receita-totais>
                <td className="p-2">Total</td>
                {COLUNAS.map(c => <td key={c} className="p-2 text-right font-mono">{previa.totais[c]}</td>)}
                <td className="p-2 text-right font-mono">{formatCurrency(previa.totais.valorCriar)}</td>
                <td className="p-2 text-right font-mono">{formatCurrency(previa.totais.valorIgnorado)}</td>
                <td className={`p-2 ${fechaTotal ? 'text-emerald-700' : 'text-red-700 font-medium'}`}>{fechaTotal ? 'fecha' : 'NÃO FECHA'}</td>
              </tr>
            </tbody>
          </table>
        </div>
        {previa.filiaisSemCadastro > 0 && <p className="text-xs text-amber-700">{previa.filiaisSemCadastro} receita(s) com filial sem casamento no cadastro: o texto do arquivo é gravado como filial.</p>}
        <div className="flex items-center gap-2 flex-wrap">
          <button type="button" onClick={() => void gravar()} disabled={gravando || !previa.criar.length} className="bg-primary text-primary-foreground px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50 flex items-center gap-2">
            {gravando && <Loader2 className="w-4 h-4 animate-spin" />} Gravar receitas ({previa.criar.length})
          </button>
          {lote && <button type="button" onClick={() => void desfazer()} disabled={gravando} className="px-3 py-2 rounded-lg border text-sm disabled:opacity-50" data-desfazer-lote>Desfazer lote</button>}
        </div>
      </div>
    </div>
  );
}
