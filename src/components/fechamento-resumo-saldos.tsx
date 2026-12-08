'use client';
import { SelectBusca } from '@/components/select-busca';
import { Fragment, useState } from 'react';
import { ChevronDown, ChevronRight, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { CampoReais } from '@/components/campo-reais';
import { formatCompetencia, formatCurrency, formatDate } from '@/lib/utils';
import { valorDoTexto } from '@/lib/valor-reais';
import type { Fechamento } from '@/lib/fechamento';
import type { Apuracao, ApuracaoEmpresa, LinhaApuracao } from '@/lib/apuracao-saldos';
import { ROTULO_SITUACAO, type ConferenciaApuracao } from '@/lib/conferencia-apuracao';
import { excluirLinhaResumo, salvarLinhaResumo, textoAvisoHistorico, validarLinhaResumo, type ItemResumo, type LadoResumo, type LinhaResumo } from '@/lib/fechamento-resumo';

const ORIGEM: Record<string, string> = { manual: 'Histórico', automatica: 'Automática (saldo final geral)', lancamento: 'Lançamento marcado' };

/** Linha agrupada de lançamentos marcados: clique expande por empresa (empresa · N lançamentos · total); clique na
 *  empresa expande os lançamentos (data, descrição, banco, valor). Clique de novo recolhe. */
function LinhaAgrupada({ l, chave }: { l: LinhaResumo; chave: string }) {
  const [aberta, setAberta] = useState(false);
  const [empresasAbertas, setEmpresasAbertas] = useState<Set<string>>(new Set());
  const itens = l.itens ?? [];
  const porEmpresa = [...itens.reduce((m, x) => m.set(x.empresa, [...(m.get(x.empresa) ?? []), x]), new Map<string, ItemResumo[]>()).entries()];
  const alternarEmpresa = (e: string) => setEmpresasAbertas(s => { const n = new Set(s); if (n.has(e)) n.delete(e); else n.add(e); return n; });
  return <>
    <tr className="border-t cursor-pointer hover:bg-muted/40" data-origem="lancamento" data-linha-agrupada={l.descricao} aria-expanded={aberta} onClick={() => setAberta(v => !v)} title="Clique para ver por empresa">
      <td className="p-2 text-xs whitespace-nowrap">{formatCompetencia(l.competencia)}</td>
      <td className="p-2 text-xs"><span className="inline-flex items-center gap-1">{aberta ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}{l.descricao}</span>
        <span className="ml-1 text-[10px] text-muted-foreground" data-qtd-lancamentos>({itens.length} lançamento{itens.length === 1 ? '' : 's'})</span></td>
      <td className="p-2 text-right font-mono text-xs whitespace-nowrap">{formatCurrency(l.valor)}</td>
    </tr>
    {aberta && porEmpresa.map(([empresa, lista]) => {
      const total = Math.round(lista.reduce((t, x) => t + x.valor, 0) * 100) / 100;
      const abertaEmp = empresasAbertas.has(empresa);
      return <Fragment key={`${chave}-${empresa}`}>
        <tr className="bg-muted/20 cursor-pointer hover:bg-muted/40" data-empresa-resumo={empresa} aria-expanded={abertaEmp} onClick={() => alternarEmpresa(empresa)}>
          <td />
          <td className="p-1.5 pl-6 text-xs"><span className="inline-flex items-center gap-1">{abertaEmp ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}{empresa} · {lista.length} lançamento{lista.length === 1 ? '' : 's'}</span></td>
          <td className="p-1.5 text-right font-mono text-xs whitespace-nowrap">{formatCurrency(total)}</td>
        </tr>
        {abertaEmp && lista.map(x => (
          <tr key={x.id} className="bg-muted/10 text-[11px]" data-lancamento-resumo={x.id}>
            <td className="p-1 pl-2 whitespace-nowrap text-muted-foreground">{formatDate(x.data)}</td>
            <td className="p-1 pl-10">{x.descricao || '—'}<span className="block text-[10px] text-muted-foreground">{x.banco || 'Sem conta'}{x.semDescricao ? ' · descrição no resumo sugerida (não definida)' : ''}</span></td>
            <td className="p-1 text-right font-mono whitespace-nowrap">{formatCurrency(x.valor)}</td>
          </tr>
        ))}
      </Fragment>;
    })}
  </>;
}

function Lado({ titulo, linhas, total, rotuloTotal, cor }: { titulo: string; linhas: LinhaResumo[]; total: number; rotuloTotal: string; cor: string }) {
  return (
    <div className="bg-card rounded-xl border overflow-hidden min-w-0">
      <h3 className={`px-3 py-2 text-sm font-semibold ${cor}`}>{titulo}</h3>
      <div className="overflow-x-auto"><table className="w-full text-sm" aria-label={titulo}>
        <thead className="bg-muted/50"><tr><th className="text-left p-2 w-24">Mês</th><th className="text-left p-2">Descrição</th><th className="text-right p-2 w-36">Valor</th></tr></thead>
        <tbody>
          {linhas.length === 0 && <tr><td colSpan={3} className="p-3 text-center text-xs text-muted-foreground">Nenhuma linha.</td></tr>}
          {linhas.map((l, i) => l.origem === 'lancamento'
            ? <LinhaAgrupada key={`l-${l.competencia}-${l.descricao}-${i}`} l={l} chave={`${titulo}-${i}`} />
            : (
            <tr key={`${l.origem}-${l.id ?? l.lancamentoId ?? i}-${i}`} className="border-t" data-origem={l.origem} title={ORIGEM[l.origem ?? 'manual']}>
              <td className="p-2 text-xs whitespace-nowrap">{formatCompetencia(l.competencia)}</td>
              <td className="p-2 text-xs">{l.descricao}</td>
              <td className="p-2 text-right font-mono text-xs whitespace-nowrap">{formatCurrency(l.valor)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot className={`font-semibold ${cor}`}><tr><td className="p-2" colSpan={2}>{rotuloTotal}</td><td className="p-2 text-right font-mono whitespace-nowrap" data-total={rotuloTotal}>{formatCurrency(total)}</td></tr></tfoot>
      </table></div>
    </div>
  );
}

/** Lançamentos marcados sem "Descrição no resumo" gravada: aparecem pela sugestão; lista para o admin/aprovador revisar. */
function SemDescricao({ itens }: { itens: ItemResumo[] }) {
  if (!itens.length) return null;
  return (
    <details className="rounded-lg border border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200 px-3 py-2 text-xs" data-sem-descricao-resumo>
      <summary className="cursor-pointer">{itens.length} lançamento(s) marcado(s) sem "Descrição no resumo" definida: aparecem pela sugestão automática. Defina em Contas a Pagar / Receitas (edição ou ação em lote).</summary>
      <ul className="mt-2 space-y-0.5">{itens.map(x => <li key={x.id}>{formatDate(x.data)} · {x.empresa} · {x.descricao || '—'} · {formatCurrency(x.valor)}</li>)}</ul>
    </details>
  );
}

/** Guia Resumo saldos do Fechamento: ENTRADAS e SAÍDAS acumuladas do início até a competência e o rodapé (TOTAL
 *  RECEITA, TOTAL DESPESA, SALDO ACUMULADO CAIXA). */
export type PropsConferencia = { dados: ConferenciaApuracao | null; carregando: boolean; erro?: string; tolerancia: number; onTolerancia: (v: number) => Promise<void>; onAbrirApuracao?: () => void };

export function ResumoSaldosFechamento({ f, manual, isAdmin, onGravado, conferencia, apuracao }: { f: Fechamento; manual: { linhas: LinhaResumo[]; disponivel: boolean; erro?: string }; isAdmin: boolean; onGravado: () => void; conferencia?: PropsConferencia; apuracao?: Apuracao }) {
  const r = f.resumoSaldos;
  return (
    <div className="space-y-4" data-resumo-saldos>
      <p className="text-xs text-muted-foreground">Acumulado do início até {formatCompetencia(f.periodo.mes)}. Origens: histórico (lançado pelo administrador), linha automática a partir de 11/2026 com o saldo final geral de cada competência (positivo: <strong>SALDO GRUPO</strong> em entradas; negativo: <strong>RET.SÓCIO MÊS</strong> em saídas; competência em andamento: “(parcial)”) e lançamentos marcados com “Entra no resumo do fechamento?”.</p>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Lado titulo="ENTRADAS" linhas={r.entradas} total={r.totalEntradas} rotuloTotal="TOTAL RECEITA" cor="bg-emerald-50 text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200" />
        <Lado titulo="SAÍDAS" linhas={r.saidas} total={r.totalSaidas} rotuloTotal="TOTAL DESPESA" cor="bg-red-50 text-red-900 dark:bg-red-500/10 dark:text-red-200" />
      </div>
      {isAdmin && <SemDescricao itens={r.semDescricao ?? []} />}
      <div className="bg-card rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-2 font-semibold" data-saldo-acumulado>
        <span>SALDO ACUMULADO CAIXA</span><span className={`font-mono ${r.saldo < 0 ? 'text-red-700 dark:text-red-400' : ''}`}>{formatCurrency(r.saldo)}</span>
      </div>
      {apuracao && <ApuracaoDetalhada f={f} apuracao={apuracao} />}
      {conferencia && <QuadroConferencia c={conferencia} mes={f.periodo.mes} isAdmin={isAdmin} />}
      {isAdmin && <HistoricoResumoAdmin manual={manual} onGravado={onGravado} />}
    </div>
  );
}

type Form = { id?: number; competencia: string; lado: LadoResumo; descricao: string; valor: string; ordem: string };
const VAZIO: Form = { competencia: '', lado: 'entrada', descricao: '', valor: '', ordem: '' };

/** Seção do administrador: incluir, alterar e excluir as linhas manuais (histórico) do Resumo saldos. */
function HistoricoResumoAdmin({ manual, onGravado }: { manual: { linhas: LinhaResumo[]; disponivel: boolean; erro?: string }; onGravado: () => void }) {
  const [form, setForm] = useState<Form>(VAZIO);
  const [salvando, setSalvando] = useState(false);
  const salvar = async () => {
    const linha: LinhaResumo = { id: form.id, competencia: form.competencia, lado: form.lado, descricao: form.descricao, valor: valorDoTexto(form.valor) ?? NaN, ordem: Number(form.ordem) || 0 };
    const erro = validarLinhaResumo(linha); if (erro) { toast.error(erro); return; }
    setSalvando(true);
    try { await salvarLinhaResumo(true, linha); toast.success('Linha do resumo gravada.'); setForm(VAZIO); onGravado(); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível gravar.'); }
    finally { setSalvando(false); }
  };
  const excluir = async (l: LinhaResumo) => {
    if (!l.id || !window.confirm(`Excluir "${l.descricao}" (${formatCompetencia(l.competencia)})?`)) return;
    try { await excluirLinhaResumo(true, l.id); toast.success('Linha do resumo excluída.'); onGravado(); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível excluir.'); }
  };
  return (
    <details className="bg-card rounded-xl border" data-historico-resumo>
      <summary className="px-3 py-2 text-sm font-semibold cursor-pointer">Histórico do resumo (administrador)</summary>
      <div className="p-3 space-y-3 border-t">
        {textoAvisoHistorico(manual) && <p className="text-sm text-amber-800 dark:text-amber-300 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 px-3 py-2" role="status">{textoAvisoHistorico(manual)}</p>}
        {manual.disponivel ? <>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm space-y-1"><span className="block">Competência</span><input type="month" value={form.competencia} onChange={e => setForm(x => ({ ...x, competencia: e.target.value }))} className="field" aria-label="Competência da linha do resumo" /></label>
            <label className="text-sm space-y-1"><span className="block">Lado</span><SelectBusca value={form.lado} onChange={e => setForm(x => ({ ...x, lado: e.target.value as LadoResumo }))} className="field" aria-label="Lado da linha do resumo"><option value="entrada">Entrada</option><option value="saida">Saída</option></SelectBusca></label>
            <label className="text-sm space-y-1 flex-1 min-w-[220px]"><span className="block">Descrição</span><input value={form.descricao} onChange={e => setForm(x => ({ ...x, descricao: e.target.value }))} className="field w-full" aria-label="Descrição da linha do resumo" /></label>
            <label className="text-sm space-y-1"><span className="block">Valor</span><CampoReais value={form.valor} onChange={v => setForm(x => ({ ...x, valor: v }))} className="field text-right w-40" aria-label="Valor da linha do resumo" /></label>
            <label className="text-sm space-y-1"><span className="block">Ordem</span><input type="number" value={form.ordem} onChange={e => setForm(x => ({ ...x, ordem: e.target.value }))} className="field w-20" aria-label="Ordem da linha do resumo" /></label>
            <button type="button" onClick={salvar} disabled={salvando} className="text-sm px-3 py-1.5 rounded-lg bg-primary text-primary-foreground flex items-center gap-1.5 disabled:opacity-50">
              {salvando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} {form.id ? 'Salvar alteração' : 'Incluir linha'}
            </button>
            {form.id && <button type="button" onClick={() => setForm(VAZIO)} className="text-sm px-3 py-1.5 rounded-lg border hover:bg-muted">Cancelar</button>}
          </div>
          <div className="overflow-x-auto"><table className="w-full text-sm" aria-label="Histórico do resumo saldos">
            <thead className="bg-muted/50"><tr><th className="text-left p-2">Mês</th><th className="text-left p-2">Lado</th><th className="text-left p-2">Descrição</th><th className="text-right p-2">Valor</th><th className="p-2" /></tr></thead>
            <tbody>
              {manual.linhas.length === 0 && <tr><td colSpan={5} className="p-3 text-center text-xs text-muted-foreground">Nenhuma linha.</td></tr>}
              {manual.linhas.map(l => (
                <tr key={l.id} className="border-t">
                  <td className="p-2 text-xs">{formatCompetencia(l.competencia)}</td><td className="p-2 text-xs">{l.lado === 'entrada' ? 'Entrada' : 'Saída'}</td>
                  <td className="p-2 text-xs">{l.descricao}</td><td className="p-2 text-right font-mono text-xs">{formatCurrency(l.valor)}</td>
                  <td className="p-2 text-right whitespace-nowrap">
                    <button type="button" onClick={() => setForm({ id: l.id, competencia: l.competencia, lado: l.lado, descricao: l.descricao, valor: String(l.valor), ordem: String(l.ordem ?? '') })} className="p-1 rounded hover:bg-muted" aria-label={`Editar ${l.descricao}`}><Pencil className="w-4 h-4" /></button>
                    <button type="button" onClick={() => excluir(l)} className="p-1 rounded hover:bg-red-50 text-red-700" aria-label={`Excluir ${l.descricao}`}><Trash2 className="w-4 h-4" /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </> : manual.erro ? (
          // Erro de leitura: o histórico continua na tela (só leitura) até a próxima leitura funcionar.
          <div className="overflow-x-auto"><table className="w-full text-sm" aria-label="Histórico do resumo saldos (somente leitura)">
            <tbody>
              {manual.linhas.map((l, i) => (
                <tr key={l.id ?? `h${i}`} className="border-t">
                  <td className="p-2 text-xs">{formatCompetencia(l.competencia)}</td><td className="p-2 text-xs">{l.lado === 'entrada' ? 'Entrada' : 'Saída'}</td>
                  <td className="p-2 text-xs">{l.descricao}</td><td className="p-2 text-right font-mono text-xs">{formatCurrency(l.valor)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        ) : null}
      </div>
    </details>
  );
}

function linhasManuais(e: ApuracaoEmpresa): LinhaApuracao[] {
  return [...e.entradas, ...e.saidas].filter(l => l.manual || l.grupo === 'entrada_manual' || l.grupo === 'saida_manual');
}

function ApuracaoDetalhada({ f, apuracao }: { f: Fechamento; apuracao: Apuracao }) {
  const contas = (e: ApuracaoEmpresa) => [...e.entradas].filter(l => l.grupo === 'saldo_final' || l.grupo === 'caixa');
  const empresas = apuracao.empresas.filter(e => e.empresa !== 'GRUPO (fichas dos sócios)');
  const totalContas = empresas.reduce((s, e) => s + contas(e).reduce((t, l) => t + l.valor, 0), 0);
  const manuais = empresas.flatMap(e => linhasManuais(e).map(l => ({ ...l, empresa: e.empresa })));
  const corte = f.periodo.corte.split('-').reverse().join('/');
  return (
    <details className="bg-card rounded-xl border overflow-hidden" data-apuracao-fechamento>
      <summary className="px-4 py-3 cursor-pointer list-none flex flex-wrap items-center justify-between gap-2 hover:bg-muted/30"><span className="font-semibold text-sm">Apuração de saldos até {corte}</span><span className="text-xs text-muted-foreground">{empresas.length} empresa(s) · {formatCurrency(totalContas)}</span></summary>
      <div className="border-t p-3 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-sm">
          <div className="rounded-lg bg-muted/40 px-3 py-2"><span className="block text-xs text-muted-foreground">Contas bancárias e caixa</span><strong className="font-mono">{formatCurrency(totalContas)}</strong></div>
          <div className="rounded-lg bg-muted/40 px-3 py-2"><span className="block text-xs text-muted-foreground">Lançamentos manuais</span><strong className="font-mono">{formatCurrency(manuais.reduce((s, l) => s + (l.grupo === 'saida_manual' ? -l.valor : l.valor), 0))}</strong></div>
          <div className="rounded-lg bg-muted/40 px-3 py-2"><span className="block text-xs text-muted-foreground">Data de corte</span><strong>{corte}</strong></div>
        </div>
        <p className="text-[11px] text-muted-foreground">Os saldos calculados usam os lançamentos pagos até a data de corte do Fechamento. Saldos informados e lançamentos manuais permanecem identificados separadamente.</p>
        <div className="space-y-2">{empresas.map(e => { const ls = contas(e); const ms = linhasManuais(e); return <details key={e.empresa} className="rounded-lg border" data-empresa-saldo={e.empresa}>
          <summary className="px-3 py-2 cursor-pointer flex items-center justify-between gap-2 text-sm"><span className="font-semibold">{e.empresa}</span><span className="font-mono">{formatCurrency(ls.reduce((s, l) => s + l.valor, 0))}</span></summary>
          <div className="border-t overflow-x-auto"><table className="w-full text-sm" aria-label={`Saldos por conta ${e.empresa}`}><thead className="bg-muted/50"><tr><th className="text-left p-2">Conta</th><th className="text-left p-2">Origem</th><th className="text-right p-2">Saldo até {corte}</th></tr></thead><tbody>{ls.map(l => <tr key={l.chave} className="border-t"><td className="p-2 text-xs">{l.descricao}</td><td className="p-2 text-xs text-muted-foreground">{l.grupo === 'caixa' ? 'Informado manualmente' : l.detalhe ?? 'Calculado'}</td><td className="p-2 text-right font-mono text-xs">{formatCurrency(l.valor)}</td></tr>)}</tbody><tfoot className="bg-muted/40 font-semibold"><tr><td className="p-2 text-xs" colSpan={2}>Total da empresa</td><td className="p-2 text-right font-mono text-xs">{formatCurrency(ls.reduce((s, l) => s + l.valor, 0))}</td></tr></tfoot></table>
            {ms.length > 0 && <div className="border-t p-2"><p className="text-xs font-semibold mb-1">Lançamentos manuais da competência</p><table className="w-full text-xs"><tbody>{ms.map(l => <tr key={l.chave} className="border-t"><td className="py-1">{l.grupo === 'saida_manual' ? 'Saída' : 'Entrada'}</td><td className="py-1">{l.descricao}</td><td className="py-1 text-right font-mono">{formatCurrency(l.valor)}</td></tr>)}</tbody></table></div>}
          </div></details>; })}</div>
        {manuais.length === 0 && <p className="text-xs text-muted-foreground">Nenhum lançamento manual foi feito nesta competência.</p>}
      </div>
    </details>
  );
}

const COR_SITUACAO = {
  confere: 'bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-800',
  proximo: 'bg-amber-50 text-amber-900 border-amber-300 dark:bg-amber-500/10 dark:text-amber-200 dark:border-amber-800',
  divergente: 'bg-red-50 text-red-800 border-red-300 dark:bg-red-500/10 dark:text-red-300 dark:border-red-800',
} as const;
const mmaaaa = (mes: string) => `${mes.slice(5, 7)}/${mes.slice(0, 4)}`;
const pct = (v: number | null) => (v === null ? '—' : `${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`);

/** Conferência do SALDO ACUMULADO CAIXA com o Resultado do mês (total do grupo) da Apuração de Saldos. */
function QuadroConferencia({ c, mes, isAdmin }: { c: PropsConferencia; mes: string; isAdmin: boolean }) {
  const [editando, setEditando] = useState(false);
  const [texto, setTexto] = useState('');
  const [gravando, setGravando] = useState(false);
  const d = c.dados;
  const salvar = async () => {
    const v = valorDoTexto(texto);
    if (v === null || v < 0) { toast.error('Informe uma tolerância válida.'); return; }
    setGravando(true);
    try { await c.onTolerancia(v); toast.success('Tolerância gravada.'); setEditando(false); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível gravar a tolerância.'); }
    finally { setGravando(false); }
  };
  return (
    <div className="bg-card rounded-xl border overflow-hidden" data-conferencia-apuracao>
      <div className="px-3 py-2 bg-muted/50 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Conferência com a Apuração de Saldos — competência {mmaaaa(mes)}</h3>
        {c.onAbrirApuracao && <button type="button" onClick={c.onAbrirApuracao} className="text-xs text-primary underline" data-abrir-apuracao>Abrir Apuração de Saldos</button>}
      </div>
      {c.erro ? <p className="p-3 text-sm text-destructive" role="alert">Não foi possível carregar a Apuração de Saldos: {c.erro}</p>
        : c.carregando || !d ? <p className="p-3 text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Carregando a Apuração de Saldos…</p>
        : <div className="p-3 space-y-3">
          {d.quinzena && <p className="text-xs rounded-lg border border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200 px-3 py-2" role="status" data-aviso-quinzena>1ª quinzena: a Apuração de Saldos é mensal; comparação válida no mês completo. Valores da Apuração do mês até a data.</p>}
          <table className="w-full text-sm" aria-label="Conferência com a Apuração de Saldos">
            <tbody>
              <tr className="border-b"><td className="py-1.5">Saldo acumulado caixa (Fechamento)</td><td className="py-1.5 text-right font-mono" data-conf-fechamento>{formatCurrency(d.saldoFechamento)}</td></tr>
              <tr className="border-b"><td className="py-1.5">Resultado do mês — total do grupo (Apuração de Saldos)</td><td className="py-1.5 text-right font-mono" data-conf-apuracao>{formatCurrency(d.resultadoApuracao)}</td></tr>
              <tr className="border-b font-semibold"><td className="py-1.5">Diferença (Apuração − Fechamento)</td><td className="py-1.5 text-right font-mono" data-conf-diferenca>{formatCurrency(d.diferenca)} <span className="text-xs font-normal text-muted-foreground">({pct(d.percentual)} das receitas do mês)</span></td></tr>
              <tr><td className="py-1.5">Situação</td><td className="py-1.5 text-right">
                <span className={`inline-block text-xs font-semibold px-2 py-0.5 rounded-full border ${COR_SITUACAO[d.situacao]}`} data-situacao={d.situacao}>{ROTULO_SITUACAO[d.situacao]}</span>
              </td></tr>
            </tbody>
          </table>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span data-tolerancia>Tolerância: {formatCurrency(d.tolerancia)} (Confere até a tolerância; Próximo até 3×; acima, Divergente).</span>
            {isAdmin && !editando && <button type="button" onClick={() => { setTexto(String(d.tolerancia)); setEditando(true); }} className="text-primary underline">Alterar tolerância</button>}
            {isAdmin && editando && <>
              <CampoReais value={texto} onChange={setTexto} className="field text-right w-32 py-1 text-xs" aria-label="Tolerância da conferência" />
              <button type="button" onClick={() => void salvar()} disabled={gravando} className="px-2 py-1 rounded border text-xs hover:bg-muted disabled:opacity-50">{gravando ? 'Gravando…' : 'Gravar'}</button>
              <button type="button" onClick={() => setEditando(false)} className="px-2 py-1 rounded text-xs hover:bg-muted">Cancelar</button>
            </>}
          </div>
          <details data-conferencia-por-empresa>
            <summary className="text-xs cursor-pointer text-primary">Resultado do mês por empresa (Apuração de Saldos)</summary>
            <table className="w-full text-sm mt-2" aria-label="Resultado do mês por empresa na Apuração">
              <tbody>
                {d.porEmpresa.map(x => <tr key={x.empresa} className="border-t" data-empresa-apuracao={x.empresa}><td className="py-1">{x.empresa}</td><td className={`py-1 text-right font-mono ${x.resultado < 0 ? 'text-red-700 dark:text-red-400' : ''}`}>{formatCurrency(x.resultado)}</td></tr>)}
              </tbody>
              <tfoot><tr className="border-t font-semibold"><td className="py-1">Total do grupo</td><td className="py-1 text-right font-mono">{formatCurrency(d.resultadoApuracao)}</td></tr></tfoot>
            </table>
          </details>
        </div>}
    </div>
  );
}
