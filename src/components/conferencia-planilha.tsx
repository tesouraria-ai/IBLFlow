'use client';
import { SelectBusca } from '@/components/select-busca';
import { useMovimentosDoPeriodo } from '@/hooks/use-periodo';
import { useMemo, useState } from 'react';
import { ClipboardCheck, Upload, X, AlertTriangle, CheckCircle } from 'lucide-react';
import { conferirComPlanilha, dataDeReferencia, limitesDoMes, resumoDiario, type DataReferencia, type LinhaReferencia, type ResumoDia } from '@/lib/calendar-utils';
import { lerXlsx, textoNormalizado, valorDataExcel, type XlsxSheetData } from '@/lib/xlsx-parser';
import { numeroComSinal } from '@/lib/importacao';
import { CAMPOS, converterPlanilha, criarCasadorDeBancos, mapearCabecalhos } from '@/lib/importacao-planilha';
import { formatCurrency, formatDate, formatNumber } from '@/lib/utils';
import { compararLancamentos, csvDivergencias } from '@/lib/comparar-lancamentos';
import { ConferenciaExtrato } from '@/components/conferencia-extrato';
import type { ContaBancaria, Movimento } from '@/lib/types';

// Formato "resumo por dia": nomes aceitos (comparados sem acento/maiúsculas, sem adivinhar por semelhança).
// Inclui os nomes da aba de saldos por dia (FC_dia): Receita, Despesa, Saldo. Coluna Banco/Conta é opcional.
const ALIASES = {
  data: ['Data', 'Dia'],
  entradas: ['Entradas', 'Entrada', 'Créditos', 'Crédito', 'Receita', 'Receitas'],
  saidas: ['Saídas', 'Saída', 'Débitos', 'Débito', 'Despesa', 'Despesas'],
  resultado: ['Resultado do dia', 'Resultado', 'Saldo do dia'],
  acumulado: ['Acumulado', 'Saldo acumulado', 'Saldo', 'Saldo final'],
};
const ALIAS_BANCO = ['Banco', 'Conta'];

/** Lê o arquivo como texto: UTF-8; se vier com caracteres inválidos (CSV salvo pelo Excel), usa Windows-1252. */
function lerTextoArquivo(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onerror = () => reject(new Error('Não foi possível ler o arquivo.'));
    leitor.onload = () => {
      const bytes = new Uint8Array(leitor.result as ArrayBuffer);
      const utf8 = new TextDecoder('utf-8').decode(bytes);
      resolve(utf8.includes('�') ? new TextDecoder('windows-1252').decode(bytes) : utf8);
    };
    leitor.readAsArrayBuffer(file);
  });
}

/** CSV simples (separador ; ou ,) no mesmo formato de aba do leitor de XLSX. */
export function lerCsv(texto: string, nome = 'CSV'): XlsxSheetData {
  const linhas = texto.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim());
  if (!linhas.length) return { nome, cabecalhos: [], linhas: [] };
  const sep = (linhas[0].match(/;/g)?.length ?? 0) >= (linhas[0].match(/,/g)?.length ?? 0) ? ';' : ',';
  const partir = (l: string) => l.split(sep).map(c => c.trim().replace(/^"|"$/g, ''));
  const cabecalhos = partir(linhas[0]);
  return { nome, cabecalhos, linhas: linhas.slice(1).map((l, i) => ({ ...Object.fromEntries(partir(l).map((v, j) => [cabecalhos[j] ?? `Coluna ${j + 1}`, v])), __LINHA: i + 2 })) };
}

function colunaPorNome(cabecalhos: string[], nomes: string[]): string | undefined {
  const chaves = new Set(nomes.map(n => textoNormalizado(n)));
  return cabecalhos.find(c => chaves.has(textoNormalizado(c)));
}

/** Formato "resumo por dia" (Data, Entradas, Saídas, Resultado do dia, Acumulado). Só aceita colunas com esses nomes. */
export function lerReferencia(linhas: Record<string, unknown>[], cabecalhos = Object.keys(linhas[0] ?? {})): LinhaReferencia[] {
  const col = Object.fromEntries(Object.entries(ALIASES).map(([k, nomes]) => [k, colunaPorNome(cabecalhos, nomes)])) as Record<keyof typeof ALIASES, string | undefined>;
  if (!col.data || !(col.entradas || col.saidas || col.resultado || col.acumulado)) return [];
  const out: LinhaReferencia[] = [];
  for (const l of linhas) {
    const data = valorDataExcel(l[col.data]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) continue;
    const campo = (k: keyof typeof ALIASES) => { const c = col[k]; const v = c ? l[c] : ''; return v === '' || v === undefined ? undefined : numeroComSinal(v); };
    const entradas = campo('entradas');
    const saidas = campo('saidas');
    const colBanco = colunaPorNome(cabecalhos, ALIAS_BANCO);
    out.push({
      data, entradas: entradas === undefined ? undefined : Math.abs(entradas), saidas: saidas === undefined ? undefined : Math.abs(saidas),
      resultado: campo('resultado'), acumulado: campo('acumulado'), ...(colBanco ? { banco: String(l[colBanco] ?? '').trim() } : {}),
    } as LinhaReferencia);
  }
  return out;
}

export type PlanilhaLida =
  | { formato: 'programacao'; nome: string; movimentos: Movimento[]; descartadas: number; colunas: string[] }
  | { formato: 'resumo'; nome: string; linhas: (LinhaReferencia & { banco?: string })[]; colunas: string[] }
  | { formato: null; nome?: string; colunas: string[] };

/** Todas as fontes de conferência do arquivo: abas da Programação (juntas) e cada aba de resumo por dia (ex.: FC_dia). */
export function lerFontesConferencia(abas: XlsxSheetData[], bancos: ContaBancaria[]): PlanilhaLida[] {
  const fontes: PlanilhaLida[] = [];
  const programacao = abas.filter(a => mapearCabecalhos(a.cabecalhos).mapa);
  if (programacao.length) {
    const r = converterPlanilha(programacao, { lote: 'CONFERENCIA', casarBanco: criarCasadorDeBancos(bancos, true) });
    fontes.push({ formato: 'programacao', nome: `Programação (${programacao.map(a => a.nome).join(', ')})`, movimentos: r.convertidas.map(c => c.movimento), descartadas: r.descartadas.length, colunas: Object.values(CAMPOS) });
  }
  for (const a of abas) {
    if (programacao.includes(a)) continue;
    const linhas = lerReferencia(a.linhas, a.cabecalhos);
    if (linhas.length) fontes.push({ formato: 'resumo', nome: `Saldos por dia (${a.nome})`, linhas, colunas: [...Object.values(ALIASES), ALIAS_BANCO].map(n => colunaPorNome(a.cabecalhos, n)).filter(Boolean) as string[] });
  }
  return fontes;
}

/** Fonte preferida (Programação, senão a primeira aba de resumo). Sem nenhuma, devolve as colunas encontradas. */
export function lerPlanilhaConferencia(abas: XlsxSheetData[], bancos: ContaBancaria[]): PlanilhaLida {
  return lerFontesConferencia(abas, bancos)[0] ?? { formato: null, colunas: [...new Set(abas.flatMap(a => a.cabecalhos))] };
}

/** Resumo diário da planilha no mesmo critério do app (conta/visão, data de referência, transferências). */
export function referenciaDaPlanilha(lida: PlanilhaLida, opcoes: {
  ano: number; mes: number; saldoAbertura: number; referencia: DataReferencia; filtro: (m: Movimento) => boolean; separarTransferencias: boolean;
}): LinhaReferencia[] {
  const { dataInicial, dataFinal } = limitesDoMes(opcoes.ano, opcoes.mes);
  if (lida.formato === 'resumo') {
    const doMes = lida.linhas.filter(l => l.data >= dataInicial && l.data <= dataFinal);
    if (!doMes.some(l => l.banco)) return doMes; // sem coluna Banco: a aba é da conta/visão selecionada
    // Com coluna Banco: soma por dia só as contas da visão (mesma regra de conta do calendário).
    const porDia = new Map<string, LinhaReferencia>();
    for (const l of doMes) {
      if (!opcoes.filtro({ banco: l.banco } as Movimento)) continue;
      const atual = porDia.get(l.data) ?? { data: l.data };
      for (const k of ['entradas', 'saidas', 'resultado', 'acumulado'] as const) {
        if (l[k] !== undefined) atual[k] = Math.round(((atual[k] ?? 0) + (l[k] as number)) * 100) / 100;
      }
      porDia.set(l.data, atual);
    }
    return [...porDia.values()];
  }
  if (lida.formato !== 'programacao') return [];
  // O acumulado da planilha parte do mesmo saldo de abertura do app (a Programação não traz saldo).
  const { dias } = resumoDiario(lida.movimentos, {
    dataInicial, dataFinal, saldoInicial: opcoes.saldoAbertura, referencia: opcoes.referencia, separarTransferencias: opcoes.separarTransferencias,
    filtro: m => opcoes.filtro(m) && dataDeReferencia(m, opcoes.referencia) >= dataInicial,
  });
  return dias.map(d => ({ data: d.data, entradas: d.entradas, saidas: d.saidas, resultado: d.resultado, acumulado: d.acumulado, transferencias: d.transferencias, movimentos: d.movimentos.length } as LinhaReferencia));
}

type Props = {
  dias: ResumoDia[]; saldoAbertura: number; conta?: string; ano: number; mes: number; referencia: DataReferencia;
  filtro: (m: Movimento) => boolean; separarTransferencias: boolean; bancos: ContaBancaria[]; onVerDia: (dia: number) => void;
  movimentosApp?: Movimento[]; // para a comparação linha a linha
};

function baixarCsv(nome: string, conteudo: string) {
  const url = URL.createObjectURL(new Blob([conteudo], { type: 'text/csv;charset=utf-8;' }));
  const a = document.createElement('a'); a.href = url; a.download = nome; a.click(); URL.revokeObjectURL(url);
}

/** Conferência: importa a planilha (Programação ou resumo por dia) e mostra as diferenças por dia da conta/visão do calendário. */
export function ConferenciaPlanilha(props: Props) {
  // Duas opções: a planilha (formato de sempre) ou um extrato bancário do mês (nova).
  const [modo, setModo] = useState<'planilha' | 'extrato'>('planilha');
  const seletor = (
    <div className="flex border border-border rounded-lg overflow-hidden text-sm w-fit" role="group" aria-label="O que conferir">
      <button type="button" onClick={() => setModo('planilha')} aria-pressed={modo === 'planilha'} className={`px-3 py-1.5 ${modo === 'planilha' ? 'bg-primary text-primary-foreground' : 'bg-card'}`}>Planilha</button>
      <button type="button" onClick={() => setModo('extrato')} aria-pressed={modo === 'extrato'} className={`px-3 py-1.5 ${modo === 'extrato' ? 'bg-primary text-primary-foreground' : 'bg-card'}`}>Extrato bancário</button>
    </div>
  );
  if (modo === 'extrato') {
    return (
      <div className="bg-card rounded-xl border shadow-sm p-5 space-y-4">
        <h3 className="font-display font-semibold flex items-center gap-2"><ClipboardCheck className="w-5 h-5 text-primary" /> Conferência com extrato bancário</h3>
        {seletor}
        <ConferenciaExtrato dias={props.dias} saldoAbertura={props.saldoAbertura} conta={props.conta} ano={props.ano} mes={props.mes} referencia={props.referencia} />
      </div>
    );
  }
  return <ConferenciaComPlanilha {...props} seletor={seletor} />;
}

function ConferenciaComPlanilha({ dias, saldoAbertura, conta, ano, mes, referencia, filtro, separarTransferencias, bancos, onVerDia, movimentosApp = [], seletor }: Props & { seletor: React.ReactNode }) {
  const [arquivo, setArquivo] = useState('');
  const [fontes, setFontes] = useState<PlanilhaLida[] | null>(null);
  const [fonteIdx, setFonteIdx] = useState(0);
  const [colunasArquivo, setColunasArquivo] = useState<string[]>([]);
  const lida: PlanilhaLida | null = fontes ? (fontes[fonteIdx] ?? { formato: null, colunas: colunasArquivo }) : null;
  const setLida = (v: null) => { setFontes(v); setFonteIdx(0); };
  // Lançamentos do mês para a comparação linha a linha: só são buscados quando há uma Programação lida.
  const precisaDoMes = lida?.formato === 'programacao' && !movimentosApp.length;
  const { movimentos: movimentosDoMes } = useMovimentosDoPeriodo(referencia, precisaDoMes ? [`${ano}-${String(mes).padStart(2, '0')}`] : []);
  const lancamentosApp = movimentosApp.length ? movimentosApp : movimentosDoMes;
  const [erro, setErro] = useState('');
  const [soDiferencas, setSoDiferencas] = useState(true);

  const carregar = async (file: File | null) => {
    if (!file) return;
    setErro(''); setArquivo(file.name); setLida(null);
    try {
      const abas = /\.csv$/i.test(file.name) ? [lerCsv(await lerTextoArquivo(file), file.name)] : await lerXlsx(file);
      setColunasArquivo([...new Set(abas.flatMap(a => a.cabecalhos))]);
      setFonteIdx(0);
      setFontes(lerFontesConferencia(abas, bancos));
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível ler a planilha.'); }
  };

  const referenciaMes = useMemo(() => lida ? referenciaDaPlanilha(lida, { ano, mes, saldoAbertura, referencia, filtro, separarTransferencias }) : [],
    [lida, ano, mes, saldoAbertura, referencia, filtro, separarTransferencias]);
  const totais = useMemo(() => ({
    app: { entradas: dias.reduce((s, d) => s + d.entradas, 0), saidas: dias.reduce((s, d) => s + d.saidas, 0) },
    planilha: { entradas: referenciaMes.reduce((s, r) => s + (r.entradas ?? 0), 0), saidas: referenciaMes.reduce((s, r) => s + (r.saidas ?? 0), 0) },
  }), [dias, referenciaMes]);
  // Sem planilha lida, sem linhas desta conta/mês ou com total zero: não há o que conferir (nunca "todos os dias batem").
  const leituraValida = !!lida?.formato && referenciaMes.length > 0 && (totais.planilha.entradas + totais.planilha.saidas > 0 || referenciaMes.some(r => (r.resultado ?? 0) !== 0 || (r.acumulado ?? 0) !== 0));
  const resultado = useMemo(() => (leituraValida ? conferirComPlanilha(dias, referenciaMes) : []), [leituraValida, dias, referenciaMes]);
  const comDiferenca = resultado.filter(r => !r.ok);
  const linhas = soDiferencas ? comDiferenca : resultado;
  const transfPorData = new Map(referenciaMes.map(r => [r.data, (r as any).transferencias as number | undefined]));
  const celDif = (v: number | null) => v === null ? <span className="text-muted-foreground">—</span> : <span className={Math.abs(v) < 0.005 ? 'text-green-700' : 'text-red-700 font-semibold'}>{formatCurrency(v)}</span>;
  const mesTxt = `${String(mes).padStart(2, '0')}/${ano}`;
  // Linha a linha (só com a Programação): o que falta ou sobra no app, com o motivo.
  const divergencias = useMemo(() => (lida?.formato === 'programacao' && leituraValida)
    ? compararLancamentos(lida.movimentos, lancamentosApp, { ...limitesDoMes(ano, mes), referencia, filtro })
    : null, [lida, leituraValida, lancamentosApp, ano, mes, referencia, filtro]);
  const listaDivergencias = divergencias ? [...divergencias.faltam, ...divergencias.sobram] : [];

  return (
    <div className="bg-card rounded-xl border shadow-sm p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-display font-semibold flex items-center gap-2"><ClipboardCheck className="w-5 h-5 text-primary" /> Conferência com planilha</h3>
          <p className="text-xs text-muted-foreground mt-1">
            Compara entradas, saídas, resultado do dia e acumulado de {conta ?? 'todas as contas exibidas'} em {mesTxt} (data de {referencia === 'pagamento' ? 'pagamento' : 'lançamento'}).
            Aceita a planilha da Programação ({Object.values(CAMPOS).join(', ')}) ou um resumo por dia (Data, Entradas, Saídas, Resultado do dia, Acumulado), em XLSX ou CSV.
            {separarTransferencias && ' Na visão de várias contas, transferências entre contas ficam fora de entradas/saídas, nos dois lados.'}
          </p>
        </div>
        {seletor}
        <label className="flex items-center gap-2 text-sm px-3 py-2 rounded-lg border cursor-pointer hover:bg-muted">
          <Upload className="w-4 h-4" /> Importar planilha
          <input type="file" accept=".xlsx,.csv" className="hidden" onChange={e => { carregar(e.target.files?.[0] ?? null); e.target.value = ''; }} />
        </label>
      </div>
      {erro && <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-800">{erro}</div>}
      {arquivo && !erro && lida && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="bg-muted/50 rounded-lg px-3 py-1.5 flex items-center gap-2">{arquivo} <button onClick={() => { setArquivo(''); setLida(null); }} aria-label="Remover planilha"><X className="w-3.5 h-3.5" /></button></span>
          {lida.formato === 'programacao' && <span className="text-muted-foreground">Formato Programação · {formatNumber(lida.movimentos.length)} lançamento(s) lidos{lida.descartadas ? ` · ${formatNumber(lida.descartadas)} descartado(s) (sem data/valor/banco cadastrado)` : ''}</span>}
          {lida.formato === 'resumo' && <span className="text-muted-foreground">Formato resumo por dia · colunas: {lida.colunas.join(', ')}</span>}
        </div>
      )}
      {fontes && fontes.length > 1 && (
        <label className="text-sm flex items-center gap-2">Comparar com:
          <SelectBusca value={fonteIdx} onChange={e => setFonteIdx(Number(e.target.value))} className="field max-w-sm">{fontes.map((f, i) => <option key={i} value={i}>{f.nome}</option>)}</SelectBusca>
        </label>
      )}
      {lida && !leituraValida && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-900 space-y-1">
          <p className="font-medium flex items-center gap-2"><AlertTriangle className="w-4 h-4" /> Não consegui ler esta planilha para {conta ?? 'as contas exibidas'} em {mesTxt}.</p>
          {!lida.formato
            ? <p className="text-xs">Colunas encontradas: {lida.colunas.length ? lida.colunas.join(', ') : 'nenhuma'}. Esperadas: {Object.values(CAMPOS).join(', ')} — ou Data, Entradas, Saídas, Resultado do dia, Acumulado.</p>
            : <p className="text-xs">Colunas reconhecidas: {lida.colunas.join(', ')}. Nenhum valor desta conta neste mês (confira a conta selecionada, o mês e o nome do banco na planilha).</p>}
        </div>
      )}
      {resultado.length > 0 && <>
        <div className={`rounded-lg border p-3 text-sm flex flex-wrap gap-x-6 gap-y-1 ${comDiferenca.length ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-green-50 border-green-200 text-green-800'}`}>
          <span className="flex items-center gap-1.5 font-medium">{comDiferenca.length ? <AlertTriangle className="w-4 h-4" /> : <CheckCircle className="w-4 h-4" />}{comDiferenca.length ? `${comDiferenca.length} dia(s) com diferença` : 'Todos os dias batem'}</span>
          <span>Entradas: app {formatCurrency(totais.app.entradas)} · planilha {formatCurrency(totais.planilha.entradas)}</span>
          <span>Saídas: app {formatCurrency(totais.app.saidas)} · planilha {formatCurrency(totais.planilha.saidas)}</span>
          <span>Saldo de abertura: {formatCurrency(saldoAbertura)}</span>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={soDiferencas} onChange={e => setSoDiferencas(e.target.checked)} /> Mostrar só os dias com diferença</label>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-muted/50"><tr>
              <th className="text-left p-2">Dia</th>
              <th className="text-right p-2">Entradas app</th><th className="text-right p-2">Entradas planilha</th><th className="text-right p-2">Dif.</th>
              <th className="text-right p-2">Saídas app</th><th className="text-right p-2">Saídas planilha</th><th className="text-right p-2">Dif.</th>
              {separarTransferencias && <th className="text-right p-2" title="Transferências entre contas (fora de entradas/saídas)">⇄ app / planilha</th>}
              <th className="text-right p-2">Resultado dif.</th>
              <th className="text-right p-2">Acumulado app</th><th className="text-right p-2">Acumulado planilha</th><th className="text-right p-2">Dif.</th>
              <th className="p-2" />
            </tr></thead>
            <tbody>
              {linhas.map(r => (
                <tr key={r.data} className={`border-t ${r.ok ? '' : 'bg-red-50/50'}`}>
                  <td className="p-2 font-mono">{formatDate(r.data)}{!r.planilha && <span className="ml-1 text-[10px] text-muted-foreground">(sem linha)</span>}</td>
                  <td className="p-2 text-right font-mono">{formatCurrency(r.app.entradas)}</td>
                  <td className="p-2 text-right font-mono">{r.planilha?.entradas === undefined ? '—' : formatCurrency(r.planilha.entradas)}</td>
                  <td className="p-2 text-right font-mono">{celDif(r.diferencas.entradas)}</td>
                  <td className="p-2 text-right font-mono">{formatCurrency(r.app.saidas)}</td>
                  <td className="p-2 text-right font-mono">{r.planilha?.saidas === undefined ? '—' : formatCurrency(r.planilha.saidas)}</td>
                  <td className="p-2 text-right font-mono">{celDif(r.diferencas.saidas)}</td>
                  {separarTransferencias && <td className="p-2 text-right font-mono text-slate-600">{formatCurrency(dias.find(d => d.data === r.data)?.transferencias ?? 0)} / {transfPorData.get(r.data) === undefined ? '—' : formatCurrency(transfPorData.get(r.data))}</td>}
                  <td className="p-2 text-right font-mono">{celDif(r.diferencas.resultado)}</td>
                  <td className="p-2 text-right font-mono">{formatCurrency(r.app.acumulado)}</td>
                  <td className="p-2 text-right font-mono">{r.planilha?.acumulado === undefined ? '—' : formatCurrency(r.planilha.acumulado)}</td>
                  <td className="p-2 text-right font-mono">{celDif(r.diferencas.acumulado)}</td>
                  <td className="p-2"><button onClick={() => onVerDia(Number(r.data.slice(8, 10)))} className="text-primary hover:underline whitespace-nowrap">Ver lançamentos</button></td>
                </tr>
              ))}
              {linhas.length === 0 && <tr><td colSpan={13} className="p-4 text-center text-green-700">Nenhuma diferença.</td></tr>}
            </tbody>
          </table>
        </div>
        {lida?.formato === 'programacao' && <p className="text-[11px] text-muted-foreground">Na Programação não há saldo: o acumulado da planilha parte do mesmo saldo de abertura do app e soma os resultados da planilha.</p>}
      </>}
      {divergencias && (
        <div className="border rounded-lg overflow-hidden">
          <div className="p-3 border-b flex flex-wrap items-center gap-3 text-sm">
            <span className="font-medium">Linha a linha ({conta ?? 'contas exibidas'}, {mesTxt})</span>
            <span className={divergencias.faltam.length ? 'text-red-700' : 'text-green-700'}>{formatNumber(divergencias.faltam.length)} faltam no app ({formatCurrency(divergencias.faltam.reduce((s, l) => s + l.valor, 0))})</span>
            <span className={divergencias.sobram.length ? 'text-red-700' : 'text-green-700'}>{formatNumber(divergencias.sobram.length)} sobram no app ({formatCurrency(divergencias.sobram.reduce((s, l) => s + l.valor, 0))})</span>
            {listaDivergencias.length > 0 && <button onClick={() => baixarCsv(`divergencias_${(conta ?? 'contas').replace(/[^\w]+/g, '_')}_${ano}-${String(mes).padStart(2, '0')}.csv`, csvDivergencias(listaDivergencias))} className="ml-auto text-xs px-3 py-1.5 rounded-lg border">Baixar CSV</button>}
          </div>
          {listaDivergencias.length > 0 && (
            <div className="overflow-x-auto max-h-[360px]"><table className="w-full text-xs">
              <thead className="bg-muted/50 sticky top-0"><tr><th className="text-left p-2">Lado</th><th className="text-left p-2">Id / linha</th><th className="text-left p-2">Data</th><th className="text-right p-2">Valor</th><th className="text-left p-2">Item</th><th className="text-left p-2">Filial</th><th className="text-left p-2">Motivo</th></tr></thead>
              <tbody>{listaDivergencias.slice(0, 500).map((l, i) => <tr key={`${l.lado}-${l.id}-${i}`} className="border-t">
                <td className={`p-2 whitespace-nowrap ${l.lado === 'falta no app' ? 'text-red-700' : 'text-amber-700'}`}>{l.lado}</td>
                <td className="p-2 font-mono">{l.id}</td><td className="p-2 font-mono">{formatDate(l.data)}</td>
                <td className="p-2 text-right font-mono">{formatCurrency(l.valor)}</td>
                <td className="p-2 max-w-[320px] truncate" title={l.item}>{l.item}</td><td className="p-2">{l.filial || '-'}</td><td className="p-2">{l.motivo}</td>
              </tr>)}</tbody>
            </table></div>
          )}
        </div>
      )}
    </div>
  );
}
