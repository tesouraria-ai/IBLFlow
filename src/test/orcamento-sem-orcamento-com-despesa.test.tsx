import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

// Dados sintéticos. "Sem orçamento" com despesa: destaque laranja; sem despesa: sem destaque; orçado zero conta como sem orçado.
const sb = vi.hoisted(() => ({ linhas: [] as any[], movs: [] as any[], outras: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => {
  const from = (tabela: string) => {
    const q: any = {
      select: () => q, eq: () => q, order: () => q, delete: () => q, upsert: async () => ({ error: null }),
      then: (r: any) => Promise.resolve({ data: tabela === 'orcamento_mensal' ? sb.linhas : tabela === 'receitas_outras_mensal' ? sb.outras : [], error: null }).then(r),
    };
    return q;
  };
  return { supabase: { from, rpc: async () => ({ data: true, error: null }), auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } } };
});
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useNomeUsuario: () => 'Teste', useUserEmail: () => null }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movs, carregando: false }) }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }) }));

import { LINHA_RECEITA_ORCADA, type LinhaOrcamento } from '@/lib/orcamento';
import { useStore } from '@/lib/store';
import { Orcamento } from '@/components/pages/orcamento';

const MES = '2026-10';
const d = (id: string, valor: number, plano: string) => ({ id, classificacao: 'CUSTOS TRABALHISTAS', planoContas: plano, item: id, empresaNome: 'M2', valor, competencia: MES, dataPagamento: '2026-10-10', dataLancamento: '2026-10-10', dataVencimento: '2026-10-10', banco: 'BB', status: 'conciliado', origem: 'manual' });
const todas = (linha: string, valor: number, tipo: 'despesa' | 'receita' = 'despesa'): LinhaOrcamento => ({ competencia: MES, tipo, linha, empresa: 'Todas', grupo: 'CUSTOS TRABALHISTAS', valor });
const MOVS = [
  d('a', 120, 'Salarios a Pagar'),          // orçado 120, executado 120: dentro
  d('he', 40, 'Horas Extras'),              // sem orçado, com despesa: LARANJA
  d('ps', 10, 'Plano de Saude'),            // orçado ZERO, com despesa: LARANJA (zero conta como sem orçado)
  d('r', 300, 'Cartão'),
];
const ORCADO = [todas('Salarios a Pagar', 120), todas('Plano de Saude', 0), todas(LINHA_RECEITA_ORCADA, 1000, 'receita')];

beforeEach(() => {
  sb.linhas = ORCADO; sb.movs = MOVS; sb.outras = [];
  useStore.setState({ mesAno: MES, empresaSelecionada: 'Todas', empresas: [], planoDespesas: [], modoCompetencia: true } as any);
});
afterEach(() => cleanup());

const linha = (plano: string) => document.querySelector(`tr[data-plano="${plano}"]`) as HTMLElement | null;
const abrir = async (mostrarVazios = false) => {
  render(<Orcamento />);
  await screen.findByRole('table', { name: 'Orçamento por plano' }, { timeout: 15000 });
  // A tabela aparece antes do orçamento carregar (leitura assíncrona): espera as linhas que os testes leem.
  await waitFor(() => { expect(linha('Salarios a Pagar')).not.toBeNull(); expect(linha('Horas Extras')).not.toBeNull(); }, { timeout: 15000 });
  if (mostrarVazios) await act(async () => { fireEvent.click(screen.getByLabelText(/Mostrar planos sem valor/)); });
};

describe('Orçamento · sem orçamento com despesa', { timeout: 20_000 }, () => {
  it('plano sem orçado com executado: fundo laranja, nome laranja e situação "Sem orçamento — com despesa"', async () => {
    await abrir();
    const tr = linha('Horas Extras')!;
    expect(tr.className).toContain('bg-orange-50');
    expect(tr.className).not.toContain('bg-red-50');
    expect(tr.querySelector('td')!.className).toContain('text-orange-700');
    expect(tr.querySelector('[data-situacao="sem_orcamento_com_despesa"]')!.textContent).toBe('Sem orçamento — com despesa');
  });

  it('orçado zero conta como sem orçado: destaque laranja também', async () => {
    await abrir();
    const tr = linha('Plano de Saude')!;
    expect(tr.className).toContain('bg-orange-50');
    expect(tr.querySelector('[data-situacao]')!.textContent).toBe('Sem orçamento — com despesa');
  });

  it('sem orçado e sem executado: sem destaque (continua "Sem orçamento")', async () => {
    await abrir(true);
    const tr = linha('Gratificação')!;
    expect(tr).toBeTruthy();
    expect(tr.className).not.toContain('bg-orange');
    expect(tr.querySelector('td')!.className).not.toContain('text-orange');
    expect(tr.querySelector('[data-situacao]')!.textContent).toBe('Sem orçamento');
  });

  it('plano dentro do orçado: sem laranja', async () => {
    await abrir();
    expect(linha('Salarios a Pagar')!.className).not.toContain('bg-orange');
  });

  it('subtotal do grupo mostra "x sem orçamento" em laranja', async () => {
    await abrir();
    const sub = document.querySelector('tr[data-subtotal="CUSTOS TRABALHISTAS"]')!;
    expect(sub.querySelector('[data-subtotal-sem-orcamento]')!.textContent).toBe('2 sem orçamento');
    expect(sub.querySelector('[data-subtotal-sem-orcamento]')!.className).toContain('text-orange-700');
  });

  it('filtro de Situação "Sem orçamento com despesa" mostra só essas linhas', async () => {
    await abrir(true);
    fireEvent.change(screen.getByLabelText('Filtro de situação'), { target: { value: 'sem_orcamento_com_despesa' } });
    const planos = [...document.querySelectorAll('tr[data-plano]')].map(t => t.getAttribute('data-plano'));
    expect(planos.sort()).toEqual(['Horas Extras', 'Plano de Saude']);
  });
});
