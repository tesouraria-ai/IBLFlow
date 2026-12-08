import { describe, it, expect } from 'vitest';
import type { Movimento } from '@/lib/types';
import { dctoDoLancamento, linhasQueFaltam, mapearCabecalhos, type LinhaConvertida } from '@/lib/importacao-planilha';

// Lançamentos sintéticos (sem dados reais).
const mov = (x: Record<string, unknown> = {}): Movimento => ({
  id: String(Math.random()), classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: 'Fornecedor A', formaPagamento: 'Boleto',
  banco: 'BB 1234-5', centroCusto: '', competencia: '2026-11', filial: 'Filial - X', valor: 100, dataLancamento: '2026-11-10',
  dataVencimento: '2026-11-10', dataPagamento: '2026-11-10', status: 'pendente', origem: 'manual', empresaNome: 'ALFA', lote: 'L', ...x,
} as Movimento);
const linha = (x: Record<string, unknown> = {}, n = 1): LinhaConvertida => ({ aba: 'A', linha: n, tipo: 'despesa', bancoPlanilha: 'BB', casamento: 'nome exato' as any, movimento: mov(x) } as LinhaConvertida);

describe('Importar só o que falta: conta, sentido e Dcto na comparação', () => {
  it('mesma data, valor, filial e descrição: já existe', () => {
    expect(linhasQueFaltam([linha()], [mov()])).toEqual([]);
  });
  it('conta diferente: falta', () => {
    expect(linhasQueFaltam([linha({ banco: 'CAIXA 9999-1' })], [mov()])).toHaveLength(1);
  });
  it('sentido diferente (receita × despesa): falta', () => {
    expect(linhasQueFaltam([linha({ classificacao: 'RECEITAS' })], [mov()])).toHaveLength(1);
  });
  it('Dcto: os dois com número diferente → falta; igual → existe; um lado sem Dcto → compara sem ele', () => {
    expect(linhasQueFaltam([linha({ documentoBanco: { documento: '123' } })], [mov({ documentoBanco: { documento: '456' } })])).toHaveLength(1);
    expect(linhasQueFaltam([linha({ documentoBanco: { documento: '000123' } })], [mov({ documentoBanco: { documento: '123' } })])).toEqual([]);
    expect(linhasQueFaltam([linha({ documentoBanco: { documento: '123' } })], [mov()])).toEqual([]);
    expect(linhasQueFaltam([linha()], [mov({ documentoBanco: { documento: '123' } })])).toEqual([]);
  });
  it('dois no app com o mesmo valor: a linha de Dcto igual casa com o de Dcto igual, e a outra fica faltando', () => {
    const app = [mov({ documentoBanco: { documento: '9' } }), mov({ documentoBanco: { documento: '7' } })];
    const faltam = linhasQueFaltam([linha({ documentoBanco: { documento: '7' } }, 1), linha({ documentoBanco: { documento: '8' } }, 2)], app);
    expect(faltam.map(f => f.linha)).toEqual([2]);
  });
  it('sem conta dos dois lados ainda conta como a mesma; descrição antiga "Item - Forma" continua aceita', () => {
    expect(linhasQueFaltam([linha({ banco: '' })], [mov({ banco: '' })])).toEqual([]);
    expect(linhasQueFaltam([linha()], [mov({ item: 'Fornecedor A - Boleto' })])).toEqual([]);
  });
  it('coluna opcional Dcto/Documento é reconhecida; dctoDoLancamento lê só o número gravado', () => {
    const cab = ['Data De Vencimento', 'Classificação', 'Plano de Contas', 'Item', 'Forma de Pagamento', 'Banco', 'Competencia', 'Filial', 'Valor', 'Data do Pagamento', 'Dcto.'];
    expect(mapearCabecalhos(cab).mapa?.documento).toBe('Dcto.');
    expect(mapearCabecalhos(cab.slice(0, 10)).mapa?.documento).toBeUndefined();
    expect(dctoDoLancamento(mov({ documentoBanco: { documento: 'NF 00045' } }))).toBe('45');
    expect(dctoDoLancamento(mov())).toBe('');
  });
});
