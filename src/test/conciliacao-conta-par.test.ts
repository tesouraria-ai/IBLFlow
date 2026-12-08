import { describe, expect, it } from 'vitest';
import { AVISO_CONTA_ALTERADA, contaAlvoPorInterno, contaDaConciliacao, ehContaSemBanco, paresSugeridos, vincularExtrato } from '@/lib/conciliacao-extrato';
import { planejarConciliacao } from '@/lib/conciliacao-regras';

// Conta do extrato prevalece na conciliação: troca a conta do lançamento interno (1:1, lote e servidor), guarda a conta
// anterior e avisa; não vale para Dinheiro nem ficha de sócio; par em outra conta da mesma empresa nunca vai para o lote.
const ext = (id: string, c: Record<string, any> = {}): any => ({ id, origem: 'extrato', status: 'pendente', formaPagamento: 'SAÍDA', classificacao: '', planoContas: '', item: `PAGTO ${id}`,
  banco: 'TAILÂNDIA / 24703-0', empresaNome: 'IBL NET', valor: 100, dataLancamento: '2026-10-05', dataPagamento: '2026-10-05', ...c });
const int = (id: string, c: Record<string, any> = {}): any => ({ id, origem: 'manual', status: 'pendente', classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Serviços',
  item: `Lançamento ${id}`, banco: 'MÃE DO RIO / 101-5', empresaNome: 'IBL NET', valor: 100, dataLancamento: '2026-10-05', dataVencimento: '2026-10-05', dataPagamento: '2026-10-05', formaPagamento: '', ...c });
const usuario = { nome: 'Analista' };
const agora = new Date('2026-11-22T12:00:00Z');

describe('conta do lançamento na conciliação', () => {
  it('ehContaSemBanco: Dinheiro e ficha de sócio não mudam de conta; conta bancária muda', () => {
    expect(ehContaSemBanco('Dinheiro')).toBe(true);
    expect(ehContaSemBanco('Ficha Sócio')).toBe(true);
    expect(ehContaSemBanco('MÃE DO RIO / 101-5')).toBe(false);
  });
  it('contaDaConciliacao: conta diferente → a do extrato, com a anterior; mesma conta, Dinheiro, ficha ou sem extrato → nada', () => {
    expect(contaDaConciliacao(int('i', { banco: 'MÃE DO RIO / 101-5' }), 'TAILÂNDIA / 24703-0')).toEqual({ banco: 'TAILÂNDIA / 24703-0', contaAnterior: 'MÃE DO RIO / 101-5' });
    expect(contaDaConciliacao(int('i', { banco: 'TAILÂNDIA / 24703-0' }), 'TAILÂNDIA / 24703-0')).toBeNull();
    expect(contaDaConciliacao(int('i', { banco: 'Dinheiro' }), 'TAILÂNDIA / 24703-0')).toBeNull();
    expect(contaDaConciliacao(int('i', { banco: 'Ficha Sócio' }), 'TAILÂNDIA / 24703-0')).toBeNull();
    expect(contaDaConciliacao(int('i', { banco: 'MÃE DO RIO / 101-5' }), '')).toBeNull();
  });
  it('vincularExtrato (1:1 e aprovação de par): o interno passa a ser da conta do extrato, guarda contaAnterior e informa a troca', () => {
    const r = vincularExtrato(int('i', { banco: 'MÃE DO RIO / 101-5' }), ext('e'), agora);
    expect(r.alteracoesInterno).toMatchObject({ banco: 'TAILÂNDIA / 24703-0', contaAnterior: 'MÃE DO RIO / 101-5', status: 'conciliado' });
    expect(r.contaAlterada).toEqual({ de: 'MÃE DO RIO / 101-5', para: 'TAILÂNDIA / 24703-0' });
    const igual = vincularExtrato(int('i', { banco: 'TAILÂNDIA / 24703-0' }), ext('e'), agora);
    expect(igual.alteracoesInterno).not.toHaveProperty('banco');
    expect(igual.contaAlterada).toBeNull();
    const caixa = vincularExtrato(int('i', { banco: 'Dinheiro' }), ext('e'), agora);
    expect(caixa.alteracoesInterno).not.toHaveProperty('banco');
  });
  it('planejarConciliacao 1:1: troca a conta, avisa "Conta alterada de X para Y pela conciliação" e registra na auditoria', () => {
    const plano = planejarConciliacao({ banco: [ext('e')], internos: [int('i', { banco: 'MÃE DO RIO / 101-5' })], isAdmin: true, usuario, agora });
    expect(plano.erros).toEqual([]);
    expect(plano.alteracoes.find(a => a.id === 'i')!.campos).toMatchObject({ banco: 'TAILÂNDIA / 24703-0', contaAnterior: 'MÃE DO RIO / 101-5' });
    expect(plano.avisos).toContain(AVISO_CONTA_ALTERADA('MÃE DO RIO / 101-5', 'TAILÂNDIA / 24703-0'));
    expect(plano.registro).toContain('Conta alterada de MÃE DO RIO / 101-5 para TAILÂNDIA / 24703-0');
  });
  it('planejarConciliacao em lote (contas iguais): cada interno recebe a conta do extrato e um aviso', () => {
    const plano = planejarConciliacao({
      banco: [ext('e1', { valor: 100 }), ext('e2', { valor: 50 })], internos: [int('i1', { banco: 'MÃE DO RIO / 101-5', valor: 100 }), int('i2', { banco: 'MÃE DO RIO / 101-5', valor: 50 })],
      isAdmin: true, usuario, agora,
    });
    expect(plano.erros).toEqual([]);
    for (const id of ['i1', 'i2']) expect(plano.alteracoes.find(a => a.id === id)!.campos).toMatchObject({ banco: 'TAILÂNDIA / 24703-0', contaAnterior: 'MÃE DO RIO / 101-5' });
    expect(plano.avisos.filter(a => a.startsWith('Conta alterada'))).toHaveLength(2);
  });
  it('lote com contas diferentes no extrato: cada interno vai para a conta do extrato que casa em valor (sem casar: fica como está)', () => {
    const banco = [ext('e1', { banco: 'TAILÂNDIA / 24703-0', valor: 100 }), ext('e2', { banco: 'PARAGOMINAS (ER DE ABREU) / 26517-9', valor: 50 })];
    const internos = [int('i1', { banco: 'MÃE DO RIO / 101-5', valor: 100 }), int('i2', { banco: 'MÃE DO RIO / 101-5', valor: 50 }), int('i3', { banco: 'MÃE DO RIO / 101-5', valor: 7 })];
    const alvo = contaAlvoPorInterno(banco, internos);
    expect(alvo.get('i1')).toBe('TAILÂNDIA / 24703-0');
    expect(alvo.get('i2')).toBe('PARAGOMINAS (ER DE ABREU) / 26517-9');
    expect(alvo.has('i3')).toBe(false);
  });
});

describe('possível par em outra conta da mesma empresa', () => {
  it('mesmo valor, sentido e data em outra conta da mesma empresa → possível par (conta diferente), nunca no lote automático', () => {
    const pares = paresSugeridos([ext('e'), int('i', { banco: 'MÃE DO RIO / 101-5' })]);
    expect(pares).toHaveLength(1);
    expect(pares[0]).toMatchObject({ extratoId: 'e', internoId: 'i', contaDiferente: true, unico: false, tipo: 'exato' });
    expect(pares[0]!.motivo).toMatch(/conta diferente/);
  });
  it('outra empresa, outro valor ou outra data → nenhum par', () => {
    expect(paresSugeridos([ext('e'), int('i', { banco: 'MÃE DO RIO / 101-5', empresaNome: 'RA TELECOM' })])).toEqual([]);
    expect(paresSugeridos([ext('e'), int('i', { banco: 'MÃE DO RIO / 101-5', valor: 99 })])).toEqual([]);
    expect(paresSugeridos([ext('e'), int('i', { banco: 'MÃE DO RIO / 101-5', dataPagamento: '2026-10-06' })])).toEqual([]);
  });
  it('conta do extrato sem empresa identificável → não sugere par de outra conta', () => {
    expect(paresSugeridos([ext('e', { banco: 'BB SEM NUMERO' }), int('i', { banco: 'MÃE DO RIO / 101-5' })])).toEqual([]);
  });
  it('mesma conta continua sendo o par exato (sem a marca de conta diferente)', () => {
    const pares = paresSugeridos([ext('e'), int('i', { banco: 'TAILÂNDIA / 24703-0' })]);
    expect(pares).toHaveLength(1);
    expect(pares[0]!.contaDiferente).toBeFalsy();
    expect(pares[0]!.unico).toBe(true);
  });
});
