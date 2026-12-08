'use client';
import { SelectBusca } from '@/components/select-busca';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { Loader2, Plus, Save, Target, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useStore } from '@/lib/store';
import { useIsAdmin } from '@/hooks/use-is-admin';
import { useMovimentosDoPeriodo } from '@/hooks/use-periodo';
import { useOrcamentoDoMes } from '@/hooks/use-orcamento';
import { useTiposReceita } from '@/components/resumo-por-tipo';
import { AnaliticoOrcamento } from '@/components/analitico-orcamento';
import { MontarOrcamento } from '@/components/montar-orcamento';
import { formatCompetencia, formatCurrency, grupoCanonico } from '@/lib/utils';
import { CampoReais } from '@/components/campo-reais';
import { MSG_VALOR_INVALIDO, validarValor } from '@/lib/valor-reais';
import { formatoCarga } from '@/components/valor-carga';
import { useBaseAbatimento } from '@/hooks/use-base-abatimento';
import {
  analiticoDoExecutado, avisoForaDaEstrutura, avisoSemPlano, type EscopoAnalitico, PLANO_VAZIO, TOTAL_ANALITICO, consumirAbaOrcamento, excluirOutraReceita, planosForaDaEstrutura, LINHA_RECEITA_ORCADA, orcamentoConsolidado, outrasDoMes,
  ROTULO_RECEITA, ROTULO_SITUACAO, saldoDoPlano, salvarOrcado, salvarOutraReceita,
  casaFiltroSituacao, classeLinhaSemOrcamento, classeNomeSemOrcamento, FiltroSituacao, ROTULO_FILTRO_SEM_ORCAMENTO_COM_DESPESA, ROTULO_SEM_ORCAMENTO_COM_DESPESA,
  semOrcamentoComDespesa, semOrcamentoComDespesaDoGrupo, TODAS,
  type AbaOrcamento, type GrupoOrcamento, type LinhaOrcamento, type OutraReceita, type ResumoReceita,
} from '@/lib/orcamento';

const ABAS: [AbaOrcamento, string][] = [['resumo', 'Orçamento'], ['ajustar', 'Ajustar orçamento'], ['montar', 'Montar orçamento']];
const valorOuTraco = (v?: number) => (v === undefined || Math.abs(v) < 0.005 ? '—' : formatCurrency(v));
const th = 'py-2 px-2 font-medium text-right whitespace-nowrap';
const td = 'py-1.5 px-2 text-right font-mono text-xs whitespace-nowrap';
const pct = (v?: number) => (v === undefined ? '—' : `${v.toLocaleString('pt-BR')}%`);

/** Valor gravado para "Todas" (o orçado é único, para todas as empresas): é o que o campo edita. */
function gravado(linhas: LinhaOrcamento[], mes: string, tipo: 'despesa' | 'receita', linha: string) {
  const l = linhas.find(x => x.competencia === mes && x.tipo === tipo && x.empresa === TODAS && x.linha.trim().toLowerCase() === linha.trim().toLowerCase());
  return l ? Number(l.valor) : undefined;
}

/** Orçamento: guia 1 (resumo: orçado do grupo × executado, filtrável pela empresa do topo), guia 2 (ajustar o orçado,
 *  único por plano; só admin) e guia 3 (montar o orçamento do mês seguinte; admin e aprovador salvam). */
export function Orcamento() {
  const { mesAno, setMesAno, empresas, planoDespesas, modoCompetencia, empresaSelecionada } = useStore();
  // Filtro do topo: Executado, lançamentos sem plano e Receita real só da empresa; orçado sempre o do grupo.
  const empresaFiltro = empresaSelecionada && empresaSelecionada !== TODAS ? empresaSelecionada : null;
  const isAdmin = useIsAdmin();
  const [aba, setAba] = useState<AbaOrcamento>(() => consumirAbaOrcamento() ?? 'resumo');
  const [mostrarVazios, setMostrarVazios] = useState(false);
  const [filtroSituacao, setFiltroSituacao] = useState<FiltroSituacao>('todas');
  const [versao, setVersao] = useState(0);
  // Executado sempre por competência: o mês é a competência (inclui despesas pagas em qualquer data, até no mês seguinte).
  const modo = 'competencia' as const;
  const { movimentos, carregando, erro: erroMes } = useMovimentosDoPeriodo('competencia', [mesAno]);
  // Receita real: mesmo filtro da aba Receitas (Caixa = pela data de pagamento; Competência), mesma função.
  const modoReceita = modoCompetencia ? 'competencia' as const : 'caixa' as const;
  const { movimentos: movimentosReceita, carregando: carregandoReceita, erro: erroReceita } = useMovimentosDoPeriodo(modoCompetencia ? 'competencia' : 'pagamento', [mesAno]);
  const { tipos } = useTiposReceita();
  // Abatimento do Retorno: a mesma base das bordas do mês da aba Receitas.
  const baseAbatimento = useBaseAbatimento(mesAno);
  const orc = useOrcamentoDoMes(mesAno, versao);
  const podeEditar = isAdmin && orc.disponivel;
  const opcoesEmpresa = useMemo(() => [...new Set((empresas ?? []).map(e => grupoCanonico(e.nome) ?? e.nome))].sort((a, b) => a.localeCompare(b, 'pt-BR')), [empresas]);
  const c = useMemo(() => orcamentoConsolidado({ movimentos: movimentos ?? [], tipos, linhas: orc.linhas, outras: orc.outras, catalogo: planoDespesas ?? [], mes: mesAno, modo, receita: { movimentos: movimentosReceita ?? [], modo: modoReceita, baseAbatimento }, todasAsEmpresas: true, empresa: empresaFiltro ?? TODAS }),
    [movimentos, movimentosReceita, baseAbatimento, tipos, orc.linhas, orc.outras, planoDespesas, mesAno, modo, modoReceita, empresaFiltro]);
  // Orçamento: todas as empresas, para qualquer papel (a escrita por empresa continua no banco).
  const outras = useMemo(() => outrasDoMes(orc.outras, mesAno, TODAS, true), [orc.outras, mesAno]);

  const recarregar = () => setVersao(v => v + 1);
  // Analítico do Executado (clique no valor do plano, do subtotal do grupo ou do total geral).
  const [analitico, setAnalitico] = useState<{ escopo: EscopoAnalitico; valor: number } | null>(null);
  const abrirAnalitico = (escopo: EscopoAnalitico, valor: number) => setAnalitico({ escopo, valor });
  const salvar = async (linha: string, tipo: 'despesa' | 'receita', grupo: string | null, valor: number) => {
    try { await salvarOrcado(isAdmin, { competencia: mesAno, tipo, linha, grupo, empresa: TODAS, valor }); toast.success('Orçado salvo.'); recarregar(); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível salvar.'); }
  };
  const resumoVisivel = c.grupos
    .map(g => ({ ...g, planos: (mostrarVazios ? g.planos : g.planos.filter(p => p.executado !== 0 || (p.orcado ?? 0) !== 0))
      .filter(p => casaFiltroSituacao(saldoDoPlano(p.orcado, p.executado), filtroSituacao)) }))
    .filter(g => g.planos.length);
  const sitTotal = saldoDoPlano(c.totais.orcado || undefined, c.totais.executado);
  const fora = planosForaDaEstrutura(c.grupos);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2"><Target className="w-6 h-6 text-primary" /> Orçamento</h1>
        <p className="text-sm text-muted-foreground mt-1" data-subtitulo-orcamento>{empresaFiltro && aba !== 'montar' ? `Executado: ${empresaFiltro} · Orçado: grupo inteiro (todas as empresas)` : 'Consolidado de todas as empresas'} · Competência {formatCompetencia(mesAno)}{carregando || orc.carregando ? ' · carregando…' : ''}</p>
      </div>
      <div className="bg-card rounded-xl border shadow-sm p-4 flex items-end gap-3 flex-wrap">
        <label className="text-sm flex items-center gap-2 pb-2"><input type="checkbox" checked={mostrarVazios} onChange={e => setMostrarVazios(e.target.checked)} /> Mostrar planos sem valor</label>
        <label className="text-sm flex items-center gap-2 pb-2">Situação
          <select className="field" value={filtroSituacao} onChange={e => setFiltroSituacao(e.target.value as FiltroSituacao)} aria-label="Filtro de situação" data-filtro-situacao>
            <option value="todas">Todas</option><option value="extrapolado">Extrapolado</option><option value="dentro">Dentro do orçado</option>
            <option value="sem_orcamento">Sem orçamento</option><option value="sem_orcamento_com_despesa">{ROTULO_FILTRO_SEM_ORCAMENTO_COM_DESPESA}</option>
          </select></label>
        <p className="text-xs text-muted-foreground basis-full">
          Executado por competência: despesas da competência do mês com data de pagamento preenchida, pagas em qualquer data.
          {' '}Não entram: transferências entre filiais (planos Transferencias bancarias entre filiais e Repasse), retiradas de sócio e receitas. O orçado é um valor só por plano, para todas as empresas.
          {!orc.disponivel && !orc.carregando && ' Não foi possível ler o orçamento do banco: orçado vazio e edição desativada.'}
          {orc.disponivel && !isAdmin && ' Somente o administrador altera o orçado.'}
        </p>
      </div>

      {c.semPlano.qtd > 0 && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-900 rounded-lg p-3 text-sm text-amber-900 dark:text-amber-200 font-medium" role="alert" data-sem-plano={c.semPlano.qtd}>
          {avisoSemPlano(c.semPlano.qtd, c.semPlano.valor)}. Aparecem em "Sem grupo definido" como "{PLANO_VAZIO}" até o plano ser preenchido.
        </div>
      )}
      {fora.filter(p => p.plano !== PLANO_VAZIO).length > 0 && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-900 rounded-lg p-3 text-sm text-amber-900 dark:text-amber-200" role="alert" data-fora-estrutura={fora.length}>
          <p className="font-medium">{avisoForaDaEstrutura(fora.filter(p => p.plano !== PLANO_VAZIO).length)}</p>
          <p className="text-xs mt-1">Aparecem no fim, em "Sem grupo definido": {fora.filter(p => p.plano !== PLANO_VAZIO).map(p => p.plano).join(', ')}. O aviso fica até o plano entrar na estrutura ou o lançamento ser reclassificado.</p>
        </div>
      )}
      {!analitico && <div className="flex border-b border-border gap-1 text-sm" role="tablist" aria-label="Guias do orçamento">
        {ABAS.map(([valor, rotulo]) => (
          <button key={valor} type="button" role="tab" aria-selected={aba === valor} onClick={() => setAba(valor)} className={`cf-aba px-4 py-2 -mb-px border-b-2 ${aba === valor ? 'border-primary text-primary font-medium' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>{rotulo}</button>
        ))}
      </div>}

      {analitico && (
        <AnaliticoOrcamento mes={mesAno} escopo={analitico.escopo} valorClicado={analitico.valor} onVoltar={() => setAnalitico(null)}
          linhas={analiticoDoExecutado(movimentos ?? [], tipos, mesAno, analitico.escopo, true)} empresaInicial={empresaFiltro ?? TODAS} />
      )}

      {!analitico && aba === 'resumo' && (
        <div className="space-y-4">
          {empresaFiltro && (
            <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-900 rounded-lg p-3 text-sm text-amber-900 dark:text-amber-200" role="alert" data-aviso-empresa={empresaFiltro}>
              Saldo e % executado comparam o executado de {empresaFiltro} com o orçado do grupo inteiro; "Dentro do orçado" não significa que a empresa está dentro da parte dela. O mesmo vale para a Diferença de receita (receita real de {empresaFiltro} × receita orçada do grupo).
            </div>
          )}
          <QuadroReceita r={c.receita} modo={modoReceita} empresa={empresaFiltro} estado={{ carregando: carregandoReceita, erro: erroReceita }} />
          <Tabela rotulo="Orçamento por plano" cabecalho={empresaFiltro ? ['Orçado (grupo)', `Executado (${empresaFiltro})`, 'Saldo', '% executado', 'Situação'] : ['Orçado', 'Executado', 'Saldo', '% executado', 'Situação']} grupos={resumoVisivel}
            celulasGrupo={g => { const s = saldoDoPlano(g.orcado || undefined, g.executado); return [valorOuTraco(g.orcado), <LinkValor key="e" valor={g.executado} rotulo={`Analítico do grupo ${g.grupo}`} onClick={() => abrirAnalitico({ tipo: 'grupo', grupo: g.grupo }, g.executado)} />, s.saldo === undefined ? '—' : formatCurrency(s.saldo), pct(s.pct), '']; }}
            celulas={p => {
              const s = saldoDoPlano(p.orcado, p.executado);
              return [valorOuTraco(p.orcado), p.executado ? <LinkValor key="e" valor={p.executado} rotulo={`Analítico de ${p.plano}`} onClick={() => abrirAnalitico({ tipo: 'plano', plano: p.plano }, p.executado)} /> : '—', s.saldo === undefined ? '—' : formatCurrency(s.saldo), pct(s.pct),
                <span key="s" data-situacao={semOrcamentoComDespesa(s) ? 'sem_orcamento_com_despesa' : s.situacao} className={`text-[11px] font-sans ${s.situacao === 'extrapolado' ? 'text-red-700 dark:text-red-400 font-semibold' : semOrcamentoComDespesa(s) ? 'text-orange-700 dark:text-orange-400 font-semibold' : s.situacao === 'dentro' ? 'text-green-700 dark:text-green-400' : 'text-muted-foreground'}`}>{semOrcamentoComDespesa(s) ? ROTULO_SEM_ORCAMENTO_COM_DESPESA : ROTULO_SITUACAO[s.situacao]}</span>];
            }}
            classeLinha={p => { const s = saldoDoPlano(p.orcado, p.executado); return s.situacao === 'extrapolado' ? 'bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-300' : classeLinhaSemOrcamento(s); }}
            classeNome={p => classeNomeSemOrcamento(saldoDoPlano(p.orcado, p.executado))}
            rotuloSubtotal={g => { const n = semOrcamentoComDespesaDoGrupo(g); return n ? <span className="ml-2 text-[11px] font-semibold text-orange-700 dark:text-orange-400" data-subtotal-sem-orcamento={n}>{n} sem orçamento</span> : null; }}
            total={[valorOuTraco(c.totais.orcado), <LinkValor key="e" valor={c.totais.executado} rotulo="Analítico completo do mês" onClick={() => abrirAnalitico({ tipo: 'todos' }, c.totais.executado)} />, sitTotal.saldo === undefined ? '—' : formatCurrency(sitTotal.saldo), pct(sitTotal.pct), '']} />
          <ConferenciaExecutado mes={mesAno} grupos={c.grupos} total={c.totais.executado} empresa={empresaFiltro} estado={{ carregando, erro: erroMes }} />
        </div>
      )}

      {!analitico && aba === 'ajustar' && (
        <div className="space-y-4">
          <SecaoReceitaOrcada key={`${mesAno}|${versao}`} podeEditar={podeEditar} mes={mesAno} opcoesEmpresa={opcoesEmpresa}
            receitaGravada={gravado(orc.linhas, mesAno, 'receita', LINHA_RECEITA_ORCADA)}
            outras={outras} onSalvarReceita={v => salvar(LINHA_RECEITA_ORCADA, 'receita', null, v)} isAdmin={isAdmin} onAlterou={recarregar} />
          <Tabela rotulo="Orçado por plano" cabecalho={['Orçado (todas as empresas)']} grupos={c.grupos}
            celulasGrupo={g => [formatCurrency(g.orcado)]}
            celulas={p => {
              const exato = gravado(orc.linhas, mesAno, 'despesa', p.plano);
              return [<CampoValor key={`${mesAno}|${p.plano}|${exato ?? ''}|${podeEditar}`} valor={exato} desabilitado={!podeEditar} rotulo={`Orçado de ${p.plano}`} onSalvar={v => salvar(p.plano, 'despesa', p.grupo, v)} />];
            }}
            total={[formatCurrency(c.totais.orcado)]} />
        </div>
      )}

      {!analitico && aba === 'montar' && <MontarOrcamento mes={mesAno} movimentosMes={movimentos ?? []} carregandoMes={carregando} tipos={tipos} />}
    </div>
  );
}

/** Linha de verificação: total executado da competência × soma dos grupos e, quando houver, o total do analítico. */
export function ConferenciaExecutado({ mes, grupos, total, empresa, estado = {} }: { mes: string; grupos: GrupoOrcamento[]; total: number; empresa?: string | null; estado?: { carregando?: boolean; erro?: string } }) {
  const v = formatoCarga(estado);
  const somaGrupos = Math.round(grupos.reduce((s, g) => s + g.executado, 0) * 100) / 100;
  // O analítico enviado é do grupo inteiro: com empresa filtrada não é comparável.
  const analitico = empresa ? undefined : TOTAL_ANALITICO[mes];
  const difGrupos = Math.round((total - somaGrupos) * 100) / 100;
  const difAnalitico = analitico === undefined ? undefined : Math.round((total - analitico) * 100) / 100;
  const foraGrupo = grupos.find(g => g.grupo === 'Sem grupo definido');
  const mostrarFora = difGrupos !== 0 || (difAnalitico !== undefined && difAnalitico !== 0);
  return (
    <div className="bg-card rounded-xl border shadow-sm p-4 text-sm space-y-1" aria-label="Conferência do executado" data-conferencia>
      <div className="flex flex-wrap justify-between gap-2 font-semibold"><span>Total executado (competência {formatCompetencia(mes)}{empresa ? ` · ${empresa}` : ''})</span><span className="font-mono" data-total-executado>{v(total)}</span></div>
      <div className="flex flex-wrap justify-between gap-2"><span>Soma dos grupos</span><span className={`font-mono ${difGrupos === 0 ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400'}`} data-soma-grupos>{formatCurrency(somaGrupos)}{difGrupos === 0 ? ' ✓' : ` (diferença ${formatCurrency(difGrupos)})`}</span></div>
      {analitico !== undefined && <div className="flex flex-wrap justify-between gap-2"><span>Analítico enviado</span><span className={`font-mono ${difAnalitico === 0 ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400'}`} data-analitico>{formatCurrency(analitico)}{difAnalitico === 0 ? ' ✓' : ` (diferença ${formatCurrency(difAnalitico!)})`}</span></div>}
      {mostrarFora && <div className="flex flex-wrap justify-between gap-2 text-amber-800 dark:text-amber-300" data-fora-total><span>Linhas fora da estrutura (Sem grupo definido), para investigar</span><span className="font-mono">{formatCurrency(foraGrupo?.executado ?? 0)}</span></div>}
    </div>
  );
}

function LinkValor({ valor, rotulo, onClick }: { valor: number; rotulo: string; onClick: () => void }) {
  return <button type="button" onClick={onClick} aria-label={rotulo} title={rotulo} className="font-mono text-primary underline underline-offset-2 decoration-dotted hover:decoration-solid">{formatCurrency(valor)}</button>;
}

type LinhaP = GrupoOrcamento['planos'][number];
function Tabela({ rotulo, cabecalho, grupos, celulas, celulasGrupo, total, classeLinha, classeNome, rotuloSubtotal }: {
  rotulo: string; cabecalho: string[]; grupos: GrupoOrcamento[];
  celulas: (p: LinhaP) => React.ReactNode[]; celulasGrupo: (g: GrupoOrcamento) => React.ReactNode[]; total: React.ReactNode[]; classeLinha?: (p: LinhaP) => string;
  classeNome?: (p: LinhaP) => string; rotuloSubtotal?: (g: GrupoOrcamento) => React.ReactNode;
}) {
  return (
    <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
      <div className="overflow-auto max-h-[70vh]">
        <table className="w-full text-sm" aria-label={rotulo}>
          <thead className="bg-muted sticky top-0 z-10">
            <tr className="text-muted-foreground"><th className="py-2 px-3 font-medium text-left">Plano de contas</th>{cabecalho.map(c => <th key={c} className={th}>{c}</th>)}</tr>
          </thead>
          <tbody>
            {grupos.length === 0 && <tr><td colSpan={cabecalho.length + 1} className="py-6 text-center text-xs text-muted-foreground">Nenhum plano com valor no período. Marque "Mostrar planos sem valor" para ver todos.</td></tr>}
            {grupos.map(g => (
              <Fragment key={g.grupo}>
                <tr className="border-t-2 border-primary/30 bg-primary/10" data-grupo={g.grupo}>
                  <td colSpan={cabecalho.length + 1} className="py-2 px-3 text-xs font-bold uppercase tracking-wide text-primary">{g.grupo}</td>
                </tr>
                {g.planos.map(p => (
                  <tr key={p.plano} className={`border-t border-border/50 ${classeLinha?.(p) ?? ''}`} data-plano={p.plano}>
                    <td className={`py-1.5 px-3 pl-6 text-xs break-words [overflow-wrap:anywhere] ${classeNome?.(p) ?? ''}`}>{p.plano}</td>
                    {celulas(p).map((c, i) => <td key={i} className={td}>{c}</td>)}
                  </tr>
                ))}
                <tr className="border-t bg-muted/50 font-semibold" data-subtotal={g.grupo}>
                  <td className="py-1.5 px-3 text-xs">Subtotal {g.grupo}{rotuloSubtotal?.(g)}</td>
                  {celulasGrupo(g).map((c, i) => <td key={i} className={td}>{c}</td>)}
                </tr>
              </Fragment>
            ))}
          </tbody>
          <tfoot className="bg-muted font-semibold sticky bottom-0">
            <tr><td className="py-2 px-3 text-xs">Total geral</td>{total.map((c, i) => <td key={i} className={td} data-total-geral={i === 0 || undefined}>{c}</td>)}</tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

function CampoValor({ valor, placeholder, rotulo, onSalvar, desabilitado }: { valor?: number; placeholder?: string; rotulo: string; onSalvar: (v: number) => void; desabilitado?: boolean }) {
  return (
    <CampoReais value={valor ?? ''} placeholder={placeholder ?? '0,00'} aria-label={rotulo} disabled={desabilitado}
      className="w-32 text-right text-xs border rounded px-2 py-1 bg-background font-mono disabled:opacity-60 disabled:cursor-not-allowed"
      onBlur={e => {
        if (desabilitado) return;
        // Vazio = 0 (orçamento zerado); sem negativo; texto incompleto ("," sozinho) não grava.
        const { valor: v, erro } = validarValor(e.currentTarget.value, { zero: true, vazio: true });
        if (erro) { toast.error(MSG_VALOR_INVALIDO); return; }
        if ((v ?? 0) !== (valor ?? 0)) onSalvar(v ?? 0);
      }} />
  );
}

function QuadroReceita({ r, modo, empresa, estado = {} }: { r: ResumoReceita; modo: 'caixa' | 'competencia'; empresa?: string | null; estado?: { carregando?: boolean; erro?: string } }) {
  // Receita real/total/diferença vêm dos lançamentos do mês: esqueleto enquanto carregam, "—" depois de erro.
  const v = formatoCarga(estado);
  const itens: [string, ReactNode, string?][] = [
    ['Receita orçada', r.orcada === undefined ? '—' : formatCurrency(r.orcada), empresa ? 'grupo inteiro' : undefined],
    ['Receita real', v(r.real), `${modo === 'competencia' ? 'Competência' : 'Caixa'}${empresa ? ` · ${empresa}` : ''}`],
    ['Outras receitas', formatCurrency(r.outras), `não entra na receita${empresa ? ` · ${empresa}` : ''}`],
    ['Receita total', v(r.total)],
    ['Diferença de receita', r.diferenca === undefined ? '—' : v(r.diferenca)],
  ];
  const cor = r.situacao === 'abaixo' ? 'text-red-700 dark:text-red-400' : r.situacao === 'acima' ? 'text-green-700 dark:text-green-400' : 'text-muted-foreground';
  return (
    <div className="bg-card rounded-xl border shadow-sm p-4 space-y-2" aria-label="Receita do mês">
      <h3 className="font-display font-semibold">Receita</h3>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3">
        {itens.map(([rot, v, legenda]) => (
          <div key={rot} className="rounded-lg border p-3 min-w-0" data-card-receita={rot}>
            <p className="text-xs text-muted-foreground">{rot}</p>
            <p className={`font-mono font-semibold whitespace-nowrap ${rot === 'Diferença de receita' ? cor : ''}`}>{v}</p>
            {legenda && <p className="text-[11px] text-muted-foreground">{legenda}</p>}
          </div>
        ))}
      </div>
      <p className={`text-sm font-medium ${cor}`} data-situacao-receita={r.situacao}>{ROTULO_RECEITA[r.situacao]}</p>
      <p className="text-xs text-muted-foreground">Receita real = total do Resumo por tipo (Receitas · Receitas por dia e tipo) no mesmo mês, empresa e modo (Caixa/Competência). Receita total = real. Diferença = real − orçada (outras receitas não entram).</p>
    </div>
  );
}

function SecaoReceitaOrcada({ podeEditar, isAdmin, mes, opcoesEmpresa, receitaGravada, outras, onSalvarReceita, onAlterou }: {
  podeEditar: boolean; isAdmin: boolean; mes: string; opcoesEmpresa: string[]; receitaGravada?: number;
  outras: OutraReceita[]; onSalvarReceita: (v: number) => void; onAlterou: () => void;
}) {
  const empresaPadrao = opcoesEmpresa[0] ?? TODAS;
  const [nova, setNova] = useState<OutraReceita>({ competencia: mes, empresa: empresaPadrao, descricao: '', valor: 0 });
  const [edicao, setEdicao] = useState<Record<number, OutraReceita>>({});
  const [ocupado, setOcupado] = useState<string | null>(null);
  const executar = async (id: string, fn: () => Promise<void>, ok: string) => {
    setOcupado(id);
    try { await fn(); toast.success(ok); onAlterou(); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível salvar.'); }
    finally { setOcupado(null); }
  };
  const total = outras.reduce((s, o) => s + o.valor, 0);
  const seletorEmpresa = (valor: string, onChange: (v: string) => void, rotulo: string) => (
    <SelectBusca value={valor} onChange={e => onChange(e.target.value)} disabled={!podeEditar} className="field w-36" aria-label={rotulo}>
      <option>{TODAS}</option>{opcoesEmpresa.map(e => <option key={e}>{e}</option>)}
    </SelectBusca>
  );
  return (
    <div className="bg-card rounded-xl border shadow-sm p-4 space-y-3" aria-label="Receita orçada">
      <h3 className="font-display font-semibold">Receita</h3>
      <label className="text-sm flex items-center gap-3 flex-wrap">
        <span className="w-32">Receita orçada</span>
        <CampoValor valor={receitaGravada} desabilitado={!podeEditar} rotulo="Receita orçada" onSalvar={onSalvarReceita} />
        <span className="text-xs text-muted-foreground">{formatCompetencia(mes)} · todas as empresas</span>
      </label>
      <div className="space-y-2">
        <p className="text-sm font-medium">Outras receitas <span className="text-xs text-muted-foreground font-normal">(lançadas à mão; não entram na receita total nem na diferença)</span></p>
        {outras.length === 0 && <p className="text-xs text-muted-foreground">Nenhuma outra receita neste mês.</p>}
        {outras.map(o => {
          const r = edicao[o.id!] ?? o;
          const alterar = (m: Partial<OutraReceita>) => setEdicao(e => ({ ...e, [o.id!]: { ...r, ...m } }));
          return (
            <div key={o.id} className="flex flex-wrap items-center gap-2 border rounded-lg p-2" data-outra-receita={o.id}>
              <input value={r.descricao} onChange={e => alterar({ descricao: e.target.value })} readOnly={!podeEditar} className="field flex-1 min-w-[180px]" aria-label="Descrição da outra receita" />
              {seletorEmpresa(r.empresa, v => alterar({ empresa: v }), 'Empresa da outra receita')}
              <CampoReais value={r.valor || ''} onChange={(_, n) => alterar({ valor: n ?? 0 })} readOnly={!podeEditar} className="field w-32 text-right font-mono" aria-label="Valor da outra receita" />
              {podeEditar && <>
                <button type="button" disabled={!!ocupado || !edicao[o.id!]} onClick={() => executar(`s${o.id}`, async () => { if (validarValor(r.valor).erro) throw new Error(MSG_VALOR_INVALIDO); await salvarOutraReceita(isAdmin, r); }, 'Outra receita salva.')} className="p-1.5 rounded hover:bg-muted disabled:opacity-30" aria-label="Salvar outra receita">{ocupado === `s${o.id}` ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}</button>
                <button type="button" disabled={!!ocupado} onClick={() => window.confirm(`Excluir "${o.descricao}"?`) && executar(`e${o.id}`, () => excluirOutraReceita(isAdmin, o.id!), 'Outra receita excluída.')} className="p-1.5 rounded hover:bg-red-100 hover:text-red-700 disabled:opacity-30" aria-label="Excluir outra receita"><Trash2 className="w-4 h-4" /></button>
              </>}
            </div>
          );
        })}
        {podeEditar && (
          <div className="flex flex-wrap items-center gap-2 border border-dashed rounded-lg p-2">
            <input value={nova.descricao} onChange={e => setNova({ ...nova, descricao: e.target.value })} placeholder="Descrição" className="field flex-1 min-w-[180px]" aria-label="Descrição da nova outra receita" />
            {seletorEmpresa(nova.empresa, v => setNova({ ...nova, empresa: v }), 'Empresa da nova outra receita')}
            <CampoReais value={nova.valor || ''} onChange={(_, n) => setNova({ ...nova, valor: n ?? 0 })} placeholder="Valor" className="field w-32 text-right font-mono" aria-label="Valor da nova outra receita" />
            <button type="button" disabled={!!ocupado || !nova.descricao.trim()} onClick={() => executar('nova', async () => { if (validarValor(nova.valor).erro) throw new Error(MSG_VALOR_INVALIDO); await salvarOutraReceita(isAdmin, { ...nova, competencia: mes }); }, 'Outra receita incluída.')} className="px-3 py-2 rounded-lg bg-primary text-primary-foreground text-sm disabled:opacity-50"><Plus className="w-4 h-4 inline mr-1" />Incluir</button>
          </div>
        )}
        <p className="text-xs text-right">Total de outras receitas: <span className="font-mono font-semibold">{formatCurrency(total)}</span></p>
      </div>
    </div>
  );
}
