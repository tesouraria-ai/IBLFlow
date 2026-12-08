import { describe, it, expect } from 'vitest';
import { CAMPOS, conferirPorBancoMes, converterPlanilha, converterValor, criarCasadorDeBancos } from '@/lib/importacao-planilha';
import { resumoDiario } from '@/lib/calendar-utils';
import { agregar, saldoAntesDe } from '@/lib/periodo';
import { calcularComparativo } from '@/lib/comparativo';
import { saldoAtualCalculado, valorLancamento } from '@/lib/utils';
import type { ContaBancaria } from '@/lib/types';

const CONTA = 'AÇAILÂNDIA / 21754-9';
const BANCOS: ContaBancaria[] = [{ id: 13, nome: CONTA, empresaNome: 'RA', saldoInicial: 0 }];

describe('conversor de valor mantém o sinal', () => {
  it.each([
    [-0.01, -0.01], ['-0,01', -0.01], ['R$ -0,01', -0.01], ['-R$ 0,01', -0.01], ['0,01-', -0.01], ['(0,01)', -0.01], ['R$ (0,01)', -0.01],
    ['−0,01', -0.01], ['–1.234,56', -1234.56], ['-1.234,56', -1234.56], ['(1,234.56)', -1234.56], ['1.234,56', 1234.56], [0.01, 0.01], ['R$ 145,24', 145.24],
  ])('%j → %d', (entrada, esperado) => {
    expect(converterValor(entrada)).toBe(esperado);
  });
});

// Linha real da planilha RA de janeiro/2026: rateio de receita com valor -0,01.
const linhaAtex = (valor: unknown) => ({
  'Data De Vencimento': '28/01/2026', 'Classificação': 'RATEIOS (RECEITAS)', 'Plano de Contas': 'Rateio', Item: 'RATEIO ATEX LINK RESERVA ESCRITÓRIO UNIFICADO',
  'Forma de Pagamento': '', Banco: CONTA, Competencia: '01/2026', Filial: 'Filial - Abel Figueiredo', Valor: valor, 'Data do Pagamento': '28/01/2026', __LINHA: 2,
});
const importar = (valor: unknown) => converterPlanilha([{ nome: 'Jan', cabecalhos: Object.values(CAMPOS), linhas: [linhaAtex(valor)] }], { lote: 'L', casarBanco: criarCasadorDeBancos(BANCOS) });

describe('importação grava o valor com o sinal', () => {
  it('-0,01 (número do Excel ou texto) é gravado como -0,01, não 0,01', () => {
    for (const v of [-0.01, '-0,01', '(0,01)', '0,01-']) {
      const r = importar(v);
      expect(r.descartadas).toEqual([]);
      expect(r.convertidas[0].movimento).toMatchObject({ valor: -0.01, classificacao: 'REPASSES ( C )', banco: CONTA, filial: 'Filial - Abel Figueiredo', dataPagamento: '2026-01-28' });
    }
  });

  it('a conferência planilha × gravado soma com sinal', () => {
    const [g] = conferirPorBancoMes([{ banco: CONTA, competencia: '2026-01', valor: -0.01 }, { banco: CONTA, competencia: '2026-01', valor: 10 }], [{ banco: CONTA, competencia: '2026-01', valor: -0.01 }, { banco: CONTA, competencia: '2026-01', valor: 10 }]);
    expect(g.somaPlanilha).toBe(9.99);
    expect(g.somaGravada).toBe(9.99);
  });
});

describe('cálculos usam o valor com sinal', () => {
  const base = { banco: CONTA, empresaNome: 'RA', filial: 'Filial - Açailândia', item: '', planoContas: '', formaPagamento: '', centroCusto: '', status: 'pendente' as const };
  const movs = [
    { ...base, id: 'a', dataLancamento: '2026-01-28', dataVencimento: '2026-01-28', dataPagamento: '2026-01-28', classificacao: 'RECEITAS', valor: 100, competencia: '2026-01' },
    { ...importar(-0.01).convertidas[0].movimento, id: 'atex' },
    { ...base, id: 'b', dataLancamento: '2026-01-28', dataVencimento: '2026-01-28', dataPagamento: '2026-01-28', classificacao: 'CUSTOS TRABALHISTAS', valor: 30, competencia: '2026-01' },
    { ...base, id: 'c', dataLancamento: '2026-01-29', dataVencimento: '2026-01-29', dataPagamento: '2026-01-29', classificacao: 'CUSTOS TRABALHISTAS', valor: -5, competencia: '2026-01' }, // estorno de despesa
  ];

  it('receita de -0,01 reduz as entradas; despesa negativa reduz as saídas', () => {
    const r = resumoDiario(movs as any, { dataInicial: '2026-01-28', dataFinal: '2026-01-30', saldoInicial: 0 });
    expect(r.dias[0]).toMatchObject({ entradas: 99.99, saidas: 30, resultado: 69.99, acumulado: 69.99 });
    expect(r.dias[1]).toMatchObject({ entradas: 0, saidas: -5, resultado: 5, acumulado: 74.99 });
    expect(r.dias[2].acumulado).toBe(74.99);
  });

  it('saldo anterior (agregados), saldo conciliado e comparativo também', () => {
    expect(saldoAntesDe(agregar(movs as any), '2026-02-01', 'pagamento')).toBe(74.99);
    expect(saldoAtualCalculado({ nome: CONTA }, movs.map(m => ({ ...m, status: 'conciliado' })))).toEqual({ saldo: 74.99, dataConciliada: '2026-01-29' });
    const comp = calcularComparativo(movs as any, { mesReferencia: '2026-01', tipo: 'receitas', filtro: () => true, separarTransferencias: false });
    expect(comp.totais[2]).toBe(99.99);
    expect(valorLancamento({ valor: '-0.01' })).toBe(-0.01);
  });
});

// Aceitação com os números reais da Açailândia (janeiro/2026, banco em 02/11/2026): totais por dia de pagamento
// sem a linha do rateio ATEX de -0,01, que entra pela importação (linha real da planilha).
const DIAS_ACAILANDIA = '2026-01-02:643876.73:526675.54,2026-01-05:405619.72:48648.39,2026-01-06:2282449.61:145256.95,2026-01-07:174900.41:2889400.50,2026-01-08:2378207.55:1397778.47,2026-01-09:211168.48:877947.39,2026-01-12:289877.06:481241.06,2026-01-13:349148.69:240948.43,2026-01-14:311644.82:279702.78,2026-01-15:157516.56:148936.17,2026-01-16:220597.21:488852.43,2026-01-19:355148.00:121042.32,2026-01-20:149823.56:598481.23,2026-01-21:219777.74:198425.76,2026-01-22:287926.11:71722.46,2026-01-23:107098.08:356159.12,2026-01-26:319669.65:250425.50,2026-01-27:484549.37:163295.88,2026-01-28:123940.04:213341.78,2026-01-29:96856.78:183204.10,2026-01-30:111447.01:251338.48';

describe('aceitação: Açailândia janeiro/2026 com o rateio de -0,01', () => {
  const base = { banco: CONTA, empresaNome: 'RA', filial: 'Filial - Açailândia', item: '', planoContas: '', formaPagamento: '', centroCusto: '', status: 'pendente' as const };
  const doBanco = DIAS_ACAILANDIA.split(',').flatMap(t => {
    const [data, r, d] = t.split(':');
    return [
      { ...base, id: `r${data}`, dataLancamento: data, dataVencimento: data, dataPagamento: data, classificacao: 'RECEITAS', valor: Number(r) },
      { ...base, id: `d${data}`, dataLancamento: data, dataVencimento: data, dataPagamento: data, classificacao: 'CUSTOS TRABALHISTAS', valor: Number(d) },
    ];
  });
  const atex = importar(-0.01).convertidas[0].movimento;
  const resumo = (movs: any[]) => resumoDiario(movs, { dataInicial: '2026-01-01', dataFinal: '2026-01-31', saldoInicial: 338601.29 });

  it('receitas do dia 28/01 = 123.940,03 e acumulado do dia 30/01 = 87.019,72', () => {
    const r = resumo([...doBanco, atex]);
    expect(r.dias.find(d => d.data === '2026-01-28')!.entradas).toBe(123940.03);
    expect(r.dias.find(d => d.data === '2026-01-30')!.acumulado).toBe(87019.72);
  });

  it('com o sinal perdido (0,01) o acumulado ficaria R$ 0,02 acima — o erro relatado', () => {
    const r = resumo([...doBanco, { ...atex, valor: 0.01 }]);
    expect(r.dias.find(d => d.data === '2026-01-28')!.entradas).toBe(123940.05);
    expect(r.dias.find(d => d.data === '2026-01-30')!.acumulado).toBe(87019.74);
  });
});
