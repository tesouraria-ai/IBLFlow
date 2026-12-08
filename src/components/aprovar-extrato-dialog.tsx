'use client';
import { CampoClassificacaoPlano } from '@/components/campo-classificacao-plano';
import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { sentido } from '@/lib/conciliacao-extrato';
import { planosDoSentido } from '@/lib/conciliacao-regras';
import { formatCurrency, formatDate } from '@/lib/utils';
import type { Movimento, PlanoContas } from '@/lib/types';

/** Aprovar linha só do extrato (sem lançamento planejado): classificação e plano de contas obrigatórios. */
export function AprovarExtratoDialog({ extrato, planoDespesas, planoReceitas, onFechar, onConfirmar }: {
  extrato: Movimento | null; planoDespesas: PlanoContas[]; planoReceitas: PlanoContas[];
  onFechar: () => void; onConfirmar: (classificacao: string, plano: string) => void;
}) {
  const entrada = extrato ? sentido(extrato) === 'entrada' : false;
  const [classificacao, setClassificacao] = useState('');
  const [plano, setPlano] = useState('');
  useEffect(() => { setClassificacao(extrato?.classificacao ?? ''); setPlano(extrato?.planoContas ?? ''); }, [extrato]);
  // Escolha válida = um par do catálogo no sentido da linha (o campo só oferece esses; o valor antigo fora dele é avisado).
  const valido = !!classificacao && !!plano && planosDoSentido(entrada, planoReceitas, planoDespesas).some(p => p.categoria === classificacao && p.nome === plano);
  return (
    <Dialog open={!!extrato} onOpenChange={a => { if (!a) onFechar(); }}>
      <DialogContent aria-label="Aprovar linha do extrato">
        <DialogHeader>
          <DialogTitle>Aprovar linha do extrato</DialogTitle>
          <DialogDescription className="break-words">{extrato ? `${formatDate(extrato.dataPagamento)} · ${formatCurrency(Number(extrato.valor))} · ${extrato.item}` : ''}</DialogDescription>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">Sem lançamento planejado: esta linha vira o lançamento (pago/conciliado). Escolha a classificação e o plano de contas.</p>
        <label className="text-sm space-y-1 block"><span>Classificação · Plano *</span>
          <CampoClassificacaoPlano classificacao={classificacao} planoContas={plano} sentido={entrada ? 'entrada' : 'saida'} planoReceitas={planoReceitas} planoDespesas={planoDespesas}
            onChange={v => { setClassificacao(v.classificacao); setPlano(v.planoContas); }} required className="field w-full" />
        </label>
        <DialogFooter className="gap-2">
          <button type="button" onClick={onFechar} className="px-4 py-2 rounded-md border text-sm">Cancelar</button>
          <button type="button" disabled={!valido} onClick={() => onConfirmar(classificacao, plano)} className="px-4 py-2 rounded-md bg-primary text-primary-foreground text-sm font-medium disabled:opacity-50">Aprovar</button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
