import { describe, it, expect, vi } from 'vitest';
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({}), auth: { getUser: async () => ({ data: { user: null } }) } } }));
import type { ContaBancaria, Movimento } from '@/lib/types';
import { apurarMes, ehSaidaDeExtratoSemVinculo, type EntradaApuracao } from '@/lib/apuracao-saldos';

// Dados sintéticos (sem dados reais): RA, competência 2026-11, saídas conciliadas direto no extrato.
const BANCOS: ContaBancaria[] = [{ id: 1, nome: 'AÇAILÂNDIA 21754-9', empresaNome: 'RA', saldoInicial: 0, tipo: 'banco' }];
const base = (extra: Partial<EntradaApuracao> = {}): EntradaApuracao => ({
  mes: '2026-11', empresas: ['RA'], bancos: BANCOS, saldoFinalDe: () => ({ valor: 1000, informado: true }),
  movimentosDaCompetencia: [], retiradas: [], manuais: [], ...extra,
});
const mov = (m: Partial<Movimento>): Partial<Movimento> => ({ id: Math.random().toString(36), empresaNome: 'RA', status: 'pendente', valor: 0, dataPagamento: '', dataVencimento: '', dataLancamento: '', competencia: '2026-11', banco: 'AÇAILÂNDIA 21754-9', ...m });
// Linha de extrato de saída conciliada direto (a classificação vem da própria linha).
const SAIDA_EXTRATO = (over: Partial<Movimento> = {}) => mov({
  origem: 'extrato', status: 'conciliado', formaPagamento: 'SAIDA', classificacao: 'IMPOSTOS', planoContas: 'Tributos federais',
  item: 'PAGTO ELETRONICO TRIBUTO RECEITA FEDERAL/SP', valor: 150, dataPagamento: '2026-12-01', conciliadoPor: 'Adriely', ...over,
});
const PAGTO = 'PAGTO ELETRONICO TRIBUTO RECEITA FEDERAL/SP';
const saidasDe = (lista: Partial<Movimento>[]) => apurarMes(base({ movimentosDaCompetencia: lista })).empresas[0].saidas;
const pagasSeguinte = (lista: Partial<Movimento>[]) => saidasDe(lista).filter(l => l.grupo === 'pagas_mes_seguinte');

describe('Apuração · saídas conciliadas direto no extrato (sem despesa por trás)', () => {
  it('(a) saída do extrato conciliada sem vínculo, competência M, paga em M+1: entra em pagas_mes_seguinte com a classificação e aparece nos itens', () => {
    const linhas = pagasSeguinte([SAIDA_EXTRATO()]);
    expect(linhas.map(l => [l.descricao, l.valor, l.quantidade])).toEqual([['IMPOSTOS', 150, 1]]);
    expect(linhas[0]!.itens!.map(i => [i.dataPagamento, i.descricao, i.valor])).toEqual([['2026-12-01', PAGTO, 150]]);
  });

  it('(a) agrupa por classificação junto com as despesas de Contas a Pagar, com a lista de datas e descrições', () => {
    const despesa = mov({ classificacao: 'IMPOSTOS', item: 'Simples de outubro', valor: 80, dataPagamento: '2026-12-10' });
    const linhas = pagasSeguinte([despesa, SAIDA_EXTRATO({ valor: 70, dataPagamento: '2026-12-02', item: 'PAGTO SIMPLES NACIONAL' })]);
    expect(linhas.map(l => [l.descricao, l.valor, l.quantidade])).toEqual([['IMPOSTOS', 150, 2]]);
    expect(linhas[0]!.itens!.map(i => [i.dataPagamento, i.descricao])).toEqual([['2026-12-02', 'PAGTO SIMPLES NACIONAL'], ['2026-12-10', 'Simples de outubro']]);
  });

  it('(a) sem classificação, a linha cai em "Sem classificação"', () => {
    expect(pagasSeguinte([SAIDA_EXTRATO({ classificacao: '' })]).map(l => l.descricao)).toEqual(['Sem classificação']);
  });

  it('(b) linha de extrato vinculada (vinculadoA, valor 0) não entra: a despesa por trás já conta', () => {
    expect(pagasSeguinte([SAIDA_EXTRATO({ valor: 0, valorOriginal: 150, vinculadoA: 'despesa-1' } as any)])).toEqual([]);
    expect(pagasSeguinte([SAIDA_EXTRATO({ valor: 150, vinculadoA: 'despesa-1' } as any)])).toEqual([]);
  });

  it('(c) linha com conciliadoCom casando com lançamento da competência não entra (sem dobrar)', () => {
    const despesa = mov({ classificacao: 'IMPOSTOS', item: 'DARF de novembro', valor: 150, dataPagamento: '2026-12-01', conciliadoCom: 'LOTE-123', conciliadoPor: 'Adriely' });
    const linhas = pagasSeguinte([despesa, SAIDA_EXTRATO({ conciliadoCom: 'LOTE-123' })]);
    expect(linhas.map(l => [l.valor, l.quantidade])).toEqual([[150, 1]]);
    expect(linhas[0]!.itens!.map(i => i.descricao)).toEqual(['DARF de novembro']);
  });

  it('(c) conciliadoCom sem lançamento correspondente na competência: a linha entra', () => {
    const outraCompetencia = mov({ classificacao: 'IMPOSTOS', valor: 99, dataPagamento: '2026-12-01', conciliadoCom: 'LOTE-999', competencia: '2026-10' });
    expect(pagasSeguinte([outraCompetencia, SAIDA_EXTRATO({ conciliadoCom: 'LOTE-123' })]).map(l => [l.valor, l.quantidade])).toEqual([[150, 1]]);
  });

  it('(d) receita de extrato (entrada) não entra', () => {
    const receita = SAIDA_EXTRATO({ formaPagamento: 'ENTRADA', classificacao: 'RECEITAS DE SERVIÇOS', planoContas: 'Vendas', item: 'PIX RECEBIDO' });
    expect(pagasSeguinte([receita])).toEqual([]);
    expect(ehSaidaDeExtratoSemVinculo(receita)).toBe(false);
  });

  it('(e) saída do extrato paga dentro de M não entra (já está no saldo)', () => {
    expect(pagasSeguinte([SAIDA_EXTRATO({ dataPagamento: '2026-11-20' })])).toEqual([]);
  });

  it('(f) cancelado ou fora dos totais não entra', () => {
    expect(pagasSeguinte([SAIDA_EXTRATO({ situacaoPagamento: 'cancelada' } as any)])).toEqual([]);
    expect(pagasSeguinte([SAIDA_EXTRATO({ status: 'rejeitado' })])).toEqual([]);
  });

  it('valor zero e linha não conciliada não entram', () => {
    expect(pagasSeguinte([SAIDA_EXTRATO({ valor: 0 })])).toEqual([]);
    expect(pagasSeguinte([SAIDA_EXTRATO({ status: 'pendente' })])).toEqual([]);
  });

  it('retirada e liquidação de cobrança do extrato ficam de fora desta lista', () => {
    expect(pagasSeguinte([SAIDA_EXTRATO({ classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: 'Retirada Leonardo Oliveira' })])).toEqual([]);
    expect(pagasSeguinte([SAIDA_EXTRATO({ item: 'LIQUIDACAO DE COBRANCA VALOR DISPONIVEL' })])).toEqual([]);
  });

  it('transferência do grupo não entra', () => {
    expect(pagasSeguinte([SAIDA_EXTRATO({ classificacao: 'REPASSES C', planoContas: 'Repasse entre contas' })])).toEqual([]);
  });

  it('o total de saídas do mês soma a linha do extrato junto com as despesas', () => {
    const despesa = mov({ classificacao: 'DESPESAS ADMINISTRATIVAS', valor: 300, dataPagamento: '2026-12-05' });
    expect(apurarMes(base({ movimentosDaCompetencia: [despesa, SAIDA_EXTRATO()] })).empresas[0].totalSaidas).toBe(450);
  });
});
