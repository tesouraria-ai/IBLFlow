'use client';
import { SelectBusca } from '@/components/select-busca';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { BookUser, FileSpreadsheet, Loader2, Lock, Pencil, Plus, Printer, RefreshCw, Trash2, X } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { useStore } from '@/lib/store';
import { useIsAdmin } from '@/hooks/use-is-admin';
import { formatCurrency, formatDate } from '@/lib/utils';
import { exibirCompetencia as formatCompetencia, normalizarCompetencia } from '@/lib/competencia';
import { buscarRetiradas, limparCacheRetiradas, SOCIOS } from '@/lib/retiradas';
import {
  atualizarFicha, atualizarLancamento, carregarSaldosIniciais, excluirSaldoInicialMes, salvarSaldoInicialMes, carregarAutoresFechamento, carregarFechamentos, carregarFichas, conferirNomes, criarLancamento, excluirLancamento,
  fecharMesFichas, PRIMEIRO_MES_FICHAS, quadroDoMes, salvarAjuste, totaisDoHistorico, ultimosMeses, validarOperacao,
  type AjusteMes, type FechamentoFicha, type SaldoInicialMes, type Ficha, type LancamentoFicha, type Operacao, type TipoOperacao,
} from '@/lib/fichas';
import type { Movimento } from '@/lib/types';
import { htmlDaFicha, montarFichaImpressa, nomeArquivoFicha, xlsxDaFicha, type CabecalhoFicha } from '@/lib/ficha-impressao';
import { useCabecalhoFicha } from '@/lib/ficha-cabecalho';
import { CampoReais } from '@/components/campo-reais';
import { MSG_VALOR_INVALIDO, validarValor, valorDoTexto } from '@/lib/valor-reais';
import { useNomesUsuarios } from '@/hooks/use-nomes-usuarios';
import { comTentativas, mensagemDeCarga } from '@/lib/consulta';
import { ConferenciaFichas } from '@/components/conferencia-fichas';

const moeda = (v: number) => formatCurrency(Math.round(v * 100) / 100);
const corSaldo = (v: number) => (v < 0 ? 'text-red-600 dark:text-red-400' : '');

type Dados = { carregando: boolean; erro?: string; fichas: Ficha[]; lancamentos: LancamentoFicha[]; ajustes: AjusteMes[]; movimentos: Movimento[];
  fechamentos: FechamentoFicha[]; autores: Record<string, { nome: string; quando: string }>; saldosIniciais: SaldoInicialMes[]; saldoInicialPorMes: boolean };
type FormOp = { id?: number; tipo: TipoOperacao; origemId: string; destinoId: string; data: string; competencia: string; valor: string; descricao: string };

/** Hook compartilhado com o painel de Retiradas: fichas, lançamentos, ajustes e as retiradas (somente leitura). */
export function useFichas() {
  const [dados, setDados] = useState<Dados>({ carregando: true, fichas: [], lancamentos: [], ajustes: [], movimentos: [], fechamentos: [], autores: {}, saldosIniciais: [], saldoInicialPorMes: false });
  const [versao, setVersao] = useState(0);
  useEffect(() => {
    let ativo = true;
    setDados(d => ({ ...d, carregando: true, erro: undefined }));
    // Mesma camada das outras telas: novas tentativas (1 s e 3 s) e o motivo resumido do erro.
    comTentativas(() => Promise.all([carregarFichas(), buscarRetiradas(), carregarFechamentos(), carregarAutoresFechamento(), carregarSaldosIniciais()]))
      .then(([f, movimentos, fechamentos, autores, si]) => { if (ativo) setDados({ carregando: false, ...f, movimentos, fechamentos, autores, saldosIniciais: si.saldos, saldoInicialPorMes: si.disponivel }); })
      .catch(e => { if (ativo) setDados(d => ({ ...d, carregando: false, erro: mensagemDeCarga('as fichas', e) })); });
    return () => { ativo = false; };
  }, [versao]);
  // Atualizar: relê as fichas e também a lista de retiradas (não usa a lista guardada em memória).
  const recarregar = useCallback(() => { limparCacheRetiradas(); setVersao(v => v + 1); }, []);
  return { dados, recarregar };
}

/** Seletor de competência: 12 meses a partir do atual (mais recente primeiro); mantém um valor antigo se já estiver gravado. */
export function SeletorCompetencia({ value, onChange, rotulo, todos, className = 'field' }: { value: string; onChange: (v: string) => void; rotulo: string; todos?: boolean; className?: string }) {
  const meses = ultimosMeses();
  const atual = normalizarCompetencia(value);
  const opcoes = atual && !meses.includes(atual) ? [atual, ...meses] : meses;
  return (
    <SelectBusca value={atual} onChange={e => onChange(e.target.value)} className={className} aria-label={rotulo}>
      {todos && <option value="">Todas</option>}
      {opcoes.map(m => <option key={m} value={m}>{formatCompetencia(m)}</option>)}
    </SelectBusca>
  );
}

/** Abre a ficha numa página própria (A4 retrato, só a ficha) e chama a impressão; dali também dá para salvar em PDF. */
export function imprimirFicha(html: string): boolean {
  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.open(); w.document.write(html); w.document.close();
  const imprimir = () => { w.focus(); w.print(); };
  if (w.document.readyState === 'complete') setTimeout(imprimir, 200); else w.addEventListener('load', imprimir, { once: true });
  return true;
}

function baixarXlsx(nome: string, dados: Uint8Array<ArrayBuffer>) {
  const url = URL.createObjectURL(new Blob([dados], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a'); a.href = url; a.download = nome; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** "Imprimir ficha" e "Baixar Excel" do sócio no mês escolhido no topo (mesma regra do quadro). */
function BotoesFicha({ ficha, dados, mes, cab, compacto }: { ficha: Ficha; dados: Dados; mes: string; cab: CabecalhoFicha; compacto?: boolean }) {
  const montar = () => montarFichaImpressa({ ficha, fichas: dados.fichas, lancamentos: dados.lancamentos, ajustes: dados.ajustes, movimentos: dados.movimentos, mes, fechamentos: dados.fechamentos, saldosIniciais: dados.saldosIniciais });
  const imprimir = () => { if (!imprimirFicha(htmlDaFicha(montar(), cab))) toast.error('O navegador bloqueou a nova janela. Libere pop-ups para este site e tente de novo.'); };
  const excel = () => { const f = montar(); baixarXlsx(nomeArquivoFicha(f), xlsxDaFicha(f, cab)); };
  const cls = compacto ? 'p-1 rounded hover:bg-muted' : 'px-3 py-1.5 rounded-lg border text-sm inline-flex items-center gap-1 hover:bg-muted';
  return (
    <span className="inline-flex items-center gap-1">
      <button type="button" onClick={imprimir} disabled={dados.carregando} className={cls} aria-label={`Imprimir ficha de ${ficha.nome}`} title="Imprimir ficha">
        <Printer className="w-4 h-4" />{!compacto && 'Imprimir ficha'}
      </button>
      <button type="button" onClick={excel} disabled={dados.carregando} className={cls} aria-label={`Baixar Excel da ficha de ${ficha.nome}`} title="Baixar Excel">
        <FileSpreadsheet className="w-4 h-4" />{!compacto && 'Baixar Excel'}
      </button>
    </span>
  );
}

export function Fichas() {
  // Mesma competência do topo e da tela Retiradas (AAAA-MM); o seletor desta tela muda as duas.
  const mes = normalizarCompetencia(useStore(s => s.mesAno)) || ultimosMeses()[0];
  const setMes = useStore(s => s.setMesAno);
  const isAdmin = useIsAdmin();
  const { dados, recarregar } = useFichas();
  const { cab } = useCabecalhoFicha();
  const nomesUsuarios = useNomesUsuarios();
  // Quadro do mês (só o próprio mês); mês fechado mostra os valores gravados em fichas_fechamentos.
  const quadro = useMemo(() => quadroDoMes(dados.fichas, dados.lancamentos, dados.ajustes, dados.movimentos, mes, dados.fechamentos, dados.saldosIniciais), [dados, mes]);
  const fechadosNoMes = quadro.filter(l => l.fechamento);
  const fechadoEm = fechadosNoMes.map(l => l.fechamento!.fechadoEm).sort().at(-1);
  const autorFechamento = dados.autores[mes]?.nome || (fechadosNoMes[0]?.fechamento?.fechadoPor ? nomesUsuarios.usuario(String(fechadosNoMes[0].fechamento.fechadoPor)) : '—');
  const [confirmarFechamento, setConfirmarFechamento] = useState(false);
  const fecharMes = () => executar(async () => {
    const { data: { user } } = await supabase.auth.getUser();
    const nome = String((user?.user_metadata as any)?.nome ?? '').trim() || user?.email || null;
    await fecharMesFichas(quadro, mes, isAdmin, { id: user?.id ?? null, nome });
  }, fechadosNoMes.length ? `Fechamento de ${formatCompetencia(mes)} atualizado.` : `Mês ${formatCompetencia(mes)} fechado.`);
  const nomes = useMemo(() => conferirNomes(dados.fichas, SOCIOS), [dados.fichas]);
  const nomePorId = useMemo(() => new Map(dados.fichas.map(f => [f.id, f.nome])), [dados.fichas]);
  const [form, setForm] = useState<FormOp | null>(null);
  const [fichaEmEdicao, setFichaEmEdicao] = useState<{ ficha: Ficha; saldoInicial: string; saldoInicialAtual: number; saldoInicialCalculado: number; manual: boolean; ativa: boolean } | null>(null);
  const [paraExcluir, setParaExcluir] = useState<LancamentoFicha | null>(null);
  const [ajustes, setAjustes] = useState<Record<number, string>>({});
  const [salvando, setSalvando] = useState(false);
  const [mensagem, setMensagem] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);
  useEffect(() => { setAjustes({}); }, [mes, dados.ajustes]);

  const executar = async (acao: () => Promise<void>, ok: string) => {
    setSalvando(true); setMensagem(null);
    try { await acao(); setMensagem({ tipo: 'ok', texto: ok }); recarregar(); return true; }
    catch (e: any) { setMensagem({ tipo: 'erro', texto: e?.message ?? 'Não foi possível gravar.' }); return false; }
    finally { setSalvando(false); }
  };
  const somar = (campo: 'saldoInicial' | 'creditos' | 'retirado' | 'disponivel' | 'ajuste' | 'saldoMes') => quadro.reduce((t, l) => t + l[campo], 0);
  const total = somar('saldoMes');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2"><BookUser className="w-6 h-6 text-primary" /> Fichas</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Fichas dos sócios · saldo do mês {formatCompetencia(mes)} · saldo inicial por mês (sem valor gravado, o saldo do mês anterior; 09/2026 parte de 31/08/2026)
            {dados.carregando && <span className="inline-flex items-center gap-1 ml-2"><Loader2 className="w-3.5 h-3.5 animate-spin" /> carregando…</span>}
          </p>
        </div>
        <div className="flex items-end gap-2">
          <label className="text-sm space-y-1"><span className="block">Competência</span>
            <SeletorCompetencia value={mes} onChange={setMes} rotulo="Competência das fichas" />
          </label>
          <button type="button" onClick={recarregar} className="text-sm px-3 py-1.5 rounded-lg border flex items-center gap-1.5 hover:bg-muted"><RefreshCw className="w-4 h-4" /> Atualizar</button>
          {isAdmin && (
            <button type="button" onClick={() => setForm({ tipo: 'credito', origemId: '', destinoId: '', data: new Date().toISOString().slice(0, 10), competencia: mes, valor: '', descricao: '' })}
              className="text-sm px-3 py-1.5 rounded-lg bg-primary text-primary-foreground flex items-center gap-1.5"><Plus className="w-4 h-4" /> Nova operação</button>
          )}
        </div>
      </div>

      {dados.erro && <p className="text-sm text-destructive">{dados.erro}</p>}
      {mensagem && <p role="status" className={`text-sm ${mensagem.tipo === 'erro' ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-400'}`}>{mensagem.texto}</p>}
      {mes < PRIMEIRO_MES_FICHAS && <p className="text-sm text-amber-700 dark:text-amber-400">As fichas começam com o saldo de 31/08/2026; meses anteriores mostram só o saldo inicial.</p>}
      {!dados.carregando && dados.fichas.length > 0 && (nomes.faltamNasFichas.length > 0 || nomes.foraDaLista.length > 0) && (
        <p className="text-sm text-amber-700 dark:text-amber-400">
          Os nomes das fichas não batem com a lista de sócios das retiradas.
          {nomes.faltamNasFichas.length > 0 && ` Sem ficha: ${nomes.faltamNasFichas.join(', ')}.`}
          {nomes.foraDaLista.length > 0 && ` Fora da lista: ${nomes.foraDaLista.join(', ')}.`}
        </p>
      )}

      <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="font-display font-semibold">Saldos das fichas · {formatCompetencia(mes)}</h2>
            <p className="text-xs text-muted-foreground">Só o próprio mês (por competência): saldo disponível = saldo inicial + créditos + transferências recebidas − enviadas; saldo do mês = disponível − retirado (retiradas com data de pagamento) + ajuste. Saldo negativo aparece em vermelho.</p>
            {fechadoEm && <p className="text-xs mt-1 flex items-center gap-1 text-emerald-800 dark:text-emerald-300" data-fechado><Lock className="w-3.5 h-3.5" /> Fechado em {formatDate(fechadoEm.slice(0, 10))} por {autorFechamento}. O quadro mostra os valores gravados.</p>}
          </div>
          {isAdmin && quadro.length > 0 && (
            <button type="button" disabled={salvando || dados.carregando} onClick={() => (fechadosNoMes.length ? setConfirmarFechamento(true) : fecharMes())}
              className="text-sm px-3 py-1.5 rounded-lg border border-primary text-primary hover:bg-primary/10 flex items-center gap-1.5 disabled:opacity-50">
              <Lock className="w-4 h-4" /> {fechadosNoMes.length ? 'Atualizar fechamento' : 'Fechar mês'}
            </button>
          )}
        </div>
        {/* Largura fixa; valores podem quebrar entre "R$" e o número, nunca cortados; sem rolagem horizontal. */}
        <div className="overflow-x-hidden">
          <table className="w-full text-xs sm:text-sm table-fixed" aria-label="Fichas dos sócios">
            <colgroup>
              <col style={{ width: '16%' }} /><col /><col /><col /><col /><col /><col /><col style={{ width: 104 }} />
              {fechadosNoMes.length > 0 && <col />}<col style={{ width: 72 }} />{isAdmin && <col style={{ width: 40 }} />}
            </colgroup>
            <thead className="bg-muted/50"><tr>
              <th className="text-left p-2 font-medium">Sócio</th>
              <th className="text-right p-2 font-medium">Saldo inicial</th>
              <th className="text-right p-2 font-medium">Créditos</th>
              <th className="text-right p-2 font-medium">Retirado</th>
              <th className="text-right p-2 font-medium">Saldo disponível</th>
              <th className="text-right p-2 font-medium">Ajuste</th>
              <th className="text-right p-2 font-medium">Saldo do mês</th>
              <th className="text-left p-2 font-medium">Situação</th>
              {fechadosNoMes.length > 0 && <th className="text-right p-2 font-medium">Variação desde o fechamento</th>}
              <th className="p-2" aria-label="Ficha impressa" />
              {isAdmin && <th className="p-2" />}
            </tr></thead>
            <tbody>
              {quadro.map(s => {
                const valorAjuste = ajustes[s.ficha.id] ?? String(s.atual.ajuste);
                const alterado = valorDoTexto(valorAjuste) !== s.atual.ajuste;
                const num = 'p-2 text-right font-mono tabular-nums whitespace-normal [word-break:keep-all] [overflow-wrap:normal]';
                return (
                  <tr key={s.ficha.id} className="border-t align-top" data-ficha={s.ficha.nome} data-fechado={s.fechamento ? 'sim' : 'nao'}>
                    <td className="p-2 font-medium break-words">{s.ficha.nome}</td>
                    <td className={num} data-saldo-inicial title={s.saldoInicialManual ? `Alterado à mão; calculado: ${moeda(s.saldoInicialCalculado)}` : 'Saldo do mês anterior'}>{moeda(s.saldoInicial)}{s.saldoInicialManual && <span className="block text-[10px] text-amber-700 dark:text-amber-300 font-sans" data-saldo-inicial-manual>alterado</span>}</td>
                    <td className={`${num} ${corSaldo(s.creditos)}`} data-creditos title="Créditos + transferências recebidas − enviadas no mês">{moeda(s.creditos)}</td>
                    <td className={num} data-retirado>{moeda(s.retirado)}</td>
                    <td className={`${num} ${corSaldo(s.disponivel)}`} data-disponivel title={`Saldo inicial ${moeda(s.saldoInicial)} + créditos ${moeda(s.creditos)}`}>{moeda(s.disponivel)}</td>
                    <td className={num} data-ajuste>
                      {isAdmin ? (
                        <span className="inline-flex flex-wrap items-center justify-end gap-1">
                          <CampoReais negativo value={valorAjuste} onChange={v => setAjustes(a => ({ ...a, [s.ficha.id]: v }))}
                            className="field w-full max-w-[8rem] text-right font-mono" aria-label={`Ajuste do mês de ${s.ficha.nome}`} title={s.fechamento ? `Ajuste atual; o fechamento gravou ${moeda(s.fechamento.ajuste)}` : undefined} />
                          {alterado && <button type="button" disabled={salvando} onClick={() => executar(async () => { const { valor, erro } = validarValor(valorAjuste, { zero: true, negativo: true }); if (erro || valor === null) throw new Error(MSG_VALOR_INVALIDO); await salvarAjuste(s.ficha.id, mes, valor, isAdmin); }, `Ajuste de ${s.ficha.nome} em ${formatCompetencia(mes)} salvo.`)}
                            className="text-xs px-2 py-1 rounded bg-primary text-primary-foreground disabled:opacity-50">Salvar</button>}
                        </span>
                      ) : moeda(s.ajuste)}
                    </td>
                    <td className={`${num} font-semibold ${corSaldo(s.saldoMes)}`} data-saldo>{moeda(s.saldoMes)}</td>
                    <td className="p-2"><span className={`text-xs px-2 py-0.5 rounded-full inline-block ${s.ficha.ativa ? (s.saldoMes < 0 ? 'bg-red-500/15 text-red-700 dark:text-red-400' : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400') : 'bg-muted text-muted-foreground'}`}>{s.situacao}</span></td>
                    {fechadosNoMes.length > 0 && <td className={num}>
                      {!s.variacao && !s.variacaoCreditos && <span className="text-muted-foreground" data-variacao>—</span>}
                      {s.variacao ? <span className={`block ${s.variacao < 0 ? 'text-red-600 dark:text-red-400' : 'text-amber-700 dark:text-amber-300'}`} data-variacao
                        title={`Saldo do mês: atual ${moeda(s.atual.saldoMes)} − gravado ${moeda(s.saldoMes)}`}>{`${s.variacao > 0 ? '+' : ''}${moeda(s.variacao)}`}</span> : null}
                      {s.variacaoCreditos ? <span className="block text-[11px] text-muted-foreground" data-variacao-creditos
                        title={`Créditos: atual ${moeda(s.atual.creditos)} − gravado ${moeda(s.creditos)}`}>Créditos {`${s.variacaoCreditos > 0 ? '+' : ''}${moeda(s.variacaoCreditos)}`}</span> : null}
                    </td>}
                    <td className="p-2 text-right" data-imprimir><BotoesFicha ficha={s.ficha} dados={dados} mes={mes} cab={cab} compacto /></td>
                    {isAdmin && <td className="p-2 text-right"><button type="button" onClick={() => setFichaEmEdicao({ ficha: s.ficha, saldoInicial: String(s.atual.saldoInicial), saldoInicialAtual: s.atual.saldoInicial, saldoInicialCalculado: s.saldoInicialCalculado, manual: !!s.saldoInicialManual, ativa: s.ficha.ativa })} className="p-1 rounded hover:bg-muted" aria-label={`Editar ficha de ${s.ficha.nome}`}><Pencil className="w-4 h-4" /></button></td>}
                  </tr>
                );
              })}
              {quadro.length === 0 && <tr><td colSpan={11} className="p-6 text-center text-muted-foreground">{dados.carregando ? 'Carregando…' : 'Nenhuma ficha cadastrada.'}</td></tr>}
            </tbody>
            {quadro.length > 0 && <tfoot><tr className="border-t-2 bg-muted/40 font-semibold">
              <td className="p-2">Total</td>
              <td className="p-2 text-right font-mono tabular-nums [word-break:keep-all]">{moeda(somar('saldoInicial'))}</td>
              <td className="p-2 text-right font-mono tabular-nums [word-break:keep-all]" data-total-creditos>{moeda(somar('creditos'))}</td>
              <td className="p-2 text-right font-mono tabular-nums [word-break:keep-all]">{moeda(somar('retirado'))}</td>
              <td className="p-2 text-right font-mono tabular-nums [word-break:keep-all]">{moeda(somar('disponivel'))}</td>
              <td className="p-2 text-right font-mono tabular-nums [word-break:keep-all]">{moeda(somar('ajuste'))}</td>
              <td className={`p-2 text-right font-mono tabular-nums [word-break:keep-all] ${corSaldo(total)}`} data-total-fichas>{moeda(total)}</td>
              <td className="p-2" />{fechadosNoMes.length > 0 && <td />}<td />{isAdmin && <td />}
            </tr></tfoot>}
          </table>
        </div>
      </div>

      <AlertDialog open={confirmarFechamento} onOpenChange={setConfirmarFechamento}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Atualizar o fechamento de {formatCompetencia(mes)}?</AlertDialogTitle>
            <AlertDialogDescription>O mês já foi fechado em {fechadoEm ? formatDate(fechadoEm.slice(0, 10)) : '—'} por {autorFechamento}. Os valores gravados de cada sócio serão substituídos pelo cálculo atual do quadro.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => { setConfirmarFechamento(false); fecharMes(); }}>Atualizar fechamento</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ConferenciaFichas fichas={dados.fichas} isAdmin={isAdmin} onCorrigido={recarregar} />

      <Historico lancamentos={dados.lancamentos} movimentos={dados.movimentos} fichas={dados.fichas} nomePorId={nomePorId} isAdmin={isAdmin}
        onEditar={l => setForm({ id: l.id, tipo: l.tipo, origemId: l.origemId ? String(l.origemId) : '', destinoId: String(l.destinoId), data: l.data, competencia: l.competencia, valor: String(l.valor), descricao: l.descricao })}
        onExcluir={setParaExcluir} />

      {form && isAdmin && (
        <FormOperacao form={form} setForm={setForm} fichas={dados.fichas} salvando={salvando}
          onSalvar={async op => executar(() => (form.id ? atualizarLancamento(form.id, op, isAdmin) : criarLancamento(op, isAdmin)), form.id ? 'Lançamento alterado.' : 'Operação lançada.').then(ok => { if (ok) setForm(null); })} />
      )}

      {paraExcluir && isAdmin && (
        <Modal titulo="Excluir lançamento" onClose={() => setParaExcluir(null)}>
          <p className="text-sm">Excluir {paraExcluir.tipo === 'credito' ? 'o crédito' : 'a transferência'} de <strong>{moeda(paraExcluir.valor)}</strong> de {formatDate(paraExcluir.data)}{paraExcluir.descricao ? ` (${paraExcluir.descricao})` : ''}?</p>
          <div className="flex justify-end gap-2 mt-5">
            <button type="button" onClick={() => setParaExcluir(null)} className="px-4 py-2 rounded-lg border text-sm">Cancelar</button>
            <button type="button" disabled={salvando} onClick={() => executar(() => excluirLancamento(paraExcluir.id, isAdmin), 'Lançamento excluído.').then(ok => { if (ok) setParaExcluir(null); })}
              className="px-4 py-2 rounded-lg bg-red-600 text-white text-sm font-medium disabled:opacity-50">Excluir</button>
          </div>
        </Modal>
      )}

      {fichaEmEdicao && isAdmin && (
        <Modal titulo={`Ficha de ${fichaEmEdicao.ficha.nome}`} onClose={() => setFichaEmEdicao(null)}>
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2" data-imprimir-detalhe><BotoesFicha ficha={fichaEmEdicao.ficha} dados={dados} mes={mes} cab={cab} /><span className="text-xs text-muted-foreground">{formatCompetencia(mes)}</span></div>
            <label className="text-sm space-y-1 block"><span>Saldo inicial em {formatCompetencia(mes)}</span>
              <CampoReais negativo value={fichaEmEdicao.saldoInicial} onChange={v => setFichaEmEdicao({ ...fichaEmEdicao, saldoInicial: v })} className="field text-right font-mono" aria-label="Saldo inicial" />
            </label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={fichaEmEdicao.ativa} onChange={e => setFichaEmEdicao({ ...fichaEmEdicao, ativa: e.target.checked })} /> Ficha ativa</label>
            <p className="text-xs text-muted-foreground">Calculado: <span className="font-mono">{moeda(fichaEmEdicao.saldoInicialCalculado)}</span> (saldo do mês anterior; 09/2026 parte do saldo de 31/08/2026 da ficha).{fichaEmEdicao.manual ? ' Este mês tem valor alterado.' : ''}</p>
            {fichaEmEdicao.manual && (
              <button type="button" disabled={salvando} onClick={() => executar(() => excluirSaldoInicialMes(fichaEmEdicao.ficha.id, mes, isAdmin), 'Saldo inicial voltou ao cálculo.').then(ok => { if (ok) setFichaEmEdicao(null); })}
                className="text-sm px-3 py-1.5 rounded-lg border hover:bg-muted disabled:opacity-50">Restaurar cálculo</button>
            )}
            <p className="text-xs text-muted-foreground">O valor alterado vale só para {formatCompetencia(mes)}; os meses seguintes continuam em cadeia a partir dele.{!dados.saldoInicialPorMes && ' A tabela do saldo inicial por mês ainda não existe no banco: gravar vai avisar até a migração ser aplicada.'}</p>
            <p className="text-xs text-muted-foreground">O nome da ficha não é editável: ele precisa ser igual ao plano "Retirada {fichaEmEdicao.ficha.nome}".</p>
          </div>
          <div className="flex justify-end gap-2 mt-5">
            <button type="button" onClick={() => setFichaEmEdicao(null)} className="px-4 py-2 rounded-lg border text-sm">Cancelar</button>
            <button type="button" disabled={salvando} onClick={() => executar(async () => {
              const { valor, erro } = validarValor(fichaEmEdicao.saldoInicial, { zero: true, negativo: true });
              if (erro || valor === null) throw new Error(MSG_VALOR_INVALIDO);
              // Saldo inicial do mês selecionado (não o geral); o da ficha (31/08/2026) não muda.
              if (Math.abs(valor - fichaEmEdicao.saldoInicialAtual) >= 0.005) await salvarSaldoInicialMes(fichaEmEdicao.ficha.id, mes, valor, isAdmin);
              if (fichaEmEdicao.ativa !== fichaEmEdicao.ficha.ativa) await atualizarFicha(fichaEmEdicao.ficha.id, { saldoInicial: fichaEmEdicao.ficha.saldoInicial, ativa: fichaEmEdicao.ativa }, isAdmin);
            }, 'Ficha atualizada.').then(ok => { if (ok) setFichaEmEdicao(null); })}
              className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium disabled:opacity-50">Salvar</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function FormOperacao({ form, setForm, fichas, salvando, onSalvar }: {
  form: FormOp; setForm: (f: FormOp | null) => void; fichas: Ficha[]; salvando: boolean; onSalvar: (op: Operacao) => void;
}) {
  const op: Operacao = {
    tipo: form.tipo, origemId: form.origemId ? Number(form.origemId) : null, destinoId: form.destinoId ? Number(form.destinoId) : null,
    data: form.data, competencia: form.competencia, valor: validarValor(form.valor).valor ?? NaN, descricao: form.descricao,
  };
  const erros = validarOperacao(op);
  const [tentou, setTentou] = useState(false);
  const opcoes = fichas.filter(f => f.ativa || [form.origemId, form.destinoId].includes(String(f.id)));
  return (
    <Modal titulo={form.id ? 'Editar lançamento' : 'Nova operação'} onClose={() => setForm(null)}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="text-sm space-y-1 sm:col-span-2"><span className="block">Tipo</span>
          <div className="flex border border-border rounded-lg overflow-hidden w-fit" role="group" aria-label="Tipo da operação">
            {(['credito', 'transferencia'] as TipoOperacao[]).map(t => (
              <button key={t} type="button" aria-pressed={form.tipo === t} onClick={() => setForm({ ...form, tipo: t, origemId: t === 'credito' ? '' : form.origemId })}
                className={`px-3 py-1.5 ${form.tipo === t ? 'bg-primary text-primary-foreground' : 'bg-card hover:bg-muted'}`}>{t === 'credito' ? 'Crédito' : 'Transferência'}</button>
            ))}
          </div>
        </div>
        {form.tipo === 'transferencia' && (
          <label className="text-sm space-y-1"><span>Ficha de origem *</span>
            <SelectBusca value={form.origemId} onChange={e => setForm({ ...form, origemId: e.target.value })} className="field" aria-label="Ficha de origem">
              <option value="">Selecione</option>{opcoes.map(f => <option key={f.id} value={f.id}>{f.nome}</option>)}
            </SelectBusca>
          </label>
        )}
        <label className={`text-sm space-y-1 ${form.tipo === 'credito' ? 'sm:col-span-2' : ''}`}><span>Ficha de destino *</span>
          <SelectBusca value={form.destinoId} onChange={e => setForm({ ...form, destinoId: e.target.value })} className="field" aria-label="Ficha de destino">
            <option value="">Selecione</option>{opcoes.map(f => <option key={f.id} value={f.id}>{f.nome}</option>)}
          </SelectBusca>
        </label>
        <label className="text-sm space-y-1"><span>Data *</span>
          <input type="date" value={form.data} onChange={e => setForm({ ...form, data: e.target.value })} className="field" aria-label="Data" />
        </label>
        <label className="text-sm space-y-1"><span>Competência *</span>
          <SeletorCompetencia value={form.competencia} onChange={v => setForm({ ...form, competencia: v })} rotulo="Competência" />
        </label>
        <label className="text-sm space-y-1"><span>Valor *</span>
          <CampoReais value={form.valor} onChange={valor => setForm({ ...form, valor })} className="field text-right font-mono" aria-label="Valor" />
        </label>
        <label className="text-sm space-y-1 sm:col-span-2"><span>Descrição</span>
          <input value={form.descricao} onChange={e => setForm({ ...form, descricao: e.target.value })} className="field" aria-label="Descrição" />
        </label>
      </div>
      {tentou && erros.length > 0 && <ul className="mt-3 text-sm text-destructive list-disc pl-5">{erros.map(e => <li key={e}>{e}</li>)}</ul>}
      <div className="flex justify-end gap-2 mt-5">
        <button type="button" onClick={() => setForm(null)} className="px-4 py-2 rounded-lg border text-sm">Cancelar</button>
        <button type="button" disabled={salvando} onClick={() => { setTentou(true); if (!erros.length) onSalvar(op); }}
          className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium disabled:opacity-50 flex items-center gap-2">{salvando && <Loader2 className="w-4 h-4 animate-spin" />} Salvar</button>
      </div>
    </Modal>
  );
}

function Historico({ lancamentos, movimentos, fichas, nomePorId, isAdmin, onEditar, onExcluir }: {
  lancamentos: LancamentoFicha[]; movimentos: Movimento[]; fichas: Ficha[]; nomePorId: Map<number, string>; isAdmin: boolean;
  onEditar: (l: LancamentoFicha) => void; onExcluir: (l: LancamentoFicha) => void;
}) {
  const [socio, setSocio] = useState('');
  const [mes, setMes] = useState('');
  const filtrados = lancamentos.filter(l => (!socio || l.destinoId === Number(socio) || l.origemId === Number(socio)) && (!mes || normalizarCompetencia(l.competencia) === mes));
  const totais = useMemo(() => totaisDoHistorico(lancamentos, movimentos, fichas, { socioId: socio ? Number(socio) : null, mes }), [lancamentos, movimentos, fichas, socio, mes]);
  return (
    <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
      <div className="p-4 border-b flex flex-wrap items-end gap-3">
        <h2 className="font-display font-semibold mr-auto">Histórico de lançamentos</h2>
        <label className="text-xs space-y-1"><span className="block">Sócio</span>
          <SelectBusca value={socio} onChange={e => setSocio(e.target.value)} className="field" aria-label="Filtrar por sócio"><option value="">Todos</option>{fichas.map(f => <option key={f.id} value={f.id}>{f.nome}</option>)}</SelectBusca>
        </label>
        <label className="text-xs space-y-1"><span className="block">Mês (competência)</span>
          <SeletorCompetencia value={mes} onChange={setMes} rotulo="Filtrar por mês" todos />
        </label>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm min-w-[800px]" aria-label="Histórico de lançamentos das fichas">
          <thead className="bg-muted/50"><tr>
            <th className="text-left p-2 font-medium">Data</th><th className="text-left p-2 font-medium">Competência</th>
            <th className="text-left p-2 font-medium">Tipo</th><th className="text-left p-2 font-medium">Origem</th>
            <th className="text-left p-2 font-medium">Destino</th><th className="text-right p-2 font-medium">Valor</th>
            <th className="text-left p-2 font-medium">Descrição</th>{isAdmin && <th className="p-2" />}
          </tr></thead>
          <tbody>
            {filtrados.map(l => (
              <tr key={l.id} className="border-t" data-lancamento={l.id}>
                <td className="p-2 whitespace-nowrap">{formatDate(l.data)}</td>
                <td className="p-2">{formatCompetencia(l.competencia)}</td>
                <td className="p-2">{l.tipo === 'credito' ? 'Crédito' : 'Transferência'}</td>
                <td className="p-2">{l.origemId ? nomePorId.get(l.origemId) ?? `#${l.origemId}` : '—'}</td>
                <td className="p-2">{nomePorId.get(l.destinoId) ?? `#${l.destinoId}`}</td>
                <td className="p-2 text-right font-mono">{moeda(l.valor)}</td>
                <td className="p-2">{l.descricao || '—'}</td>
                {isAdmin && <td className="p-2 text-right whitespace-nowrap">
                  <button type="button" onClick={() => onEditar(l)} className="p-1 rounded hover:bg-muted" aria-label="Editar lançamento"><Pencil className="w-4 h-4" /></button>
                  <button type="button" onClick={() => onExcluir(l)} className="p-1 rounded hover:bg-muted text-red-600" aria-label="Excluir lançamento"><Trash2 className="w-4 h-4" /></button>
                </td>}
              </tr>
            ))}
            {filtrados.length === 0 && <tr><td colSpan={8} className="p-6 text-center text-muted-foreground">Nenhum lançamento.</td></tr>}
          </tbody>
          <tfoot className="border-t-2 bg-muted/40" data-totais-historico>
            <tr className="font-semibold">
              <td className="p-2" colSpan={5}>Total ({totais.quantidade} lançamento(s) exibido(s))</td>
              <td className="p-2 text-right font-mono tabular-nums whitespace-nowrap" data-total-exibido>{moeda(totais.exibido)}</td>
              <td className="p-2" colSpan={isAdmin ? 2 : 1} />
            </tr>
            <tr className="text-xs">
              <td className="p-2" colSpan={isAdmin ? 8 : 7}>
                <span className="mr-4">Créditos: <strong className="font-mono text-emerald-700 dark:text-emerald-400" data-total-creditos-historico>{moeda(totais.creditos)}</strong></span>
                <span>Débitos: <strong className="font-mono text-red-600 dark:text-red-400" data-total-debitos-historico>{moeda(totais.debitos)}</strong>
                  <span className="text-muted-foreground"> (transferências enviadas {moeda(totais.enviadas)} + retiradas {moeda(totais.retiradas)})</span></span>
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

function Modal({ titulo, onClose, children }: { titulo: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-card rounded-xl border shadow-lg w-full max-w-lg p-5" onClick={e => e.stopPropagation()} role="dialog" aria-label={titulo}>
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display font-semibold text-lg">{titulo}</h2>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-muted" aria-label="Fechar"><X className="w-4 h-4" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}
