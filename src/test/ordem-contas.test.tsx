import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { ordenarContasBancarias, posicaoContaNoFim } from '@/lib/utils';

// Cadastro sintético, fora de ordem, com contas especiais de várias empresas.
const CONTAS = [
  { id: 1, nome: 'Vendas Online', empresaNome: 'RA' },
  { id: 2, nome: 'BALSAS / 38356-2', empresaNome: 'RA' },
  { id: 3, nome: 'Indique e Ganhe', empresaNome: 'RA' },
  { id: 4, nome: 'CAPANEMA / 32441-8', empresaNome: 'ML NET' },
  { id: 5, nome: 'Pagbank', empresaNome: 'RA' },
  { id: 6, nome: 'Dinheiro', empresaNome: 'Todas' },
  { id: 7, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA' },
  { id: 8, nome: 'Ficha Sócio', empresaNome: 'Todas' },
  { id: 9, nome: 'ABAETETUBA / 24863-0', empresaNome: 'RA' },
  { id: 10, nome: 'Depósitos', empresaNome: 'RA' },
  { id: 11, nome: 'PagSeguro', empresaNome: 'IBL NET' },
  { id: 12, nome: 'PARAGOMINAS (IBL) / 14455-0', empresaNome: 'IBL NET' },
  { id: 13, nome: 'abel figueiredo / 11111-1', empresaNome: 'RA' },
];
const ESPERADO = [
  'PARAGOMINAS (IBL) / 14455-0', // IBL NET
  'CAPANEMA / 32441-8', // ML NET
  'ABAETETUBA / 24863-0', 'abel figueiredo / 11111-1', 'AÇAILÂNDIA / 21754-9', 'BALSAS / 38356-2', // RA
  'Dinheiro', 'Depósitos', 'Vendas Online', 'PagSeguro', 'Pagbank', 'Ficha Sócio', 'Indique e Ganhe',
];

describe('ordem padrão das contas', () => {
  it('empresas em ordem alfabética, contas em ordem alfabética dentro da empresa; especiais no fim, na ordem fixa', () => {
    expect(ordenarContasBancarias(CONTAS).map(c => c.nome)).toEqual(ESPERADO);
  });

  it('contas especiais reconhecidas sem diferenciar acentos/maiúsculas; PagSeguro = PagBank; várias do mesmo tipo pela empresa', () => {
    expect(['DINHEIRO', 'deposito', 'Depósitos', 'VENDAS ONLINE', 'pagbank', 'PAGSEGURO', 'FICHA SOCIO', 'INDIQUE E GANHE'].map(posicaoContaNoFim)).toEqual([0, 1, 1, 2, 3, 3, 4, 5]);
    expect(posicaoContaNoFim('BALSAS / 38356-2')).toBe(-1);
    // "Pagbank" de duas empresas: IBL NET antes de RA
    expect(ordenarContasBancarias([{ nome: 'Pagbank', empresaNome: 'RA' }, { nome: 'Pagbank', empresaNome: 'IBL NET' }]).map(c => c.empresaNome)).toEqual(['IBL NET', 'RA']);
  });

  it('conta comum sem empresa vai depois das empresas e antes das especiais; não altera a lista recebida', () => {
    const lista = [{ nome: 'Dinheiro', empresaNome: '' }, { nome: 'ZETA / 1-1' }, { nome: 'ALFA / 2-2', empresaNome: 'RA' }];
    expect(ordenarContasBancarias(lista).map(c => c.nome)).toEqual(['ALFA / 2-2', 'ZETA / 1-1', 'Dinheiro']);
    expect(lista.map(c => c.nome)).toEqual(['Dinheiro', 'ZETA / 1-1', 'ALFA / 2-2']);
  });
});

// ---------------- Tela: filtro de conta da Conciliação ----------------
vi.mock('@/integrations/supabase/client', () => {
  const q: any = {};
  for (const op of ['select', 'eq', 'order', 'limit', 'range', 'is', 'or', 'gte', 'lt', 'lte', 'in', 'ilike', 'neq']) q[op] = () => q;
  q.then = (ok: any, erro: any) => Promise.resolve({ data: [], error: null }).then(ok, erro);
  return { supabase: { from: () => q, rpc: async () => ({ data: true, error: null }), auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } } };
});
vi.mock('@tanstack/react-start', () => ({ useServerFn: () => async () => ({}), createServerFn: () => ({ middleware: () => ({ inputValidator: () => ({ handler: () => async () => ({}) }) }) }) }));
vi.mock('@/lib/admin.functions', () => ({ conciliarEmLote: vi.fn(), marcarConciliadoSemBanco: vi.fn() }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x', useNomeUsuario: () => 'Analista Teste' }));
vi.mock('@/hooks/use-decisoes-aprovacao', () => ({ useDecisoesAprovacao: () => [] }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: [], carregando: false }) }));

import { useStore } from '@/lib/store';
import { Conciliacao } from '@/components/pages/conciliacao';

(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

describe('Conciliação · filtro de conta na ordem padrão', () => {
  beforeEach(() => {
    cleanup();
    useStore.setState({ mesAno: '2026-11', empresaSelecionada: 'Todas', dataReferencia: 'pagamento', planoDespesas: [], planoReceitas: [], empresas: [], bancos: CONTAS } as any);
  });

  it('as opções do filtro "Conta" seguem a ordem padrão', () => {
    render(<Conciliacao />);
    // Chips de conta (grupo "Conta"): "Todas as contas" e depois uma por conta, com a contagem de pendentes ao final.
    const grupo = screen.getByRole('group', { name: 'Conta' });
    const nomes = within(grupo).getAllByRole('button').map(b => (b.textContent ?? '').replace(/\s*\d+ pend\.$/, ''));
    expect(nomes.slice(1)).toEqual(ESPERADO);
  });
});
