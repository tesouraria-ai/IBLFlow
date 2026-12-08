import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Movimento } from '@/lib/types';
import { gruposConciliados } from '@/lib/conciliacao-regras';

// Dados sintéticos: grupo N:1 (dois lançamentos → uma linha do extrato), grupo com membro fora do mês e grupo de outra conta.
const CONTA_A = 'CONTA TESTE A / 11111-1';
const CONTA_B = 'CONTA TESTE B / 22222-2';
let n = 0;
const mov = (x: Record<string, unknown>): Movimento => ({
  id: `m${++n}`, classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Honorários', item: 'Lançamento', formaPagamento: 'Boleto',
  banco: CONTA_A, centroCusto: '', competencia: '2026-11', filial: 'Filial - Teste', valor: 10, dataLancamento: '2026-11-10',
  dataVencimento: '2026-11-10', dataPagamento: '2026-11-10', status: 'conciliado', origem: 'manual', empresaNome: 'EMPRESA TESTE', lote: 'L', ...x,
} as Movimento);
const extrato = (x: Record<string, unknown>) => mov({ origem: 'extrato', formaPagamento: 'SAÍDA', classificacao: '', planoContas: '', valor: 0, ...x });

function dados() {
  n = 0;
  const l1 = mov({ id: 'L251', item: 'FORNECEDOR A', valor: 5460, conciliadoCom: 'CONC-100', conciliadoPor: 'Analista Teste', conciliadoEm: '2026-11-11T14:06:00Z' });
  const l2 = mov({ id: 'L252', item: 'FORNECEDOR B', valor: 2475.66, filial: 'Filial - Outra', classificacao: 'CUSTOS TRABALHISTAS', conciliadoCom: 'CONC-100' });
  const e1 = extrato({ id: 'E1', item: 'PGTO QRCODE DINAMICO PIX', valorOriginal: 7935.66, vinculadoA: 'L251', conciliadoCom: 'CONC-100', conciliadoPor: 'Analista Teste', conciliadoEm: '2026-11-11T14:06:00Z' });
  // grupo com diferença absorvida por ajuste AJ- e com o lançamento-âncora fora da carga (incompleto)
  const l3 = mov({ id: 'L300', item: 'FORNECEDOR C', valor: 1900, conciliadoCom: 'CONC-200', dataPagamento: '2026-11-12' });
  const aj = mov({ id: 'AJ-1', item: 'Ajuste de conciliação (Tarifa)', valor: 49.95, classificacao: 'DESPESAS FINANCEIRAS', conciliadoCom: 'CONC-200', dataPagamento: '2026-11-12' });
  const e2 = extrato({ id: 'E2', item: 'TRANSFERENCIAS PIX', valorOriginal: 1960, vinculadoA: 'FORA-DO-MES', conciliadoCom: 'CONC-200', dataPagamento: '2026-11-12' });
  // outra conta (some com o filtro de conta)
  const l4 = mov({ id: 'L400', banco: CONTA_B, item: 'OUTRA CONTA', valor: 300, conciliadoCom: 'CONC-300', dataPagamento: '2026-11-13' });
  const e3 = extrato({ id: 'E3', banco: CONTA_B, item: 'PAGTO OUTRA', valorOriginal: 300, vinculadoA: 'L400', conciliadoCom: 'CONC-300', dataPagamento: '2026-11-13' });
  // fora do painel: conciliação 1:1 (código = id do extrato), lote do servidor e pendente
  const outros = [mov({ id: 'X1', conciliadoCom: 'E9' }), mov({ id: 'X2', conciliadoCom: 'LOTE-1' }), mov({ id: 'X3', status: 'pendente', conciliadoCom: 'CONC-100' })];
  return [l1, l2, e1, l3, aj, e2, l4, e3, ...outros];
}

describe('gruposConciliados (CONC-…)', () => {
  it('agrupa por código; extrato pelo valor original; lançamentos (com AJ-) pelo valor atual; soma, extrato e diferença', () => {
    const g = gruposConciliados(dados() as any);
    expect(g.map(x => x.codigo)).toEqual(['CONC-100', 'CONC-200', 'CONC-300']);
    const [a, b] = g;
    expect(a.lancamentos.map(m => m.id)).toEqual(['L251', 'L252']);
    expect(a.extratos.map(m => m.id)).toEqual(['E1']);
    expect([a.somaLancamentos, a.valorExtrato, a.diferenca, a.incompleto]).toEqual([-7935.66, -7935.66, 0, false]);
    expect(a.conciliadoPor).toBe('Analista Teste');
    // ajuste AJ- entra na soma; diferença = extrato − lançamentos
    expect(b.lancamentos.map(m => m.id)).toEqual(['AJ-1', 'L300']);
    expect([b.somaLancamentos, b.valorExtrato, b.diferenca]).toEqual([-1949.95, -1960, -10.05]);
    // o lançamento-âncora do vínculo não veio na carga → incompleto
    expect(b.incompleto).toBe(true);
  });

  it('incompleto também sem linha do extrato ou sem lançamento na carga', () => {
    expect(gruposConciliados([mov({ conciliadoCom: 'CONC-9' })] as any)[0]!.incompleto).toBe(true);
    expect(gruposConciliados([extrato({ conciliadoCom: 'CONC-9', valorOriginal: 5 })] as any)[0]!.incompleto).toBe(true);
    expect(gruposConciliados([])).toEqual([]);
  });
});

// ---------------- Tela ----------------
const sb = vi.hoisted(() => ({ movimentos: [] as any[] }));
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
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));

import { useStore } from '@/lib/store';
import { Conciliacao } from '@/components/pages/conciliacao';

(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

describe('Conciliação · painel de grupos conciliados', () => {
  beforeEach(() => {
    cleanup();
    sb.movimentos = dados();
    useStore.setState({ mesAno: '2026-11', empresaSelecionada: 'Todas', dataReferencia: 'pagamento', planoDespesas: [], planoReceitas: [], empresas: [],
      bancos: [{ id: 1, nome: CONTA_A, empresaNome: 'EMPRESA TESTE' }, { id: 2, nome: CONTA_B, empresaNome: 'EMPRESA TESTE' }] } as any);
  });

  it('o cartão abre o painel; expandir mostra lançamentos, extrato, soma, valor do extrato e diferença', () => {
    render(<Conciliacao />);
    fireEvent.click(screen.getByRole('button', { name: 'Ver grupos (3)' }));
    const painel = screen.getByRole('region', { name: 'Grupos conciliados' });
    const grupo = painel.querySelector('[data-grupo="CONC-100"]') as HTMLElement;
    expect(grupo.querySelector('[data-incompleto]')).toBeNull();
    fireEvent.click(within(grupo).getByRole('button'));
    const lancs = within(grupo).getByRole('table', { name: 'Lançamentos do grupo CONC-100' });
    const linhas = [...lancs.querySelectorAll('tbody tr')].map(tr => [...tr.querySelectorAll('td')].map(td => td.textContent));
    expect(linhas[0]!.slice(0, 5)).toEqual(['10/11/2026', 'FORNECEDOR A', 'EMPRESA TESTE', 'Filial - Teste', 'OUTRAS DESPESAS OPERACIONAIS']);
    expect(linhas[1]!.slice(1, 5)).toEqual(['FORNECEDOR B', 'EMPRESA TESTE', 'Filial - Outra', 'CUSTOS TRABALHISTAS']);
    const ext = within(grupo).getByRole('table', { name: 'Extrato do grupo CONC-100' });
    expect([...ext.querySelectorAll('tbody td')].map(td => td.textContent).slice(0, 3)).toEqual(['10/11/2026', 'PGTO QRCODE DINAMICO PIX', CONTA_A]);
    expect(ext.textContent).toContain('7.935,66');
    expect(grupo.querySelector('[data-soma]')!.textContent).toContain('7.935,66');
    expect(grupo.querySelector('[data-valor-extrato]')!.textContent).toContain('7.935,66');
    expect(grupo.querySelector('[data-dif]')!.textContent).toContain('0,00');
  });

  it('grupo com membro fora da carga mostra "grupo incompleto neste mês" e a diferença', () => {
    render(<Conciliacao />);
    fireEvent.click(screen.getByRole('button', { name: /^Ver grupos/ }));
    const grupo = document.querySelector('[data-grupo="CONC-200"]') as HTMLElement;
    expect(grupo.querySelector('[data-incompleto]')!.textContent).toBe('grupo incompleto neste mês');
    expect(grupo.querySelector('[data-diferenca]')!.textContent).toContain('10,05');
  });

  it('respeita o filtro de conta da tela', () => {
    render(<Conciliacao />);
    fireEvent.change(screen.getAllByRole('combobox').find(s => [...(s as HTMLSelectElement).options].some(o => o.value === CONTA_B))!, { target: { value: CONTA_B } });
    fireEvent.click(screen.getByRole('button', { name: /^Ver grupos/ }));
    expect([...document.querySelectorAll('[data-grupo]')].map(e => e.getAttribute('data-grupo'))).toEqual(['CONC-300']);
  });
});
