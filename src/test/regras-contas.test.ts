import { describe, it, expect } from 'vitest';
import type { ContaBancaria } from '@/lib/types';
import type { XlsxSheetData } from '@/lib/xlsx-parser';
import { aplicarEscolhas, chaveContaPorTexto, converterPlanilha, creditosDeFicha, criarCasadorDeBancos, NAO_EH_FICHA, CAMPOS } from '@/lib/importacao-planilha';
import { contaPelaRegra, regraDoBanco, REGRAS_DE_CONTA } from '@/lib/regras-contas';

const BANCOS: ContaBancaria[] = [
  { id: 1, nome: 'PagBank', empresaNome: 'OLIVEIRA', saldoInicial: 0 },
  { id: 2, nome: 'PagBank', empresaNome: 'RA', saldoInicial: 0 },
  { id: 3, nome: 'Vendas Online', empresaNome: 'OLIVEIRA', saldoInicial: 0 },
  { id: 4, nome: 'Vendas Online', empresaNome: 'RA', saldoInicial: 0 },
  { id: 5, nome: 'MODOBANK IBL CONTEUDOS', empresaNome: 'IBL NET', saldoInicial: 0 },
  { id: 6, nome: 'Mercado Pago', empresaNome: 'RA', saldoInicial: 0 },
  { id: 13, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', saldoInicial: 0 },
  { id: 100, nome: 'Dinheiro', tipo: 'caixa', empresaNome: 'Todas', saldoInicial: 0 },
  { id: 143, nome: 'Ficha Sócio', tipo: 'ficha', empresaNome: 'Todas', saldoInicial: 0 },
];
const CAB = Object.values(CAMPOS);
function aba(nome: string, linhas: (string | number)[][], cab: string[] = CAB): XlsxSheetData {
  return { nome, cabecalhos: cab, linhas: linhas.map((l, i) => ({ ...Object.fromEntries(cab.map((c, j) => [c, l[j] ?? ''])), __LINHA: i + 2 })) };
}
const linha = (banco: string, item: string, valor: number, grupo?: string) => {
  const l: (string | number)[] = ['15/09/2026', 'DESPESAS ADMINISTRATIVAS', 'Diversos', item, 'PIX', banco, '09/2026', '', valor, '15/09/2026'];
  return grupo === undefined ? l : [...l, grupo];
};
const EMPRESAS = ['ATALAIA', 'H3', 'IBL NET', 'LA', 'M2', 'ML NET', 'NET PARA', 'OLIVEIRA', 'RA', 'VE'];
const converter = (abas: XlsxSheetData[], bancos = BANCOS) => converterPlanilha(abas, { lote: 'IMPORT-T', casarBanco: criarCasadorDeBancos(bancos), empresas: EMPRESAS }).convertidas;

describe('regras automáticas de conta (mapa único em src/lib/regras-contas.ts)', () => {
  it('compara o banco sem maiúsculas, acentos ou espaços extras', () => {
    expect(REGRAS_DE_CONTA.map(r => r.conta)).toEqual(['PagSeguro', 'MODOBANK IBL CONTEUDOS', 'Vendas Online']);
    expect(regraDoBanco('PagSeguro Internet S/A')?.conta).toBe('PagSeguro');
    expect(regraDoBanco('  PAGSEGURO   INTERNET s/a ')?.conta).toBe('PagSeguro');
    expect(regraDoBanco('Mércado  Pago')?.conta).toBe('Vendas Online');
    expect(regraDoBanco('PAGBANK')).toBeUndefined();
  });

  it('sem a conta PagSeguro cadastrada (transição): PagSeguro → PagBank da empresa da linha (OLIVEIRA), não Vendas Online', () => {
    const [l] = converter([aba('DEMAIS', [linha('PAGSEGURO INTERNET S/A', 'tarifa', 10, 'OLIVEIRA')], [...CAB, 'Grupo'])]);
    expect(l.pendencias).toEqual([]);
    expect(l.casamento).toBe('regra automática');
    expect(l.revisao).toBe('regra');
    expect(l.contaId).toBe(1);
    expect(l.movimento).toMatchObject({ banco: 'PagBank', empresaNome: 'OLIVEIRA' });
    const [ra] = converter([aba('RA', [linha('PagSeguro Internet S/A', 'tarifa', 10)])]);
    expect(ra.contaId).toBe(2);
  });

  it('MODOBANK IBL → MODOBANK IBL CONTEUDOS; MERCADO PAGO → Vendas Online da empresa', () => {
    const [modo, mp] = converter([aba('RA', [linha('MODOBANK IBL', 'x', 5), linha('MERCADO PAGO', 'y', 7)])]);
    expect(modo.movimento.banco).toBe('MODOBANK IBL CONTEUDOS');
    expect(modo.contaId).toBe(5);
    expect(mp.movimento.banco).toBe('Vendas Online');
    expect(mp.contaId).toBe(4); // Vendas Online da RA, não a conta "Mercado Pago"
    expect([modo.pendencias, mp.pendencias]).toEqual([[], []]);
  });

  it('a conta da regra vem preenchida mas pode ser trocada', () => {
    const [mp] = converter([aba('RA', [linha('MERCADO PAGO', 'y', 7)])]);
    const [trocada] = aplicarEscolhas([mp], BANCOS, { [mp.movimento.id]: { contaId: 6 } }, {});
    expect(trocada.movimento.banco).toBe('Mercado Pago');
    expect(trocada.casamento).toBe('escolha do operador');
  });

  it('conta-alvo inexistente deixa a linha pendente e diz qual conta falta (nenhuma conta é criada)', () => {
    const semModo = BANCOS.filter(b => b.id !== 5);
    const [modo, pag] = converter([aba('DEMAIS', [linha('MODOBANK IBL', 'x', 5, 'IBL NET'), linha('PagSeguro Internet S/A', 't', 3, 'IBL NET')], [...CAB, 'Grupo'])], semModo);
    expect(modo.pendencias).toEqual(['conta']);
    expect(modo.motivoPendencia).toBe('Regra "MODOBANK IBL" → conta "MODOBANK IBL CONTEUDOS" não existe no cadastro');
    expect(pag.pendencias).toEqual(['conta']);
    expect(pag.motivoPendencia).toBe('Regra "PagSeguro Internet S/A" → conta "PagSeguro" da empresa IBL NET não existe no cadastro');
    expect(modo.movimento.banco).toBe('');
    expect(contaPelaRegra('MODOBANK IBL', 'RA', semModo)).toMatchObject({ falta: 'conta "MODOBANK IBL CONTEUDOS" não existe no cadastro' });
    expect(semModo).toHaveLength(BANCOS.length - 1);
  });
});

describe('linhas "Ficha Sócio"', () => {
  // Linha com nome de sócio que não é ficha (o operador marca "Não é ficha de sócio"). REEMBOLSO/CUSTAS já caem
  // na regra automática (src/test/ficha-sem-credito.test.ts).
  const linhas = () => converter([aba('RA', [
    linha('FICHA SÓCIO', 'Edgar Oliveira - despesa diversa', 350),
    linha('FICHA SÓCIO', 'Thiago Costa', 120),
    linha('FICHA SÓCIO', 'Aluguel pago por Edgar Ribeiro', 2500),
  ])]);

  it('aparecem para revisão, com a conta editável e o sócio preenchido quando identificado', () => {
    const [edgar, thiago, ribeiro] = linhas();
    expect([edgar.revisao, thiago.revisao, ribeiro.revisao]).toEqual(['ficha', 'ficha', 'ficha']);
    expect(edgar.socio).toBe('Edgar Oliveira Abreu');
    expect(thiago.pendencias).toEqual(['socio']);
    expect(edgar.contaId).toBe(143);
  });

  it('"Não é ficha de sócio" + conta escolhida → despesa normal na conta, sem crédito', () => {
    const [edgar, thiago] = linhas();
    const r = aplicarEscolhas([edgar, thiago], BANCOS, {
      [edgar.movimento.id]: { socio: NAO_EH_FICHA, contaId: 13 },
      [thiago.movimento.id]: { socio: NAO_EH_FICHA, contaId: 100 },
    }, {});
    expect(r[0].pendencias).toEqual([]);
    expect(r[0].movimento).toMatchObject({ banco: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', classificacao: 'DESPESAS ADMINISTRATIVAS', valor: 350 });
    expect(r[0].tipo).toBe('despesa');
    expect(r[0].socio).toBeUndefined();
    expect(r[1].movimento).toMatchObject({ banco: 'Dinheiro', empresaNome: 'RA' });
    expect(creditosDeFicha(r).creditos).toEqual([]);
  });

  it('"Não é ficha de sócio" sem conta escolhida fica pendente pedindo a conta', () => {
    const [edgar] = linhas();
    const [r] = aplicarEscolhas([edgar], BANCOS, { [edgar.movimento.id]: { socio: NAO_EH_FICHA } }, {});
    expect(r.pendencias).toEqual(['conta']);
    expect(r.motivoPendencia).toBe('Não é ficha de sócio: escolha a conta destino');
    expect(creditosDeFicha([r]).creditos).toEqual([]);
  });

  it('sócio escolhido → conta continua Ficha Sócio (143) e gera crédito, como antes', () => {
    const [, thiago, ribeiro] = linhas();
    const r = aplicarEscolhas([thiago, ribeiro], BANCOS, { [thiago.movimento.id]: { socio: 'Marcos Abreu' } }, {});
    expect(r.map(l => l.pendencias)).toEqual([[], []]);
    expect(r.map(l => l.movimento.banco)).toEqual(['Ficha Sócio', 'Ficha Sócio']);
    expect(creditosDeFicha(r).creditos.map(c => [c.socio, c.valor])).toEqual([['Marcos Abreu', 120], ['Edgar Ribeiro', 2500]]);
  });

  it('"Aplicar a todas as linhas com Ficha Sócio" troca a conta de todas, que deixam de ser ficha', () => {
    const ls = linhas();
    const r = aplicarEscolhas(ls, BANCOS, {}, Object.fromEntries(ls.map(l => [chaveContaPorTexto(l), 13])));
    expect(r.every(l => l.movimento.banco === 'AÇAILÂNDIA / 21754-9' && !l.pendencias.length && !l.socio)).toBe(true);
  });

  it('conta PagSeguro "Todas": recebe as linhas de todas as empresas, cada lançamento com a empresa da linha; PagBank inativas não recebem', () => {
    const comPagSeguro: ContaBancaria[] = [
      ...BANCOS.map(b => (b.nome === 'PagBank' ? { ...b, ativa: false } : b)),
      { id: 144, nome: 'PagSeguro', tipo: 'caixa', empresaNome: 'Todas', saldoInicial: 0, ativa: true } as ContaBancaria,
    ];
    const [oli, ibl] = converter([aba('DEMAIS', [linha('PagSeguro Internet S/A', 'tarifa', 10, 'OLIVEIRA'), linha('PAGSEGURO INTERNET S/A', 'tarifa', 4, 'IBL NET')], [...CAB, 'Grupo'])], comPagSeguro);
    expect([oli.contaId, ibl.contaId]).toEqual([144, 144]);
    expect(oli.movimento).toMatchObject({ banco: 'PagSeguro', empresaNome: 'OLIVEIRA' });
    expect(ibl.movimento).toMatchObject({ banco: 'PagSeguro', empresaNome: 'IBL NET' });
    expect([oli.pendencias, ibl.pendencias]).toEqual([[], []]);
    expect(contaPelaRegra('PagSeguro Internet S/A', 'RA', comPagSeguro)).toMatchObject({ conta: { id: 144 } });
  });
});
