import { describe, it, expect } from 'vitest';
import { montarAba, type XlsxSheetData } from '@/lib/xlsx-parser';
import { conferirPorBancoMes, converterPlanilha, converterValor, criarCasadorDeBancos, mapearCabecalhos, CAMPOS } from '@/lib/importacao-planilha';
import { resumoDiario, filtroConta } from '@/lib/calendar-utils';
import type { ContaBancaria } from '@/lib/types';

const CAB = Object.values(CAMPOS); // Data De Vencimento, Classificação, Plano de Contas, Item, Forma de Pagamento, Banco, Competencia, Filial, Valor, Data do Pagamento
const BANCOS: ContaBancaria[] = [
  { id: 13, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', saldoInicial: 338601.29 },
  { id: 15, nome: 'MARABÁ / 28463-7', empresaNome: 'RA', saldoInicial: 0 },
  { id: 18, nome: 'SANTA INÊS / 23280-7', empresaNome: 'RA', saldoInicial: 0 },
];
const casar = criarCasadorDeBancos(BANCOS);

/** Monta uma aba como o leitor de XLSX devolve (cabeçalho pelo nome + número da linha do Excel). */
function aba(linhas: (string | number)[][], cabecalhos = CAB): XlsxSheetData {
  return { nome: 'Janeiro', cabecalhos, linhas: linhas.map((l, i) => ({ ...Object.fromEntries(cabecalhos.map((c, j) => [c, l[j] ?? ''])), __LINHA: i + 2 })) };
}
const linha = (venc: string, cl: string, plano: string, item: string, forma: string, banco: string, comp: string, filial: string, valor: string | number, pag = '') => [venc, cl, plano, item, forma, banco, comp, filial, valor, pag];

describe('leitor de XLSX', () => {
  it('células sem referência e célula vazia não deslocam as colunas', () => {
    const xml = new DOMParser().parseFromString(`<worksheet><sheetData>
      <row r="1">${CAB.map((c, i) => `<c r="${String.fromCharCode(65 + i)}1" t="inlineStr"><is><t>${c}</t></is></c>`).join('')}</row>
      <row r="2"><c r="A2"><v>46024</v></c><c r="B2" t="inlineStr"><is><t>RECEITAS</t></is></c><c r="D2" t="inlineStr"><is><t>TED CIELO</t></is></c><c r="F2" t="inlineStr"><is><t>AÇAILÂNDIA / 21754-9</t></is></c><c r="I2"><v>145.24</v></c></row>
      <row r="3"><c><v>46024</v></c><c t="inlineStr"><is><t>RECEITAS</t></is></c><c t="inlineStr"><is><t>Cartão</t></is></c><c t="inlineStr"><is><t>VENDA</t></is></c><c t="inlineStr"><is><t></t></is></c><c t="inlineStr"><is><t>MARABÁ / 28463-7</t></is></c><c/><c t="inlineStr"><is><t>Filial - Marabá</t></is></c><c><v>10</v></c></row>
    </sheetData></worksheet>`, 'application/xml');
    const a = montarAba('Janeiro', xml, [])!;
    expect(a.linhas[0]).toMatchObject({ Item: 'TED CIELO', 'Forma de Pagamento': '', Banco: 'AÇAILÂNDIA / 21754-9', Valor: 145.24, __LINHA: 2 });
    expect(a.linhas[1]).toMatchObject({ Item: 'VENDA', Banco: 'MARABÁ / 28463-7', Filial: 'Filial - Marabá', Valor: 10, __LINHA: 3 });
  });
});

describe('cabeçalhos', () => {
  it('aceita grafias de acento/maiúsculas e para quando falta um cabeçalho', () => {
    expect(mapearCabecalhos(CAB.map(c => c.toUpperCase().replace('Ê', 'E'))).ausentes).toEqual([]);
    expect(mapearCabecalhos([...CAB.slice(0, -1), 'Competência']).ausentes).toEqual(['Data do Pagamento']);
    const r = converterPlanilha([aba([linha('02/01/2026', 'RECEITAS', 'Pix', 'X', '', 'AÇAILÂNDIA / 21754-9', '', '', 1)], CAB.filter(c => c !== 'Banco'))], { lote: 'L', casarBanco: casar });
    expect(r.errosCabecalho).toEqual([{ aba: 'Janeiro', ausentes: ['Banco'], repetidos: [], encontrados: CAB.filter(c => c !== 'Banco') }]);
    expect(r.convertidas).toHaveLength(0);
  });
});

describe('valor', () => {
  it.each([
    [145.24, 145.24], ['145,24', 145.24], ['1.234,56', 1234.56], ['1,234.56', 1234.56], ['1234.56', 1234.56],
    ['R$ 643.876,73', 643876.73], ['1.000', 1000], ['12.345.678,90', 12345678.9], ['(1.000,50)', -1000.5], ['', null], ['abc', null],
  ])('%s → %s', (entrada, esperado) => expect(converterValor(entrada)).toBe(esperado));
});

describe('planilha da RA', () => {
  const planilha = aba([
    // rateio da mesma operação em 3 filiais: mesmo banco, linhas idênticas exceto a filial
    linha('02/01/2026', 'OUTRAS DESPESAS OPERACIONAIS', 'Energia', 'EQUATORIAL - rateio', 'Boleto', 'AÇAILÂNDIA / 21754-9', '01/2026', 'Filial - Açailândia', '100,00', '02/01/2026'),
    linha('02/01/2026', 'OUTRAS DESPESAS OPERACIONAIS', 'Energia', 'EQUATORIAL - rateio', 'Boleto', 'AÇAILÂNDIA / 21754-9', '01/2026', 'Filial - Marabá', '100,00', '02/01/2026'),
    linha('02/01/2026', 'OUTRAS DESPESAS OPERACIONAIS', 'Energia', 'EQUATORIAL - rateio', 'Boleto', 'AÇAILÂNDIA / 21754-9', '01/2026', 'Filial - Moju', '100,00', '02/01/2026'),
    // duas TEDs idênticas (Forma de Pagamento vazia): as duas devem ser gravadas
    linha('02/01/2026', 'RECEITAS', 'Cartão', 'TED-TRANSF ELET DISPON REMET.CIELO', '', 'AÇAILÂNDIA / 21754-9', '', 'Filial - Açailândia', 145.24, '02/01/2026'),
    linha('02/01/2026', 'RECEITAS', 'Cartão', 'TED-TRANSF ELET DISPON REMET.CIELO', '', 'AÇAILÂNDIA / 21754-9', '', 'Filial - Açailândia', 145.24, '02/01/2026'),
    // banco escrito sem acento (mesmo número de conta)
    linha('03/01/2026', 'RECEITAS', 'Pix', 'PIX', 'Pix', 'SANTA INES / 23280-7', '', 'Filial - Santa Inês', '50', ''),
    // filial de uma cidade e banco de outra: o banco é o da coluna Banco
    linha('03/01/2026', 'CUSTOS TRABALHISTAS', 'Salário', 'FOLHA', 'Transferencia', 'MARABÁ / 28463-7', '', 'Filial - Açailândia', '1.000,00', '05/01/2026'),
    linha('04/01/2026', 'RATEIOS (RECEITAS)', 'Rateio', 'RATEIO', '', 'MARABÁ / 28463-7', '', 'Filial - Marabá', '30', ''),
    // descartes
    linha('', 'RECEITAS', 'Pix', 'SEM DATA', '', 'AÇAILÂNDIA / 21754-9', '', '', '10', ''),
    linha('05/01/2026', 'RECEITAS', 'Pix', 'SEM VALOR', '', 'AÇAILÂNDIA / 21754-9', '', '', '', ''),
    linha('05/01/2026', 'OUTRAS DESPESAS OPERACIONAIS', 'X', 'CAIXA', 'Dinheiro', 'CAIXA DINHEIRO', '', 'Filial - Marabá', '20', ''),
  ]);
  const resultado = converterPlanilha([planilha], { lote: 'IMPORT-PLANILHA-1', casarBanco: casar });
  const { descartadas } = resultado;
  // Linhas sem conta correspondente ficam pendentes (aguardando escolha do operador), não descartadas.
  const pendentes = resultado.convertidas.filter(c => c.pendencias.length);
  const convertidas = resultado.convertidas.filter(c => !c.pendencias.length);
  const movs = convertidas.map(c => c.movimento);

  it('cada linha vira um lançamento: rateios e TEDs repetidas são todos gravados', () => {
    expect(convertidas).toHaveLength(8);
    expect(movs.filter(m => m.item === 'EQUATORIAL - rateio')).toHaveLength(3);
    expect(movs.filter(m => m.valor === 145.24)).toHaveLength(2);
    expect(new Set(movs.map(m => m.id)).size).toBe(8);
  });

  it('rateio: mesmo banco em todas as linhas, só a filial muda', () => {
    const rateio = movs.filter(m => m.item === 'EQUATORIAL - rateio');
    expect(new Set(rateio.map(m => m.banco))).toEqual(new Set(['AÇAILÂNDIA / 21754-9']));
    expect(rateio.map(m => m.filial)).toEqual(['Filial - Açailândia', 'Filial - Marabá', 'Filial - Moju']);
  });

  it('campos lidos pelo cabeçalho, sem deslocamento quando a Forma de Pagamento está vazia', () => {
    const ted = movs.find(m => m.valor === 145.24)!;
    expect(ted).toMatchObject({ item: 'TED-TRANSF ELET DISPON REMET.CIELO', formaPagamento: '', banco: 'AÇAILÂNDIA / 21754-9', dataPagamento: '2026-01-02' });
    const folha = movs.find(m => m.item === 'FOLHA')!;
    expect(folha).toMatchObject({ banco: 'MARABÁ / 28463-7', filial: 'Filial - Açailândia', valor: 1000, formaPagamento: 'Transferencia', empresaNome: 'RA' });
  });

  it('banco casado com o cadastro; grafia diferente pelo número; não cadastrado vira erro', () => {
    expect(movs.find(m => m.item === 'PIX')!.banco).toBe('SANTA INÊS / 23280-7');
    expect(descartadas.map(d => [d.linha, d.motivo])).toEqual([[10, 'sem data'], [11, 'sem valor']]);
    // "CAIXA DINHEIRO" sem conta "Dinheiro" no cadastro deste teste e sem Grupo: a empresa não é adivinhada pelo
    // resto do arquivo; a linha pede a empresa (depois a conta), com o motivo.
    expect(pendentes.map(p => [p.linha, p.pendencias, p.motivoPendencia])).toEqual([[12, ['empresa'], 'Empresa/filial não cadastrada: filial Marabá']]);
    const estrito = converterPlanilha([planilha], { lote: 'L', casarBanco: criarCasadorDeBancos(BANCOS, false) });
    expect(estrito.convertidas.find(c => c.bancoPlanilha === 'SANTA INES / 23280-7')?.pendencias).toEqual(['empresa']); // sem casar, a conta não define a empresa
  });

  it('competência da coluna quando preenchida; senão do pagamento/vencimento', () => {
    expect(movs.find(m => m.item === 'EQUATORIAL - rateio')!.competencia).toBe('2026-01');
    expect(movs.find(m => m.item === 'FOLHA')!.competencia).toBe('2026-01'); // pagamento 05/01/2026
  });

  it('separa receitas e despesas; RATEIOS (RECEITAS) vira REPASSES ( C ) / Repasse', () => {
    expect(convertidas.filter(c => c.tipo === 'receita')).toHaveLength(4);
    expect(convertidas.filter(c => c.tipo === 'despesa')).toHaveLength(4);
    expect(movs.find(m => m.item === 'RATEIO')).toMatchObject({ classificacao: 'REPASSES ( C )', planoContas: 'Repasse' });
  });

  it('conferência por banco e mês: gravado igual à planilha → diferença zero', () => {
    const lado = movs.map(m => ({ banco: m.banco, competencia: m.competencia, valor: m.valor }));
    const grupos = conferirPorBancoMes(lado, lado);
    expect(grupos.every(g => g.difQtd === 0 && g.difSoma === 0)).toBe(true);
    expect(grupos.find(g => g.banco === 'AÇAILÂNDIA / 21754-9')).toMatchObject({ qtdPlanilha: 5, somaPlanilha: 590.48 });
    const faltando = conferirPorBancoMes(lado, lado.slice(1));
    expect(faltando.find(g => g.banco === 'AÇAILÂNDIA / 21754-9')).toMatchObject({ difQtd: -1, difSoma: -100 });
  });

  it('acumulado do dia 2 de Açailândia parte do saldo inicial 338.601,29', () => {
    const { dias } = resumoDiario(movs, { dataInicial: '2026-01-01', dataFinal: '2026-01-31', saldoInicial: 338601.29, filtro: filtroConta('AÇAILÂNDIA / 21754-9') });
    expect(dias[1]).toMatchObject({ entradas: 290.48, saidas: 300, acumulado: Math.round((338601.29 + 290.48 - 300) * 100) / 100 });
  });
});
