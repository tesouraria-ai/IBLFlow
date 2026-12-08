import { describe, it, expect, vi, beforeEach } from 'vitest';
import { dadosParaGravar, valorEmReais, movimentosComDadosNormalizados } from '@/lib/dados-gravacao';

// Banco simulado (mesmo de sisgp-caixa-dados-completos.test.ts): update casa com a versão atual; select devolve `linhas`.
const sb = vi.hoisted(() => ({ updates: [] as any[], inserts: [] as any[], versaoAtual: 'v-atual', linhas: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      select: () => {
        const q: any = {};
        for (const m of ['like', 'eq', 'gte', 'in']) q[m] = () => q;
        q.then = (ok: any, ko?: any) => Promise.resolve({ data: sb.linhas, error: null }).then(ok, ko);
        return q;
      },
      insert: async (linha: any) => { sb.inserts.push(linha); return { error: null }; },
      update: (dados: any) => {
        const q: any = { condicoes: {} as Record<string, unknown> };
        q.eq = (c: string, v: unknown) => { q.condicoes[c] = v; return q; };
        q.select = async () => {
          const casa = q.condicoes.updated_at === sb.versaoAtual;
          sb.updates.push({ dados, condicoes: q.condicoes, casou: casa });
          return { data: casa ? [{ id: q.condicoes.id }] : [], error: null };
        };
        return q;
      },
      delete: () => ({ eq: () => ({ select: async () => ({ data: [], error: null }) }) }),
    }),
  },
}));

import { aplicarProgramacaoSisgp } from '@/lib/sisgp-gravacao';

beforeEach(() => { sb.updates = []; sb.inserts = []; sb.versaoAtual = 'v-atual'; sb.linhas = []; });

describe('valor em reais e dados para gravar (funções puras)', () => {
  it('lê "603", "1.234,56", "603.5", "R$ 1.234,56" e número; vazio é null', () => {
    expect(valorEmReais('603')).toBe(603);
    expect(valorEmReais('1.234,56')).toBe(1234.56);
    expect(valorEmReais('603.5')).toBe(603.5);
    expect(valorEmReais('R$ 1.234,56')).toBe(1234.56);
    expect(valorEmReais(159.69)).toBe(159.69);
    expect(valorEmReais('')).toBeNull();
  });

  it('valor e valorOriginal em texto viram número; tira updated_at/dados da projeção; não muda o objeto recebido', () => {
    const entrada = { id: 'x', valor: '603', valorOriginal: '1.234,56', updated_at: '2026-12-03T11:36:00+00:00', dados: {}, filial: 'F' };
    const out = dadosParaGravar(entrada);
    expect(out).toEqual({ id: 'x', valor: 603, valorOriginal: 1234.56, filial: 'F' });
    expect(entrada.valor).toBe('603');
  });

  it('número, nulo, ausente e texto sem número ficam como estão', () => {
    expect(dadosParaGravar({ valor: 10 })).toEqual({ valor: 10 });
    expect(dadosParaGravar({ valor: null })).toEqual({ valor: null });
    expect(dadosParaGravar({ item: 'x' })).toEqual({ item: 'x' });
    expect(dadosParaGravar({ valor: 'a definir' })).toEqual({ valor: 'a definir' });
  });

  it('a tabela normalizada aplica a regra em insert, update e upsert (também em lista) e mantém as leituras', () => {
    const chamadas: any[] = [];
    const tabela = { insert: (p: any) => chamadas.push(['insert', p]), update: (p: any) => chamadas.push(['update', p]), upsert: (p: any) => chamadas.push(['upsert', p]), select: (c: string) => c };
    const t = movimentosComDadosNormalizados(tabela);
    t.insert({ id: 'a', dados: { valor: '603' } });
    t.update({ dados: { valor: '1.234,56' }, updated_at: 'v' });
    t.upsert([{ id: 'b', dados: { valor: '10' } }]);
    expect(t.select('id')).toBe('id');
    expect(chamadas).toEqual([['insert', { id: 'a', dados: { valor: 603 } }], ['update', { dados: { valor: 1234.56 }, updated_at: 'v' }], ['upsert', [{ id: 'b', dados: { valor: 10 } }]]]);
  });
});

// Lançamento do caixa SISGP como estão os 87 do banco: completo, mas com valor em texto (e a chave updated_at da leitura).
const ID = 'sisgp-ra-464705';
const ATUAL = {
  id: ID, banco: 'Dinheiro', empresaNome: 'RA', classificacao: 'OUTRAS DESPESAS', planoContas: 'Estornos', item: '271858 - X', dataVencimento: '2026-12-01',
  dataPagamento: '2026-12-01', competencia: '2026-12', filial: 'Filial - Abaetetuba', origem: 'sisgp', formaPagamento: 'Dinheiro', valor: '50', valorOriginal: 50,
  status: 'conciliado', conciliadoPor: 'SISGP', conciliadoCom: 'SISGP-CAIXA-464705', lote: 'lote-sisgp-20261202104502', sisgp: { numeroTitulo: '464705', situacaoOrigem: 'PAGO' },
};
const planoVazio = () => ({ criar: [], atualizar: [], cancelar: [], pagar: [], desfazerPagamento: [], restaurar: [], extras: [], origem: [], pagosJaExistentes: [] } as any);

describe('Programação SISGP: toda gravação sai com valor numérico', () => {
  it('situação de origem e colunas extras regravam o lançamento com valor número e sem updated_at no JSON', async () => {
    sb.linhas = [{ id: ID, dados: ATUAL }];
    const plano = planoVazio();
    plano.origem.push({ id: ID, versao: 'v-atual', dadosAtuais: { ...ATUAL, updated_at: 'v-atual' }, situacaoOrigem: 'B', baixaOrigem: { data: '2026-12-01', usuario: 'LOJA', valor: 50 } });
    plano.extras.push({ id: 'sisgp-ra-464706', versao: 'v-atual', dadosAtuais: { ...ATUAL, id: 'sisgp-ra-464706', valor: '1.234,56' }, extras: { lancadoPor: 'X' } });
    const r = await aplicarProgramacaoSisgp(plano, '2026-12-05T12:00:00.000Z');
    expect(r.falhas).toEqual([]);
    expect(sb.updates).toHaveLength(2);
    for (const u of sb.updates) {
      expect(typeof u.dados.dados.valor).toBe('number');
      expect(u.dados.dados).not.toHaveProperty('updated_at');
      expect(u.dados.dados.filial).toBe('Filial - Abaetetuba');
    }
    expect(sb.updates.map(u => u.dados.dados.valor).sort()).toEqual([1234.56, 50]);
  });
});
