import { describe, it, expect } from 'vitest';
import { normalizarCadastroCobranca, validarCadastroCobranca, type CadastroCobranca } from '@/lib/cobranca-cadastro';
import { alternarEmpresa, dosCartoes, empresasSemAnalista, paraCartoes, removerCartao } from '@/lib/cobranca-cartoes';

// Formato gravado (antigo e atual): lista de analistas e lista plana de atribuições. Dados sintéticos.
const EMPRESAS = ['ALFA', 'BETA', 'GAMA', 'LA TELECOM'];
const gravado = (): CadastroCobranca => ({
  analistas: [{ usuario: 'u-ana', nome: 'Ana', nomes: ['ANA SILVA'] }, { usuario: 'u-bia', nomes: ['BIA'] }],
  atribuicoes: [
    { usuario: 'u-ana', empresas: ['ALFA'], filial: 'Filial - X' },
    { usuario: 'u-ana', empresas: ['GAMA'], sistema: 'SISGP' },
    { usuario: 'u-bia', empresas: ['BETA', 'LA TELECOM'], sistema: 'IXC' },
  ],
  feriados: ['2026-12-25'],
});

describe('cartões: carga do formato gravado (chips e exceções)', () => {
  it('atribuições sem filial com o sistema principal viram chips; com filial ou outro sistema viram exceções', () => {
    const [ana] = paraCartoes(gravado());
    expect(ana.usuario).toBe('u-ana');
    // principal: GAMA (SISGP, sem filial). ALFA tem filial, então é exceção.
    expect(ana.empresas).toEqual(['GAMA']);
    expect(ana.sistema).toBe('SISGP');
    expect(ana.excecoes).toEqual([{ empresas: ['ALFA'], filial: 'Filial - X' }]);
    expect(ana.nome).toBe('Ana');
    expect(ana.nomes).toEqual(['ANA SILVA']);
  });

  it('sistema diferente do principal vai para exceções, sem perder a linha', () => {
    const [, bia] = paraCartoes(gravado());
    expect(bia.empresas).toEqual(['BETA', 'LA TELECOM']);
    expect(bia.sistema).toBe('IXC');
    expect(bia.excecoes).toEqual([]);
    const misto = paraCartoes({ analistas: [{ usuario: 'u-x', nomes: [] }], atribuicoes: [
      { usuario: 'u-x', empresas: ['ALFA'], sistema: 'SISGP' },
      { usuario: 'u-x', empresas: ['BETA'], sistema: 'IXC' },
      { usuario: 'u-x', empresas: ['GAMA'] },
    ] });
    // empate entre Todos, SISGP e IXC: "Todos" vence, e as linhas com sistema viram exceções
    expect(misto[0].sistema).toBeUndefined();
    expect(misto[0].empresas).toEqual(['GAMA']);
    expect(misto[0].excecoes).toEqual([{ empresas: ['ALFA'], sistema: 'SISGP' }, { empresas: ['BETA'], sistema: 'IXC' }]);
  });

  it('analista sem atribuição vira cartão sem empresas, sem exceções e sem nome se não tinha', () => {
    const [, bia] = paraCartoes({ analistas: [{ usuario: 'u-ana', nomes: ['ANA'] }, { usuario: 'u-bia', nomes: ['BIA'] }], atribuicoes: [] });
    expect(bia.empresas).toEqual([]);
    expect(bia.excecoes).toEqual([]);
    expect(bia.sistema).toBeUndefined();
    expect('nome' in bia).toBe(false);
  });
});

describe('cartões: ida e volta sem perda', () => {
  it('salvar devolve as mesmas atribuições (mesmo conjunto) e os mesmos analistas', () => {
    const original = gravado();
    const devolvido = normalizarCadastroCobranca({ ...dosCartoes(paraCartoes(original)), feriados: original.feriados });
    const esperado = normalizarCadastroCobranca(original);
    expect(devolvido.analistas).toEqual(esperado.analistas);
    expect(devolvido.atribuicoes).toHaveLength(esperado.atribuicoes.length);
    expect(devolvido.atribuicoes).toEqual(expect.arrayContaining(esperado.atribuicoes));
  });

  it('o cadastro gravado não carrega identificadores de tela', () => {
    const json = JSON.stringify(dosCartoes(paraCartoes(gravado())));
    expect(json).not.toMatch(/"id"/);
  });

  it('o cadastro montado pelos cartões passa na mesma validação do servidor', () => {
    expect(validarCadastroCobranca({ ...dosCartoes(paraCartoes(gravado())), feriados: [] }, EMPRESAS)).toEqual([]);
  });
});

describe('cartões: escopo principal e sistema', () => {
  it('o sistema do cartão vale para todas as empresas marcadas (uma atribuição com o sistema)', () => {
    const cartoes = paraCartoes({ analistas: [{ usuario: 'u-x', nomes: [] }], atribuicoes: [] });
    const marcado = [{ ...cartoes[0], empresas: ['ALFA', 'BETA'], sistema: 'IXC' as const }];
    expect(dosCartoes(marcado).atribuicoes).toEqual([{ usuario: 'u-x', empresas: ['ALFA', 'BETA'], sistema: 'IXC' }]);
  });

  it('sem sistema escolhido (Todos), a atribuição sai sem o campo sistema', () => {
    const cartoes = paraCartoes({ analistas: [{ usuario: 'u-x', nomes: [] }], atribuicoes: [] });
    const todos = [{ ...cartoes[0], empresas: ['ALFA'] }];
    expect(dosCartoes(todos).atribuicoes).toEqual([{ usuario: 'u-x', empresas: ['ALFA'] }]);
  });

  it('cartão sem empresas marcadas não gera atribuição do escopo principal', () => {
    const cartoes = paraCartoes({ analistas: [{ usuario: 'u-x', nomes: [] }], atribuicoes: [] });
    expect(dosCartoes([{ ...cartoes[0], sistema: 'SISGP' }]).atribuicoes).toEqual([]);
  });

  it('chip: alterna a empresa e mantém a ordem de quem já estava marcado', () => {
    expect(alternarEmpresa(['ALFA', 'GAMA'], 'BETA')).toEqual(['ALFA', 'GAMA', 'BETA']);
    expect(alternarEmpresa(['ALFA', 'GAMA', 'BETA'], 'GAMA')).toEqual(['ALFA', 'BETA']);
    expect(alternarEmpresa([], 'ALFA')).toEqual(['ALFA']);
  });
});

describe('cartões: regras mantidas', () => {
  it('conflito: mesma empresa, mesma filial e mesmo sistema em dois analistas bloqueia o salvamento', () => {
    const c = gravado();
    c.atribuicoes = [{ usuario: 'u-ana', empresas: ['ALFA'], filial: 'Filial - X' }, { usuario: 'u-bia', empresas: ['ALFA'], filial: 'Filial - X' }];
    const erros = validarCadastroCobranca({ ...dosCartoes(paraCartoes(c)), feriados: [] }, EMPRESAS);
    expect(erros.some(e => /tem mais de um analista para o mesmo escopo/.test(e))).toBe(true);
  });

  it('sem conflito: mesma empresa com filial ou sistema diferentes em analistas diferentes é válido', () => {
    const c = gravado();
    c.atribuicoes = [{ usuario: 'u-ana', empresas: ['ALFA'], filial: 'Filial - X' }, { usuario: 'u-bia', empresas: ['ALFA'], filial: 'Filial - Y' }, { usuario: 'u-bia', empresas: ['ALFA'], filial: 'Filial - X', sistema: 'IXC' }];
    expect(validarCadastroCobranca({ ...dosCartoes(paraCartoes(c)), feriados: [] }, EMPRESAS)).toEqual([]);
  });

  it('empresa sem nenhum analista só aparece como aviso (lista), usando o mesmo critério de grupo', () => {
    const cartoes = paraCartoes(gravado());
    // ALFA (exceção), GAMA (principal), BETA e LA TELECOM (principal de Bia) estão cobertas; DELTA não
    expect(empresasSemAnalista(cartoes, [...EMPRESAS, 'DELTA'])).toEqual(['DELTA']);
    const comAlias = paraCartoes({ analistas: [{ usuario: 'u-x', nomes: ['X'] }], atribuicoes: [{ usuario: 'u-x', empresas: ['LA'] }] });
    expect(empresasSemAnalista(comAlias, ['LA TELECOM', 'ALFA'])).toEqual(['ALFA']);
  });

  it('remover analista tira o cartão e as exceções dele (não sobra atribuição órfã)', () => {
    const cartoes = paraCartoes(gravado());
    const depois = removerCartao(cartoes, 0); // Ana
    expect(depois.map(c => c.usuario)).toEqual(['u-bia']);
    const gravadoDepois = dosCartoes(depois);
    expect(gravadoDepois.atribuicoes.some(a => a.usuario === 'u-ana')).toBe(false);
    expect(gravadoDepois.atribuicoes).toEqual([{ usuario: 'u-bia', empresas: ['BETA', 'LA TELECOM'], sistema: 'IXC' }]);
  });
});
