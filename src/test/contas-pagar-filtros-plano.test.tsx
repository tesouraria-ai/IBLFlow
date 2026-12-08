import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup, fireEvent, waitFor } from '@testing-library/react';
import type { Movimento } from '@/lib/types';
import { formatCurrency } from '@/lib/utils';

const sb = vi.hoisted(() => ({
  movimentos: [] as any[], eventos: [] as any[], inseridos: [] as any[],
  user: { id: 'u-adm', phone: '5599981539438', email: 'smoke299@outlook.com', user_metadata: {} as Record<string, unknown> },
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: sb.user } }) },
    rpc: async (fn: string, a: any) => ({ data: fn === 'has_role' && a._role === 'admin', error: null }),
    from: (t: string) => {
      const q: any = {
        select: () => q, eq: () => q, gte: () => q, lte: () => q, order: () => q, range: () => q, limit: () => q, maybeSingle: async () => ({ data: null, error: null }),
        in: (_c: string, ids: string[]) => { q.ids = ids; return q; },
        insert: async (linhas: any[]) => { sb.inseridos.push(...linhas); return { error: null }; },
        then: (ok: any) => Promise.resolve({ data: t === 'aprovacoes_pagamento' ? sb.eventos.filter(e => !q.ids || q.ids.includes(e.movimento_id)) : [], error: null }).then(ok),
      };
      return q;
    },
  },
}));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x' }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
vi.mock('@/hooks/use-lancamentos-filtro', async () => { const { completosDe } = await import('./completos-mock'); return { useLancamentosDoFiltro: () => ({ movimentos: sb.movimentos, carregando: false, completos: completosDe(() => sb.movimentos) }) }; });
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-08-15T12:00:00-03:00') });  // calendário de Brasília = mês dos fixtures
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: () => {}, error: () => {}, info: () => {} } }));

import { useStore } from '@/lib/store';
import { ContasPagar } from '@/components/pages/contas-pagar';
import { guardarFiltrosContasPagar, passaClassificacaoEPlano, planosAgrupados } from '@/lib/filtro-contas-pagar';

// Dados sintéticos (agosto/2026).
let n = 0;
const mov = (x: Partial<Movimento>): Movimento => ({
  id: `m${++n}`, classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: `Despesa ${n}`, formaPagamento: 'Boleto',
  banco: 'AÇAILÂNDIA / 21754-9', centroCusto: '', competencia: '2026-08', filial: '', valor: 100,
  dataLancamento: '2026-08-20', dataVencimento: '2026-08-20', dataPagamento: '', status: 'pendente', origem: 'manual', empresaNome: 'RA', ...x,
} as Movimento);
const PLANOS = [
  { codigo: '2.7.1', nome: 'Honorários', categoria: 'OUTRAS DESPESAS OPERACIONAIS', codigoCategoria: '2.7' },
  { codigo: '2.7.2', nome: 'Publicidade e Propaganda (Marketing)', categoria: 'OUTRAS DESPESAS OPERACIONAIS', codigoCategoria: '2.7' },
  { codigo: '2.7.3', nome: 'Energia', categoria: 'OUTRAS DESPESAS OPERACIONAIS', codigoCategoria: '2.7' },
  { codigo: '2.8.1', nome: 'Retirada Victor Oliveira', categoria: 'RETIRADAS DOS SÓCIOS', codigoCategoria: '2.8' },
  { codigo: '2.8.2', nome: 'Retirada Fulano', categoria: 'RETIRADAS DOS SÓCIOS', codigoCategoria: '2.8' },
];
const MOVS = () => [
  mov({ item: 'Contador', planoContas: 'Honorários', valor: 1500 }),
  mov({ item: 'Anúncio', planoContas: 'Publicidade e Propaganda (Marketing)', valor: 250.5 }),
  mov({ item: 'Luz', planoContas: 'Energia', valor: 300 }),
  mov({ item: 'Retirada do Victor', classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: 'Retirada Victor Oliveira', valor: 5000 }),
  mov({ item: 'Retirada do Fulano', classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: 'Retirada Fulano', valor: 4000 }),
  mov({ item: 'Honorário de setembro', planoContas: 'Honorários', valor: 999, dataVencimento: '2026-09-20', dataLancamento: '2026-09-20' }), // outro mês
];
function abrir() {
  sb.movimentos = MOVS();
  useStore.setState({ mesAno: '2026-08', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoDespesas: PLANOS } as any);
  const tela = render(<ContasPagar />);
  // Estes testes são de Plano de contas: vencimento no mês do fixture (agosto), como o topo fazia antes.
  fireEvent.change(screen.getByLabelText('Período de vencimento'), { target: { value: 'personalizado' } });
  fireEvent.change(screen.getByLabelText('Vencimento de'), { target: { value: '2026-08-01' } });
  fireEvent.change(screen.getByLabelText('Vencimento até'), { target: { value: '2026-08-31' } });
  return tela;
}
const itens = () => [...document.querySelectorAll('[data-tabela="contas-pagar"] tbody tr')].map(r => (r.querySelector('td[data-celula="descricao"]')?.textContent ?? '').replace(/ID m\d+$/, '')).filter(Boolean);
const total = () => document.querySelector('[data-total]')!.textContent;
const marcar = (rotulo: string, item: string) => {
  fireEvent.click(screen.getByRole('button', { name: `Filtro ${rotulo}` }));
  fireEvent.click(within(screen.getByRole('listbox', { name: rotulo })).getByLabelText(item));
  fireEvent.click(screen.getByRole('button', { name: `Filtro ${rotulo}` })); // fecha
};

beforeEach(() => { cleanup(); n = 0; guardarFiltrosContasPagar(null); Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 }); });

describe('Contas a Pagar: filtros de Classificação e Plano', () => {
  it('regra: "OU" dentro de cada filtro, "E" entre eles; vazio não filtra; planos agrupados pela classificação', () => {
    const m = { classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: 'Retirada Victor Oliveira' };
    expect(passaClassificacaoEPlano(m, [], [])).toBe(true);
    expect(passaClassificacaoEPlano(m, ['retiradas dos socios'], ['Retirada Fulano', 'RETIRADA VICTOR OLIVEIRA'])).toBe(true);
    expect(passaClassificacaoEPlano(m, ['CUSTOS TRABALHISTAS'], ['Retirada Victor Oliveira'])).toBe(false);
    expect(planosAgrupados(PLANOS).map(g => g.grupo)).toEqual(['OUTRAS DESPESAS OPERACIONAIS', 'RETIRADAS DOS SÓCIOS']);
  });

  it('Honorários + Publicidade no Plano: só esses dois e o total bate com a soma no período', async () => {
    abrir();
    await waitFor(() => expect(itens()).toHaveLength(5));
    marcar('Plano de contas', 'Honorários');
    marcar('Plano de contas', 'Publicidade e Propaganda (Marketing)');
    await waitFor(() => expect(itens().sort()).toEqual(['Anúncio', 'Contador']));
    expect(total()).toBe(formatCurrency(1750.5));
    expect([...document.querySelectorAll('[data-cartoes] p')].find(p => p.textContent === 'Lançamentos exibidos')!.parentElement!.textContent).toContain('2');
  });

  it('RETIRADAS DOS SÓCIOS + Retirada Victor Oliveira: só as retiradas do Victor; Limpar filtros zera tudo', async () => {
    vi.setSystemTime(new Date('2026-09-15T12:00:00-03:00'));
    abrir();
    await waitFor(() => expect(itens()).toHaveLength(5));
    marcar('Classificação', 'RETIRADAS DOS SÓCIOS');
    await waitFor(() => expect(itens().sort()).toEqual(['Retirada do Fulano', 'Retirada do Victor']));
    marcar('Plano de contas', 'Retirada Victor Oliveira');
    await waitFor(() => expect(itens()).toEqual(['Retirada do Victor']));
    fireEvent.change(screen.getByLabelText('Vencimento de'), { target: { value: '2026-08-25' } });
    fireEvent.click(screen.getByRole('button', { name: 'Limpar filtros' }));
    // Limpar volta o vencimento para "Mês atual" (setembro, pela data fixa deste teste) e zera Classificação e Plano.
    expect((screen.getByLabelText('Período de vencimento') as HTMLSelectElement).value).toBe('mes');
    expect(screen.getByRole('button', { name: 'Filtro Classificação' }).textContent).toBe('Todos');
    expect(screen.getByRole('button', { name: 'Filtro Plano de contas' }).textContent).toBe('Todos');
  });

  it('os filtros ficam lembrados ao sair e voltar à tela', async () => {
    const r = abrir();
    await waitFor(() => expect(itens()).toHaveLength(5));
    marcar('Plano de contas', 'Energia');
    await waitFor(() => expect(itens()).toEqual(['Luz']));
    r.unmount();
    abrir();
    await waitFor(() => expect(itens()).toEqual(['Luz']));
  });
});
