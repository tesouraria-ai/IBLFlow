import { describe, it, expect } from 'vitest';
import { parseCsvText } from '@/lib/extrato-parser';
import { movimentosDoExtrato, paraGravar, type DestinoDoExtrato } from '@/lib/extrato-importacao';
import { prepararArquivo } from '@/lib/importacao-lote';
import { avisoLoteSobreposto, chaveDoExtrato, duplicidadesNaImportacao, lotesSobrepostos, paresNaImportacao, rotuloDoLote } from '@/lib/conciliacao-extrato';
import type { Movimento } from '@/lib/types';

// Possível duplicidade entre arquivos: mesma conta + dia + valor + sentido + histórico normalizado de uma linha de outro
// lote, mesmo com Dcto. diferente. Extratos sintéticos no layout CSV do Bradesco.
const DESTINO: DestinoDoExtrato = { conta: 'AUGUSTO CORREA / 26809-7', contaNumero: '26809-7', filial: 'Filial - Augusto Correa', empresa: 'LA' };
const csv = (linhas: string[]) => parseCsvText(['Extrato de: Agência: 1234 | Conta: 26809-7', 'Data da operação: 06/11/2026',
  'Data;Lançamento;Dcto.;Crédito (R$);Débito (R$);Saldo (R$)', ...linhas].join('\n'));
const LOTE_1 = 'LOTE-1793700000000';
/** Primeiro arquivo, como gravado (lote próprio). */
const gravarPrimeiro = (linhas: string[], lote = LOTE_1): Movimento[] =>
  movimentosDoExtrato(csv(linhas).rows, DESTINO).movimentos.map(paraGravar).map((m, i) => ({ ...m, id: `g${i + 1}`, lote }));

const ARQUIVO_1 = [
  '02/11/2026;PIX RECEBIDO REM: CLIENTE A;111111;100,00;;',
  '03/11/2026;PAGTO ELETRON COBRANCA FORNECEDOR B;222222;;250,00;',
  '04/11/2026;TARIFA BANCARIA CESTA;333333;;10,00;',
];

describe('dois arquivos com as mesmas linhas e Dcto. diferente', () => {
  it('a segunda importação marca as 3 linhas como possível duplicidade e não importa nenhuma', () => {
    const gravados = gravarPrimeiro(ARQUIVO_1);
    // mesmas linhas, outra numeração de Dcto. (PDF × CSV, por exemplo) e outra pontuação/acentuação no histórico
    const r = csv(['02/11/2026;PIX RECEBIDO  REM. CLIENTE A;900001;100,00;;', '03/11/2026;PAGTO ELETRON COBRANÇA FORNECEDOR B;900002;;250,00;', '04/11/2026;TARIFA BANCÁRIA CESTA;900003;;10,00;']);
    // sem a regra nova, o Dcto. diferente faria as 3 linhas parecerem novas
    expect(paresNaImportacao(movimentosDoExtrato(r.rows, DESTINO).movimentos as any[], gravados as any[]).size).toBe(0);
    const p = prepararArquivo(r.rows, DESTINO, gravados, r.dataOperacao);
    expect(p.duplicidade).toHaveLength(3);
    expect(p.envio).toHaveLength(0);
    expect(p.sobrepostos).toEqual([{ lote: LOTE_1, rotulo: rotuloDoLote(LOTE_1), de: '2026-11-02', ate: '2026-11-04', linhas: 3, repetidas: 3 }]);
    expect(rotuloDoLote(LOTE_1)).toMatch(/^LOTE-1793700000000 \(importado em \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}\)$/);
    expect(avisoLoteSobreposto(p.sobrepostos[0]!)).toContain('de 02/11/2026 a 04/11/2026 (3 linha(s)). Linhas deste arquivo repetidas nele: 3.');
  });

  it('arquivo que traz as mesmas linhas mais uma tarifa nova: importa só a tarifa', () => {
    const gravados = gravarPrimeiro(ARQUIVO_1);
    const r = csv([...ARQUIVO_1.map(l => l.replace(/;(\d{6});/, ';9$1;')), '05/11/2026;TARIFA BANCARIA PIX;444444;;0,50;']);
    const p = prepararArquivo(r.rows, DESTINO, gravados, r.dataOperacao);
    expect(p.duplicidade).toHaveLength(3);
    expect(p.envio.map(m => [m.dataPagamento, m.valor, m.item])).toEqual([['2026-11-05', 0.5, expect.stringContaining('TARIFA BANCARIA PIX')]]);
    expect(p.sobrepostos.map(l => [l.lote, l.repetidas])).toEqual([[LOTE_1, 3]]);
  });

  it('n-ésima ocorrência: 2 tarifas iguais no arquivo e 1 no lote anterior → 1 possível duplicidade e 1 nova', () => {
    const gravados = gravarPrimeiro(['04/11/2026;TARIFA BANCARIA CESTA;333333;;10,00;']);
    const r = csv(['04/11/2026;TARIFA BANCARIA CESTA;900001;;10,00;', '04/11/2026;TARIFA BANCARIA CESTA;900002;;10,00;']);
    const p = prepararArquivo(r.rows, DESTINO, gravados, r.dataOperacao);
    expect([p.duplicidade.length, p.envio.length]).toEqual([1, 1]);
    // as duas já gravadas (lote anterior com as duas): nenhuma nova
    const dois = [...gravados, { ...gravados[0]!, id: 'g9' }];
    expect(prepararArquivo(r.rows, DESTINO, dois, r.dataOperacao).duplicidade).toHaveLength(2);
  });
});

describe('fora da regra', () => {
  const r = csv(['04/11/2026;TARIFA BANCARIA CESTA;900001;;10,00;']);
  const novos = movimentosDoExtrato(r.rows, DESTINO).movimentos;
  const [gravado] = gravarPrimeiro(['04/11/2026;TARIFA BANCARIA CESTA;333333;;10,00;']);

  it('lançamento manual com o mesmo histórico, dia e valor não conta como duplicidade', () => {
    const manual = { ...gravado!, id: 'man-1', origem: 'manual', lote: undefined } as Movimento;
    expect(duplicidadesNaImportacao(novos as any[], [manual] as any[]).size).toBe(0);
    expect(lotesSobrepostos(novos as any[], [manual] as any[])).toEqual([]);
  });

  it('linha de outra conta não conta; outro dia, valor ou sentido também não', () => {
    const outraConta = { ...gravado!, banco: 'OUTRA CONTA / 11111-1' };
    expect(duplicidadesNaImportacao(novos as any[], [outraConta] as any[]).size).toBe(0);
    expect(lotesSobrepostos(novos as any[], [outraConta] as any[])).toEqual([]);
    for (const x of [{ dataPagamento: '2026-11-05' }, { valor: 10.01 }, { formaPagamento: 'ENTRADA', classificacao: 'RECEITAS' }])
      expect(duplicidadesNaImportacao(novos as any[], [{ ...gravado!, ...x }] as any[]).size).toBe(0);
  });

  it('linhas do mesmo lote (mesmo arquivo) não são duplicidade entre si', () => {
    const doMesmoLote = { ...gravado!, lote: (novos[0] as any).lote };
    expect(duplicidadesNaImportacao(novos as any[], [doMesmoLote] as any[]).size).toBe(0);
  });

  it('chave: sem acento, espaços e pontuação; o sufixo " - <plano>" da importação não entra', () => {
    const a = { ...gravado!, item: 'TARIFA BANCÁRIA, CESTA - Tarifas Bancárias' };
    const b = { ...gravado!, item: 'tarifa  bancaria cesta - SAÍDA' };
    expect(chaveDoExtrato(a as any)).toBe(chaveDoExtrato(b as any));
    expect(chaveDoExtrato(a as any)).toBe('2026-11-04|1000|saida|TARIFABANCARIACESTA');
  });

  it('linha já conciliada (valor 0 e valorOriginal) do lote anterior também conta', () => {
    const conciliada = { ...gravado!, valor: 0, valorOriginal: 10, status: 'conciliado', vinculadoA: 'x' };
    expect(duplicidadesNaImportacao(novos as any[], [conciliada] as any[]).size).toBe(1);
  });
});
