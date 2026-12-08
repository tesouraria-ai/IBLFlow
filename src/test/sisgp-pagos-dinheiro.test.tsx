import { describe, it, expect, vi, beforeEach } from 'vitest';

// Banco simulado (só para a gravação e o vínculo): inserts e updates com as condições eq. Versão atual = 'v-atual'.
const sb = vi.hoisted(() => ({ inserts: [] as any[], updates: [] as any[], versaoAtual: 'v-atual', lidos: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      select: () => {
        const q: any = { cond: {} as Record<string, unknown> };
        q.eq = (c: string, v: unknown) => { q.cond[c] = v; return q; };
        q.then = (ok: any, ko?: any) => Promise.resolve({ data: sb.lidos.filter(r => r.id === q.cond.id), error: null }).then(ok, ko);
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
    }),
  },
}));

import { aplicarProgramacaoSisgp, montarContextoSisgp } from '@/lib/sisgp-gravacao';
import {
  dadosDoItemSisgp, idSisgp, INICIO_SISGP_PADRAO, planejarProgramacaoSisgp, somaDosBaldes, type ContextoSisgp, type LinhaSisgp,
} from '@/lib/sisgp';

beforeEach(() => { sb.inserts = []; sb.updates = []; sb.versaoAtual = 'v-atual'; sb.lidos = []; });

const PLANOS = [{ nome: 'Energia', categoria: 'DESPESAS C/ IMÓVEIS' }];
const BANCOS = [{ nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia' }];
const PERIODO = { inicio: '2026-11-01', fim: '2026-11-30' };
const ctx = (movimentos: any[] = [], pagosDinheiro: { inicio: string; fim: string } | null = PERIODO): ContextoSisgp => montarContextoSisgp({
  bancos: BANCOS as any, planos: PLANOS, catalogos: { contaPrincipal: {}, deParaNatureza: {}, escolhas: {}, escolhasBanco: {} }, movimentos, inicio: INICIO_SISGP_PADRAO, pagosDinheiro,
});

const linha = (numero: string, extra: Partial<LinhaSisgp> = {}): LinhaSisgp => ({
  empresa: 'RA', linha: Number(numero) % 1000, numeroTitulo: numero, status: 'PAGO', vencimento: '2026-11-10', valor: 500, natureza: 'Energia',
  descricao: `4288 - ENERGIA EQUATORIAL - NF:${numero} - Parcela 1/1`, codigoFornecedor: '4288', emitente: 'Filial - Açailândia', dataLancamento: '2026-11-01',
  centroCusto: '', bancoOrigem: '', dataBaixa: '2026-11-20', usuario: 'LOJA', valorBaixa: 480, ...extra,
});

/** Lançamento do app como o carregamento entrega (campos no nível de cima). */
const app = (id: string, extra: Record<string, unknown>) => ({
  id, updated_at: 'v-atual', empresaNome: 'RA', item: '4288 - ENERGIA EQUATORIAL - PLANILHA', planoContas: 'Energia', valor: 480,
  dataVencimento: '2026-11-10', competencia: '2026-11', filial: 'Filial - Açailândia', status: 'pendente', dataPagamento: '', alteradoPor: 'SISGP', ...extra,
});
const abertoSisgp = (numero: string) => app(idSisgp('RA', numero), { item: `4288 - ENERGIA EQUATORIAL - NF:${numero} - Parcela 1/1`, valor: 500, updated_at: 'v-atual', banco: 'AÇAILÂNDIA / 21754-9' });

describe('baixa pela LOJA: despesa paga no Dinheiro', () => {
  it('PAGO LOJA novo: criado pago no Dinheiro com a data e o valor da baixa; valor original guardado', () => {
    const p = planejarProgramacaoSisgp([linha('8001')], ctx());
    expect(p.criar).toHaveLength(1);
    const item = p.criar[0]!;
    expect(item).toMatchObject({ id: 'sisgp-ra-8001', banco: 'Dinheiro', valor: 480, pagoDinheiro: { dataPagamento: '2026-11-20', valorBaixa: 480, valorOriginal: 500, usuario: 'LOJA' } });
    expect(item.motivoConfianca).toContain('difere do valor original');
    expect(p.porEmpresa.RA).toMatchObject({ criar: 1, pagosDinheiroCriar: 1 });
    const dados = dadosDoItemSisgp(item, '2026-11-25T12:00:00Z') as any;
    expect(dados).toMatchObject({ status: 'conciliado', conciliadoCom: 'SISGP-CAIXA-8001', conciliadoPor: 'SISGP', conciliacaoManual: true, conciliadoEm: '2026-11-20T12:00:00.000Z', dataPagamento: '2026-11-20', banco: 'Dinheiro', valor: 480, valorOriginal: 500, formaPagamento: 'Dinheiro' });
  });

  it('PAGO LOJA igual a um lançamento já existente no Dinheiro (planilha): não cria, aparece como já existente', () => {
    const planilha = app('PLAN-77', { banco: 'Dinheiro', dataPagamento: '2026-11-21', valor: 480, status: 'pago' });
    const p = planejarProgramacaoSisgp([linha('8001')], ctx([planilha]));
    expect(p.criar).toHaveLength(0);
    expect(p.pagosJaExistentes).toEqual([expect.objectContaining({ existenteId: 'PLAN-77', numeroTitulo: '8001', valor: 480 })]);
    expect(p.porEmpresa.RA).toMatchObject({ pagosDinheiroExistentes: 1, criar: 0 });
  });

  it('outro valor ou data a mais de 1 dia não é o mesmo pagamento: cria', () => {
    const outraData = app('PLAN-78', { banco: 'Dinheiro', dataPagamento: '2026-11-23', valor: 480, status: 'pago' });
    const outroValor = app('PLAN-79', { banco: 'Dinheiro', dataPagamento: '2026-11-20', valor: 481, status: 'pago' });
    const p = planejarProgramacaoSisgp([linha('8001')], ctx([outraData, outroValor]));
    expect(p.criar).toHaveLength(1);
    expect(p.pagosJaExistentes).toHaveLength(0);
  });
});

describe('quem deu a baixa no SISGP', () => {
  it('TESOURARIA com programação em aberto: marca como pago (aguardando extrato), sem conciliar', () => {
    const p = planejarProgramacaoSisgp([linha('8002', { usuario: 'TESOURARIA', status: 'PAGO', dataBaixa: '2026-12-10', valorBaixa: 480 })], ctx([abertoSisgp('8002')]));
    expect(p.criar).toHaveLength(0);
    expect(p.atualizar).toHaveLength(0);
    expect(p.pagar).toHaveLength(1);
    expect(p.pagar[0]).toMatchObject({ dataPagamento: '2026-12-10', valorBaixa: 480 });
  });

  it('outro usuário (não DENISE): não cria, pendência para conferir se foi dinheiro', () => {
    const p = planejarProgramacaoSisgp([linha('8003', { usuario: 'COORDENADORA' })], ctx());
    expect(p.criar).toHaveLength(0);
    expect(p.pendencias.map(x => x.motivo).join(' ')).toContain('baixa por COORDENADORA — conferir se foi dinheiro');
  });

  it('com a opção desligada, PAGO continua como antes (balde pagos, sem criar)', () => {
    const p = planejarProgramacaoSisgp([linha('8004')], ctx([], null));
    expect(p.criar).toHaveLength(0);
    expect(p.porEmpresa.RA).toMatchObject({ pagos: 1, pagosDinheiroPendencia: 0 });
  });

  it('baixa fora do período escolhido: não é trazida (balde pagos)', () => {
    const p = planejarProgramacaoSisgp([linha('8005', { dataBaixa: '2026-10-05' })], ctx());
    expect(p.criar).toHaveLength(0);
    expect(p.porEmpresa.RA).toMatchObject({ pagos: 1 });
  });
});

describe('título em aberto que veio PAGO pela LOJA: atualiza o mesmo id', () => {
  it('programação em aberto, sem baixa do analista: atualiza para pago no Dinheiro (mesmo id, sem duplicar)', async () => {
    const p = planejarProgramacaoSisgp([linha('8006')], ctx([abertoSisgp('8006')]));
    expect(p.criar).toHaveLength(0);
    expect(p.atualizar).toHaveLength(1);
    expect(p.atualizar[0]).toMatchObject({ id: 'sisgp-ra-8006', item: { banco: 'Dinheiro', valor: 480, pagoDinheiro: { dataPagamento: '2026-11-20' } } });
    await aplicarProgramacaoSisgp(p, '2026-11-25T12:00:00Z');
    expect(sb.inserts).toHaveLength(0);
    expect(sb.updates[0]!.condicoes.id).toBe('sisgp-ra-8006');
    expect(sb.updates[0]!.dados.dados).toMatchObject({ status: 'conciliado', conciliadoCom: 'SISGP-CAIXA-8006', conciliadoPor: 'SISGP', dataPagamento: '2026-11-20', banco: 'Dinheiro' });
  });

  it('se o analista já deu baixa por outro banco: não altera, pendência "baixa diferente no SISGP"', () => {
    const baixado = app(idSisgp('RA', '8007'), { updated_at: 'v-atual', status: 'pago', dataPagamento: '2026-11-15', banco: 'NOVO REP. / 37212-9', valor: 500 });
    const p = planejarProgramacaoSisgp([linha('8007')], ctx([baixado]));
    expect(p.criar).toHaveLength(0);
    expect(p.atualizar).toHaveLength(0);
    expect(p.pendencias.map(x => x.motivo).join(' ')).toContain('baixa diferente no SISGP');
  });
});

describe('reimportar e vincular', () => {
  it('reimportar o mesmo arquivo: nada novo (o criado já está no app)', () => {
    const lin = [linha('8001'), linha('8008', { usuario: 'TESOURARIA' })];
    const primeiro = planejarProgramacaoSisgp(lin, ctx());
    const criado = primeiro.criar[0]!;
    const noApp = app(criado.id, { ...(dadosDoItemSisgp(criado, '2026-11-25T12:00:00Z') as any), updated_at: 'v-atual' });
    const segundo = planejarProgramacaoSisgp(lin, ctx([noApp]));
    expect(segundo.criar).toHaveLength(0);
    expect(segundo.atualizar).toHaveLength(0);
    expect(segundo.porEmpresa.RA).toMatchObject({ semAlteracao: 1 });
  });

  it('vincular a baixa já existente grava dados.sisgp nesse lançamento (sem criar outro)', async () => {
    const planilha = app('PLAN-77', { banco: 'Dinheiro', dataPagamento: '2026-11-21', valor: 480, status: 'pago' });
    sb.lidos = [{ id: 'PLAN-77', updated_at: 'v-atual', dados: { banco: 'Dinheiro', dataPagamento: '2026-11-21', valor: 480, status: 'pago', item: 'PLANILHA' } }];
    const p = planejarProgramacaoSisgp([linha('8001')], ctx([planilha]));
    const r = await aplicarProgramacaoSisgp(p, '2026-11-25T12:00:00Z', p.pagosJaExistentes);
    expect(r).toMatchObject({ criadas: 0, vinculadas: 1 });
    expect(sb.updates[0]!.condicoes.id).toBe('PLAN-77');
    expect(sb.updates[0]!.dados.dados.sisgp).toMatchObject({ numeroTitulo: '8001' });
    expect(sb.updates[0]!.dados.dados).toMatchObject({ valor: 480, banco: 'Dinheiro', status: 'pago', item: 'PLANILHA' });
  });
});

describe('prévia: a soma dos baldes fecha com as linhas lidas', () => {
  it('mistura de linhas de baixa pela LOJA, tesouraria, outro usuário, período, programação e canceladas', () => {
    const p = planejarProgramacaoSisgp([
      linha('8001'),
      linha('8002', { usuario: 'TESOURARIA' }),
      linha('8003', { usuario: 'DENISE' }),
      linha('8005', { dataBaixa: '2026-10-05' }),
      linha('8009', { status: 'PENDENTE', usuario: '', dataBaixa: '', valorBaixa: null, vencimento: '2026-12-10' }),
      linha('8010', { status: 'CANCELADO', usuario: '', dataBaixa: '', valorBaixa: null }),
      linha('8011', { status: 'VAZIA', numeroTitulo: '', descricao: '' }),
      linha('8012', { valorBaixa: 480 }),
    ], ctx([app('PLAN-77', { banco: 'Dinheiro', dataPagamento: '2026-11-27', valor: 480, status: 'pago', item: '4288 - ENERGIA EQUATORIAL - NF:8012 - Parcela 1/1' })]));
    const r = p.porEmpresa.RA!;
    expect(r.lidas).toBe(8);
    expect(somaDosBaldes(r)).toBe(r.lidas);
    // Tesouraria sem programação no app: com vencimento antes de 2026-12-01 não é criada (antes do início), nem contada como tesouraria.
    expect(r).toMatchObject({ pagosDinheiroExistentes: 1, pagosDinheiroPendencia: 0, pagosTesouraria: 0, pagos: 1, criar: 2, ignoradosFrota: 1 });
  });
});

describe('casamento com despesas do Dinheiro (planilha): sem filial nem código, um lançamento por título', () => {
  it('baixa LOJA igual a uma despesa PLAN- do Dinheiro (mesma empresa, valor e data ±1, outra filial/descrição): já existe, não cria', () => {
    const plan = app('PLAN-DESPESAS_0001', { banco: 'Dinheiro', dataPagamento: '2026-11-21', valor: 480, filial: '', item: 'ENERGIA PAGA CAIXA', status: 'pago' });
    const p = planejarProgramacaoSisgp([linha('8101')], ctx([plan]));
    expect(p.criar).toHaveLength(0);
    expect(p.pagosJaExistentes).toEqual([expect.objectContaining({ existenteId: 'PLAN-DESPESAS_0001' })]);
    expect(p.porEmpresa.RA).toMatchObject({ pagosDinheiroExistentes: 1 });
  });

  it('cada lançamento do app casa com no máximo um título', () => {
    const plan = app('PLAN-DESPESAS_0002', { banco: 'Dinheiro', dataPagamento: '2026-11-20', valor: 480, item: 'CAIXA', status: 'pago' });
    const p = planejarProgramacaoSisgp([linha('8102'), linha('8103')], ctx([plan]));
    expect(p.pagosJaExistentes.map(x => x.existenteId)).toEqual(['PLAN-DESPESAS_0002']);
    expect(p.criar.map(i => i.numeroTitulo)).toEqual(['8103']);
  });

  it('despesa de outra empresa ou receita não casa', () => {
    const outra = app('PLAN-9', { empresaNome: 'LA', banco: 'Dinheiro', dataPagamento: '2026-11-20', valor: 480, status: 'pago' });
    const receita = app('PLAN-10', { banco: 'Dinheiro', dataPagamento: '2026-11-20', valor: 480, status: 'pago', classificacao: 'RECEITAS', origem: 'extrato', formaPagamento: 'ENTRADA' });
    const p = planejarProgramacaoSisgp([linha('8104')], ctx([outra, receita]));
    expect(p.criar).toHaveLength(1);
  });
});

describe('permuta paga: baixa em dinheiro com o plano de marketing', () => {
  const PLANOS_P = [{ nome: 'Publicidade e Propaganda (Marketing)', categoria: 'MKT' }];
  const ctxP = (movimentos: any[] = []) => montarContextoSisgp({
    bancos: BANCOS as any, planos: PLANOS_P, catalogos: { contaPrincipal: {}, deParaNatureza: {}, escolhas: {}, escolhasBanco: {} }, movimentos, inicio: INICIO_SISGP_PADRAO, pagosDinheiro: PERIODO,
  });
  it('PAGO TESOURARIA com PERMUTA na descrição: criada paga no Dinheiro, plano Publicidade e Propaganda (Marketing)', () => {
    const l = linha('8201', { usuario: 'TESOURARIA', descricao: '4300 - JOAO BARBOSA COSTA - Permuta aprovada ref. anúncio', codigoFornecedor: '4300', natureza: '', valorBaixa: 300, valor: 300 });
    const p = planejarProgramacaoSisgp([l], ctxP());
    expect(p.criar).toHaveLength(1);
    expect(p.criar[0]).toMatchObject({ plano: 'Publicidade e Propaganda (Marketing)', banco: 'Dinheiro', valor: 300,
      pagoDinheiro: { dataPagamento: '2026-11-20', valorBaixa: 300, usuario: 'TESOURARIA' } });
    expect(p.pendencias).toHaveLength(0);
  });
});

describe('PAGO pela TESOURARIA sem programação SISGP no app: cria já pago', () => {
  it('cria já pago, aguardando extrato (vencimento a partir de 2026-12-01), sem pendência', () => {
    const p = planejarProgramacaoSisgp([linha('8301', { usuario: 'TESOURARIA', status: 'PAGO', vencimento: '2026-12-10', dataBaixa: '2026-12-10', valorBaixa: 300 })], ctx());
    expect(p.criar).toHaveLength(1);
    expect(p.criar[0]!.pagoSisgp).toMatchObject({ dataPagamento: '2026-12-10', valorBaixa: 300 });
    expect(p.pendencias).toHaveLength(0);
    expect(somaDosBaldes(p.porEmpresa.RA!)).toBe(p.porEmpresa.RA!.lidas);
  });
});
