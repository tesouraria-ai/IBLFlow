import { describe, it, expect } from 'vitest';
import { lerPaginaHistorico } from '@/lib/exportacao-historico';
import { TAMANHO_PAGINA_MAIS, TAMANHO_PRIMEIRA_PAGINA } from '@/lib/historico-paginas';

/** Banco simulado: `catalogos` com as linhas dadas, ordenadas como o banco ordena (created_at desc) e paginadas por range. */
function dbComLinhas(linhas: { created_at: string; dados: any }[]) {
  const chamadas: { tipo?: string; ordem?: [string, unknown]; faixa?: [number, number] } = {};
  const q: any = {
    select: () => q,
    eq: (_c: string, v: string) => { chamadas.tipo = v; return q; },
    order: (c: string, o: { ascending: boolean }) => { chamadas.ordem = [c, o]; return q; },
    range: (a: number, b: number) => {
      chamadas.faixa = [a, b];
      const ordenadas = [...linhas].sort((x, y) => (x.created_at < y.created_at ? 1 : -1));
      return Promise.resolve({ data: ordenadas.slice(a, b + 1), error: null });
    },
  };
  return { db: { from: () => q }, chamadas };
}
const linhas = (n: number) => Array.from({ length: n }, (_, i) => ({
  created_at: `2026-11-${String(i + 1).padStart(2, '0')}T10:00:00.000Z`, dados: { em: `2026-11-${String(i + 1).padStart(2, '0')}T10:00:00.000Z`, status: 'ok', n: i + 1 },
}));

describe('leitura paginada do histórico (ordem por created_at, mais recente primeiro)', () => {
  it('primeira página: traz 3 e diz que há mais; ordena por created_at desc', async () => {
    const { db, chamadas } = dbComLinhas(linhas(5));
    const r = await lerPaginaHistorico(db, 'receitas', 0, TAMANHO_PRIMEIRA_PAGINA);
    expect(r.itens.map((i: any) => i.n)).toEqual([5, 4, 3]);
    expect(r.temMais).toBe(true);
    expect(chamadas.ordem).toEqual(['created_at', { ascending: false }]);
    expect(chamadas.faixa).toEqual([0, 3]);
    expect(chamadas.tipo).toBe('receitas_sisgp_execucao');
  });

  it('próxima página a partir do offset; sem mais quando o total acabou', async () => {
    const { db } = dbComLinhas(linhas(5));
    const r = await lerPaginaHistorico(db, 'despesas', 3, TAMANHO_PAGINA_MAIS);
    expect(r.itens.map((i: any) => i.n)).toEqual([2, 1]);
    expect(r.temMais).toBe(false);
  });

  it('exatamente o limite: não diz que há mais', async () => {
    const { db } = dbComLinhas(linhas(3));
    const r = await lerPaginaHistorico(db, 'programacao', 0, TAMANHO_PRIMEIRA_PAGINA);
    expect(r.itens).toHaveLength(3);
    expect(r.temMais).toBe(false);
  });

  it('erro do banco vira mensagem sem detalhes técnicos', async () => {
    const db: any = { from: () => ({ select: () => ({ eq: () => ({ order: () => ({ range: async () => ({ data: null, error: { message: 'boom' } }) }) }) }) }) };
    await expect(lerPaginaHistorico(db, 'receitas', 0, 3)).rejects.toThrow('Não foi possível ler o histórico da exportação.');
  });
});
