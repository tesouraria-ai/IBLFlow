import { describe, it, expect } from 'vitest';
import { diasDoComparativo } from '@/lib/comparativo-dia-a-dia';
import { executadoDoMes } from '@/lib/orcamento';
import { resumoDasReceitas, TIPOS_PADRAO } from '@/lib/tipos-receita';

// Competência nov/2026 com lançamentos que devem ou não entrar em Saídas (= Executado do Orçamento) e em Entradas
// (= aba Receitas). Cada um no dia da data de pagamento.
const base = { banco: 'CONTA TESTE / 1-1', filial: 'Filial - Teste', empresaNome: 'EMPRESA TESTE', status: 'aprovado', situacaoPagamento: 'paga', competencia: '2026-11' };
const L = (id: string, valor: number, pag: string, extra: Record<string, unknown> = {}) => ({
  ...base, id, valor, dataPagamento: pag, dataVencimento: pag, dataLancamento: pag,
  classificacao: 'DESPESAS ADMINISTRATIVAS', planoContas: 'Energia', ...extra,
});
const DESPESA = [
  L('d1', 200, '2026-11-01'),
  L('d2', 150, '2026-11-30', { planoContas: 'Aluguel' }),
  L('d3', 75, '2026-12-01'),                       // paga no mês seguinte → dia 32
  L('d4', 40, '2026-09-20'),                       // paga antes → "Antes"
  L('d5', 10, '2026-11-08', { dataVencimento: '2026-11-20' }), // dia do pagamento, não do vencimento
  L('d6', 999, '2026-11-05', { competencia: '2026-10' }),       // competência de outro mês: fora
];
const FORA = [
  L('f1', 500, '2026-11-02', { classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: 'Retirada Sócio A' }),
  L('f2', 300, '2026-11-03', { planoContas: 'Transferencias bancarias entre filiais' }),
  L('f3', 90, '2026-11-04', { situacaoPagamento: 'cancelada' }),
  L('f4', 60, '2026-11-04', { status: 'rejeitado' }),
  L('f5', 45, '2026-11-04', { classificacao: 'REPASSES ( D )' }),
];
const RECEITA = [
  L('r1', 1000, '2026-11-01', { classificacao: 'RECEITA', planoContas: 'Retorno' }),
  L('r2', 300, '2026-11-05', { classificacao: 'RECEITA', planoContas: 'Cartão' }),
  L('r3', 77, '2026-11-06', { classificacao: 'RECEITA', planoContas: 'Outros Servicos' }),  // Sem tipo: fora
  L('r4', 400, '2026-11-07', { classificacao: 'RECEITA', planoContas: 'Outros Servicos', descricao: 'DEP DINHEIRO CAIXA' }), // Depósito: fora
];
const MOVS = [...DESPESA, ...FORA, ...RECEITA];
// Só os dias com valor nesse campo (um dia com só Saídas também aparece com Entradas 0).
const porDia = (dias: ReturnType<typeof diasDoComparativo>, campo: 'entradas' | 'saidas' | 'resultado') =>
  Object.fromEntries(dias.filter(d => d[campo] !== 0).map(d => [d.data, d[campo]]));

describe('comparativo dia a dia: Saídas = Executado do Orçamento; Entradas = aba Receitas; Resultado = diferença', () => {
  const dias = diasDoComparativo(MOVS, TIPOS_PADRAO, '2026-11');

  it('Saídas por dia: só despesas do orçamento pagas na competência; retirada, transferência, cancelada, rejeitada, repasse e outra competência ficam fora', () => {
    expect(porDia(dias, 'saidas')).toEqual({ '2026-09-20': 40, '2026-11-01': 200, '2026-11-08': 10, '2026-11-30': 150, '2026-12-01': 75 });
  });

  it('o total de Saídas é o Executado do mês (mesmo mês, modo competência, sem filtro de empresa)', () => {
    const executado = [...executadoDoMes(MOVS, '2026-11', 'competencia', 'Todas', TIPOS_PADRAO).values()].reduce((s, p) => s + p.valor, 0);
    const soma = dias.reduce((s, d) => s + d.saidas, 0);
    expect(soma).toBe(executado);
    expect(soma).toBe(475);
  });

  it('Entradas por dia: receitas validadas (Retorno e Cartão); "Sem tipo" e Depósitos ficam fora', () => {
    expect(porDia(dias, 'entradas')).toEqual({ '2026-11-01': 1000, '2026-11-05': 300 });
  });

  it('o total de Entradas é o total da aba Receitas (resumoDasReceitas, mesmo mês e modo)', () => {
    const aba = resumoDasReceitas(MOVS, TIPOS_PADRAO, '2026-11', 'competencia', 'Todas', null, []).total;
    expect(dias.reduce((s, d) => s + d.entradas, 0)).toBe(aba);
    expect(aba).toBe(1300);
  });

  it('Resultado = Entradas − Saídas em cada dia, e o acumulado segue a ordem das datas', () => {
    expect(porDia(dias, 'resultado')).toEqual({ '2026-09-20': -40, '2026-11-01': 800, '2026-11-05': 300, '2026-11-08': -10, '2026-11-30': -150, '2026-12-01': -75 });
    expect(dias.map(d => d.data)).toEqual(['2026-09-20', '2026-11-01', '2026-11-05', '2026-11-08', '2026-11-30', '2026-12-01']);
    expect(dias.at(-1)!.acumulado).toBe(825); // 1300 − 475
    expect(dias.find(d => d.data === '2026-11-05')!.acumulado).toBe(1060); // −40 + 800 + 300
  });

  it('cada lançamento cai no dia da data de pagamento (não no vencimento)', () => {
    expect(dias.find(d => d.data === '2026-11-08')!.saidas).toBe(10);
    expect(dias.find(d => d.data === '2026-11-20')).toBeUndefined();
  });

  it('o filtro da tela (conta/empresa) vale para Saídas e Entradas', () => {
    const semCartao = diasDoComparativo(MOVS, TIPOS_PADRAO, '2026-11', [], m => m.planoContas !== 'Cartão');
    expect(porDia(semCartao, 'entradas')).toEqual({ '2026-11-01': 1000 });
    expect(porDia(semCartao, 'saidas')).toEqual(porDia(dias, 'saidas'));
  });
});
