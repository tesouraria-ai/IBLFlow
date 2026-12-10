import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

// Linhas sintéticas: uma conciliação 1:1 (com título) e uma criada direto do extrato (sem título).
const LINHAS = [
  { id: 'e1', origem: 'extrato', banco: 'CASTANHAL / 32334-9', empresaNome: 'OLIVEIRA', formaPagamento: 'SAÍDA', status: 'conciliado', valor: 0, valorOriginal: 100, vinculadoA: 'l1', conciliadoCom: 'l1', item: 'PIX ENVIADO 1 - X', dataPagamento: '2026-09-14', conciliadoPor: 'Ana', conciliadoEm: '2026-09-15T10:00:00Z' },
  { id: 'l1', origem: 'manual', banco: 'CASTANHAL / 32334-9', empresaNome: 'OLIVEIRA', classificacao: 'CUSTOS DOS PRODUTOS E INSU.', status: 'conciliado', valor: 100, conciliadoCom: 'e1', item: 'Fornecedor X', sisgp: { numeroTitulo: '5521' }, dataPagamento: '2026-09-14', dataVencimento: '2026-09-14', conciliadoPor: 'Ana', conciliadoEm: '2026-09-15T10:00:00Z' },
  { id: 'e2', origem: 'extrato', banco: 'CASTANHAL / 32334-9', empresaNome: 'OLIVEIRA', formaPagamento: 'SAÍDA', status: 'conciliado', valor: 45, item: 'TARIFA BANCARIA - Tarifas', dataPagamento: '2026-09-16', conciliadoPor: 'Bia', conciliadoEm: '2026-09-16T09:00:00Z' },
];

// Consulta: a tela lê a tabela "movimentos" com filtros; o fake devolve as linhas acima, em uma única página.
vi.mock('@/integrations/supabase/client', () => {
  const builder = (resultado: unknown) => {
    const b: any = {
      select: () => b, eq: () => b, neq: () => b, not: () => b, gte: () => b, lte: () => b, order: () => b,
      range: async () => resultado,
    };
    return b;
  };
  return {
    supabase: {
      from: () => builder({ data: LINHAS.map(l => ({ id: l.id, dados: l })), count: LINHAS.length, error: null }),
    },
  };
});

import { ConsultaConciliacao } from '@/components/consulta-conciliacao';

describe('aba Consultar conciliação (tela)', () => {
  it('lista uma linha por conciliação, com o tipo e o título, e mostra o total', async () => {
    render(<ConsultaConciliacao isAdmin={false} />);
    await waitFor(() => expect(screen.getByText('2 de 2 conciliação(ões)')).toBeTruthy());
    // O rótulo também é opção do filtro de tipo: confere-se pela célula da tabela.
    expect(screen.getAllByText('1:1 com título').length).toBeGreaterThan(1);
    expect(screen.getAllByText('criado direto do extrato (sem título)').length).toBeGreaterThan(1);
    expect(screen.getAllByText('5521').length).toBeGreaterThan(0);
  });

  it('filtro de descrição reduz a lista e o botão "Ver conciliação" abre o painel', async () => {
    render(<ConsultaConciliacao isAdmin={false} />);
    await waitFor(() => expect(screen.getByText('2 de 2 conciliação(ões)')).toBeTruthy());
    const texto = screen.getByLabelText('Descrição ou histórico');
    fireEvent.change(texto, { target: { value: 'tarifa' } });
    await waitFor(() => expect(screen.getByText('1 de 2 conciliação(ões)')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Ver conciliação' }));
    expect(await screen.findByText('Linha do extrato')).toBeTruthy();
    expect(screen.getByText('Lançamento')).toBeTruthy();
    // Sem desfazer para quem não é admin.
    expect(screen.queryByRole('button', { name: /desfazer/i })).toBeNull();
  });
});
