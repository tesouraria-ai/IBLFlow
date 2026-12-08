import { describe, it, expect } from 'vitest';
import { chaveCabecalho, converterPlanilha, criarCasadorDeBancos, mapearCabecalhos } from '@/lib/importacao-planilha';
import type { ContaBancaria } from '@/lib/types';

const BANCOS: ContaBancaria[] = [{ id: 13, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', saldoInicial: 0 }];
const casar = criarCasadorDeBancos(BANCOS);

// Planilha real que falhou (cabeçalhos como vieram; sem coluna de forma de pagamento).
const PLANILHA = ['data de vencimento', 'Classificação', 'Plano de Contas', 'Descrição', 'Banco', 'Filial', 'Valor', 'Data de Pagamento', 'grupo', 'Competência'];
const linhaDa = (cabecalhos: string[], valores: Record<string, string | number>) => Object.fromEntries(cabecalhos.map(c => [c, valores[c] ?? '']));
const abaDa = (cabecalhos: string[], linhas: Record<string, string | number>[]) => ({
  nome: 'Janeiro', cabecalhos, linhas: linhas.map((l, i) => ({ ...linhaDa(cabecalhos, l), __LINHA: i + 2 })),
});

describe('chave do cabeçalho: acento, maiúsculas, pontuação, espaços e palavras de ligação', () => {
  it('"Data de Pagamento" = "Data do Pagamento" = "Data Pagamento" = "DATA  DO  PAGAMENTO"', () => {
    const k = chaveCabecalho('Data do Pagamento');
    expect(chaveCabecalho('Data de Pagamento')).toBe(k);
    expect(chaveCabecalho('Data Pagamento')).toBe(k);
    expect(chaveCabecalho('DATA  DO  PAGAMENTO')).toBe(k);
  });

  it('espaço não separável (NBSP), espaços extras e pontuação não mudam a chave', () => {
    expect(chaveCabecalho('Data de Vencimento')).toBe(chaveCabecalho('Data De Vencimento'));
    expect(chaveCabecalho('  Data:  de/Vencimento. ')).toBe(chaveCabecalho('Data De Vencimento'));
    expect(chaveCabecalho('Valor (R$)')).toBe(chaveCabecalho('Valor'));
  });

  it('"Pagamento" não é "Forma de Pagamento" (compara o nome inteiro)', () => {
    expect(chaveCabecalho('Pagamento')).not.toBe(chaveCabecalho('Forma de Pagamento'));
  });
});

describe('mapearCabecalhos: nomes alternativos por campo', () => {
  const base = ['Data De Vencimento', 'Classificação', 'Plano de Contas', 'Item', 'Banco', 'Competencia', 'Filial', 'Valor'];

  it('a planilha real importa sem erro (sem coluna de forma: fica em branco)', () => {
    const r = mapearCabecalhos(PLANILHA);
    expect(r.ausentes).toEqual([]);
    expect(r.repetidos).toEqual([]);
    expect(r.mapa).not.toBeNull();
    expect(r.mapa).toMatchObject({ vencimento: 'data de vencimento', pagamento: 'Data de Pagamento', item: 'Descrição', banco: 'Banco', forma: '', empresa: 'grupo' });
  });

  it('"Data  de  Vencimento" com espaço não separável casa com o campo de vencimento', () => {
    const r = mapearCabecalhos([...base.slice(1), 'Data de Vencimento', 'Data Pagamento']);
    expect(r.mapa?.vencimento).toBe('Data de Vencimento');
    expect(r.mapa?.pagamento).toBe('Data Pagamento');
  });

  it('cada nome alternativo vale para o seu campo: Vencimento, Pago em, Histórico, Classe, Mês, Loja, Conta, Valor Pago', () => {
    const r = mapearCabecalhos(['Vencimento', 'Classe', 'Plano', 'Histórico', 'Conta', 'Mês', 'Loja', 'Valor Pago', 'Pago em']);
    expect(r.ausentes).toEqual([]);
    expect(r.mapa).toMatchObject({ vencimento: 'Vencimento', classificacao: 'Classe', plano: 'Plano', item: 'Histórico', banco: 'Conta', competencia: 'Mês', filial: 'Loja', valor: 'Valor Pago', pagamento: 'Pago em' });
  });

  it('"Forma de Pagamento" não vira o campo de pagamento: sem "Data do Pagamento" ou "Pagamento", falta o pagamento', () => {
    const r = mapearCabecalhos([...base, 'Forma de Pagamento']);
    expect(r.ausentes).toEqual(['Data do Pagamento']);
    expect(r.mapa).toBeNull();
  });

  it('"Pagamento" sozinho casa com o campo de pagamento, mesmo com a coluna de forma presente', () => {
    const r = mapearCabecalhos([...base, 'Forma de Pagamento', 'Pagamento']);
    expect(r.ausentes).toEqual([]);
    expect(r.mapa).toMatchObject({ pagamento: 'Pagamento', forma: 'Forma de Pagamento' });
  });

  it('dois cabeçalhos para o mesmo campo: "repetido" (nunca escolhe um sozinho)', () => {
    const r = mapearCabecalhos([...base, 'Data de Pagamento', 'Data do Pagamento']);
    expect(r.repetidos).toEqual(['Data do Pagamento']);
    expect(r.mapa).toBeNull();
  });

  it('Vencimento e Data de Vencimento juntos também são repetidos', () => {
    const r = mapearCabecalhos([...base, 'Data de Pagamento', 'Vencimento']);
    expect(r.repetidos).toEqual(['Data De Vencimento']);
  });

  it('Item, Descrição e Histórico juntos são repetidos (use só uma)', () => {
    const r = mapearCabecalhos(['Data De Vencimento', 'Classificação', 'Plano de Contas', 'Item', 'Descrição', 'Banco', 'Competencia', 'Filial', 'Valor', 'Data do Pagamento']);
    expect(r.repetidos).toEqual(['Item']);
  });
});

describe('importação e mensagem de erro', () => {
  it('a planilha real converte sem erro de cabeçalho', () => {
    const r = converterPlanilha([abaDa(PLANILHA, [{
      'data de vencimento': '10/01/2026', 'Classificação': 'DESPESAS ADMINISTRATIVAS', 'Plano de Contas': 'Energia', 'Descrição': 'Conta de luz',
      'Banco': 'AÇAILÂNDIA / 21754-9', 'Filial': 'Filial - Açailândia', 'Valor': '150,00', 'Data de Pagamento': '10/01/2026', 'grupo': 'RA', 'Competência': '2026-01',
    }])], { lote: 'L', casarBanco: casar });
    expect(r.errosCabecalho).toEqual([]);
    expect(r.convertidas).toHaveLength(1);
  });

  it('erro mostra também os cabeçalhos encontrados na aba', () => {
    const r = converterPlanilha([abaDa(PLANILHA.filter(c => c !== 'Banco'), [])], { lote: 'L', casarBanco: casar });
    expect(r.errosCabecalho).toHaveLength(1);
    expect(r.errosCabecalho[0]!.ausentes).toEqual(['Banco']);
    expect(r.errosCabecalho[0]!.encontrados).toEqual(PLANILHA.filter(c => c !== 'Banco'));
  });
});
