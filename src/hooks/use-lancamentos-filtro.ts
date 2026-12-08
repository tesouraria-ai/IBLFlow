import { useEffect, useMemo, useRef, useState } from 'react';
import { escritasPropriasDesde, ultimaEscritaPropria, useStore, type EscritaPropria } from '@/lib/store';
import { supabase } from '@/integrations/supabase/client';
import { atualizarCache, buscarComCache, buscarCompletos, entraNaChave, lancamentoLeve } from '@/lib/contas-pagar-lancamentos';
import { criarRajada, mesmoConteudo, ultimoLoteTempoReal, type EventoMovimento } from '@/lib/tempo-real';
import type { ChaveBusca } from '@/lib/contas-pagar-periodos';

/** O evento do tempo real mexe na lista: lançamento já na lista (alterado/removido) ou gravado com a data da chave
 *  dentro do intervalo (comparação de texto, como no banco). */
export function eventoTocaChave(e: EventoMovimento, chave: ChaveBusca, ids: Set<string>): boolean {
  if (ids.has(e.id)) return true;
  if (e.tipo !== 'salvar') return false;
  const v = String((e.mov as any)?.[chave.campo] ?? '');
  if (chave.tudo || (!chave.de && !chave.ate)) return v !== '';
  return (!chave.de || v >= chave.de) && (!chave.ate || v <= chave.ate);
}

/** Aplica na lista as gravações desta aba: a linha alterada é trocada pelo recorte leve (no mesmo lugar) ou entra no fim;
 *  a que saiu da chave ou foi excluída sai da lista. Sem mudança devolve a mesma lista. */
export function aplicarEscritasNaLista(lista: any[], escritas: EscritaPropria[], chave: ChaveBusca): any[] {
  const novos = new Map<string, any | null>(); // null = sai da lista
  for (const e of escritas) {
    for (const id of e.removidos) novos.set(String(id), null);
    for (const m of e.alterados) novos.set(String(m.id), entraNaChave(m, chave) ? lancamentoLeve(m) : null);
  }
  if (!novos.size) return lista;
  let mudou = false;
  const saida: any[] = [];
  for (const m of lista) {
    const id = String(m.id);
    if (!novos.has(id)) { saida.push(m); continue; }
    const n = novos.get(id);
    novos.delete(id);
    mudou = true;
    if (n) saida.push(n);
  }
  for (const n of novos.values()) if (n) { saida.push(n); mudou = true; }
  return mudou ? saida : lista;
}

/** Lançamentos da chave (vencimento ou data de pagamento), lidos do servidor (lista leve). Não depende do mês do topo.
 *  Gravação da própria aba: atualiza só as linhas gravadas, sem reler (se o registro de gravações não alcança, relê na
 *  hora); o eco dela no tempo real não relê. Mudanças vindas de fora (tempo real, cargas) entram numa rajada (silêncio
 *  de 2,5 s, no máximo 10 s), com uma única releitura por rajada. Mudar o filtro lê na hora. Um lote do tempo real que
 *  não toca a lista (outro período, outro lançamento) não relê. */
/** Lê os lançamentos completos (todos os campos) dos ids: a lista é leve. */
const completos = (ids: string[]) => buscarCompletos(supabase, ids);

export function useLancamentosDoFiltro(chave: ChaveBusca): { movimentos: any[]; carregando: boolean; erro?: string; completos: (ids: string[]) => Promise<Map<string, any>> } {
  const periodos = useStore(s => s.periodos);
  const escritas = useStore(s => s.escritasProprias);
  const chaveTexto = JSON.stringify(chave);
  // Cada recarga troca a versão: o cache de leitura não reaproveita dados de antes da mudança.
  const [recarga, setRecarga] = useState(0);
  const rajada = useMemo(() => criarRajada(() => setRecarga(n => n + 1)), []);
  const vistos = useRef({ periodos, escritas, lote: ultimoLoteTempoReal().numero, escrita: ultimaEscritaPropria() });
  const chaveRef = useRef(chave); chaveRef.current = chave;
  const idsRef = useRef<Set<string>>(new Set());
  // Últimas versões gravadas por esta aba (por id): o eco delas no tempo real não é mudança de fora.
  const gravadosRef = useRef(new Map<string, any>());
  const [estado, setEstado] = useState<{ chave: string; recarga: number; movimentos: any[]; erro?: string }>({ chave: '', recarga: -1, movimentos: [] });
  const recargaRef = useRef(recarga); recargaRef.current = recarga;
  const estadoRef = useRef(estado); estadoRef.current = estado;
  useEffect(() => () => rajada.cancelar(), [rajada]);
  useEffect(() => {
    const v = vistos.current;
    if (v.escritas !== escritas) { // gravação desta aba
      v.escritas = escritas; v.periodos = periodos;
      const desde = escritasPropriasDesde(v.escrita);
      v.escrita = ultimaEscritaPropria();
      // Sem o registro, ou uma leitura ainda em andamento (começou antes da gravação): relê agora.
      const lendo = estadoRef.current.recarga !== recargaRef.current || estadoRef.current.chave !== JSON.stringify(chaveRef.current);
      if (!desde || !desde.length || lendo) { rajada.cancelar(); setRecarga(n => n + 1); return; }
      const gravados = gravadosRef.current;
      for (const e of desde) for (const m of e.alterados) { gravados.delete(String(m.id)); gravados.set(String(m.id), m); }
      while (gravados.size > 500) gravados.delete(gravados.keys().next().value as string);
      setEstado(atual => {
        const movimentos = aplicarEscritasNaLista(atual.movimentos, desde, chaveRef.current);
        if (movimentos === atual.movimentos) return atual;
        atualizarCache(chaveRef.current, atual.recarga, movimentos);
        return { ...atual, movimentos };
      });
      return;
    }
    if (v.periodos !== periodos) {
      v.periodos = periodos;
      const lote = ultimoLoteTempoReal();
      if (lote.numero !== v.lote) {
        v.lote = lote.numero;
        const eco = (e: EventoMovimento) => e.tipo === 'salvar' && gravadosRef.current.has(e.id) && mesmoConteudo(gravadosRef.current.get(e.id), e.mov);
        if (!lote.eventos.some(e => !eco(e) && eventoTocaChave(e, chaveRef.current, idsRef.current))) return;
      }
      rajada.disparar();
    }
  }, [periodos, escritas, rajada]);

  useEffect(() => {
    let ativo = true;
    buscarComCache(supabase, chave, recarga)
      .then(movimentos => { if (ativo) setEstado({ chave: chaveTexto, recarga, movimentos }); })
      .catch(e => { if (ativo) setEstado({ chave: chaveTexto, recarga, movimentos: [], erro: e instanceof Error ? e.message : 'Não foi possível carregar os lançamentos.' }); });
    return () => { ativo = false; };
  }, [chaveTexto, recarga]); // eslint-disable-line react-hooks/exhaustive-deps
  const mesmoFiltro = estado.chave === chaveTexto;
  useEffect(() => { idsRef.current = new Set(estado.movimentos.map((m: any) => String(m.id))); }, [estado.movimentos]);
  // Durante uma releitura, a lista anterior fica na tela (sem piscar); só o primeiro carregamento mostra "Carregando".
  return { movimentos: mesmoFiltro ? estado.movimentos : [], carregando: !(mesmoFiltro && estado.recarga === recarga), erro: mesmoFiltro ? estado.erro : undefined, completos };
}
