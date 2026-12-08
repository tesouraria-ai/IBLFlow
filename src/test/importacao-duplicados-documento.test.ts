import { describe, it, expect } from 'vitest';
import { numeroDocumento, parNaImportacao, parNaImportacaoComTipo, paresNaImportacao, type MovimentoExtrato } from '@/lib/conciliacao-extrato';
import { linhasPdfParaRows, parseCsvText } from '@/lib/extrato-parser';

// Lançamentos sintéticos (sem dados reais do banco).
const CONTA = 'CASTANHAL / 32334-9';
let n = 0;
const base = (x: Partial<MovimentoExtrato>): MovimentoExtrato => ({
  id: `x${++n}`, banco: CONTA, empresaNome: 'OLIVEIRA', filial: 'Filial - Castanhal', planoContas: '', classificacao: '', item: '', formaPagamento: '',
  valor: 0, dataPagamento: '2026-10-10', dataVencimento: '2026-10-10', dataLancamento: '2026-10-10', competencia: '2026-10', status: 'pendente', origem: 'manual', centroCusto: '', ...x,
} as MovimentoExtrato);
/** Linha nova do extrato, com o número da coluna Dcto. */
const linha = (item: string, valor: number, fluxo: 'SAÍDA' | 'ENTRADA', dcto?: string, x: Partial<MovimentoExtrato> = {}) =>
  base({ origem: 'extrato', item, valor, formaPagamento: fluxo, classificacao: fluxo === 'ENTRADA' ? 'RECEITAS' : 'DESPESAS FINANCEIRAS', ...(dcto ? { documentoBanco: { documento: dcto } } : {}), ...x });
const planilha = (item: string, valor: number, classificacao: string, x: Partial<MovimentoExtrato> = {}) => base({ item, valor, classificacao, ...x });
/** Item do extrato já importado antes (tem o documento gravado). */
const importado = (item: string, valor: number, fluxo: 'SAÍDA' | 'ENTRADA', dcto: string) => linha(item, valor, fluxo, dcto);

describe('documento do banco', () => {
  it('coluna Dcto. primeiro; senão o número da operação no histórico; NF e COD PG não contam', () => {
    expect(numeroDocumento(linha('TARIFA BANCARIA', 4.24, 'SAÍDA', '009032441'))).toBe('9032441');
    expect(numeroDocumento(base({ item: 'PIX ENVIADO 1718569 DES: FULANO' }))).toBe('1718569');
    expect(numeroDocumento(base({ item: 'FORNECEDOR - NF:58408 - COD PG: 34191' }))).toBe('');
  });
});

describe('importação: par só com conta, valor, sentido, dia e documento', () => {
  it('mesmo valor, conta, sentido e dia, documentos diferentes: não é par (a linha é criada)', () => {
    const antes = importado('TARIFA PACOTE', 45.5, 'SAÍDA', '111');
    const nova = linha('TARIFA PACOTE', 45.5, 'SAÍDA', '222');
    expect(parNaImportacao(nova, [antes])).toBeUndefined();
    expect(paresNaImportacao([nova], [antes]).size).toBe(0);
  });

  it('mesmo documento, valor diferente (9032441: -4,24 e 754,30): não é par', () => {
    const tarifa = importado('TARIFA REGISTRO COBRANCA', 4.24, 'SAÍDA', '9032441');
    const liquidacao = linha('LIQUIDACAO DE COBRANCA', 754.3, 'ENTRADA', '9032441');
    expect(parNaImportacao(liquidacao, [tarifa])).toBeUndefined();
    // e o documento sozinho nunca decide: mesmo valor e documento, mas sentido ou dia diferente
    expect(parNaImportacao(linha('X', 4.24, 'ENTRADA', '9032441'), [tarifa])).toBeUndefined();
    expect(parNaImportacao(linha('X', 4.24, 'SAÍDA', '9032441', { dataPagamento: '2026-10-11' }), [tarifa])).toBeUndefined();
    expect(parNaImportacao(linha('X', 4.24, 'SAÍDA', '9032441', { banco: 'AÇAILÂNDIA / 21754-9' }), [tarifa])).toBeUndefined();
  });

  it('mesmo documento, valor, sentido, dia e conta: é par ("já existe")', () => {
    const antes = importado('TARIFA REGISTRO COBRANCA', 4.24, 'SAÍDA', '9032441');
    const nova = linha('TARIFA REGISTRO COBRANCA', 4.24, 'SAÍDA', '9032441');
    expect(parNaImportacaoComTipo(nova, [antes])).toMatchObject({ par: { id: antes.id }, tipo: 'exato' });
  });

  it('dois PIX de 99,11 no mesmo dia (836266 e 1100261) e um lançamento da planilha sem documento: um é par ("conferir"), o outro é criado', () => {
    const p = planilha('PIX RECEBIDO CLIENTE', 99.11, 'RECEITAS');
    const a = linha('PIX RECEBIDO REM: CLIENTE A', 99.11, 'ENTRADA', '836266');
    const b = linha('PIX RECEBIDO REM: CLIENTE B', 99.11, 'ENTRADA', '1100261');
    const pares = paresNaImportacao([a, b], [p]);
    expect(pares.size).toBe(1);
    expect([...pares.values()][0]).toMatchObject({ par: { id: p.id }, tipo: 'conferir' });
    const criados = [a, b].filter(m => !pares.has(m.id));
    expect(criados).toHaveLength(1);
  });

  it('cada lançamento da planilha é usado uma vez; documento igual tem prioridade sobre "conferir"', () => {
    const p1 = planilha('TARIFA', 10, 'DESPESAS FINANCEIRAS');
    const p2 = planilha('TARIFA', 10, 'DESPESAS FINANCEIRAS');
    const ja = importado('TARIFA X', 10, 'SAÍDA', '555');
    const l1 = linha('TARIFA X', 10, 'SAÍDA', '777'); // sem par de documento: usa uma planilha (conferir)
    const l2 = linha('TARIFA X', 10, 'SAÍDA', '555'); // documento igual ao já importado: exato
    const l3 = linha('TARIFA X', 10, 'SAÍDA', '888'); // conferir com a outra planilha
    const l4 = linha('TARIFA X', 10, 'SAÍDA', '999'); // sem planilha sobrando: criada
    const pares = paresNaImportacao([l1, l2, l3, l4], [p1, p2, ja]);
    expect(pares.get(l2.id)).toMatchObject({ par: { id: ja.id }, tipo: 'exato' });
    expect(new Set([pares.get(l1.id)!.par.id, pares.get(l3.id)!.par.id])).toEqual(new Set([p1.id, p2.id]));
    expect(pares.has(l4.id)).toBe(false);
    const usados = [...pares.values()].map(v => v.par.id);
    expect(new Set(usados).size).toBe(usados.length);
  });
});

describe('leitura da coluna Dcto.', () => {
  it('CSV: o número da coluna Dcto. vem em cada linha', () => {
    const csv = ['Data;Lançamento;Dcto.;Crédito (R$);Débito (R$);Saldo (R$)', '10/10/2026;PIX RECEBIDO REM: CLIENTE A;836266;99,11;;1.099,11', '10/10/2026;TARIFA PACOTE;9032441;;4,24;1.094,87'].join('\n');
    expect(parseCsvText(csv).rows.map(r => r.documento)).toEqual(['836266', '9032441']);
  });
  it('PDF: o número na coluna Dcto. (pela posição do cabeçalho)', () => {
    const item = (x: number, texto: string, largura = 40) => ({ x, largura, texto });
    const ln = (y: number, ...itens: any[]) => ({ y, texto: itens.map(i => i.texto).join(' '), itens });
    const rows = linhasPdfParaRows([
      ln(700, item(30, 'Data'), item(90, 'Lançamento'), item(330, 'Dcto.'), item(400, 'Crédito (R$)', 60), item(480, 'Débito (R$)', 55), item(560, 'Saldo (R$)', 50)),
      ln(680, item(30, '10/10/2026'), item(90, 'PIX RECEBIDO REM: CLIENTE A'), item(332, '836266'), item(420, '99,11'), item(565, '1.099,11')),
    ]);
    expect(rows[0]).toMatchObject({ DCTO: '836266', FLUXO: 'ENTRADA' });
  });
});
