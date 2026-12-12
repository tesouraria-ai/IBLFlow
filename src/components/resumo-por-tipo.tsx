import { Aviso } from '@/components/ui/aviso';
'use client';
import { SelectBusca } from '@/components/select-busca';
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { useStore } from '@/lib/store';
import { useMovimentosDoPeriodo } from '@/hooks/use-periodo';
import { formatCompetencia, formatCurrency, grupoCanonico } from '@/lib/utils';
import { ehRetorno, type AbatimentoAplicado } from '@/lib/abatimento-retorno';
import { useBaseAbatimento } from '@/hooks/use-base-abatimento';
import { carregarTiposReceita, limparCacheTiposReceita, resumoEmpresasVisivel, resumoReceitasCompleto, resumoVisivel, TIPOS_PADRAO, type TipoReceita } from '@/lib/tipos-receita';
import { ehMesInteiro, periodoDoMes, textoPeriodo, type PeriodoMes } from '@/lib/periodo-mes';
import { FiltroPeriodoMes } from '@/components/filtro-periodo-mes';

const DIAS_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const fmtDia = (iso: string) => { const [a, m, d] = iso.split('-').map(Number); return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')} ${DIAS_SEMANA[new Date(a, m - 1, d).getDay()]}`; };
const valorOuTraco = (v?: number) => (v === undefined || Math.abs(v) < 0.005 ? '—' : formatCurrency(v));

const cent = (v: number) => Math.round(v * 100) / 100;
const somaValores = (l?: AbatimentoAplicado[]) => cent((l ?? []).reduce((s, a) => s + a.valor, 0));
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** Valor do Retorno com desconto: original riscado (menor, cinza) acima do valor descontado. */
function ValorAbatido({ original, valor }: { original: number; valor: ReactNode }) {
  return (
    <span className="inline-flex flex-col items-end leading-tight">
      <span className="line-through text-[10px] text-muted-foreground" data-retorno-original>{formatCurrency(original)}</span>
      <span>{valor}</span>
    </span>
  );
}

/** Ícone do desconto (abre/fecha o detalhe). */
function BotaoAbatimento({ aberto, rotulo, onClick }: { aberto: boolean; rotulo: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={rotulo} aria-expanded={aberto} data-icone-abatimento onClick={e => { e.stopPropagation(); onClick(); }}
      className="ml-1 inline-flex items-center justify-center w-4 h-4 rounded text-amber-700 dark:text-amber-400 hover:bg-amber-100 dark:hover:bg-amber-900/40 align-middle">
      <ChevronDown className={`w-3 h-3 transition-transform ${aberto ? 'rotate-180' : ''}`} />
    </button>
  );
}

/** "Retorno original R$ X − R$ Y = R$ Z". */
const LinhaOriginal = ({ original, abatido }: { original: number; abatido: number }) => (
  <p className="text-xs font-medium" data-retorno-conta>Retorno original {formatCurrency(original)} − {formatCurrency(abatido)} = {formatCurrency(cent(original - abatido))}</p>
);

/** Tipos de receita da configuração (padrões enquanto a tabela não existe). */
export function useTiposReceita(versao = 0) {
  const [estado, setEstado] = useState<{ tipos: TipoReceita[]; padrao: boolean; carregando: boolean }>({ tipos: TIPOS_PADRAO, padrao: true, carregando: true });
  useEffect(() => {
    let ativo = true;
    // Versão trocada (tipos alterados, Fechamento atualizado): lê de novo em vez de usar o cache.
    if (versao) limparCacheTiposReceita();
    carregarTiposReceita().then(r => { if (ativo) setEstado({ ...r, carregando: false }); });
    return () => { ativo = false; };
  }, [versao]);
  return estado;
}

/** Aba "Resumo por tipo" de Receitas: dia × tipo do mês (Caixa ou Competência) e, abaixo, empresa × tipo. O período
 *  (De/Até dentro do mês) vem da tela de Receitas, o mesmo da aba Lançamentos; sem ele, o mês inteiro. */
export function ResumoPorTipo({ periodo: periodoExterno, onPeriodo }: { periodo?: PeriodoMes; onPeriodo?: (p: PeriodoMes) => void } = {}) {
  const { mesAno, modoCompetencia, empresaSelecionada, empresas } = useStore(); // modo: botão do topo
  const [periodoLocal, setPeriodoLocal] = useState<PeriodoMes>(() => periodoDoMes(mesAno));
  useEffect(() => { if (!periodoExterno) setPeriodoLocal(periodoDoMes(mesAno)); }, [mesAno, periodoExterno]);
  const periodo = periodoExterno ?? periodoLocal;
  const setPeriodo = onPeriodo ?? setPeriodoLocal;
  // Mês inteiro não recorta (no modo Competência continuam os dias de outro mês da competência).
  const recorte = ehMesInteiro(periodo, mesAno) ? null : periodo;
  const [empresa, setEmpresa] = useState(empresaSelecionada || 'Todas');
  useEffect(() => { setEmpresa(empresaSelecionada || 'Todas'); }, [empresaSelecionada]);
  const modo = modoCompetencia ? 'competencia' : 'caixa';
  const { movimentos, carregando } = useMovimentosDoPeriodo(modoCompetencia ? 'competencia' : 'pagamento', [mesAno]);
  const { tipos, padrao } = useTiposReceita();
  const opcoesEmpresa = useMemo(() => [...new Set((empresas ?? []).map(e => grupoCanonico(e.nome) ?? e.nome))].sort((a, b) => a.localeCompare(b, 'pt-BR')), [empresas]);
  // Retorno abatido dos depósitos via boleto (mesmo dia e empresa): mesma função da Visão Geral. Só visualização.
  // Retorno e depósitos via boleto das bordas do mês: o abatimento passa para o próximo dia com Retorno (até 5 dias).
  const base = useBaseAbatimento(mesAno);
  const resumoCompleto = useMemo(() => resumoReceitasCompleto(movimentos ?? [], tipos, mesAno, modo, empresa, recorte, base), [movimentos, tipos, mesAno, modo, empresa, recorte, base]);
  const resumoTodas = useMemo(() => (empresa === 'Todas' ? resumoCompleto : resumoReceitasCompleto(movimentos ?? [], tipos, mesAno, modo, 'Todas', recorte, base)), [resumoCompleto, empresa, movimentos, tipos, mesAno, modo, recorte, base]);
  // Depósitos via boleto que não acharam Retorno em 5 dias (ou descontados só no mês seguinte): conferência.
  const semRetorno = resumoCompleto.semRetorno;
  const porDia = resumoCompleto.abatidosPorDia;
  const porEmpresa = resumoTodas.abatidosPorEmpresa;
  // Quadro por dia: sem as colunas "Sem tipo", "Depósitos" e "Outras Receitas"; só os dias com receita nas colunas
  // visíveis (e os dias com desconto, mesmo com o Retorno zerado).
  const resumo = useMemo(() => resumoVisivel(resumoCompleto, { dias: new Set(Object.keys(resumoCompleto.abatidosPorDia)) }), [resumoCompleto]);
  const linhas = resumo.dias;
  // Quadro por empresa: sem as colunas "Sem tipo" e "Depósitos"; totais só das colunas visíveis.
  const resumoEmpresas = useMemo(() => resumoEmpresasVisivel(resumoTodas, { empresas: new Set(Object.keys(resumoTodas.abatidosPorEmpresa)) }), [resumoTodas]);
  const colRetorno = resumo.colunas.find(c => ehRetorno(c));
  const colRetornoEmp = resumoEmpresas.colunas.find(c => ehRetorno(c));
  // Linha discreta: total descontado por empresa no período/filtro.
  const totaisPorEmpresa = useMemo(() => Object.entries(porEmpresa).filter(([e]) => empresa === 'Todas' || e === (grupoCanonico(empresa) ?? empresa))
    .map(([e, l]) => [e, somaValores(l)] as const).filter(([, v]) => v > 0).sort((a, b) => a[0].localeCompare(b[0], 'pt-BR')), [porEmpresa, empresa]);
  const totalAbatido = cent(totaisPorEmpresa.reduce((s, [, v]) => s + v, 0));
  const abatidoNoQuadro = cent(linhas.reduce((s, l) => s + somaValores(porDia[l.data]), 0));
  const abatidoEmpresas = cent(resumoEmpresas.empresas.reduce((s, e) => s + somaValores(porEmpresa[e.empresa]), 0));
  // Um dia / uma empresa aberto por vez.
  const [diaAberto, setDiaAberto] = useState<string | null>(null);
  const [empresaAberta, setEmpresaAberta] = useState<string | null>(null);
  useEffect(() => { setDiaAberto(null); setEmpresaAberta(null); }, [mesAno, empresa, periodo.de, periodo.ate, modo]);
  const original = resumoCompleto.retornoPorDiaEmpresa ?? {};
  /** Detalhe de um dia: Empresa | Depósito de | Valor | Retorno antes → depois (na ordem dos descontos). */
  const detalheDoDia = (dia: string) => {
    const restante: Record<string, number> = {};
    return (porDia[dia] ?? []).map(a => {
      const antes = restante[a.empresa] ?? original[`${dia}|${a.empresa}`] ?? 0;
      const depois = cent(antes - a.valor); restante[a.empresa] = depois;
      return { a, antes, depois };
    });
  };
  const th = 'py-2 px-2 font-medium text-right whitespace-nowrap';
  const td = 'py-1.5 px-2 text-right font-mono text-xs whitespace-nowrap';

  return (
    <div className="space-y-4">
      <div className="bg-card rounded-xl border shadow-sm p-4 flex items-end gap-3 flex-wrap">
        <label className="text-sm space-y-1"><span>Empresa</span>
          <SelectBusca value={empresa} onChange={e => setEmpresa(e.target.value)} className="field" aria-label="Empresa do resumo"><option>Todas</option>{opcoesEmpresa.map(e => <option key={e}>{e}</option>)}</SelectBusca>
        </label>
        <FiltroPeriodoMes mes={mesAno} periodo={periodo} onChange={setPeriodo} />
        <p className="text-sm font-medium basis-full" data-periodo-resumo>Período: {textoPeriodo(periodo)}</p>
        <p className="text-xs text-muted-foreground basis-full">
          {modoCompetencia
            ? `Competência ${formatCompetencia(mesAno)}: receitas dessa competência, no dia do pagamento (sem pagamento: vencimento). Dias do mês seguinte aparecem destacados.`
            : `Caixa ${formatCompetencia(mesAno)}: receitas pela data de pagamento dentro do mês; sem data de pagamento não entram.`}
          {' '}Só créditos; transferências entre contas do grupo ficam fora.{carregando ? ' Carregando…' : ''}
          {padrao ? ' Tipos padrão (configuração ainda não criada no banco).' : ''}
        </p>
      </div>

      <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
        <h3 className="text-base font-semibold px-4 pt-3 pb-2">Dia × tipo</h3>
        <div className="overflow-auto max-h-[70vh]" data-tabela="resumo-tipo">
          <table className="w-full text-sm" aria-label="Receitas por dia e tipo">
            <thead className="bg-muted sticky top-0 z-10">
              <tr className="text-muted-foreground">
                <th className="py-2 px-2 font-medium text-left whitespace-nowrap sticky left-0 bg-muted">Dia</th>
                {resumo.colunas.map(c => <th key={c} className={th}>{c}</th>)}
                <th className={th}>Total do dia</th>
              </tr>
            </thead>
            <tbody>
              {linhas.length === 0 && <tr><td colSpan={resumo.colunas.length + 2} className="py-4 text-center text-xs text-muted-foreground">Nenhuma receita no período.</td></tr>}
              {linhas.map(l => {
                const fora = !!l.foraDoMes;
                const abat = somaValores(porDia[l.data]);
                const aberto = diaAberto === l.data;
                const alternar = () => setDiaAberto(aberto ? null : l.data);
                return (
                  <Fragment key={l.data}>
                  <tr data-fora-do-mes={fora || undefined} data-dia={l.data} onClick={abat > 0 ? alternar : undefined}
                    className={`border-t border-border/50 ${fora ? 'italic text-muted-foreground' : 'hover:bg-muted/30'} ${abat > 0 ? 'cursor-pointer' : ''}`}>
                    <td className="py-1.5 px-2 text-xs whitespace-nowrap sticky left-0 bg-card">
                      {fmtDia(l.data)}{fora && <span className="ml-1.5 text-[10px] uppercase text-amber-800 dark:text-amber-300">{l.foraDoMes === 'proximo' ? 'próximo mês' : 'mês anterior'}</span>}
                    </td>
                    {resumo.colunas.map(c => (c === colRetorno && abat > 0
                      ? <td key={c} className={td} data-abatido>
                          <span className="inline-flex items-center"><ValorAbatido original={cent((l.valores[c] ?? 0) + abat)} valor={formatCurrency(l.valores[c] ?? 0)} />
                            <BotaoAbatimento aberto={aberto} rotulo={`Ver abatimento de ${ddmm(l.data)}`} onClick={alternar} /></span>
                        </td>
                      : <td key={c} className={td}>{valorOuTraco(l.valores[c])}</td>))}
                    <td className={`${td} font-semibold`}>{valorOuTraco(l.total)}</td>
                  </tr>
                  {aberto && (
                    <tr data-detalhe-dia={l.data} className="bg-muted/40">
                      <td colSpan={resumo.colunas.length + 2} className="px-4 py-2">
                        <LinhaOriginal original={cent((l.valores[colRetorno!] ?? 0) + abat)} abatido={abat} />
                        <table className="mt-1 text-xs" aria-label={`Abatimento de ${ddmm(l.data)}`}>
                          <thead className="text-muted-foreground"><tr><th className="text-left pr-4 font-medium">Empresa</th><th className="text-left pr-4 font-medium">Depósito de</th><th className="text-right pr-4 font-medium">Valor</th><th className="text-right font-medium">Retorno antes → depois</th></tr></thead>
                          <tbody>{detalheDoDia(l.data).map(({ a, antes, depois }, i) => (
                            <tr key={i} data-deposito-abatido>
                              <td className="pr-4">{a.empresa}</td>
                              <td className="pr-4">{ddmm(a.deposito.dia)}{a.deposito.dia !== a.dia && <span className="ml-1.5 text-[10px] uppercase rounded bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300 px-1" data-levado>levado</span>}</td>
                              <td className="pr-4 text-right font-mono">{formatCurrency(a.valor)}</td>
                              <td className="text-right font-mono">{formatCurrency(antes)} → {formatCurrency(depois)}</td>
                            </tr>
                          ))}</tbody>
                        </table>
                      </td>
                    </tr>
                  )}
                  </Fragment>
                );
              })}
            </tbody>
            <tfoot className="bg-muted font-semibold sticky bottom-0">
              <tr>
                <td className="py-2 px-2 text-xs sticky left-0 bg-muted">Total</td>
                {resumo.colunas.map(c => <td key={c} className={td} data-total-coluna={c}>{c === colRetorno && abatidoNoQuadro > 0
                  ? <ValorAbatido original={cent((resumo.totais[c] ?? 0) + abatidoNoQuadro)} valor={formatCurrency(resumo.totais[c] ?? 0)} />
                  : formatCurrency(resumo.totais[c] ?? 0)}</td>)}
                <td className={td} data-total-geral>{formatCurrency(resumo.total)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        {totalAbatido > 0 && (
          <p className="border-t px-4 py-2 text-xs text-muted-foreground" data-resumo-abatimento>
            Retorno abatido de depósitos via boleto: {totaisPorEmpresa.map(([e, v]) => `${e} ${formatCurrency(v)}`).join(' · ')} · Total {formatCurrency(totalAbatido)}
          </p>
        )}
        {semRetorno.length > 0 && (
          <Aviso tom="alerta" data-sem-retorno className="rounded-none border-x-0 border-b-0">
            <div className="space-y-1">
            <p className="text-sm font-medium text-amber-900 dark:text-amber-200">Depósitos via boleto sem Retorno no dia · {formatCurrency(semRetorno.reduce((s, a) => s + a.restante, 0))}</p>
            <p className="text-xs text-muted-foreground mb-1.5">Não foram descontados: a empresa não teve Retorno no dia do depósito nem nos 5 dias seguintes (ou o desconto cai no mês seguinte). Confira.</p>
            <ul className="text-xs space-y-0.5">
              {semRetorno.map(a => (
                <li key={`${a.dia}|${a.empresa}|${a.banco}|${a.filial}|${a.seraAbatidoEm ?? ''}`} className="flex flex-wrap gap-x-3" data-deposito-sem-retorno>
                  <span>{fmtDia(a.dia)}</span><span>{a.empresa}</span><span className="text-muted-foreground">{a.banco || 'sem conta'}</span><span className="font-mono">{formatCurrency(a.restante)}{a.restante < a.valor - 0.005 ? ` de ${formatCurrency(a.valor)}` : ''}</span>
                  <span className="text-muted-foreground" data-sera-abatido={a.seraAbatidoEm}>{a.seraAbatidoEm ? `será abatido em ${fmtDia(a.seraAbatidoEm)}` : 'sem Retorno em 5 dias'}</span>
                </li>
              ))}
            </ul>
          </div>
          </Aviso>
        )}
      </div>

      <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
        <h3 className="text-base font-semibold px-4 pt-3 pb-2">Resumo por empresa · {modoCompetencia ? 'Competência' : 'Caixa'} {formatCompetencia(mesAno)} · {textoPeriodo(periodo)}</h3>
        <div className="overflow-auto" data-tabela="resumo-empresa">
          <table className="w-full text-sm" aria-label="Receitas por empresa e tipo">
            <thead className="bg-muted">
              <tr className="text-muted-foreground">
                <th className="py-2 px-2 font-medium text-left whitespace-nowrap sticky left-0 bg-muted">Empresa</th>
                {resumoEmpresas.colunas.map(c => <th key={c} className={th}>{c}</th>)}
                <th className={th}>Total</th>
              </tr>
            </thead>
            <tbody>
              {resumoEmpresas.empresas.length === 0 && <tr><td colSpan={resumoEmpresas.colunas.length + 2} className="py-4 text-center text-xs text-muted-foreground">Nenhuma receita no período.</td></tr>}
              {resumoEmpresas.empresas.map(e => {
                const lista = porEmpresa[e.empresa] ?? [];
                const abat = somaValores(lista);
                const aberto = empresaAberta === e.empresa;
                const alternar = () => setEmpresaAberta(aberto ? null : e.empresa);
                return (
                  <Fragment key={e.empresa}>
                  <tr data-empresa={e.empresa} onClick={abat > 0 ? alternar : undefined} className={`border-t border-border/50 ${empresa !== 'Todas' && e.empresa === (grupoCanonico(empresa) ?? empresa) ? 'bg-primary/5' : ''} ${abat > 0 ? 'cursor-pointer hover:bg-muted/30' : ''}`}>
                    <td className="py-1.5 px-2 text-xs whitespace-nowrap sticky left-0 bg-card">{e.empresa}</td>
                    {resumoEmpresas.colunas.map(c => (c === colRetornoEmp && abat > 0
                      ? <td key={c} className={td} data-abatido>
                          <span className="inline-flex items-center"><ValorAbatido original={cent((e.valores[c] ?? 0) + abat)} valor={formatCurrency(e.valores[c] ?? 0)} />
                            <BotaoAbatimento aberto={aberto} rotulo={`Ver abatimento de ${e.empresa}`} onClick={alternar} /></span>
                        </td>
                      : <td key={c} className={td}>{valorOuTraco(e.valores[c])}</td>))}
                    <td className={`${td} font-semibold`}>{valorOuTraco(e.total)}</td>
                  </tr>
                  {aberto && (
                    <tr data-detalhe-empresa={e.empresa} className="bg-muted/40">
                      <td colSpan={resumoEmpresas.colunas.length + 2} className="px-4 py-2">
                        <LinhaOriginal original={cent((e.valores[colRetornoEmp!] ?? 0) + abat)} abatido={abat} />
                        <table className="mt-1 text-xs" aria-label={`Abatimento de ${e.empresa}`}>
                          <thead className="text-muted-foreground"><tr><th className="text-left pr-4 font-medium">Depósito de</th><th className="text-left pr-4 font-medium">Descontado em</th><th className="text-right font-medium">Valor</th></tr></thead>
                          <tbody>{[...lista].sort((x, y) => x.dia.localeCompare(y.dia) || x.deposito.dia.localeCompare(y.deposito.dia)).map((a, i) => (
                            <tr key={i} data-deposito-abatido>
                              <td className="pr-4">{ddmm(a.deposito.dia)}{a.deposito.dia !== a.dia && <span className="ml-1.5 text-[10px] uppercase rounded bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300 px-1" data-levado>levado</span>}</td>
                              <td className="pr-4">{ddmm(a.dia)}</td>
                              <td className="text-right font-mono">{formatCurrency(a.valor)}</td>
                            </tr>
                          ))}</tbody>
                        </table>
                      </td>
                    </tr>
                  )}
                  </Fragment>
                );
              })}
            </tbody>
            {resumoEmpresas.empresas.length > 0 && (
              <tfoot className="bg-muted font-semibold">
                <tr>
                  <td className="py-2 px-2 text-xs sticky left-0 bg-muted">Total</td>
                  {resumoEmpresas.colunas.map(c => <td key={c} className={td}>{c === colRetornoEmp && abatidoEmpresas > 0
                    ? <ValorAbatido original={cent((resumoEmpresas.totais[c] ?? 0) + abatidoEmpresas)} valor={formatCurrency(resumoEmpresas.totais[c] ?? 0)} />
                    : formatCurrency(resumoEmpresas.totais[c] ?? 0)}</td>)}
                  <td className={td}>{formatCurrency(resumoEmpresas.total)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}
