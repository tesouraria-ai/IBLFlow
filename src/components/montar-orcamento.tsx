'use client';
import { Fragment, useMemo, useState } from 'react';
import { Loader2, Save } from 'lucide-react';
import { toast } from 'sonner';
import { useIsAdmin } from '@/hooks/use-is-admin';
import { useCanAprovar } from '@/hooks/use-can-aprovar';
import { useMovimentosDoPeriodo } from '@/hooks/use-periodo';
import { useOrcamentoDoMes } from '@/hooks/use-orcamento';
import { formatCompetencia, formatCurrency } from '@/lib/utils';
import { salvarOrcadoEmLote } from '@/lib/orcamento';
import type { TipoReceita } from '@/lib/tipos-receita';
import { CampoReais } from '@/components/campo-reais';
import {
  linhaComValor, linhasMontarOrcamento, linhasParaSalvar, mesSeguinte, temOrcadoGravado, totaisMontar, tresMesesAnteriores,
  type LinhaMontar,
} from '@/lib/montar-orcamento';

const th = 'py-2 px-2 font-medium text-right whitespace-nowrap';
const td = 'py-1.5 px-2 text-right font-mono text-xs whitespace-nowrap';
const v = (n: number) => (Math.abs(n) < 0.005 ? '—' : formatCurrency(n));
const cent = (n: number) => Math.round(n * 100) / 100;

/** Aba "Montar orçamento": prepara o orçado de M+1 a partir do mês do topo (M). Sempre o grupo inteiro. Admin e
 *  aprovador salvam; os demais só visualizam. */
export function MontarOrcamento({ mes, movimentosMes, carregandoMes, tipos }: { mes: string; movimentosMes: any[]; carregandoMes: boolean; tipos: TipoReceita[] }) {
  const isAdmin = useIsAdmin();
  const podeAprovar = useCanAprovar();
  const seguinte = mesSeguinte(mes);
  const anteriores = useMemo(() => tresMesesAnteriores(mes), [mes]);
  const ant = useMovimentosDoPeriodo('competencia', anteriores);
  const seg = useMovimentosDoPeriodo('competencia', [seguinte]);
  const [versao, setVersao] = useState(0);
  const orc = useOrcamentoDoMes(seguinte, versao);
  const podeSalvar = (isAdmin || podeAprovar) && orc.disponivel;
  const [mostrarVazios, setMostrarVazios] = useState(false);
  // Orçamento digitado por plano (sem entrada = valor inicial da linha). Guardado por mês: trocar o mês do topo limpa.
  const [digitado, setDigitado] = useState<{ mes: string; valores: Record<string, number | ''> }>({ mes, valores: {} });
  const valores = digitado.mes === mes ? digitado.valores : {};
  const [salvando, setSalvando] = useState(false);

  const carregando = carregandoMes || ant.carregando || seg.carregando || orc.carregando;
  const grupos = useMemo(() => linhasMontarOrcamento({ mes, movimentosMes, movimentosAnteriores: ant.movimentos, movimentosSeguinte: seg.movimentos, orcadoSeguinte: orc.linhas, tipos }),
    [mes, movimentosMes, ant.movimentos, seg.movimentos, orc.linhas, tipos]);
  const visiveis = grupos.map(g => ({ ...g, planos: mostrarVazios ? g.planos : g.planos.filter(linhaComValor) })).filter(g => g.planos.length);
  const valorCampo = (l: LinhaMontar): number | '' => (l.plano in valores ? valores[l.plano]! : l.inicial);
  const somaOrcamento = (planos: LinhaMontar[]) => cent(planos.reduce((s, l) => s + (l.editavel ? Number(valorCampo(l) || 0) : 0), 0));
  const todos = grupos.flatMap(g => g.planos);
  const tot = totaisMontar(todos);

  const salvar = async () => {
    const linhas = linhasParaSalvar(grupos, mes, valores);
    if (!linhas.length) { toast.error('Nenhum plano com Orçamento maior que zero para gravar.'); return; }
    const aviso = temOrcadoGravado(grupos)
      ? `\n\nAtenção: ${formatCompetencia(seguinte)} já tem orçado gravado. Os planos com valor serão substituídos; planos com zero ou vazio não são gravados e mantêm o que já está gravado.`
      : '';
    if (!window.confirm(`Gravar o orçamento de ${formatCompetencia(seguinte)} (todas as empresas) para ${linhas.length} plano(s)?${aviso}`)) return;
    setSalvando(true);
    try {
      const r = await salvarOrcadoEmLote(isAdmin || podeAprovar, linhas);
      if (r.falhas.length) toast.error(`${r.falhas.length} plano(s) não foram gravados: ${r.falhas.map(f => `${f.linha} (${f.erro})`).join('; ')}`);
      if (r.gravadas.length) toast.success(`Orçamento de ${formatCompetencia(seguinte)} gravado: ${r.gravadas.length} plano(s).`);
      setVersao(x => x + 1);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível salvar.'); }
    finally { setSalvando(false); }
  };

  return (
    <div className="space-y-4" aria-label="Montar orçamento" data-montar-orcamento>
      <div className="bg-card rounded-xl border shadow-sm p-4 flex items-end gap-3 flex-wrap">
        <div className="basis-full">
          <p className="font-medium">Orçamento de {formatCompetencia(seguinte)} a partir de {formatCompetencia(mes)}{carregando ? ' · carregando…' : ''}</p>
          <p className="text-xs text-muted-foreground mt-1" data-aviso-grupo>
            Esta aba mostra sempre o grupo inteiro (todas as empresas): o filtro de empresa do topo não se aplica aqui. Tudo por competência, com as
            mesmas exclusões do Executado (transferências entre filiais, retiradas de sócio e receitas) e sem as canceladas.
            {' '}Sugestão = Projeção do mês (pago + a pagar). Média = só o que foi pago em {anteriores.map(formatCompetencia).join(', ')}, dividido por 3.
            {' '}O campo Orçamento começa com o valor já gravado em {formatCompetencia(seguinte)}, quando houver; senão, com a sugestão. Zero ou vazio não é gravado (e não apaga o que já está gravado).
          </p>
        </div>
        <label className="text-sm flex items-center gap-2"><input type="checkbox" checked={mostrarVazios} onChange={e => setMostrarVazios(e.target.checked)} /> Mostrar planos sem valor</label>
        <div className="ml-auto flex items-center gap-3">
          {!podeSalvar && <span className="text-xs text-muted-foreground" data-somente-leitura>{orc.disponivel ? 'Somente o administrador ou o aprovador salva o orçamento.' : 'Não foi possível ler o orçamento do banco: gravação desativada.'}</span>}
          {podeSalvar && (
            <button type="button" onClick={salvar} disabled={salvando || carregando} className="px-3 py-2 rounded-lg bg-primary text-primary-foreground text-sm flex items-center gap-1.5 disabled:opacity-50">
              {salvando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Salvar orçamento de {formatCompetencia(seguinte)}
            </button>
          )}
        </div>
      </div>

      <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
        <div className="overflow-auto max-h-[70vh]">
          <table className="w-full text-sm" aria-label="Montar orçamento por plano">
            <thead className="bg-muted sticky top-0 z-10">
              <tr className="text-muted-foreground">
                <th className="py-2 px-3 font-medium text-left">Plano de contas</th>
                <th className={th}>Pago no mês</th><th className={th}>A pagar no mês</th><th className={th}>Projeção do mês</th>
                <th className={th}>Média dos 3 meses anteriores</th><th className={th}>Já lançado em {formatCompetencia(seguinte)}</th>
                <th className={th}>Sugestão</th><th className={th}>Orçamento {formatCompetencia(seguinte)}</th>
              </tr>
            </thead>
            <tbody>
              {visiveis.length === 0 && <tr><td colSpan={8} className="py-6 text-center text-xs text-muted-foreground">Nenhum plano com valor. Marque "Mostrar planos sem valor" para ver todos.</td></tr>}
              {visiveis.map(g => {
                const t = totaisMontar(g.planos);
                return (
                  <Fragment key={g.grupo}>
                    <tr className="border-t-2 border-primary/30 bg-primary/10" data-grupo={g.grupo}>
                      <td colSpan={8} className="py-2 px-3 text-xs font-bold uppercase tracking-wide text-primary">{g.grupo}</td>
                    </tr>
                    {g.planos.map(l => (
                      <tr key={l.plano} className="border-t border-border/50" data-plano={l.plano}>
                        <td className="py-1.5 px-3 pl-6 text-xs break-words [overflow-wrap:anywhere]">{l.plano}</td>
                        <td className={td}>{v(l.pago)}</td><td className={td}>{v(l.aPagar)}</td><td className={td}>{v(l.projecao)}</td>
                        <td className={td}>{v(l.media)}</td><td className={td}>{v(l.lancadoSeguinte)}</td><td className={td}>{v(l.sugestao)}</td>
                        <td className={td}>
                          {l.editavel ? (
                            <div className="flex flex-col items-end gap-0.5">
                              <CampoReais value={valorCampo(l)} disabled={!podeSalvar} aria-label={`Orçamento de ${l.plano}`}
                                onChange={(x, n) => setDigitado({ mes, valores: { ...valores, [l.plano]: x === '' || n === null ? '' : n } })}
                                className="w-32 text-right text-xs border rounded px-2 py-1 bg-background font-mono disabled:opacity-60 disabled:cursor-not-allowed" />
                              {l.origemInicial === 'gravado' && (
                                <span className="text-[10px] font-sans text-muted-foreground" data-origem-gravado>já gravado: {formatCurrency(l.gravado!)}</span>
                              )}
                            </div>
                          ) : <span className="text-[10px] font-sans text-muted-foreground">sem plano: não orçável</span>}
                        </td>
                      </tr>
                    ))}
                    <tr className="border-t bg-muted/50 font-semibold" data-subtotal={g.grupo}>
                      <td className="py-1.5 px-3 text-xs">Subtotal {g.grupo}</td>
                      <td className={td}>{formatCurrency(t.pago)}</td><td className={td}>{formatCurrency(t.aPagar)}</td><td className={td}>{formatCurrency(t.projecao)}</td>
                      <td className={td}>{formatCurrency(t.media)}</td><td className={td}>{formatCurrency(t.lancadoSeguinte)}</td><td className={td}>{formatCurrency(t.sugestao)}</td>
                      <td className={td}>{formatCurrency(somaOrcamento(grupos.find(x => x.grupo === g.grupo)!.planos))}</td>
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
            <tfoot className="bg-muted font-semibold sticky bottom-0">
              <tr data-total-montar>
                <td className="py-2 px-3 text-xs">Total geral</td>
                <td className={td}>{formatCurrency(tot.pago)}</td><td className={td}>{formatCurrency(tot.aPagar)}</td><td className={td}>{formatCurrency(tot.projecao)}</td>
                <td className={td}>{formatCurrency(tot.media)}</td><td className={td}>{formatCurrency(tot.lancadoSeguinte)}</td><td className={td}>{formatCurrency(tot.sugestao)}</td>
                <td className={td}>{formatCurrency(somaOrcamento(todos))}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
}
