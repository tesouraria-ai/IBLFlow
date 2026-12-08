'use client';
import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle, Download, Upload, X } from 'lucide-react';
import { useMovimentosDoPeriodo } from '@/hooks/use-periodo';
import { lerTextoDeArquivo, parseCsvText, parsePdfFile, type ExtratoParseResult } from '@/lib/extrato-parser';
import { lerXlsx } from '@/lib/xlsx-parser';
import { dataDeCorte } from '@/lib/extrato-corte';
import { limitesDoMes, type DataReferencia, type ResumoDia } from '@/lib/calendar-utils';
import {
  abasDaConferencia, compararPorDia, detalheDoDia, extratoComSituacao, lancamentosDoAppParaConferir, linhasDoExtrato, parearLancamentos, rowsDoExtratoXlsx, totaisDoMes,
  type LinhaDia, type SituacaoDia,
} from '@/lib/conferencia-extrato';
import { gerarXlsx, gerarXlsxAbas } from '@/lib/xlsx-writer';
import { formatCurrency, formatDate, formatNumber, mesmaConta } from '@/lib/utils';

const COR: Record<SituacaoDia, string> = {
  Bate: 'text-green-700 dark:text-green-400', Diverge: 'text-red-700 dark:text-red-400 font-semibold',
  'Só no extrato': 'text-amber-700 dark:text-amber-300 font-semibold', 'Só no app': 'text-amber-700 dark:text-amber-300 font-semibold',
};
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
function baixar(nome: string, dados: Uint8Array<ArrayBuffer>) {
  const url = URL.createObjectURL(new Blob([dados], { type: XLSX_MIME }));
  const a = document.createElement('a'); a.href = url; a.download = nome; a.click(); URL.revokeObjectURL(url);
}

type Lido = { arquivo: string; resultado: Pick<ExtratoParseResult, 'rows' | 'dataOperacao' | 'saldoAnterior' | 'conta' | 'contaNumero'> };

/** Lê o extrato (CSV, PDF ou XLSX) no formato de linhas do parser. */
export async function lerExtratoConferencia(file: File): Promise<Lido['resultado']> {
  const ext = file.name.toLowerCase().split('.').pop();
  if (ext === 'csv') return parseCsvText(await lerTextoDeArquivo(file));
  if (ext === 'pdf') return parsePdfFile(file);
  if (ext === 'xlsx') return { rows: rowsDoExtratoXlsx(await lerXlsx(file)) };
  throw new Error('Formato não suportado: envie o extrato em CSV, PDF ou XLSX.');
}

/** Conferência de um extrato bancário do mês com o app, por dia e lançamento a lançamento. Não grava nada. */
export function ConferenciaExtrato({ dias, saldoAbertura, conta, ano, mes, referencia }: {
  dias: ResumoDia[]; saldoAbertura: number; conta?: string; ano: number; mes: number; referencia: DataReferencia;
}) {
  const mesIso = `${ano}-${String(mes).padStart(2, '0')}`;
  const mesTxt = `${String(mes).padStart(2, '0')}/${ano}`;
  const limites = limitesDoMes(ano, mes);
  const [lido, setLido] = useState<Lido | null>(null);
  const [erro, setErro] = useState('');
  const [soDivergencias, setSoDivergencias] = useState(false);
  const [diaAberto, setDiaAberto] = useState<string | null>(null);
  // Lançamentos do mês (data de pagamento) só depois de ler o extrato: para o pareamento um a um.
  const { movimentos, carregando } = useMovimentosDoPeriodo('pagamento', lido && conta ? [mesIso] : []);

  const carregar = async (file: File | null) => {
    if (!file) return;
    setErro(''); setLido(null);
    try {
      const resultado = await lerExtratoConferencia(file);
      if (!resultado.rows.length) throw new Error('Nenhuma operação encontrada no extrato.');
      setLido({ arquivo: file.name, resultado });
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível ler o extrato.'); }
  };

  const corte = lido ? dataDeCorte(lido.resultado.dataOperacao) : '';
  const linhas = useMemo(() => (lido ? linhasDoExtrato(lido.resultado.rows, { mes: mesIso, corte }) : []), [lido, mesIso, corte]);
  const foraDoMes = linhas.filter(l => l.foraDoMes);
  const informativas = linhas.filter(l => l.informativa && !l.foraDoMes);
  const aberturaExtrato = lido?.resultado.saldoAnterior ?? saldoAbertura;
  const porDia = useMemo(() => (linhas.length ? compararPorDia(linhas, dias, { ...limites, saldoAbertura: aberturaExtrato }) : []),
    [linhas, dias, limites.dataInicial, limites.dataFinal, aberturaExtrato]); // eslint-disable-line react-hooks/exhaustive-deps
  const totais = useMemo(() => totaisDoMes(porDia), [porDia]);
  const app = useMemo(() => (conta ? lancamentosDoAppParaConferir(movimentos ?? [], conta, limites) : []), [movimentos, conta, limites.dataInicial, limites.dataFinal]); // eslint-disable-line react-hooks/exhaustive-deps
  const par = useMemo(() => parearLancamentos(linhas, app), [linhas, app]);
  const divergentes = porDia.filter(d => d.situacao !== 'Bate');
  const visiveis = soDivergencias ? divergentes : porDia;
  const contaDoArquivo = lido?.resultado.contaNumero || lido?.resultado.conta;
  const outraConta = !!(conta && contaDoArquivo && !mesmaConta(contaDoArquivo, conta) && !mesmaConta(conta, contaDoArquivo));
  const nomeBase = `${(conta ?? 'conta').replace(/[^\w]+/g, '_')}_${mesIso}`;
  const dif = (v: number) => <span className={Math.abs(v) < 0.005 ? 'text-muted-foreground' : 'text-red-700 dark:text-red-400 font-semibold'}>{formatCurrency(v)}</span>;

  if (!conta) {
    return <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-900" role="note">Escolha uma conta em "Conta para análise" para conferir o extrato bancário de {mesTxt}.</div>;
  }
  return (
    <div className="space-y-4" data-conferencia-extrato>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-xs text-muted-foreground max-w-3xl">
          Conta <strong>{conta}</strong> · mês {mesTxt}. Compara o extrato original do banco com o app, dia a dia, pela data da operação
          (liquidação de cobrança pela referência D-1); linhas depois do corte são informativas e linhas de outro mês são ignoradas.
          Do lado do app: os totais do Calendário e, para o pareamento, os lançamentos pagos ou conciliados nesta conta. Nada é gravado.
          {referencia !== 'pagamento' && ' Atenção: o Calendário está por data de lançamento; para conferir com o extrato use a data de pagamento.'}
        </p>
        <label className="flex items-center gap-2 text-sm px-3 py-2 rounded-lg border cursor-pointer hover:bg-muted">
          <Upload className="w-4 h-4" /> Enviar extrato
          <input type="file" accept=".csv,.pdf,.xlsx" className="hidden" aria-label="Arquivo do extrato" onChange={e => { carregar(e.target.files?.[0] ?? null); e.target.value = ''; }} />
        </label>
      </div>
      {erro && <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-800" role="alert">{erro}</div>}
      {lido && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="bg-muted/50 rounded-lg px-3 py-1.5 flex items-center gap-2">{lido.arquivo} <button onClick={() => setLido(null)} aria-label="Remover extrato"><X className="w-3.5 h-3.5" /></button></span>
          <span className="text-muted-foreground">{formatNumber(linhas.length)} linha(s) · corte {formatDate(corte)}{lido.resultado.saldoAnterior !== undefined ? ` · saldo anterior ${formatCurrency(lido.resultado.saldoAnterior)}` : ''}{carregando ? ' · carregando lançamentos…' : ''}</span>
        </div>
      )}
      {outraConta && <p className="text-sm text-amber-700 dark:text-amber-300" role="note">O extrato parece ser da conta {contaDoArquivo}, não de {conta}. Confira a conta selecionada.</p>}
      {foraDoMes.length > 0 && <p className="text-sm text-amber-700 dark:text-amber-300" role="note" data-fora-do-mes>{foraDoMes.length} linha(s) de outro mês ignorada(s) ({formatCurrency(foraDoMes.reduce((s, l) => s + l.valor, 0))}).</p>}
      {informativas.length > 0 && <p className="text-xs text-muted-foreground">{informativas.length} linha(s) depois do corte ({formatDate(corte)}): informativas, fora do total do dia.</p>}

      {porDia.length > 0 && <>
        <div className={`rounded-lg border p-3 text-sm flex flex-wrap gap-x-6 gap-y-1 ${divergentes.length ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-green-50 border-green-200 text-green-800'}`}>
          <span className="flex items-center gap-1.5 font-medium">{divergentes.length ? <AlertTriangle className="w-4 h-4" /> : <CheckCircle className="w-4 h-4" />}{divergentes.length ? `${divergentes.length} dia(s) com diferença` : 'Todos os dias batem'}</span>
          <span>Só no extrato: {par.soExtrato.length} ({formatCurrency(par.soExtrato.reduce((s, l) => s + l.valor, 0))})</span>
          <span>Só no app: {par.soApp.length} ({formatCurrency(par.soApp.reduce((s, l) => s + l.valor, 0))})</span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={soDivergencias} onChange={e => setSoDivergencias(e.target.checked)} /> Mostrar só os dias com diferença</label>
          <button type="button" onClick={() => baixar(`conferencia_extrato_${nomeBase}.xlsx`, gerarXlsxAbas(abasDaConferencia(porDia, par)))} className="ml-auto text-xs px-3 py-1.5 rounded-lg border flex items-center gap-1.5 hover:bg-muted"><Download className="w-3.5 h-3.5" /> Exportar XLSX</button>
          <button type="button" onClick={() => baixar(`extrato_situacao_${nomeBase}.xlsx`, gerarXlsx(extratoComSituacao(linhas, par), 'Extrato'))} className="text-xs px-3 py-1.5 rounded-lg border flex items-center gap-1.5 hover:bg-muted"><Download className="w-3.5 h-3.5" /> Extrato com situação no app</button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs" aria-label="Conferência do extrato por dia">
            <thead className="bg-muted/50"><tr>
              <th className="text-left p-2">Data</th>
              <th className="text-right p-2">Entradas extrato</th><th className="text-right p-2">Entradas app</th><th className="text-right p-2">Dif.</th>
              <th className="text-right p-2">Saídas extrato</th><th className="text-right p-2">Saídas app</th><th className="text-right p-2">Dif.</th>
              <th className="text-right p-2">Resultado</th><th className="text-right p-2">Dif.</th><th className="text-right p-2">Acumulado extrato</th>
              <th className="text-left p-2">Situação</th>
            </tr></thead>
            <tbody>
              {visiveis.map((d: LinhaDia) => [
                <tr key={d.data} data-dia={d.data} data-situacao={d.situacao} className={`border-t ${d.situacao === 'Bate' ? '' : 'bg-red-50/60 dark:bg-red-500/10'}`}>
                  <td className="p-2 font-mono whitespace-nowrap">{formatDate(d.data)}{d.extrato.informativas > 0 && <span className="ml-1 text-[10px] text-muted-foreground" title="Depois do corte: fora do total">+{formatCurrency(d.extrato.informativas)} info.</span>}</td>
                  <td className="p-2 text-right font-mono">{formatCurrency(d.extrato.entradas)}</td><td className="p-2 text-right font-mono">{formatCurrency(d.app.entradas)}</td><td className="p-2 text-right font-mono">{dif(d.dif.entradas)}</td>
                  <td className="p-2 text-right font-mono">{formatCurrency(d.extrato.saidas)}</td><td className="p-2 text-right font-mono">{formatCurrency(d.app.saidas)}</td><td className="p-2 text-right font-mono">{dif(d.dif.saidas)}</td>
                  <td className="p-2 text-right font-mono">{formatCurrency(d.extrato.resultado)}</td><td className="p-2 text-right font-mono">{dif(d.dif.resultado)}</td>
                  <td className="p-2 text-right font-mono">{formatCurrency(d.extrato.acumulado)}</td>
                  <td className={`p-2 whitespace-nowrap ${COR[d.situacao]}`}>{d.situacao}
                    {d.situacao !== 'Bate' && <button type="button" onClick={() => setDiaAberto(diaAberto === d.data ? null : d.data)} className="ml-2 text-primary hover:underline font-normal" aria-expanded={diaAberto === d.data} aria-label={`Ver linhas de ${formatDate(d.data)}`}>{diaAberto === d.data ? 'ocultar' : 'ver linhas'}</button>}
                  </td>
                </tr>,
                diaAberto === d.data && <tr key={`${d.data}-detalhe`} className="bg-muted/30" data-detalhe-dia={d.data}><td colSpan={11} className="p-3"><DetalheDia data={d.data} linhas={linhas} par={par} /></td></tr>,
              ])}
              {visiveis.length === 0 && <tr><td colSpan={11} className="p-4 text-center text-green-700">Nenhuma diferença.</td></tr>}
            </tbody>
            <tfoot className="bg-muted/50 font-semibold" data-total-mes><tr>
              <td className="p-2">Total do mês</td>
              <td className="p-2 text-right font-mono">{formatCurrency(totais.extrato.entradas)}</td><td className="p-2 text-right font-mono">{formatCurrency(totais.app.entradas)}</td><td className="p-2 text-right font-mono">{dif(totais.dif.entradas)}</td>
              <td className="p-2 text-right font-mono">{formatCurrency(totais.extrato.saidas)}</td><td className="p-2 text-right font-mono">{formatCurrency(totais.app.saidas)}</td><td className="p-2 text-right font-mono">{dif(totais.dif.saidas)}</td>
              <td className="p-2 text-right font-mono">{formatCurrency(totais.extrato.resultado)}</td><td className="p-2 text-right font-mono">{dif(totais.dif.resultado)}</td><td /><td />
            </tr></tfoot>
          </table>
        </div>

        <div className="grid lg:grid-cols-2 gap-4">
          <div className="border rounded-lg overflow-hidden" data-lista="so-extrato">
            <p className="p-2 border-b text-sm font-medium">Só no extrato · {par.soExtrato.length} · {formatCurrency(par.soExtrato.reduce((s, l) => s + l.valor, 0))}</p>
            <div className="overflow-x-auto max-h-[320px]"><table className="w-full text-xs" aria-label="Só no extrato">
              <thead className="bg-muted/50 sticky top-0"><tr><th className="text-left p-2">Data</th><th className="text-left p-2">Descrição</th><th className="text-left p-2">Sentido</th><th className="text-right p-2">Valor</th></tr></thead>
              <tbody>{par.soExtrato.map(l => <tr key={l.idx} className="border-t"><td className="p-2 font-mono">{formatDate(l.data)}</td><td className="p-2 max-w-[260px] truncate" title={l.descricao}>{l.descricao}</td><td className="p-2">{l.sentido === 'entrada' ? 'Entrada' : 'Saída'}</td><td className="p-2 text-right font-mono">{formatCurrency(l.valor)}</td></tr>)}
                {par.soExtrato.length === 0 && <tr><td colSpan={4} className="p-3 text-center text-muted-foreground">Nenhuma.</td></tr>}</tbody>
            </table></div>
          </div>
          <div className="border rounded-lg overflow-hidden" data-lista="so-app">
            <p className="p-2 border-b text-sm font-medium">Só no app · {par.soApp.length} · {formatCurrency(par.soApp.reduce((s, l) => s + l.valor, 0))}</p>
            <div className="overflow-x-auto max-h-[320px]"><table className="w-full text-xs" aria-label="Só no app">
              <thead className="bg-muted/50 sticky top-0"><tr><th className="text-left p-2">Pagamento</th><th className="text-left p-2">Item</th><th className="text-left p-2">Classificação</th><th className="text-left p-2">Plano</th><th className="text-left p-2">Sentido</th><th className="text-right p-2">Valor</th><th className="text-left p-2">Status</th></tr></thead>
              <tbody>{par.soApp.map(a => <tr key={a.id} className="border-t"><td className="p-2 font-mono">{formatDate(a.data)}</td><td className="p-2 max-w-[220px] truncate" title={a.item}>{a.item}</td><td className="p-2">{a.classificacao}</td><td className="p-2">{a.plano}</td><td className="p-2">{a.sentido === 'entrada' ? 'Entrada' : 'Saída'}</td><td className="p-2 text-right font-mono">{formatCurrency(a.valor)}</td><td className="p-2">{a.status}</td></tr>)}
                {par.soApp.length === 0 && <tr><td colSpan={7} className="p-3 text-center text-muted-foreground">Nenhum.</td></tr>}</tbody>
            </table></div>
          </div>
        </div>
      </>}
    </div>
  );
}

/** Linhas que compõem o dia: do extrato (com a situação no app) e do app sem par nesse dia. */
function DetalheDia({ data, linhas, par }: { data: string; linhas: Parameters<typeof detalheDoDia>[1]; par: Parameters<typeof detalheDoDia>[2] }) {
  const d = detalheDoDia(data, linhas, par);
  const sinal = (s: 'entrada' | 'saida', v: number) => formatCurrency(s === 'entrada' ? v : -v);
  return (
    <div className="grid lg:grid-cols-2 gap-3 text-xs">
      <div>
        <p className="font-medium mb-1">Extrato em {formatDate(data)} (data da operação) · sem par no app: {formatCurrency(d.semParExtrato)}</p>
        <table className="w-full" aria-label={`Extrato de ${formatDate(data)}`}><tbody>
          {d.extrato.map(l => <tr key={l.idx} className="border-t" data-linha-extrato data-encontrado={l.encontrado ? 'sim' : 'nao'}>
            <td className="p-1 max-w-[280px] truncate" title={l.descricao}>{l.descricao}</td>
            <td className="p-1 text-right font-mono">{sinal(l.sentido, l.valor)}</td>
            <td className={`p-1 ${l.encontrado ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400 font-semibold'}`}>{l.informativa ? 'informativa' : l.encontrado ? 'Encontrado' : 'Não encontrado'}</td>
          </tr>)}
          {d.extrato.length === 0 && <tr><td className="p-1 text-muted-foreground">Nenhuma linha do extrato neste dia.</td></tr>}
        </tbody></table>
      </div>
      <div>
        <p className="font-medium mb-1">App sem par em {formatDate(data)}: {formatCurrency(d.semParApp)}</p>
        <table className="w-full" aria-label={`App sem par em ${formatDate(data)}`}><tbody>
          {d.soApp.map(a => <tr key={a.id} className="border-t"><td className="p-1 max-w-[260px] truncate" title={a.item}>{a.item}</td><td className="p-1">{a.classificacao}</td><td className="p-1 text-right font-mono">{sinal(a.sentido, a.valor)}</td></tr>)}
          {d.soApp.length === 0 && <tr><td className="p-1 text-muted-foreground">Nenhum lançamento do app sem par neste dia.</td></tr>}
        </tbody></table>
      </div>
    </div>
  );
}
