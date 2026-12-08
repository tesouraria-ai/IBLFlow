'use client';
import { SelectBusca } from '@/components/select-busca';
import { useEffect, useMemo, useState } from 'react';
import { HandCoins, Download, Loader2, RefreshCw, ArrowUp, ArrowDown, Search } from 'lucide-react';
import { useStore } from '@/lib/store';
import { formatCurrency, formatDate, valorLancamento } from '@/lib/utils';
import { exibirCompetencia as formatCompetencia, normalizarCompetencia } from '@/lib/competencia';
import {
  buscarRetiradas, COLUNAS, csvAnalitico, filtrarAnalitico, limparCacheRetiradas, montarMatriz, ordenar, retiradasDoPeriodo,
  ROTULO_SITUACAO, SOCIO_OUTRO, type Celula, type ColunaAnalitico, type Ordenacao, type Situacao,
} from '@/lib/retiradas';
import type { Movimento } from '@/lib/types';
import { painelFichasDoQuadro } from '@/lib/fichas';
import { SeletorCompetencia, useFichas } from './fichas';

const moeda = (v: number) => (Math.abs(v) < 0.005 ? '-' : formatCurrency(v));

/** Retiradas dos sócios: matriz centro × sócio (executado / a executar) e o analítico dos lançamentos. */
export function Retiradas() {
  // Competência do topo (a mesma da tela Fichas), sempre AAAA-MM.
  const mesAno = normalizarCompetencia(useStore(s => s.mesAno));
  const setMesAno = useStore(s => s.setMesAno);
  const [todosOsMeses, setTodosOsMeses] = useState(false);
  const [situacao, setSituacao] = useState<Situacao>('todas');
  const [dados, setDados] = useState<{ carregando: boolean; movimentos: Movimento[]; erro?: string }>({ carregando: true, movimentos: [] });
  const [versao, setVersao] = useState(0);

  useEffect(() => {
    let ativo = true;
    setDados(d => ({ ...d, carregando: true, erro: undefined }));
    buscarRetiradas()
      .then(movimentos => { if (ativo) setDados({ carregando: false, movimentos }); })
      .catch(e => { if (ativo) setDados({ carregando: false, movimentos: [], erro: e?.message ?? 'Não foi possível ler as retiradas.' }); });
    return () => { ativo = false; };
  }, [versao]);

  const periodo = todosOsMeses ? 'todos' : mesAno;
  const linhas = useMemo(() => retiradasDoPeriodo(dados.movimentos, periodo), [dados.movimentos, periodo]);
  const matriz = useMemo(() => montarMatriz(linhas, situacao), [linhas, situacao]);

  const exibir = (c: Celula | undefined, destaque = false) => {
    const e = c?.executado ?? 0; const a = c?.aExecutar ?? 0;
    if (situacao === 'executadas') return <span className={`font-mono ${destaque ? 'font-semibold' : ''}`}>{moeda(e)}</span>;
    if (situacao === 'a_executar') return <span className={`font-mono ${destaque ? 'font-semibold' : ''}`}>{moeda(a)}</span>;
    return (
      <span className="inline-flex flex-col items-end leading-tight">
        <span className={`font-mono ${destaque ? 'font-semibold' : 'font-medium'}`} title="Executado (com data de pagamento)">{moeda(e)}</span>
        <span className="font-mono text-[11px] text-muted-foreground" title="A executar (sem data de pagamento)">{moeda(a)}</span>
      </span>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2"><HandCoins className="w-6 h-6 text-primary" /> Retiradas</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Retiradas dos sócios por centro (grupo da empresa) · {todosOsMeses ? 'todos os meses' : `competência ${formatCompetencia(mesAno)}`}
            {dados.carregando && <span className="inline-flex items-center gap-1 ml-2"><Loader2 className="w-3.5 h-3.5 animate-spin" /> carregando…</span>}
          </p>
        </div>
        <button type="button" onClick={() => { limparCacheRetiradas(); setVersao(v => v + 1); }} className="text-sm px-3 py-1.5 rounded-lg border flex items-center gap-1.5 hover:bg-muted"><RefreshCw className="w-4 h-4" /> Atualizar</button>
      </div>

      <div className="bg-card rounded-xl border shadow-sm p-4 flex flex-wrap items-end gap-4">
        <div className="text-sm space-y-1"><span className="block">Situação</span>
          <div className="flex border border-border rounded-lg overflow-hidden w-fit" role="group" aria-label="Situação">
            {(['todas', 'executadas', 'a_executar'] as Situacao[]).map(s => (
              <button key={s} type="button" onClick={() => setSituacao(s)} aria-pressed={situacao === s}
                className={`px-3 py-1.5 ${situacao === s ? 'bg-primary text-primary-foreground' : 'bg-card hover:bg-muted'}`}>{ROTULO_SITUACAO[s]}</button>
            ))}
          </div>
        </div>
        <label className="text-sm space-y-1"><span className="block">Competência</span>
          <SeletorCompetencia value={mesAno} onChange={setMesAno} rotulo="Competência das retiradas" />
        </label>
        <label className="text-sm flex items-center gap-2 pb-1.5">
          <input type="checkbox" checked={todosOsMeses} onChange={e => setTodosOsMeses(e.target.checked)} /> Todos os meses
        </label>
        <p className="text-xs text-muted-foreground max-w-md">Executadas: com data de pagamento (o status pendente/conciliado não conta). A executar: sem data de pagamento (provisionadas). O mês é a competência do lançamento, mesmo quando pago no mês seguinte.</p>
      </div>

      {dados.erro && <p className="text-sm text-destructive">{dados.erro}</p>}

      {/* Cartões de resumo */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Cartao titulo="Executado" valor={matriz.total.executado} detalhe="com data de pagamento" visivel={situacao !== 'a_executar'} />
        <Cartao titulo="Em aberto (a executar)" valor={matriz.total.aExecutar} detalhe="sem data de pagamento" visivel={situacao !== 'executadas'} />
        <Cartao titulo="Total" valor={matriz.total.executado + matriz.total.aExecutar} detalhe={`${linhas.filter(l => situacao === 'todas' || (situacao === 'executadas') === (l.situacao === 'Executada')).length} lançamento(s)`} visivel />
      </div>

      <PainelFichas key={versao} mes={mesAno} todosOsMeses={todosOsMeses} />

      {/* Matriz centro × sócio */}
      <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b flex flex-wrap items-center gap-2">
          <h2 className="font-display font-semibold">Total de retiradas</h2>
          {situacao === 'todas' && <span className="text-xs text-muted-foreground">em cada célula: executado (em cima) e a executar (embaixo)</span>}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[900px]" aria-label="Total de retiradas por centro e sócio">
            <thead className="bg-muted/50"><tr>
              <th className="text-left p-2 font-medium sticky left-0 bg-muted/50">Centro</th>
              {matriz.socios.map(s => <th key={s} className={`text-right p-2 font-medium ${s === SOCIO_OUTRO ? 'text-amber-700 dark:text-amber-400' : ''}`}>{s}</th>)}
              <th className="text-right p-2 font-semibold">Total</th>
            </tr></thead>
            <tbody>
              {matriz.centros.map(c => (
                <tr key={c} className="border-t" data-centro={c}>
                  <td className="p-2 font-medium sticky left-0 bg-card whitespace-nowrap">{c}</td>
                  {matriz.socios.map(s => <td key={s} className="p-2 text-right" data-socio={s}>{exibir(matriz.celulas[c]?.[s])}</td>)}
                  <td className="p-2 text-right bg-muted/30" data-total-centro={c}>{exibir(matriz.porCentro[c], true)}</td>
                </tr>
              ))}
              {matriz.centros.length === 0 && <tr><td colSpan={matriz.socios.length + 2} className="p-6 text-center text-muted-foreground">{dados.carregando ? 'Carregando…' : 'Nenhuma retirada no período.'}</td></tr>}
            </tbody>
            <tfoot><tr className="border-t-2 bg-muted/40 font-semibold">
              <td className="p-2 sticky left-0 bg-muted/40">Total</td>
              {matriz.socios.map(s => <td key={s} className="p-2 text-right" data-total-socio={s}>{exibir(matriz.porSocio[s], true)}</td>)}
              <td className="p-2 text-right" data-total-geral>{exibir(matriz.total, true)}</td>
            </tr></tfoot>
          </table>
        </div>
      </div>

      <Analitico linhas={linhas} situacao={situacao} setSituacao={setSituacao} socios={matriz.socios} centros={[...new Set(linhas.map(l => l.centro))].sort((a, b) => a.localeCompare(b, 'pt-BR'))} />
    </div>
  );
}

/** Fichas dos sócios no mês: saldo, já retirado, disponível, a executar e disponível após a provisão. */
function PainelFichas({ mes, todosOsMeses }: { mes: string; todosOsMeses: boolean }) {
  const { dados } = useFichas();
  // Mesmo cálculo da tela Fichas (quadroDoMes): saldo inicial do mês (alterado à mão ou calculado), créditos, retiradas e ajuste.
  const linhas = useMemo(() => painelFichasDoQuadro(dados.fichas, dados.lancamentos, dados.ajustes, dados.movimentos, mes, dados.fechamentos, dados.saldosIniciais), [dados, mes]);
  const soma = (k: keyof (typeof linhas)[number]) => linhas.reduce((t, l) => t + (l[k] as number), 0);
  const vermelho = (v: number) => (v < -0.005 ? 'text-red-600 dark:text-red-400 font-semibold' : '');
  return (
    <div className="bg-card rounded-xl border shadow-sm overflow-hidden" aria-label="Fichas dos sócios">
      <div className="px-4 py-3 border-b">
        <h2 className="font-display font-semibold">Fichas dos sócios · {formatCompetencia(mes)}</h2>
        <p className="text-xs text-muted-foreground">
          Mesmo cálculo da tela Fichas. Saldo do mês = saldo inicial do mês (o alterado à mão, se houver, ou o do mês anterior) + créditos do mês (créditos e transferências recebidas − enviadas).
          Já retirado = retiradas executadas com competência no mês. Saldo disponível = saldo do mês − já retirado + ajuste do mês.
          A executar = retiradas sem data de pagamento com competência no mês. Disponível após provisão = saldo disponível − a executar.
          Mês fechado: mostra os valores gravados no fechamento (a "a executar" continua calculada pelas retiradas).
          {todosOsMeses && ' (Com "Todos os meses" marcado, as fichas mostram o mês selecionado no topo.)'}
        </p>
      </div>
      {dados.erro && <p className="px-4 py-2 text-sm text-destructive">{dados.erro}</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-sm min-w-[800px]" aria-label="Saldo das fichas no mês">
          <thead className="bg-muted/50"><tr>
            <th className="text-left p-2 font-medium">Sócio</th>
            <th className="text-right p-2 font-medium">Saldo do mês</th>
            <th className="text-right p-2 font-medium">Já retirado</th>
            <th className="text-right p-2 font-medium">Saldo disponível</th>
            <th className="text-right p-2 font-medium">A executar</th>
            <th className="text-right p-2 font-medium">Disponível após provisão</th>
          </tr></thead>
          <tbody>
            {linhas.map(l => (
              <tr key={l.nome} className={`border-t ${l.aposProvisao < -0.005 ? 'bg-red-500/10' : ''}`} data-ficha={l.nome}>
                <td className="p-2 font-medium">{l.nome}{l.fechado && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground" title="Valores gravados no fechamento do mês">fechado</span>}</td>
                <td className={`p-2 text-right font-mono ${vermelho(l.saldoMes)}`} title={`Saldo inicial ${formatCurrency(l.saldoInicial)}${l.saldoInicialManual ? ' (alterado à mão)' : ''} + créditos do mês`}>{formatCurrency(l.saldoMes)}</td>
                <td className="p-2 text-right font-mono">{formatCurrency(l.jaRetirado)}</td>
                <td className={`p-2 text-right font-mono ${vermelho(l.disponivel)}`} title={`Ajuste do mês: ${formatCurrency(l.ajuste)}`}>{formatCurrency(l.disponivel)}</td>
                <td className="p-2 text-right font-mono">{formatCurrency(l.aExecutar)}</td>
                <td className={`p-2 text-right font-mono ${vermelho(l.aposProvisao)}`} data-apos-provisao={l.aposProvisao < -0.005 ? 'negativo' : 'ok'}>{formatCurrency(l.aposProvisao)}</td>
              </tr>
            ))}
            {linhas.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">{dados.carregando ? 'Carregando…' : 'Nenhuma ficha cadastrada.'}</td></tr>}
          </tbody>
          {linhas.length > 0 && <tfoot><tr className="border-t-2 bg-muted/40 font-semibold">
            <td className="p-2">Total</td>
            {(['saldoMes', 'jaRetirado', 'disponivel', 'aExecutar', 'aposProvisao'] as const).map(k => (
              <td key={k} className={`p-2 text-right font-mono ${k === 'aposProvisao' || k === 'disponivel' ? vermelho(soma(k)) : ''}`}>{formatCurrency(Math.round(soma(k) * 100) / 100)}</td>
            ))}
          </tr></tfoot>}
        </table>
      </div>
    </div>
  );
}

function Cartao({ titulo, valor, detalhe, visivel }: { titulo: string; valor: number; detalhe: string; visivel: boolean }) {
  if (!visivel) return <div className="hidden sm:block" />;
  return (
    <div className="bg-card rounded-xl border shadow-sm p-4" aria-label={titulo}>
      <p className="text-xs text-muted-foreground">{titulo}</p>
      <p className="text-xl font-bold font-mono">{formatCurrency(Math.round(valor * 100) / 100)}</p>
      <p className="text-xs text-muted-foreground mt-1">{detalhe}</p>
    </div>
  );
}

function Analitico({ linhas, situacao, setSituacao, socios, centros }: {
  linhas: ReturnType<typeof retiradasDoPeriodo>; situacao: Situacao; setSituacao: (s: Situacao) => void; socios: string[]; centros: string[];
}) {
  const [busca, setBusca] = useState('');
  const [socio, setSocio] = useState('');
  const [centro, setCentro] = useState('');
  const [de, setDe] = useState('');
  const [ate, setAte] = useState('');
  const [ordem, setOrdem] = useState<Ordenacao>({ coluna: 'dataVencimento', asc: true });
  const filtradas = useMemo(() => ordenar(filtrarAnalitico(linhas, { busca, socio, centro, situacao, de, ate }), ordem), [linhas, busca, socio, centro, situacao, de, ate, ordem]);
  const total = Math.round(filtradas.reduce((t, l) => t + valorLancamento(l), 0) * 100) / 100;
  const clicar = (coluna: ColunaAnalitico) => setOrdem(o => (o.coluna === coluna ? { coluna, asc: !o.asc } : { coluna, asc: true }));
  const exportar = () => {
    const url = URL.createObjectURL(new Blob([csvAnalitico(filtradas)], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a'); a.href = url; a.download = `retiradas_${new Date().toISOString().slice(0, 10)}.csv`; a.click(); URL.revokeObjectURL(url);
  };
  const celula = (l: (typeof filtradas)[number], c: ColunaAnalitico) => {
    if (c === 'valor') return formatCurrency(valorLancamento(l));
    if (c === 'dataVencimento' || c === 'dataPagamento') return l[c] ? formatDate(String(l[c]).slice(0, 10)) : '—';
    return String((l as any)[c] ?? '') || '—';
  };

  return (
    <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
      <div className="p-4 border-b space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-display font-semibold">Analítico</h2>
          <span className="text-xs text-muted-foreground">{filtradas.length} de {linhas.length} lançamento(s)</span>
          <button type="button" onClick={exportar} className="ml-auto text-xs px-3 py-1.5 rounded-lg border flex items-center gap-1.5 hover:bg-muted"><Download className="w-3.5 h-3.5" /> Exportar CSV</button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2">
          <label className="text-xs space-y-1 lg:col-span-2"><span className="block">Busca</span>
            <span className="relative block"><Search className="w-3.5 h-3.5 absolute left-2 top-2.5 text-muted-foreground" />
              <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Descrição, plano, banco, filial ou valor" className="field pl-7" aria-label="Busca" /></span>
          </label>
          <label className="text-xs space-y-1"><span className="block">Sócio</span>
            <SelectBusca value={socio} onChange={e => setSocio(e.target.value)} className="field" aria-label="Sócio"><option value="">Todos</option>{socios.map(s => <option key={s} value={s}>{s}</option>)}</SelectBusca>
          </label>
          <label className="text-xs space-y-1"><span className="block">Centro</span>
            <SelectBusca value={centro} onChange={e => setCentro(e.target.value)} className="field" aria-label="Centro"><option value="">Todos</option>{centros.map(c => <option key={c} value={c}>{c}</option>)}</SelectBusca>
          </label>
          <label className="text-xs space-y-1"><span className="block">Situação</span>
            <SelectBusca value={situacao} onChange={e => setSituacao(e.target.value as Situacao)} className="field" aria-label="Situação do analítico">
              {(['todas', 'executadas', 'a_executar'] as Situacao[]).map(s => <option key={s} value={s}>{ROTULO_SITUACAO[s]}</option>)}
            </SelectBusca>
          </label>
          <div className="text-xs space-y-1"><span className="block">Vencimento</span>
            <div className="flex gap-1"><input type="date" value={de} onChange={e => setDe(e.target.value)} className="field" aria-label="Vencimento de" /><input type="date" value={ate} onChange={e => setAte(e.target.value)} className="field" aria-label="Vencimento até" /></div>
          </div>
        </div>
      </div>
      <div className="overflow-auto max-h-[560px]">
        <table className="w-full text-xs min-w-[1200px]" aria-label="Analítico de retiradas">
          <thead className="bg-muted sticky top-0 z-10"><tr>
            {COLUNAS.map(c => (
              <th key={c.id} className={`p-2 font-medium whitespace-nowrap ${c.id === 'valor' ? 'text-right' : 'text-left'}`} aria-sort={ordem.coluna === c.id ? (ordem.asc ? 'ascending' : 'descending') : 'none'}>
                <button type="button" onClick={() => clicar(c.id)} className="inline-flex items-center gap-1 hover:underline">
                  {c.rotulo}{ordem.coluna === c.id && (ordem.asc ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
                </button>
              </th>
            ))}
          </tr></thead>
          <tbody>
            {filtradas.map(l => (
              <tr key={l.id} data-situacao={l.situacao} className={`border-t ${l.situacao === 'A executar' ? 'bg-amber-500/10' : 'bg-emerald-500/10'}`}>
                {COLUNAS.map(c => <td key={c.id} className={`p-2 ${c.id === 'valor' ? 'text-right font-mono whitespace-nowrap' : c.id === 'item' ? 'max-w-[280px] truncate' : 'whitespace-nowrap'}`} title={c.id === 'item' ? l.item : undefined}>{celula(l, c.id)}</td>)}
              </tr>
            ))}
            {filtradas.length === 0 && <tr><td colSpan={COLUNAS.length} className="p-6 text-center text-muted-foreground">Nenhum lançamento para o filtro.</td></tr>}
          </tbody>
          <tfoot className="sticky bottom-0 bg-muted"><tr className="font-semibold border-t-2">
            <td className="p-2" colSpan={8}>Total do filtro ({filtradas.length} lançamento(s))</td>
            <td className="p-2 text-right font-mono" data-total-analitico>{formatCurrency(total)}</td>
            <td className="p-2" colSpan={2} />
          </tr></tfoot>
        </table>
      </div>
    </div>
  );
}
