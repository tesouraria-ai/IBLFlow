'use client';
import { IndicadorCarregamento } from '@/components/indicador-carregamento';
import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { formatoCarga } from '@/components/valor-carga';
import { AlertTriangle, Check, ChevronDown, ChevronLeft, ChevronRight, Download, History, Info, Loader2, Lock, Plus, RefreshCw, Scale, Trash2 } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useStore } from '@/lib/store';
import { useApuracaoDoMes } from '@/hooks/use-apuracao-mes';
import { useIsAdmin } from '@/hooks/use-is-admin';
import { useMovimentosDoPeriodo, useResumoMes } from '@/hooks/use-periodo';
import { formatCurrency, formatDate } from '@/lib/utils';
import { exibirCompetencia, normalizarCompetencia } from '@/lib/competencia';
import { ultimosMeses } from '@/lib/fichas';
import { gerarXlsx } from '@/lib/xlsx-writer';
import { supabase } from '@/integrations/supabase/client';
import { SeletorCompetencia, useFichas } from './fichas';
import { resultadoDoMes, totalDoGrupo,
  aplicarFechamentos, apurarMes, carregarFechamentosApuracao, carregarManuais, contaDaApuracao, EMPRESA_GRUPO, empresaDaConta, empresasDoApp, excluirManual,
  fecharMesApuracao, linhasDaPlanilha, mesAnterior, mesSeguinte, pendenciasDeConciliacao, ROTULO_GRUPO, salvarManual,
  type Apuracao, type ApuracaoEmpresa, type FechamentoApuracao, type LinhaApuracao, type LinhaManual, type PendenciaConta,
} from '@/lib/apuracao-saldos';
import type { ContaBancaria } from '@/lib/types';
import {
  carregarSaldosInformados, diferencaSaldo, gravadoDe, lerValorDigitado, salvarSaldosInformados, saldosPorEmpresa, textoAlteradoPor,
  type RegistroSaldo, type SaldoInformado, type SaldosEmpresa,
} from '@/lib/saldos-contas';
import { aberturaDaConta, saldoFinalDaConta } from '@/lib/saldo-final-conta';
import { contaDeTodasEmpresas, mesmaConta, mesmaEmpresa } from '@/lib/utils';
import { useNomesUsuarios } from '@/hooks/use-nomes-usuarios';
import { CampoReais } from '@/components/campo-reais';
import { MSG_VALOR_INVALIDO, validarValor } from '@/lib/valor-reais';

const moeda = (v: number) => formatCurrency(Math.round(v * 100) / 100);
type Executar = (acao: () => Promise<void>, ok: string) => Promise<void>;


/** Apuração de Saldos: aba Resumo (uma linha por empresa) e uma aba por empresa (entradas e saídas pela competência,
 *  fichas dos sócios, linhas manuais, saldo final das contas, pendências de conciliação, fechamento e .xlsx). */
export function ApuracaoSaldos() {
  const mes = normalizarCompetencia(useStore(s => s.mesAno)) || ultimosMeses()[0];
  const setMes = useStore(s => s.setMesAno);
  const empresasStore = useStore(s => s.empresas);
  const bancos = useStore(s => s.bancos);
  const agregados = useStore(s => s.agregados);
  const carregarAgregados = useStore(s => s.carregarAgregados);
  const isAdmin = useIsAdmin();

  const { apuracao, calculado, extra, chave, setVersao, recarregar, empresas, pendencias, carregando, estadoCarga, calculadoDe } = useApuracaoDoMes(mes);
  const [aba, setAba] = useState<string>('resumo');
  useEffect(() => { if (aba !== 'resumo' && !empresas.includes(aba)) setAba('resumo'); }, [empresas, aba]);

  const saldosDaAba = useMemo(() => (aba === 'resumo' ? null : saldosPorEmpresa({ empresas: [aba], bancos: bancos ?? [], mes, informados: extra.informados, saldoFinalDe: calculadoDe })[0]),
    [aba, bancos, mes, extra.informados, calculadoDe]);

  // "alterado por <nome>": o usuário logado ("você"); os demais pelo nome (lista id → nome, em cache na sessão, para todos).
  const [usuarioAtual, setUsuarioAtual] = useState<string | null>(null);
  useEffect(() => {
    let ativo = true;
    supabase.auth.getUser().then(r => { if (ativo) setUsuarioAtual(r.data.user?.id ?? null); }).catch(() => {});
    return () => { ativo = false; };
  }, []);
  const { nomes } = useNomesUsuarios();
  const quem = useMemo(() => ({ usuarioAtual, nomes }), [usuarioAtual, nomes]);

  const [salvando, setSalvando] = useState(false);
  const [mensagem, setMensagem] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);
  const executar: Executar = async (acao, ok) => {
    setSalvando(true); setMensagem(null);
    try { await acao(); setMensagem({ tipo: 'ok', texto: ok }); setVersao(v => v + 1); }
    catch (e: any) { setMensagem({ tipo: 'erro', texto: e?.message ?? 'Não foi possível gravar.' }); }
    finally { setSalvando(false); }
  };
  /** Apuração só da empresa da aba (+ o bloco do grupo): base do fechamento e do .xlsx da aba. */
  const daEmpresa = (a: Apuracao, empresa: string): Apuracao => {
    const empresasDaAba = a.empresas.filter(x => x.empresa === empresa);
    return { ...a, empresas: empresasDaAba, total: Math.round((empresasDaAba.reduce((t, x) => t + x.saldo, 0) + a.grupo.saldo) * 100) / 100 };
  };
  const exportar = (empresa: string) => {
    const url = URL.createObjectURL(new Blob([gerarXlsx(linhasDaPlanilha(daEmpresa(apuracao, empresa)), exibirCompetencia(mes).replace('/', '.'))], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = document.createElement('a'); a.href = url; a.download = `saldos_${empresa.replace(/\W+/g, '_')}_${mes}.xlsx`; a.click(); URL.revokeObjectURL(url);
  };
  const blocoDaAba = apuracao.empresas.find(x => x.empresa === aba);

  return (
    <CargaApuracao.Provider value={estadoCarga}>
    <div className="space-y-6">
      <IndicadorCarregamento ativo={!!carregando} texto="Carregando…" />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2"><Scale className="w-6 h-6 text-primary" /> Apuração de Saldos</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Entradas e saídas por empresa na competência {exibirCompetencia(mes)} e saldo final das contas
            {carregando && <span className="inline-flex items-center gap-1 ml-2"><Loader2 className="w-3.5 h-3.5 animate-spin" /> carregando…</span>}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => setMes(mesAnterior(mes))} className="p-1.5 rounded-lg border hover:bg-muted" aria-label="Mês anterior"><ChevronLeft className="w-4 h-4" /></button>
            <SeletorCompetencia value={mes} onChange={setMes} rotulo="Mês da apuração" />
            <button type="button" onClick={() => setMes(mesSeguinte(mes))} className="p-1.5 rounded-lg border hover:bg-muted" aria-label="Próximo mês"><ChevronRight className="w-4 h-4" /></button>
          </div>
          <button type="button" onClick={recarregar} className="text-sm px-3 py-1.5 rounded-lg border flex items-center gap-1.5 hover:bg-muted"><RefreshCw className="w-4 h-4" /> Atualizar</button>
        </div>
      </div>

      {extra.erro && <p className="text-sm text-destructive">{extra.erro}</p>}
      {mensagem && <p role="status" className={`text-sm ${mensagem.tipo === 'erro' ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-400'}`}>{mensagem.texto}</p>}
      {extra.erroSaldos && extra.chave === chave && <p className="text-sm text-destructive" role="alert" data-erro-saldos>{extra.erroSaldos}</p>}

      <div className="flex flex-wrap border-b border-border gap-1 text-sm" role="tablist" aria-label="Apuração por empresa">
        {[['resumo', 'Resumo'] as const, ...empresas.map(e => [e, e] as const)].map(([valor, rotulo]) => (
          <button key={valor} type="button" role="tab" aria-selected={aba === valor} onClick={() => setAba(valor)} data-aba={valor}
            className={`cf-aba px-4 py-2 -mb-px border-b-2 inline-flex items-center gap-1.5 ${aba === valor ? 'border-primary text-primary font-medium' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>
            {rotulo}{valor !== 'resumo' && (pendencias[valor]?.length ?? 0) > 0 && <AlertTriangle className="w-3.5 h-3.5 text-amber-600" aria-label="Pendência de conciliação" />}
          </button>
        ))}
      </div>

      {aba === 'resumo'
        ? <ResumoEmpresas apuracao={apuracao} mes={mes} pendencias={pendencias} onAbrir={setAba} />
        : blocoDaAba && (
          <div className="space-y-4" role="tabpanel" aria-label={`Apuração ${aba}`} data-painel-empresa={aba}>
            <AvisoPendencias pendencias={pendencias[aba] ?? []} />
            <div className="flex flex-wrap items-center gap-2 justify-end">
              {apuracao.fechados[aba] && <span className="text-xs flex items-center gap-1 text-emerald-800 dark:text-emerald-300 mr-auto" data-fechado><Lock className="w-3.5 h-3.5" /> Fechado em {formatDate(apuracao.fechados[aba].fechadoEm.slice(0, 10))}: valores gravados.</span>}
              <button type="button" onClick={() => exportar(aba)} disabled={carregando} className="text-sm px-3 py-1.5 rounded-lg border flex items-center gap-1.5 hover:bg-muted disabled:opacity-50"><Download className="w-4 h-4" /> Exportar .xlsx</button>
              {isAdmin && (
                <button type="button" disabled={salvando || carregando} onClick={() => executar(() => fecharMesApuracao(daEmpresa(calculado, aba), isAdmin), apuracao.fechados[aba] ? `Fechamento de ${aba} atualizado.` : `Mês ${exibirCompetencia(mes)} fechado para ${aba}.`)}
                  className="text-sm px-3 py-1.5 rounded-lg border border-primary text-primary hover:bg-primary/10 flex items-center gap-1.5 disabled:opacity-50">
                  <Lock className="w-4 h-4" /> {apuracao.fechados[aba] ? 'Atualizar fechamento' : 'Fechar mês'}
                </button>
              )}
            </div>
            {!extra.manuaisDisponivel && extra.chave === chave && <p className="text-sm text-amber-700 dark:text-amber-400">Linhas manuais e fechamento ainda indisponíveis: as tabelas da apuração não existem no banco (migração pendente). O cálculo automático funciona normalmente.</p>}
            <BlocoEmpresa key={`${aba}-${mes}-${extra.chave}`} bloco={blocoDaAba} mes={mes} fechado={!!apuracao.fechados[aba]} editavel={isAdmin && extra.manuaisDisponivel && !apuracao.fechados[aba]} salvando={salvando} executar={executar}
              saldos={saldosDaAba ?? undefined} editavelSaldos={extra.chave === chave} quem={quem} comPendencia={new Set((pendencias[aba] ?? []).map(p => p.conta))}
              explicacao={<NotaCompetencia mes={mes} />} />
            <BlocoEmpresa bloco={apuracao.grupo} mes={mes} fechado={!!apuracao.fechados[EMPRESA_GRUPO]} editavel={isAdmin && extra.manuaisDisponivel && !apuracao.fechados[EMPRESA_GRUPO]} salvando={salvando} executar={executar}
              titulo="Fichas dos sócios (grupo · não entra no saldo da empresa)" />
          </div>
        )}
    </div>
    </CargaApuracao.Provider>
  );
}

/** Estado das cargas da tela (lançamentos do mês, fichas, linhas manuais/saldos) para os totais. */
const CargaApuracao = createContext<{ carregando?: boolean; erro?: string }>({});
/** Valor de total: esqueleto ao carregar, "—" depois de erro, senão em reais. */
function Total({ valor }: { valor: number }) { return <>{formatoCarga(useContext(CargaApuracao))(valor, moeda)}</>; }

/** Aba Resumo: uma linha por empresa com total de entradas, total de saídas e saldo do mês (e o indicador de pendência). */
function ResumoEmpresas({ apuracao, mes, pendencias, onAbrir }: { apuracao: Apuracao; mes: string; pendencias: Record<string, PendenciaConta[]>; onAbrir: (empresa: string) => void }) {
  return (
    <section className="bg-card rounded-xl border shadow-sm overflow-hidden" role="tabpanel" aria-label="Resumo por empresa" data-resumo-empresas>
      <h2 className="px-4 py-3 border-b font-display font-semibold">Resumo · competência {exibirCompetencia(mes)}</h2>
      <div className="overflow-x-auto"><table className="w-full text-sm" aria-label="Resumo da apuração por empresa">
        <thead className="bg-muted/50 text-muted-foreground"><tr>
          <th className="text-left p-2">Empresa</th><th className="text-right p-2">Total de entradas</th><th className="text-right p-2">Total de saídas</th><th className="text-right p-2">Resultado do mês</th>
        </tr></thead>
        <tbody>{apuracao.empresas.map(x => {
          const dias = (pendencias[x.empresa] ?? []).reduce((t, p) => t + p.dias.length, 0);
          return (
            <tr key={x.empresa} className="border-t" data-resumo-empresa={x.empresa}>
              <td className="p-2">
                <button type="button" onClick={() => onAbrir(x.empresa)} className="hover:underline text-left">{x.empresa}</button>
                {dias > 0 && <span className="ml-2 inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300" data-indicador-pendencia
                  title="Dias com lançamento do extrato não conciliado"><AlertTriangle className="w-3 h-3" /> {dias} dia(s) com pendência de conciliação</span>}
              </td>
              <td className="p-2 text-right font-mono" data-total-entradas>{x.calculando ? <Calculando /> : <Total valor={x.totalEntradas} />}</td>
              <td className="p-2 text-right font-mono" data-total-saidas>{<Total valor={x.totalSaidas} />}</td>
              <td className={`p-2 text-right font-mono font-semibold ${resultadoDoMes(x) < 0 ? 'text-red-600 dark:text-red-400' : ''}`} data-resultado-mes>{x.calculando ? <Calculando /> : <Total valor={resultadoDoMes(x)} />}</td>
            </tr>
          );
        })}</tbody>
        {apuracao.empresas.length > 0 && (() => {
          const t = totalDoGrupo(apuracao.empresas);
          return (
            <tfoot><tr className="border-t-2 font-bold bg-muted/30" data-total-grupo>
              <td className="p-2">Total do grupo</td>
              <td className="p-2 text-right font-mono" data-total-grupo-entradas>{t.calculando ? <Calculando /> : <Total valor={t.totalEntradas} />}</td>
              <td className="p-2 text-right font-mono" data-total-grupo-saidas>{<Total valor={t.totalSaidas} />}</td>
              <td className={`p-2 text-right font-mono ${t.resultado < 0 ? 'text-red-600 dark:text-red-400' : ''}`} data-total-grupo-resultado>{t.calculando ? <Calculando /> : <Total valor={t.resultado} />}</td>
            </tr></tfoot>
          );
        })()}
      </table></div>
    </section>
  );
}

/** Aviso de pendência de conciliação da empresa: por conta, os dias com extrato não conciliado. */
function AvisoPendencias({ pendencias }: { pendencias: PendenciaConta[] }) {
  if (!pendencias.length) return null;
  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-200" role="alert" data-aviso-pendencia>
      <p className="font-medium flex items-center gap-1.5"><AlertTriangle className="w-4 h-4" /> Pendência de conciliação</p>
      <ul className="mt-1 space-y-0.5 text-xs">
        {pendencias.map(p => (
          <li key={p.conta} data-pendencia-conta={p.conta}>
            <strong>{p.conta}</strong>: {p.dias.map(d => `${formatDate(d.data)} (${d.quantidade})`).join(', ')} · extrato importado até {formatDate(p.ultimaData)}
          </li>
        ))}
      </ul>
    </div>
  );
}

type Quem = { usuarioAtual: string | null; nomes: Record<string, string> };

/** Como a apuração é calculada (antes, um parágrafo no topo da aba; agora no ícone de informação ao lado do título). */
function NotaCompetencia({ mes }: { mes: string }) {
  return (
    <>
      <strong>Resultado do mês</strong> = Total entradas − Total saídas (a linha SALDO da planilha de fechamento).
      <strong> Entradas</strong> = saldo final das contas bancárias (informado; sem ele, o calculado conciliado) + caixa Dinheiro + receitas e retornos de competência {exibirCompetencia(mes)} pagos no mês seguinte ou depois + receitas
      lançadas manualmente não conciliadas + linhas manuais. <strong>Saídas</strong> = despesas, retiradas e saídas conciliadas direto no extrato (sem despesa de Contas a Pagar) de competência {exibirCompetencia(mes)} pagas
      no mês seguinte ou depois + linhas manuais. O que foi pago dentro do mês já está no saldo e não entra de novo.
    </>
  );
}

/** Ícone de informação com o texto num popover (clique ou toque; também abre pelo teclado). */
function InfoPopover({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="p-0.5 rounded text-muted-foreground hover:text-foreground hover:bg-muted" aria-label={rotulo} title={rotulo}><Info className="w-4 h-4" /></button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-96 max-w-[calc(100vw-2rem)] text-xs leading-relaxed font-normal" data-nota-competencia>{children}</PopoverContent>
    </Popover>
  );
}

function BlocoEmpresa({ bloco, mes, fechado, editavel, salvando, executar, titulo, saldos, editavelSaldos = false, quem, comPendencia, explicacao }: {
  bloco: ApuracaoEmpresa; mes: string; fechado: boolean; editavel: boolean; salvando: boolean; executar: Executar; titulo?: string;
  saldos?: SaldosEmpresa; editavelSaldos?: boolean; quem?: Quem; comPendencia?: Set<string>;
  /** Texto de "como é calculado", no ícone de informação ao lado do título. */
  explicacao?: ReactNode;
}) {
  const grupo = bloco.empresa === EMPRESA_GRUPO;
  const resultado = resultadoDoMes(bloco);
  const controles = useSaldosNasEntradas(saldos, mes, editavelSaldos, salvando, executar, quem, comPendencia);
  return (
    <section className="bg-card rounded-xl border shadow-sm overflow-hidden" aria-label={`Apuração ${bloco.empresa}`} data-empresa={bloco.empresa}>
      <div className="px-4 py-3 border-b flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display font-semibold flex items-center gap-2">{titulo ?? `${bloco.empresa} · entradas e saídas da competência`}
          {explicacao && <InfoPopover rotulo="Como a apuração é calculada">{explicacao}</InfoPopover>}
          {fechado && <Lock className="w-4 h-4 text-emerald-700" aria-label="Mês fechado" />}</h2>
        <span className="text-base text-right">Resultado do mês: <strong className={`font-mono text-lg ${resultado < 0 ? 'text-red-600 dark:text-red-400' : ''}`} data-resultado-mes>{bloco.calculando ? <Calculando /> : <Total valor={resultado} />}</strong></span>
      </div>
      <div className="grid md:grid-cols-2 divide-y md:divide-y-0 md:divide-x">
        <Lado titulo="ENTRADAS" tipo="entrada" linhas={bloco.entradas} total={bloco.totalEntradas} calculando={bloco.calculando} empresa={bloco.empresa} mes={mes} editavel={editavel} salvando={salvando} executar={executar} vazio={grupo ? 'Sem entradas do grupo.' : 'Sem entradas.'}
          renderLinha={controles?.linha} rodape={controles?.rodape} colunasSaldo={!!controles} />
        <Lado titulo="SAÍDAS" tipo="saida" linhas={bloco.saidas} total={bloco.totalSaidas} empresa={bloco.empresa} mes={mes} editavel={editavel} salvando={salvando} executar={executar} vazio="Sem saídas." />
      </div>
      {/* Rodapé: Total entradas − Total saídas (como a linha SALDO da planilha de fechamento). */}
      <div className="border-t px-4 py-2 flex flex-wrap items-baseline justify-end gap-x-6 gap-y-1 text-sm" data-rodape-saldo>
        <span className="text-muted-foreground">Total entradas <span className="font-mono">{bloco.calculando ? <Calculando /> : <Total valor={bloco.totalEntradas} />}</span></span>
        <span className="text-muted-foreground">Total saídas <span className="font-mono">{<Total valor={bloco.totalSaidas} />}</span></span>
        <span className="font-semibold">Resultado do mês <span className={`font-mono ${resultado < 0 ? 'text-red-600 dark:text-red-400' : ''}`} data-resultado-mes-rodape>{bloco.calculando ? <Calculando /> : <Total valor={resultado} />}</span></span>
      </div>
      {(bloco.informativos?.length ?? 0) > 0 && (
        // Informativo: mostrado, mas fora dos totais e do saldo do mês.
        <div className="border-t p-3" data-informativos>
          <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">Informativo (fora dos totais)</p>
          <table className="w-full text-sm" aria-label={`Informativo ${bloco.empresa}`}><tbody>
            {bloco.informativos!.map(l => (
              <tr key={l.chave} className="border-t border-border/50" data-informativo={l.chave}>
                <td className="py-1 pr-2 text-muted-foreground" title={l.detalhe}>{ROTULO_GRUPO[l.grupo]} · {l.descricao}</td>
                <td className="py-1 text-right font-mono text-xs whitespace-nowrap text-muted-foreground">{moeda(l.valor)}</td>
              </tr>
            ))}
          </tbody></table>
        </div>
      )}
    </section>
  );
}

function Lado({ titulo, tipo, linhas, total, empresa, mes, editavel, salvando, executar, vazio, renderLinha, rodape, calculando, colunasSaldo = false }: {
  titulo: string; tipo: 'entrada' | 'saida'; linhas: LinhaApuracao[]; total: number; empresa: string; mes: string; editavel: boolean; salvando: boolean; vazio: string;
  /** Total ainda incompleto (saldo calculado de alguma conta carregando): mostra "calculando…". */
  calculando?: boolean;
  executar: Executar;
  /** Linha própria (saldo final das contas e caixa Dinheiro, com os controles); null = linha comum. */
  renderLinha?: (l: LinhaApuracao, colunas: number) => ReactNode | null;
  rodape?: ReactNode;
  /** ENTRADAS com as contas: Conta | Saldo informado | Acumulado | ícones (as outras linhas usam a coluna do valor). */
  colunasSaldo?: boolean;
}) {
  const [nova, setNova] = useState<{ descricao: string; valor: string } | null>(null);
  const [abertos, setAbertos] = useState<Record<string, boolean>>({});
  const salvar = (l: Pick<LinhaApuracao, 'chave' | 'descricao'>, valor: number) => executar(() => salvarManual({ empresa, competencia: mes, tipo, chave: l.chave, descricao: l.descricao, valor }, true), 'Valor gravado.');
  const grupos = [...new Set(linhas.map(l => l.grupo))];
  const colunas = colunasSaldo ? 4 : editavel ? 3 : 2;
  return (
    <div className="p-3">
      <table className="w-full text-[13px]" aria-label={`${titulo} ${empresa}`}>
        <thead><tr className="text-muted-foreground text-xs">
          <th className="text-left font-medium py-1">{titulo}</th>
          {colunasSaldo && <th className="text-right font-medium py-1 px-1 w-[118px]">Saldo informado</th>}
          <th className="text-right font-medium py-1">{colunasSaldo ? 'Acumulado' : 'Valor'}</th>
          {(colunasSaldo || editavel) && <th className={colunasSaldo ? 'w-[80px]' : 'w-8'} />}
        </tr></thead>
        <tbody>
          {linhas.length === 0 && <tr><td colSpan={colunas} className="py-2 text-xs text-muted-foreground">{vazio}</td></tr>}
          {grupos.map(g => {
            const doGrupo = linhas.filter(l => l.grupo === g);
            const itens = doGrupo.flatMap(l => l.itens ?? []);
            const totalGrupo = Math.round(doGrupo.reduce((t, l) => t + l.valor, 0) * 100) / 100;
            const aberto = !!abertos[g];
            return (
              <Fragment key={g}>
                <tr data-grupo={g}>
                  <td colSpan={colunas} className="pt-1.5 text-[11px] uppercase tracking-wide text-muted-foreground">
                    {itens.length
                      // Grupo com lançamentos por trás (ex.: saídas pagas no mês seguinte): total visível; ao clicar, a lista.
                      ? <button type="button" onClick={() => setAbertos(a => ({ ...a, [g]: !a[g] }))} aria-expanded={aberto} className="w-full flex items-center justify-between gap-2 hover:text-foreground" data-abrir-grupo={g}>
                          <span className="inline-flex items-center gap-1"><ChevronDown className={`w-3 h-3 transition-transform ${aberto ? '' : '-rotate-90'}`} />{ROTULO_GRUPO[g]} ({itens.length})</span>
                          <span className="font-mono normal-case tracking-normal" data-total-grupo={g}>{<Total valor={totalGrupo} />}</span>
                        </button>
                      : ROTULO_GRUPO[g]}
                  </td>
                </tr>
                {aberto && itens.length > 0 && (
                  <tr data-lista-grupo={g}><td colSpan={colunas} className="pb-1">
                    <table className="w-full text-xs bg-muted/30 rounded" aria-label={`Lançamentos: ${ROTULO_GRUPO[g]}`}>
                      <thead className="text-muted-foreground"><tr><th className="text-left p-1 font-medium">Data de pagamento</th><th className="text-left p-1 font-medium">Descrição</th><th className="text-right p-1 font-medium">Valor</th></tr></thead>
                      <tbody>{itens.map((it, i) => (
                        <tr key={`${it.id}-${i}`} className="border-t border-border/40" data-item-lancamento={it.id}>
                          <td className="p-1 font-mono whitespace-nowrap">{it.dataPagamento ? formatDate(it.dataPagamento) : 'em aberto'}</td>
                          <td className="p-1 break-words [overflow-wrap:anywhere]">{it.descricao || '—'}</td>
                          <td className="p-1 text-right font-mono whitespace-nowrap">{moeda(it.valor)}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </td></tr>
                )}
                {doGrupo.map(l => renderLinha?.(l, colunas) ?? (
                  <tr key={l.chave} className="border-t border-border/50 h-[30px] align-middle" data-linha={l.chave}>
                    <td className="py-0.5 pr-2" title={l.detalhe}>{l.descricao}{l.quantidade && l.quantidade > 1 ? <span className="text-xs text-muted-foreground"> ({l.quantidade})</span> : null}</td>
                    {colunasSaldo && <td />}
                    <td className="py-0.5 text-right font-mono text-xs whitespace-nowrap">
                      {l.manual && editavel
                        ? <CampoReais negativo value={l.valor || ''} key={`${l.chave}-${l.valor}`} disabled={salvando} aria-label={`Valor de ${l.descricao}`}
                            className="field h-7 w-[110px] py-0 text-right font-mono text-xs" onBlur={e => {
                              // Vazio = 0 (limpa a linha); texto inválido não grava.
                              const { valor, erro } = validarValor(e.currentTarget.value, { zero: true, negativo: true, vazio: true });
                              if (erro) { void executar(async () => { throw new Error(MSG_VALOR_INVALIDO); }, ''); return; }
                              const v = valor ?? 0; if (Math.abs(v - l.valor) >= 0.005) salvar(l, v);
                            }} />
                        : moeda(l.valor)}
                    </td>
                    {(colunasSaldo || editavel) && <td className="text-right">{editavel && l.chave.startsWith('livre:') && (
                      <button type="button" disabled={salvando} onClick={() => executar(() => excluirManual({ empresa, competencia: mes, chave: l.chave }, true), 'Linha removida.')} className="p-1 rounded hover:bg-muted" aria-label={`Remover ${l.descricao}`}><Trash2 className="w-3.5 h-3.5" /></button>
                    )}</td>}
                  </tr>
                ))}
              </Fragment>
            );
          })}
        </tbody>
        <tfoot><tr className="border-t font-semibold">
          <td className="py-1.5">Total {titulo.toLowerCase()}</td>
          {colunasSaldo && <td />}
          <td className="py-1.5 text-right font-mono text-xs" data-total={tipo}>{calculando ? <Calculando /> : <Total valor={total} />}</td>
          {(colunasSaldo || editavel) && <td />}
        </tr></tfoot>
      </table>
      {rodape}
      {editavel && (nova ? (
        <div className="mt-2 flex flex-wrap gap-2 items-center">
          <input className="field h-7 py-0 text-xs flex-1 min-w-[140px]" placeholder="Descrição" aria-label={`Descrição da nova ${tipo}`} value={nova.descricao} onChange={e => setNova({ ...nova, descricao: e.target.value })} />
          <CampoReais negativo className="field h-7 w-[110px] py-0 text-right font-mono text-xs" placeholder="0,00" aria-label={`Valor da nova ${tipo}`} value={nova.valor} onChange={valor => setNova({ ...nova, valor })} />
          <button type="button" disabled={salvando || !nova.descricao.trim()} onClick={async () => {
              const { valor, erro } = validarValor(nova.valor, { negativo: true });
              if (erro || valor === null) { await executar(async () => { throw new Error(MSG_VALOR_INVALIDO); }, ''); return; }
              await salvar({ chave: `livre:${Date.now()}`, descricao: nova.descricao.trim() }, valor); setNova(null);
            }}
            className="text-sm px-3 py-1.5 rounded-lg bg-primary text-primary-foreground disabled:opacity-50">Adicionar</button>
          <button type="button" onClick={() => setNova(null)} className="text-sm px-3 py-1.5 rounded-lg border">Cancelar</button>
        </div>
      ) : (
        <button type="button" onClick={() => setNova({ descricao: '', valor: '' })} className="mt-2 text-xs flex items-center gap-1 text-primary hover:underline"><Plus className="w-3.5 h-3.5" /> Linha manual ({tipo === 'entrada' ? 'entrada' : 'saída'})</button>
      ))}
    </div>
  );
}

/** Valor que depende do resumo do mês (ainda a caminho): a tela já abriu e ele se completa quando chega. */
function Calculando() { return <span className="text-muted-foreground font-normal" data-calculando>calculando…</span>; }

const corDif = (d: number | null) => (d === null ? '' : 'text-red-700 dark:text-red-400 font-semibold');

type Rascunho = { contas: Record<string, { valor: string; obs: string }>; caixas: Record<string, string> };
const texto = (v: number | null) => (v === null ? '' : String(v));

/** Controles do saldo final nas linhas de ENTRADAS (saldo final de cada conta e caixa Dinheiro). O saldo informado NÃO é
 *  preenchido sozinho; ao lado, o calculado ("Acum." do último dia, como no Calendário) e o botão "Confirmar saldo
 *  conciliado", que copia o calculado para o informado. O analista também pode digitar outro valor. Diferença com
 *  observação, "alterado por" e aviso de pendência por conta; caixa Dinheiro como campo manual. Nada é gravado até
 *  clicar em "Salvar saldos". */
function useSaldosNasEntradas(saldos: SaldosEmpresa | undefined, mes: string, editavel: boolean, salvando: boolean, executar: Executar, quem: Quem | undefined, comPendencia: Set<string> | undefined) {
  const [rascunho, setRascunho] = useState<Rascunho>(() => ({
    contas: Object.fromEntries((saldos?.contas ?? []).map(c => [c.conta, { valor: texto(c.informado), obs: c.observacao }])),
    caixas: Object.fromEntries((saldos?.caixas ?? []).map(cx => [cx.conta, cx.valor ? String(cx.valor) : ''])),
  }));
  if (!saldos) return null;
  const linhas = saldos.contas.map(c => {
    const r = rascunho.contas[c.conta] ?? { valor: '', obs: '' };
    const informado = lerValorDigitado(r.valor);
    const diferenca = c.calculado === null ? null : diferencaSaldo(c.calculado, informado);
    const mudou = informado !== c.informado || r.obs.trim() !== c.observacao.trim();
    return { c, r, informado, diferenca, mudou };
  });
  const caixas = saldos.caixas.map(cx => { const valor = lerValorDigitado(rascunho.caixas[cx.conta]); return { cx, valor, mudou: (valor ?? 0) !== cx.valor }; });
  const alteradas = linhas.filter(l => l.mudou);
  const caixasAlterados = caixas.filter(x => x.mudou);
  const faltaObs = alteradas.filter(l => l.diferenca !== null && !l.r.obs.trim());
  const semCalculado = alteradas.filter(l => l.c.calculado === null);
  const editarConta = (conta: string, campo: 'valor' | 'obs', v: string) =>
    setRascunho(x => ({ ...x, contas: { ...x.contas, [conta]: { ...(x.contas[conta] ?? { valor: '', obs: '' }), [campo]: v } } }));
  const salvar = () => {
    // Saldo informado vazio = usar o calculado (caixa vazio = 0); texto incompleto ou inválido ("-", ",") não grava.
    const invalido = alteradas.some(l => validarValor(l.r.valor, { zero: true, negativo: true, vazio: true }).erro)
      || Object.entries(rascunho.caixas).some(([, v]) => validarValor(v, { zero: true, negativo: true, vazio: true }).erro);
    if (invalido) return executar(async () => { throw new Error(MSG_VALOR_INVALIDO); }, '');
    const registros: RegistroSaldo[] = [
      ...alteradas.map(l => ({ empresa: saldos.empresa, conta: l.c.conta, competencia: mes, saldoCalculado: l.c.calculado ?? 0, saldoInformado: l.informado, observacao: l.r.obs })),
      // Caixa Dinheiro: campo manual; o valor informado é o próprio saldo (sem diferença).
      ...caixasAlterados.map(x => ({ empresa: saldos.empresa, conta: x.cx.conta, competencia: mes, saldoCalculado: x.valor ?? 0, saldoInformado: x.valor ?? 0, observacao: '' })),
    ];
    return executar(() => salvarSaldosInformados(registros), `Saldos de ${saldos.empresa} salvos.`);
  };
  // "Alterado por <nome> em <data>": ícone de histórico com o texto completo no tooltip (e para leitor de tela).
  const alterado = (por: string | null, em: string | null) => {
    const t = textoAlteradoPor(por, em, quem);
    return t ? <span className="inline-flex text-muted-foreground" title={t} data-alterado-por><History className="w-3.5 h-3.5" aria-hidden /><span className="sr-only">{t}</span></span> : null;
  };
  const icone = 'inline-flex items-center justify-center w-6 h-6 rounded';
  const linha = (l: LinhaApuracao, colunas: number): ReactNode | null => {
    if (l.grupo === 'saldo_final') {
      const x = linhas.find(y => `saldo:${y.c.contaId}` === l.chave);
      if (!x) return null;
      const { c, r, diferenca, informado } = x;
      // Confirmado: o saldo informado (digitado ou já gravado) é igual ao calculado (Acum. do Calendário).
      const confirmado = c.calculado !== null && informado !== null && Math.abs(informado - c.calculado) < 0.005;
      const pendente = comPendencia?.has(c.conta);
      return (
        <Fragment key={l.chave}>
          <tr className="border-t border-border/50 h-[34px] align-middle" data-linha={l.chave} data-conta={c.conta} data-origem-saldo={c.informado !== null ? 'informado' : 'calculado'}>
            <td className="py-0.5 pr-2" title={c.informado !== null ? 'Saldo informado' : 'Sem saldo informado: vale o calculado (Acum. do Calendário)'}>{c.conta}</td>
            <td className="py-0.5 px-1 text-right">
              <CampoReais negativo value={r.valor} onChange={v => editarConta(c.conta, 'valor', v)} disabled={!editavel || salvando}
                placeholder="—" aria-label={`Saldo final informado de ${c.conta}`} className="field h-7 w-[110px] py-0 text-right font-mono text-xs disabled:opacity-60" />
            </td>
            <td className="py-0.5 text-right font-mono text-xs whitespace-nowrap" data-calculado>{c.calculado === null ? 'calculando…' : moeda(c.calculado)}</td>
            <td className="py-0.5 pl-1 text-right whitespace-nowrap" colSpan={Math.max(1, colunas - 3)}>
              {/* Três vagas fixas (confirmar, histórico, pendência): os ícones ficam alinhados entre as linhas. */}
              <span className="inline-grid grid-cols-[24px_24px_24px] items-center justify-items-center">
                <button type="button" disabled={!editavel || salvando || c.calculado === null} onClick={() => editarConta(c.conta, 'valor', String(c.calculado))}
                  aria-label={`Confirmar saldo conciliado de ${c.conta}`} data-confirmado={confirmado ? 'sim' : 'nao'}
                  title={confirmado ? 'Saldo conciliado confirmado (informado = Acumulado)' : 'Confirmar saldo conciliado: copia o Acumulado para o saldo informado'}
                  className={`${icone} hover:bg-muted disabled:opacity-40 ${confirmado ? 'text-green-600 dark:text-green-400' : 'text-muted-foreground'}`}><Check className="w-4 h-4" /></button>
                <span className="inline-flex">{c.informado !== null && alterado(c.alteradoPor, c.alteradoEm)}</span>
                {pendente ? <span className="inline-flex text-amber-600 dark:text-amber-400" title="Conta com pendência de conciliação" data-pendencia-saldo><AlertTriangle className="w-3.5 h-3.5" aria-hidden /><span className="sr-only">conta com pendência de conciliação</span></span> : <span />}
              </span>
            </td>
          </tr>
          {diferenca !== null && (
            // Diferença (informado − calculado): a observação continua obrigatória para salvar.
            <tr data-diferenca-conta={c.conta}>
              <td colSpan={colunas} className="pb-1 text-right">
                <span className="inline-flex items-center gap-2 text-xs">
                  <span className="text-muted-foreground">Diferença</span>
                  <span className={`font-mono ${corDif(diferenca)}`} data-diferenca>{moeda(diferenca)}</span>
                  <input type="text" value={r.obs} onChange={e => editarConta(c.conta, 'obs', e.target.value)} disabled={!editavel || salvando} maxLength={200}
                    placeholder="Observação (obrigatória)" aria-label={`Observação de ${c.conta}`} className={`field h-7 py-0 w-56 text-xs ${!r.obs.trim() ? 'border-red-400' : ''}`} />
                </span>
              </td>
            </tr>
          )}
        </Fragment>
      );
    }
    if (l.grupo === 'caixa') {
      const x = caixas.find(y => `caixa:${y.cx.contaId}` === l.chave);
      if (!x) return null;
      const { cx } = x;
      return (
        <tr key={l.chave} className="border-t border-border/50 h-[34px] align-middle" data-linha={l.chave} data-caixa={cx.conta}>
          <td className="py-0.5 pr-2" title="Campo manual">{cx.conta}</td>
          <td className="py-0.5 px-1 text-right">
            <CampoReais negativo value={rascunho.caixas[cx.conta] ?? ''} disabled={!editavel || salvando} aria-label={`Valor de ${cx.conta}`} placeholder="0,00"
              onChange={v => setRascunho(y => ({ ...y, caixas: { ...y.caixas, [cx.conta]: v } }))} className="field h-7 w-[110px] py-0 text-right font-mono text-xs disabled:opacity-60" />
          </td>
          <td className="py-0.5 text-right text-xs text-muted-foreground">—</td>
          <td className="py-0.5 pl-1 text-right" colSpan={Math.max(1, colunas - 3)}>
            <span className="inline-grid grid-cols-[24px_24px_24px] items-center justify-items-center"><span /><span className="inline-flex">{cx.valor !== 0 && alterado(cx.alteradoPor, cx.alteradoEm)}</span><span /></span>
          </td>
        </tr>
      );
    }
    return null;
  };
  const rodape = (saldos.contas.length > 0 || saldos.caixas.length > 0) && (
    <div className="mt-2 flex flex-wrap items-center gap-3" data-salvar-saldos>
      {faltaObs.length > 0 && <span className="text-xs text-red-700 dark:text-red-400" role="alert">Informe a observação da diferença: {faltaObs.map(l => l.c.conta).join(', ')}.</span>}
      <button type="button" onClick={salvar} disabled={!editavel || salvando || !(alteradas.length + caixasAlterados.length) || faltaObs.length > 0 || semCalculado.length > 0}
        className="ml-auto text-sm px-3 py-1.5 rounded-lg bg-primary text-primary-foreground disabled:opacity-50">Salvar saldos de {saldos.empresa}</button>
    </div>
  );
  return { linha, rodape };
}
