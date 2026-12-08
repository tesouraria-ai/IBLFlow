'use client';
import { useMemo, useState } from 'react';
import { Landmark, Wallet, X } from 'lucide-react';
import { SelectBusca } from '@/components/select-busca';
import { Button } from '@/components/ui/button';
import type { ContaBancaria, Movimento } from '@/lib/types';
import { formatCurrency, valorLancamento } from '@/lib/utils';
import { contaAtual, contaSugerida, contasBancoDaEmpresa, dataFutura, dataHoje, dataValida, ehSemBanco } from '@/lib/pagamento';

export type ResultadoReceber = { data: string; conta?: ContaBancaria };

/** "Receber" (uma receita ou "Marcar como recebidas" em lote): a mesma data (hoje, editável; aceita data anterior) e a
 *  mesma conta para todas. Conta de banco obrigatória (pré-selecionada por contaSugerida); as receitas do caixa Dinheiro
 *  ou da ficha recebem direto, sem conta, e ficam conciliadas na data. Nada vai para a Aprovação de pagamentos. */
export function ReceberDialog({ itens, bancos, onCancelar, onConfirmar }: {
  itens: Movimento[]; bancos: ContaBancaria[]; onCancelar: () => void; onConfirmar: (r: ResultadoReceber) => void | Promise<void>;
}) {
  const caixa = useMemo(() => itens.filter(m => ehSemBanco(contaAtual(m, bancos))), [itens, bancos]);
  const banco = useMemo(() => itens.filter(m => !ehSemBanco(contaAtual(m, bancos))), [itens, bancos]);
  // Contas de banco válidas para todas (mesma empresa); numa receita só, também a conta já gravada nela.
  const opcoes = useMemo(() => {
    const comuns = (bancos ?? []).filter(b => banco.length > 0 && banco.every(m => contasBancoDaEmpresa(m, bancos).some(c => c.id === b.id)));
    const atual = banco.length === 1 ? contaAtual(banco[0]!, bancos) : undefined;
    return atual && !ehSemBanco(atual) && !comuns.some(b => b.id === atual.id) ? [atual, ...comuns] : comuns;
  }, [banco, bancos]);
  const [contaId, setContaId] = useState<number | undefined>(() => {
    const sugerida = banco[0] ? contaSugerida(banco[0], bancos) : undefined;
    return sugerida && opcoes.some(b => b.id === sugerida.id) ? sugerida.id : opcoes.length === 1 ? opcoes[0]!.id : undefined;
  });
  const [data, setData] = useState(dataHoje());
  const [salvando, setSalvando] = useState(false);
  const conta = opcoes.find(b => b.id === contaId);
  const faltaConta = banco.length > 0 && !conta;
  const pronto = itens.length > 0 && dataValida(data) && !faltaConta;
  const confirmar = async () => {
    if (!pronto || salvando) return;
    setSalvando(true);
    try { await onConfirmar({ data, ...(banco.length ? { conta } : {}) }); }
    finally { setSalvando(false); }
  };

  return (
    <div className="fixed inset-0 z-50 bg-overlay flex items-center justify-center p-4" onClick={onCancelar}>
      <div className="bg-card rounded-xl border shadow-lg w-full max-w-lg p-5 space-y-4 max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()} role="dialog" aria-label="Receber">
        <div className="flex items-center gap-2"><h2 className="font-display font-semibold text-lg flex-1">{itens.length > 1 ? `Marcar ${itens.length} receitas como recebidas` : 'Receber'}</h2><button type="button" onClick={onCancelar} aria-label="Fechar" className="p-1 rounded hover:bg-muted"><X className="w-4 h-4" /></button></div>
        {itens.length === 1 ? <p className="text-sm truncate" title={itens[0]!.item}>{itens[0]!.item || itens[0]!.id} · {formatCurrency(valorLancamento(itens[0]!))}</p>
          : <p className="font-mono font-semibold text-sm" aria-label="Total">Total: {formatCurrency(itens.reduce((s, m) => s + valorLancamento(m), 0))}</p>}
        <label className="text-sm space-y-1 block max-w-xs"><span>Data de recebimento</span>
          <input type="date" value={data} onChange={e => setData(e.target.value)} className={`field w-full ${!dataValida(data) ? 'border-red-400' : ''}`} aria-label="Data de recebimento" />
          {dataFutura(data) && <span role="status" className="block text-xs text-amber-700 dark:text-amber-300">Data posterior a hoje.</span>}
        </label>
        {banco.length > 0 && (
          <label className="text-sm space-y-1 block">
            <span className="flex items-center gap-1.5"><Landmark className="w-4 h-4 text-blue-600" /> Conta bancária{banco.length > 1 ? ` (${banco.length} receitas)` : ''}</span>
            <SelectBusca aria-label="Conta bancária do recebimento" recentes="receber-conta" value={contaId ?? ''} onChange={e => setContaId(e.target.value ? Number(e.target.value) : undefined)} className={`field w-full ${faltaConta ? 'border-red-400' : ''}`}>
              <option value="">Escolha a conta bancária…</option>
              {opcoes.map(b => <option key={b.id} value={b.id}>{b.nome}{b.filial ? ` · ${b.filial}` : ''}</option>)}
            </SelectBusca>
            {!opcoes.length && <span className="block text-xs text-red-700">Nenhuma conta bancária serve para todas as receitas selecionadas. Separe por empresa.</span>}
            <span className="block text-xs text-muted-foreground">Fica "Recebida" e pendente até conciliar com o extrato. Não vai para a Aprovação de pagamentos.</span>
          </label>
        )}
        {caixa.length > 0 && <p className="text-sm flex items-center gap-1.5" data-receber-caixa><Wallet className="w-4 h-4 text-green-700" /> Caixa Dinheiro ou ficha ({caixa.length}): recebidas e conciliadas na data, sem conta bancária.</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onCancelar} variant="outline">Cancelar</Button>
          <Button type="button" onClick={() => void confirmar()} disabled={!pronto || salvando}>{salvando ? 'Salvando…' : 'Receber'}</Button>
        </div>
      </div>
    </div>
  );
}
