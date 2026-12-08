// Leitura de todas as linhas de uma consulta por CHAVE: cada página pede as linhas com id maior que o último lido
// (id > último, ordenado por id). Diferente de range/OFFSET, o custo não cresce com a profundidade da página.
// Cada montar() deve selecionar `id`. Erro → lança o que `falha` devolver (a mensagem fica a cargo de quem chama).
export const TAMANHO_PAGINA_CHAVE = 1000;

export async function lerPorChave(montar: () => any, falha: (erro: any) => Error, tamanho = TAMANHO_PAGINA_CHAVE): Promise<Record<string, any>[]> {
  const rows: Record<string, any>[] = [];
  let ultimo: string | null = null;
  for (;;) {
    let consulta = montar().order('id', { ascending: true });
    if (ultimo !== null) consulta = consulta.gt('id', ultimo);
    const { data, error } = await consulta.limit(tamanho);
    if (error) throw falha(error);
    const pagina = (data ?? []) as Record<string, any>[];
    rows.push(...pagina);
    if (pagina.length < tamanho) return rows;
    const id = pagina[pagina.length - 1]?.id;
    // Sem id na última linha a chave não avança: para aqui em vez de repetir a mesma página.
    if (id === undefined || id === null) throw falha(new Error('linha sem id'));
    ultimo = String(id);
  }
}
