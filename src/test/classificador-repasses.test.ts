import { describe, it, expect } from 'vitest';
import { classificarMovimento } from '@/lib/classificador';
import { classificacaoAutomatica } from '@/lib/conciliacao-regras';
import { erroSentidoClassificacao } from '@/lib/utils';

// Históricos sintéticos (números de documento e nomes inventados).
const C = { classificacao: 'REPASSES ( C )', planoContas: 'Transferencias bancarias entre filiais' };
const D = { classificacao: 'REPASSES ( D )', planoContas: 'Transferencias bancarias entre filiais' };
const cls = (historico: string, fluxo: 'ENTRADA' | 'SAÍDA') => classificarMovimento(historico, fluxo, 'CONTA TESTE / 99999-9');

describe('classificação automática: repasses do extrato', () => {
  it('"TRANSF.EXCEDENTE GARANTIA" na saída → REPASSES ( D ); na entrada continua REPASSES ( C )', () => {
    expect(cls('TRANSF.EXCEDENTE GARANTIA 123456', 'SAÍDA')).toMatchObject(D);
    expect(cls('transf. excedente garantia 123456', 'SAÍDA')).toMatchObject(D);
    expect(cls('TRANSF.EXCEDENTE GARANTIA 123456', 'ENTRADA')).toMatchObject(C);
  });

  it('"TRANSF da PARA INOVAÇÕES" na entrada → REPASSES ( C )', () => {
    expect(cls('TRANSF da PARA INOVAÇÕES 7890', 'ENTRADA')).toMatchObject(C);
    expect(cls('TRANSF DA PARA INOVACOES', 'ENTRADA')).toMatchObject(C);
    // na saída esta regra não vale (não vira C)
    expect(cls('TRANSF da PARA INOVAÇÕES 7890', 'SAÍDA').classificacao).not.toBe('REPASSES ( C )');
  });

  it('"NET PARA": saída → REPASSES ( D ); entrada → REPASSES ( C ), com ou sem TED/TRANSF', () => {
    expect(cls('PIX ENVIADO 555 NET PARA LTDA', 'SAÍDA')).toMatchObject(D);
    expect(cls('TED 555 NET PARA', 'SAÍDA')).toMatchObject(D);
    expect(cls('PAGAMENTO NET PARA', 'SAÍDA')).toMatchObject(D);
    expect(cls('PIX RECEBIDO REM NET PARA LTDA', 'ENTRADA')).toMatchObject(C);
    expect(cls('TED 555 NET PARA', 'ENTRADA')).toMatchObject(C);
    expect(cls('credito net para', 'ENTRADA')).toMatchObject(C);
    // palavra inteira: "INTERNET PARA" não é NET PARA, nos dois sentidos
    expect(cls('PAGAMENTO INTERNET PARA CLIENTE', 'SAÍDA').classificacao).not.toMatch(/^REPASSES/);
    expect(cls('PIX RECEBIDO REM INTERNET PARA CLIENTE', 'ENTRADA').classificacao).not.toMatch(/^REPASSES/);
  });

  it('a grafia gravada é exatamente "REPASSES ( C )" / "REPASSES ( D )" e o sentido confere', () => {
    const casos: [string, 'ENTRADA' | 'SAÍDA'][] = [['TRANSF.EXCEDENTE GARANTIA 1', 'SAÍDA'], ['TRANSF da PARA INOVAÇÕES', 'ENTRADA'], ['PIX ENVIADO NET PARA', 'SAÍDA'], ['PIX RECEBIDO REM NET PARA', 'ENTRADA']];
    for (const [h, f] of casos) {
      const r = cls(h, f);
      expect(['REPASSES ( C )', 'REPASSES ( D )']).toContain(r.classificacao);
      expect(erroSentidoClassificacao(r.classificacao, f === 'ENTRADA' ? 'entrada' : 'saida')).toBeNull();
    }
  });

  it('Conciliação ("Criar lançamento e conciliar"): a linha do extrato sem classificação recebe a mesma regra', () => {
    const linha = (item: string, fluxo: 'ENTRADA' | 'SAÍDA') => ({ id: 'e', origem: 'extrato' as const, item, formaPagamento: fluxo, valor: 10, classificacao: '', planoContas: '' });
    expect(classificacaoAutomatica(linha('TRANSF.EXCEDENTE GARANTIA 9', 'SAÍDA'))).toEqual(D);
    expect(classificacaoAutomatica(linha('TRANSF da PARA INOVAÇÕES', 'ENTRADA'))).toEqual(C);
    expect(classificacaoAutomatica(linha('PIX ENVIADO NET PARA', 'SAÍDA'))).toEqual(D);
    expect(classificacaoAutomatica(linha('PIX RECEBIDO REM NET PARA', 'ENTRADA'))).toEqual(C);
    // lançamento que já tem classificação não é alterado
    expect(classificacaoAutomatica({ ...linha('PIX ENVIADO NET PARA', 'SAÍDA'), classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Honorários' }))
      .toEqual({ classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Honorários' });
  });
});
