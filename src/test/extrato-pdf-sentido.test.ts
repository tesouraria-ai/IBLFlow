import { describe, expect, it } from 'vitest';
import { linhasPdfParaRows, type LinhaPdf } from '@/lib/extrato-parser';
import { compararPorDia, linhasDoExtrato } from '@/lib/conferencia-extrato';

// Linhas sintéticas no formato do PDF do Bradesco: cada pedaço de texto com x (início) e largura.
// Colunas: Data 30 · Lançamento 90 · Dcto. 330 · Crédito (R$) 400–460 · Débito (R$) 480–535 · Saldo (R$) 560–610.
const item = (x: number, texto: string, largura = texto.length * 5) => ({ x, largura, texto });
const linha = (y: number, ...itens: ReturnType<typeof item>[]): LinhaPdf => ({ y, texto: itens.map(i => i.texto).join(' '), itens });
const CAB = linha(700, item(30, 'Data'), item(90, 'Lançamento'), item(330, 'Dcto.'), item(400, 'Crédito (R$)', 60), item(480, 'Débito (R$)', 55), item(560, 'Saldo (R$)', 50));
const credito = (y: number, data: string, desc: string, valor: string, saldo: string) => linha(y, ...(data ? [item(30, data)] : []), item(90, desc), item(460 - valor.length * 5, valor), item(610 - saldo.length * 5, saldo));
const debito = (y: number, data: string, desc: string, valor: string, saldo: string) => linha(y, ...(data ? [item(30, data)] : []), item(90, desc), item(535 - valor.length * 5, valor), item(610 - saldo.length * 5, saldo));

describe('PDF do extrato: sentido pela coluna Crédito/Débito, não pela palavra DÉBITO', () => {
  it('"CIELO VDA DEBITO MASTER" na coluna Crédito é entrada; "TARIFA REGISTRO COBRANCA" na coluna Débito é saída', () => {
    const rows = linhasPdfParaRows([
      CAB,
      credito(680, '01/10/2026', 'CIELO VDA DEBITO MASTER', '345,82', '1.345,82'),
      credito(668, '', 'CIELO VDA DEBITO ELO', '210,09', '1.555,91'),
      debito(656, '', 'TARIFA REGISTRO COBRANCA', '5,00', '1.550,91'),
    ]);
    expect(rows.map(r => [r.LANCAMENTO, r.FLUXO, r.VALOR])).toEqual([
      ['CIELO VDA DEBITO MASTER', 'ENTRADA', '345,82'],
      ['CIELO VDA DEBITO ELO', 'ENTRADA', '210,09'],
      ['TARIFA REGISTRO COBRANCA', 'SAÍDA', '-5,00'],
    ]);
  });
  it('sem a posição das colunas: só o sinal "-" (ou SAÍDA explícito) decide; a palavra DEBITO não', () => {
    const semPosicao = (y: number, texto: string): LinhaPdf => ({ y, texto });
    const rows = linhasPdfParaRows([
      semPosicao(700, 'Data Lançamento Dcto. Crédito (R$) Débito (R$) Saldo (R$)'),
      semPosicao(680, '01/10/2026 CIELO VDA DEBITO MASTER 345,82 1.345,82'),
      semPosicao(668, 'TARIFA BANCARIA -15,00 1.330,82'),
      semPosicao(656, 'TRANSFERENCIA SAIDA 20,00 1.310,82'),
    ]);
    expect(rows.map(r => [r.LANCAMENTO.split(' ')[0], r.FLUXO])).toEqual([['CIELO', 'ENTRADA'], ['TARIFA', 'SAÍDA'], ['TRANSFERENCIA', 'SAÍDA']]);
  });
  it('linha com "-" no valor: saída', () => {
    const rows = linhasPdfParaRows([{ y: 700, texto: 'Data Lançamento Crédito Débito Saldo' }, { y: 680, texto: '02/10/2026 PAGTO FORNECEDOR -100,00 900,00' }]);
    expect(rows[0]).toMatchObject({ FLUXO: 'SAÍDA', VALOR: '-100,00' });
  });
});

describe('Conferência (Dom Eliseu, outubro): vendas Cielo com "DEBITO" deixam de gerar diferença', () => {
  // Dados sintéticos com os valores relatados (01/10: 345,82 + 210,09 = 555,91 de vendas Cielo no débito).
  const linhasPdf = [
    CAB,
    credito(680, '01/10/2026', 'LIQUIDACAO DE COBRANCA VALOR DISPONIVEL', '20.689,11', '20.689,11'),
    credito(668, '', 'CIELO VDA DEBITO MASTER', '345,82', '21.034,93'),
    credito(656, '', 'CIELO VDA DEBITO ELO', '210,09', '21.245,02'),
    debito(644, '', 'TARIFA REGISTRO COBRANCA', '12,40', '21.232,62'),
    credito(632, '02/10/2026', 'CIELO VDA DEBITO VISA', '150,00', '21.382,62'),
    debito(620, '', 'PAGTO ELETRON COBRANCA', '1.000,00', '20.382,62'),
  ];
  const app = [
    { data: '2026-10-01', entradas: 21245.02, saidas: 12.4 },
    { data: '2026-10-02', entradas: 150, saidas: 1000 },
  ];
  it('01/10 e 02/10 batem nas entradas e saídas', () => {
    const rows = linhasPdfParaRows(linhasPdf);
    const dias = compararPorDia(linhasDoExtrato(rows, { mes: '2026-10', corte: '2026-10-31' }), app, { dataInicial: '2026-10-01', dataFinal: '2026-10-31', saldoAbertura: 0 });
    expect(dias.find(d => d.data === '2026-10-01')).toMatchObject({ extrato: { entradas: 21245.02, saidas: 12.4 }, situacao: 'Bate' });
    expect(dias.find(d => d.data === '2026-10-02')).toMatchObject({ extrato: { entradas: 150, saidas: 1000 }, situacao: 'Bate' });
    expect(dias.every(d => d.situacao === 'Bate')).toBe(true);
  });
});
