import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';

const dados = vi.hoisted(() => ({ movimentos: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => {
  const q: any = { select: () => q, eq: () => q, order: () => q, then: (r: any) => Promise.resolve({ data: [], error: null }).then(r) };
  return { supabase: { from: () => q, rpc: async () => ({ data: true, error: null }), auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } } };
});
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useNomeUsuario: () => 'Teste', useUserEmail: () => null }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: dados.movimentos, carregando: false }) }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }) }));

import { analiticoDoExecutado, executadoDoMes, exportacaoAnalitico, filtrarAnalitico, ordenarAnalitico, totalExibidoAnalitico } from '@/lib/orcamento';
import { TIPOS_PADRAO } from '@/lib/tipos-receita';
import { useStore } from '@/lib/store';
import { Orcamento } from '@/components/pages/orcamento';

// Dados sintéticos.
const m = (id: string, plano: string, valor: number, extra: Record<string, any> = {}) => ({
  id, planoContas: plano, classificacao: 'DESPESAS FINANCEIRAS', item: `Item ${id}`, empresaNome: 'M2', filial: 'Centro', banco: 'BB 1', formaPagamento: 'Pix',
  valor, status: 'pendente', competencia: '2026-09', dataLancamento: '2026-09-01', dataVencimento: '2026-09-10', dataPagamento: '2026-09-10', ...extra,
});
const movs = [
  m('t1', 'Tarifas Bancárias', 9.9), m('t2', 'Tarifas Bancárias', 1000, { dataPagamento: '2026-10-02', empresaNome: 'ML NET' }), m('t3', 'Tarifas Bancárias', 50.5, { competencia: '2026-08' }),
  m('j1', 'Juros e Multas', 30), m('s1', 'Salarios a Pagar', 500, { classificacao: 'CUSTOS TRABALHISTAS' }),
  m('x1', 'Transferencias bancarias entre filiais', 7000, { classificacao: 'REPASSES ( D )' }), m('x2', 'Retirada Fulano', 800, { classificacao: 'RETIRADAS DOS SÓCIOS' }),
  m('x3', 'Pix', 300, { classificacao: 'RECEITAS' }), m('x4', 'Tarifas Bancárias', 70, { dataPagamento: '' }),
];
afterEach(() => cleanup());

describe('Analítico do Executado', () => {
  it('plano: só lançamentos daquele plano e competência; total = valor do Executado', () => {
    const l = analiticoDoExecutado(movs, TIPOS_PADRAO, '2026-09', { tipo: 'plano', plano: 'tarifas bancarias' });
    expect(l.map(x => x.id).sort()).toEqual(['t1', 't2']);
    expect(totalExibidoAnalitico(l)).toBe(executadoDoMes(movs, '2026-09', 'competencia').get('TARIFAS BANCARIAS')!.valor);
  });
  it('grupo inclui todos os planos do grupo; todos = mês inteiro', () => {
    expect(analiticoDoExecutado(movs, TIPOS_PADRAO, '2026-09', { tipo: 'grupo', grupo: 'DESPESAS FINANCEIRAS' }).map(x => x.id).sort()).toEqual(['j1', 't1', 't2']);
    expect(analiticoDoExecutado(movs, TIPOS_PADRAO, '2026-09', { tipo: 'todos' }).map(x => x.id).sort()).toEqual(['j1', 's1', 't1', 't2']);
  });
  it('transferências, retiradas e receitas não aparecem', () => {
    const ids = analiticoDoExecutado(movs, TIPOS_PADRAO, '2026-09', { tipo: 'todos' }).map(x => x.id);
    expect(ids).not.toContain('x1'); expect(ids).not.toContain('x2'); expect(ids).not.toContain('x3'); expect(ids).not.toContain('x4');
  });
  it('ordenação por valor é numérica; exportação traz linhas filtradas e ordenadas', () => {
    const todos = analiticoDoExecutado(movs, TIPOS_PADRAO, '2026-09', { tipo: 'todos' });
    expect(ordenarAnalitico(todos, 'valor', 'asc').map(x => x.valor)).toEqual([9.9, 30, 500, 1000]);
    expect(ordenarAnalitico(todos, 'valor', 'desc').map(x => x.valor)).toEqual([1000, 500, 30, 9.9]);
    const filtradas = ordenarAnalitico(filtrarAnalitico(todos, { empresa: 'M2', pagAte: '2026-09-30' }), 'valor', 'desc');
    const xls = exportacaoAnalitico(filtradas);
    expect(xls[0]).toEqual(['Data de vencimento', 'Data de pagamento', 'Competência', 'Empresa', 'Filial', 'Banco', 'Plano', 'Descrição', 'Forma de pagamento', 'Valor', 'Status', 'Origem']);
    expect(xls.slice(1).map(r => r[9])).toEqual([500, 30, 9.9]);
    expect(xls[1].slice(0, 4)).toEqual(['10/09/2026', '10/09/2026', '09/2026', 'M2']);
  });
  it('na tela: clicar no Executado do plano abre o analítico com total igual ao valor clicado; Voltar volta', () => {
    dados.movimentos = movs;
    useStore.setState({ mesAno: '2026-09', planoDespesas: [] as any, empresas: [] as any });
    render(<Orcamento />);
    fireEvent.click(screen.getByRole('button', { name: 'Analítico de Tarifas Bancárias' }));
    const tabela = screen.getByRole('table', { name: 'Lançamentos do analítico' });
    expect(within(tabela).getAllByRole('row').filter(r => r.hasAttribute('data-linha-analitico'))).toHaveLength(2);
    expect(document.querySelector('[data-total-analitico]')!.textContent).toMatch(/1\.009,90/);
    fireEvent.click(screen.getByRole('button', { name: 'Ordenar por Valor' }));
    expect([...document.querySelectorAll('[data-linha-analitico]')].map(r => r.getAttribute('data-linha-analitico'))).toEqual(['t1', 't2']);
    fireEvent.click(screen.getByRole('button', { name: 'Voltar ao orçamento' }));
    expect(screen.getByRole('tab', { name: 'Orçamento' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Analítico do grupo DESPESAS FINANCEIRAS' }));
    expect(document.querySelectorAll('[data-linha-analitico]')).toHaveLength(3);
  });
});
