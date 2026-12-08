import { describe, it, expect } from 'vitest';
import { contaPertenceEmpresa, empresaDaConta, empresaDoContexto, filiaisDoGrupo, filialDaConta, grupoCanonico } from '@/lib/utils';

// Conta 40983-9 (Imperatriz, ag. 2365) é da RA (CNPJ 55.242.139/0001-33), não da IBL NET.
describe('conta IMPERATRIZ / 40983-9', () => {
  it('é da RA, filial Imperatriz', () => {
    expect(empresaDaConta('IMPERATRIZ / 40983-9')).toBe('RA');
    expect(filialDaConta('IMPERATRIZ / 40983-9')).toBe('Filial - Imperatriz');
    expect(empresaDoContexto('Filial - Imperatriz', 'IMPERATRIZ / 40983-9')).toBe('RA');
  });
  it('a Imperatriz da IBL (5153-5) continua na IBL NET, inclusive só pela filial', () => {
    expect(empresaDaConta('IMPERATRIZ / 5153-5')).toBe('IBL NET');
    expect(grupoCanonico(empresaDoContexto('Filial - Imperatriz (IBL)', ''))).toBe('IBL NET');
  });
});

describe('mapa de contas: NET PARA e Itinga', () => {
  it('26497-0 é NET PARA, filial Paragominas (NET PARA)', () => {
    expect(empresaDaConta('PARAGOMINAS (NET PARA) / 26497-0')).toBe('NET PARA');
    expect(filialDaConta('PARAGOMINAS (NET PARA) / 26497-0')).toBe('Filial - Paragominas (NET PARA)');
    expect(contaPertenceEmpresa({ nome: 'PARAGOMINAS (NET PARA) / 26497-0' }, 'NET PARA')).toBe(true);
    expect(contaPertenceEmpresa({ nome: 'PARAGOMINAS (NET PARA) / 26497-0' }, 'IBL NET')).toBe(false);
  });

  it('Itinga existe em duas empresas: a conta decide (40979-0 = M2, 301-8 = RA), a filial sozinha não', () => {
    expect(empresaDaConta('ITINGA / 40979-0')).toBe('M2');
    expect(empresaDaConta('ITINGA / 301-8')).toBe('RA');
    expect(filialDaConta('ITINGA / 40979-0')).toBe('Filial - Itinga');
    expect(filialDaConta('ITINGA / 301-8')).toBe('Filial - Itinga');
    expect(empresaDoContexto('Filial - Itinga', 'ITINGA / 40979-0')).toBe('M2');
    expect(empresaDoContexto('Filial - Itinga', 'ITINGA / 301-8')).toBe('RA');
    expect(empresaDoContexto('Filial - Itinga', '')).toBeUndefined();
    expect(contaPertenceEmpresa({ nome: 'ITINGA / 40979-0', filial: 'Filial - Itinga' }, 'M2')).toBe(true);
    expect(contaPertenceEmpresa({ nome: 'ITINGA / 40979-0', filial: 'Filial - Itinga' }, 'RA')).toBe(false);
    expect(contaPertenceEmpresa({ nome: 'ITINGA / 301-8', filial: 'Filial - Itinga' }, 'RA')).toBe(true);
  });

  it('a filial Itinga continua nas listas de filiais da RA e da M2 (sem mudança)', () => {
    expect(filiaisDoGrupo('RA')).toContain('Filial - Itinga');
    expect(filiaisDoGrupo('M2')).toContain('Filial - Itinga');
  });
});
