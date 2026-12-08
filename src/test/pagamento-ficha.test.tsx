import { describe, expect, it, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { alteracoesDePagamento, ehCaixaDinheiro, ehSemBanco, pagarNoBanco, pagarNoCaixa } from '@/lib/pagamento';
import { montarLinhas, statusPrincipal } from '@/lib/aprovacoes';
import { PagarDialog, type ResultadoPagar } from '@/components/pagar-dialog';
import type { ContaBancaria, Movimento } from '@/lib/types';

// Conta tipo "ficha" (Ficha Sócio) é lançamento interno, sem banco: como o caixa Dinheiro, não vai para a Aprovação de
// pagamentos. Dados sintéticos.
const BANCOS: ContaBancaria[] = [
  { id: 1, nome: 'DOM ELISEU / 29270-2', tipo: 'banco', empresaNome: 'VE', filial: 'Filial - VE', saldoInicial: 0 },
  { id: 9, nome: 'Dinheiro', tipo: 'caixa', empresaNome: 'Todas', saldoInicial: 0 },
  { id: 20, nome: 'Ficha Sócio - Sócio A', tipo: 'ficha', empresaNome: 'VE', saldoInicial: 0 },
];
const mov = (x: Partial<Movimento>): Movimento => ({ id: 'm1', classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: 'Conta de luz', formaPagamento: 'Boleto', banco: '', centroCusto: '', filial: '', valor: 100, dataLancamento: '2026-11-10', dataVencimento: '2026-11-10', dataPagamento: '', status: 'pendente', origem: 'manual', empresaNome: 'VE', ...x });
const AGORA = new Date('2026-11-05T12:00:00Z');

afterEach(cleanup);

describe('conta sem banco (ehSemBanco)', () => {
  it('caixa Dinheiro e ficha: sem banco; banco e outro caixa (PagSeguro): com banco', () => {
    const pag = { id: 7, nome: 'PagSeguro', tipo: 'caixa', saldoInicial: 0 } as ContaBancaria;
    expect([...BANCOS, pag].map(ehSemBanco)).toEqual([false, true, true, false]);
    expect([...BANCOS, pag].map(ehCaixaDinheiro)).toEqual([false, true, false, false]); // a regra do caixa Dinheiro não muda
    expect(ehSemBanco(undefined)).toBe(false);
  });

  it('"Marcar como pago": a ficha recebe a data sem marcadoPagamento e não aparece na Aprovação; o caixa Dinheiro também; o banco é enviado', () => {
    const ficha = mov({ id: 'f1', banco: 'Ficha Sócio - Sócio A' });
    const caixa = mov({ id: 'c1', banco: 'Dinheiro' });
    const banco = mov({ id: 'b1', banco: 'DOM ELISEU / 29270-2' });
    const { atualizar } = alteracoesDePagamento([ficha, caixa, banco], '2026-11-05', { por: 'Ana', bancos: BANCOS, agora: AGORA });
    const por = Object.fromEntries(atualizar.map(a => [a.id, a.alteracoes]));
    expect(por.f1).toEqual({ dataPagamento: '2026-11-05' });
    expect(por.c1).toEqual({ dataPagamento: '2026-11-05' });
    expect(por.b1).toMatchObject({ dataPagamento: '2026-11-05', marcadoPagamento: true, marcadoPagamentoPor: 'Ana' });
    const pagos = [ficha, caixa, banco].map(m => ({ ...m, ...por[String(m.id)] }) as Movimento);
    expect(montarLinhas(pagos, []).map(l => l.id)).toEqual(['b1']);
  });

  it('"Pagar": a ficha não vai ao banco; pagarNoCaixa deixa paga e conciliada na data, fora da Aprovação', () => {
    const ficha = mov({ banco: 'Ficha Sócio - Sócio A' });
    expect(() => pagarNoBanco(ficha, BANCOS[2], 'Ana', AGORA)).toThrow('Ficha e caixa Dinheiro não vão ao banco.');
    expect(() => pagarNoBanco(ficha, BANCOS[1], 'Ana', AGORA)).toThrow('Ficha e caixa Dinheiro não vão ao banco.');
    const pago = { ...ficha, ...pagarNoCaixa('2026-11-05', 'Ana', AGORA) } as Movimento;
    expect(pago).toMatchObject({ dataPagamento: '2026-11-05', status: 'conciliado', conciliadoPor: 'Ana' });
    expect(pago.marcadoPagamento).toBeFalsy();
    expect(montarLinhas([pago], [])).toEqual([]);
    expect(statusPrincipal(pago, [], '2026-11-05').status).toBe('conciliado');
  });

  it('diálogo Pagar (lote): ficha e caixa Dinheiro vão para "caixa" (pagarNoCaixa); só o banco pede conta e vai para a Aprovação', async () => {
    const itens = [mov({ id: 'f1', banco: 'Ficha Sócio - Sócio A' }), mov({ id: 'c1', banco: 'Dinheiro' }), mov({ id: 'b1', banco: 'DOM ELISEU / 29270-2' })];
    const onConfirmar = vi.fn(async (_r: ResultadoPagar) => {});
    render(<PagarDialog itens={itens} bancos={BANCOS} onCancelar={() => {}} onConfirmar={onConfirmar} />);
    expect(screen.getByText(/Caixa Dinheiro ou ficha de sócio \(2\)/)).toBeTruthy();
    expect([...document.querySelectorAll('[data-pagar-banco]')].map(e => e.getAttribute('data-pagar-banco'))).toEqual(['b1']);
    fireEvent.change(screen.getByLabelText('Data de pagamento'), { target: { value: '2026-11-05' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pagar' }));
    await waitFor(() => expect(onConfirmar).toHaveBeenCalled());
    const r = onConfirmar.mock.calls[0][0];
    expect(r.caixa).toEqual(['f1', 'c1']);
    expect(r.banco.map(b => [b.id, b.conta.id])).toEqual([['b1', 1]]);
  });
});
