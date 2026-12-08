import { describe, expect, it, vi } from 'vitest';
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({}), auth: { getUser: async () => ({ data: { user: null } }) }, rpc: async () => ({ data: null }) } }));

import { criarDoExtrato, planejarConciliacao, previaCriacao } from '@/lib/conciliacao-regras';
import { aprovarSoExtrato, sentido } from '@/lib/conciliacao-extrato';
import { saldoAtualCalculado, sentidoDoLancamento } from '@/lib/utils';
import { agregar, saldoConciliadoDaConta } from '@/lib/periodo';

// Dados sintéticos (contas fictícias).
const CONTA = { nome: 'BB 1111-1', saldoInicial: 1000 };
const ext = (id: string, c: Record<string, any> = {}): any => ({ id, origem: 'extrato', status: 'conciliado', formaPagamento: 'SAÍDA', classificacao: '', planoContas: '', item: `TRANSF ${id}`, banco: CONTA.nome, empresaNome: 'M2', valor: 200, dataLancamento: '2026-10-05', dataPagamento: '2026-10-05', ...c });
const int = (id: string, c: Record<string, any> = {}): any => ({ id, origem: 'manual', status: 'pendente', classificacao: 'REPASSES ( D )', planoContas: 'Transferencias bancarias entre filiais', item: `Repasse ${id}`, banco: CONTA.nome, empresaNome: 'M2', valor: 200, dataLancamento: '2026-10-05', dataVencimento: '2026-10-05', dataPagamento: '2026-10-05', ...c });
const usuario = { nome: 'Analista' };
const agora = new Date('2026-11-05T12:00:00Z');
const MSG_C = 'Repasse C é entrada: confira o sinal do extrato ou escolha REPASSES ( D )';
const MSG_D = 'Repasse D é saída: confira o sinal do extrato ou escolha REPASSES ( C )';

describe('Sentido do lançamento: extrato pela coluna ENTRADA/SAÍDA, nunca pela classificação', () => {
  it('extrato SAÍDA classificado como REPASSES ( C ) continua saída; sem ENTRADA/SAÍDA, pela classificação', () => {
    expect(sentidoDoLancamento(ext('a', { classificacao: 'REPASSES ( C )' }))).toBe('saida');
    expect(sentido(ext('a', { classificacao: 'RECEITAS', formaPagamento: 'SAIDA' }))).toBe('saida');
    expect(sentido(ext('a', { classificacao: 'REPASSES ( D )', formaPagamento: 'ENTRADA' }))).toBe('entrada');
    expect(sentido(ext('a', { classificacao: 'REPASSES ( C )', formaPagamento: '' }))).toBe('entrada'); // sem fluxo: como antes
    expect(sentido(int('i', { classificacao: 'REPASSES ( C )', formaPagamento: 'SAÍDA' }))).toBe('entrada'); // interno: classificação
  });
});

describe('Saldo da conta pelo sentido real', () => {
  it('Repasse D com forma SAÍDA: saldo diminui', () => {
    expect(saldoAtualCalculado(CONTA, [ext('d1', { classificacao: 'REPASSES ( D )' })]).saldo).toBe(800);
  });
  it('Repasse C com forma ENTRADA: saldo aumenta', () => {
    expect(saldoAtualCalculado(CONTA, [ext('c1', { classificacao: 'REPASSES ( C )', formaPagamento: 'ENTRADA' })]).saldo).toBe(1200);
  });
  it('caso Dom Eliseu: saída classificada como REPASSES ( C ) diminui o saldo (antes somava); mesmo resultado nos agregados', () => {
    const movs = [ext('x1', { classificacao: 'REPASSES ( C )' }), ext('x2', { classificacao: 'RECEITAS', formaPagamento: 'ENTRADA', valor: 50 })];
    expect(saldoAtualCalculado(CONTA, movs).saldo).toBe(850);
    expect(saldoConciliadoDaConta(CONTA, agregar(movs)).saldo).toBe(850);
  });
  it('lançamentos sem formaPagamento mantêm a regra da classificação', () => {
    const movs = [int('m1', { status: 'conciliado', classificacao: 'RECEITAS', formaPagamento: undefined }), int('m2', { status: 'conciliado', classificacao: 'DESPESAS', formaPagamento: undefined, valor: 30 })];
    expect(saldoAtualCalculado(CONTA, movs).saldo).toBe(1170);
  });
});

describe('Conciliação: repasse com sentido contrário ao extrato é bloqueado', () => {
  const banco = (forma: string) => [ext('e1', { status: 'pendente', formaPagamento: forma })];
  it('REPASSES ( C ) com SAÍDA: bloqueado, sem mudar valor nem sinal', () => {
    const interno = int('i1', { classificacao: 'REPASSES ( C )' });
    const plano = planejarConciliacao({ banco: banco('SAÍDA'), internos: [interno], isAdmin: true, usuario, agora });
    expect(plano.erros).toContain(`Repasse i1: ${MSG_C}`);
    expect(plano.alteracoes).toEqual([]);
    expect(interno).toMatchObject({ valor: 200, classificacao: 'REPASSES ( C )' });
  });
  it('REPASSES ( D ) com ENTRADA: bloqueado', () => {
    const plano = planejarConciliacao({ banco: banco('ENTRADA'), internos: [int('i2')], isAdmin: true, usuario, agora });
    expect(plano.erros).toContain(`Repasse i2: ${MSG_D}`);
    expect(plano.alteracoes).toEqual([]);
  });
  it('sentidos certos conciliam; RECEITAS com SAÍDA agora é bloqueada (regra geral de sentido)', () => {
    expect(planejarConciliacao({ banco: banco('SAÍDA'), internos: [int('i3')], isAdmin: true, usuario, agora }).erros).toEqual([]);
    expect(planejarConciliacao({ banco: banco('ENTRADA'), internos: [int('i4', { classificacao: 'REPASSES ( C )' })], isAdmin: true, usuario, agora }).erros).toEqual([]);
    // Sem exceção geral de estorno: RECEITAS com SAÍDA é bloqueada.
    const estorno = planejarConciliacao({ banco: banco('SAÍDA'), internos: [int('i5', { classificacao: 'RECEITAS', planoContas: 'Estorno' })], isAdmin: true, usuario, agora });
    expect(estorno.erros).toContain('Repasse i5: Classificação RECEITAS é entrada, e esta linha é saída: escolha uma despesa ou confira o sinal');
  });
  it('aprovar a linha só do extrato e criar do extrato: mesma validação (RECEITAS com SAÍDA também bloqueada)', () => {
    const cat = [{ codigo: '', codigoCategoria: '', nome: 'Repasse', categoria: 'REPASSES ( C )' }, { codigo: '', codigoCategoria: '', nome: 'Repasse', categoria: 'REPASSES ( D )' }, { codigo: '', codigoCategoria: '', nome: 'Estorno', categoria: 'RECEITAS' }, { codigo: '', codigoCategoria: '', nome: 'Tarifas Bancárias', categoria: 'DESPESAS FINANCEIRAS' }];
    const e = ext('e9', { status: 'pendente', formaPagamento: 'SAÍDA' });
    expect(() => aprovarSoExtrato(e, 'REPASSES ( C )', 'Repasse', cat)).toThrow(MSG_C);
    expect(() => aprovarSoExtrato({ ...e, formaPagamento: 'ENTRADA' }, 'REPASSES ( D )', 'Repasse', cat)).toThrow(MSG_D);
    expect(() => aprovarSoExtrato(e, 'RECEITAS', 'Estorno', cat)).toThrow('Classificação RECEITAS é entrada, e esta linha é saída: escolha uma despesa ou confira o sinal');
    expect(aprovarSoExtrato(e, 'DESPESAS FINANCEIRAS', 'Tarifas Bancárias', cat)).toMatchObject({ classificacao: 'DESPESAS FINANCEIRAS', status: 'conciliado' });
    const itens = previaCriacao([e]).map(i => ({ ...i, classificacao: 'REPASSES ( C )', plano: 'Repasse' }));
    expect(() => criarDoExtrato([e], itens, usuario, cat, agora)).toThrow(MSG_C);
    expect(e).toMatchObject({ valor: 200, formaPagamento: 'SAÍDA' }); // nada alterado
  });
});
