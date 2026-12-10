import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { cenario, chamadas, zerar } from './consulta-conciliacao-fake';

vi.mock('@/integrations/supabase/client', async () => {
  const m = await import('./consulta-conciliacao-fake');
  return { supabase: m.criarDbFalso() };
});

import { ConsultaConciliacao } from '@/components/consulta-conciliacao';

const CONTA = 'CASTANHAL / 32334-9';
// Linhas sintéticas: 1:1 com título (e1 ↔ l1) e criada direto do extrato (e2).
const EXTRATO_1 = { id: 'e1', origem: 'extrato', status: 'conciliado', banco: CONTA, empresaNome: 'OLIVEIRA', valorOriginal: 100, valor: 0, vinculadoA: 'l1', conciliadoCom: 'l1', item: 'PIX ENVIADO 1 - X', dataPagamento: '2026-12-05', conciliadoPor: 'Ana', conciliadoEm: '2026-12-05T12:00:00.000Z' };
const EXTRATO_2 = { id: 'e2', origem: 'extrato', status: 'conciliado', banco: CONTA, empresaNome: 'OLIVEIRA', valor: 45, item: 'TARIFA BANCARIA - Tarifas', dataPagamento: '2026-12-06', conciliadoPor: 'Bia', conciliadoEm: '2026-12-06T12:00:00.000Z' };
const LANCAMENTO_1 = { id: 'l1', origem: 'manual', status: 'conciliado', banco: CONTA, empresaNome: 'OLIVEIRA', classificacao: 'CUSTOS DOS PRODUTOS E INSU.', valor: 100, conciliadoCom: 'e1', item: 'Fornecedor X', sisgp: { numeroTitulo: '5521' }, dataVencimento: '2026-12-05', dataPagamento: '2026-12-05', conciliadoPor: 'Ana', conciliadoEm: '2026-12-05T12:00:00.000Z' };

beforeEach(() => {
  zerar();
  cenario.linhas = [EXTRATO_1, EXTRATO_2];
  cenario.lancamentos = [LANCAMENTO_1];
  cenario.total = 2;
});

const esperarCarga = () => waitFor(() => expect(screen.queryByText(/Carregando conciliações/)).toBeNull());

describe('aba Consultar conciliação (tela)', () => {
  it('ao abrir: uma consulta com período padrão de 7 dias, depois a lista', async () => {
    render(<ConsultaConciliacao isAdmin={false} />);
    await esperarCarga();
    expect(screen.getByText(/Mostrando conciliações de \d{2}\/\d{2} a \d{2}\/\d{2} · /)).toBeTruthy();
    expect(screen.getAllByText('1:1 com título').length).toBeGreaterThan(1);
    expect(screen.getAllByText('5521').length).toBeGreaterThan(0);
    // Contagem (1) + página (1) + lote dos lançamentos vinculados (1): não uma consulta por linha.
    expect(chamadas).toHaveLength(3);
    const ops = chamadas[1]!.ops.map(o => `${o[0]}:${o[1]}`);
    expect(ops).toContain('gte:dados->>conciliadoEm');
    expect(ops).toContain('lt:dados->>conciliadoEm');
  });

  it('Atualizar dispara uma única nova carga e não entra em loop', async () => {
    render(<ConsultaConciliacao isAdmin={false} />);
    await esperarCarga();
    const antes = chamadas.length;
    fireEvent.click(screen.getByRole('button', { name: /Atualizar/ }));
    await esperarCarga();
    await new Promise(r => setTimeout(r, 50));
    expect(chamadas.length).toBe(antes + 3);
  });

  it('limpar as datas avisa "Sem período" e só busca ao clicar em Atualizar', async () => {
    render(<ConsultaConciliacao isAdmin={false} />);
    await esperarCarga();
    fireEvent.change(screen.getByLabelText('Conciliado de'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Conciliado até'), { target: { value: '' } });
    expect(screen.getByText(/Sem período: a consulta pode demorar/)).toBeTruthy();
    expect(chamadas).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: /Atualizar/ }));
    await esperarCarga();
    expect(screen.getByText('Sem período: todas as datas', { exact: false })).toBeTruthy();
    expect(chamadas.length).toBeGreaterThan(2);
  });

  it('erro mostra mensagem e "Tentar de novo" volta a consultar', async () => {
    render(<ConsultaConciliacao isAdmin={false} />);
    await esperarCarga();
    cenario.erro = true;
    fireEvent.click(screen.getByRole('button', { name: /Atualizar/ }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText(/Não foi possível ler as conciliações/)).toBeTruthy();
    cenario.erro = false;
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    await waitFor(() => expect(screen.getAllByText('1:1 com título').length).toBeGreaterThan(1));
  });

  it('busca reversa por título não usa período (consulta pontual pelo banco)', async () => {
    cenario.lancamentos = [{ ...LANCAMENTO_1, id: 'l9', sisgp: { numeroTitulo: '999' }, conciliadoCom: undefined, status: 'pendente', origem: 'manual' }];
    render(<ConsultaConciliacao isAdmin={false} />);
    await esperarCarga();
    const antes = chamadas.length;
    fireEvent.change(screen.getByLabelText(/Busca reversa/), { target: { value: '999' } });
    fireEvent.click(screen.getByRole('button', { name: /Buscar/ }));
    await waitFor(() => expect(chamadas.length).toBeGreaterThan(antes));
    const novas = chamadas.slice(antes).flatMap(c => c.ops.map(o => `${o[0]}:${o[1]}`));
    expect(novas.some(o => o.includes('conciliadoEm'))).toBe(false);
  });
});
