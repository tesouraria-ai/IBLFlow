// Lançamentos de um mês de competência para o Relatórios. A competência é o campo dados.competencia (aaaa-mm), sem ele o
// mês do vencimento (mesma regra da exportação). Por isso a busca traz: (1) competência = mês (inclusive pagos em outro
// mês); (2) sem competência com vencimento no mês. Só leitura, com paginação estável.
import { lerPorChave } from './leitura-por-chave';
import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { proximoMes } from './periodo';
import { competenciaDoRelatorio } from './relatorio-ordem';

const PAGINA = 1000;
type Cliente = { from: (t: string) => any };

/** Lançamentos com competência no mês (aaaa-mm). Sem `cliente`, usa o cliente do usuário. */
export async function buscarMovimentosDeCompetencia(mes: string, cliente: Cliente = supabase as unknown as Cliente): Promise<Record<string, any>[]> {
  const base = () => cliente.from('movimentos').select('id, dados');
  const ini = `${mes}-01`;
  const fim = `${proximoMes(mes)}-01`;
  const consultas: (() => any)[] = [
    () => base().eq('dados->>competencia', mes),
    () => base().is('dados->>competencia', null).gte('dados->>dataVencimento', ini).lt('dados->>dataVencimento', fim),
    () => base().eq('dados->>competencia', '').gte('dados->>dataVencimento', ini).lt('dados->>dataVencimento', fim),
  ];
  const porId = new Map<string, Record<string, any>>();
  for (const montar of consultas) {
    const linhas = await lerPorChave(montar, (e: any) => new Error(`Não foi possível carregar a competência ${mes.split('-').reverse().join('/')}: ${e?.message ?? 'erro'}`), PAGINA);
    for (const r of linhas as { id: string; dados: Record<string, any> }[]) porId.set(String(r.id), { ...(r.dados ?? {}), id: String(r.id) });
  }
  return [...porId.values()].filter(m => competenciaDoRelatorio(m) === mes);
}

// Cache da sessão por mês: trocar de período não refaz o que já foi lido. Falha não fica guardada.
const cache = new Map<string, Promise<Record<string, any>[]>>();
function doMes(mes: string): Promise<Record<string, any>[]> {
  let p = cache.get(mes);
  if (!p) {
    p = buscarMovimentosDeCompetencia(mes);
    cache.set(mes, p);
    p.catch(() => cache.delete(mes));
  }
  return p;
}

/** Hook: lançamentos dos meses de competência pedidos. Lista vazia = nada a buscar. */
export function useMovimentosDeCompetencia(meses: string[]): { movimentos: Record<string, any>[]; carregando: boolean; erro?: string } {
  const chave = meses.join(',');
  const [estado, setEstado] = useState<{ chave: string; movimentos: Record<string, any>[]; erro?: string }>({ chave: '', movimentos: [] });
  useEffect(() => {
    if (!meses.length) { setEstado({ chave: '', movimentos: [] }); return; }
    let ativo = true;
    Promise.all(meses.map(doMes))
      .then(listas => { if (ativo) setEstado({ chave, movimentos: listas.flat() }); })
      .catch(e => { if (ativo) setEstado({ chave, movimentos: [], erro: e instanceof Error ? e.message : 'Não foi possível carregar a competência.' }); });
    return () => { ativo = false; };
  }, [chave]); // eslint-disable-line react-hooks/exhaustive-deps
  const pronto = estado.chave === chave;
  return { movimentos: pronto ? estado.movimentos : [], carregando: meses.length > 0 && !pronto, erro: pronto ? estado.erro : undefined };
}
