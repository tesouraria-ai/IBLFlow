import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

// Receita cancelada (situação "cancelada", inclusive as canceladas pelo SISGP): selo "Cancelada" (não "Recebida"), fora
// dos totais, filtro próprio, sem ações de recebimento/rejeição. Dados sintéticos.
const sb = vi.hoisted(() => ({ movimentos: [] as any[], db: new Map<string, { dados: any; updated_at: string }>(), gravacoes: 0, ouvir: null as null | (() => void) }));
vi.mock('@/integrations/supabase/client', () => {
  const lista: any = {};
  for (const op of ['select', 'eq', 'order', 'range', 'in', 'gte', 'lte', 'lt', 'or', 'is', 'limit', 'ilike', 'neq']) lista[op] = () => lista;
  lista.then = (ok: any, erro: any) => Promise.resolve({ data: [], error: null }).then(ok, erro);
  const movimentos = () => ({
    select: () => ({ eq: (_c: string, id: string) => ({ single: async () => { const r = sb.db.get(id); return r ? { data: { id, dados: r.dados, updated_at: r.updated_at }, error: null } : { data: null, error: { message: 'não achou' } }; } }) }),
  });
  return { supabase: {
    from: (t: string) => (t === 'movimentos' ? { ...lista, ...movimentos() } : lista),
    rpc: async () => ({ data: true, error: null }),
    auth: { getUser: async () => ({ data: { user: { id: 'u1', email: 'ana@exemplo.test', user_metadata: { nome: 'Ana Teste' } } } }) },
    channel: () => ({ on: () => ({ subscribe: () => ({}) }) }), removeChannel: () => {},
  } };
});
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x', useNomeUsuario: () => 'Ana Teste' }));
vi.mock('@/hooks/use-periodo', async () => {
  const React = await import('react');
  return { useMovimentosDoPeriodo: () => {
    const [, set] = React.useState(0);
    React.useEffect(() => { sb.ouvir = () => set(x => x + 1); return () => { sb.ouvir = null; }; }, []);
    return { movimentos: sb.movimentos, carregando: false };
  } };
});
vi.mock('@/lib/admin.functions', async orig => ({ ...(await orig<any>()), importarDadosIniciais: vi.fn() }));
vi.mock('@tanstack/react-start', async orig => ({ ...(await orig<any>()), useServerFn: () => async () => ({}) }));

import { useStore } from '@/lib/store';
import { Receitas } from '@/components/pages/receitas';
import { entraNoResumo, resumoPorTipo, TIPOS_PADRAO } from '@/lib/tipos-receita';

(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const CONTA = 'BB TESTE / 12345-6';
let n = 0;
const rec = (x: Record<string, unknown> = {}): Movimento => ({
  id: `r${++n}`, classificacao: 'RECEITAS', planoContas: 'Pix', item: `Receita ${n}`, formaPagamento: 'Pix', banco: CONTA, centroCusto: '',
  competencia: '2026-11', filial: 'Filial - X', valor: 100, dataLancamento: '2026-11-10', dataVencimento: '2026-11-10', dataPagamento: '',
  status: 'pendente', origem: 'manual', empresaNome: 'ALFA', lote: 'MANUAL-1', ...x,
} as Movimento);
/** Cancelada, conciliada com o caixa SISGP (o caso do print): status conciliado + situacaoPagamento cancelada. */
const cancelada = (x: Record<string, unknown> = {}) => rec({
  status: 'conciliado', conciliadoCom: 'SISGP-CAIXA-REC-9', dataPagamento: '2026-11-10', situacaoPagamento: 'cancelada', ...x,
});

beforeEach(() => {
  cleanup(); n = 0; sb.gravacoes = 0; sb.db.clear();
  useStore.setState({ mesAno: '2026-11', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [{ id: 1, nome: CONTA, tipo: 'banco', empresaNome: 'ALFA', saldoInicial: 0 }], empresas: [], planoDespesas: [], planoReceitas: [],
    aplicarMovimentos: (movs: Movimento[]) => { sb.movimentos = sb.movimentos.map(m => movs.find(x => String(x.id) === String(m.id)) ?? m); sb.ouvir?.(); } } as any);
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 });
  try { localStorage.clear(); } catch { /* */ }
});

const cartao = (rotulo: string) => within(document.querySelector('[data-cartoes]') as HTMLElement).getByText(rotulo).nextElementSibling!.textContent!.replace(/\s/g, ' ');
const linha = (item: string) => [...document.querySelectorAll('tbody tr')].find(tr => tr.textContent!.includes(item)) as HTMLElement | undefined;
const filtroStatus = () => screen.getAllByRole('combobox').find(s => [...(s as HTMLSelectElement).options].some(o => o.value === 'Rejeitadas')) as HTMLSelectElement;

describe('receita cancelada na tela Receitas', () => {
  it('mostra o selo "Cancelada" (não "Recebida"), com o tooltip da fórmula', () => {
    sb.movimentos = [cancelada({ item: 'Cancelada SISGP' })];
    render(<Receitas />);
    const l = linha('Cancelada SISGP')!;
    expect(l.querySelector('[data-status-cancelada]')).not.toBeNull();
    expect(l.textContent).toContain('Cancelada');
    expect(l.textContent).not.toContain('Recebida');
    expect(l.querySelector('[data-status-cancelada]')!.getAttribute('title')).toBe('Cancelada · fora dos totais');
    expect(l.className).toContain('opacity-60');
  });

  it('tooltip com a data do estorno SISGP quando houver canceladoSisgp', () => {
    sb.movimentos = [cancelada({ item: 'Estornada SISGP', canceladoSisgp: { em: '2026-11-24T12:00:00.000Z', status: 'X', motivo: 'Cancelado/estornado no SISGP', situacaoAnterior: null } })];
    render(<Receitas />);
    expect(linha('Estornada SISGP')!.querySelector('[data-status-cancelada]')!.getAttribute('title')).toBe('Estornada no SISGP em 24/11');
  });

  it('filtro Tipo/status: em Todos aparece (riscada); em Recebidas e Previstas não; em Canceladas aparece sozinha', () => {
    sb.movimentos = [rec({ item: 'Recebida OK', dataPagamento: '2026-11-10', status: 'conciliado', conciliadoCom: 'X' }), rec({ item: 'Prevista OK', valor: 40 }), cancelada({ item: 'Cancelada X' })];
    render(<Receitas />);
    expect([...filtroStatus().options].map(o => o.value)).toContain('Canceladas');
    expect(linha('Cancelada X')).toBeDefined();                                    // Todos
    fireEvent.change(filtroStatus(), { target: { value: 'Recebidas' } });
    expect(linha('Cancelada X')).toBeUndefined();
    expect(linha('Recebida OK')).toBeDefined();
    fireEvent.change(filtroStatus(), { target: { value: 'Previstas' } });
    expect(linha('Cancelada X')).toBeUndefined();
    expect(linha('Prevista OK')).toBeDefined();
    fireEvent.change(filtroStatus(), { target: { value: 'Canceladas' } });
    expect(linha('Cancelada X')).toBeDefined();
    expect(linha('Recebida OK')).toBeUndefined();
    expect(linha('Prevista OK')).toBeUndefined();
  });

  it('os totais não mudam com a cancelada: Recebidas/extrato e Total do período sem ela', () => {
    sb.movimentos = [rec({ item: 'Recebida OK', dataPagamento: '2026-11-10', status: 'conciliado', conciliadoCom: 'X', valor: 300 }), rec({ item: 'Prevista OK', valor: 40 }), cancelada({ item: 'Cancelada X', valor: 700 })];
    render(<Receitas />);
    expect(cartao('Recebidas/extrato')).toMatch(/R\$ 300,00/);
    expect(cartao('Total do período')).toMatch(/R\$ 340,00/);
    fireEvent.change(filtroStatus(), { target: { value: 'Canceladas' } });
    expect(cartao('Recebidas/extrato')).toMatch(/R\$ 0,00/);                       // a lista de canceladas não soma nos totais
  });

  it('linha cancelada: sem Receber, sem Desfazer recebimento e sem Rejeitar; com Editar e Histórico', () => {
    sb.movimentos = [cancelada({ item: 'Cancelada sem ações' })];
    render(<Receitas />);
    const l = linha('Cancelada sem ações')!;
    expect(l.querySelector('[data-receber]')).toBeNull();
    expect(l.querySelector('[data-desfazer-recebimento]')).toBeNull();
    expect(l.querySelector('[data-rejeitar]')).toBeNull();
    expect(l.querySelector('[title="Editar"]')).not.toBeNull();
  });

});

describe('Resumo por tipo: canceladas fora dos valores', () => {
  it('uma receita cancelada não entra no resumo por tipo (mesma regra de fora dos totais)', () => {
    expect(entraNoResumo(cancelada())).toBe(false);
    expect(entraNoResumo(rec({ dataPagamento: '2026-11-10', status: 'conciliado', conciliadoCom: 'X' }))).toBe(true);
    const r = resumoPorTipo([rec({ dataPagamento: '2026-11-10', status: 'conciliado', conciliadoCom: 'X', valor: 300 }), cancelada({ valor: 700 })], TIPOS_PADRAO, '2026-11', 'caixa');
    expect(Object.values(r.totais).reduce((s, v) => s + (Number(v) || 0), 0)).toBe(300);
  });
});
