'use client';
import { SelectBusca } from '@/components/select-busca';
import { useEffect, useMemo, useState } from 'react';
import { Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { CampoReais } from '@/components/campo-reais';
import { formatCompetencia, formatCurrency } from '@/lib/utils';
import { valorDoTexto } from '@/lib/valor-reais';
import { ORDEM_EMPRESAS } from '@/lib/fechamento';
import {
  carregarHistorico, competenciaTemDados, excluirHistorico, MSG_HISTORICO_SEM_TABELA, salvarHistorico, validarHistorico, type LinhaHistorico,
} from '@/lib/fechamento-historico';

type Form = { id?: number; competencia: string; empresa: string; receita: string; despesa: string };
const VAZIO: Form = { competencia: '', empresa: '', receita: '', despesa: '' };
const GRUPO = 'Grupo (total)';

/** Configurações (só administrador): totais de receita e despesa de meses anteriores ao início dos dados no app, usados
 *  pelo comparativo mensal do Fechamento quando o mês não tem lançamentos no app. */
export function FechamentoHistoricoAdmin({ isAdmin }: { isAdmin: boolean }) {
  const [estado, setEstado] = useState<{ carregando: boolean; disponivel: boolean; linhas: LinhaHistorico[] }>({ carregando: true, disponivel: true, linhas: [] });
  const [versao, setVersao] = useState(0);
  const [form, setForm] = useState<Form>(VAZIO);
  const [salvando, setSalvando] = useState(false);
  const [avisoDados, setAvisoDados] = useState<string | null>(null);
  useEffect(() => { let ativo = true; carregarHistorico().then(r => { if (ativo) setEstado({ carregando: false, ...r }); }); return () => { ativo = false; }; }, [versao]);
  // Mês que já tem lançamentos no app: o comparativo usa o app (o total histórico não é usado).
  useEffect(() => {
    let ativo = true; setAvisoDados(null);
    if (!/^\d{4}-\d{2}$/.test(form.competencia)) return;
    competenciaTemDados(form.competencia).then(tem => { if (ativo && tem) setAvisoDados(`${formatCompetencia(form.competencia)} já tem lançamentos no app: o comparativo usa o app e não este total.`); }).catch(() => {});
    return () => { ativo = false; };
  }, [form.competencia]);
  const totais = useMemo(() => ({ receita: estado.linhas.filter(l => !l.empresa).reduce((s, l) => s + l.receita, 0), despesa: estado.linhas.filter(l => !l.empresa).reduce((s, l) => s + l.despesa, 0) }), [estado.linhas]);
  const salvar = async () => {
    const linha: LinhaHistorico = { id: form.id, competencia: form.competencia, empresa: form.empresa || null, receita: valorDoTexto(form.receita) ?? NaN, despesa: valorDoTexto(form.despesa) ?? NaN };
    const erro = validarHistorico(linha); if (erro) { toast.error(erro); return; }
    setSalvando(true);
    try { await salvarHistorico(isAdmin, linha); toast.success('Total histórico gravado.'); setForm(VAZIO); setVersao(v => v + 1); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível gravar.'); }
    finally { setSalvando(false); }
  };
  const excluir = async (l: LinhaHistorico) => {
    if (!l.id || !window.confirm(`Excluir o total de ${formatCompetencia(l.competencia)} (${l.empresa ?? GRUPO})?`)) return;
    try { await excluirHistorico(isAdmin, l.id); toast.success('Total histórico excluído.'); setVersao(v => v + 1); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível excluir.'); }
  };
  if (!isAdmin) return <p className="text-sm text-muted-foreground">Somente o administrador vê e altera os totais históricos.</p>;
  return (
    <div className="space-y-3" data-fechamento-historico>
      <p className="text-xs text-muted-foreground">Receita e despesa de meses <strong>anteriores ao início dos dados no app</strong>. O comparativo mensal do Fechamento usa o app quando o mês tem lançamentos e estes totais quando não tem. Empresa em branco = total do grupo.</p>
      {estado.carregando ? <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Carregando…</p>
        : !estado.disponivel ? <p className="text-sm text-amber-800 dark:text-amber-300 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 px-3 py-2" role="status">{MSG_HISTORICO_SEM_TABELA}</p>
        : <>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm space-y-1"><span className="block">Competência</span><input type="month" value={form.competencia} onChange={e => setForm(f => ({ ...f, competencia: e.target.value }))} className="field" aria-label="Competência do total histórico" /></label>
            <label className="text-sm space-y-1"><span className="block">Empresa</span>
              <SelectBusca value={form.empresa} onChange={e => setForm(f => ({ ...f, empresa: e.target.value }))} className="field" aria-label="Empresa do total histórico">
                <option value="">{GRUPO}</option>{ORDEM_EMPRESAS.map(e => <option key={e} value={e}>{e}</option>)}
              </SelectBusca>
            </label>
            <label className="text-sm space-y-1"><span className="block">Receita</span><CampoReais value={form.receita} onChange={t => setForm(f => ({ ...f, receita: t }))} className="field text-right w-40" aria-label="Receita do mês" /></label>
            <label className="text-sm space-y-1"><span className="block">Despesa</span><CampoReais value={form.despesa} onChange={t => setForm(f => ({ ...f, despesa: t }))} className="field text-right w-40" aria-label="Despesa do mês" /></label>
            <button type="button" onClick={salvar} disabled={salvando} className="text-sm px-3 py-1.5 rounded-lg bg-primary text-primary-foreground flex items-center gap-1.5 disabled:opacity-50">
              {salvando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} {form.id ? 'Salvar alteração' : 'Lançar total'}
            </button>
            {form.id && <button type="button" onClick={() => setForm(VAZIO)} className="text-sm px-3 py-1.5 rounded-lg border hover:bg-muted">Cancelar</button>}
          </div>
          {avisoDados && <p className="text-xs text-amber-800 dark:text-amber-300" data-aviso-dados-app>{avisoDados}</p>}
          <div className="overflow-x-auto"><table className="w-full text-sm" aria-label="Totais históricos do fechamento">
            <thead className="bg-muted/50"><tr><th className="text-left p-2">Competência</th><th className="text-left p-2">Empresa</th><th className="text-right p-2">Receita</th><th className="text-right p-2">Despesa</th><th className="p-2" /></tr></thead>
            <tbody>
              {estado.linhas.length === 0 && <tr><td colSpan={5} className="p-3 text-center text-xs text-muted-foreground">Nenhum total lançado.</td></tr>}
              {estado.linhas.map(l => (
                <tr key={l.id} className="border-t">
                  <td className="p-2">{formatCompetencia(l.competencia)}</td><td className="p-2 text-xs">{l.empresa ?? GRUPO}</td>
                  <td className="p-2 text-right font-mono">{formatCurrency(l.receita)}</td><td className="p-2 text-right font-mono">{formatCurrency(l.despesa)}</td>
                  <td className="p-2 text-right whitespace-nowrap">
                    <button type="button" onClick={() => setForm({ id: l.id, competencia: l.competencia, empresa: l.empresa ?? '', receita: String(l.receita), despesa: String(l.despesa) })} className="p-1 rounded hover:bg-muted" aria-label={`Editar ${l.competencia}`}><Pencil className="w-4 h-4" /></button>
                    <button type="button" onClick={() => excluir(l)} className="p-1 rounded hover:bg-red-50 text-red-700" aria-label={`Excluir ${l.competencia}`}><Trash2 className="w-4 h-4" /></button>
                  </td>
                </tr>
              ))}
            </tbody>
            {estado.linhas.length > 0 && <tfoot className="bg-muted/50 font-semibold"><tr><td className="p-2" colSpan={2}>Total do grupo</td><td className="p-2 text-right font-mono">{formatCurrency(totais.receita)}</td><td className="p-2 text-right font-mono">{formatCurrency(totais.despesa)}</td><td /></tr></tfoot>}
          </table></div>
        </>}
    </div>
  );
}
