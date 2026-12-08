import { describe, it, expect } from 'vitest';
import { planejarSincronizacao, empresaDaFilial, type EntradaPlano, type Operacao } from '@/lib/ixc-sincronizacao';
import { linhasDinheiroJaDoIxc, INICIO_RECEITAS_PADRAO, AVISO_DINHEIRO_IXC } from '@/lib/ixc-receitas-inicio';
import type { ContaBancaria } from '@/lib/types';

const BANCOS: ContaBancaria[] = [{ id: 3, nome: 'TAILÂNDIA / 11111-1', empresaNome: 'IBL NET', filial: 'Filial - Tailândia', saldoInicial: 0 } as ContaBancaria];
const CONTAS = new Map([['5', { nome: 'CAIXA LOJA', tipo: 'C' }], ['9', { nome: 'BB 9999', tipo: 'B' }]]);
/** Linha de fn_areceber_baixas (fn_movim_finan): tipo D, histórico, conta, crédito e data AAAA-MM-DD. */
const linha = (id: string, p: Record<string, string> = {}) => ({ id, documento: 'DOC1', data: '2026-11-20', tipo_recebimento: 'D', conta_: '5', filial_id: '1', historico: 'Rec. VENDA', id_receber: '900', id_pagar: '0', credito: '30.00', debito: '0.00', ...p });
const base = (p: Partial<EntradaPlano> = {}): EntradaPlano => ({
  acesso: 'ibl', agora: '2026-11-22T10:00:00Z', titulos: [], titulosCompletos: true, baixas: [], baixasCompletas: true, errosLeitura: [],
  fornecedores: new Map(), planosIxc: new Map(), empresasApp: ['IBL NET', 'NET PARA', 'ML NET'], planosApp: [], existentes: [], candidatosVinculo: [],
  vinculoConcluido: true, bancosApp: BANCOS, contasIxc: CONTAS, ...p,
} as any);
const criadas = (p: { operacoes: Operacao[] }) => p.operacoes.filter(o => o.recurso === 'fn_areceber_baixas');
/** Lançamento já gravado pela sincronização (o que o banco guarda): id, dados e versão. */
const gravado = (o: Operacao, versao = 'v1') => ({ id: o.id, updated_at: versao, dados: o.dados });
// base de recebimentos gravados (sem estorno) para o limite de 2%: 1 estorno de 100 fica dentro do limite
const extras = (n: number) => Array.from({ length: n }, (_, i) => gravado(criadas(planejarSincronizacao(base({ baixas: [linha(String(500 + i), { documento: `X${i}`, id_receber: String(900 + i), data: '2026-11-20' })] })))[0]!));

describe('recebimentos em dinheiro: criação com os campos do padrão da planilha', () => {
  const p = planejarSincronizacao(base({ baixas: [linha('1', { data: '2026-11-20', credito: '20.00' }), linha('2', { data: '2026-11-20', credito: '49.80' }), linha('3', { data: '2026-11-20', credito: '30.10' })] }));
  const [op] = criadas(p);
  it('um lançamento por recebimento agrupado (documento, data e conta caixa), com o valor líquido somado', () => {
    expect(criadas(p)).toHaveLength(1);
    expect(op).toMatchObject({ tipo: 'criar', valor: 99.9, id: 'ixc-ibl-fn_areceber_baixas-DOC1|2026-11-20|5' });
  });
  it('campos do padrão: empresa pela filial, filial do app, Dinheiro, DINHEIRO SISTEMA, RECEITAS, datas e competência', () => {
    expect(op!.dados).toMatchObject({
      empresaNome: 'IBL NET', filial: 'Filial - Tailândia', banco: 'Dinheiro', formaPagamento: 'DINHEIRO SISTEMA', classificacao: 'RECEITAS', planoContas: 'Dinheiro',
      competencia: '2026-11', dataVencimento: '2026-11-20', dataPagamento: '2026-11-20', dataLancamento: '2026-11-20', valor: 99.9,
      status: 'conciliado', conciliadoCom: 'IXC-CAIXA-DOC1|2026-11-20|5', conciliacaoManual: true, origem: 'manual', alteradoPor: 'IXC',
    });
  });
  it('item: "Rec. <nome> doc.: <documento> - Dinheiro (<nome do caixa no IXC>)"', () => {
    expect(op!.dados.item).toBe('Rec. VENDA doc.: DOC1 - Dinheiro (CAIXA LOJA)');
  });
  it('dados.ixc: acesso, recurso, chave, ids das linhas, id_receber, conta caixa, bruto, acréscimo, desconto e sincronização', () => {
    expect(op!.dados.ixc).toMatchObject({ acesso: 'ibl', recurso: 'fn_areceber_baixas', id: 'DOC1|2026-11-20|5', documento: 'DOC1', idReceber: '900', contaCaixa: '5', contaCaixaNome: 'CAIXA LOJA',
      ids: ['1', '2', '3'], valorBruto: 99.9, acrescimo: 0, desconto: 0, sincronizadoEm: '2026-11-22T10:00:00Z' });
  });
  it('a prévia mostra criar com quantidade, total e a empresa/caixa', () => {
    expect(p.recebimentos.gravacao.criar).toMatchObject({ quantidade: 1, total: 99.9, porEmpresa: [{ empresa: 'IBL NET', quantidade: 1, total: 99.9 }], porCaixa: [{ conta: '5', nome: 'CAIXA LOJA', quantidade: 1, total: 99.9 }] });
  });
  it('empresa pela filial do IXC: 7, 8, 9 e 10 = NET PARA; as demais da IBL = IBL NET', () => {
    expect(['7', '8', '9', '10'].map(f => empresaDaFilial('ibl', f))).toEqual(['NET PARA', 'NET PARA', 'NET PARA', 'NET PARA']);
    expect(empresaDaFilial('ibl', '1')).toBe('IBL NET');
  });
});

describe('início por empresa (15/11/2026)', () => {
  it('padrão: IBL NET, NET PARA e ML NET começam em 15/11/2026', () => {
    expect(INICIO_RECEITAS_PADRAO).toEqual({ 'IBL NET': '2026-11-15', 'NET PARA': '2026-11-15', 'ML NET': '2026-11-15' });
  });
  it('data anterior ao início não cria; no dia do início cria', () => {
    const p = planejarSincronizacao(base({ baixas: [linha('1', { documento: 'A', data: '2026-11-14' }), linha('2', { documento: 'B', data: '2026-11-15' })] }));
    expect(criadas(p).map(o => o.dados.dataVencimento)).toEqual(['2026-11-15']);
    expect(p.recebimentos.antesDoInicio).toEqual({ quantidade: 1, valor: 30 });
  });
  it('o início vem da configuração, quando houver', () => {
    const p = planejarSincronizacao(base({ baixas: [linha('1', { data: '2026-11-14' })], inicioReceitas: { 'IBL NET': '2026-11-10' } }));
    expect(criadas(p)).toHaveLength(1);
    expect(p.recebimentos.inicios).toMatchObject({ 'IBL NET': '2026-11-10' });
  });
});

describe('idempotência: gravar de novo não duplica', () => {
  it('regravação: o grupo já gravado não gera criar de novo (nada muda)', () => {
    const p1 = planejarSincronizacao(base({ baixas: [linha('1')] }));
    const p2 = planejarSincronizacao(base({ baixas: [linha('1')], existentes: [gravado(criadas(p1)[0]!)] }));
    expect(criadas(p2)).toEqual([]);
  });
  it('atualização de valor: grupo gravado com outro valor vira atualizar, com o novo valor', () => {
    const p1 = planejarSincronizacao(base({ baixas: [linha('1', { credito: '30.00' })] }));
    const p2 = planejarSincronizacao(base({ baixas: [linha('1', { credito: '25.00' })], existentes: [gravado(criadas(p1)[0]!)] }));
    const up = criadas(p2);
    expect(up).toEqual([expect.objectContaining({ tipo: 'atualizar', valor: 25 })]);
    expect(p2.recebimentos.gravacao.atualizar.quantidade).toBe(1);
  });
});

describe('estornos e grupos que sumiram do IXC (só com leitura completa)', () => {
  const gravadoAntes = (versao = 'v1') => gravado(criadas(planejarSincronizacao(base({ baixas: [linha('1', { documento: 'EST', id_receber: '77' })] })))[0]!, versao);
  it('título voltou a A: estorno confirmado cancela (rejeitado, com a observação "estornado no IXC em <data>"); nunca apaga', () => {
    const p = planejarSincronizacao(base({ baixas: [], existentes: [gravadoAntes(), ...extras(99)], receitasLidas: true, statusTitulos: { '77': 'A' } }));
    const c = criadas(p);
    expect(c).toEqual([expect.objectContaining({ tipo: 'cancelar', versao: 'v1' })]);
    expect(c[0]!.dados).toMatchObject({ status: 'rejeitado', motivoRejeicao: 'estornado no IXC em 22/11/2026', observacao: 'estornado no IXC em 22/11/2026' });
    expect(p.recebimentos.gravacao.estornar.quantidade).toBe(1);
  });
  it('título R: pendência "baixa alterada no IXC — conferir" (sem cancelar)', () => {
    const p = planejarSincronizacao(base({ baixas: [], existentes: [gravadoAntes()], receitasLidas: true, statusTitulos: { '77': 'R' } }));
    expect(criadas(p)).toEqual([]);
    expect(p.pendencias).toEqual([expect.objectContaining({ motivo: 'baixa alterada no IXC — conferir' })]);
  });
  it('sem o status ainda: pede a conferência do título (a planoDoAcesso consulta e planeja de novo)', () => {
    const p = planejarSincronizacao(base({ baixas: [], existentes: [gravadoAntes()], receitasLidas: true }));
    expect(p.recebimentos.titulosAConferir).toEqual(['77']);
    expect(criadas(p)).toEqual([]);
  });
  it('leitura de recebimentos NÃO feita (automática): nada é estornado, mesmo sem a linha no IXC', () => {
    const p = planejarSincronizacao(base({ baixas: [], existentes: [gravadoAntes()], receitasLidas: false, statusTitulos: { '77': 'A' } }));
    expect(criadas(p)).toEqual([]);
    expect(p.recebimentos.titulosAConferir).toEqual([]);
  });
  it('leitura incompleta: nada é estornado', () => {
    const p = planejarSincronizacao(base({ baixas: [], baixasCompletas: false, existentes: [gravadoAntes()], receitasLidas: true, statusTitulos: { '77': 'A' } }));
    expect(criadas(p)).toEqual([]);
  });
  it('limite: mais estornos que o limite da execução viram pendência, sem cancelar nenhum', () => {
    const grupos = Array.from({ length: 25 }, (_, i) => linha(String(i), { documento: `E${i}`, id_receber: String(100 + i) }));
    const ex = planejarSincronizacao(base({ baixas: grupos })).operacoes.filter(o => o.recurso === 'fn_areceber_baixas').map(o => gravado(o));
    const status = Object.fromEntries(grupos.map((_, i) => [String(100 + i), 'A']));
    const p = planejarSincronizacao(base({ baixas: [], existentes: ex, receitasLidas: true, statusTitulos: status }));
    expect(criadas(p)).toEqual([]);
    expect(p.pendencias.length).toBe(25);
    expect(p.pendencias[0]!.motivo).toMatch(/volume anormal/);
  });
});

describe('mês fechado vira pendência', () => {
  it('criação em mês fechado não grava: pendência', () => {
    const p = planejarSincronizacao(base({ baixas: [linha('1')], mesesFechados: new Set(['2026-11']) }));
    expect(criadas(p)).toEqual([]);
    expect(p.pendencias).toEqual([expect.objectContaining({ motivo: 'Mês 2026-11 fechado: recebimento não gravado' })]);
  });
  it('estorno em mês fechado não altera: pendência', () => {
    const grav = gravado(criadas(planejarSincronizacao(base({ baixas: [linha('1', { documento: 'EST', id_receber: '77' })] })))[0]!);
    const p = planejarSincronizacao(base({ baixas: [], existentes: [grav, ...extras(99)], receitasLidas: true, statusTitulos: { '77': 'A' }, mesesFechados: new Set(['2026-11']) }));
    expect(criadas(p)).toEqual([]);
    expect(p.pendencias).toEqual([expect.objectContaining({ motivo: 'estorno de mês fechado: não alterado' })]);
  });
});

describe('aviso na importação de planilha: dinheiro já vindo do IXC', () => {
  const linhas = [
    { id: 'a', dados: { planoContas: 'Dinheiro', banco: 'Dinheiro', empresaNome: 'IBL NET', dataPagamento: '2026-11-20' } },
    { id: 'b', dados: { planoContas: 'Dinheiro', banco: 'Dinheiro', empresaNome: 'IBL NET', dataPagamento: '2026-11-14' } },
    { id: 'c', dados: { planoContas: 'Energia', banco: 'BB', empresaNome: 'IBL NET', dataPagamento: '2026-11-20' } },
    { id: 'd', dados: { planoContas: 'Dinheiro', banco: 'Dinheiro', empresaNome: 'OUTRA', dataPagamento: '2026-11-20' } },
  ];
  it('só dinheiro de empresa do IXC, com data a partir do início: essas linhas ficam sinalizadas (e desmarcadas por padrão)', () => {
    expect([...linhasDinheiroJaDoIxc(linhas, INICIO_RECEITAS_PADRAO)]).toEqual(['a']);
  });
  it('o texto do aviso é o combinado', () => {
    expect(AVISO_DINHEIRO_IXC).toBe('dinheiro desta empresa nesta data já vem do IXC — estas linhas vão duplicar');
  });
});

import { gravarOperacoes, salvarInicioReceitas } from '@/lib/ixc-sincronizacao.functions';
describe('gravação: mês fechado e início por empresa (admin)', () => {
  it('o banco recusa por competência fechada: vira pendência "Mês fechado", sem derrubar as outras', async () => {
    const op = planejarSincronizacao(base({ baixas: [linha('1')] })).operacoes.find(o => o.recurso === 'fn_areceber_baixas')!;
    const db: any = { from: (t: string) => (t === 'bancos' ? { select: async () => ({ data: [], error: null }) } : { insert: async () => ({ error: { message: 'Competência fechada (2026-11): lançamento bloqueado' } }) }) };
    const r = await gravarOperacoes(db, [op]);
    expect(r.gravadas).toBe(0);
    expect(r.falhas).toEqual([expect.objectContaining({ motivo: 'Mês fechado: não gravado (pendência)' })]);
  });
  it('início por empresa: só as três empresas do IXC; data inválida recusada; grava uma linha por empresa', async () => {
    const linhas: any[] = [];
    const db: any = { from: () => ({
      select: () => ({ eq: () => ({ eq: async () => ({ data: linhas.filter(x => x.dados.empresa === 'IBL NET').map(x => ({ id: x.id })), error: null }) }) }),
      insert: async (row: any) => { linhas.push({ id: 'c1', ...row }); return { error: null }; },
      update: () => ({ eq: async () => ({ error: null }) }),
    }) };
    await expect(salvarInicioReceitas(db, 'OUTRA', '2026-11-15')).rejects.toThrow('Empresa sem recebimentos do IXC.');
    await expect(salvarInicioReceitas(db, 'IBL NET', '15/11/2026')).rejects.toThrow('Data inválida.');
    expect(await salvarInicioReceitas(db, 'IBL NET', '2026-11-15')).toEqual({ empresa: 'IBL NET', inicio: '2026-11-15' });
    expect(linhas).toEqual([expect.objectContaining({ tipo: 'ixc_receitas_inicio', dados: { empresa: 'IBL NET', inicio: '2026-11-15' } })]);
  });
});
