import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const srv = vi.hoisted(() => ({
  previa: vi.fn(),
  confirmar: vi.fn(),
  aplicarMovimentos: vi.fn(),
  removerMovimentosLocal: vi.fn(),
}));
vi.mock('@tanstack/react-start', () => ({ useServerFn: (fn: any) => fn }));
vi.mock('@/lib/desfazer-conciliacao.functions', () => ({
  previaDesfazerConciliacao: (a: any) => srv.previa(a),
  confirmarDesfazerConciliacao: (a: any) => srv.confirmar(a),
}));
vi.mock('@/lib/store', () => ({
  useStore: (sel: (s: any) => any) => sel({ aplicarMovimentos: srv.aplicarMovimentos, removerMovimentosLocal: srv.removerMovimentosLocal }),
}));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }) }));

import { DesfazerConciliacao } from '@/components/desfazer-conciliacao';
import { MSG_DESFAZER_AUTOMATICA, MSG_SOMENTE_ADMIN_DESFAZER } from '@/lib/conciliacao-regras';

beforeEach(() => {
  srv.previa.mockReset(); srv.confirmar.mockReset(); srv.aplicarMovimentos.mockReset(); srv.removerMovimentosLocal.mockReset();
});
afterEach(() => cleanup());

describe('botão "Desfazer conciliação" (tela)', () => {
  it('não administrador: o botão não aparece', () => {
    const { container } = render(<DesfazerConciliacao id="i1" isAdmin={false} />);
    expect(container.querySelector('[data-desfazer-conciliacao]')).toBeNull();
    expect(container.innerHTML).toBe('');
  });

  it('administrador: abre a confirmação com o que volta a pendente e só grava ao confirmar', async () => {
    srv.previa.mockResolvedValue({ codigo: 'CONC-1', lista: 'lançamento «FORNECEDOR A»; linha do extrato «PGTO PIX»', quantidade: 2 });
    srv.confirmar.mockResolvedValue({
      codigo: 'CONC-1', lista: '', removidos: [],
      alterados: [{ id: 'L1', status: 'pendente', valor: 100, dataPagamento: '2026-10-05' }, { id: 'E1', status: 'pendente', valor: 100 }],
    });
    render(<DesfazerConciliacao id="L1" isAdmin={true} />);
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer conciliação' }));
    await waitFor(() => expect(screen.getByText(/Desfazer a conciliação\? Voltam a pendente: lançamento «FORNECEDOR A»; linha do extrato «PGTO PIX»\./)).toBeTruthy());
    expect(srv.previa).toHaveBeenCalledWith({ data: { id: 'L1' } });
    expect(srv.confirmar).not.toHaveBeenCalled();
    fireEvent.click(document.querySelector('[data-confirmar-desfazer]') as HTMLElement);
    await waitFor(() => expect(srv.confirmar).toHaveBeenCalledWith({ data: { id: 'L1' } }));
    expect(srv.aplicarMovimentos).toHaveBeenCalledWith([expect.objectContaining({ id: 'L1', status: 'pendente' }), expect.objectContaining({ id: 'E1', status: 'pendente' })]);
    expect(srv.removerMovimentosLocal).not.toHaveBeenCalled();
  });

  it('conciliação automática: mostra a recusa do servidor e não oferece confirmar', async () => {
    srv.previa.mockRejectedValue(new Error(MSG_DESFAZER_AUTOMATICA));
    render(<DesfazerConciliacao id="a1" isAdmin={true} />);
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer conciliação' }));
    await waitFor(() => expect(screen.getByText(MSG_DESFAZER_AUTOMATICA)).toBeTruthy());
    expect(document.querySelector('[data-confirmar-desfazer]')).toBeNull();
    expect(srv.confirmar).not.toHaveBeenCalled();
  });

  it('servidor recusa a gravação (não administrador): mostra a mensagem e não mexe na tela', async () => {
    srv.previa.mockResolvedValue({ codigo: 'CONC-1', lista: 'lançamento «X»', quantidade: 1 });
    srv.confirmar.mockRejectedValue(new Error(MSG_SOMENTE_ADMIN_DESFAZER));
    render(<DesfazerConciliacao id="L1" isAdmin={true} />);
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer conciliação' }));
    await waitFor(() => expect(document.querySelector('[data-confirmar-desfazer]')).toBeTruthy());
    fireEvent.click(document.querySelector('[data-confirmar-desfazer]') as HTMLElement);
    await waitFor(() => expect(srv.confirmar).toHaveBeenCalled());
    expect(srv.aplicarMovimentos).not.toHaveBeenCalled();
    expect(srv.removerMovimentosLocal).not.toHaveBeenCalled();
  });

  it('linha do extrato conciliada direto: a confirmação diz "linha do extrato" e grava só ao confirmar', async () => {
    srv.previa.mockResolvedValue({ codigo: 'EXTRATO-d1', lista: 'linha do extrato «PAGTO TARIFA»', quantidade: 1 });
    srv.confirmar.mockResolvedValue({ codigo: 'EXTRATO-d1', lista: 'linha do extrato «PAGTO TARIFA»', removidos: [], alterados: [{ id: 'd1', status: 'pendente', valor: 25 }] });
    render(<DesfazerConciliacao id="d1" isAdmin={true} />);
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer conciliação' }));
    await waitFor(() => expect(screen.getByText('Desfazer a conciliação? Voltam a pendente: linha do extrato «PAGTO TARIFA».')).toBeTruthy());
    expect(srv.confirmar).not.toHaveBeenCalled();
    fireEvent.click(document.querySelector('[data-confirmar-desfazer]') as HTMLElement);
    await waitFor(() => expect(srv.confirmar).toHaveBeenCalledWith({ data: { id: 'd1' } }));
    expect(srv.aplicarMovimentos).toHaveBeenCalledWith([expect.objectContaining({ id: 'd1', status: 'pendente', valor: 25 })]);
  });
});
