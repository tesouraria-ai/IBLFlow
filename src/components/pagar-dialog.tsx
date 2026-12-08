'use client';
import { SelectBusca } from '@/components/select-busca';
import { useMemo, useState } from 'react';
import { Send, Wallet, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { ContaBancaria, Movimento } from '@/lib/types';
import { formatCurrency, formatDate, valorLancamento } from '@/lib/utils';
import { contaAtual, contaSugerida, contasBancoDaEmpresa, dataFutura, dataHoje, dataValida, ehSemBanco } from '@/lib/pagamento';

export type ResultadoPagar = { banco: { id: string; conta: ContaBancaria }[]; caixa: string[]; data: string };

/** "Pagar": a data de pagamento (hoje, editável; aceita data anterior) vale para todos. Operações do banco exigem a conta
 *  (pré-selecionada pela empresa/filial), recebem a data e vão para a Aprovação de pagamentos como "Enviado ao banco";
 *  operações do caixa Dinheiro ou ficha de sócio (sem banco) entram pagas e conciliadas na data, sem aprovação. */
export function PagarDialog({ itens, bancos, onCancelar, onConfirmar }: {
  itens: Movimento[]; bancos: ContaBancaria[]; onCancelar: () => void; onConfirmar: (r: ResultadoPagar) => void | Promise<void>;
}) {
  const caixa = useMemo(() => itens.filter(m => ehSemBanco(contaAtual(m, bancos))), [itens, bancos]);
  const banco = useMemo(() => itens.filter(m => !ehSemBanco(contaAtual(m, bancos))), [itens, bancos]);
  const lote = banco.length > 1;
  const comuns = bancos.filter(b => banco.every(m => contasBancoDaEmpresa(m, bancos).some(c => c.id === b.id)));
  const [contaLote, setContaLote] = useState<number | undefined>(() => {
    const sugerida = banco[0] ? contaSugerida(banco[0], bancos) : undefined;
    return sugerida && comuns.some(b => b.id === sugerida.id) ? sugerida.id : comuns.length === 1 ? comuns[0].id : undefined;
  });
  const [contas, setContas] = useState<Record<string, number | undefined>>(() => Object.fromEntries(banco.map(m => [String(m.id), contaSugerida(m, bancos)?.id])));
  const [data, setData] = useState(dataHoje());
  const [salvando, setSalvando] = useState(false);
  const porId = new Map((bancos ?? []).map(b => [b.id, b]));
  const faltaConta = banco.filter(m => lote ? !comuns.some(b => b.id === contaLote) : !porId.has(contas[String(m.id)] ?? -1));
  const pronto = !faltaConta.length && dataValida(data) && itens.length > 0;
  const opcoes = (m: Movimento) => {
    const lista = contasBancoDaEmpresa(m, bancos);
    const atual = contaAtual(m, bancos);
    return atual && !ehSemBanco(atual) && !lista.some(b => b.id === atual.id) ? [atual, ...lista] : lista;
  };
  const confirmar = async () => {
    if (!pronto || salvando) return;
    const escolhidas: ResultadoPagar['banco'] = [];
    for (const m of banco) {
      const conta = porId.get((lote ? contaLote : contas[String(m.id)]) ?? -1);
      if (!conta) return;
      escolhidas.push({ id: String(m.id), conta });
    }
    setSalvando(true);
    try { await onConfirmar({ banco: escolhidas, caixa: caixa.map(m => String(m.id)), data }); }
    finally { setSalvando(false); }
  };

  return (
    <div className="fixed inset-0 z-50 bg-overlay flex items-center justify-center p-4" onClick={onCancelar}>
      <div className="bg-card rounded-xl border shadow-lg w-full max-w-2xl p-5 space-y-4 max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()} role="dialog" aria-label="Pagar">
        <div className="flex items-center gap-2"><h2 className="font-display font-semibold text-lg flex-1">Pagar {itens.length > 1 ? `${itens.length} lançamentos` : ''}</h2><button type="button" onClick={onCancelar} aria-label="Fechar" className="p-1 rounded hover:bg-muted"><X className="w-4 h-4" /></button></div>
        <p className="font-mono font-semibold" aria-label="Total do lote">Total do lote: {formatCurrency(itens.reduce((s, m) => s + valorLancamento(m), 0))}</p>
        {lote && <label className="block text-sm space-y-1">Conta bancária do lote<SelectBusca aria-label="Conta bancária do lote" className="field w-full" value={contaLote ?? ''} onChange={e => setContaLote(e.target.value ? Number(e.target.value) : undefined)}><option value="">Escolha a conta bancária…</option>{comuns.map(b => <option key={b.id} value={b.id}>{b.empresaNome} — {b.nome}{b.filial ? ` · ${b.filial}` : ''}</option>)}</SelectBusca>{!comuns.length && <span className="text-destructive">O lote precisa de uma conta válida para todas as despesas. Separe o lote por empresa.</span>}</label>}
        <label className="text-sm space-y-1 block max-w-xs"><span>Data de pagamento</span>
          <input type="date" value={data} onChange={e => setData(e.target.value)} className={`field w-full ${!dataValida(data) ? 'border-red-400' : ''}`} aria-label="Data de pagamento" />
          {dataFutura(data) && <span role="status" className="block text-xs text-amber-700 dark:text-amber-300">Data posterior a hoje.</span>}
        </label>
        {banco.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm font-medium flex items-center gap-1.5"><Send className="w-4 h-4 text-blue-600" /> Operações do banco ({banco.length}): recebem a data e vão para a Aprovação de pagamentos como "Enviado ao banco"</p>
            {banco.map(m => (
              <div key={m.id} className="flex flex-wrap items-center gap-2 border rounded-lg p-2 text-sm" data-pagar-banco={m.id}>
                <span className="flex-1 min-w-[180px] truncate" title={m.item}>{m.item || m.id} · {formatCurrency(m.valor)} · venc. {formatDate(m.dataVencimento)}</span>
                {!lote && <SelectBusca value={contas[String(m.id)] ?? ''} onChange={e => setContas(c => ({ ...c, [String(m.id)]: e.target.value ? Number(e.target.value) : undefined }))}
                  className={`field min-w-[220px] ${!contas[String(m.id)] ? 'border-red-400' : ''}`} aria-label={`Conta bancária de ${m.item ?? m.id}`}>
                  <option value="">Escolha a conta bancária…</option>
                  {opcoes(m).map(b => <option key={b.id} value={b.id}>{b.nome}{b.filial ? ` · ${b.filial}` : ''}</option>)}
                </SelectBusca>}
                {opcoes(m).length === 0 && <span className="text-xs text-red-700">Nenhuma conta bancária cadastrada para {m.empresaNome || 'a empresa'}.</span>}
              </div>
            ))}
            {faltaConta.length > 0 && <p className="text-xs text-red-700 dark:text-red-400">Escolha a conta bancária de {faltaConta.length} lançamento(s) para pagar.</p>}
          </div>
        )}
        {caixa.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm font-medium flex items-center gap-1.5"><Wallet className="w-4 h-4 text-green-700" /> Caixa Dinheiro ou ficha de sócio ({caixa.length}): pagos e conciliados na data de pagamento, sem aprovação</p>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onCancelar} variant="outline">Cancelar</Button>
          <Button type="button" onClick={() => void confirmar()} disabled={!pronto || salvando}>{salvando ? 'Salvando…' : 'Pagar'}</Button>
        </div>
      </div>
    </div>
  );
}
