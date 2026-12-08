import { describe, it, expect } from 'vitest';
import { calcularCalendario, conferirComPlanilha, dataDeReferencia, filtroConta, resumoDiario } from '@/lib/calendar-utils';
import { lerReferencia } from '@/components/conferencia-planilha';
import type { Movimento } from '@/lib/types';

// Caso real: AÇAILÂNDIA / 21754-9, 02/01/2026.
// Planilha (por data de pagamento): entradas 643.876,73 e saídas 526.675,54.
// Pela data de lançamento o app mostrava saídas 526.611,80 (63,74 a menos).
const CONTA = 'AÇAILÂNDIA / 21754-9';
const mov = (id: string, valor: number, dataLancamento: string, dataPagamento: string, classificacao = 'OUTRAS DESPESAS OPERACIONAIS'): Movimento => ({
  id, valor, dataLancamento, dataVencimento: dataLancamento, dataPagamento, classificacao, banco: CONTA, empresaNome: 'RA',
  planoContas: '', item: id, formaPagamento: '', centroCusto: '', filial: 'Filial - Açailândia', status: 'pendente',
});

// Os 12 lançamentos reais que trocam de dia (ids do banco).
const SAEM_DO_DIA_2 = [ // lançados em 02/01, pagos em 08/01 (total 10.168,21)
  mov('mvvm73ms1uzjvhp', 2903.21, '2026-01-02', '2026-01-08'), mov('mvvm73ms8s8yc14', 1914.95, '2026-01-02', '2026-01-08'),
  mov('mvvm73msjpmxddh', 134.04, '2026-01-02', '2026-01-08'), mov('mvvm73msl3n3ov4', 1200, '2026-01-02', '2026-01-08'),
  mov('mvvm73msto9o64h', 986.24, '2026-01-02', '2026-01-08'), mov('mvvm73mty1z0xao', 3029.77, '2026-01-02', '2026-01-08'),
];
const ENTRAM_NO_DIA_2 = [ // lançados em dezembro, pagos em 02/01 (total 10.231,95)
  mov('mvvm73g8chfabge', 95, '2025-12-22', '2026-01-02'), mov('mvvm73g8ghkvfsl', 172.44, '2025-12-18', '2026-01-02'),
  mov('mvvm73g9bw7g0kj', 8250.58, '2025-12-31', '2026-01-02'), mov('mvvm73g9e7v89zy', 868.07, '2025-12-30', '2026-01-02'),
  mov('mvvm73g9pj2cwib', 623.86, '2025-12-26', '2026-01-02'), mov('mvvm73ga9bqpmhb', 222, '2025-12-31', '2026-01-02'),
];
// Restante do dia 2 resumido em dois lançamentos (lançados e pagos em 02/01).
const BASE = [
  mov('base-entradas', 643876.73, '2026-01-02', '2026-01-02', 'RECEITAS'),
  mov('base-saidas', 516443.59, '2026-01-02', '2026-01-02'),
];
const MOVIMENTOS = [...SAEM_DO_DIA_2, ...ENTRAM_NO_DIA_2, ...BASE];
const JANEIRO = { dataInicial: '2026-01-01', dataFinal: '2026-01-31', filtro: filtroConta(CONTA) };
const PLANILHA_DIA_2 = [{ data: '2026-01-02', entradas: 643876.73, saidas: 526675.54 }];

describe('calendário x planilha (Açailândia, janeiro/2026)', () => {
  it('pela data de pagamento, o dia 2 bate com a planilha', () => {
    const { dias } = resumoDiario(MOVIMENTOS, { ...JANEIRO, saldoInicial: 0, referencia: 'pagamento' });
    expect(dias[1]).toMatchObject({ entradas: 643876.73, saidas: 526675.54, resultado: 117201.19 });
    const dia2 = conferirComPlanilha(dias, PLANILHA_DIA_2).find(d => d.data === '2026-01-02')!;
    expect(dia2.ok).toBe(true);
  });

  it('pela data de lançamento aparece a diferença de 63,74 nas saídas', () => {
    const { dias } = resumoDiario(MOVIMENTOS, { ...JANEIRO, saldoInicial: 0, referencia: 'lancamento' });
    expect(dias[1].saidas).toBe(526611.8);
    const dia2 = conferirComPlanilha(dias, PLANILHA_DIA_2).find(d => d.data === '2026-01-02')!;
    expect(dia2.ok).toBe(false);
    expect(dia2.diferencas.saidas).toBe(-63.74);
  });

  it('o acumulado parte do saldo inicial da conta somado aos meses anteriores', () => {
    const anteriores = [mov('dez-receita', 5000, '2025-12-10', '2025-12-10', 'RECEITAS'), mov('dez-despesa', 1200, '2025-12-15', '2025-12-15')];
    const { saldoAbertura, dias } = resumoDiario([...MOVIMENTOS, ...anteriores], { ...JANEIRO, saldoInicial: 338601.29, referencia: 'pagamento' });
    expect(saldoAbertura).toBe(338601.29 + 5000 - 1200);
    expect(dias[0].acumulado).toBe(saldoAbertura); // dia 1 sem movimento
    expect(dias[1].acumulado).toBe(Math.round((saldoAbertura + 117201.19) * 100) / 100);
    // Os pagos em 08/01 entram no dia 8 e o acumulado segue somando dia a dia.
    expect(dias[7].saidas).toBe(10168.21);
    expect(dias[7].acumulado).toBe(Math.round((dias[6].acumulado - 10168.21) * 100) / 100);
  });

  it('calendário usa a mesma regra e o mesmo acumulado', () => {
    const cal = calcularCalendario(MOVIMENTOS, 2026, 1, 1000, CONTA, 'Todas', 'Todas', 'pagamento');
    expect(cal[1]).toMatchObject({ entradas: 643876.73, saidas: 526675.54, saldoAcumulado: 1000 + 117201.19 });
  });

  it('sem data de pagamento usa o vencimento', () => {
    expect(dataDeReferencia({ dataLancamento: '2026-01-02', dataVencimento: '2026-01-05', dataPagamento: '' })).toBe('2026-01-05');
    expect(dataDeReferencia({ dataLancamento: '2026-01-02', dataVencimento: '2026-01-05', dataPagamento: '2026-01-04' })).toBe('2026-01-04');
    expect(dataDeReferencia({ dataLancamento: '2026-01-02', dataPagamento: '2026-01-04' }, 'lancamento')).toBe('2026-01-02');
  });

  it('lê a planilha de referência (datas e valores em formato brasileiro)', () => {
    const ref = lerReferencia([
      { Data: '02/01/2026', Entradas: 'R$ 643.876,73', 'Saídas': '526.675,54', 'Resultado do dia': '117.201,19', Acumulado: '(1.000,50)' },
      { Data: 46025, Entradas: 10, 'Saídas': '', 'Resultado do dia': '-5,5', Acumulado: '' },
      { Data: 'Total', Entradas: '1' },
    ]);
    expect(ref).toEqual([
      { data: '2026-01-02', entradas: 643876.73, saidas: 526675.54, resultado: 117201.19, acumulado: -1000.5 },
      { data: '2026-01-03', entradas: 10, saidas: undefined, resultado: -5.5, acumulado: undefined },
    ]);
  });
});
