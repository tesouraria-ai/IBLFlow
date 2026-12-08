'use client';
import { SelectBusca } from '@/components/select-busca';
import { IndicadorCarregamento } from '@/components/indicador-carregamento';
import { mesAtual } from '@/lib/mes-atual';
import { contasDasTelas, empresaLiberadaNoApp } from '@/lib/utils';
import { Fragment, useMemo, useState } from 'react';
import { Columns3, Download, ArrowUpRight, ArrowDownRight, Minus, Loader2, ChevronDown, ChevronRight } from 'lucide-react';
import { useStore } from '@/lib/store';
import { filtroConta } from '@/lib/calendar-utils';
import { mesesComLancamentos as mesesDosAgregados } from '@/lib/periodo';
import { useTotaisDoMes } from '@/hooks/use-totais-mes';
import { comparativoDeResumos, foraDosTotais, resultadoDasTotais, totaisDoResumo, type ForaDosTotais } from '@/lib/resumo-mes';
import { SeletorDataReferencia } from '@/components/seletor-data-referencia';
import { FechamentoMes } from '@/components/fechamento-mes';
import { csvComparativo, somarMeses, type TipoComparativo } from '@/lib/comparativo';
import type { Movimento } from '@/lib/types';
import { contaPertenceEmpresa, formatCurrency, formatNumber, grupoCanonico, ordenarContasBancarias } from '@/lib/utils';
import { formatoCarga } from '@/components/valor-carga';
import { ComparativoDiaADia } from '@/components/comparativo-dia-a-dia';
import { ComparativoReceitasPeriodo } from '@/components/comparativo-receitas-periodo';

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const nomeMes = (m: string) => { const [a, mm] = m.split('-').map(Number); return `${MESES[mm - 1]}/${a}`; };

function Variacao({ valor, tipo }: { valor: number | null; tipo: TipoComparativo }) {
  if (valor === null) return <span className="text-muted-foreground">—</span>;
  // Para despesas, subir é ruim (vermelho); para receitas, subir é bom (verde).
  const bom = tipo === 'receitas' ? valor > 0 : valor < 0;
  const Icone = valor > 0 ? ArrowUpRight : valor < 0 ? ArrowDownRight : Minus;
  return <span className={`inline-flex items-center gap-0.5 ${valor === 0 ? 'text-muted-foreground' : bom ? 'text-green-700' : 'text-red-700'}`}><Icone className="w-3.5 h-3.5" />{valor.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</span>;
}

/** Comparativo de receitas ou despesas: mês de referência e os dois anteriores, lado a lado, por COMPETÊNCIA. */
export function Comparativo() {
  const { bancos, empresas, mesAno, empresaSelecionada, agregados, dataReferencia } = useStore();
  const [tipo, setTipo] = useState<TipoComparativo>('despesas');
  const [mesReferencia, setMesReferencia] = useState(mesAno ?? mesAtual());
  const [empresa, setEmpresa] = useState(empresaSelecionada ?? 'Todas');
  const [contaId, setContaId] = useState('Todas');

  const empresasOpcoes = useMemo(() => [...new Set((empresas ?? []).map(e => grupoCanonico(e.nome) ?? e.nome))].filter(empresaLiberadaNoApp).sort((a, b) => a.localeCompare(b, 'pt-BR')), [empresas]);
  const contas = useMemo(() => ordenarContasBancarias(contasDasTelas((bancos ?? []).filter(b => contaPertenceEmpresa(b, empresa)))), [bancos, empresa]);
  const conta = contas.find(b => String(b.id) === contaId);
  // Competências possíveis: meses com pagamento (resumo de saldos) e o mês anterior a cada um (competência pode ser
  // anterior ao pagamento). Enquanto o resumo carrega, os últimos 12 meses.
  const mesesComLancamentos = useMemo(() => {
    const s = new Set<string>();
    for (const m of agregados ? mesesDosAgregados(agregados) : Array.from({ length: 12 }, (_, i) => somarMeses(mesAno ?? mesReferencia, -i))) { s.add(m); s.add(somarMeses(m, -1)); }
    s.add(mesReferencia);
    return [...s].sort().reverse();
  }, [agregados, mesReferencia, mesAno]);
  // Só as três competências comparadas, buscadas sob demanda (filtro pela coluna competência no servidor).
  const mesesComparados = useMemo(() => [somarMeses(mesReferencia, -2), somarMeses(mesReferencia, -1), mesReferencia], [mesReferencia]);
  // Cada competência com a regra da Visão Geral (useTotaisDoMes: resumo do servidor + cargas extras do mês, em cache
  // por mês e reaproveitados pelos calendários em lista): só pagos, sem transferências/repasses/aporte, sem Depósitos e
  // Outras Receitas (com o abatimento do Retorno) e, nas despesas, sem RETIRADAS DOS SÓCIOS.
  const r0 = useTotaisDoMes('competencia', dataReferencia, mesesComparados[0]);
  const r1 = useTotaisDoMes('competencia', dataReferencia, mesesComparados[1]);
  const r2 = useTotaisDoMes('competencia', dataReferencia, mesesComparados[2]);
  const carregando = r0.carregando || r1.carregando || r2.carregando;
  // Números de cada competência: esqueleto enquanto aquele mês carrega, "—" se ele falhou (nunca R$ 0,00 falso).
  const vMes = (i: number) => { const r = [r0, r1, r2][i]!; return formatoCarga({ carregando: r.carregando, erro: r.erro }); };

  const filtro = useMemo(() => filtroConta(conta?.nome, 'Todas', empresa), [conta, empresa]);
  const opcoesComp = { filtro, semRetiradas: true };
  const resumos = [r0.resumoPago, r1.resumoPago, r2.resumoPago];
  const mesesTupla = mesesComparados as [string, string, string];
  const compReceitas = useMemo(() => comparativoDeResumos(resumos, mesesTupla, 'receitas', opcoesComp), [r0.resumoPago, r1.resumoPago, r2.resumoPago, filtro]); // eslint-disable-line react-hooks/exhaustive-deps
  const compDespesas = useMemo(() => comparativoDeResumos(resumos, mesesTupla, 'despesas', opcoesComp), [r0.resumoPago, r1.resumoPago, r2.resumoPago, filtro]); // eslint-disable-line react-hooks/exhaustive-deps
  // Retiradas dos sócios de cada mês (a despesa comparada já vem sem elas): o Resultado desconta as duas.
  const retiradasMes = useMemo(() => resumos.map(r => totaisDoResumo(r, filtro).retiradas), [r0.resumoPago, r1.resumoPago, r2.resumoPago, filtro]); // eslint-disable-line react-hooks/exhaustive-deps
  // O que ficou fora dos totais em cada mês (só conferência; não entra no Resultado).
  const fora = useMemo(() => [r0, r1, r2].map(r => (r.bruto && r.cargas ? foraDosTotais(r.bruto, r.cargas, filtro) : null)),
    [r0.bruto, r0.cargas, r1.bruto, r1.cargas, r2.bruto, r2.cargas, filtro]); // eslint-disable-line react-hooks/exhaustive-deps
  const comp = tipo === 'receitas' ? compReceitas : compDespesas;
  // Classificações com os planos de contas abertos (começa tudo recolhido).
  const [expandidas, setExpandidas] = useState<Set<string>>(() => new Set());
  const alternar = (grupo: string) => setExpandidas(atual => { const n = new Set(atual); if (n.has(grupo)) n.delete(grupo); else n.add(grupo); return n; });
  const comPlanos = comp.linhas.filter(l => l.planos?.length).map(l => l.grupo);
  const todasExpandidas = comPlanos.length > 0 && comPlanos.every(g => expandidas.has(g));
  const alternarTodas = () => setExpandidas(todasExpandidas ? new Set() : new Set(comPlanos));
  const maior = Math.max(1, ...comp.linhas.flatMap(l => l.valores));
  const [mesListaA, setMesListaA] = useState(mesReferencia);
  const [mesListaB, setMesListaB] = useState(somarMeses(mesReferencia, -1));

  const exportar = () => {
    const url = URL.createObjectURL(new Blob([csvComparativo(comp, tipo, nomeMes, fora)], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a'); a.href = url; a.download = `comparativo_${tipo}_${comp.meses[0]}_${comp.meses[2]}${conta ? `_${conta.nome.replace(/[^\w]+/g, '_')}` : ''}.csv`; a.click(); URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <IndicadorCarregamento ativo={!!carregando} texto="Carregando os meses…" />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2"><Columns3 className="w-6 h-6 text-primary" /> Comparativo</h1>
          <p className="text-sm text-muted-foreground mt-1">{tipo === 'despesas' ? 'Despesas por classificação' : 'Receitas por plano de contas'} nas competências {nomeMes(comp.meses[0])}, {nomeMes(comp.meses[1])} e {nomeMes(comp.meses[2])}. A competência é a coluna Competencia da planilha (vazia → mês do pagamento): uma despesa paga em fevereiro pode ser de janeiro.{carregando && <span className="inline-flex items-center gap-1 ml-2"><Loader2 className="w-3.5 h-3.5 animate-spin" /> carregando meses…</span>}</p>
        </div>
        <button onClick={exportar} className="flex items-center gap-2 bg-primary text-primary-foreground px-4 py-2 rounded-lg text-sm font-medium"><Download className="w-4 h-4" /> Exportar CSV</button>
      </div>

      <div className="bg-card rounded-xl border shadow-sm p-4 flex flex-wrap items-end gap-4">
        <div className="text-sm space-y-1"><span className="block">Tipo</span>
          <div className="flex border border-border rounded-lg overflow-hidden w-fit" role="group" aria-label="Tipo">
            {(['receitas', 'despesas'] as TipoComparativo[]).map(t => <button key={t} type="button" onClick={() => setTipo(t)} aria-pressed={tipo === t} className={`px-3 py-1.5 ${tipo === t ? 'bg-primary text-primary-foreground' : 'bg-card hover:bg-muted'}`}>{t === 'receitas' ? 'Receitas' : 'Despesas'}</button>)}
          </div>
        </div>
        <label className="text-sm space-y-1"><span className="block">Competência de referência</span>
          <SelectBusca value={mesReferencia} onChange={e => setMesReferencia(e.target.value)} className="field min-w-[140px]">{mesesComLancamentos.map(m => <option key={m} value={m}>{nomeMes(m)}</option>)}</SelectBusca>
        </label>
        <label className="text-sm space-y-1"><span className="block">Empresa</span>
          <SelectBusca value={empresa} onChange={e => { setEmpresa(e.target.value); setContaId('Todas'); }} className="field min-w-[180px]"><option value="Todas">Todas as empresas</option>{empresasOpcoes.map(e => <option key={e} value={e}>{e}</option>)}</SelectBusca>
        </label>
        <label className="text-sm space-y-1"><span className="block">Conta</span>
          <SelectBusca value={contaId} onChange={e => setContaId(e.target.value)} className="field min-w-[260px]"><option value="Todas">Todas as contas da empresa</option>{contas.map(b => <option key={b.id} value={String(b.id)}>{b.nome}{empresa === 'Todas' && b.empresaNome ? ` · ${b.empresaNome}` : ''}</option>)}</SelectBusca>
        </label>
        <SeletorDataReferencia />
        <FechamentoMes competencia={mesReferencia} />
        <p className="text-xs text-muted-foreground max-w-sm">A data de referência só escolhe em que dia cada lançamento aparece nos calendários em lista (e casa as transferências); o mês é sempre a competência.</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {comp.meses.map((m, i) => (
          <div key={m} className={`bg-card rounded-xl border shadow-sm p-4 ${i === 2 ? 'border-primary/40' : ''}`}>
            <p className="text-xs text-muted-foreground">{nomeMes(m)}{i === 2 ? ' · referência' : ''}</p>
            <p className={`text-xl font-bold font-mono ${tipo === 'receitas' ? 'text-green-700' : 'text-red-700'}`}>{vMes(i)(comp.totais[i]!)}</p>
            <p className="text-xs mt-1 flex items-center gap-2">{formatNumber(comp.quantidades[i])} lançamento(s){i > 0 && <>· <Variacao valor={comp.variacoes[i - 1]} tipo={tipo} /> vs {nomeMes(comp.meses[i - 1])}</>}</p>
            {comp.pagosEmOutroMes[i] > 0 && <p className="text-[11px] mt-1 text-amber-800">{formatNumber(comp.pagosEmOutroMes[i])} pago(s) em outro mês</p>}
          </div>
        ))}
      </div>
      {/* Receitas e despesas separadas por competência (os totais da planilha agrupada pela coluna Competencia). */}
      <div className="bg-card rounded-xl border shadow-sm overflow-x-auto">
        <table className="w-full text-sm" aria-label="Totais por competência">
          <thead className="bg-muted/50"><tr><th className="text-left p-2 font-medium">Totais por competência</th>{comp.meses.map(m => <th key={m} className="text-right p-2 font-medium">{nomeMes(m)}</th>)}</tr></thead>
          <tbody>
            {([['Receitas', compReceitas, 'text-green-700'], ['Despesas', compDespesas, 'text-red-700']] as const).map(([rotulo, c, cor]) => (
              <tr key={rotulo} className="border-t">
                <td className="p-2">{rotulo}<span className="block text-[11px] text-muted-foreground">{rotulo === 'Receitas' ? 'pagas · sem repasses, transferências, aporte, depósitos e outras receitas' : 'pagas · sem retiradas dos sócios, repasses, transferências e aporte'}</span></td>
                {c.totais.map((v, i) => <td key={i} className={`p-2 text-right font-mono ${cor}`} data-testid={`total-${rotulo.toLowerCase()}-${c.meses[i]}`}>{vMes(i)(v)}</td>)}
              </tr>
            ))}
            <tr className="border-t font-semibold" title="Receitas − Despesas − Retiradas"><td className="p-2">Resultado</td>{compReceitas.totais.map((v, i) => <td key={i} className="p-2 text-right font-mono">{vMes(i)(resultadoDasTotais(v, compDespesas.totais[i]!, retiradasMes[i]!))}</td>)}</tr>
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">Mesmas receitas e despesas da Visão Geral (mesma regra): só lançamentos pagos; fora dos totais e das linhas: RETIRADAS DOS SÓCIOS, repasses (REPASSES C e D, com ou sem par), transferências bancárias entre filiais, aporte, depósitos (com o abatimento do Retorno pelos depósitos via boleto) e outras receitas.</p>
      <ForaDosTotaisTabela meses={comp.meses} fora={fora} />

      <div className="bg-card rounded-xl border shadow-sm overflow-x-auto">
        <table className="w-full text-sm min-w-[720px]" aria-label="Comparativo por classificação">
          <thead className="bg-muted/50"><tr>
            <th className="text-left p-3 font-medium">
              <div className="flex items-center gap-3 flex-wrap">
                <span>{tipo === 'despesas' ? 'Classificação' : 'Plano de contas'}</span>
                {tipo === 'despesas' && comp.linhas.some(l => l.planos?.length) && (
                  <button type="button" onClick={alternarTodas} className="text-xs font-normal text-primary hover:underline">
                    {todasExpandidas ? 'Recolher todas' : 'Expandir todas'}
                  </button>
                )}
              </div>
            </th>
            {comp.meses.map(m => <th key={m} className="text-right p-3 font-medium whitespace-nowrap">{nomeMes(m)}</th>)}
            <th className="text-right p-3 font-medium whitespace-nowrap">{nomeMes(comp.meses[0])} → {nomeMes(comp.meses[1])}</th>
            <th className="text-right p-3 font-medium whitespace-nowrap">{nomeMes(comp.meses[1])} → {nomeMes(comp.meses[2])}</th>
          </tr></thead>
          <tbody>
            {comp.linhas.map(l => {
              const temPlanos = tipo === 'despesas' && !!l.planos?.length;
              const aberta = temPlanos && expandidas.has(l.grupo);
              return (
                <Fragment key={l.grupo}>
                  <tr className={`border-t ${temPlanos ? 'cursor-pointer hover:bg-muted/40' : ''}`} onClick={temPlanos ? () => alternar(l.grupo) : undefined}>
                    <td className="p-3">
                      <div className="flex items-center gap-1.5">
                        {temPlanos && (
                          <button type="button" aria-expanded={aberta} aria-label={`${aberta ? 'Recolher' : 'Expandir'} planos de ${l.grupo}`}
                            onClick={e => { e.stopPropagation(); alternar(l.grupo); }} className="p-0.5 rounded hover:bg-muted text-muted-foreground">
                            {aberta ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                          </button>
                        )}
                        <span>{l.grupo}</span>
                      </div>
                    </td>
                    {l.valores.map((v, i) => (
                      <td key={i} className="p-3 text-right font-mono">
                        <div>{v ? formatCurrency(v) : '—'}</div>
                        <div className="h-1 mt-1 rounded bg-muted overflow-hidden"><div className={`h-full ${tipo === 'receitas' ? 'bg-green-600' : 'bg-red-600'} ${i === 2 ? '' : 'opacity-50'}`} style={{ width: `${(v / maior) * 100}%` }} /></div>
                      </td>
                    ))}
                    <td className="p-3 text-right"><Variacao valor={l.variacoes[0]} tipo={tipo} /></td>
                    <td className="p-3 text-right"><Variacao valor={l.variacoes[1]} tipo={tipo} /></td>
                  </tr>
                  {aberta && l.planos!.map(p => (
                    <tr key={`${l.grupo}|${p.plano}`} className="border-t border-border/50 bg-muted/30 text-xs" data-plano-de={l.grupo}>
                      <td className="py-2 pr-3 pl-10 text-muted-foreground">{p.plano}</td>
                      {p.valores.map((v, i) => <td key={i} className="py-2 px-3 text-right font-mono text-foreground/90">{v ? formatCurrency(v) : '—'}</td>)}
                      <td className="py-2 px-3 text-right"><Variacao valor={p.variacoes[0]} tipo={tipo} /></td>
                      <td className="py-2 px-3 text-right"><Variacao valor={p.variacoes[1]} tipo={tipo} /></td>
                    </tr>
                  ))}
                </Fragment>
              );
            })}
            {comp.linhas.length === 0 && <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">Nenhum lançamento nestes meses para o filtro escolhido.</td></tr>}
          </tbody>
          {comp.linhas.length > 0 && (
            <tfoot><tr className="border-t-2 bg-muted/30 font-semibold">
              <td className="p-3">Total</td>
              {comp.totais.map((v, i) => <td key={i} className="p-3 text-right font-mono">{vMes(i)(v)}</td>)}
              <td className="p-3 text-right"><Variacao valor={comp.variacoes[0]} tipo={tipo} /></td>
              <td className="p-3 text-right"><Variacao valor={comp.variacoes[1]} tipo={tipo} /></td>
            </tr></tfoot>
          )}
        </table>
      </div>

      {/* Comparativo dia a dia: duas competências lado a lado (padrão: mês do topo × mês anterior). */}
      {/* Receitas por período (dias escolhidos) e retorno D+1, por empresa: padrão mês anterior × mês do topo. */}
      <ComparativoReceitasPeriodo mesInicialA={somarMeses(mesReferencia, -1)} mesInicialB={mesReferencia} meses={mesesComLancamentos} />
      <ComparativoDiaADia mesA={mesListaA} setMesA={setMesListaA} mesB={mesListaB} setMesB={setMesListaB} meses={mesesComLancamentos} filtro={filtro} conta={conta?.nome} />
    </div>
  );
}

const fmtLados = (x: { entradas: number; saidas: number }) => (x.entradas || x.saidas ? `${formatCurrency(x.entradas)} entradas · ${formatCurrency(x.saidas)} saídas` : '—');
/** O que ficou fora dos totais em cada mês (pagos, com o filtro da tela): só conferência, não entra no Resultado. */
function ForaDosTotaisTabela({ meses, fora }: { meses: string[]; fora: (ForaDosTotais | null)[] }) {
  const linhas: [string, (f: ForaDosTotais) => string][] = [
    ['Retiradas dos sócios', f => formatCurrency(f.retiradas)],
    ['Repasses / transferências entre filiais', f => fmtLados(f.repasses)],
    ['Depósitos', f => formatCurrency(f.depositos)],
    ['Aporte', f => fmtLados(f.aporte)],
    ['Outras receitas', f => formatCurrency(f.outrasReceitas)],
  ];
  return (
    <div className="bg-card rounded-xl border shadow-sm overflow-x-auto" data-fora-dos-totais>
      <table className="w-full text-xs text-muted-foreground" aria-label="Fora dos totais (conferência)">
        <thead className="bg-muted/30"><tr><th className="text-left p-2 font-medium">Fora dos totais (só conferência, não entra no Resultado)</th>{meses.map(m => <th key={m} className="text-right p-2 font-medium">{nomeMes(m)}</th>)}</tr></thead>
        <tbody>{linhas.map(([rotulo, valor]) => (
          <tr key={rotulo} className="border-t" data-fora={rotulo}><td className="p-2">{rotulo}</td>{fora.map((f, i) => <td key={i} className="p-2 text-right font-mono">{f ? valor(f) : '…'}</td>)}</tr>
        ))}</tbody>
      </table>
    </div>
  );
}

