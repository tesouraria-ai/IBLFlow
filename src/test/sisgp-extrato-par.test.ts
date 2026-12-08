import { describe, it, expect, vi, beforeEach } from 'vitest';

// Banco simulado: inserts e updates com as condições eq. Versão atual dos lançamentos = 'v-atual'.
const sb = vi.hoisted(() => ({ inserts: [] as any[], updates: [] as any[], versaoAtual: 'v-atual' }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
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
    }),
  },
}));

import { aplicarProgramacaoSisgp, montarContextoSisgp } from '@/lib/sisgp-gravacao';
import { dadosDoItemSisgp, idSisgp, INICIO_SISGP_PADRAO, planejarProgramacaoSisgp, type ContextoSisgp, type LinhaSisgp } from '@/lib/sisgp';

beforeEach(() => { sb.inserts = []; sb.updates = []; sb.versaoAtual = 'v-atual'; });

const PLANOS = [{ nome: 'Energia', categoria: 'DESPESAS C/ IMÓVEIS' }];
const BANCOS = [{ nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia' }];
const PERIODO = { inicio: '2026-11-01', fim: '2026-11-30' };
const ctx = (movimentos: any[] = [], candidatosExtrato: any[] = []): ContextoSisgp => montarContextoSisgp({
  bancos: BANCOS as any, planos: PLANOS, catalogos: { contaPrincipal: {}, deParaNatureza: {}, escolhas: {}, escolhasBanco: {} }, movimentos, inicio: INICIO_SISGP_PADRAO,
  pagosDinheiro: PERIODO, candidatosExtrato,
});
const linha = (numero: string, extra: Partial<LinhaSisgp> = {}): LinhaSisgp => ({
  empresa: 'RA', linha: Number(numero) % 1000, numeroTitulo: numero, status: 'PAGO', vencimento: '2026-12-10', valor: 300, natureza: 'Energia',
  descricao: `4288 - ENERGIA EQUATORIAL - NF:${numero} - Parcela 1/1`, codigoFornecedor: '4288', emitente: 'Filial - Açailândia', dataLancamento: '2026-11-01',
  centroCusto: '', bancoOrigem: '', dataBaixa: '2026-12-10', usuario: 'TESOURARIA', valorBaixa: 300, ...extra,
});
/** Saída do extrato da mesma conta do título (o banco é o que o planejador escolheu para o título). */
const SAIDA = (id: string, valor: number, data: string, banco: string, extra: Record<string, unknown> = {}) => ({
  id, updated_at: 'v-atual', dados: { origem: 'extrato', formaPagamento: 'SAIDA', valor, dataPagamento: data, dataLancamento: data, item: 'PAGTO ELETRON', empresaNome: 'RA', status: 'pendente', banco, ...extra },
});

describe('SISGP · pagamento da tesouraria casa com a saída do extrato', () => {
  it('criado pago (tesouraria) com uma saída pendente da mesma conta: cria e concilia o par, com "SISGP (automático)"', () => {
    const banco = planejarProgramacaoSisgp([linha('8301')], ctx()).criar[0]!.banco;
    const p = planejarProgramacaoSisgp([linha('8301')], ctx([], [SAIDA('s1', 300, '2026-12-11', banco)]));
    const item = p.criar[0]!;
    expect(item.par).toMatchObject({ linhaId: 's1', pagamento: '2026-12-10' });
    expect(dadosDoItemSisgp(item, '2026-12-12T10:00:00.000Z')).toMatchObject({ status: 'conciliado', conciliadoPor: 'SISGP (automático)', dataPagamento: '2026-12-10' });
    expect(p.pendencias).toEqual([]);
  });

  it('sem saída no extrato: cria como pago aguardando o extrato (nada descartado)', () => {
    const p = planejarProgramacaoSisgp([linha('8302')], ctx([], []));
    expect(p.criar).toHaveLength(1);
    expect(p.criar[0]!.par).toBeUndefined();
    expect(dadosDoItemSisgp(p.criar[0]!, '2026-12-12T10:00:00.000Z')).toMatchObject({ status: 'pendente', dataPagamento: '2026-12-10' });
  });

  it('duas saídas iguais: não concilia; pendência para conciliar pela tela do extrato', () => {
    const banco = planejarProgramacaoSisgp([linha('8303')], ctx()).criar[0]!.banco;
    const p = planejarProgramacaoSisgp([linha('8303')], ctx([], [SAIDA('s1', 300, '2026-12-11', banco), SAIDA('s2', 300, '2026-12-10', banco)]));
    expect(p.criar[0]!.par).toBeUndefined();
    expect(p.pendencias.map(x => x.motivo)).toEqual([expect.stringMatching(/mais de uma saída/)]);
  });

  it('título já criado e aguardando (de outra rodada): casa quando a saída entra, em "pares"', () => {
    const banco = planejarProgramacaoSisgp([linha('8304')], ctx()).criar[0]!.banco;
    const aguardando = { id: idSisgp('RA', '8304'), updated_at: 'v-atual', dados: { origem: 'sisgp', sisgp: { numeroTitulo: '8304' }, item: 'ENERGIA', empresaNome: 'RA', valor: 300,
      dataPagamento: '2026-12-10', banco, status: 'pendente', valorOriginal: 300 } };
    const p = planejarProgramacaoSisgp([], ctx([aguardando], [SAIDA('s9', 300, '2026-12-10', banco)]));
    expect(p.pares).toEqual([expect.objectContaining({ id: aguardando.id, par: expect.objectContaining({ linhaId: 's9' }) })]);
  });

  it('gravação: a linha é conciliada primeiro (versão conferida) e a despesa criada com o par', async () => {
    const banco = planejarProgramacaoSisgp([linha('8305')], ctx()).criar[0]!.banco;
    const p = planejarProgramacaoSisgp([linha('8305')], ctx([], [SAIDA('s5', 300, '2026-12-10', banco)]));
    const r = await aplicarProgramacaoSisgp(p, '2026-12-12T10:00:00.000Z', [], undefined as any, { esperar: async () => {} } as any);
    expect(r.criadas).toBe(1);
    expect(sb.updates[0]).toMatchObject({ condicoes: { id: 's5', updated_at: 'v-atual' }, casou: true });
    expect(sb.updates[0].dados.dados).toMatchObject({ status: 'conciliado', conciliadoPor: 'SISGP (automático)' });
    expect(sb.updates[0].dados.dados).toMatchObject({ vinculadoA: 'sisgp-ra-8305' });
    expect(sb.inserts[0].dados).toMatchObject({ status: 'conciliado', conciliadoCom: expect.stringMatching(/^SISGP-PAR-RA-8305$/) });
  });

  it('saída já conciliada com outro lançamento: NÃO cria a despesa (pendência para conferir), mesmo havendo outra pendente', () => {
    const banco = planejarProgramacaoSisgp([linha('8309')], ctx()).criar[0]!.banco;
    const conc = SAIDA('s7', 300, '2026-12-11', banco, { status: 'conciliado', conciliadoCom: 'PLAN-9' });
    const pend = SAIDA('s8', 300, '2026-12-10', banco);
    const p = planejarProgramacaoSisgp([linha('8309')], ctx([], [conc, pend]));
    expect(p.criar).toEqual([]);
    expect(p.pendencias.map(x => x.motivo).join(' ')).toMatch(/já está conciliada com outro lançamento \(PLAN-9\)/);
  });

  it('gravação: se a linha mudou desde a simulação, a despesa é criada sem o par (aguardando o extrato)', async () => {
    const banco = planejarProgramacaoSisgp([linha('8306')], ctx()).criar[0]!.banco;
    const p = planejarProgramacaoSisgp([linha('8306')], ctx([], [SAIDA('s6', 300, '2026-12-10', banco)]));
    sb.versaoAtual = 'v-outra';
    await aplicarProgramacaoSisgp(p, '2026-12-12T10:00:00.000Z', [], undefined as any, { esperar: async () => {} } as any);
    expect(sb.inserts[0].dados.status).toBe('pendente');
    expect(sb.inserts[0].dados.conciliadoCom).toBeUndefined();
  });
});

describe('SISGP · saída em outra conta da empresa', () => {
  it('a despesa fica na conta da saída, guarda a da tesouraria e pede a correção no SISGP', () => {
    const banco = planejarProgramacaoSisgp([linha('8310')], ctx()).criar[0]!.banco;
    const p = planejarProgramacaoSisgp([linha('8310')], ctx([], [SAIDA('s10', 300, '2026-12-10', 'OUTRA CONTA', {})]));
    const item = p.criar[0]!;
    expect(banco).not.toBe('OUTRA CONTA');
    expect(item.banco).toBe('OUTRA CONTA');
    expect(item.sisgp.contaPagamento).toBe(banco);
    expect(p.pendencias.map(x => x.motivo).join(' ')).toMatch(/corrigir no SISGP/);
  });
});
