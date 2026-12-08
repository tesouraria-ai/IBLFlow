'use client';
import { SelectBusca } from '@/components/select-busca';
import { useMemo, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, ArrowUpDown, Download, X } from 'lucide-react';
import { toast } from 'sonner';
import { useStore } from '@/lib/store';
import { formatCompetencia, formatCurrency, formatDate, mesmaEmpresa } from '@/lib/utils';
import { gerarXlsx } from '@/lib/xlsx-writer';
import { chaveFilial, classificacoesDespesa, empresaDaEdicao, filiaisDaEmpresa, opcoesBancos, planosDaClassificacao } from '@/lib/opcoes-edicao';
import { SelectCadastro } from '@/components/edicao-lancamento';
import { HistoricoLancamento } from '@/components/historico-lancamento';
import { normalizarCompetencia } from '@/lib/competencia';
import { MSG_CONTA_OBRIGATORIA } from '@/lib/pagamento';
import {
  COLUNAS_ANALITICO, exportacaoAnalitico, filtrarAnalitico, ordenarAnalitico, tituloEscopo, totalExibidoAnalitico,
  type ColunaAnalitico, type EscopoAnalitico,
} from '@/lib/orcamento';

const LARGURA: Partial<Record<ColunaAnalitico, string>> = { vencimento: 'w-[92px]', pagamento: 'w-[92px]', competencia: 'w-[76px]', valor: 'w-[120px]', status: 'w-[84px]', origem: 'w-[84px]' };

/** Relatório analítico do Executado (plano, grupo ou mês inteiro), com filtros, ordenação, Excel e edição da linha.
 *  `empresaInicial`: empresa do topo (abre já filtrado nela; "Limpar filtros" volta para Todas). */
export function AnaliticoOrcamento({ mes, escopo, linhas: todas, valorClicado, onVoltar, empresaInicial = 'Todas' }: {
  mes: string; escopo: EscopoAnalitico; linhas: any[]; valorClicado: number; onVoltar: () => void; empresaInicial?: string;
}) {
  const [empresa, setEmpresa] = useState(empresaInicial || 'Todas');
  const [pagDe, setPagDe] = useState('');
  const [pagAte, setPagAte] = useState('');
  const [ordem, setOrdem] = useState<{ coluna: ColunaAnalitico; direcao: 'asc' | 'desc' } | null>(null);
  const [editando, setEditando] = useState<any | null>(null);
  // Opções: empresas das linhas; a do topo entra mesmo sem linhas, para o seletor mostrar o filtro aplicado.
  const empresas = useMemo(() => {
    const nomes = new Set(todas.map(m => String(COLUNAS_ANALITICO.find(c => c.id === 'empresa')!.valor(m))));
    if (empresaInicial && empresaInicial !== 'Todas' && ![...nomes].some(n => mesmaEmpresa(n, empresaInicial))) nomes.add(empresaInicial);
    return [...nomes].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [todas, empresaInicial]);
  const linhas = useMemo(() => ordenarAnalitico(filtrarAnalitico(todas, { empresa, pagDe, pagAte }), ordem?.coluna ?? null, ordem?.direcao ?? 'asc'), [todas, empresa, pagDe, pagAte, ordem]);
  const total = totalExibidoAnalitico(linhas);
  const filtrado = empresa !== 'Todas' || !!pagDe || !!pagAte;
  const clicar = (coluna: ColunaAnalitico) => setOrdem(o => (!o || o.coluna !== coluna ? { coluna, direcao: 'asc' } : o.direcao === 'asc' ? { coluna, direcao: 'desc' } : null));
  const exportar = () => {
    const url = URL.createObjectURL(new Blob([gerarXlsx(exportacaoAnalitico(linhas), 'Analítico')], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = document.createElement('a'); a.href = url; a.download = `analitico_${mes}_${tituloEscopo(escopo).replace(/[^\w]+/g, '_')}.xlsx`; a.click(); URL.revokeObjectURL(url);
  };
  const celula = (m: any, id: ColunaAnalitico) => {
    const v = COLUNAS_ANALITICO.find(c => c.id === id)!.valor(m);
    if (id === 'valor') return formatCurrency(Number(v));
    if (id === 'vencimento' || id === 'pagamento') return v ? formatDate(String(v)) : '—';
    if (id === 'competencia') return formatCompetencia(String(v));
    return String(v || '—');
  };

  return (
    <div className="space-y-4" aria-label="Analítico do executado">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={onVoltar} className="text-sm px-3 py-1.5 rounded-lg border flex items-center gap-1.5 hover:bg-muted"><ArrowLeft className="w-4 h-4" /> Voltar ao orçamento</button>
        <h2 className="font-display font-semibold text-lg">Analítico · {tituloEscopo(escopo)} · competência {formatCompetencia(mes)}</h2>
        <button type="button" onClick={exportar} disabled={!linhas.length} className="ml-auto text-sm px-3 py-1.5 rounded-lg border flex items-center gap-1.5 hover:bg-muted disabled:opacity-50"><Download className="w-4 h-4" /> Exportar para Excel</button>
      </div>
      <div className="bg-card rounded-xl border shadow-sm p-4 flex flex-wrap items-end gap-3">
        <label className="text-sm space-y-1"><span>Empresa</span>
          <SelectBusca value={empresa === 'Todas' ? empresa : (empresas.find(n => mesmaEmpresa(n, empresa)) ?? empresa)} onChange={e => setEmpresa(e.target.value)} className="field" aria-label="Empresa do analítico"><option>Todas</option>{empresas.map(e => <option key={e}>{e}</option>)}</SelectBusca>
        </label>
        <label className="text-sm space-y-1"><span>Pagamento de</span><input type="date" value={pagDe} onChange={e => setPagDe(e.target.value)} className="field" aria-label="Pagamento de" /></label>
        <label className="text-sm space-y-1"><span>Pagamento até</span><input type="date" value={pagAte} onChange={e => setPagAte(e.target.value)} className="field" aria-label="Pagamento até" /></label>
        {filtrado && <button type="button" onClick={() => { setEmpresa('Todas'); setPagDe(''); setPagAte(''); }} className="text-sm px-3 py-2 rounded-lg border hover:bg-muted">Limpar filtros</button>}
        <p className="text-xs text-muted-foreground basis-full">Mesmas regras do Executado: competência do mês, só pagos, sem transferências entre filiais, retiradas de sócio e receitas. Clique na linha para editar o lançamento.</p>
      </div>
      <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
        <div className="overflow-auto max-h-[70vh]">
          <table className="w-full text-xs table-fixed min-w-[1100px]" aria-label="Lançamentos do analítico">
            <thead className="bg-muted sticky top-0 z-10">
              <tr className="text-muted-foreground">{COLUNAS_ANALITICO.map(c => (
                <th key={c.id} className={`py-2 px-2 font-medium ${c.id === 'valor' ? 'text-right' : 'text-left'} ${LARGURA[c.id] ?? ''}`}
                  aria-sort={ordem?.coluna === c.id ? (ordem?.direcao === 'asc' ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" onClick={() => clicar(c.id)} className={`inline-flex items-center gap-1 hover:text-foreground ${c.id === 'valor' ? 'flex-row-reverse' : ''}`} aria-label={`Ordenar por ${c.rotulo}`}>
                    {c.rotulo}{ordem?.coluna === c.id ? (ordem?.direcao === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />) : <ArrowUpDown className="w-3 h-3 opacity-40" />}
                  </button>
                </th>
              ))}</tr>
            </thead>
            <tbody>
              {linhas.length === 0 && <tr><td colSpan={COLUNAS_ANALITICO.length} className="py-6 text-center text-muted-foreground">Nenhum lançamento.</td></tr>}
              {linhas.map(m => (
                <tr key={m.id} onClick={() => setEditando(m)} className="border-t border-border/50 cursor-pointer hover:bg-muted/40" data-linha-analitico={m.id} title="Clique para editar">
                  {COLUNAS_ANALITICO.map(c => {
                    const texto = celula(m, c.id);
                    return <td key={c.id} className={`py-1.5 px-2 truncate ${c.id === 'valor' ? 'text-right font-mono whitespace-nowrap' : ''}`} title={texto}>{texto}</td>;
                  })}
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-muted font-semibold sticky bottom-0">
              <tr>
                <td colSpan={COLUNAS_ANALITICO.length - 3} className="py-2 px-2">Total de {linhas.length} lançamento(s){filtrado ? ' (filtrado)' : ''}</td>
                <td className="py-2 px-2 text-right font-mono whitespace-nowrap" data-total-analitico>{formatCurrency(total)}</td>
                <td colSpan={2} className="py-2 px-2 text-[11px] font-normal text-muted-foreground">{!filtrado && Math.abs(total - valorClicado) >= 0.005 ? `difere do valor clicado (${formatCurrency(valorClicado)})` : ''}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
      {editando && <EditarLancamento m={editando} onFechar={() => setEditando(null)} />}
    </div>
  );
}

/** Edição do lançamento a partir do analítico (os mesmos campos de Contas a Pagar). Grava pelo mesmo caminho das telas. */
function EditarLancamento({ m, onFechar }: { m: any; onFechar: () => void }) {
  const { updateMovimento, planoDespesas, bancos, empresaSelecionada } = useStore();
  const empresa = empresaDaEdicao(m, empresaSelecionada);
  const [f, setF] = useState({ item: m.item ?? '', classificacao: m.classificacao ?? '', planoContas: m.planoContas ?? '', banco: m.banco ?? '', filial: m.filial ?? '', formaPagamento: m.formaPagamento ?? '', dataPagamento: String(m.dataPagamento ?? '').slice(0, 10), competencia: normalizarCompetencia(m.competencia) || String(m.competencia ?? '') });
  const salvar = () => {
    const competencia = normalizarCompetencia(f.competencia);
    if (!competencia) { toast.error('Informe a competência.'); return; }
    if (f.dataPagamento && m.origem !== 'extrato' && !String(f.banco ?? '').trim()) { toast.error(MSG_CONTA_OBRIGATORIA); return; }
    const alteracoes: Record<string, unknown> = {};
    for (const [k, v] of Object.entries({ ...f, competencia })) if (String(v ?? '') !== String(k === 'dataPagamento' ? String(m.dataPagamento ?? '').slice(0, 10) : m[k] ?? '')) alteracoes[k] = v;
    if (Object.keys(alteracoes).length) updateMovimento(String(m.id), alteracoes as any);
    toast.success(Object.keys(alteracoes).length ? 'Lançamento salvo.' : 'Nada alterado.');
    onFechar();
  };
  const campo = (rotulo: string, el: React.ReactNode) => <label className="text-sm space-y-1 block"><span>{rotulo}</span>{el}</label>;
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onFechar}>
      <div className="bg-card rounded-xl border shadow-lg w-full max-w-2xl p-5 space-y-3 max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()} role="dialog" aria-label="Editar lançamento">
        <div className="flex items-center gap-2"><h2 className="font-display font-semibold text-lg flex-1">Editar lançamento</h2><HistoricoLancamento id={String(m.id)} lancamento={m} /><button type="button" onClick={onFechar} aria-label="Fechar" className="p-1 rounded hover:bg-muted"><X className="w-4 h-4" /></button></div>
        <p className="text-xs text-muted-foreground">{formatCurrency(Number(m.valor) || 0)} · vencimento {formatDate(m.dataVencimento)} · {m.empresaNome ?? ''}</p>
        {campo('Descrição', <input value={f.item} onChange={e => setF({ ...f, item: e.target.value })} className="field w-full" aria-label="Descrição" />)}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {campo('Classificação', <SelectCadastro rotulo="Classificação" value={f.classificacao} onChange={v => setF({ ...f, classificacao: v, planoContas: planosDaClassificacao(planoDespesas, v).some(p => p.nome === f.planoContas) ? f.planoContas : '' })} opcoes={classificacoesDespesa(planoDespesas).map(c => ({ value: c, label: c }))} />)}
          {campo('Plano de contas', <SelectCadastro rotulo="Plano de contas" value={f.planoContas} onChange={v => setF({ ...f, planoContas: v })} opcoes={planosDaClassificacao(planoDespesas, f.classificacao).map(p => ({ value: p.nome, label: `${p.codigo ?? ''} - ${p.nome}` }))} />)}
          {campo('Banco', <SelectCadastro rotulo="Banco" value={f.banco} onChange={v => setF({ ...f, banco: v })} opcoes={opcoesBancos(bancos, empresa)} />)}
          {campo('Filial', <SelectCadastro rotulo="Filial" chave={chaveFilial} value={f.filial} onChange={v => setF({ ...f, filial: v })} opcoes={filiaisDaEmpresa(bancos, empresa).map(x => ({ value: x, label: x }))} />)}
          {campo('Forma de pagamento', <SelectBusca aria-label="Forma de pagamento" className="field w-full" value={f.formaPagamento} onChange={e => setF({ ...f, formaPagamento: e.target.value })}>{[...new Set([...FORMAS_PAGAMENTO, f.formaPagamento])].map(o => <option key={o} value={o}>{o ? (o === 'Debito em Conta' ? 'Débito em conta' : o === 'Transferencia' ? 'Transferência' : o) : '—'}</option>)}</SelectBusca>)}
          {campo('Data de pagamento', <input type="date" value={f.dataPagamento} onChange={e => setF({ ...f, dataPagamento: e.target.value })} className="field w-full" aria-label="Data de pagamento" />)}
          {campo('Competência (AAAA-MM)', <input type="month" value={f.competencia} onChange={e => setF({ ...f, competencia: e.target.value })} className="field w-full" aria-label="Competência" />)}
        </div>
        <p className="text-xs text-muted-foreground">Alterar a data de pagamento de um lançamento conciliado desfaz a conciliação.</p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onFechar} className="px-4 py-2 rounded-lg border text-sm">Cancelar</button>
          <button type="button" onClick={salvar} className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium">Salvar</button>
        </div>
      </div>
    </div>
  );
}

const FORMAS_PAGAMENTO = ['', 'Debito em Conta', 'Boleto', 'Pix', 'TED', 'Transferencia', 'Dinheiro'];
