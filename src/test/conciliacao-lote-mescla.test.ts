import { describe, expect, it, vi } from 'vitest';

// Conciliação em lote no servidor: a linha do extrato vira só o lado banco (mesma mescla da tela). O total do mês de
// despesas não pode contar a linha e o lançamento interno ao mesmo tempo.
vi.mock('@tanstack/react-start', () => {
  const cadeia = () => { const c: any = { validar: (d: any) => d }; c.middleware = () => c; c.inputValidator = (v: any) => { c.validar = v; return c; }; c.handler = (h: any) => Object.assign((a: any) => h({ ...a, data: c.validar(a.data) }), {}); return c; };
  return { createServerFn: cadeia, useServerFn: (fn: any) => fn };
});
vi.mock('@/integrations/supabase/auth-middleware', () => ({ requireSupabaseAuth: {} }));

import { conciliarEmLote } from '@/lib/admin.functions';
import { ehDespesaDoOrcamento } from '@/lib/orcamento';
import { planejarConciliacao } from '@/lib/conciliacao-regras';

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
const contexto = (db: any) => ({ supabase: db, userId: 'user-1', claims: { email: 'analista@exemplo.invalid' } });
const ext = (valor: number, c: Record<string, any> = {}) => ({ origem: 'extrato', status: 'pendente', formaPagamento: 'SAÍDA', classificacao: '', planoContas: '', item: 'PAGTO FORNECEDOR', banco: 'BB ML', empresaNome: 'ML NET', valor, dataLancamento: '2026-12-01', dataPagamento: '2026-12-01', dataVencimento: '2026-12-01', ...c });
const int = (valor: number, c: Record<string, any> = {}) => ({ origem: 'manual', status: 'pendente', classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia', item: 'Lançamento', banco: 'BB ML', empresaNome: 'ML NET', valor, dataLancamento: '2026-12-01', dataVencimento: '2026-12-01', dataPagamento: '', ...c });
/** Três pares com valores distintos: cada linha do banco casa com o seu lançamento interno. */
const TRES_PARES = () => ({ e1: ext(100), e2: ext(50), e3: ext(30), i1: int(100), i2: int(50), i3: int(30) });
const LOTE = 'LOTE-1234567890';
const despesasDoMes = (movs: Map<string, any>) => [...movs.values()].filter(m => ehDespesaDoOrcamento(m.dados)).reduce((s, m) => s + Number(m.dados.valor), 0);
/** Dados sem os carimbos de horário (para comparar duas execuções). */
const semHorario = (movs: Map<string, any>) => Object.fromEntries([...movs.entries()].map(([id, m]) => {
  const { conciliadoEm: _a, mescladoEm: _b, ...resto } = m.dados;
  return [id, resto];
}));

describe('conciliação em lote no servidor: a linha do extrato não conta como despesa', () => {
  it('lote com 3 pares: o total do mês de despesas não dobra (antes 360, depois 180); cada linha do banco aponta para o seu interno', async () => {
    const { db, movs } = movimentosFalsos(TRES_PARES());
    expect(despesasDoMes(movs)).toBe(360);
    await conciliarEmLote({ data: { bancoIds: ['e1', 'e2', 'e3'], internoIds: ['i1', 'i2', 'i3'], confirmarDiferenca: false, lote: LOTE }, context: contexto(db) } as any);
    expect(despesasDoMes(movs)).toBe(180);
    expect(movs.get('e1')!.dados).toMatchObject({ vinculadoA: 'i1', valorOriginal: 100, valor: 0, status: 'conciliado', conciliadoCom: LOTE });
    expect(movs.get('e2')!.dados).toMatchObject({ vinculadoA: 'i2', valorOriginal: 50, valor: 0 });
    expect(movs.get('e3')!.dados).toMatchObject({ vinculadoA: 'i3', valorOriginal: 30, valor: 0 });
    expect(movs.get('e1')!.dados.mescladoEm).toBeTruthy();
  });

  it('reenvio do mesmo lote não altera nada (as linhas já estão no lote)', async () => {
    const { db, movs } = movimentosFalsos(TRES_PARES());
    const envio = { data: { bancoIds: ['e1', 'e2', 'e3'], internoIds: ['i1', 'i2', 'i3'], confirmarDiferenca: false, lote: LOTE }, context: contexto(db) } as any;
    await conciliarEmLote(envio);
    const antes = structuredClone(semHorario(movs));
    const horaAntes = JSON.stringify(movs.get('e1')!.dados);
    await conciliarEmLote(envio);
    expect(semHorario(movs)).toEqual(antes);
    expect(JSON.stringify(movs.get('e1')!.dados)).toBe(horaAntes);
    expect(despesasDoMes(movs)).toBe(180);
  });

  it('em partes (parteDeLote), cada parte com um par: fecha igual ao lote de uma vez', async () => {
    const inteiro = movimentosFalsos(TRES_PARES());
    await conciliarEmLote({ data: { bancoIds: ['e1', 'e2', 'e3'], internoIds: ['i1', 'i2', 'i3'], confirmarDiferenca: false, lote: LOTE }, context: contexto(inteiro.db) } as any);

    const emPartes = movimentosFalsos(TRES_PARES());
    for (const [b, i] of [['e1', 'i1'], ['e2', 'i2'], ['e3', 'i3']]) {
      await conciliarEmLote({ data: { bancoIds: [b!], internoIds: [i!], confirmarDiferenca: false, lote: LOTE, parteDeLote: true }, context: contexto(emPartes.db) } as any);
    }
    expect(semHorario(emPartes.movs)).toEqual(semHorario(inteiro.movs));
    expect(despesasDoMes(emPartes.movs)).toBe(180);
  });

  it('parte só com a linha do banco (o interno vem em outra parte): a linha sai do total mesmo assim', async () => {
    const { db, movs } = movimentosFalsos(TRES_PARES());
    await conciliarEmLote({ data: { bancoIds: ['e1'], internoIds: [], confirmarDiferenca: false, lote: LOTE, parteDeLote: true }, context: contexto(db) } as any);
    expect(movs.get('e1')!.dados).toMatchObject({ valor: 0, vinculadoA: LOTE });
    expect(despesasDoMes(movs)).toBe(360 - 100);
  });
});

describe('uma só implementação da mescla: tela e servidor', () => {
  it('a conciliação em lote da tela aponta cada linha do banco para o interno pareado, com valor zero e valor original', () => {
    const banco = [{ id: 'e1', ...ext(100) }, { id: 'e2', ...ext(50) }];
    // a tela exige a data de pagamento do lançamento interno antes de conciliar
    const internos = [{ id: 'i1', ...int(50), dataPagamento: '2026-12-01' }, { id: 'i2', ...int(100), dataPagamento: '2026-12-01' }];
    const plano = planejarConciliacao({ banco: banco as any, internos: internos as any, isAdmin: true, usuario: { nome: 'Ana' } as any, lote: LOTE });
    expect(plano.erros).toEqual([]);
    const campos = (id: string) => plano.alteracoes.find(a => a.id === id)!.campos;
    expect(campos('e1')).toMatchObject({ vinculadoA: 'i2', valor: 0, valorOriginal: 100 });
    expect(campos('e2')).toMatchObject({ vinculadoA: 'i1', valor: 0, valorOriginal: 50 });
  });
});
