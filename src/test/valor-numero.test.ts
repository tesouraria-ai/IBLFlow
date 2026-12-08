import { describe, it, expect } from 'vitest';
import { lerValorNumero } from '@/lib/valor-numero';
import { converterValor } from '@/lib/importacao-planilha';
import { valorExtrato } from '@/lib/extrato-parser';
import { valorBrasil } from '@/lib/extrato-mercado-pago';
import { corrigirAcentos, decodificarBytesExtrato } from '@/lib/texto-extrato';

describe('leitura única de valor', () => {
  it.each([
    ['1.234,56', 1234.56], ['1,234.56', 1234.56], ['12.345', 12345], ['-0.2', -0.2], ['106.85', 106.85],
    ['106,85', 106.85], ['1.234', 1234], ['12.345.678', 12345678], ['0.00', 0], ['-177.99', -177.99],
    ['R$ 1.234,50', 1234.5], ['(0,01)', -0.01], ['0,01-', -0.01], ['−5,00', -5], [' 2.000,00 ', 2000], [1.5, 1.5],
  ])('%s → %s', (texto, esperado) => {
    expect(lerValorNumero(texto)).toBe(esperado);
  });
  it('sem número → null', () => {
    expect(lerValorNumero('')).toBeNull();
    expect(lerValorNumero('abc')).toBeNull();
    expect(lerValorNumero(null)).toBeNull();
  });
  it('os leitores antigos usam a mesma regra (planilha, extrato, Mercado Pago)', () => {
    expect(converterValor('106.85')).toBe(106.85);
    expect(converterValor('-0,01')).toBe(-0.01);
    expect(valorExtrato('-106.85')).toBe(-106.85);
    expect(valorExtrato('106,85')).toBe(106.85);
    expect(valorBrasil('-1.234,56')).toBe(-1234.56);
  });
});

describe('texto: codificação e acentos', () => {
  const UTF8 = (t: string) => new TextEncoder().encode(t);
  it('UTF-8 com BOM: BOM removido, acentos preservados', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...UTF8('Descrição')]);
    expect(decodificarBytesExtrato(bytes)).toBe('Descrição');
  });
  it('Windows-1252 (bytes que não são UTF-8 válido) é decodificado como Windows-1252', () => {
    const bytes = Uint8Array.from('Descrição;Serviços'.split('').map(c => c.charCodeAt(0)));
    expect(decodificarBytesExtrato(bytes)).toBe('Descrição;Serviços');
  });
  it('UTF-8 lido como Latin-1 é desfeito (DescriÃ§Ã£o, ServiÃ§os, TransaÃ§Ã£o)', () => {
    const corrompido = Array.from(UTF8('Descrição;Serviços Transação'), x => String.fromCharCode(x)).join('');
    expect(corrompido).toContain('DescriÃ§Ã£o');
    expect(corrigirAcentos(corrompido)).toBe('Descrição;Serviços Transação');
  });
  it('texto sem o padrão ou com caractere fora do Latin-1 fica como está', () => {
    expect(corrigirAcentos('Descrição normal')).toBe('Descrição normal');
    expect(corrigirAcentos('Ã€ mistura ☃')).toBe('Ã€ mistura ☃');
  });
});
