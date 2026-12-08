import { describe, it, expect, vi, beforeEach } from 'vitest';

// Banco simulado: inserts, updates e deletes com as condições eq. Versão atual = 'v-atual'. select devolve `lidos`
// (filtrado por id quando há eq de id; senão, todos: é o que a busca do lote e do vínculo precisam).
const sb = vi.hoisted(() => ({ inserts: [] as any[], updates: [] as any[], deletes: [] as any[], versaoAtual: 'v-atual', lidos: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      select: () => {
        const q: any = { cond: {} as Record<string, unknown> };
        q.eq = (c: string, v: unknown) => { q.cond[c] = v; return q; };
        q.then = (ok: any, ko?: any) => Promise.resolve({ data: sb.lidos.filter(r => q.cond.id === undefined || r.id === q.cond.id), error: null }).then(ok, ko);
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
      delete: () => {
        const q: any = { condicoes: {} as Record<string, unknown> };
        q.eq = (c: string, v: unknown) => { q.condicoes[c] = v; return q; };
        q.select = async () => {
          const casa = q.condicoes.updated_at === sb.versaoAtual;
          sb.deletes.push({ condicoes: q.condicoes, casou: casa });
          return { data: casa ? [{ id: q.condicoes.id }] : [], error: null };
        };
        return q;
      },
    }),
  },
}));

import { aplicarProgramacaoSisgp, desfazerLoteSisgp, montarContextoSisgp } from '@/lib/sisgp-gravacao';
import { INICIO_SISGP_PADRAO, planejarProgramacaoSisgp, type ContextoSisgp, type LinhaSisgp } from '@/lib/sisgp';

beforeEach(() => { sb.inserts = []; sb.updates = []; sb.deletes = []; sb.versaoAtual = 'v-atual'; sb.lidos = []; });

const BANCOS = [{ nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia' }];
const PLANOS = [{ nome: 'Energia', categoria: 'DESPESAS C/ IMÓVEIS' }, { nome: 'Publicidade e Propaganda (Marketing)', categoria: 'MKT' }];
const PERIODO = { inicio: '2026-11-01', fim: '2026-11-30' };
const ctx = (movimentos: any[] = []): ContextoSisgp => montarContextoSisgp({
  bancos: BANCOS as any, planos: PLANOS, catalogos: { contaPrincipal: {}, deParaNatureza: {}, escolhas: {}, escolhasBanco: {} }, movimentos, inicio: INICIO_SISGP_PADRAO, pagosDinheiro: PERIODO,
});

const linha = (numero: string, extra: Partial<LinhaSisgp> = {}): LinhaSisgp => ({
  empresa: 'RA', linha: Number(numero) % 1000, numeroTitulo: numero, status: 'PAGO', vencimento: '2026-11-10', valor: 500, natureza: 'Energia',
  descricao: `4288 - ENERGIA EQUATORIAL - NF:${numero} - Parcela 1/1`, codigoFornecedor: '4288', emitente: 'Filial - Açailândia', dataLancamento: '2026-11-01',
  centroCusto: '', bancoOrigem: '', dataBaixa: '2026-11-20', usuario: 'LOJA', valorBaixa: 480, ...extra,
});

/** Lançamento como ficou no app depois de gravado (linha do banco simulado). */
const noApp = (ins: { id: string; dados: any }) => ({ id: ins.id, updated_at: 'v-atual', dados: ins.dados });

describe('baixa no caixa Dinheiro entra conciliada com o próprio caixa', () => {
  it('baixa LOJA nova: criada conciliada, SISGP-CAIXA-<título>, por SISGP, na data 12:00Z', async () => {
    const p = planejarProgramacaoSisgp([linha('8001')], ctx());
    await aplicarProgramacaoSisgp(p, '2026-11-25T12:00:00Z');
    expect(sb.inserts).toHaveLength(1);
    expect(sb.inserts[0]!.dados).toMatchObject({
      banco: 'Dinheiro', status: 'conciliado', dataPagamento: '2026-11-20', conciliacaoManual: true,
      conciliadoCom: 'SISGP-CAIXA-8001', conciliadoPor: 'SISGP', conciliadoEm: '2026-11-20T12:00:00.000Z',
    });
  });

  it('permuta paga (TESOURARIA): criada conciliada da mesma forma', async () => {
    const l = linha('8201', { usuario: 'TESOURARIA', descricao: '4300 - JOAO BARBOSA COSTA - Permuta aprovada ref. anúncio', codigoFornecedor: '4300', natureza: '', valorBaixa: 300, valor: 300 });
    const p = planejarProgramacaoSisgp([l], ctx());
    await aplicarProgramacaoSisgp(p, '2026-11-25T12:00:00Z');
    expect(sb.inserts[0]!.dados).toMatchObject({
      banco: 'Dinheiro', status: 'conciliado', conciliacaoManual: true,
      conciliadoCom: 'SISGP-CAIXA-8201', conciliadoPor: 'SISGP', conciliadoEm: '2026-11-20T12:00:00.000Z',
    });
  });

  it('atualizar uma programação em aberto para paga no caixa também conciliada', async () => {
    const aberto = { id: 'sisgp-ra-8002', updated_at: 'v-atual', dados: { id: 'sisgp-ra-8002', banco: 'AÇAILÂNDIA / 21754-9', status: 'pendente', dataPagamento: '', valor: 500, item: '4288 - ENERGIA EQUATORIAL - NF:8002 - Parcela 1/1', planoContas: 'Energia', empresaNome: 'RA', dataVencimento: '2026-11-10', alteradoPor: 'SISGP', sisgp: { numeroTitulo: '8002', codigoFornecedor: '4288', valorGravado: 500 } } };
    const p = planejarProgramacaoSisgp([linha('8002')], ctx([aberto]));
    expect(p.atualizar).toHaveLength(1);
    await aplicarProgramacaoSisgp(p, '2026-11-25T12:00:00Z');
    expect(sb.updates[0]!.dados.dados).toMatchObject({ status: 'conciliado', conciliadoCom: 'SISGP-CAIXA-8002', conciliadoPor: 'SISGP', dataPagamento: '2026-11-20' });
  });

  it('título em aberto (outro banco, ainda sem baixa): não é conciliado no caixa', async () => {
    const p = planejarProgramacaoSisgp([linha('8003', { status: 'PENDENTE', vencimento: '2026-12-10', dataBaixa: '', usuario: '', valorBaixa: null })], ctx());
    await aplicarProgramacaoSisgp(p, '2026-11-25T12:00:00Z');
    expect(sb.inserts[0]!.dados.status).toBe('pendente');
    expect(sb.inserts[0]!.dados.conciliadoCom).toBeUndefined();
    expect(sb.inserts[0]!.dados.conciliadoPor).toBeUndefined();
  });
});

describe('reimportar o mesmo arquivo com baixas conciliadas no caixa', () => {
  it('nenhuma mudança e nenhuma pendência (o conciliado do SISGP não vira "o analista mexeu")', async () => {
    const p1 = planejarProgramacaoSisgp([linha('8001')], ctx());
    await aplicarProgramacaoSisgp(p1, '2026-11-25T12:00:00Z');
    const gravado = noApp(sb.inserts[0]!);
    const p2 = planejarProgramacaoSisgp([linha('8001')], ctx([gravado]));
    expect(p2.criar).toHaveLength(0);
    expect(p2.atualizar).toHaveLength(0);
    expect(p2.cancelar).toHaveLength(0);
    expect(p2.pagosJaExistentes).toHaveLength(0);
    expect(p2.pendencias).toHaveLength(0);
    expect(p2.porEmpresa.RA).toMatchObject({ semAlteracao: 1 });
  });

  it('a mesma baixa com o SISGP ainda em aberto também não muda nem pendencia', () => {
    const gravado = noApp({ id: 'sisgp-ra-8001', dados: { id: 'sisgp-ra-8001', banco: 'Dinheiro', status: 'conciliado', dataPagamento: '2026-11-20', valor: 480, conciliadoCom: 'SISGP-CAIXA-8001', conciliadoPor: 'SISGP', alteradoPor: 'SISGP', sisgp: { numeroTitulo: '8001', codigoFornecedor: '4288' } } });
    const p = planejarProgramacaoSisgp([linha('8001', { status: 'PENDENTE', vencimento: '2026-12-10', dataBaixa: '', usuario: '', valorBaixa: null })], ctx([gravado]));
    expect(p.criar).toHaveLength(0);
    expect(p.atualizar).toHaveLength(0);
    expect(p.pendencias).toHaveLength(0);
    expect(p.porEmpresa.RA).toMatchObject({ semAlteracao: 1 });
  });
});

describe('desfazer lote e o status conciliado do caixa', () => {
  it('remove a baixa do caixa criada pelo lote (conciliada com SISGP-CAIXA)', async () => {
    sb.lidos = [{ id: 'sisgp-ra-8001', updated_at: 'v-atual', dados: { lote: 'L', status: 'conciliado', dataPagamento: '2026-11-20', conciliadoCom: 'SISGP-CAIXA-8001', conciliadoPor: 'SISGP', sisgp: { numeroTitulo: '8001' } } }];
    const r = await desfazerLoteSisgp('L');
    expect(r.removidas).toBe(1);
    expect(sb.deletes[0]!.condicoes).toMatchObject({ id: 'sisgp-ra-8001', updated_at: 'v-atual' });
  });

  it('não remove conciliado pelo analista ou pelo extrato, mesmo no mesmo lote', async () => {
    sb.lidos = [
      { id: 'analista', updated_at: 'v-atual', dados: { lote: 'L', status: 'conciliado', dataPagamento: '2026-11-20', conciliadoCom: 'SISGP-CAIXA-8009', conciliadoPor: 'Ana', sisgp: { numeroTitulo: '8009' } } },
      { id: 'extrato', updated_at: 'v-atual', dados: { lote: 'L', status: 'conciliado', dataPagamento: '2026-11-20', conciliadoCom: 'extrato-123', conciliadoPor: 'SISGP', sisgp: { numeroTitulo: '8010' } } },
    ];
    const r = await desfazerLoteSisgp('L');
    expect(r.removidas).toBe(0);
    expect(r.falhas.map(f => f.id)).toEqual(['analista', 'extrato']);
    expect(sb.deletes).toHaveLength(0);
  });
});

describe('vínculo com baixa já existente no app: status e conciliação não mudam', () => {
  it('grava só dados.sisgp e mantém o status e a conciliação do lançamento existente', async () => {
    const planilha = { id: 'PLAN-77', updated_at: 'v-atual', dados: { id: 'PLAN-77', banco: 'Dinheiro', dataPagamento: '2026-11-21', valor: 480, status: 'pago', item: 'PLANILHA', empresaNome: 'RA', alteradoPor: 'Ana' } };
    sb.lidos = [planilha];
    const p = planejarProgramacaoSisgp([linha('8001')], ctx([{ updated_at: 'v-atual', ...planilha.dados }]));
    expect(p.pagosJaExistentes).toHaveLength(1);
    await aplicarProgramacaoSisgp(p, '2026-11-25T12:00:00Z', p.pagosJaExistentes);
    expect(sb.inserts).toHaveLength(0);
    const dados = sb.updates[0]!.dados.dados;
    expect(dados.sisgp).toMatchObject({ numeroTitulo: '8001' });
    expect(dados).toMatchObject({ status: 'pago', banco: 'Dinheiro', alteradoPor: 'Ana' });
    expect(dados.conciliadoCom).toBeUndefined();
    expect(dados.conciliadoPor).toBeUndefined();
  });
});
