import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

// Conciliação: clique simples seleciona; clique duplo abre a edição (Lado Interno) ou o detalhe da linha do extrato
// (Lado Banco). Dados sintéticos.
const CONTA = 'CONTA TESTE A / 11111-1';
const sb = vi.hoisted(() => ({ movimentos: [] as any[], db: new Map<string, { dados: any; updated_at: string }>(), gravacoes: 0, toasts: [] as string[] }));
vi.mock('@/integrations/supabase/client', () => {
  const lista: any = {};
  for (const op of ['select', 'eq', 'order', 'limit', 'range', 'is', 'or', 'gte', 'lt', 'lte', 'in', 'ilike', 'neq']) lista[op] = () => lista;
  lista.then = (ok: any, erro: any) => Promise.resolve({ data: [], error: null }).then(ok, erro);
  // movimentos: leitura por id e gravação com conferência de versão (gravarPagamentoDoLote).
  const movimentos = () => ({
    select: () => ({ eq: (_c: string, id: string) => ({ single: async () => { const r = sb.db.get(id); return r ? { data: { id, dados: r.dados, updated_at: r.updated_at }, error: null } : { data: null, error: { message: 'não achou' } }; } }) }),
    update: (linha: any) => ({ eq: (_c: string, id: string) => ({ eq: (_c2: string, versao: string) => ({ select: async () => {
      const r = sb.db.get(id);
      if (!r || r.updated_at !== versao) return { data: [], error: null };
      sb.gravacoes++;
      sb.db.set(id, { dados: JSON.parse(JSON.stringify(linha.dados)), updated_at: `v${sb.gravacoes}` });
      return { data: [{ id }], error: null };
    } }) }) }),
  });
  return { supabase: { from: (t: string) => (t === 'movimentos' ? { ...lista, ...movimentos() } : lista), rpc: async () => ({ data: true, error: null }),
    auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) }, channel: () => ({ on: () => ({ subscribe: () => ({}) }) }), removeChannel: () => {} } };
});
vi.mock('@tanstack/react-start', () => ({ useServerFn: () => async () => ({}), createServerFn: () => ({ middleware: () => ({ inputValidator: () => ({ handler: () => async () => ({}) }) }) }) }));
vi.mock('@/lib/admin.functions', () => ({ conciliarEmLote: vi.fn(), marcarConciliadoSemBanco: vi.fn() }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x', useNomeUsuario: () => 'Analista Teste' }));
vi.mock('@/hooks/use-can-aprovar', () => ({ useCanAprovar: () => false, consultarPodeAprovar: async () => false, PAPEIS_APROVACAO: [] }));
vi.mock('@/hooks/use-decisoes-aprovacao', () => ({ useDecisoesAprovacao: () => [] }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
vi.mock('sonner', () => ({ toast: Object.assign((m: string) => sb.toasts.push(m), { success: (m: string) => sb.toasts.push(`ok: ${m}`), error: (m: string) => sb.toasts.push(`erro: ${m}`), info: () => {}, warning: () => {} }) }));

import { useStore } from '@/lib/store';
import { Conciliacao } from '@/components/pages/conciliacao';

(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const p = (categoria: string, nome: string, codigo: string) => ({ categoria, nome, codigo, codigoCategoria: '' });
const DESPESAS = [p('OUTRAS DESPESAS C/ IMÓVEIS', 'Energia', '2.6.5'), p('OUTRAS DESPESAS C/ IMÓVEIS', 'Aluguel', '2.6.1'), p('DESPESAS FINANCEIRAS', 'Tarifas Bancárias', '2.4.11')];
const RECEITAS = [p('RECEITAS', 'Pix', '1.1.3'), p('REPASSES ( C )', 'Repasse', '1.3.3')];

const mov = (x: Record<string, unknown>): Movimento => ({
  id: 'I1', classificacao: 'OUTRAS DESPESAS C/ IMÓVEIS', planoContas: 'Energia', item: 'CONTA DE ENERGIA', formaPagamento: 'Boleto',
  banco: CONTA, centroCusto: '', competencia: '2026-11', filial: 'Filial - Teste', valor: 100, dataLancamento: '2026-11-10',
  dataVencimento: '2026-11-10', dataPagamento: '2026-11-10', status: 'pendente', origem: 'manual', empresaNome: 'EMPRESA TESTE', lote: 'MANUAL-1', ...x,
} as Movimento);
const extrato = (x: Record<string, unknown>) => mov({ origem: 'extrato', classificacao: '', planoContas: '', lote: 'LOTE-1730000000000', ...x });

function dados() {
  return [
    mov({ id: 'I1' }),
    extrato({ id: 'E1', item: 'PAGTO ENERGIA', historicoBanco: 'PAGTO ENERGIA EQUATORIAL REF 11/2026', formaPagamento: 'SAÍDA', documentoBanco: { documento: '000123' } }),
    extrato({ id: 'E2', item: 'PIX RECEBIDO CLIENTE', formaPagamento: 'ENTRADA', valor: 50 }),
    // Conciliado (grupo CONC-1): lançamento L1 e linha do extrato E3 vinculada a ele.
    mov({ id: 'L1', item: 'ALUGUEL LOJA', classificacao: 'OUTRAS DESPESAS C/ IMÓVEIS', planoContas: 'Aluguel', status: 'conciliado', conciliadoCom: 'CONC-1', valor: 900 }),
    extrato({ id: 'E3', item: 'PAGTO ALUGUEL', formaPagamento: 'SAÍDA', status: 'conciliado', conciliadoCom: 'CONC-1', vinculadoA: 'L1', valor: 0, valorOriginal: 900 }),
  ];
}

beforeEach(() => {
  cleanup(); sb.toasts = []; sb.gravacoes = 0; localStorage.clear();
  sb.movimentos = dados();
  sb.db = new Map(sb.movimentos.map(m => [String(m.id), { dados: { ...m }, updated_at: 'v0' }]));
  useStore.setState({ mesAno: '2026-11', empresaSelecionada: 'Todas', dataReferencia: 'pagamento', planoDespesas: DESPESAS, planoReceitas: RECEITAS, empresas: [{ id: 1, nome: 'EMPRESA TESTE' }],
    bancos: [{ id: 1, nome: CONTA, empresaNome: 'EMPRESA TESTE', filial: 'Filial - Teste' }],
    aplicarMovimentos: (movs: Movimento[]) => { sb.movimentos = sb.movimentos.map(m => movs.find(x => String(x.id) === String(m.id)) ?? m); } } as any);
});

const linhaInterno = (id: string) => document.querySelector(`[data-linha-interno="${id}"]`) as HTMLElement;
const linhaBanco = (id: string) => document.querySelector(`[data-linha-banco="${id}"]`) as HTMLElement;

describe('Conciliação · Lado Interno', () => {
  it('colunas Empresa, Filial e Conta antes de Classificação; tabela rola na horizontal com Valor fixo à direita', () => {
    render(<Conciliacao />);
    const tabela = screen.getByRole('table', { name: 'Lado interno' });
    const cab = [...tabela.querySelectorAll('thead th')].map(th => th.textContent).slice(1);
    expect(cab).toEqual(['Data', 'Histórico', 'Empresa', 'Filial', 'Conta', 'Classificação', 'Valor']);
    const tds = linhaInterno('I1').querySelectorAll('td');
    expect([tds[3]!.textContent, tds[4]!.textContent, tds[5]!.textContent]).toEqual(['EMPRESA TESTE', 'Filial - Teste', CONTA]);
    expect(tabela.className).toMatch(/min-w-/);
    expect(tabela.querySelector('thead th:last-child')!.className).toMatch(/sticky right-0/);
  });

  it('clique simples seleciona (sem abrir); clique duplo abre o diálogo de edição', () => {
    render(<Conciliacao />);
    fireEvent.click(linhaInterno('I1'));
    expect(linhaInterno('I1').className).toMatch(/bg-\[hsl\(var\(--positivo\)\/0\.08\)\]/);
    expect(screen.queryByRole('dialog', { name: 'Editar lançamento' })).toBeNull();
    fireEvent.doubleClick(linhaInterno('I1'));
    const dlg = screen.getByRole('dialog', { name: 'Editar lançamento' });
    expect((within(dlg).getByLabelText('Descrição') as HTMLTextAreaElement).value).toBe('CONTA DE ENERGIA');
  });

  it('linha marcada no checkbox (seleção em lote): clique duplo não abre', () => {
    render(<Conciliacao />);
    fireEvent.click(within(linhaInterno('I1')).getByLabelText('Marcar lançamento interno'));
    fireEvent.doubleClick(linhaInterno('I1'));
    expect(screen.queryByRole('dialog', { name: 'Editar lançamento' })).toBeNull();
  });

  it('salvar grava com conferência de versão; plano de sentido contrário é bloqueado', async () => {
    render(<Conciliacao />);
    fireEvent.doubleClick(linhaInterno('I1'));
    const dlg = screen.getByRole('dialog', { name: 'Editar lançamento' });
    // Despesa: o campo só oferece despesas; forçar uma receita é recusado na gravação.
    const campo = within(dlg).getByLabelText('Classificação · Plano') as HTMLSelectElement;
    expect([...campo.options].some(o => /^RECEITAS/.test(String(o.textContent)))).toBe(false);
    const opt = document.createElement('option'); opt.value = 'RECEITAS\u0001Pix'; campo.appendChild(opt);
    fireEvent.change(campo, { target: { value: 'RECEITAS\u0001Pix' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(sb.toasts.some(t => t.startsWith('erro:'))).toBe(true));
    expect(sb.gravacoes).toBe(0);
    // Plano do catálogo e do sentido: grava (versão v0 → v1).
    fireEvent.change(campo, { target: { value: 'DESPESAS FINANCEIRAS\u0001Tarifas Bancárias' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(sb.gravacoes).toBe(1));
    expect(sb.db.get('I1')!.dados).toMatchObject({ classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Tarifas Bancárias', status: 'pendente' });
  });
});

describe('Conciliação · Lado Banco', () => {
  it('clique simples seleciona; clique duplo abre o detalhe da linha do extrato', () => {
    render(<Conciliacao />);
    fireEvent.click(linhaBanco('E1'));
    expect(screen.queryByRole('dialog', { name: 'Detalhe da linha do extrato' })).toBeNull();
    fireEvent.doubleClick(linhaBanco('E1'));
    const dlg = screen.getByRole('dialog', { name: 'Detalhe da linha do extrato' });
    expect(dlg.textContent).toContain('PAGTO ENERGIA EQUATORIAL REF 11/2026');
    expect(dlg.textContent).toContain('123'); // Dcto.
    expect(dlg.textContent).toContain(CONTA);
    expect(dlg.textContent).toContain('LOTE-1730000000000');
    expect(dlg.textContent).toContain('Pendente');
    expect(dlg.querySelector('[data-saldo-extrato]')).toBeNull(); // o arquivo não trouxe o saldo
  });

  it('linha de ENTRADA só oferece receitas; a de SAÍDA só despesas', () => {
    render(<Conciliacao />);
    fireEvent.doubleClick(linhaBanco('E2'));
    let campo = within(screen.getByRole('dialog', { name: 'Detalhe da linha do extrato' })).getByLabelText('Classificação · Plano') as HTMLSelectElement;
    expect([...campo.options].map(o => o.textContent).slice(1)).toEqual(['RECEITAS · Pix', 'REPASSES ( C ) · Repasse']);
    cleanup();
    render(<Conciliacao />);
    fireEvent.doubleClick(linhaBanco('E1'));
    campo = within(screen.getByRole('dialog', { name: 'Detalhe da linha do extrato' })).getByLabelText('Classificação · Plano') as HTMLSelectElement;
    expect([...campo.options].map(o => o.textContent).slice(1).every(r => !/^RECEITAS|^REPASSES \( C \)/.test(String(r)))).toBe(true);
  });
});

describe('Conciliado: trocar o plano não altera a conciliação', () => {
  it('linha do extrato conciliada: grava só classificação e plano (status, conciliadoCom, vinculadoA, valor e valorOriginal iguais), com aviso', async () => {
    render(<Conciliacao />);
    fireEvent.click(screen.getByRole('button', { name: /^Ver grupos/ }));
    const grupo = document.querySelector('[data-grupo="CONC-1"]') as HTMLElement;
    fireEvent.click(within(grupo).getByRole('button'));
    fireEvent.doubleClick(grupo.querySelector('[data-extrato="E3"]')!);
    const dlg = screen.getByRole('dialog', { name: 'Detalhe da linha do extrato' });
    expect(dlg.querySelector('[data-aviso-conciliado]')!.textContent).toBe('Conciliado: trocar o plano não altera a conciliação');
    expect(dlg.querySelector('[data-abrir-vinculado]')!.textContent).toBe('ALUGUEL LOJA');
    fireEvent.change(within(dlg).getByLabelText('Classificação · Plano'), { target: { value: 'OUTRAS DESPESAS C/ IMÓVEIS\u0001Aluguel' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Salvar classificação · plano' }));
    await waitFor(() => expect(sb.gravacoes).toBe(1));
    const antes = dados().find(m => m.id === 'E3') as any;
    const depois = sb.db.get('E3')!.dados;
    expect(depois).toMatchObject({ classificacao: 'OUTRAS DESPESAS C/ IMÓVEIS', planoContas: 'Aluguel' });
    for (const k of ['status', 'conciliadoCom', 'vinculadoA', 'valor', 'valorOriginal']) expect(depois[k]).toEqual(antes[k]);
  });

  it('lançamento conciliado: o diálogo de edição avisa e grava só classificação e plano; outro campo alterado é recusado', async () => {
    render(<Conciliacao />);
    fireEvent.click(screen.getByRole('button', { name: /^Ver grupos/ }));
    const grupo = document.querySelector('[data-grupo="CONC-1"]') as HTMLElement;
    fireEvent.click(within(grupo).getByRole('button'));
    fireEvent.doubleClick(grupo.querySelector('[data-lancamento="L1"]')!);
    const dlg = screen.getByRole('dialog', { name: 'Editar lançamento' });
    expect(dlg.querySelector('[data-aviso-conciliado]')!.textContent).toBe('Conciliado: trocar o plano não altera a conciliação');
    // mexer na descrição de um conciliado: recusado, nada gravado
    fireEvent.change(within(dlg).getByLabelText('Descrição'), { target: { value: 'ALUGUEL LOJA (revisado)' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(sb.toasts).toContain('erro: Lançamento conciliado: aqui só a classificação e o plano podem ser alterados.'));
    expect(sb.gravacoes).toBe(0);
    fireEvent.change(within(dlg).getByLabelText('Descrição'), { target: { value: 'ALUGUEL LOJA' } });
    fireEvent.change(within(dlg).getByLabelText('Classificação · Plano'), { target: { value: 'OUTRAS DESPESAS C/ IMÓVEIS\u0001Energia' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(sb.gravacoes).toBe(1));
    const depois = sb.db.get('L1')!.dados;
    expect(depois).toMatchObject({ classificacao: 'OUTRAS DESPESAS C/ IMÓVEIS', planoContas: 'Energia', status: 'conciliado', conciliadoCom: 'CONC-1', valor: 900 });
  });
});
