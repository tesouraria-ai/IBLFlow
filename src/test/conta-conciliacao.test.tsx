import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

// "Entra na conciliação" por conta (dados.entraConciliacao; ausente = sim). Cadastro sintético.
const CONTAS = [
  { id: 1, nome: 'PARAGOMINAS (IBL) / 14455-0', empresaNome: 'IBL NET', tipo: 'banco', saldoInicial: 0 },
  { id: 2, nome: 'TAILANDIA (IBL) / 22222-2', empresaNome: 'IBL NET', tipo: 'banco', saldoInicial: 0, entraConciliacao: false },
  { id: 3, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', tipo: 'banco', saldoInicial: 0, entraConciliacao: true },
  { id: 4, nome: 'BALSAS / 38356-2', empresaNome: 'RA', tipo: 'banco', saldoInicial: 0 },
];

const sb = vi.hoisted(() => ({ admin: true, bancos: [] as any[], gravados: [] as any[], marcar: [] as any[] }));
vi.mock('@/integrations/supabase/auth-middleware', () => ({ requireSupabaseAuth: {} }));
vi.mock('@/integrations/supabase/client', () => {
  const q: any = {};
  for (const op of ['select', 'eq', 'order', 'limit', 'range', 'is', 'or', 'gte', 'lt', 'lte', 'in', 'ilike', 'neq']) q[op] = () => q;
  q.then = (ok: any, erro: any) => Promise.resolve({ data: [], error: null }).then(ok, erro);
  return { supabase: { from: () => q, rpc: async () => ({ data: true, error: null }), auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } } };
});
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => sb.admin, useUserEmail: () => 'x', useNomeUsuario: () => 'Analista Teste' }));
vi.mock('@/hooks/use-decisoes-aprovacao', () => ({ useDecisoesAprovacao: () => [] }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: [], carregando: false }) }));
vi.mock('@tanstack/react-start', async orig => ({
  ...(await orig<any>()),
  useServerFn: (fn: any) => async ({ data }: any) => {
    if (fn?.name === 'marcarConciliacaoContas' || String(fn).includes('marcar')) { sb.marcar.push(data); return data.ids.map((id: number) => ({ ...CONTAS.find(c => c.id === id), entraConciliacao: data.entra })); }
    return {};
  },
}));
vi.mock('@/lib/admin.functions', async orig => {
  const real = await orig<any>();
  const marcar = Object.assign(() => {}, { toString: () => 'marcarConciliacaoContas' });
  return { ...real, marcarConciliacaoContas: marcar, conciliarEmLote: vi.fn(), marcarConciliadoSemBanco: vi.fn() };
});

import { contasDaConciliacao, entraNaConciliacao, foraDaConciliacao } from '@/lib/conta-conciliacao';
import { pendenciasCalendario } from '@/lib/pendencias-calendario';
import { contaDaApuracao } from '@/lib/apuracao-saldos';
import { saldosPorEmpresa } from '@/lib/saldos-contas';
import { executarMarcarConciliacao } from '@/lib/admin.functions';
import { useStore } from '@/lib/store';
import { Conciliacao } from '@/components/pages/conciliacao';
import { ContasBancarias } from '@/components/pages/contas-bancarias';

(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

beforeEach(() => { cleanup(); sb.admin = true; sb.marcar = []; });

describe('regra', () => {
  it('padrão = entra; só entraConciliacao === false sai', () => {
    expect(CONTAS.map(entraNaConciliacao)).toEqual([true, false, true, true]);
    expect(contasDaConciliacao(CONTAS).map(c => c.id)).toEqual([1, 3, 4]);
  });

  it('lançamento da conta fora (pelo nome ou pelo número) sai; sem conta e das outras contas, não', () => {
    const fora = foraDaConciliacao(CONTAS as any);
    expect(fora('TAILANDIA (IBL) / 22222-2')).toBe(true);
    expect(fora('TAILANDIA IBL 22222-2')).toBe(true);           // mesma conta, outra grafia
    expect(fora('PARAGOMINAS (IBL) / 14455-0')).toBe(false);
    expect(fora('')).toBe(false);
    expect(foraDaConciliacao(CONTAS.map(c => ({ ...c, entraConciliacao: true })) as any)('TAILANDIA (IBL) / 22222-2')).toBe(false);
  });

  it('avisos de pendência do Calendário: a conta fora não gera aviso', () => {
    const resumo: any = { dias: [
      { dia: '2026-11-03', banco: 'TAILANDIA (IBL) / 22222-2', empresaNome: 'IBL NET', filial: '', qtd: 4, conciliados: 0, qtdAbertos: 0, conciliadosAbertos: 0 },
      { dia: '2026-11-04', banco: 'BALSAS / 38356-2', empresaNome: 'RA', filial: '', qtd: 2, conciliados: 0, qtdAbertos: 0, conciliadosAbertos: 0 },
    ] };
    expect(pendenciasCalendario(resumo, '2026-11-16').map(p => p.empresa).sort()).toEqual(['IBL NET', 'RA']);
    expect(pendenciasCalendario(resumo, '2026-11-16', [], foraDaConciliacao(CONTAS as any)).map(p => p.empresa)).toEqual(['RA']);
  });

  it('Apuração de Saldos: inclui contas fora da conciliação', () => {
    expect(CONTAS.filter(c => contaDaApuracao(c as any)).map(c => c.id)).toEqual([1, 2, 3, 4]);
    const [ibl] = saldosPorEmpresa({ empresas: ['IBL NET'], bancos: CONTAS as any, mes: '2026-11', informados: [], saldoFinalDe: () => 100 });
    expect(ibl.contas.map(c => c.conta)).toEqual(['PARAGOMINAS (IBL) / 14455-0', 'TAILANDIA (IBL) / 22222-2']);
  });
});

describe('servidor: marcar/desmarcar em lote (só administrador)', () => {
  const cliente = () => ({
    rpc: async () => ({ data: sb.admin, error: null }),
    from: () => ({
      select: () => ({ in: async (_c: string, ids: number[]) => ({ data: sb.bancos.filter(b => ids.includes(b.id)), error: null }) }),
      update: (l: any) => ({ eq: async (_c: string, id: number) => { sb.gravados.push({ id, ...l }); return { error: null }; } }),
    }),
  });
  beforeEach(() => { sb.gravados = []; sb.bancos = CONTAS.map(c => ({ id: c.id, dados: { ...c, saldoInicial: 123.45, filial: 'Filial X' } })); });

  it('grava só o campo entraConciliacao (o resto da conta não muda)', async () => {
    const r = await executarMarcarConciliacao({ userId: 'adm', supabase: cliente() }, { ids: [1, 2], entra: false });
    expect(r.map((c: any) => [c.id, c.entraConciliacao])).toEqual([[1, false], [2, false]]);
    expect(sb.gravados.map(g => g.dados)).toEqual([
      { ...CONTAS[0], saldoInicial: 123.45, filial: 'Filial X', entraConciliacao: false },
      { ...CONTAS[1], saldoInicial: 123.45, filial: 'Filial X', entraConciliacao: false },
    ]);
  });

  it('não-administrador ou conta inexistente: nada é gravado', async () => {
    sb.admin = false;
    await expect(executarMarcarConciliacao({ userId: 'u', supabase: cliente() }, { ids: [1], entra: false })).rejects.toThrow(/administrador/);
    sb.admin = true;
    await expect(executarMarcarConciliacao({ userId: 'adm', supabase: cliente() }, { ids: [1, 99], entra: false })).rejects.toThrow(/não encontrada: 99/);
    expect(sb.gravados).toEqual([]);
  });
});

describe('telas', () => {
  it('Conciliação: a lista de contas não tem a conta fora da conciliação', () => {
    useStore.setState({ mesAno: '2026-11', empresaSelecionada: 'Todas', dataReferencia: 'pagamento', planoDespesas: [], planoReceitas: [], empresas: [], bancos: CONTAS } as any);
    render(<Conciliacao />);
    const select = screen.getAllByRole('combobox').find(s => [...(s as HTMLSelectElement).options].some(o => o.textContent === 'Todas as contas')) as HTMLSelectElement;
    const opcoes = [...select.options].map(o => o.value);
    expect(opcoes).toContain('PARAGOMINAS (IBL) / 14455-0');
    expect(opcoes).not.toContain('TAILANDIA (IBL) / 22222-2');
  });

  it('Contas Bancárias: coluna e filtro "Conciliação"; filtrar IBL NET, selecionar todas e tirar da conciliação', async () => {
    useStore.setState({ bancos: CONTAS.map(c => ({ ...c })) as any, empresas: [{ id: 1, nome: 'RA' }, { id: 2, nome: 'IBL NET' }] as any, empresaSelecionada: 'Todas' });
    render(<ContasBancarias />);
    const coluna = (nome: string) => document.querySelector(`tr[data-conta="${nome}"] [data-conciliacao]`)!.getAttribute('data-conciliacao');
    expect(CONTAS.map(c => coluna(c.nome))).toEqual(['sim', 'nao', 'sim', 'sim']);
    fireEvent.change(screen.getByLabelText('Filtrar por conciliação'), { target: { value: 'Não' } });
    expect([...document.querySelectorAll('tr[data-conta]')].map(tr => tr.getAttribute('data-conta'))).toEqual(['TAILANDIA (IBL) / 22222-2']);
    fireEvent.change(screen.getByLabelText('Filtrar por conciliação'), { target: { value: 'Todas' } });
    fireEvent.change(screen.getByLabelText('Filtrar por empresa'), { target: { value: 'IBL NET' } });
    fireEvent.click(screen.getByLabelText('Selecionar todas as contas visíveis'));
    const barra = screen.getByRole('toolbar', { name: 'Ações nas contas selecionadas' });
    expect(barra.textContent).toContain('2 conta(s) selecionada(s)');
    fireEvent.click(within(barra).getByRole('button', { name: 'Tirar da conciliação' }));
    await waitFor(() => expect(sb.marcar).toEqual([{ ids: [1, 2], entra: false }]));
    await waitFor(() => expect(coluna('PARAGOMINAS (IBL) / 14455-0')).toBe('nao'));
  });

  it('Contas Bancárias: quem não é administrador só vê a coluna', () => {
    sb.admin = false;
    useStore.setState({ bancos: CONTAS.map(c => ({ ...c })) as any, empresas: [] as any, empresaSelecionada: 'Todas' });
    render(<ContasBancarias />);
    expect(screen.queryByLabelText('Selecionar todas as contas visíveis')).toBeNull();
    expect(screen.queryByRole('button', { name: /Entra na conciliação/ })).toBeNull();
    expect(document.querySelector('tr[data-conta="TAILANDIA (IBL) / 22222-2"] [data-conciliacao]')!.textContent).toBe('Não');
  });
});
