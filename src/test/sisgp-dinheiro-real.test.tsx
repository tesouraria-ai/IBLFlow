import { describe, it, expect, vi, beforeEach } from 'vitest';

// Banco simulado com o limite real do Supabase: no máximo 1.000 linhas por consulta (range).
const sb = vi.hoisted(() => ({ rows: [] as any[], ranges: [] as [number, number][] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => {
      const q: any = {};
      for (const m of ['select', 'like', 'eq', 'gte', 'lte', 'order', 'not', 'in']) q[m] = () => q;
      q.range = (de: number, ate: number) => { q.de = de; q.ate = ate; sb.ranges.push([de, ate]); return q; };
      q.limit = (n: number) => { q.de = 0; q.ate = n - 1; sb.ranges.push([0, n - 1]); return q; }; q.gt = (_c: string, v: string) => { q.ultimo = v; return q; };
      q.then = (ok: any, ko?: any) => {
        const max = 1000;
        const de = q.de ?? 0; const ate = Math.min(q.ate ?? max - 1, de + max - 1);
        return Promise.resolve({ data: [...sb.rows].filter((r: any) => q.ultimo === undefined || String(r.id) > String(q.ultimo)).sort((x: any, y: any) => String(x.id) < String(y.id) ? -1 : String(x.id) > String(y.id) ? 1 : 0).slice(de, ate + 1), error: null }).then(ok, ko);
      };
      return q;
    },
  },
}));

import { carregarDinheiroSisgp, carregarMovimentosSisgp, montarContextoSisgp } from '@/lib/sisgp-gravacao';
import { INICIO_SISGP_PADRAO, planejarProgramacaoSisgp, somaDosBaldes, type LinhaSisgp } from '@/lib/sisgp';

beforeEach(() => { sb.rows = []; sb.ranges = []; });

const PLANOS = [{ nome: 'Energia', categoria: 'CAT' }, { nome: 'Publicidade e Propaganda (Marketing)', categoria: 'MKT' }];
const BANCOS = [{ nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia' }];
const PERIODO = { inicio: '2026-11-01', fim: '2026-11-15' };
const ctx = (movimentos: any[]) => montarContextoSisgp({
  bancos: BANCOS as any, planos: PLANOS, catalogos: { contaPrincipal: {}, deParaNatureza: {}, escolhas: {}, escolhasBanco: {} }, movimentos, inicio: INICIO_SISGP_PADRAO, pagosDinheiro: PERIODO,
});

/** Baixa pela LOJA no SISGP (linha do arquivo). */
const loja = (numero: string, valorBaixa: number, dataBaixa: string, extra: Partial<LinhaSisgp> = {}): LinhaSisgp => ({
  empresa: 'RA', linha: 2, numeroTitulo: numero, status: 'PAGO', vencimento: '2026-11-05', valor: valorBaixa, natureza: 'Energia',
  descricao: `4288 - ENERGIA EQUATORIAL - NF:${numero} - Parcela 1/1`, codigoFornecedor: '4288', emitente: 'Filial - Açailândia', dataLancamento: '2026-11-01',
  centroCusto: '', bancoOrigem: '', dataBaixa, usuario: 'LOJA', valorBaixa, ...extra,
});

/** Despesa do Dinheiro exatamente como vem do banco (sem o campo item, como no exemplo real). */
const despesaDinheiro = (id: string, valor: number, dataPagamento: string, extra: Record<string, unknown> = {}) => {
  const dados = {
    banco: 'Dinheiro', status: 'conciliado', conciliadoCom: 'MANUAL-1794853654496', conciliacaoManual: true, formaPagamento: 'Despesas de Lojas',
    valor, dataPagamento, empresaNome: 'RA', filial: 'Filial - Açailândia', classificacao: 'DESPESAS TRIBUTÁRIAS', origem: 'manual', id, lote: 'IMPORT-PLANILHA-1794853623795', ...extra,
  };
  return { updated_at: 'v1', dados, ...dados };
};

describe('busca das baixas LOJA nas despesas do Dinheiro (fixtures reais)', () => {
  it('casa por empresa, valor (±0,01) e data (±1 dia), qualquer status e formaPagamento ("Despesas de Lojas" ou vazio)', () => {
    const movs = [
      despesaDinheiro('PLAN-DESPESAS_DE_LOJA_01_A_15-11-2025-Planilha1-L77', 1947, '2026-11-10'),
      despesaDinheiro('PLAN-DESPESAS_DE_LOJA_01_A_15-11-2025-Planilha1-L78', 250.5, '2026-11-12', { status: 'pendente', formaPagamento: '' }),
      despesaDinheiro('PLAN-DESPESAS_DE_LOJA_01_A_15-11-2025-Planilha1-L79', 99, '2026-11-13', { status: 'pago' }),
    ];
    const p = planejarProgramacaoSisgp([loja('9001', 1947, '2026-11-10'), loja('9002', 250.5, '2026-11-12'), loja('9003', 99, '2026-11-13')], ctx(movs));
    expect(p.criar).toHaveLength(0);
    expect(p.pagosJaExistentes.map(x => x.existenteId).sort()).toEqual(movs.map(m => m.id).sort());
    expect(p.porEmpresa.RA).toMatchObject({ pagosDinheiroExistentes: 3, criar: 0 });
    expect(p.dinheiro).toMatchObject({ lidos: { RA: 3 }, casados: { RA: 3 } });
  });

  it('ignora receitas e transferências do Dinheiro (sentido pela classificação, não pela forma de pagamento)', () => {
    const movs = [
      despesaDinheiro('PLAN-REC-1', 1947, '2026-11-10', { classificacao: 'RECEITAS', formaPagamento: 'Despesas de Lojas' }),
      despesaDinheiro('PLAN-TRF-1', 250.5, '2026-11-12', { classificacao: 'REPASSES ( D )' }),
    ];
    const p = planejarProgramacaoSisgp([loja('9001', 1947, '2026-11-10'), loja('9002', 250.5, '2026-11-12')], ctx(movs));
    expect(p.pagosJaExistentes).toHaveLength(0);
    expect(p.criar).toHaveLength(2);
    expect(p.dinheiro.lidos).toEqual({});
  });

  it('cada lançamento do app casa com no máximo um título', () => {
    const movs = [despesaDinheiro('PLAN-UNICO', 1947, '2026-11-10')];
    const p = planejarProgramacaoSisgp([loja('9001', 1947, '2026-11-10'), loja('9004', 1947, '2026-11-10')], ctx(movs));
    expect(p.pagosJaExistentes.map(x => x.existenteId)).toEqual(['PLAN-UNICO']);
    expect(p.criar.map(i => i.numeroTitulo)).toEqual(['9004']);
    expect(somaDosBaldes(p.porEmpresa.RA!)).toBe(p.porEmpresa.RA!.lidas);
  });
});

describe('leitura completa do Dinheiro (sem corte de 1.000 linhas)', () => {
  it('carrega as 2.500 despesas do Dinheiro em páginas, sem perder linhas', async () => {
    // Linhas como o alias do select devolve (campos achatados).
    sb.rows = Array.from({ length: 2500 }, (_, i) => ({ id: `PLAN-${i}`, updated_at: 'v1', banco: 'Dinheiro', valor: String(10 + i), dataPagamento: '2026-11-10', empresaNome: 'RA' }));
    const lidos = await carregarDinheiroSisgp('2026-11-01', '2026-11-15');
    expect(lidos).toHaveLength(2500);
    expect(new Set(lidos.map(x => x.id)).size).toBe(2500);
    // Paginação por chave: cada página pede até 1.000 linhas com id maior que a última lida (3 páginas para 2.500).
    expect(sb.ranges).toEqual([[0, 999], [0, 999], [0, 999]]);
    expect(lidos[0]).toMatchObject({ id: 'PLAN-0', banco: 'Dinheiro' });
  });

  it('a programação SISGP existente é lida em páginas até o fim (1.500 linhas = 2 páginas)', async () => {
    sb.rows = Array.from({ length: 1500 }, (_, i) => ({ id: `sisgp-ra-${i}`, updated_at: 'v1', dados: { empresaNome: 'RA' } }));
    const movs = await carregarMovimentosSisgp();
    expect(movs).toHaveLength(1500);
    expect(sb.ranges.slice(0, 2)).toEqual([[0, 999], [0, 999]]);
  });
});

describe('DENISE (frota): sempre ignorada', () => {
  it('PAGO DENISE com PERMUTA na descrição: não cria, não gera pendência; conta em ignorados (frota)', () => {
    const p = planejarProgramacaoSisgp([loja('9100', 500, '2026-11-10', { usuario: 'DENISE', descricao: '4300 - FROTA - PERMUTA ref. veículo', natureza: '' })], ctx([]));
    expect(p.criar).toHaveLength(0);
    expect(p.pendencias).toHaveLength(0);
    expect(p.porEmpresa.RA).toMatchObject({ ignoradosFrota: 1 });
    expect(somaDosBaldes(p.porEmpresa.RA!)).toBe(1);
  });
});
