import { describe, it, expect } from 'vitest';
import { buscaBateValor, lerValorBuscado } from '@/lib/busca-valor';

describe('buscaBateValor — formatos digitados', () => {
  it('acha 683,58 com vírgula ou ponto decimal', () => {
    expect(buscaBateValor('683,58', 683.58)).toBe(true);
    expect(buscaBateValor('683.58', 683.58)).toBe(true);
  });

  it('valores com milhar: "1.234,56" e "1234,56" acham o mesmo lançamento', () => {
    expect(buscaBateValor('1.234,56', 1234.56)).toBe(true);
    expect(buscaBateValor('1234,56', 1234.56)).toBe(true);
    expect(buscaBateValor('1234.56', 1234.56)).toBe(true);
    expect(buscaBateValor('1.234,56', 1234.5)).toBe(false);
  });

  it('milhar com vários grupos: "1.234.567,89"', () => {
    expect(buscaBateValor('1.234.567,89', 1234567.89)).toBe(true);
  });

  it('milhar sem centavos: "1.234" acha 1234', () => {
    expect(buscaBateValor('1.234', 1234)).toBe(true);
    expect(buscaBateValor('1.234', 1234.5)).toBe(true); // só a parte inteira
    expect(buscaBateValor('1.234', 1235)).toBe(false);
  });

  it('aceita com e sem R$ e espaços à vontade', () => {
    expect(buscaBateValor('R$ 683,58', 683.58)).toBe(true);
    expect(buscaBateValor('R$683,58', 683.58)).toBe(true);
    expect(buscaBateValor('  R$  1.234,56 ', 1234.56)).toBe(true);
    expect(buscaBateValor('6 8 3 , 5 8', 683.58)).toBe(true);
    expect(buscaBateValor('r$ 683,58', 683.58)).toBe(true);
  });

  it('só a parte inteira acha qualquer valor com essa parte inteira', () => {
    expect(buscaBateValor('683', 683.58)).toBe(true);
    expect(buscaBateValor('683', 683)).toBe(true);
    expect(buscaBateValor('683', 683.99)).toBe(true);
    expect(buscaBateValor('683', 1683.58)).toBe(false);
    expect(buscaBateValor('683', 68.35)).toBe(false);
  });

  it('vírgula sem dígitos depois conta como só a parte inteira (enquanto digita)', () => {
    expect(buscaBateValor('683,', 683.58)).toBe(true);
    expect(buscaBateValor('683,', 684)).toBe(false);
  });

  it('centavos digitados exigem o valor exato', () => {
    expect(buscaBateValor('683,5', 683.5)).toBe(true);
    expect(buscaBateValor('683,50', 683.5)).toBe(true);
    expect(buscaBateValor('683,58', 683.5)).toBe(false);
    expect(buscaBateValor('683,00', 683)).toBe(true);
  });
});

describe('buscaBateValor — texto que não é número', () => {
  it('palavras e textos mistos não acham valor nenhum', () => {
    expect(buscaBateValor('aluguel', 683.58)).toBe(false);
    expect(buscaBateValor('abc', 683)).toBe(false);
    expect(buscaBateValor('12a', 12)).toBe(false);
    expect(buscaBateValor('R$', 683.58)).toBe(false);
  });

  it('formatos inválidos não viram número', () => {
    expect(buscaBateValor('1,2,3', 1.23)).toBe(false);
    expect(buscaBateValor('12.34.56', 123456)).toBe(false);
    expect(buscaBateValor('1.2345,6', 12345.6)).toBe(false);
    expect(buscaBateValor('-', 0)).toBe(false);
    expect(buscaBateValor(',', 0)).toBe(false);
  });

  it('texto vazio nunca acha valor', () => {
    expect(buscaBateValor('', 683.58)).toBe(false);
    expect(buscaBateValor('   ', 683.58)).toBe(false);
  });
});

describe('buscaBateValor — valor guardado como texto', () => {
  it('acha valor vindo como texto "683.58"', () => {
    expect(buscaBateValor('683,58', '683.58')).toBe(true);
    expect(buscaBateValor('683', '683.58')).toBe(true);
    expect(buscaBateValor('1.234,56', '1234.56')).toBe(true);
  });

  it('valor de texto em formato pt-BR também é lido', () => {
    expect(buscaBateValor('1234,56', '1.234,56')).toBe(true);
  });

  it('valor de texto inválido, vazio ou ausente não acha nada', () => {
    expect(buscaBateValor('0', '')).toBe(false);
    expect(buscaBateValor('0', null)).toBe(false);
    expect(buscaBateValor('0', undefined)).toBe(false);
    expect(buscaBateValor('683', 'abc')).toBe(false);
  });
});

describe('buscaBateValor — valor negativo', () => {
  it('sem sinal, acha o valor negativo de mesmo módulo', () => {
    expect(buscaBateValor('683,58', -683.58)).toBe(true);
    expect(buscaBateValor('683', -683.58)).toBe(true);
    expect(buscaBateValor('683', '-683.58')).toBe(true);
  });

  it('com "-", só acha valor negativo', () => {
    expect(buscaBateValor('-683,58', -683.58)).toBe(true);
    expect(buscaBateValor('-R$ 683,58', -683.58)).toBe(true);
    expect(buscaBateValor('-683,58', 683.58)).toBe(false);
    expect(buscaBateValor('-683', '683.58')).toBe(false);
    expect(buscaBateValor('-683', '-683.58')).toBe(true);
  });
});

describe('lerValorBuscado', () => {
  it('lê o sinal, a parte inteira e os centavos', () => {
    expect(lerValorBuscado('-1.234,5')).toEqual({ negativo: true, inteiro: 1234, centavos: 50 });
    expect(lerValorBuscado('683')).toEqual({ negativo: false, inteiro: 683, centavos: null });
    expect(lerValorBuscado('1234.56')).toEqual({ negativo: false, inteiro: 1234, centavos: 56 });
    expect(lerValorBuscado('oi')).toBeNull();
  });
});
