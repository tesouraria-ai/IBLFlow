import { describe, it, expect } from 'vitest';
import { dividirEmpresas, normalizarCadastroCobranca, validarCadastroCobranca, type CadastroCobranca } from '@/lib/cobranca-cadastro';

// Dados sintéticos. Empresas do cadastro usam nomes como no catálogo (LA TELECOM); lançamentos usam o nome curto (LA).
const EMPRESAS = ['ALFA', 'BETA', 'LA TELECOM', 'IBL'];
const base = (): CadastroCobranca => ({
  analistas: [{ usuario: 'u-ana', nome: 'Ana', nomes: ['ANA SILVA'] }, { usuario: 'u-bia', nomes: ['BIA'] }],
  atribuicoes: [{ usuario: 'u-ana', empresas: ['ALFA'] }, { usuario: 'u-bia', empresas: ['ALFA'], filial: 'Filial - X' }],
  feriados: ['2026-12-25'],
});

describe('lista de empresas da atribuição', () => {
  it('aceita texto separado por vírgula, ponto e vírgula ou quebra de linha; tira vazios e repetidos', () => {
    expect(dividirEmpresas('IBL NET, ML NET; NET PARA\nLA,')).toEqual(['IBL NET', 'ML NET', 'NET PARA', 'LA']);
    expect(dividirEmpresas(['ALFA', ' alfa ', ''])).toEqual(['ALFA']);
    expect(dividirEmpresas(undefined)).toEqual([]);
  });

  it('normaliza a atribuição antiga (texto com vírgula final) para a lista', () => {
    const c = normalizarCadastroCobranca({ ...base(), atribuicoes: [{ usuario: 'u-ana', empresas: 'ATALAIA,' as unknown as string[] }] });
    expect(c.atribuicoes[0]!.empresas).toEqual(['ATALAIA']);
  });

  it('uma atribuição com várias empresas é válida', () => {
    const c = base();
    c.atribuicoes = [{ usuario: 'u-ana', empresas: ['ALFA', 'BETA'] }];
    expect(validarCadastroCobranca(c, EMPRESAS)).toEqual([]);
  });

  it('empresa que não está no cadastro bloqueia o salvamento (o recálculo só avisa)', () => {
    const c = base();
    c.atribuicoes = [{ usuario: 'u-ana', empresas: ['ALFA', 'ZETA'] }];
    expect(validarCadastroCobranca(c, EMPRESAS).join(' ')).toMatch(/"ZETA" não está cadastrada/);
  });

  it('alias do nome curto (LA) casa com o cadastro (LA TELECOM)', () => {
    const c = base();
    c.atribuicoes = [{ usuario: 'u-ana', empresas: ['LA'] }];
    expect(validarCadastroCobranca(c, EMPRESAS)).toEqual([]);
  });

  it('sem lista de empresas cadastradas, a empresa não é bloqueada', () => {
    const c = base();
    c.atribuicoes = [{ usuario: 'u-ana', empresas: ['ZETA'] }];
    expect(validarCadastroCobranca(c, [])).toEqual([]);
  });
});

describe('validação do cadastro da cobrança', () => {
  it('cadastro coerente passa', () => {
    expect(validarCadastroCobranca(base(), EMPRESAS)).toEqual([]);
  });

  it('o mesmo nome em dois analistas é ambíguo e bloqueia (sem diferenciar maiúsculas)', () => {
    const c = base();
    c.analistas[1]!.nomes = ['ana silva'];
    expect(validarCadastroCobranca(c, EMPRESAS).join(' ')).toMatch(/mais de um analista/);
  });

  it('atribuição para quem não é analista, ou sem empresa, bloqueia', () => {
    const c = base();
    c.atribuicoes.push({ usuario: 'u-fora', empresas: ['BETA'] });
    c.atribuicoes.push({ usuario: 'u-ana', empresas: [] });
    const erros = validarCadastroCobranca(c, EMPRESAS).join(' ');
    expect(erros).toMatch(/não é analista/);
    expect(erros).toMatch(/sem empresa/);
  });

  it('dois analistas para o mesmo escopo (empresa, filial, sistema) bloqueia; escopos diferentes passam', () => {
    const c = base();
    c.atribuicoes.push({ usuario: 'u-bia', empresas: ['alfa'] });
    expect(validarCadastroCobranca(c, EMPRESAS).join(' ')).toMatch(/mais de um analista para o mesmo escopo/);
    const d = base();
    d.atribuicoes.push({ usuario: 'u-bia', empresas: ['ALFA'], sistema: 'IXC' });
    expect(validarCadastroCobranca(d, EMPRESAS)).toEqual([]);
  });

  it('feriado inválido bloqueia; duplicado é tirado na normalização', () => {
    const c = base();
    c.feriados = ['2026-13-01'];
    expect(validarCadastroCobranca(c, EMPRESAS).join(' ')).toMatch(/Feriado inválido/);
    expect(normalizarCadastroCobranca({ ...base(), feriados: ['2026-12-25', ' 2026-12-25 '] }).feriados).toEqual(['2026-12-25']);
  });

  it('analista sem nome de conciliação bloqueia', () => {
    const c = base();
    c.analistas[1]!.nomes = [];
    expect(validarCadastroCobranca(c, EMPRESAS).join(' ')).toMatch(/sem nomes de conciliação/);
  });
});
