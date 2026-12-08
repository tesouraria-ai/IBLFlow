import { describe, it, expect } from 'vitest';
import { documentoNoHistorico, historicosParecidos, MOTIVO_DCTO_FORMATOS, paresNaImportacao, rotuloDoParImportacao } from '@/lib/conciliacao-extrato';
import { movimentosDoExtrato, paraGravar } from '@/lib/extrato-importacao';
import { separarDuplicadas } from '@/lib/extrato-duplicadas';
import { prepararArquivo } from '@/lib/importacao-lote';

// Dcto. diferente entre o PDF e o CSV do Bradesco. Caso real (IMPERATRIZ / 40983-9, 06/11/2026, saída 5.197,04): no app,
// importado do PDF, "PARCELA OPER CREDITO", Dcto 6338957, já conciliado; no CSV, "PARCELA OPER CREDITO CONTR 006338957
// PARC 017/036" com outro Dcto. (o número do CSV aqui é ilustrativo).
const CONTA = 'IMPERATRIZ / 40983-9';
const DESTINO = { conta: CONTA, contaNumero: '40983-9', filial: 'Filial - Imperatriz', empresa: 'RA' };
const doApp = {
  id: 'mw9iqx8kqu6kb2j0', banco: CONTA, origem: 'extrato', status: 'conciliado', formaPagamento: 'SAÍDA', classificacao: 'DESPESAS FINANCEIRAS',
  item: 'PARCELA OPER CREDITO - SAÍDA', historicoBanco: 'PARCELA OPER CREDITO', documentoBanco: { documento: '6338957' },
  valor: 5197.04, dataPagamento: '2026-11-06', dataLancamento: '2026-11-06', conciliadoPor: 'Analista Teste', conciliadoEm: '2026-11-07T13:00:00Z',
} as any;
/** Linhas do CSV, montadas pelo mesmo leitor da importação. */
const doCsv = (...linhas: { historico: string; dcto: string; debito?: string; credito?: string; data?: string }[]) =>
  movimentosDoExtrato(linhas.map(l => ({ DATA: l.data ?? '06/11/2026', LANCAMENTO: l.historico, DCTO: l.dcto, DEBITO: l.debito ?? '', CREDITO: l.credito ?? '' })), DESTINO).movimentos.map(paraGravar);

describe('Dcto. diferente entre PDF e CSV', () => {
  it('caso real: o Dcto. do app aparece no histórico do CSV → "Já conciliado" (não é criado)', () => {
    const [novo] = doCsv({ historico: 'PARCELA OPER CREDITO CONTR 006338957 PARC 017/036', dcto: '4098399', debito: '5197,04' });
    const pares = paresNaImportacao([novo], [doApp]);
    const p = pares.get(String(novo.id))!;
    expect(p).toMatchObject({ tipo: 'exato' });
    expect(p.par.id).toBe('mw9iqx8kqu6kb2j0');
    expect(rotuloDoParImportacao(p.par, p.tipo).texto).toBe('Já conciliado por Analista Teste em 07/11/2026 10:00');
    // tela em lote: a linha conta como "já importada" e não vai para o envio
    const preparo = prepararArquivo([{ DATA: '06/11/2026', LANCAMENTO: 'PARCELA OPER CREDITO CONTR 006338957 PARC 017/036', DCTO: '4098399', DEBITO: '5197,04' }], DESTINO, [doApp], '07/11/2026');
    expect([preparo.jaExistiam, preparo.envio.length]).toEqual([1, 0]);
  });

  it('(b) mesmo tipo e histórico curto dentro do completo, sem o Dcto. no histórico → "Conferir" com o motivo', () => {
    const app = { ...doApp, id: 'pdf-2', status: 'pendente', historicoBanco: undefined, item: 'PARCELA OPER CREDITO - SAÍDA', documentoBanco: { documento: '1111111' } };
    const [novo] = doCsv({ historico: 'PARCELA OPER CREDITO CONTR 009999999 PARC 001/036', dcto: '2222222', debito: '5197,04' });
    const p = paresNaImportacao([novo], [app]).get(String(novo.id))!;
    expect(p).toMatchObject({ tipo: 'conferir', motivo: MOTIVO_DCTO_FORMATOS });
    expect(rotuloDoParImportacao(p.par, p.tipo, p.motivo).tooltip).toContain(MOTIVO_DCTO_FORMATOS);
  });

  it('duas tarifas de 0,50 no mesmo dia com Dcto. diferente e o mesmo histórico curto continuam "Novo"', () => {
    const tarifa = { ...doApp, id: 'tar-1', status: 'pendente', item: 'TARIFA BANCARIA PIX - Tarifas Bancárias', historicoBanco: undefined, documentoBanco: { documento: '7000001' }, valor: 0.5, classificacao: 'DESPESAS FINANCEIRAS' };
    const novas = doCsv({ historico: 'TARIFA BANCARIA PIX', dcto: '7000002', debito: '0,50' }, { historico: 'TARIFA BANCARIA PIX', dcto: '7000003', debito: '0,50' });
    expect(paresNaImportacao(novas, [tarifa]).size).toBe(0);
    expect(separarDuplicadas(novas, [tarifa]).novas).toHaveLength(2);
  });

  it('mesmo valor e dia, históricos sem relação e Dcto. diferente → "Novo"', () => {
    const outro = { ...doApp, id: 'pix-1', status: 'pendente', item: 'PIX ENVIADO FORNECEDOR ALFA - SAÍDA', historicoBanco: undefined, documentoBanco: { documento: '5550001' } };
    const [novo] = doCsv({ historico: 'PAGTO ELETRON COBRANCA FORNECEDOR BETA', dcto: '5550002', debito: '5197,04' });
    expect(paresNaImportacao([novo], [outro]).size).toBe(0);
    expect(separarDuplicadas([novo], [outro]).novas).toHaveLength(1);
  });

  it('servidor (mesma regra a): a linha do CSV do caso real é recusada como duplicada; a (b) não é recusada', () => {
    const [novo] = doCsv({ historico: 'PARCELA OPER CREDITO CONTR 006338957 PARC 017/036', dcto: '4098399', debito: '5197,04' });
    expect(separarDuplicadas([novo], [doApp]).duplicadas.map(d => d.existente)).toEqual(['mw9iqx8kqu6kb2j0']);
    const [b] = doCsv({ historico: 'PARCELA OPER CREDITO CONTR 009999999 PARC 001/036', dcto: '2222222', debito: '5197,04' });
    expect(separarDuplicadas([b], [{ ...doApp, documentoBanco: { documento: '1111111' } }]).novas).toHaveLength(1);
  });

  it('regras auxiliares: zeros à esquerda, números curtos não contam, históricos idênticos não são "parecidos"', () => {
    expect(documentoNoHistorico('6338957', { item: 'PARCELA OPER CREDITO CONTR 006338957 PARC 017/036 - SAÍDA', origem: 'extrato' } as any)).toBe(true);
    expect(documentoNoHistorico('0017', { item: 'PARCELA 017/036', origem: 'extrato' } as any)).toBe(false);          // menos de 5 dígitos
    expect(historicosParecidos({ item: 'PARCELA OPER CREDITO - SAÍDA', origem: 'extrato' } as any, { item: 'PARCELA OPER CREDITO CONTR 1 - X', origem: 'extrato' } as any)).toBe(true);
    expect(historicosParecidos({ item: 'TARIFA BANCARIA PIX - A', origem: 'extrato' } as any, { item: 'TARIFA BANCARIA PIX - B', origem: 'extrato' } as any)).toBe(false);
  });
});
