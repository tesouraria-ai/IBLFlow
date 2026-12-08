import { describe, expect, it, vi } from 'vitest';

// Servidor da conciliação em lote (conciliarEmLote): a conta do lançamento interno passa a ser a do extrato, com aviso.
vi.mock('@tanstack/react-start', () => {
  const cadeia = () => { const c: any = { validar: (d: any) => d }; c.middleware = () => c; c.inputValidator = (v: any) => { c.validar = v; return c; }; c.handler = (h: any) => Object.assign((a: any) => h({ ...a, data: c.validar(a.data) }), { handler: h }); return c; };
  return { createServerFn: cadeia, useServerFn: (fn: any) => fn };
});
vi.mock('@/integrations/supabase/auth-middleware', () => ({ requireSupabaseAuth: {} }));

import { conciliarEmLote } from '@/lib/admin.functions';

/** Banco falso mínimo: movimentos por id; select().in() e upsert() como o servidor usa. */
function movimentosFalsos(iniciais: Record<string, any>) {
  const movs = new Map(Object.entries(iniciais).map(([id, dados]) => [id, { id, dados: structuredClone(dados) }]));
  const db: any = {
    rpc: async (nome: string) => ({ data: nome === 'tem_acesso', error: null }),
    from: () => ({
      select: () => ({ in: async (_c: string, ids: string[]) => ({ data: ids.map(id => movs.get(id)).filter(Boolean), error: null }) }),
      upsert: async (linhas: { id: string; dados: any }[]) => { for (const l of linhas) movs.set(l.id, { id: l.id, dados: structuredClone(l.dados) }); return { error: null }; },
    }),
  };
  return { db, movs };
}
const ext = (c: Record<string, any>) => ({ origem: 'extrato', status: 'pendente', formaPagamento: 'SAÍDA', classificacao: '', planoContas: '', item: 'PAGTO', banco: 'TAILÂNDIA / 24703-0', empresaNome: 'IBL NET', valor: 100, dataLancamento: '2026-10-05', dataPagamento: '2026-10-05', ...c });
const int = (c: Record<string, any>) => ({ origem: 'manual', status: 'pendente', classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Serviços', item: 'Lançamento', banco: 'MÃE DO RIO / 101-5', empresaNome: 'IBL NET', valor: 100, dataLancamento: '2026-10-05', dataVencimento: '2026-10-05', dataPagamento: '2026-10-05', formaPagamento: '', ...c });
const contexto = (db: any) => ({ supabase: db, userId: 'user-1', claims: { email: 'analista@exemplo.invalid' } });

describe('conciliação em lote no servidor: conta do extrato prevalece', () => {
  it('1:1 pelo servidor: o interno de outra conta vai para a conta do extrato, com a anterior e aviso', async () => {
    const { db, movs } = movimentosFalsos({ e1: ext({}), i1: int({}) });
    const r: any = await conciliarEmLote({ data: { bancoIds: ['e1'], internoIds: ['i1'], confirmarDiferenca: false }, context: contexto(db) } as any);
    expect(movs.get('i1')!.dados).toMatchObject({ status: 'conciliado', banco: 'TAILÂNDIA / 24703-0', contaAnterior: 'MÃE DO RIO / 101-5', conciliadoCom: r.lote });
    expect(r.avisos).toEqual(['Conta alterada de MÃE DO RIO / 101-5 para TAILÂNDIA / 24703-0 pela conciliação']);
  });
  it('lote: cada interno de outra conta muda; interno já na conta do extrato e Dinheiro não mudam', async () => {
    const { db, movs } = movimentosFalsos({
      e1: ext({ valor: 100 }), e2: ext({ valor: 50 }),
      i1: int({ valor: 100 }), i2: int({ valor: 50, banco: 'TAILÂNDIA / 24703-0' }),
    });
    const r: any = await conciliarEmLote({ data: { bancoIds: ['e1', 'e2'], internoIds: ['i1', 'i2'], confirmarDiferenca: false }, context: contexto(db) } as any);
    expect(movs.get('i1')!.dados.banco).toBe('TAILÂNDIA / 24703-0');
    expect(movs.get('i1')!.dados.contaAnterior).toBe('MÃE DO RIO / 101-5');
    expect(movs.get('i2')!.dados).not.toHaveProperty('contaAnterior');
    expect(r.avisos).toHaveLength(1);
  });
  it('lote com interno em Dinheiro: a conta Dinheiro não muda, mesmo com extrato de banco', async () => {
    const { db, movs } = movimentosFalsos({ e1: ext({}), i1: int({ banco: 'Dinheiro' }) });
    const r: any = await conciliarEmLote({ data: { bancoIds: ['e1'], internoIds: ['i1'], confirmarDiferenca: false }, context: contexto(db) } as any);
    expect(movs.get('i1')!.dados.banco).toBe('Dinheiro');
    expect(r.avisos).toEqual([]);
  });
});
