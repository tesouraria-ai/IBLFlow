import { describe, it, expect } from 'vitest';
import type { Movimento } from '@/lib/types';
import { documentoDoHistorico, duplicatasAtuais, ehVinculoDeExtrato, paresSugeridos, parNaImportacao, vincularExtrato, type MovimentoExtrato } from '@/lib/conciliacao-extrato';
import { filtroConta, resumoDiario } from '@/lib/calendar-utils';

// Dia 14/09/2026 em Castanhal (valores do banco; históricos genéricos, sem dados pessoais)
const CONTA = 'CASTANHAL / 32334-9';
let n = 0;
const base = (x: Partial<MovimentoExtrato>): MovimentoExtrato => ({
  id: `m${++n}`, banco: CONTA, empresaNome: 'OLIVEIRA', filial: 'Filial - Castanhal', planoContas: '', classificacao: '', item: '', formaPagamento: '',
  valor: 0, dataPagamento: '2026-09-14', dataVencimento: '2026-09-14', dataLancamento: '2026-09-14', competencia: '2026-09', status: 'pendente', origem: 'manual', centroCusto: '', ...x,
} as MovimentoExtrato);
const planilha = (classificacao: string, item: string, valor: number, x: Partial<MovimentoExtrato> = {}) => base({ classificacao, item, valor, ...x });
const extrato = (item: string, valor: number, fluxo: 'SAÍDA' | 'ENTRADA', classificacao = '') => base({ origem: 'extrato', item, valor, formaPagamento: fluxo, classificacao, lote: 'LOTE-1' });

function dia14() {
  n = 0;
  const p = {
    tecwi: planilha('CUSTOS DOS PRODUTOS E INSU.', '18478 - TEC WI COM. E IMP. DE EQUIPAMENTOS - NF:58408 - COD PG: 34191', 11032),
    connecto: planilha('CUSTOS DOS PRODUTOS E INSU.', '103098 - CONNECTO WAY SOLUCOES - NF:47709', 9168),
    fiber: planilha('CUSTOS DOS PRODUTOS E INSU.', '154728 - FIBER PALMAS COM. DE EQUIP. - NF:1538', 3699.73),
    caju1: planilha('CUSTOS TRABALHISTAS', 'CAJU - COMISSAO RV', 7671.51),
    caju2: planilha('CUSTOS TRABALHISTAS', 'CAJU - COMISSAO VENDEDOR', 8842.52),
    honor: planilha('OUTRAS DESPESAS OPERACIONAIS', '168381 - SENIOR CONTABILIDADE - HONORARIOS CONTABEIS', 12687.83),
    t1: planilha('DESPESAS FINANCEIRAS', 'TARIFA REGISTRO COBRANCA NA BAIXA POR PAGAMENTO 00000009', 8.91),
    t2: planilha('DESPESAS FINANCEIRAS', 'TARIFA REGISTRO COBRANCA NA BAIXA SEM PAGAMENTO 00000067', 14.74),
    t3: planilha('DESPESAS FINANCEIRAS', 'TARIFA REGISTRO COBRANCA NA BAIXA POR COMPENSACAO00000209', 206.91),
    t4: planilha('DESPESAS FINANCEIRAS', 'TARIFA BANCARIA LIQUIDACAO QRCODE PIX', 15.69),
    // Retiradas: na planilha sem data de pagamento ("conciliado sem banco"), vencimento 14/09
    otavio: planilha('RETIRADAS DOS SÓCIOS', 'RETIRADA OTAVIO - R$ 6.583,50', 6583.5, { planoContas: 'Retirada Otavio Socorro Alves Santa Rosa', dataPagamento: '', status: 'conciliado', conciliadoCom: 'MANUAL-1' }),
    rodolfo: planilha('RETIRADAS DOS SÓCIOS', 'RETIRADA RODOLFO - R$ 6.583,50', 6583.5, { planoContas: 'Retirada Rodolfo Fiaschi Ricciardi', dataPagamento: '', status: 'conciliado', conciliadoCom: 'MANUAL-1' }),
    cartao: planilha('RECEITAS', 'PIX QR CODE DINAMIC REM: CLIENTE ANA 14/09', 99.9),
    cartao2: planilha('RECEITAS', 'PIX QR CODE DINAMIC REM: CLIENTE BRUNO 12/09', 99.9),
  };
  const e = {
    tecwi: extrato('PAGTO ELETRON COBRANCA 4100 TEC WI COM E IM - NF - 58408 - SAÍDA', 11032, 'SAÍDA'),
    connecto: extrato('PAGTO ELETRON COBRANCA 4103 CONNECTO WAY SO - NF: 47709 - SAÍDA', 9168, 'SAÍDA'),
    fiber: extrato('PAGTO ELETRON COBRANCA 4101 FIBER PALMAS CO - NF 1538 - SAÍDA', 3699.73, 'SAÍDA'),
    caju1: extrato('PIX QR CODE DINAMICO 1718544 DES: EMPRESA BRASILEIRA DE 14/09 - Cartão', 7671.51, 'SAÍDA', 'RECEITAS'),
    caju2: extrato('PIX QR CODE DINAMICO 1718556 DES: EMPRESA BRASILEIRA DE 14/09 - Cartão', 8842.52, 'SAÍDA', 'RECEITAS'),
    honor: extrato('PAGTO ELETRON COBRANCA 4102 HONORARIOS - SAÍDA', 12687.83, 'SAÍDA'),
    t1: extrato('TARIFA REGISTRO COBRANCA 9006562 NA BAIXA POR PAGAMENTO 00000009 - Tarifas Bancárias', 8.91, 'SAÍDA', 'DESPESAS FINANCEIRAS'),
    t2: extrato('TARIFA REGISTRO COBRANCA 9006562 NA BAIXA SEM PAGAMENTO 00000067 - Tarifas Bancárias', 14.74, 'SAÍDA', 'DESPESAS FINANCEIRAS'),
    t3: extrato('TARIFA REGISTRO COBRANCA NA BAIXA POR 9006562 COMPENSACAO00000209 - Tarifas Bancárias', 206.91, 'SAÍDA', 'DESPESAS FINANCEIRAS'),
    t4: extrato('TARIFA BANCARIA 11 LIQUIDACAO QRCODE PIX - Tarifas Bancárias', 15.69, 'SAÍDA', 'DESPESAS FINANCEIRAS'),
    otavio: extrato('PIX ENVIADO 1718569 DES: OTAVIO SOCORRO ALVES 14/09 - SAÍDA', 6583.5, 'SAÍDA'),
    rodolfo: extrato('PIX ENVIADO 1718579 DES: RODOLFO FIASCHI RICCI 14/09 - SAÍDA', 6583.5, 'SAÍDA'),
    cartao2: extrato('PIX QR CODE DINAMIC 1053173 REM: CLIENTE BRUNO 12/09 - Cartão', 99.9, 'ENTRADA', 'RECEITAS'),
    cartao: extrato('PIX QR CODE DINAMIC 1243132 REM: CLIENTE ANA 14/09 - Cartão', 99.9, 'ENTRADA', 'RECEITAS'),
  };
  return { p, e, todos: [...Object.values(p), ...Object.values(e)] };
}
/** Aplica as alterações do vínculo (como a tela faz com updateMovimento). */
function aplicar(todos: MovimentoExtrato[], pares: { extratoId: string; internoId: string }[]) {
  const porId = new Map(todos.map(m => [m.id, { ...m }]));
  for (const par of pares) {
    const { alteracoesInterno, alteracoesExtrato } = vincularExtrato(porId.get(par.internoId)!, porId.get(par.extratoId)!, new Date('2026-11-02T12:00:00Z'));
    Object.assign(porId.get(par.internoId)!, alteracoesInterno);
    Object.assign(porId.get(par.extratoId)!, alteracoesExtrato);
  }
  return [...porId.values()];
}
const saidasDia14 = (movs: Movimento[]) => resumoDiario(movs, { dataInicial: '2026-09-14', dataFinal: '2026-09-14', saldoInicial: 0, referencia: 'pagamento', filtro: filtroConta(CONTA, 'Todas', 'Todas') }).dias[0].saidas;

describe('conciliar 1:1 = um lançamento só', () => {
  it('vincula extrato e planilha: histórico do existente, histórico do banco à parte, documento e status conciliado, sem lançamento novo', () => {
    const { p, e, todos } = dia14();
    const depois = aplicar(todos, [{ extratoId: e.tecwi.id, internoId: p.tecwi.id }]);
    expect(depois).toHaveLength(todos.length);                                   // nada criado, nada apagado
    const interno = depois.find(m => m.id === p.tecwi.id)!;
    const banco = depois.find(m => m.id === e.tecwi.id)!;
    // Histórico do lançamento existente é mantido; o do banco fica em campo separado (historicoBanco)
    expect(interno.item).toBe('18478 - TEC WI COM. E IMP. DE EQUIPAMENTOS - NF:58408 - COD PG: 34191');
    expect(interno.historicoBanco).toBe('PAGTO ELETRON COBRANCA 4100 TEC WI COM E IM - NF - 58408');
    expect(interno.documentoBanco).toEqual({ nf: '58408', idTransacao: '4100' });
    expect([interno.status, interno.conciliadoCom, interno.classificacao, interno.valor]).toEqual(['conciliado', e.tecwi.id, 'CUSTOS DOS PRODUTOS E INSU.', 11032]);
    expect(ehVinculoDeExtrato(banco)).toBe(true);
    expect([banco.vinculadoA, banco.valor, banco.valorOriginal, banco.status]).toEqual([p.tecwi.id, 0, 11032, 'conciliado']);
    // Só um lançamento de 11.032,00 conta no dia
    expect(depois.filter(m => !ehVinculoDeExtrato(m) && m.valor === 11032)).toHaveLength(1);
  });

  it('documento do banco: ID da transação, NF e COD PG', () => {
    expect(documentoDoHistorico('PAGTO ELETRON COBRANCA 4101 FIBER PALMAS CO - NF 1538 - SAÍDA')).toEqual({ nf: '1538', idTransacao: '4101' });
    expect(documentoDoHistorico('PIX ENVIADO 1718569 DES: OTAVIO')).toEqual({ idTransacao: '1718569' });
    expect(documentoDoHistorico('FORNECEDOR - NF:58408 - COD PG: 34191')).toEqual({ nf: '58408', codPg: '34191' });
    expect(documentoDoHistorico('qualquer', { DOCUMENTO: '000123' })).toEqual({ documento: '000123' });
  });
});

describe('lançamento sem data de pagamento', () => {
  it('retirada "a executar" que casa com o extrato recebe a data do extrato, sem criar outro', () => {
    const { p, e, todos } = dia14();
    const pares = paresSugeridos(todos);
    const parOtavio = pares.find(x => x.extratoId === e.otavio.id)!;
    const parRodolfo = pares.find(x => x.extratoId === e.rodolfo.id)!;
    expect([parOtavio.internoId, parOtavio.tipo]).toEqual([p.otavio.id, 'sem_pagamento']);
    expect([parRodolfo.internoId, parRodolfo.tipo]).toEqual([p.rodolfo.id, 'sem_pagamento']);
    const depois = aplicar(todos, [parOtavio]);
    const otavio = depois.find(m => m.id === p.otavio.id)!;
    expect([otavio.dataPagamento, otavio.status, otavio.conciliadoCom]).toEqual(['2026-09-14', 'conciliado', e.otavio.id]);
    expect(depois).toHaveLength(todos.length);
  });
});

describe('pares sugeridos e duplicatas (nada mesclado sem aprovação)', () => {
  it('sugere os 14 pares do exemplo, sem mesclar; o sentido do extrato vem da coluna ENTRADA/SAÍDA', () => {
    const { p, e, todos } = dia14();
    const pares = paresSugeridos(todos);
    expect(pares).toHaveLength(14);
    expect(pares.find(x => x.extratoId === e.caju1.id)!.internoId).toBe(p.caju1.id);       // "RECEITAS" no extrato, mas SAÍDA
    expect(pares.find(x => x.extratoId === e.cartao.id)!.internoId).toBe(p.cartao.id);     // 99,90 × 2: pelo nome
    expect(pares.find(x => x.extratoId === e.cartao2.id)!.internoId).toBe(p.cartao2.id);
    expect(todos.every(m => !ehVinculoDeExtrato(m))).toBe(true);
    const dup = duplicatasAtuais(todos);
    expect(dup).toHaveLength(12);                                                          // as 2 retiradas não são duplicata exata
    expect(dup.find(d => d.valor === 11032)).toMatchObject({ classificacaoApp: 'CUSTOS DOS PRODUTOS E INSU.', classificacaoBanco: '', documentoBanco: { nf: '58408', idTransacao: '4100' } });
  });

  it('NF diferente não forma par', () => {
    const a = planilha('CUSTOS DOS PRODUTOS E INSU.', 'FORNECEDOR - NF:111', 500);
    const b = extrato('PAGTO ELETRON COBRANCA 4200 FORNECEDOR - NF 222 - SAÍDA', 500, 'SAÍDA');
    expect(paresSugeridos([a, b])).toEqual([]);
  });

  it('dia 14 de Castanhal depois de conciliar: saídas 66.514,84', () => {
    const { todos } = dia14();
    expect(Math.round(saidasDia14(todos) * 100) / 100).not.toBe(66514.84);                // antes: tarifas e comissões em dobro, retiradas fora
    const depois = aplicar(todos, paresSugeridos(todos));
    expect(Math.round(saidasDia14(depois) * 100) / 100).toBe(66514.84);
    expect(depois.filter(m => m.origem === 'extrato' && !ehVinculoDeExtrato(m))).toEqual([]);
  });
});

describe('importação de extrato', () => {
  it('com par na planilha não cria (avisa "já existe na planilha"); sem par cria com origem extrato', () => {
    const { p } = dia14();
    const existentes = Object.values(p);
    const linhaComPar = extrato('TARIFA REGISTRO COBRANCA 9006562 NA BAIXA POR PAGAMENTO 00000009 - Tarifas Bancárias', 8.91, 'SAÍDA', 'DESPESAS FINANCEIRAS');
    const linhaPorNf = extrato('PAGTO ELETRON COBRANCA 4100 TEC WI - NF - 58408 - SAÍDA', 11032, 'SAÍDA');
    const outroDia = { ...linhaPorNf, dataPagamento: '2026-09-15' };
    const semPar = extrato('TARIFA PACOTE SERVICOS - Tarifas Bancárias', 45.5, 'SAÍDA', 'DESPESAS FINANCEIRAS');
    expect(parNaImportacao(linhaComPar, existentes)?.id).toBe(p.t1.id);
    expect(parNaImportacao(linhaPorNf, existentes)?.id).toBe(p.tecwi.id);                  // mesma conta, valor, sentido, dia (planilha sem documento)
    expect(parNaImportacao(outroDia, existentes)).toBeUndefined();                          // só a NF igual não basta: o dia tem de bater
    expect(parNaImportacao(semPar, existentes)).toBeUndefined();
    const criar = [linhaComPar, linhaPorNf, semPar].filter(m => !parNaImportacao(m, existentes));
    expect(criar.map(m => [m.valor, m.origem])).toEqual([[45.5, 'extrato']]);
  });

  it('reimportar o mesmo extrato reconhece o item já importado (inclusive vinculado)', () => {
    const { p, e, todos } = dia14();
    const depois = aplicar(todos, [{ extratoId: e.t1.id, internoId: p.t1.id }]);
    const deNovo = extrato('TARIFA REGISTRO COBRANCA 9006562 NA BAIXA POR PAGAMENTO 00000009 - Tarifas Bancárias', 8.91, 'SAÍDA', 'DESPESAS FINANCEIRAS');
    expect(parNaImportacao(deNovo, depois)).toBeTruthy();
  });
});
