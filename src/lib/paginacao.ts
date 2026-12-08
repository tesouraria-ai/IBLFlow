// Paginação das listas (Contas a Pagar, Receitas, Relatórios): 100 por página. A lista inteira continua calculada
// (totais e contadores somam tudo); só a exibição é cortada em páginas.
import { useEffect, useRef, useState } from 'react';

export const LINHAS_POR_PAGINA = 100;

/** Página (1…n) da lista e os números do contador "Mostrando X a Y de Z". Página fora do intervalo vira a última válida. */
export function paginar<T>(lista: T[], pagina: number, porPagina = LINHAS_POR_PAGINA) {
  const total = lista.length;
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  const atual = Math.min(Math.max(1, Math.floor(pagina) || 1), paginas);
  const inicio = (atual - 1) * porPagina;
  const itens = lista.slice(inicio, inicio + porPagina);
  return { itens, pagina: atual, paginas, total, de: total ? inicio + 1 : 0, ate: inicio + itens.length };
}

/** Página atual que volta para 1 quando a chave dos filtros muda (a ordenação não entra na chave: trocar a ordem
 *  mantém a página; se ela deixar de existir, paginar() usa a última). */
export function usePaginaComFiltros(chaveFiltros: string): [number, (p: number | ((atual: number) => number)) => void] {
  const [pagina, setPagina] = useState(1);
  const anterior = useRef(chaveFiltros);
  useEffect(() => {
    if (anterior.current !== chaveFiltros) { anterior.current = chaveFiltros; setPagina(1); }
  }, [chaveFiltros]);
  return [pagina, setPagina];
}
