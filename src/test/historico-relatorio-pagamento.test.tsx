import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

// Supabase simulado: cada tabela devolve as linhas preparadas; registra os ids pedidos a aprovacoes_pagamento.
const sb = vi.hoisted(() => ({ tabelas: {} as Record<string, any[]>, idsAprovacao: [] as string[][], movimentos: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => {
  const builder = (t: string) => {
    const q: any = {};
    for (const op of ['select', 'eq', 'order', 'limit', 'range', 'is', 'or', 'gte', 'lt', 'lte', 'update', 'insert', 'upsert']) q[op] = () => q;
    q.in = (_c: string, ids: string[]) => { if (t === 'aprovacoes_pagamento') sb.idsAprovacao.push(ids); return q; };
    q.then = (ok: any, erro: any) => Promise.resolve({ data: sb.tabelas[t] ?? [], error: null }).then(ok, erro);
    return q;
  };
  return { supabase: { from: (t: string) => builder(t), rpc: async () => ({ data: true, error: null }), auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { nome: 'Ana' } } } }) } } };
});
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x', useNomeUsuario: () => 'Ana' }));
vi.mock('@/hooks/use-can-aprovar', () => ({ useCanAprovar: () => true, consultarPodeAprovar: async () => true, PAPEIS_APROVACAO: ['admin', 'aprovador'] }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
vi.mock('@/hooks/use-lancamentos-filtro', async () => { const { completosDe } = await import('./completos-mock'); return { useLancamentosDoFiltro: () => ({ movimentos: sb.movimentos, carregando: false, completos: completosDe(() => sb.movimentos) }) }; });
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-08-15T12:00:00-03:00') });  // calendário de Brasília = mês dos fixtures
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));

import { useStore } from '@/lib/store';
import { csvRelatorio } from '@/lib/relatorio-csv';
import { origemDaAprovacao, SEM_APROVACAO, situacaoPagamento } from '@/lib/aprovacoes';
import { HistoricoLancamento } from '@/components/historico-lancamento';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { ContasPagar } from '@/components/pages/contas-pagar';
import { Receitas } from '@/components/pages/receitas';
import { Relatorios } from '@/components/pages/relatorios';

(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

// Lançamentos sintéticos (sem dados reais).
const DESCRICAO_LONGA = `Pagamento do fornecedor ${'com descrição muito longa '.repeat(12)}fim`;
let n = 0;
const mov = (x: Record<string, unknown> = {}): Movimento => ({
  id: `m${++n}`, classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: `Conta ${n}`, formaPagamento: 'Boleto', banco: 'BB 1234-5',
  centroCusto: '', competencia: '2026-08', filial: 'Filial - X', valor: 100, dataLancamento: '2026-08-10', dataVencimento: '2026-08-10', dataPagamento: '',
  status: 'pendente', origem: 'manual', empresaNome: 'OLIVEIRA', lote: 'MANUAL-1', ...x,
} as Movimento);
const decisao = (movimentoId: string, status: 'aprovado' | 'recusado', usuario_nome: string, criado_em: string) =>
  ({ id: Math.random(), movimento_id: movimentoId, status, usuario_nome, criado_em, motivo: null, fotografia: { valor: 100, dataVencimento: '2026-08-10', banco: 'BB 1234-5', dadosPagamento: '' } });

function prepararStore() {
  useStore.setState({ mesAno: '2026-08', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoDespesas: [], planoReceitas: [], empresas: [] } as any);
}
beforeEach(() => { cleanup(); n = 0; sb.tabelas = {}; sb.idsAprovacao = []; sb.movimentos = []; prepararStore(); try { localStorage.clear(); } catch { /* */ } Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 }); });

/** Abre o histórico do lançamento e confere: fora da tabela, título com até 2 linhas e o texto completo no title. */
async function conferirHistorico(m: Movimento) {
  fireEvent.click(screen.getByRole('button', { name: `Histórico do lançamento ${m.item}` }));
  const dlg = await screen.findByRole('dialog', { name: 'Histórico do lançamento' });
  expect(dlg.closest('table')).toBeNull();          // não fica dentro da tabela (nem da célula sticky de Ações)
  expect(dlg.closest('td')).toBeNull();
  const titulo = within(dlg).getByRole('heading');
  expect(titulo.className).toContain('line-clamp-2');
  expect(titulo.className).toContain('break-words');
  expect(titulo.className).not.toContain('truncate');
  expect(titulo.getAttribute('title')).toBe(`Histórico · ${m.item}`);
  return dlg;
}

describe('Histórico do lançamento (diálogo de auditoria)', () => {
  it('Contas a Pagar: abre fora da tabela, com o título em até 2 linhas e o texto completo no title', async () => {
    const m = mov({ item: DESCRICAO_LONGA });
    sb.movimentos = [m];
    render(<ContasPagar />);
    await conferirHistorico(m);
  });

  it('Receitas: abre fora da tabela', async () => {
    const m = mov({ classificacao: 'RECEITAS', planoContas: 'Cartão', item: 'Receita com histórico' });
    sb.movimentos = [m];
    render(<Receitas />);
    await conferirHistorico(m);
  });

  it('Aprovação de pagamentos: aninhado no diálogo de detalhe, abre e fecha sem fechar o detalhe', async () => {
    const m = mov({ item: 'Linha da aprovação' });
    render(
      <Dialog open onOpenChange={() => {}}>
        <DialogContent data-testid="detalhe-pagamento"><DialogTitle>Detalhe</DialogTitle>
          <HistoricoLancamento id={String(m.id)} titulo={m.item} lote={(m as any).lote} />
        </DialogContent>
      </Dialog>,
    );
    const dlg = await conferirHistorico(m);
    // O diálogo do histórico não está dentro do detalhe (que tem transform): vai para o body pelo portal.
    const detalhe = () => screen.getByTestId('detalhe-pagamento');
    expect(detalhe().contains(dlg)).toBe(false);
    fireEvent.keyDown(dlg, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Histórico do lançamento' })).toBeNull());
    expect(detalhe()).toBeTruthy();
  });
});

describe('Relatórios: coluna "Origem da aprovação"', () => {
  it('regra: último evento de decisão; sem decisão, "Sem aprovação"', () => {
    const eventos = [
      { movimentoId: 'a', status: 'recusado', usuarioNome: 'Bia', criadoEm: '2026-08-11T10:00:00Z' },
      { movimentoId: 'a', status: 'aprovado', usuarioNome: 'Caio', criadoEm: '2026-08-12T15:30:00Z' },
    ] as any;
    expect(origemDaAprovacao('a', eventos)).toMatch(/^Aprovado por Caio em 12\/08\/2026/);
    expect(origemDaAprovacao('b', eventos)).toBe(SEM_APROVACAO);
  });

  it('tela: última coluna, valores das decisões, eventos pedidos só para os ids exibidos', async () => {
    const lista = Array.from({ length: 105 }, (_, i) => mov({ item: `Despesa ${i + 1}`, dataPagamento: '2026-08-10' }));
    sb.movimentos = lista;
    sb.tabelas.aprovacoes_pagamento = [decisao(String(lista[0].id), 'aprovado', 'Caio', '2026-08-12T15:30:00Z')];
    render(<Relatorios />);
    const tabela = await screen.findByRole('table');
    const cabecalhos = within(tabela).getAllByRole('columnheader').map(th => th.textContent);
    expect(cabecalhos.at(-1)).toBe('Origem da aprovação');
    await waitFor(() => expect(tabela.querySelectorAll('[data-origem-aprovacao]')[0].textContent).not.toBe('…'));
    const celulas = [...tabela.querySelectorAll('[data-origem-aprovacao]')].map(c => c.textContent);
    expect(celulas).toHaveLength(100);                                   // só a página exibida
    expect(celulas.filter(c => /^Aprovado por Caio/.test(c ?? ''))).toHaveLength(1);
    expect(celulas.filter(c => c === SEM_APROVACAO)).toHaveLength(99);
    expect(sb.idsAprovacao.flat()).toHaveLength(100);                     // não pede os 105
    // Não há seletor de colunas: a coluna não pode ser ocultada
    expect(screen.queryByRole('button', { name: /Colunas/ })).toBeNull();
  });

  it('CSV: "Origem da aprovação" é a última coluna', () => {
    const a = mov({ item: 'A' }); const b = mov({ item: 'B' });
    const csv = csvRelatorio([a, b], false, m => (m.id === a.id ? 'Aprovado por Caio em 12/08/2026 15:30' : SEM_APROVACAO));
    const [cab, l1, l2] = csv.split('\n').map(l => l.replace(/"/g, ''));
    expect(cab.split(';').at(-1)).toBe('Origem da aprovação');
    expect(l1.split(';').at(-1)).toBe('Aprovado por Caio em 12/08/2026 15:30');
    expect(l2.split(';').at(-1)).toBe(SEM_APROVACAO);
    expect(csvRelatorio([a], false).split('\n')[1].replace(/"/g, '').split(';').at(-1)).toBe(SEM_APROVACAO);
  });
});

describe('Contas a Pagar: coluna Pagamento e barra da seleção', () => {
  it('a coluna mostra a situação de pagamento (situacaoExecucao), sem botões', () => {
    const aberto = mov({ item: 'Lanc A' });
    const pago = mov({ item: 'Lanc B', dataPagamento: '2026-08-11' });
    const conciliado = mov({ item: 'Lanc C', dataPagamento: '2026-08-11', status: 'conciliado', conciliadoCom: 'ext-1' });
    const enviado = mov({ item: 'Lanc D', marcadoPagamento: true });
    sb.movimentos = [aberto, pago, conciliado, enviado];
    render(<ContasPagar />);
    const sit = (item: string) => screen.getByLabelText(`Selecionar ${item}`).closest('tr')!.querySelector('[data-celula="marcar"]') as HTMLElement;
    expect(sit('Lanc A').textContent).toBe('Pendente');
    expect(sit('Lanc B').textContent).toBe('Pago (não conciliado)');
    expect(sit('Lanc C').textContent).toBe('Conciliado');
    expect(sit('Lanc D').textContent).toBe('Pendente');
    for (const item of ['Lanc A', 'Lanc B', 'Lanc C', 'Lanc D']) expect(within(sit(item)).queryByRole('button')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Pagar Lanc|^Marcar como pago Lanc|^Retirar pagamento/ })).toBeNull();
    expect(situacaoPagamento(mov({ origem: 'extrato', lote: 'LOTE-1' }))).toBe('extrato_pendente');
  });

  it('Marcar como pago, Pagar e Retirar do envio ficam na barra da seleção', () => {
    const enviado = mov({ item: 'Enviado ao banco', marcadoPagamento: true });
    const aberto = mov({ item: 'Aberto', situacaoPagamento: 'valida' });
    sb.movimentos = [enviado, aberto];
    render(<ContasPagar />);
    fireEvent.click(screen.getByLabelText('Selecionar todos os visíveis'));
    const barra = screen.getByRole('toolbar', { name: 'Ações nos selecionados' });
    expect(within(barra).getByRole('button', { name: 'Marcar como pago' })).toBeTruthy();
    expect((within(barra).getByRole('button', { name: 'Pagar selecionados' }) as HTMLButtonElement).disabled).toBe(false);
    expect(within(barra).getByRole('button', { name: 'Retirar do envio (1)' })).toBeTruthy();
  });
});
