import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { csvRelatorio, linhasDoRelatorio, CABECALHO_RELATORIO } from '@/lib/relatorio-csv';

// Lançamentos de referência: estorno (valor negativo), extrato com quebra de linha, cancelado, aspas no texto.
const MOVS: any[] = [
  { id: 'a1', dataLancamento: '2026-11-03', dataVencimento: '2026-11-10', classificacao: 'DESPESAS', planoContas: 'Aluguel', item: 'Aluguel "loja" nov', formaPagamento: 'Boleto', banco: 'BB ML', filial: 'Matriz', valor: 1500.5, dataPagamento: '2026-11-09', status: 'pendente', empresaNome: 'IBL NET', competencia: '2026-11' },
  { id: 'a2', dataLancamento: '2026-11-05', dataVencimento: '2026-11-12', classificacao: 'RECEITAS', planoContas: 'Consórcios', item: 'Pix recebido; estorno', formaPagamento: 'Pix', banco: 'BRADESCO', filial: '', valor: -320.1, dataPagamento: '2026-10-30', status: 'conciliado', empresaNome: 'RA', competencia: '2026-10' },
  { id: 'a3', dataLancamento: '2026-11-07', dataVencimento: '2026-11-20', classificacao: 'DESPESAS', planoContas: '', item: 'Extrato\nlinha quebrada', formaPagamento: '', banco: '', filial: 'Filial 2', valor: 99.99, origem: 'extrato', status: 'conciliado', empresaNome: 'ML NET' },
  { id: 'a4', dataLancamento: '2026-11-08', dataVencimento: '2026-11-25', classificacao: 'DESPESAS', planoContas: 'Frete', item: 'Frete', formaPagamento: 'Dinheiro', banco: 'CAIXA', filial: 'Matriz', valor: 42, dataPagamento: '', status: 'cancelado', empresaNome: 'IBL NET', situacaoPagamento: 'cancelada' },
];
const ref = (nome: string) => readFileSync(resolve(process.cwd(), 'src/test/fixtures', nome), 'utf8');

describe('regressão · CSV do relatório Relatórios (antes da refatoração)', () => {
  it('visão por lançamento: byte a byte igual à referência', () => {
    expect(csvRelatorio(MOVS, false, () => 'Sem aprovação')).toBe(ref('relatorio-csv-antes.txt'));
  });
  it('visão por competência (com totais no fim): byte a byte igual à referência', () => {
    expect(csvRelatorio(MOVS, true, () => 'Aprovado por x')).toBe(ref('relatorio-csv-antes-competencia.txt'));
  });
  it('o cabeçalho continua com as 15 colunas, na mesma ordem', () => {
    expect(CABECALHO_RELATORIO).toHaveLength(15);
    expect(CABECALHO_RELATORIO[9]).toBe('Valor');
    expect(CABECALHO_RELATORIO[14]).toBe('Origem da aprovação');
  });
  it('as linhas brutas trazem o valor como número (o CSV é que formata)', () => {
    const linhas = linhasDoRelatorio(MOVS, false, () => 'x');
    expect(linhas[0]![9]).toBe(1500.5);
    expect(linhas[1]![9]).toBe(-320.1);
    expect(linhas[3]![10]).toBe('-');
  });
});
