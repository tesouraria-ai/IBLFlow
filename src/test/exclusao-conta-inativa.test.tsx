import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup, fireEvent, waitFor } from '@testing-library/react';
import type { ContaBancaria } from '@/lib/types';

vi.mock('@/integrations/supabase/auth-middleware', () => ({ requireSupabaseAuth: {} }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getUser: async () => ({ data: { user: null } }) }, from: () => ({}) } }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'adm@x.com' }));

import { contarLancamentos } from '@/lib/admin.functions';
import { lancamentosLigadosAConta } from '@/lib/utils';

// Cadastro como está no banco: Dinheiro ativo "Todas" (100) e Dinheiro inativos por empresa
const CONTAS = [
  { id: 100, nome: 'Dinheiro', tipo: 'caixa', empresaNome: 'Todas', saldoInicial: 0 },
  { id: 104, nome: 'Dinheiro', tipo: 'caixa', empresaNome: 'H3', saldoInicial: 0, ativa: false },
  { id: 108, nome: 'Dinheiro', tipo: 'caixa', empresaNome: 'IBL NET', saldoInicial: 0, ativa: false },
  { id: 112, nome: 'Dinheiro', tipo: 'caixa', empresaNome: 'LA', saldoInicial: 0, ativa: false },
  { id: 136, nome: 'Dinheiro', tipo: 'caixa', empresaNome: 'VE', saldoInicial: 0, ativa: false },
  { id: 13, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', saldoInicial: 0 },
] as ContaBancaria[];
let n = 0;
const lanc = (banco: string, empresaNome: string, q: number) => Array.from({ length: q }, () => ({ id: `m${++n}`, banco, empresaNome, valor: 10 }));
const MOVIMENTOS = [...lanc('Dinheiro', 'LA', 30), ...lanc('Dinheiro', 'IBL NET', 207), ...lanc('Dinheiro', 'H3', 22), ...lanc('Dinheiro', 'VE', 89), ...lanc('AÇAILÂNDIA / 21754-9', 'RA', 5)];

/** Banco simulado para a função do servidor: bancos e movimentos (só leitura; registra qualquer escrita). */
function bancoSimulado(estado: { contas: any[]; movimentos: any[]; escritas: string[] }) {
  return {
    from: (t: string) => {
      let filtro: ((r: any) => boolean) | null = null; let de = 0; let ate = 999;
      const q: any = {
        select: () => q,
        eq: (_c: string, v: any) => { filtro = r => String(r.banco) === String(v) || r.id === v; return q; },
        ilike: (_c: string, v: string) => { const alvo = v.replace(/\\(.)/g, '$1').toUpperCase(); filtro = r => String(r.banco).toUpperCase() === alvo; return q; },
        like: (_c: string, v: string) => { const parte = v.replace(/%/g, ''); filtro = r => String(r.banco).includes(parte); return q; },
        order: () => q, range: (a: number, b: number) => { de = a; ate = b; return q; },
        delete: () => { estado.escritas.push(`delete ${t}`); return q; },
        update: () => { estado.escritas.push(`update ${t}`); return q; },
        then: (ok: any) => {
          const linhas = t === 'bancos' ? estado.contas.map(c => ({ id: c.id, dados: c })) : estado.movimentos.filter(m => !filtro || filtro(m)).map(m => ({ id: m.id, banco: m.banco, empresaNome: m.empresaNome, empresa: '' }));
          return Promise.resolve({ data: linhas.slice(de, ate + 1), error: null }).then(ok);
        },
      };
      return q;
    },
  };
}

beforeEach(() => { cleanup(); });

describe('contagem de lançamentos para excluir conta (mesma regra de ligação)', () => {
  it('Dinheiro inativo da LA (30 lançamentos de LA ligados à conta Todas): contagem zero, exclusão permitida', async () => {
    const estado = { contas: CONTAS, movimentos: MOVIMENTOS, escritas: [] as string[] };
    expect(MOVIMENTOS.filter(m => m.empresaNome === 'LA')).toHaveLength(30);
    expect(await contarLancamentos(bancoSimulado(estado), { id: 112, nome: 'Dinheiro', empresaNome: 'LA' })).toBe(0);
    expect(lancamentosLigadosAConta({ id: 112 }, CONTAS, MOVIMENTOS)).toEqual([]);
    expect(estado.escritas).toEqual([]);
  });

  it('Dinheiro inativo da IBL NET (207 lançamentos): contagem zero, exclusão permitida; o mesmo para H3 e VE', async () => {
    const sb = bancoSimulado({ contas: CONTAS, movimentos: MOVIMENTOS, escritas: [] });
    expect(await contarLancamentos(sb, { id: 108, nome: 'Dinheiro', empresaNome: 'IBL NET' })).toBe(0);
    expect(await contarLancamentos(sb, { id: 104, nome: 'Dinheiro', empresaNome: 'H3' })).toBe(0);
    expect(await contarLancamentos(sb, { id: 136, nome: 'Dinheiro', empresaNome: 'VE' })).toBe(0);
  });

  it('conta ativa com lançamentos ligados: bloqueada (Dinheiro Todas = 348; Açailândia = 5)', async () => {
    const sb = bancoSimulado({ contas: CONTAS, movimentos: MOVIMENTOS, escritas: [] });
    expect(await contarLancamentos(sb, { id: 100, nome: 'Dinheiro', empresaNome: 'Todas' })).toBe(30 + 207 + 22 + 89);
    expect(await contarLancamentos(sb, { id: 13, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA' })).toBe(5);
  });

  it('sem conta ativa de mesmo nome, a inativa continua com o próprio histórico (bloqueada)', async () => {
    const sb = bancoSimulado({ contas: CONTAS.filter(c => c.id !== 100), movimentos: MOVIMENTOS, escritas: [] });
    expect(await contarLancamentos(sb, { id: 112, nome: 'Dinheiro', empresaNome: 'LA' })).toBe(30);
  });

  it('excluir a conta inativa não altera a quantidade de lançamentos da conta Dinheiro (Todas)', async () => {
    const estado = { contas: [...CONTAS], movimentos: [...MOVIMENTOS], escritas: [] as string[] };
    const antes = await contarLancamentos(bancoSimulado(estado), { id: 100, nome: 'Dinheiro', empresaNome: 'Todas' });
    estado.contas = estado.contas.filter(c => c.id !== 112);   // só o cadastro sai; nenhum lançamento muda
    const depois = await contarLancamentos(bancoSimulado(estado), { id: 100, nome: 'Dinheiro', empresaNome: 'Todas' });
    expect([antes, depois]).toEqual([348, 348]);
    expect(estado.movimentos).toHaveLength(MOVIMENTOS.length);
  });
});

describe('tela Contas Bancárias', () => {
  it('conta inativa sem lançamentos ligados é excluída (só o cadastro) e a tela explica onde estão os lançamentos', async () => {
    vi.resetModules();
    const excluidas: number[] = [];
    vi.doMock('@/lib/admin.functions', () => ({ excluirConta: 'excluirConta', salvarConta: 'salvarConta', marcarConciliacaoContas: 'marcarConciliacaoContas', importarDadosIniciais: vi.fn() }));
    vi.doMock('@tanstack/react-start', () => ({ useServerFn: (nome: string) => (nome === 'excluirConta' ? async ({ data }: any) => { excluidas.push(data.id); return { excluida: true, lancamentos: 0 }; } : async () => ({})) }));
    const { useStore } = await import('@/lib/store');
    const { ContasBancarias } = await import('@/components/pages/contas-bancarias');
    useStore.setState({ bancos: CONTAS as any, empresas: [{ id: 1, nome: 'LA' }] as any, empresaSelecionada: 'Todas' });
    render(<ContasBancarias />);
    const linhaLA = () => screen.getAllByRole('row').find(r => r.textContent?.includes('Dinheiro') && r.textContent?.includes('LA'));
    fireEvent.click(within(linhaLA()!).getByTitle('Excluir'));
    const dlg = screen.getByRole('dialog');
    expect(within(dlg).getByText(/estão ligados à conta ativa Dinheiro \(Todas\)\. Excluir apaga só o cadastro desta conta inativa; nenhum lançamento é alterado/)).toBeTruthy();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Excluir' }));
    await waitFor(() => expect(excluidas).toEqual([112]));
    await waitFor(() => expect(linhaLA()).toBeUndefined());
    expect(useStore.getState().bancos.map((b: any) => b.id)).toContain(100);
  });
});
