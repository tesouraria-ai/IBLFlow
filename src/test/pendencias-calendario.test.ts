import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { pendenciasCalendario } from '@/lib/pendencias-calendario';
import { calendarioDoResumo, resumirMes } from '@/lib/resumo-mes';
import { ultimoDiaConciliado } from '@/lib/calendar-utils';
import { definirEmpresasLiberadas } from '@/lib/utils';

// Lançamentos sintéticos. Hoje = 12/11/2026. O Calendário usa a data de pagamento (criterio e referência "pagamento").
const HOJE = '2026-11-12';
let seq = 0;
const mov = (c: Record<string, unknown>) => ({
  id: `m${++seq}`, empresaNome: 'LA', filial: 'Filial - Teste', banco: 'BB teste', classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia',
  formaPagamento: 'Boleto', item: 'teste', valor: 100, origem: 'manual', status: 'pendente', dataVencimento: '2026-11-03', dataPagamento: '', competencia: '2026-11', ...c,
});
const resumo = (movs: any[]) => resumirMes(movs, '2026-11', 'pagamento', 'pagamento');
const pend = (movs: any[], cadastro: string[] = []) => pendenciasCalendario(resumo(movs), HOJE, cadastro);

beforeEach(() => { seq = 0; vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-12T12:00:00')); });
afterEach(() => { definirEmpresasLiberadas(null); vi.useRealTimers(); });

describe('aviso "pendência(s) de conciliação" do Calendário', () => {
  it('despesa vencida sem data de pagamento (em aberto) não conta', () => {
    expect(pend([mov({ dataVencimento: '2026-11-02' })])).toEqual([]);
  });
  it('despesa paga sem conciliação conta, a partir da data de pagamento', () => {
    expect(pend([mov({ dataVencimento: '2026-11-01', dataPagamento: '2026-11-05' })])).toEqual([{ empresa: 'LA', desde: '2026-11-05', quantidade: 1 }]);
  });
  it('receita paga sem conciliação conta', () => {
    expect(pend([mov({ classificacao: 'RECEITAS', formaPagamento: 'ENTRADA', dataPagamento: '2026-11-06' })])).toEqual([{ empresa: 'LA', desde: '2026-11-06', quantidade: 1 }]);
  });
  it('linha do extrato pendente conta', () => {
    expect(pend([mov({ origem: 'extrato', classificacao: '', formaPagamento: 'SAÍDA', dataPagamento: '2026-11-04', dataVencimento: '2026-11-04' })]))
      .toEqual([{ empresa: 'LA', desde: '2026-11-04', quantidade: 1 }]);
  });
  it('cancelada não conta (paga ou não)', () => {
    expect(pend([mov({ situacaoPagamento: 'cancelada', dataPagamento: '2026-11-05' }), mov({ situacaoPagamento: 'cancelada' })])).toEqual([]);
  });
  it('conciliado não conta; pagamento depois de hoje não conta', () => {
    expect(pend([mov({ dataPagamento: '2026-11-05', status: 'conciliado' }), mov({ dataPagamento: '2026-11-20' })])).toEqual([]);
  });
  it('"a partir de" = menor data de pagamento das pendências (o vencimento de um em aberto não entra)', () => {
    const r = pend([mov({ dataVencimento: '2026-11-01' }), mov({ dataPagamento: '2026-11-09' }), mov({ dataPagamento: '2026-11-07' })]);
    expect(r).toEqual([{ empresa: 'LA', desde: '2026-11-07', quantidade: 2 }]);
  });
  it('"RA" e "RA TELECOM" somam juntas, com o nome do cadastro', () => {
    const movs = [mov({ empresaNome: 'RA', dataPagamento: '2026-11-08' }), mov({ empresaNome: 'RA TELECOM', dataPagamento: '2026-11-03' }), mov({ empresaNome: 'LA', dataPagamento: '2026-11-10' })];
    expect(pend(movs, ['LA', 'RA TELECOM'])).toEqual([{ empresa: 'LA', desde: '2026-11-10', quantidade: 1 }, { empresa: 'RA TELECOM', desde: '2026-11-03', quantidade: 2 }]);
    expect(pend(movs).map(p => [p.empresa, p.quantidade])).toEqual([['LA', 1], ['RA', 2]]); // sem cadastro: um nome do resumo
  });
  it('analista: só empresas autorizadas', () => {
    definirEmpresasLiberadas(['LA']);
    expect(pend([mov({ empresaNome: 'RA', dataPagamento: '2026-11-08' }), mov({ dataPagamento: '2026-11-09' })]).map(p => p.empresa)).toEqual(['LA']);
  });
});

describe('"Conciliação em dia até" segue a mesma regra', () => {
  const emDia = (movs: any[]) => ultimoDiaConciliado(calendarioDoResumo(resumo(movs), 2026, 11, { soPagos: true }));
  it('em aberto vencido não interrompe; pago sem conciliação interrompe; cancelada não interrompe', () => {
    const base = [mov({ dataPagamento: '2026-11-02', status: 'conciliado' }), mov({ dataPagamento: '2026-11-06', status: 'conciliado' })];
    expect(emDia(base)).toBe(6);
    expect(emDia([...base, mov({ dataVencimento: '2026-11-04' })])).toBe(6);                                       // em aberto
    expect(emDia([...base, mov({ dataPagamento: '2026-11-04', situacaoPagamento: 'cancelada' })])).toBe(6);       // cancelada
    expect(emDia([...base, mov({ dataPagamento: '2026-11-04' })])).toBe(2);                                       // pago sem conciliação
    expect(emDia([...base, mov({ origem: 'extrato', classificacao: '', dataPagamento: '2026-11-04' })])).toBe(2); // extrato pendente
  });
  it('o primeiro dia pendente do "em dia" é o "a partir de" do aviso', () => {
    const movs = [mov({ dataPagamento: '2026-11-02', status: 'conciliado' }), mov({ dataPagamento: '2026-11-05' }), mov({ dataVencimento: '2026-11-03' })];
    expect(emDia(movs)).toBe(2);
    expect(pend(movs)[0]!.desde).toBe('2026-11-05');
  });
});
