import { useEffect, useMemo, useState } from 'react';
import { carregarEventos, type EventoAprovacao } from '@/lib/aprovacoes';

/** Decisões de aprovação (tabela aprovacoes_pagamento) dos lançamentos informados. Falha de leitura → sem decisões. */
export function useDecisoesAprovacao(ids: string[]): EventoAprovacao[] {
  const chave = useMemo(() => [...new Set(ids)].sort().join('|'), [ids]);
  const [eventos, setEventos] = useState<EventoAprovacao[]>([]);
  useEffect(() => {
    if (!chave) { setEventos([]); return; }
    let ativo = true;
    carregarEventos(chave.split('|'))
      .then(r => { if (ativo) setEventos(r.eventos); })
      .catch(e => { console.error('[aprovação] leitura das decisões', e); if (ativo) setEventos([]); });
    return () => { ativo = false; };
  }, [chave]);
  return eventos;
}
