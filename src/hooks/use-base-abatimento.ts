'use client';
import { useEffect, useState } from 'react';
import type { Movimento } from '@/lib/types';
import { comTentativas } from '@/lib/consulta';

// Base do abatimento do Retorno (Retorno e depósitos via boleto das bordas do mês), em cache por mês na sessão.
const cache = new Map<string, Promise<Partial<Movimento>[]>>();

/** Retorno e depósitos via boleto de 10 dias antes a 5 dias depois do mês. Falha → lista vazia (o abatimento usa só
 *  os lançamentos da tela) e nova tentativa na próxima vez. */
export function useBaseAbatimento(mes: string): Partial<Movimento>[] {
  const [lista, setLista] = useState<Partial<Movimento>[]>([]);
  useEffect(() => {
    let ativo = true;
    if (!/^\d{4}-\d{2}$/.test(mes)) { setLista([]); return; }
    let p = cache.get(mes);
    if (!p) {
      p = comTentativas(async () => (await import('@/lib/resumo-mes')).carregarBaseDoAbatimento(mes));
      cache.set(mes, p);
      p.catch(() => cache.delete(mes));
    }
    p.then(l => { if (ativo) setLista(l); }).catch(e => { console.warn('[abatimento do Retorno] base do mês', e); if (ativo) setLista([]); });
    return () => { ativo = false; };
  }, [mes]);
  return lista;
}

/** Limpa o cache (após gravações que mudam Retorno ou depósitos, e nos testes). */
export const limparBaseAbatimento = () => cache.clear();
