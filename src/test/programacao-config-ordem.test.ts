import { describe, it, expect } from 'vitest';
import { carregarConfigProgramacao } from '@/lib/programacao-sisgp-run';

/** Duas linhas de configuração: o banco ordena por created_at (mais recente primeiro), não pelo id (UUID). */
function dbConfig(linhas: { id: string; created_at: string; dados: any }[]) {
  const ordem: unknown[] = [];
  const q: any = {
    select: () => q,
    eq: () => q,
    order: (coluna: string, opcoes: { ascending: boolean }) => { ordem.push([coluna, opcoes]); return q; },
    limit: async () => {
      const [, opcoes] = ordem[0] as [string, { ascending: boolean }];
      const ord = [...linhas].sort((a, b) => (a.created_at < b.created_at ? -1 : 1) * (opcoes.ascending ? 1 : -1));
      return { data: ord.slice(0, 1), error: null };
    },
  };
  return { db: { from: () => q }, ordem };
}

describe('configuração da programação: vale a linha mais recente por created_at', () => {
  it('ignora a ordem dos ids e pega a de created_at mais novo', async () => {
    const { db, ordem } = dbConfig([
      { id: 'ffffffff-0000-0000-0000-000000000000', created_at: '2026-12-01T10:00:00Z', dados: { modo: 'simulacao', bloquearManualAnalistas: false } },
      { id: '00000000-0000-0000-0000-000000000001', created_at: '2026-12-03T10:00:00Z', dados: { modo: 'ligada', bloquearManualAnalistas: true } },
    ]);
    const c = await carregarConfigProgramacao(db);
    expect(ordem).toEqual([['created_at', { ascending: false }]]);
    expect(c).toEqual({ modo: 'ligada', bloquearManualAnalistas: true });
  });
});
