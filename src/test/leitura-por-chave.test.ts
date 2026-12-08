import { describe, it, expect } from 'vitest';
import { lerPorChave } from '@/lib/leitura-por-chave';

// Dados sintéticos. Consulta simulada com a semântica do PostgREST para order/gt/limit sobre a coluna id.
const tabela = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `mov-${String(i).padStart(5, '0')}`, dados: { valor: i } }));
function consulta(linhas: { id?: string; dados: any }[]) {
  const log = { chamadas: 0, limites: [] as number[] };
  const montar = () => {
    let ultimo: string | undefined;
    let limite = Number.POSITIVE_INFINITY;
    const q: any = {
      order: () => q,
      gt: (_c: string, v: string) => { ultimo = v; return q; },
      limit: async (n: number) => {
        log.chamadas++; log.limites.push(n);
        const ordenadas = [...linhas].sort((a, b) => String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0);
        const filtradas = ordenadas.filter(r => ultimo === undefined || String(r.id) > ultimo);
        limite = n;
        return { data: filtradas.slice(0, limite), error: null };
      },
    };
    return q;
  };
  return { montar, log };
}

describe('leitura por chave (id > último)', () => {
  it('2.500 linhas vêm inteiras, sem repetir nem perder, em 3 páginas de até 1.000', async () => {
    const c = consulta(tabela(2500));
    const linhas = await lerPorChave(c.montar, () => new Error('falhou'));
    expect(linhas).toHaveLength(2500);
    expect(new Set(linhas.map(l => l.id)).size).toBe(2500);
    expect(c.log.chamadas).toBe(3);
    expect(c.log.limites).toEqual([1000, 1000, 1000]);
  });

  it('exatamente 1.000 linhas: uma página cheia e a próxima vazia (não repete nem para cedo)', async () => {
    const c = consulta(tabela(1000));
    const linhas = await lerPorChave(c.montar, () => new Error('falhou'));
    expect(linhas).toHaveLength(1000);
    expect(c.log.chamadas).toBe(2);
  });

  it('sem linhas: devolve vazio em uma chamada', async () => {
    const c = consulta([]);
    expect(await lerPorChave(c.montar, () => new Error('falhou'))).toEqual([]);
    expect(c.log.chamadas).toBe(1);
  });

  it('erro do banco vira a mensagem de quem chamou (sem o texto cru)', async () => {
    const montar = () => ({ order: () => ({ limit: async () => ({ data: null, error: { message: 'valor bruto do banco' } }) }) });
    await expect(lerPorChave(montar, () => new Error('Não foi possível ler.'))).rejects.toThrow('Não foi possível ler.');
  });

  it('linha sem id para a leitura (não repete a página em loop)', async () => {
    const linhas = [...tabela(999), { dados: {} } as any];
    const c = consulta(linhas as any);
    // A última página tem 1.000 linhas e a última não tem id: a leitura para com a falha.
    await expect(lerPorChave(c.montar, () => new Error('linha sem id'), 1000)).rejects.toThrow('linha sem id');
  });
});
