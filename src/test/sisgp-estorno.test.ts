import { describe, it, expect } from 'vitest';
import { sugerirPlano, planoDasPalavrasValidadas, type ContextoSisgp, type LinhaSisgp, INICIO_SISGP_PADRAO } from '@/lib/sisgp';

const nomes = ['Estornos', 'Combustiveis e Lubrificantes', 'Comissão', 'Manut. E Conservação de Veículos', 'Manutenção Maquinas e Equip.', 'Uso e Consumo', 'Materiais de Escritório', 'Água', 'Outras Despesas Operacionais', 'Serviços de Terceiros'];
const PLANOS = nomes.map(nome => ({ nome, categoria: 'CAT' }));
const ctx = (movimentos: any[], planos = PLANOS): ContextoSisgp => ({ inicio: INICIO_SISGP_PADRAO, contaPrincipal: {}, deParaNatureza: {}, planos, filiais: [], contas: [], movimentos });
const linha = (descricao: string, extra: Partial<LinhaSisgp> = {}): LinhaSisgp => ({
  empresa: 'RA', linha: 1, numeroTitulo: '462857', status: 'PAGO', vencimento: '2026-12-10', valor: 50, natureza: '',
  descricao, codigoFornecedor: descricao.match(/^\s*(\d+)\s*-/)?.[1] ?? '', emitente: 'Filial - Benevides', dataLancamento: '', centroCusto: '', bancoOrigem: '', dataBaixa: '2026-11-14', usuario: 'LOJA', valorBaixa: 50, ...extra,
});

// Texto real da planilha (caso da imagem).
const ESTORNO = '4500 - THAIS PRISCILA ARAUJO FONSECA - Pagamento referente ao crédito abaixo: [45885] Crédito referente a falta de viabilidade, título a receber número 7492346, pago em 11/11/2026. LANCADO NO APP CAIXA OPERADOR';
// Histórico parecido, todo em "Outras Despesas Operacionais": a descrição forte precisa vencer o histórico.
const historicoParecido = [1, 2, 3, 4].map(i => ({ id: `H${i}`, updated_at: 'v1', empresaNome: 'RA', item: `4500 - THAIS PRISCILA ARAUJO FONSECA - Pagamento referente ao crédito abaixo: [4${i}000] Crédito referente a outra coisa ${i}`, planoContas: 'Outras Despesas Operacionais', competencia: '2026-10', dataVencimento: '2026-10-10' }));

describe('descrição forte: estornos', () => {
  it('o caso da imagem vai para "Estornos" com confiança alta, mesmo com histórico parecido em outro plano', () => {
    const r = sugerirPlano(linha(ESTORNO), ctx(historicoParecido));
    expect(r).toMatchObject({ plano: 'Estornos', origem: 'descrição forte', confianca: 'alta', conferir: false });
    expect(r.motivo).toContain('regra da descrição');
  });

  it('falta de viabilidade lançada no app do caixa → Estornos', () => {
    const r = sugerirPlano(linha('4500 - THAIS PRISCILA ARAUJO FONSECA - ESTORNO POR FALTA DE VIABILIDADE LANCADO NO APP CAIXA OPERADOR'), ctx([]));
    expect(r).toMatchObject({ plano: 'Estornos', origem: 'descrição forte', confianca: 'alta' });
  });

  it('devolução da primeira mensalidade sem viabilidade → Estornos', () => {
    const r = sugerirPlano(linha('7001 - CLIENTE X - DEVOLUÇÃO PRIMEIRA MENSALIDADE - ID:15189 - SEM VIABILIDADE'), ctx([]));
    expect(r).toMatchObject({ plano: 'Estornos', origem: 'descrição forte', confianca: 'alta' });
  });

  it('a palavra "estorno" sozinha: confiança média (vale conferir)', () => {
    const r = sugerirPlano(linha('3000 - BANCO X - ESTORNO DE TARIFA'), ctx([]));
    expect(r).toMatchObject({ plano: 'Estornos', origem: 'descrição forte', confianca: 'media', conferir: true });
  });

  it('sem o plano "Estornos" no catálogo, a regra não se aplica e segue o histórico', () => {
    const r = sugerirPlano(linha(ESTORNO), ctx(historicoParecido, [{ nome: 'Outras Despesas Operacionais', categoria: 'OUTRAS' }]));
    expect(r.plano).toBe('Outras Despesas Operacionais');
    expect(r.origem).not.toBe('descrição forte');
  });

  it('título comum do mesmo fornecedor não é afetado pela regra de estorno', () => {
    const comum = linha('4500 - THAIS PRISCILA ARAUJO FONSECA - ALUGUEL DA SALA - Parcela 1/1');
    const r = sugerirPlano(comum, ctx(historicoParecido.map(m => ({ ...m, item: `4500 - THAIS PRISCILA ARAUJO FONSECA - ALUGUEL DA SALA - Parcela ${m.id}/9` }))));
    expect(r.plano).toBe('Outras Despesas Operacionais');
    expect(r.origem).not.toBe('descrição forte');
  });
});

describe('descrição forte: combustível', () => {
  it('abastecimento com natureza de serviço de terceiros → Combustíveis e Lubrificantes (alta)', () => {
    const r = sugerirPlano(linha('5000 - POSTO X - REFERENTE AO ABASTECIMENTO DA BIZ PLACA SZW-3D41', { natureza: 'Serviços de Terceiros' }), ctx([]));
    expect(r).toMatchObject({ plano: 'Combustiveis e Lubrificantes', origem: 'descrição forte', confianca: 'alta' });
  });

  it('abastecimento de água e coleta de esgoto NÃO vai para Combustíveis', () => {
    const r = sugerirPlano(linha('5001 - COSANPA X - PAGAMENTO REF ABASTAMENTO DE AGUA E COLETA ESGOTO'), ctx([]));
    expect(r.plano).not.toBe('Combustiveis e Lubrificantes');
    expect(r.plano).toBe('Água');
  });

  it('"ABASTECIMENTO DE AGUA" sozinho também não vai para Combustíveis', () => {
    const r = sugerirPlano(linha('5002 - SAAE X - ABASTECIMENTO DE AGUA'), ctx([]));
    expect(r.plano).not.toBe('Combustiveis e Lubrificantes');
  });
});

describe('descrição forte: comissão', () => {
  it('comissão de pessoa física → Comissão (alta)', () => {
    const r = sugerirPlano(linha('6000 - RAIMUNDO NONATO DA SILVA - SAÍDA REF. A COMISSÃO DO COLABORADOR RAIMUNDO NONATO'), ctx([]));
    expect(r).toMatchObject({ plano: 'Comissão', origem: 'descrição forte', confianca: 'alta' });
  });

  it('comissão de empresa (LTDA) não entra na regra de Comissão', () => {
    const r = sugerirPlano(linha('6001 - CORRETORA VIVA LTDA - SAÍDA REF. A COMISSÃO DO COLABORADOR'), ctx([]));
    expect(r.plano).not.toBe('Comissão');
  });
});

describe('palavras validadas', () => {
  const casos: [string, string][] = [
    ['7000 - RONNY AUTO PEÇAS LTDA - COMPRA DE 02 BATERIAS P/ PLACA MOTO', 'Manut. E Conservação de Veículos'],
    ['8000 - OFICINA X - SERVIÇOS DE BORRACHARIA - PTU5D24', 'Manut. E Conservação de Veículos'],
    ['8001 - BRAVIN - DUAS LAVAGENS DE CARRO', 'Manut. E Conservação de Veículos'],
    ['9000 - MUNDA DA CONSTRUÇÃO LTDA - 02 DRIVERS PAINEL LED 24W PARA LOJA', 'Manutenção Maquinas e Equip.'],
    ['9001 - J A E AKRA LTDA - STAR INK P/ EPSON', 'Materiais de Escritório'],
    ['9002 - MERCADO Y LTDA - COMPRA QUINZENAL DA LOJA', 'Uso e Consumo'],
    ['9003 - DISTRIBUIDORA Z LTDA - ÁGUA MINERAL 20L GALÕES', 'Uso e Consumo'],
  ];
  for (const [descricao, plano] of casos) {
    it(`"${descricao.split(' - ').slice(1).join(' - ')}" → ${plano}`, () => {
      const r = sugerirPlano(linha(descricao), ctx([]));
      expect(r).toMatchObject({ plano, origem: 'palavra da descrição', confianca: 'media' });
    });
  }

  it('PLACA sozinha (sem moto, carro, veículo ou mobi) não basta para Veículos', () => {
    expect(planoDasPalavrasValidadas('COMPRA DE PAPEL PARA PLACA DA LOJA', PLANOS)).toBeUndefined();
  });

  it('a regra de palavras vem antes das palavras antigas: "ÁGUA MINERAL" não vira Água', () => {
    expect(planoDasPalavrasValidadas('9003 - DISTRIBUIDORA Z LTDA - ÁGUA MINERAL', PLANOS)).toBe('Uso e Consumo');
  });

  it('a descrição forte e a natureza vencem a palavra validada', () => {
    const r = sugerirPlano(linha('8000 - OFICINA X - SERVIÇOS DE BORRACHARIA - ESTORNO', { natureza: 'Serviços de Terceiros' }), ctx([]));
    expect(r.origem).toBe('descrição forte');
  });
});
