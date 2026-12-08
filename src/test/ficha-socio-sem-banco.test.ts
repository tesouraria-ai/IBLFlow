import { describe, expect, it } from 'vitest';
import { alteracoesDePagamento, ehSemBanco, pagarNoBanco, pagarNoCaixa } from '@/lib/pagamento';
import { enviadoAoBanco } from '@/lib/aprovacoes';
import { camposDoPagamento, pagamentoDoTitulo } from '@/lib/ixc-sincronizacao';
import { contaPertenceEmpresa } from '@/lib/utils';
import type { ContaBancaria, Movimento } from '@/lib/types';

// Ficha Sócio continua com tipo "banco" no cadastro. A regra "não vai para a Aprovação de pagamentos" a reconhece pelo
// nome normalizado ("FICHA SOCIO"), além de tipo "ficha" e caixa Dinheiro. Ela segue nas listas de conta.
const FICHA: ContaBancaria = { id: 'ficha', nome: 'Ficha Sócio', tipo: 'banco', empresaNome: 'Todas', ativa: true } as any;
const BB: ContaBancaria = { id: 'bb', nome: 'TAILÂNDIA / 24703-0', tipo: 'banco', empresaNome: 'IBL NET', ativa: true } as any;
const BANCOS = [FICHA, BB];
const lancamento = (c: Partial<Movimento> = {}): Movimento => ({ id: 'm1', origem: 'manual', status: 'pendente', banco: 'Ficha Sócio', empresaNome: 'IBL NET', valor: 80, dataLancamento: '2026-11-05', dataVencimento: '2026-11-05', dataPagamento: '', classificacao: 'DESPESAS', planoContas: 'Outros', ...c } as any);

describe('Ficha Sócio (tipo banco) fora da Aprovação de pagamentos', () => {
  it('ehSemBanco reconhece a Ficha Sócio pelo nome normalizado, mesmo com tipo banco; caixa e tipo ficha continuam', () => {
    expect(ehSemBanco({ nome: 'Ficha Sócio', tipo: 'banco' })).toBe(true);
    expect(ehSemBanco({ nome: 'FICHA SOCIO', tipo: 'banco' })).toBe(true);
    expect(ehSemBanco({ nome: 'Ficha de sócio', tipo: 'ficha' })).toBe(true);
    expect(ehSemBanco({ nome: 'Dinheiro', tipo: 'caixa' })).toBe(true);
    expect(ehSemBanco({ nome: 'TAILÂNDIA / 24703-0', tipo: 'banco' })).toBe(false);
  });

  it('"Marcar como pago" numa conta Ficha Sócio (tipo banco): paga com a data, sem marcadoPagamento e fora da Aprovação', () => {
    const [alt] = alteracoesDePagamento([lancamento()], '2026-11-11', { bancos: BANCOS, por: 'analista', agora: new Date('2026-11-11T12:00:00Z') }).atualizar;
    expect(alt!.alteracoes).toMatchObject({ dataPagamento: '2026-11-11' });
    expect(alt!.alteracoes).not.toHaveProperty('marcadoPagamento');
    expect(enviadoAoBanco({ ...lancamento(), ...alt!.alteracoes } as any)).toBe(false);
  });

  it('"Pagar" (PagarDialog): a Ficha Sócio não pode ir ao banco; o pagamento direto é o do caixa (pago e conciliado na data)', () => {
    expect(() => pagarNoBanco(lancamento(), FICHA, 'analista')).toThrow(/não vão ao banco/);
    const pago = pagarNoCaixa('2026-11-11', 'analista', new Date('2026-11-11T12:00:00Z'));
    expect(pago).toMatchObject({ dataPagamento: '2026-11-11', status: 'conciliado', conciliacaoManual: true });
    expect(pago).not.toHaveProperty('marcadoPagamento');
  });

  it('"Pagar" de conta bancária comum continua indo para a Aprovação (regra inalterada)', () => {
    const r = pagarNoBanco(lancamento({ banco: '' }), BB, 'analista', new Date('2026-11-11T12:00:00Z'), '2026-11-11');
    expect(r).toMatchObject({ banco: BB.nome, marcadoPagamento: true });
  });

  it('integração IXC: título pago na conta "Ficha Sócio" entra pago e conciliado com o nome da ficha, sem Aprovação', () => {
    const contas = new Map([['9', { nome: 'FICHA SOCIO', tipo: 'B' }]]);
    const pg = pagamentoDoTitulo({ conta_pagamento: '9', tipo_pagamento: '' }, 'IBL NET', contas, BANCOS as any);
    expect(pg).toEqual({ destino: 'banco', contaIxc: '9', conta: 'Ficha Sócio' });
    const campos = camposDoPagamento(pg, '2026-11-11', 'ibl', '55');
    expect(campos).toMatchObject({ banco: 'Ficha Sócio', status: 'conciliado', dataPagamento: '2026-11-11', conciliacaoManual: true, conciliadoPor: 'IXC' });
    expect(campos).not.toHaveProperty('marcadoPagamento');
    expect(campos.ixcBaixa).toBeUndefined();
  });

  it('a conta Ficha Sócio continua nas listas de conta (tipo, ativa e empresa inalterados)', () => {
    expect(FICHA.tipo).toBe('banco');
    expect(FICHA.ativa).not.toBe(false);
    expect(contaPertenceEmpresa(FICHA as any, 'IBL NET')).toBe(true);
  });
});
