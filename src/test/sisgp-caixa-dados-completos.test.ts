import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mesmo banco simulado de sisgp-gravacao.test.ts: update só casa com a versão atual; select devolve `linhas`.
const sb = vi.hoisted(() => ({ updates: [] as any[], versaoAtual: 'v-atual', linhas: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      select: () => {
        const q: any = {};
        for (const m of ['like', 'eq', 'gte', 'in']) q[m] = () => q;
        q.then = (ok: any, ko?: any) => Promise.resolve({ data: sb.linhas, error: null }).then(ok, ko);
        return q;
      },
      insert: async () => ({ error: null }),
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

import { aplicarProgramacaoSisgp, camposPerdidosSisgp, mesclarLancamentosProgramacao, montarContextoSisgp } from '@/lib/sisgp-gravacao';
import { planejarProgramacaoSisgp } from '@/lib/sisgp';

beforeEach(() => { sb.updates = []; sb.versaoAtual = 'v-atual'; sb.linhas = []; });

const ID = 'sisgp-ra-777';
// Lançamento como a Programação gravou (completo, com filial e competência).
const COMPLETO = {
  id: ID, banco: 'Dinheiro', empresaNome: 'RA', classificacao: 'OUTRAS DESPESAS', planoContas: 'Energia', item: '777 - ENERGIA',
  dataVencimento: '2026-12-01', dataPagamento: '2026-12-01', competencia: '2026-12', filial: 'Filial - Castanhal',
  origem: 'sisgp', formaPagamento: 'Dinheiro', valor: 416, status: 'conciliado', conciliadoCom: 'CAIXA-777', lote: 'L1',
  sisgp: { numeroTitulo: '777', situacaoOrigem: 'PENDENTE' },
};
// Linha resumida do caixa (leitura da prévia): achatada, sem `dados`, sem filial/competência/origem.
const RESUMIDO = {
  id: ID, banco: 'Dinheiro', empresaNome: 'RA', classificacao: 'OUTRAS DESPESAS', dataPagamento: '2026-12-01',
  valor: '416', status: 'conciliado', situacaoPagamento: null, updated_at: '2026-12-03T11:36:00+00:00',
};
const ctx = () => montarContextoSisgp({
  bancos: [], planos: [], catalogos: { contaPrincipal: {}, deParaNatureza: {}, escolhas: {}, escolhasBanco: {} }, movimentos: [], inicio: '2026-12-01',
});

describe('caixa não substitui o lançamento completo', () => {
  it('a linha resumida do caixa não troca o lançamento completo do mesmo id', () => {
    const lancamentos = [{ id: ID, updated_at: 'v-atual', dados: COMPLETO }];
    const r = mesclarLancamentosProgramacao(lancamentos, [RESUMIDO]);
    expect(r).toHaveLength(1);
    expect(r[0]!.dados.filial).toBe('Filial - Castanhal');
    expect(r[0]!.dados.competencia).toBe('2026-12');
  });

  it('o caixa completo continua valendo quando não há lançamento da programação', () => {
    const caixaCompleto = { id: ID, updated_at: 'v-atual', dados: COMPLETO };
    const r = mesclarLancamentosProgramacao([], [caixaCompleto]);
    expect(r[0]).toBe(caixaCompleto);
  });

  it('a linha resumida entra só quando não há nada completo para o id', () => {
    const r = mesclarLancamentosProgramacao([], [RESUMIDO]);
    expect(r[0]).toBe(RESUMIDO);
  });
});

describe('campos protegidos', () => {
  it('reconhece a perda de filial, competência, vencimento, origem e forma quando a nova versão não os tem', () => {
    expect(camposPerdidosSisgp(COMPLETO, RESUMIDO)).toEqual(['filial', 'competencia', 'origem', 'dataVencimento', 'formaPagamento']);
  });

  it('não acusa perda quando a nova versão mantém os campos', () => {
    expect(camposPerdidosSisgp(COMPLETO, { ...COMPLETO, sisgp: { ...COMPLETO.sisgp, situacaoOrigem: 'PAGO' } })).toEqual([]);
  });

  it('não acusa perda de campo que o guardado também não tinha', () => {
    expect(camposPerdidosSisgp({}, RESUMIDO)).toEqual([]);
  });
});

describe('escritor de situação de origem', () => {
  it('recusa a regravação resumida quando o guardado tem filial e competência, e registra no histórico', async () => {
    const plano = planejarProgramacaoSisgp([], ctx());
    plano.origem.push({ id: ID, versao: 'v-atual', dadosAtuais: RESUMIDO, situacaoOrigem: 'PAGO', baixaOrigem: null });
    sb.linhas = [{ id: ID, updated_at: 'v-atual', dados: COMPLETO }];
    const r = await aplicarProgramacaoSisgp(plano, '2026-12-03T15:30:00Z');
    expect(sb.updates).toHaveLength(0);
    expect(r.falhas).toEqual([{ id: ID, motivo: expect.stringContaining('recusado') }]);
    expect(r.falhas[0]!.motivo).toContain('filial');
  });

  it('com o lançamento completo, grava a situação de origem e preserva filial, competência, vencimento, origem e forma', async () => {
    const plano = planejarProgramacaoSisgp([], ctx());
    plano.origem.push({ id: ID, versao: 'v-atual', dadosAtuais: COMPLETO, situacaoOrigem: 'PAGO', baixaOrigem: { valor: 416, data: '2026-12-01', usuario: 'LOJA' } });
    sb.linhas = [{ id: ID, updated_at: 'v-atual', dados: COMPLETO }];
    const r = await aplicarProgramacaoSisgp(plano, '2026-12-03T15:30:00Z');
    expect(r.falhas).toEqual([]);
    expect(sb.updates).toHaveLength(1);
    expect(sb.updates[0]!.casou).toBe(true);
    expect(sb.updates[0]!.dados.dados).toMatchObject({
      filial: 'Filial - Castanhal', competencia: '2026-12', dataVencimento: '2026-12-01', origem: 'sisgp', formaPagamento: 'Dinheiro',
      valor: 416, dataPagamento: '2026-12-01', status: 'conciliado',
      sisgp: { situacaoOrigem: 'PAGO', baixaOrigem: { valor: 416, data: '2026-12-01', usuario: 'LOJA' } },
    });
  });
});
