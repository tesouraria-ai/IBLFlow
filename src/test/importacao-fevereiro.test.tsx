import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import { CAMPOS, aplicarEscolhas, converterPlanilha, criarCasadorDeBancos, resumoDeBancos, chaveContaPorTexto } from '@/lib/importacao-planilha';
import { EQUIVALENCIAS_CONTA, nomeContaEquivalente } from '@/lib/importacao';
import { mesmaConta } from '@/lib/utils';
import { calcularCalendario } from '@/lib/calendar-utils';
import { csvCalendarioLista } from '@/lib/comparativo';
import { MenuRecolhivel } from '@/components/menu-recolhivel';
import type { ContaBancaria, Movimento } from '@/lib/types';

// Cadastro real: contas da RA e uma conta "Dinheiro" (caixa) por empresa.
const BANCOS: ContaBancaria[] = [
  { id: 13, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia', saldoInicial: 0 } as ContaBancaria,
  { id: 132, nome: 'Dinheiro', tipo: 'caixa', empresaNome: 'RA', saldoInicial: 0 },
  { id: 108, nome: 'Dinheiro', tipo: 'caixa', empresaNome: 'IBL NET', saldoInicial: 0 },
  { id: 136, nome: 'Dinheiro', tipo: 'caixa', empresaNome: 'VE', saldoInicial: 0 },
];
const linha = (banco: string, cl: string, valor: number, l: number) => ({
  'Data De Vencimento': '10/02/2026', 'Classificação': cl, 'Plano de Contas': 'Plano', Item: `item ${l}`, 'Forma de Pagamento': '', Banco: banco,
  Competencia: '', Filial: 'Filial - Açailândia', Valor: valor, 'Data do Pagamento': '10/02/2026', __LINHA: l,
});

// Planilha de despesas de fevereiro/2026 com a mesma estrutura do caso real: 4.939 linhas, R$ 7.027.333,67;
// 768 linhas "CAIXA DINHEIRO" (R$ 76.309,08), 5 sem banco e 1 sem classificação.
function planilhaFevereiro() {
  const linhas: ReturnType<typeof linha>[] = [];
  let l = 2;
  for (let i = 0; i < 768; i++) linhas.push(linha('CAIXA DINHEIRO', 'OUTRAS DESPESAS OPERACIONAIS', i < 767 ? 99 : 376.08, l++));
  for (let i = 0; i < 5; i++) linhas.push(linha('', 'DESPESAS FINANCEIRAS', 100, l++));
  linhas.push(linha('AÇAILÂNDIA / 21754-9', '', 250, l++));
  for (let i = 0; i < 4165; i++) linhas.push(linha('AÇAILÂNDIA / 21754-9', 'CUSTOS TRABALHISTAS', i < 4164 ? 1669 : 558.59, l++));
  return [{ nome: 'Fevereiro', cabecalhos: Object.values(CAMPOS), linhas }];
}
const soma = (ls: { movimento: Movimento }[]) => Math.round(ls.reduce((s, x) => s + x.movimento.valor, 0) * 100) / 100;

describe('equivalência de nomes de conta (lista única)', () => {
  it('"CAIXA DINHEIRO" = "Dinheiro"', () => {
    expect(EQUIVALENCIAS_CONTA['CAIXA DINHEIRO']).toBe('Dinheiro');
    expect(nomeContaEquivalente('caixa  dinheiro')).toBe('Dinheiro');
    expect(mesmaConta('CAIXA DINHEIRO', 'Dinheiro')).toBe(true);
    expect(mesmaConta('CAIXA DINHEIRO', 'Pagbank')).toBe(false);
  });

  it('o calendário da conta "Dinheiro" da RA mostra os lançamentos gravados como "CAIXA DINHEIRO" (só da RA)', () => {
    const m = (empresaNome: string): Movimento => ({ id: empresaNome, banco: 'CAIXA DINHEIRO', empresaNome, dataLancamento: '2026-02-10', dataVencimento: '2026-02-10', dataPagamento: '2026-02-10', classificacao: 'DESPESAS FINANCEIRAS', valor: 10, item: '', planoContas: '', formaPagamento: '', centroCusto: '', filial: '', status: 'pendente' });
    const qtd = (empresa: string) => calcularCalendario([m('RA'), m('IBL NET')], 2026, 2, 0, 'Dinheiro', 'Todas', empresa).reduce((s, d) => s + d.movimentos, 0);
    expect(qtd('RA')).toBe(1);
    expect(qtd('IBL')).toBe(1);
  });
});

describe('importação de fevereiro/2026 (despesas)', () => {
  const r = converterPlanilha(planilhaFevereiro(), { lote: 'IMPORT-PLANILHA-2', casarBanco: criarCasadorDeBancos(BANCOS) });

  // Desde 05/11/2026: despesa com data de pagamento e sem conta (Banco vazio) não entra; as demais seguem.
  it('as 5 sem banco (com data de pagamento) são recusadas com o motivo; CAIXA DINHEIRO casa com "Dinheiro" da RA', () => {
    expect(r.descartadas).toHaveLength(5);
    expect(r.descartadas.every(d => d.motivo === 'pagamento sem conta' && d.detalhe === 'Data de pagamento sem conta bancária')).toBe(true);
    expect(r.convertidas).toHaveLength(4934);
    expect(soma(r.convertidas)).toBe(7026833.67);
    expect(r.empresaDoArquivo).toBe('RA');
    const caixa = r.convertidas.filter(c => c.bancoPlanilha === 'CAIXA DINHEIRO');
    expect(caixa).toHaveLength(768);
    expect(soma(caixa)).toBe(76309.08);
    expect(new Set(caixa.map(c => `${c.movimento.banco}|${c.movimento.empresaNome}|${c.casamento}|${c.origemEmpresa}`))).toEqual(new Set(['Dinheiro|RA|equivalência|filial']));
  });

  it('resumo por banco: cada banco da planilha, a conta do cadastro e a quantidade', () => {
    expect(resumoDeBancos(r.convertidas).map(b => [b.bancoPlanilha, b.conta ?? null, b.como, b.quantidade])).toEqual([
      ['AÇAILÂNDIA / 21754-9', 'AÇAILÂNDIA / 21754-9', 'nome exato', 4166],
      ['CAIXA DINHEIRO', 'Dinheiro', 'equivalência', 768],
    ]);
  });

  it('só a sem classificação fica pendente, com o motivo', () => {
    const pend = r.convertidas.filter(c => c.pendencias.length);
    expect(pend.map(p => p.motivoPendencia)).toEqual(['Classificação vazia']);
  });

  it('com a classificação escolhida pelo operador, importa 4.934 linhas e R$ 7.026.833,67', () => {
    const semClass = r.convertidas.find(c => c.pendencias.includes('classificacao'))!;
    const final = aplicarEscolhas(r.convertidas, BANCOS, { [semClass.movimento.id]: { classificacao: 'DESPESAS FINANCEIRAS' } }, {});
    expect(final.filter(c => c.pendencias.length)).toEqual([]);
    expect(final).toHaveLength(4934);
    expect(soma(final)).toBe(7026833.67);
    expect(final.find(c => c.movimento.id === semClass.movimento.id)!.movimento.classificacao).toBe('DESPESAS FINANCEIRAS');
  });

  it('despesa sem banco e sem data de pagamento entra sem conta (nada pendente de conta)', () => {
    const so = [{ nome: 'X', cabecalhos: Object.values(CAMPOS), linhas: [{ ...linha('', 'DESPESAS FINANCEIRAS', 10, 2), 'Data do Pagamento': '' }] }];
    const x = converterPlanilha(so, { lote: 'L', casarBanco: criarCasadorDeBancos(BANCOS) });
    expect(x.descartadas).toEqual([]);
    expect(x.convertidas[0]).toMatchObject({ pendencias: [], movimento: { banco: '', dataPagamento: '' } });
  });

  it('sem Grupo, "Dinheiro" em várias empresas e filial sem conta cadastrada: pede a empresa (não adivinha nem descarta)', () => {
    const so = [{ nome: 'X', cabecalhos: Object.values(CAMPOS), linhas: [linha('CAIXA DINHEIRO', 'DESPESAS FINANCEIRAS', 10, 2)] }];
    const semEmpresa = converterPlanilha(so, { lote: 'L', casarBanco: criarCasadorDeBancos(BANCOS.filter(b => b.id !== 13)) });
    expect(semEmpresa.convertidas[0].pendencias).toEqual(['empresa']);
    expect(semEmpresa.convertidas[0].motivoPendencia).toBe('Empresa/filial não cadastrada: filial Açailândia');
    const comEmpresa = converterPlanilha(so, { lote: 'L', empresaPadrao: 'IBL NET', casarBanco: criarCasadorDeBancos(BANCOS.filter(b => b.id !== 13)) });
    expect(comEmpresa.convertidas[0].origemEmpresa).toBe('escolhida'); // empresa padrão da tela = escolha do operador
    expect(comEmpresa.convertidas[0].movimento).toMatchObject({ banco: 'Dinheiro', empresaNome: 'IBL NET' });
  });
});

describe('Comparativo e Configurações', () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks(); try { localStorage.clear(); } catch { /* */ } });

  it('CSV do calendário em lista', () => {
    const csv = csvCalendarioLista([{ data: '2026-01-05', entradas: 2027.61, saidas: 22823.83, transferencias: 0, resultado: -20796.22, acumulado: 2757.2 }], 22802.31);
    expect(csv.split('\n')).toEqual([
      '﻿"Data";"Entradas";"Saídas";"Transferências entre contas";"Resultado do dia";"Acumulado"',
      '"Saldo de abertura";"";"";"";"";"22.802,31"',
      '"05/01/2026";"2.027,61";"22.823,83";"0,00";"-20.796,22";"2.757,20"',
    ]);
  });

  it('menu recolhível guarda aberto/fechado por usuário e funciona sem localStorage', () => {
    const r = render(<MenuRecolhivel titulo="Cadastros" chave="cf-config:ana@x.com"><p>conteúdo</p></MenuRecolhivel>);
    expect(r.queryByText('conteúdo')).toBeNull();
    fireEvent.click(r.getByRole('button', { name: /Cadastros/ }));
    expect(r.getByText('conteúdo')).toBeTruthy();
    expect(localStorage.getItem('cf-config:ana@x.com')).toBe('1');
    cleanup();
    expect(render(<MenuRecolhivel titulo="Cadastros" chave="cf-config:ana@x.com"><p>conteúdo</p></MenuRecolhivel>).getByText('conteúdo')).toBeTruthy();
    cleanup();
    expect(render(<MenuRecolhivel titulo="Cadastros" chave="cf-config:bia@x.com"><p>conteúdo</p></MenuRecolhivel>).queryByText('conteúdo')).toBeNull();
    cleanup();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('bloqueado'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('bloqueado'); });
    const r2 = render(<MenuRecolhivel titulo="Cadastros" chave="x"><p>conteúdo</p></MenuRecolhivel>);
    fireEvent.click(r2.getByRole('button', { name: /Cadastros/ }));
    expect(r2.getByText('conteúdo')).toBeTruthy();
  });
});
