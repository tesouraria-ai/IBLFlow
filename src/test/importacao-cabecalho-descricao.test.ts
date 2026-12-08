import { describe, it, expect } from 'vitest';
import { CAMPOS, converterPlanilha, criarCasadorDeBancos, mapearCabecalhos } from '@/lib/importacao-planilha';

const cabecalhos = (item: string) => ['Data De Vencimento', 'Classificação', 'Plano de Contas', item, 'Forma de Pagamento', 'Banco', 'Competencia', 'Filial', 'Valor', 'Data do Pagamento'];

describe('Importar Contas a Pagar: a coluna da descrição pode ser "Item" ou "Descrição"', () => {
  it.each(['Item', 'Descrição', 'DESCRICAO', 'descrição '])('cabeçalho "%s" é reconhecido como a descrição do lançamento', nome => {
    const r = mapearCabecalhos(cabecalhos(nome));
    expect(r.ausentes).toEqual([]);
    expect(r.mapa?.item).toBe(nome);
  });

  it('a descrição da coluna "Descrição" vai para o item do lançamento', () => {
    const cab = cabecalhos('Descrição');
    const linha = { 'Data De Vencimento': '07/10/2026', 'Classificação': 'DESPESAS FINANCEIRAS', 'Plano de Contas': 'Tarifas Bancárias', 'Descrição': 'TARIFA BANCARIA LIQUIDACAO QRCODE PIX',
      'Forma de Pagamento': 'SAÍDA', Banco: 'AÇAILÂNDIA / 21754-9', Competencia: '10/2026', Filial: 'Filial - Açailândia', Valor: '1,50', 'Data do Pagamento': '07/10/2026', __LINHA: 2 };
    const r = converterPlanilha([{ nome: 'RA', cabecalhos: cab, linhas: [linha] }], {
      lote: 'IMPORT-T', casarBanco: criarCasadorDeBancos([{ id: 13, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', saldoInicial: 0 }] as any),
    });
    expect(r.errosCabecalho).toEqual([]);
    expect(r.convertidas[0].movimento).toMatchObject({ item: 'TARIFA BANCARIA LIQUIDACAO QRCODE PIX', classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Tarifas Bancárias' });
  });

  it('com as duas colunas ("Item" e "Descrição") a importação para e avisa (não escolhe uma sozinha)', () => {
    const r = mapearCabecalhos([...cabecalhos('Item'), 'Descrição']);
    expect(r.mapa).toBeNull();
    expect(r.repetidos).toEqual([CAMPOS.item]);
  });

  it('sem nenhuma das grafias aceitas: falta "Item"', () => {
    const r = mapearCabecalhos(cabecalhos('Observação'));
    expect(r.ausentes).toEqual([CAMPOS.item]);
  });
});
