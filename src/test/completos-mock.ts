// Testes de Contas a Pagar: o hook da lista é simulado com os lançamentos do teste. A tela lê o lançamento completo antes
// de gravar, exportar, pagar ou excluir (completos); aqui ele vem da versão em memória do store (já com as gravações
// feitas no teste) ou, sem ela, do próprio teste — como se viesse do banco.
export function completosDe(lista: () => any[]) {
  return async (ids: string[]): Promise<Map<string, any>> => {
    const { useStore } = await import('@/lib/store');
    const emMemoria = new Map<string, any>();
    for (const p of Object.values(useStore.getState().periodos ?? {})) for (const m of (p as any).movimentos ?? []) emMemoria.set(String(m.id), m);
    const pedidos = new Set(ids.map(String));
    const saida = new Map<string, any>();
    for (const m of lista() ?? []) if (pedidos.has(String(m.id))) saida.set(String(m.id), emMemoria.get(String(m.id)) ?? m);
    return saida;
  };
}
