'use client';
// Detalhe da linha do extrato (Conciliação, clique duplo no Lado Banco): dados da linha, vínculo com o lançamento e o
// campo editável "Classificação · Plano" (só do sentido da linha: ENTRADA → receitas; SAÍDA → despesas).
// Trocar o plano grava só classificação e plano: a conciliação (status, valor, vínculo) não muda.
import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { CampoClassificacaoPlano, type ClassificacaoPlano } from '@/components/campo-classificacao-plano';
import { AVISO_CONCILIADO_PLANO, jaConciliado } from '@/lib/edicao-lancamento';
import { numeroDocumento, sentido } from '@/lib/conciliacao-extrato';
import { formatCurrency, formatDate } from '@/lib/utils';
import type { Movimento, PlanoContas } from '@/lib/types';

const ROTULO_STATUS: Record<string, string> = { pendente: 'Pendente', conciliado: 'Conciliado', parcial: 'Parcial', rejeitado: 'Rejeitado', cancelado: 'Cancelado' };

export function DetalheExtrato({ extrato, movimentos, planoReceitas, planoDespesas, onAbrirLancamento, onSalvar, onFechar }: {
  extrato: Movimento | null; movimentos: Movimento[]; planoReceitas: PlanoContas[]; planoDespesas: PlanoContas[];
  onAbrirLancamento: (id: string) => void; onSalvar: (v: ClassificacaoPlano) => Promise<boolean>; onFechar: () => void;
}) {
  const [escolha, setEscolha] = useState<ClassificacaoPlano>({ classificacao: '', planoContas: '' });
  const [salvando, setSalvando] = useState(false);
  useEffect(() => { setEscolha({ classificacao: extrato?.classificacao ?? '', planoContas: extrato?.planoContas ?? '' }); }, [extrato]);
  if (!extrato) return null;
  const e: any = extrato;
  const entrada = sentido(extrato) === 'entrada';
  const valor = Number(e.valorOriginal ?? e.valor) || 0;
  const doc = numeroDocumento(e);
  const saldo = typeof e.saldoExtrato === 'number' && Number.isFinite(e.saldoExtrato) ? e.saldoExtrato as number : null;
  const vinculoId = String(e.vinculadoA ?? '') || String(e.conciliadoCom ?? '');
  const vinculado = vinculoId ? movimentos.find(m => String(m.id) === vinculoId) : undefined;
  const conciliado = jaConciliado(extrato);
  const mudou = escolha.classificacao !== (extrato.classificacao ?? '') || escolha.planoContas !== (extrato.planoContas ?? '');
  const salvar = async () => {
    if (!mudou || salvando) return;
    setSalvando(true);
    try { if (await onSalvar(escolha)) onFechar(); } finally { setSalvando(false); }
  };
  const linha = (rotulo: string, conteudo: React.ReactNode, attr?: string) => (
    <div className="grid grid-cols-[150px_1fr] gap-2 py-1 border-b border-border/50" {...(attr ? { [attr]: true } : {})}>
      <dt className="text-muted-foreground">{rotulo}</dt><dd className="break-words [overflow-wrap:anywhere]">{conteudo}</dd>
    </div>
  );
  return (
    <Dialog open onOpenChange={a => { if (!a) onFechar(); }}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto" aria-label="Detalhe da linha do extrato">
        <DialogHeader>
          <DialogTitle>Detalhe da linha do extrato</DialogTitle>
          <DialogDescription>{entrada ? 'ENTRADA' : 'SAÍDA'} · {formatCurrency(valor)}</DialogDescription>
        </DialogHeader>
        <dl className="text-sm">
          {linha('Data de lançamento', formatDate(e.dataLancamento))}
          {linha('Data de pagamento', formatDate(e.dataPagamento))}
          {linha('Histórico', e.historicoBanco || e.item || '—')}
          {linha('Documento (Dcto.)', doc || '—')}
          {linha('Conta', e.banco || '—')}
          {linha('Valor', <span className={`font-mono ${entrada ? 'text-green-700' : 'text-red-700'}`}>{formatCurrency(entrada ? valor : -valor)}</span>)}
          {saldo !== null && linha('Saldo do extrato', <span className="font-mono">{formatCurrency(saldo)}</span>, 'data-saldo-extrato')}
          {linha('Id', <span className="font-mono text-xs">{String(e.id)}</span>)}
          {linha('Lote de importação', <span className="font-mono text-xs">{e.lote || '—'}</span>)}
          {linha('Status', ROTULO_STATUS[e.status] ?? e.status ?? '—')}
          {vinculoId && linha('Conciliado com / vinculado a', vinculado
            ? <button type="button" className="text-primary underline text-left" onClick={() => onAbrirLancamento(vinculoId)} data-abrir-vinculado>{vinculado.item || vinculoId}</button>
            : <span className="font-mono text-xs">{vinculoId}</span>)}
        </dl>
        <label className="text-sm space-y-1 block"><span>Classificação · Plano</span>
          <CampoClassificacaoPlano classificacao={escolha.classificacao} planoContas={escolha.planoContas} sentido={entrada ? 'entrada' : 'saida'}
            planoReceitas={planoReceitas} planoDespesas={planoDespesas} disabled={salvando} onChange={setEscolha} />
        </label>
        {conciliado && <p className="text-xs text-amber-800 dark:text-amber-300" role="note" data-aviso-conciliado>{AVISO_CONCILIADO_PLANO}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onFechar} disabled={salvando}>Fechar</Button>
          <Button type="button" onClick={() => void salvar()} disabled={!mudou || salvando}>{salvando ? 'Salvando…' : 'Salvar classificação · plano'}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
