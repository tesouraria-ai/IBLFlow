'use client';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '@/lib/store';
import type { CriterioPeriodo } from '@/lib/periodo';
import type { DataReferencia } from '@/lib/calendar-utils';

type Falha = { chave: string; mensagem: string; tentar: () => void };

/** Aviso único de falha de carga (no topo de todas as telas): mostra o motivo resumido ("tempo esgotado", "sem
 *  conexão"…) de cada carga que falhou — só as que a tela aberta usa — e o botão "Tentar de novo". As novas tentativas
 *  automáticas (1 s e 3 s) já foram feitas antes de o aviso aparecer. */
export function AvisoErroCarga() {
  const { periodos, resumos, emUso, cargaErro, agregadosErro } = useStore(useShallow(s => ({
    periodos: s.periodos, resumos: s.resumos, emUso: s.emUso, cargaErro: s.cargaErro, agregadosErro: s.agregadosErro,
  })));
  const falhas: Falha[] = [];
  const st = useStore.getState;
  if (cargaErro) falhas.push({ chave: 'cadastros', mensagem: cargaErro, tentar: () => { void st().loadSeedData(); } });
  for (const chave of emUso) {
    if (chave.startsWith('resumo:')) {
      const r = resumos[chave];
      if (r?.status !== 'erro') continue;
      const [, criterio, referencia, mes] = chave.split(':');
      falhas.push({ chave, mensagem: r.erro ?? 'Não foi possível carregar o resumo do mês.', tentar: () => { void st().carregarResumo(criterio as CriterioPeriodo, referencia as DataReferencia, mes!); } });
    } else {
      const p = periodos[chave];
      if (p?.status !== 'erro') continue;
      const i = chave.indexOf(':');
      falhas.push({ chave, mensagem: p.erro ?? 'Não foi possível carregar os lançamentos.', tentar: () => { void st().carregarPeriodo(chave.slice(0, i) as CriterioPeriodo, chave.slice(i + 1)); } });
    }
  }
  if (agregadosErro) falhas.push({ chave: 'agregados', mensagem: agregadosErro, tentar: () => { void st().carregarAgregados(true); } });
  if (!falhas.length) return null;
  const tentarTodas = () => falhas.forEach(f => f.tentar());
  return (
    <div role="alert" data-aviso-erro-carga
      className="mb-4 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900 dark:bg-red-500/10 dark:border-red-500/40 dark:text-red-200 flex flex-wrap items-start gap-2">
      <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden />
      <ul className="flex-1 min-w-[220px] space-y-0.5">{falhas.map(f => <li key={f.chave} data-falha={f.chave}>{f.mensagem}</li>)}</ul>
      <button type="button" onClick={tentarTodas} className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-white/70 px-2.5 py-1 text-xs font-medium hover:bg-white dark:bg-transparent dark:hover:bg-red-500/20">
        <RefreshCw className="w-3.5 h-3.5" /> Tentar de novo
      </button>
    </div>
  );
}
