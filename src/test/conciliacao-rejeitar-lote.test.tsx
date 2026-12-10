import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

// Conciliação · Rejeitar em lote: marcados dos dois lados, união com a linha clicada, lote vazio, ignorados, erro
// parcial e limpeza das marcações. Dados sintéticos; gravação simulada com conferência de versão.
const CONTA = 'CONTA TESTE A / 11111-1';
const sb = vi.hoisted(() => ({ movimentos: [] as any[], db: new Map<string, { dados: any; updated_at: string }>(), gravacoes: 0, toasts: [] as string[], falhar: new Set<string>() }));
vi.mock('@/integrations/supabase/client', () => {
  const lista: any = {};
  for (const op of ['select', 'eq', 'order', 'limit', 'range', 'is', 'or', 'gte', 'lt', 'lte', 'in', 'ilike', 'neq']) lista[op] = () => lista;
  lista.then = (ok: any, erro: any) => Promise.resolve({ data: [], error: null }).then(ok, erro);
  const movimentos = () => ({
    select: () => ({ eq: (_c: string, id: string) => ({ single: async () => { const r = sb.db.get(id); return r ? { data: { id, dados: r.dados, updated_at: r.updated_at }, error: null } : { data: null, error: { message: 'não achou' } }; } }) }),
    update: (linha: any) => ({ eq: (_c: string, id: string) => ({ eq: (_c2: string, versao: string) => ({ select: async () => {
      const r = sb.db.get(id);
      // Falha simulada: o banco não aceita a gravação deste id (sem conferência de versão).
      if (!r || r.updated_at !== versao || sb.falhar.has(id)) return { data: [], error: null };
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
vi.mock('sonner', () => ({ toast: Object.assign((m: string) => sb.toasts.push(m), { success: (m: string) => sb.toasts.push(`ok: ${m}`), error: (m: string) => sb.toasts.push(`erro: ${m}`), info: (m: string) => sb.toasts.push(`info: ${m}`), warning: () => {} }) }));

import { useStore } from '@/lib/store';
import { Conciliacao } from '@/components/pages/conciliacao';

(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const p = (categoria: string, nome: string, codigo: string) => ({ categoria, nome, codigo, codigoCategoria: '' });
const DESPESAS = [p('OUTRAS DESPESAS C/ IMÓVEIS', 'Energia', '2.6.5'), p('OUTRAS DESPESAS C/ IMÓVEIS', 'Aluguel', '2.6.1')];
const RECEITAS = [p('RECEITAS', 'Pix', '1.1.3')];

const mov = (x: Record<string, unknown>): Movimento => ({
  id: 'I1', classificacao: 'OUTRAS DESPESAS C/ IMÓVEIS', planoContas: 'Energia', item: 'CONTA DE ENERGIA', formaPagamento: 'Boleto',
  banco: CONTA, centroCusto: '', competencia: '2026-11', filial: 'Filial - Teste', valor: 100, dataLancamento: '2026-11-10',
  dataVencimento: '2026-11-10', dataPagamento: '2026-11-10', status: 'pendente', origem: 'manual', empresaNome: 'EMPRESA TESTE', lote: 'MANUAL-1', ...x,
} as Movimento);
const extrato = (x: Record<string, unknown>) => mov({ origem: 'extrato', classificacao: '', planoContas: '', lote: 'LOTE-1730000000000', ...x });

function dados() {
  return [
    // Lado interno: três lançamentos pendentes com data de pagamento.
    mov({ id: 'I1', item: 'CONTA ENERGIA JAN' }),
    mov({ id: 'I2', item: 'CONTA ENERGIA FEV' }),
    mov({ id: 'I3', item: 'CONTA ENERGIA MAR' }),
    // Lado banco: saídas pendentes; E4 está parcial (não é pendente: não pode ser rejeitada em lote).
    extrato({ id: 'E1', item: 'PAGTO ENERGIA 1', formaPagamento: 'SAÍDA' }),
    extrato({ id: 'E2', item: 'PAGTO ENERGIA 2', formaPagamento: 'SAÍDA' }),
    extrato({ id: 'E4', item: 'PAGTO ENERGIA 4', formaPagamento: 'SAÍDA', status: 'parcial' }),
  ];
}

beforeEach(() => {
  cleanup(); sb.toasts = []; sb.gravacoes = 0; sb.falhar = new Set(); localStorage.clear();
  sb.movimentos = dados();
  sb.db = new Map(sb.movimentos.map(m => [String(m.id), { dados: { ...m }, updated_at: 'v0' }]));
  useStore.setState({ mesAno: '2026-11', empresaSelecionada: 'Todas', dataReferencia: 'pagamento', planoDespesas: DESPESAS, planoReceitas: RECEITAS, empresas: [{ id: 1, nome: 'EMPRESA TESTE' }],
    bancos: [{ id: 1, nome: CONTA, empresaNome: 'EMPRESA TESTE', filial: 'Filial - Teste' }],
    aplicarMovimentos: (movs: Movimento[]) => { sb.movimentos = sb.movimentos.map(m => movs.find(x => String(x.id) === String(m.id)) ?? m); } } as any);
});

const linhaInterno = (id: string) => document.querySelector(`[data-linha-interno="${id}"]`) as HTMLElement;
const linhaBanco = (id: string) => document.querySelector(`[data-linha-banco="${id}"]`) as HTMLElement;
const marcarInterno = (id: string) => fireEvent.click(within(linhaInterno(id)).getByLabelText('Marcar lançamento interno'));
const marcarBanco = (id: string) => fireEvent.click(within(linhaBanco(id)).getByLabelText('Marcar lançamento do banco'));
const botaoRejeitar = () => screen.getByRole('button', { name: /^Rejeitar( \(\d+\))?$/ }) as HTMLButtonElement;
const textoBotao = () => botaoRejeitar().textContent?.trim();
const abrirRejeitar = () => fireEvent.click(botaoRejeitar());
const dialogo = () => screen.getByRole('dialog', { name: 'Rejeitar' });

describe('Conciliação · Rejeitar em lote', () => {
  it('lote vazio: botão desabilitado e sem contagem', () => {
    render(<Conciliacao />);
    expect(textoBotao()).toBe('Rejeitar');
    expect(botaoRejeitar().disabled).toBe(true);
  });

  it('marcados dos dois lados são rejeitados com um motivo; depois as marcações e a seleção são limpas', async () => {
    render(<Conciliacao />);
    marcarBanco('E1'); marcarBanco('E2'); marcarInterno('I1'); marcarInterno('I2');
    expect(textoBotao()).toBe('Rejeitar (4)');
    abrirRejeitar();
    expect(dialogo().querySelector('h2')?.textContent).toBe('Rejeitar 4 lançamentos');
    fireEvent.change(screen.getByLabelText('Motivo da rejeição'), { target: { value: 'Lançado em duplicidade' } });
    fireEvent.click(within(dialogo()).getByRole('button', { name: 'Rejeitar' }));

    await waitFor(() => expect(sb.toasts).toContain('ok: 4 lançamento(s) rejeitado(s): fora dos totais.'));
    for (const id of ['E1', 'E2', 'I1', 'I2']) {
      expect(sb.db.get(id)?.dados).toMatchObject({ status: 'rejeitado', motivoRejeicao: 'Lançado em duplicidade', rejeitadoPor: 'Analista Teste' });
      expect(sb.db.get(id)?.dados.rejeitadoEm).toBeTruthy();
    }
    expect(sb.db.get('I3')?.dados.status).toBe('pendente');
    // Limpeza: o diálogo fechou e nada segue marcado.
    expect(screen.queryByRole('dialog', { name: 'Rejeitar' })).toBeNull();
    expect(textoBotao()).toBe('Rejeitar');
    expect(botaoRejeitar().disabled).toBe(true);
  });

  it('a linha clicada que também está marcada conta uma vez (união sem duplicar)', () => {
    render(<Conciliacao />);
    marcarInterno('I1'); marcarInterno('I2');
    fireEvent.click(linhaInterno('I1'));
    expect(textoBotao()).toBe('Rejeitar (2)');
    abrirRejeitar();
    expect(dialogo().querySelector('h2')?.textContent).toBe('Rejeitar 2 lançamentos');
    expect(within(dialogo()).getAllByRole('listitem')).toHaveLength(2);
    fireEvent.click(within(dialogo()).getByRole('button', { name: 'Cancelar' }));
  });

  it('a linha clicada fora das marcações entra na união', () => {
    render(<Conciliacao />);
    marcarBanco('E1');
    fireEvent.click(linhaInterno('I3'));
    expect(textoBotao()).toBe('Rejeitar (2)');
  });

  it('pula o que não é pendente sem vínculo e avisa quantos foram ignorados', async () => {
    render(<Conciliacao />);
    marcarBanco('E4'); // parcial: não é pendente, não rejeita
    marcarInterno('I3');
    abrirRejeitar();
    expect(dialogo().querySelector('h2')?.textContent).toBe('Rejeitar lançamento');
    expect(dialogo().querySelector('[data-ignorados]')?.textContent).toContain('1 ignorado(s)');
    fireEvent.change(screen.getByLabelText('Motivo da rejeição'), { target: { value: 'Valor errado' } });
    fireEvent.click(within(dialogo()).getByRole('button', { name: 'Rejeitar' }));
    await waitFor(() => expect(sb.toasts).toContain('ok: 1 lançamento(s) rejeitado(s): fora dos totais.'));
    expect(sb.toasts).toContain('info: 1 ignorado(s): não estavam pendentes, ou estavam conciliados ou vinculados.');
    expect(sb.db.get('I3')?.dados.status).toBe('rejeitado');
    expect(sb.db.get('E4')?.dados.status).toBe('parcial');
  });

  it('erro parcial: mostra quantos foram rejeitados e quantos falharam, e os que falharam seguem marcados', async () => {
    sb.falhar = new Set(['I1']);
    render(<Conciliacao />);
    marcarBanco('E1'); marcarInterno('I1'); marcarInterno('I2');
    abrirRejeitar();
    fireEvent.change(screen.getByLabelText('Motivo da rejeição'), { target: { value: 'Valor errado' } });
    fireEvent.click(within(dialogo()).getByRole('button', { name: 'Rejeitar' }));
    // E1 é gravada; I1 falha no conflito de versão; I2 não é tentada depois da falha no mesmo bloco.
    await waitFor(() => expect(sb.toasts.some(t => t.startsWith('erro: 2 não rejeitado(s)'))).toBe(true));
    expect(sb.toasts).toContain('ok: 1 lançamento(s) rejeitado(s): fora dos totais.');
    expect(sb.db.get('E1')?.dados.status).toBe('rejeitado');
    expect(sb.db.get('I1')?.dados.status).toBe('pendente');
    expect(sb.db.get('I2')?.dados.status).toBe('pendente');
    // Quem falhou segue marcado para revisão; quem foi rejeitado saiu da seleção.
    expect((within(linhaInterno('I1')).getByLabelText('Marcar lançamento interno') as HTMLInputElement).checked).toBe(true);
    expect((within(linhaInterno('I2')).getByLabelText('Marcar lançamento interno') as HTMLInputElement).checked).toBe(true);
    expect(textoBotao()).toBe('Rejeitar (2)');
  });
});
