import { describe, it, expect, vi } from 'vitest';
import { buscarLancamentosDoFiltro, FILTROS_NAO_PAGOS, TAMANHO_PAGINA_LANCAMENTOS } from '@/lib/contas-pagar-lancamentos';

// Constrói a consulta e grava o que foi pedido (sem banco).
function bancoFalso(linhasPorPagina: any[][]) {
  const pedidos: { filtros: string[]; ranges: [number, number][] } = { filtros: [], ranges: [] };
  let pagina = 0;
  const q: any = {
    select: () => q,
    not: (col: string) => { pedidos.filtros.push(`not ${col}`); return q; },
    gte: (col: string, v: string) => { pedidos.filtros.push(`gte ${col} ${v}`); return q; },
    lte: (col: string, v: string) => { pedidos.filtros.push(`lte ${col} ${v}`); return q; },
    or: (f: string) => { pedidos.filtros.push(`or ${f}`); return q; },
    order: () => q,
    range: (a: number, b: number) => { pedidos.ranges.push([a, b]); const data = linhasPorPagina[pagina++] ?? []; return Promise.resolve({ data, error: null }); },
  };
  return { db: { from: vi.fn(() => q) }, pedidos };
}

describe('consulta do Vencimento = Tudo com Vencidos/Em aberto', () => {
  it('leva ao servidor os cinco filtros de não pagos, além da data', async () => {
    const { db, pedidos } = bancoFalso([[]]);
    await buscarLancamentosDoFiltro(db, { campo: 'dataVencimento', tudo: true, naoPagos: true });
    expect(pedidos.filtros).toEqual(['not dados->>dataVencimento', 'not dados->>classificacao', 'not dados->>classificacao', ...FILTROS_NAO_PAGOS.map(f => `or ${f}`)]);
    expect(FILTROS_NAO_PAGOS).toHaveLength(5);
  });
  it('sem naoPagos (Tudo com Todos não existe na tela) a consulta fica como antes', async () => {
    const { db, pedidos } = bancoFalso([[]]);
    await buscarLancamentosDoFiltro(db, { campo: 'dataVencimento', tudo: true });
    expect(pedidos.filtros).toEqual(['not dados->>dataVencimento', 'not dados->>classificacao', 'not dados->>classificacao']);
  });
  it('pagina de 1.000 em 1.000 e para quando a página vem menor', async () => {
    const cheia = Array.from({ length: TAMANHO_PAGINA_LANCAMENTOS }, (_, i) => ({ id: i + 1, dados: { valor: 1 } }));
    const ultima = [{ id: 9999, dados: { valor: 2 } }];
    const { db, pedidos } = bancoFalso([cheia, ultima]);
    const lista = await buscarLancamentosDoFiltro(db, { campo: 'dataVencimento', tudo: true, naoPagos: true });
    expect(pedidos.ranges).toEqual([[0, 999], [1000, 1999]]);
    expect(lista).toHaveLength(1001);
    expect(lista[1000].id).toBe('9999');
  });
});
