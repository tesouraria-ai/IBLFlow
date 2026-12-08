import { describe, it, expect } from 'vitest';
import { valorDaBaixa, ehPagamentoDeBaixa, recebimentosPorTipo, agruparRecebimentosCaixa, ehTarifaOuTransferencia } from '@/lib/ixc-sincronizacao';

// Linhas de fn_areceber_baixas (fn_movim_finan) como o IXC devolve: strings; dia no campo "data".
const linha = (id: string, p: Record<string, string> = {}) => ({ id, documento: 'D1', data: '2026-11-05', tipo_recebimento: 'D', conta_: '5', filial_id: '1', historico: 'Recebimento', id_receber: '900', id_pagar: '0', credito: '30.00', debito: '0.00', ...p });
// Cadastro de contas do IXC: só a conta 5 é caixa; a 9 é banco; a 240 não está cadastrada.
const CONTAS = new Map([['5', { nome: 'CAIXA LOJA', tipo: 'C' }], ['9', { nome: 'BB 9999', tipo: 'B' }]]);

describe('valor líquido recebido (tesouraria): líquido, cálculo e agrupamento (item 1 e 5)', () => {
  it('valor_liquido_recebido vale quando vem preenchido (origem líquido)', () => {
    expect(valorDaBaixa({ valor_liquido_recebido: '52.54', credito: '50.00', vacrescimo: '5.00', vdesconto: '2.00', descontos_adicionais: '0.46' })).toEqual({ valor: 52.54, campo: 'valor_liquido_recebido', origem: 'liquido' });
  });
  it('sem o líquido: líquido = valor + acréscimo − desconto − descontos adicionais (origem calculado)', () => {
    expect(valorDaBaixa({ valor_liquido_recebido: '', credito: '50.00', vacrescimo: '5.00', vdesconto: '2.00', descontos_adicionais: '0.46' })).toEqual({ valor: 52.54, campo: 'credito', origem: 'calculado' });
    expect(valorDaBaixa({ credito: '30.00' })).toEqual({ valor: 30, campo: 'credito', origem: 'calculado' }); // acréscimo e desconto ausentes = 0
  });
  it('crédito 0 continua sem recebimento, mesmo com acréscimo', () => {
    expect(valorDaBaixa({ credito: '0.00', vacrescimo: '5.00' }).valor).toBe(0);
  });
  it('colunas somadas: valor (crédito), acréscimos, descontos e líquido do grupo', () => {
    const linhas = [
      { id: '1', documento: 'Q', data: '2026-11-20', tipo_recebimento: 'D', conta_: '5', historico: 'Rec. Venda', credito: '50.00', vacrescimo: '5.00', vdesconto: '2.00', descontos_adicionais: '0.46', valor_liquido_recebido: '52.54' },
      { id: '2', documento: 'Q', data: '2026-11-20', tipo_recebimento: 'D', conta_: '5', historico: 'Rec. Venda', credito: '20.00', vacrescimo: '0.00', vdesconto: '0.00', descontos_adicionais: '0.00', valor_liquido_recebido: '' },
    ];
    const r = recebimentosPorTipo(linhas, 0, CONTAS, 'app');
    expect(r.somas).toEqual({ credito: 70, acrescimos: 5, descontos: 2.46, liquido: 72.54 });
    expect(r.totalBaixas).toBe(1);
    expect(r.liquidoIndisponivel).toBe(0);
  });
  it('linha sem líquido nem cálculo (só valor bruto) conta como "valor líquido não disponível"', () => {
    const r = recebimentosPorTipo([linha('1', { credito: '', valor_total_recebido: '30.00' })], 0, CONTAS, 'app');
    expect(r.liquidoIndisponivel).toBe(1);
  });
});

describe('recebimentos de fn_areceber_baixas: valor (item 2)', () => {
  it('com credito/debito: recebimento = credito; o débito não vira receita', () => {
    expect(valorDaBaixa({ credito: '30.00', debito: '0.00', valor_total_recebido: '0.00' })).toEqual({ valor: 30, campo: 'credito', origem: 'calculado' });
  });
  it('sem credito: usa o primeiro campo de valor preenchido (> 0)', () => {
    expect(valorDaBaixa({ valor_total_recebido: '45.00', valor_recebido: '' })).toEqual({ valor: 45, campo: 'valor_total_recebido', origem: 'bruto' });
    expect(valorDaBaixa({ valor_total_recebido: '0.00', valor_recebido: '12.50' })).toEqual({ valor: 12.5, campo: 'valor_recebido', origem: 'bruto' });
  });
  it('nenhum campo de valor preenchido: campo null e valor 0 (nada inventado)', () => {
    expect(valorDaBaixa({ valor_total_recebido: '', valor_recebido: '0' })).toEqual({ valor: 0, campo: null, origem: null });
  });
  it('conta caixa sem nenhum campo de valor: "não identificado", sem virar recebimento', () => {
    const r = recebimentosPorTipo([linha('1', { credito: '', debito: '', valor_total_recebido: '' })], 0, CONTAS, 'app');
    expect(r).toMatchObject({ valorIndefinidos: 1, camposValor: [], valorTotal: 0, recebimentosUnicos: 0, totalBaixas: 0 });
  });
  it('linha de caixa com crédito 0 não é recebimento', () => {
    const r = recebimentosPorTipo([linha('1', { credito: '0.00', debito: '0.00' }), linha('2', { documento: 'D2', credito: '20.00' })], 0, CONTAS, 'app');
    expect(r).toMatchObject({ recebimentosUnicos: 1, valorTotal: 20, valorIndefinidos: 0 });
  });
});

describe('recebimentos de fn_areceber_baixas: só recebimentos (item 3)', () => {
  it('histórico "Pag.", id de conta a pagar ou só débito são pagamentos (já vêm pelo fn_apagar)', () => {
    expect(ehPagamentoDeBaixa(linha('1', { historico: 'Pag. Fornecedor X' }))).toBe(true);
    expect(ehPagamentoDeBaixa(linha('2', { id_pagar: '77' }))).toBe(true);
    expect(ehPagamentoDeBaixa({ id: '3', credito: '0.00', debito: '50.00', historico: 'Saída' })).toBe(true);
    expect(ehPagamentoDeBaixa(linha('4', { credito: '30.00', debito: '0.00' }))).toBe(false);
  });
  it('conta à parte: "pagamentos em dinheiro ignorados: N" e fora dos recebimentos e do total', () => {
    const r = recebimentosPorTipo([
      linha('1', { credito: '30.00', debito: '0.00' }),
      linha('2', { documento: 'D2', credito: '0.00', debito: '50.00', historico: 'Pag. Boleto', id_pagar: '77' }),
      linha('3', { documento: 'D3', credito: '0.00', debito: '20.00' }),
    ], 0, CONTAS, 'app');
    expect(r).toMatchObject({ linhasLidas: 3, pagamentosIgnorados: 2, recebimentosUnicos: 1, valorTotal: 30 });
  });
});

describe('recebimentos de fn_areceber_baixas: agrupar por recebimento (item 2 e 4)', () => {
  it('doc. 9198959: 20,00 + 49,80 + 30,10 na mesma data e conta caixa = um recebimento de R$ 99,90', () => {
    const doc = [
      linha('1', { documento: '9198959', credito: '20.00' }),
      linha('2', { documento: '9198959', credito: '49.80' }),
      linha('3', { documento: '9198959', credito: '30.10' }),
    ];
    const { grupos } = agruparRecebimentosCaixa(doc, CONTAS);
    expect(grupos).toHaveLength(1);
    expect(grupos[0]).toMatchObject({ documento: '9198959', data: '2026-11-05', conta: '5', valor: 99.9 });
    const r = recebimentosPorTipo(doc, 1, CONTAS, 'app');
    expect(r).toMatchObject({ linhasLidas: 3, recebimentosUnicos: 1, totalBaixas: 1, valorTotal: 99.9, emDinheiro: 1, criarDinheiro: 1 });
    expect(r.exemplo).toMatchObject({ documento: '9198959' });
    expect(r.exemplo!.linhas.map(l => l.valor)).toEqual([20, 49.8, 30.1]);
  });
  it('mesmo documento em outra data ou outra conta caixa é outro recebimento', () => {
    const r = recebimentosPorTipo([linha('1', { documento: 'A', credito: '10.00' }), linha('2', { documento: 'A', data: '2026-11-06', credito: '10.00' }), linha('3', { documento: 'A', conta_: '6', credito: '10.00' })],
      0, new Map([...CONTAS, ['6', { nome: 'CAIXA 2', tipo: 'C' }]]), 'app');
    expect(r).toMatchObject({ recebimentosUnicos: 3, valorTotal: 30 });
  });
  it('documentos diferentes com o mesmo valor não se juntam', () => {
    const r = recebimentosPorTipo([linha('1', { documento: 'A', credito: '30.00' }), linha('2', { documento: 'B', credito: '30.00' })], 0, CONTAS, 'app');
    expect(r).toMatchObject({ recebimentosUnicos: 2, valorTotal: 60 });
  });
});

describe('linhas fora de caixa (item 1)', () => {
  it('sem conta, conta 0 e conta sem cadastro não são dinheiro: saem dos totais e aparecem à parte', () => {
    const fora = [linha('1', { conta_: '', credito: '10.00' }), linha('2', { conta_: '0', credito: '20.00' }), linha('3', { conta_: '240', credito: '30.00' }), linha('4', { conta_: '9', credito: '40.00' })];
    const r = recebimentosPorTipo(fora, 0, CONTAS, 'app');
    expect(r).toMatchObject({ totalBaixas: 0, valorTotal: 0, emDinheiro: 0, criarDinheiro: 0, porConta: [] });
    expect(r.foraDeCaixa).toMatchObject({ linhas: 4, valor: 100 });
    expect(r.foraDeCaixa.exemplo.map(l => l.id)).toEqual(['1', '2', '3']); // até 3 exemplos
    expect(r.foraDeCaixa.exemplo[2]).toMatchObject({ conta: '240', credito: '30.00', debito: '0.00', historico: 'Recebimento' });
  });
  it('totais coerentes: baixas = recebimentos agrupados = criados; valor = soma deles; por filial e conta só caixa', () => {
    const lista = [linha('1', { documento: 'X', credito: '20.00', filial_id: '1' }), linha('2', { documento: 'X', credito: '5.00', filial_id: '1' }), linha('3', { documento: 'Y', credito: '7.00', filial_id: '2' }), linha('4', { documento: 'Z', conta_: '240', credito: '99.00' })];
    const r = recebimentosPorTipo(lista, 2, CONTAS, 'app');
    expect(r).toMatchObject({ totalBaixas: 2, recebimentosUnicos: 2, emDinheiro: 2, criarDinheiro: 2, valorTotal: 32 });
    expect(r.porFilial.reduce((s, f) => s + f.quantidade, 0)).toBe(r.totalBaixas);
    expect(r.porConta.reduce((s, c) => s + c.quantidade, 0)).toBe(r.totalBaixas);
    expect(r.porConta.every(c => c.caixa)).toBe(true);
  });
  it('prévia por caixa e por dia (informativa): uma linha por conta caixa × data', () => {
    const lista = [linha('1', { documento: 'X', credito: '20.00' }), linha('2', { documento: 'Y', credito: '5.00' }), linha('3', { documento: 'Z', data: '2026-11-06', credito: '7.00' })];
    expect(recebimentosPorTipo(lista, 0, CONTAS, 'app').porCaixaDia).toEqual([
      { conta: '5', data: '2026-11-05', quantidade: 2, valor: 25 },
      { conta: '5', data: '2026-11-06', quantidade: 1, valor: 7 },
    ]);
  });
});

describe('candidatos do extrato: sem tarifas nem transferências (item 8)', () => {
  it('tarifa bancária, REPASSES e transferência entre filiais não são candidatos a pagamento de título', () => {
    expect(ehTarifaOuTransferencia({ classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Tarifas Bancárias' })).toBe(true);
    expect(ehTarifaOuTransferencia({ classificacao: 'REPASSES ( D )', planoContas: 'Transferencias bancarias entre filiais' })).toBe(true);
    expect(ehTarifaOuTransferencia({ classificacao: 'repasses ( c )' })).toBe(true);
    expect(ehTarifaOuTransferencia({ planoContas: 'Transferencias bancarias entre filiais' })).toBe(true);
  });
  it('despesa comum continua candidata', () => {
    expect(ehTarifaOuTransferencia({ classificacao: 'DESPESAS OPERACIONAIS', planoContas: 'Fornecedores' })).toBe(false);
    expect(ehTarifaOuTransferencia({})).toBe(false);
    expect(ehTarifaOuTransferencia(null)).toBe(false);
  });
});
