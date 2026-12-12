'use client';
import { SelectBusca } from '@/components/select-busca';
import { useMemo, useState } from 'react';
import { AlertTriangle, Check, FilePlus2 } from 'lucide-react';
import { BarraSelecao } from '@/components/ui/barra-selecao';
import { formatCurrency, formatDate } from '@/lib/utils';
import type { PlanoContas } from '@/lib/types';
import {
  avisoValorDiferente, foraDoSentido, LIMITE_DIFERENCA_ANALISTA, PLANO_AJUSTE_SUGERIDO, planosDoSentido, ROTULO_MOTIVO,
  type AjusteDiferenca, type Bloqueio, type ItemPrevia, type MotivoDiferenca, type TotaisSelecao,
} from '@/lib/conciliacao-regras';

/** Quadro da seleção: quantidade e total de cada lado, diferença (Banco − Interno), bloqueio de data e ações. */
export function QuadroSelecao({ totais, bloqueio, onConciliar, onCriar, onAjustarData, onLimpar, podeCriar }: {
  totais: TotaisSelecao; bloqueio: Bloqueio | null; podeCriar: boolean;
  onConciliar: () => void; onCriar: () => void; onAjustarData: () => void; onLimpar?: () => void;
}) {
  const algo = totais.qtdBanco + totais.qtdInterno > 0;
  const zero = totais.diferenca === 0;
  return (
    <>
      <BarraSelecao qtd={totais.qtdBanco + totais.qtdInterno} rotulo="Seleção e diferença">
        <span className="mr-2 flex flex-wrap items-center gap-x-3 text-sm" aria-label="Totais da seleção">
          <span data-sel-banco>Extrato <span className="font-mono tabular-nums">{formatCurrency(totais.totalBanco)}</span></span>
          <span data-sel-interno>App <span className="font-mono tabular-nums">{formatCurrency(totais.totalInterno)}</span></span>
          <span data-diferenca-bloco>diferença <strong data-diferenca className={`font-mono tabular-nums ${zero ? 'text-positivo' : 'text-alerta'}`}>{formatCurrency(totais.diferenca)}</strong></span>
        </span>
        {onLimpar && <button type="button" onClick={onLimpar} disabled={!algo} className="rounded-lg border px-3 py-1.5 text-sm">Limpar seleção</button>}
        <button type="button" onClick={onConciliar} disabled={!totais.qtdBanco || !totais.qtdInterno || !!bloqueio}
          className="flex items-center gap-1.5 rounded-lg bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground"
          title={zero ? 'Diferença zero: concilia direto' : 'Diferença diferente de zero: pede o motivo'}>
          <Check className="w-4 h-4" /> Conciliar {totais.qtdBanco} × {totais.qtdInterno}
        </button>
        <button type="button" onClick={onCriar} disabled={!podeCriar}
          className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm disabled:opacity-50"
          title="Para linhas do banco sem lançamento interno: cria o lançamento e concilia">
          <FilePlus2 className="w-4 h-4" /> Criar lançamento e conciliar ({totais.qtdBanco})
        </button>
      </BarraSelecao>
      {algo && bloqueio && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300" role="alert">
          <AlertTriangle className="w-4 h-4" /> <span data-bloqueio={bloqueio.tipo}>{bloqueio.mensagem}</span>
          {bloqueio.dataExtrato && <button type="button" onClick={onAjustarData} className="ml-auto rounded-lg border border-red-300 px-3 py-1 text-xs font-medium hover:bg-red-100 dark:hover:bg-red-900">Ajustar data de pagamento</button>}
        </div>
      )}
    </>
  );
}

/** Diferença ≠ 0: motivo (obrigatório) e quem leva a diferença (um lançamento marcado, ou uma operação de ajuste nova). */
export function DialogoDiferenca({ totais, internos, umParaUm, isAdmin, planoDespesas, planoReceitas, erros, onCancelar, onConfirmar }: {
  totais: TotaisSelecao; internos: { id: string; item: string; valor: number }[]; umParaUm: boolean; isAdmin: boolean;
  planoDespesas: PlanoContas[]; planoReceitas: PlanoContas[]; erros: string[];
  onCancelar: () => void; onConfirmar: (a: AjusteDiferenca) => void;
}) {
  const [motivo, setMotivo] = useState<MotivoDiferenca | ''>('');
  const [destino, setDestino] = useState<'lancamento' | 'ajuste' | 'por_lancamento'>(umParaUm ? 'lancamento' : 'ajuste');
  const lote = totais.qtdBanco > 1 && totais.qtdInterno > 1;
  const [internoId, setInternoId] = useState(internos[0]?.id ?? '');
  const [escolha, setEscolha] = useState('');
  const entrada = totais.diferenca > 0;
  // Planos do sentido da diferença (entrada → RECEITAS e REPASSES ( C ); saída → despesas, inclusive REPASSES ( D )),
  // em ordem alfabética por classificação e depois por plano — a mesma regra do "Criar lançamento e conciliar".
  // A opção leva classificação + plano (o mesmo nome pode existir em duas classificações).
  const opcoesPlano = useMemo(() => planosDoSentido(entrada, planoReceitas, planoDespesas), [entrada, planoReceitas, planoDespesas]);
  const chave = (classificacao: string, plano: string) => `${classificacao}\u0001${plano}`;
  const sugerido = motivo && !entrada ? PLANO_AJUSTE_SUGERIDO[motivo] : undefined;
  const chaveSugerida = sugerido
    ? (() => { const p = opcoesPlano.find(x => x.nome === sugerido.plano && x.categoria === sugerido.classificacao) ?? opcoesPlano.find(x => x.nome === sugerido.plano);
      return p ? chave(p.categoria, p.nome) : ''; })()
    : '';
  const escolhaEfetiva = escolha || chaveSugerida;
  const [classificacaoEfetiva = '', planoEfetivo = ''] = escolhaEfetiva ? escolhaEfetiva.split('\u0001') : [];
  const confirmar = () => onConfirmar({
    motivo, destino: destino === 'por_lancamento' ? { tipo: 'por_lancamento' } : destino === 'lancamento' ? { tipo: 'lancamento', internoId }
      : { tipo: 'ajuste', plano: planoEfetivo, classificacao: classificacaoEfetiva },
  });
  const pronto = !!motivo && (destino === 'por_lancamento' || (destino === 'lancamento' ? !!internoId : !!planoEfetivo));
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onCancelar}>
      <div className="bg-card rounded-xl border shadow-lg w-full max-w-lg p-5 space-y-4" onClick={e => e.stopPropagation()} role="dialog" aria-label="Conciliar com diferença">
        <h2 className="font-display font-semibold text-lg">Conciliar com diferença</h2>
        <table className="w-full text-sm"><tbody>
          <tr className="border-b"><td className="py-1.5">Banco ({totais.qtdBanco})</td><td className="py-1.5 text-right font-mono">{formatCurrency(totais.totalBanco)}</td></tr>
          <tr className="border-b"><td className="py-1.5">Interno ({totais.qtdInterno})</td><td className="py-1.5 text-right font-mono">{formatCurrency(totais.totalInterno)}</td></tr>
          <tr className="font-semibold"><td className="py-1.5">Diferença (Banco − Interno)</td><td className="py-1.5 text-right font-mono text-red-700 dark:text-red-400">{formatCurrency(totais.diferenca)}</td></tr>
        </tbody></table>
        {umParaUm && <p className="text-sm bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-lg p-2 text-amber-900 dark:text-amber-200" data-aviso-valor>{avisoValorDiferente(Math.abs(totais.totalBanco), Math.abs(totais.totalInterno))}. O valor do extrato prevalece; o original fica guardado.</p>}
        <p className="text-xs text-muted-foreground">Limite {isAdmin ? 'do analista' : 'para você'}: {formatCurrency(LIMITE_DIFERENCA_ANALISTA)} de diferença por lançamento ajustado{isAdmin ? ' (administrador não tem limite)' : '; acima disso, só o administrador confirma'}.</p>
        <label className="text-sm space-y-1 block"><span>Motivo (obrigatório)</span>
          <SelectBusca value={motivo} onChange={e => setMotivo(e.target.value as MotivoDiferenca)} className="field w-full" aria-label="Motivo da diferença">
            <option value="">Escolha…</option>{(Object.keys(ROTULO_MOTIVO) as MotivoDiferenca[]).map(m => <option key={m} value={m}>{ROTULO_MOTIVO[m]}</option>)}
          </SelectBusca>
        </label>
        <fieldset className="space-y-2 text-sm">
          <legend className="mb-1">Quem leva a diferença</legend>
          <label className="flex items-center gap-2"><input type="radio" name="destino" checked={destino === 'lancamento'} onChange={() => setDestino('lancamento')} /> Um lançamento marcado (o valor do extrato prevalece)</label>
          {destino === 'lancamento' && (
            <SelectBusca value={internoId} onChange={e => setInternoId(e.target.value)} className="field w-full" aria-label="Lançamento que leva a diferença">
              {internos.map(i => <option key={i.id} value={i.id}>{i.item} · {formatCurrency(i.valor)}</option>)}
            </SelectBusca>
          )}
          {lote && <label className="flex items-center gap-2"><input type="radio" name="destino" checked={destino === 'por_lancamento'} onChange={() => setDestino('por_lancamento')} /> Cada lançamento fica com o valor do extrato do seu par (diferença checada lançamento a lançamento)</label>}
          <label className="flex items-center gap-2"><input type="radio" name="destino" checked={destino === 'ajuste'} onChange={() => setDestino('ajuste')} /> Nova operação de ajuste ({formatCurrency(Math.abs(totais.diferenca))}, {entrada ? 'entrada' : 'saída'})</label>
          {destino === 'ajuste' && (
            <SelectBusca value={escolhaEfetiva} onChange={e => setEscolha(e.target.value)} className="field w-full" aria-label="Plano da operação de ajuste">
              <option value="">Escolha o plano…</option>
              {opcoesPlano.map(p => <option key={chave(p.categoria, p.nome)} value={chave(p.categoria, p.nome)} data-busca={(p as any).codigo}>{p.categoria} · {p.nome}</option>)}
            </SelectBusca>
          )}
        </fieldset>
        {erros.length > 0 && <ul className="text-sm text-red-700 dark:text-red-400 list-disc ml-5">{erros.map(e => <li key={e}>{e}</li>)}</ul>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCancelar} className="px-4 py-2 rounded-lg border text-sm">Cancelar</button>
          <button type="button" onClick={confirmar} disabled={!pronto} className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium disabled:opacity-50">Confirmar conciliação</button>
        </div>
      </div>
    </div>
  );
}

/** Prévia de "Criar lançamento e conciliar": cada lançamento (data, valor, conta, plano); sem regra → escolher o plano. */
export function DialogoCriarDoExtrato({ itens: iniciais, planoDespesas, planoReceitas, onCancelar, onConfirmar }: {
  itens: ItemPrevia[]; planoDespesas: PlanoContas[]; planoReceitas: PlanoContas[]; onCancelar: () => void; onConfirmar: (itens: ItemPrevia[]) => void;
}) {
  const [itens, setItens] = useState(iniciais);
  // Lista do sentido da linha (saída → despesas; entrada → RECEITAS e REPASSES ( C )), em ordem alfabética por
  // classificação e depois por plano. A opção leva classificação + plano (o mesmo nome pode existir em duas).
  const listas = useMemo(() => ({ entrada: planosDoSentido(true, planoReceitas, planoDespesas), saida: planosDoSentido(false, planoReceitas, planoDespesas) }), [planoReceitas, planoDespesas]);
  const faltam = useMemo(() => itens.filter(i => {
    const lista = i.entrada ? listas.entrada : listas.saida;
    return !i.classificacao.trim() || !i.plano.trim() || !lista.some(p => p.categoria === i.classificacao && p.nome === i.plano);
  }), [itens, listas]);
  const chave = (classificacao: string, plano: string) => `${classificacao}\u0001${plano}`;
  const escolher = (id: string, valor: string) => setItens(l => l.map(i => {
    if (i.id !== id) return i;
    const [classificacao = '', plano = ''] = valor ? valor.split('\u0001') : [];
    return { ...i, plano, classificacao };
  }));
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onCancelar}>
      <div className="bg-card rounded-xl border shadow-lg w-full max-w-4xl p-5 space-y-4 max-h-[90vh] flex flex-col" onClick={e => e.stopPropagation()} role="dialog" aria-label="Criar lançamento e conciliar">
        <h2 className="font-display font-semibold text-lg">Criar lançamento e conciliar ({itens.length})</h2>
        <p className="text-sm text-muted-foreground">Cada linha do extrato vira um lançamento pago e conciliado. Receitas entram no Resumo por tipo e despesas no Executado do Orçamento.
          {faltam.length > 0 && <strong className="text-red-700 dark:text-red-400"> {faltam.length} linha(s) sem regra: escolha o plano.</strong>}</p>
        <div className="overflow-auto border rounded-lg">
          <table className="w-full text-xs" aria-label="Prévia dos lançamentos">
            <thead className="bg-muted sticky top-0"><tr><th className="text-left p-2">Data</th><th className="text-right p-2">Valor</th><th className="text-left p-2">Conta</th><th className="text-left p-2">Histórico</th><th className="text-left p-2">Plano</th></tr></thead>
            <tbody>{itens.map(i => (
              <tr key={i.id} className="border-t align-top" data-previa={i.id}>
                <td className="p-2 whitespace-nowrap">{formatDate(i.data)}</td>
                <td className={`p-2 text-right font-mono whitespace-nowrap ${i.entrada ? 'text-green-700' : 'text-red-700'}`}>{formatCurrency(i.entrada ? i.valor : -i.valor)}</td>
                <td className="p-2">{i.conta}</td>
                <td className="p-2 break-words [overflow-wrap:anywhere] max-w-[260px]">{i.historico}</td>
                <td className="p-2 min-w-[200px]">
                  {(() => {
                    const lista = i.entrada ? listas.entrada : listas.saida;
                    const atual = i.plano && lista.some(p => chave(p.categoria, p.nome) === chave(i.classificacao, i.plano)) ? chave(i.classificacao, i.plano) : '';
                    const naLista = !!i.plano && lista.some(p => chave(p.categoria, p.nome) === atual);
                    const fora = !!i.plano && foraDoSentido(i);
                    return (<>
                      <SelectBusca value={atual} onChange={e => escolher(i.id, e.target.value)} className={`field w-full py-1 text-xs ${!i.plano ? 'border-red-400' : fora ? 'border-amber-500' : ''}`} aria-label={`Plano de ${i.historico}`} data-sentido={i.entrada ? 'entrada' : 'saida'}>
                        <option value="">Escolha o plano…</option>
                        {lista.map(p => <option key={chave(p.categoria, p.nome)} value={chave(p.categoria, p.nome)} data-busca={(p as any).codigo}>{p.categoria} · {p.nome}</option>)}
                      </SelectBusca>
                      {fora && <span className="block text-[10px] font-medium text-amber-800 dark:text-amber-300" role="note" data-fora-do-sentido>fora do sentido: {i.classificacao} é {i.entrada ? 'saída' : 'entrada'} e a linha é {i.entrada ? 'entrada' : 'saída'}</span>}
                      {i.plano && !naLista && <span className="block text-[10px] font-medium text-red-700 dark:text-red-400" role="alert">Plano não cadastrado para esta operação: selecione uma opção da lista.</span>}
                    </>);
                  })()}
                  {i.automatico && <span className="text-[10px] text-muted-foreground">regra automática · {i.classificacao}</span>}
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCancelar} className="px-4 py-2 rounded-lg border text-sm">Cancelar</button>
          <button type="button" onClick={() => onConfirmar(itens)} disabled={faltam.length > 0} className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium disabled:opacity-50">Criar {itens.length} e conciliar</button>
        </div>
      </div>
    </div>
  );
}
