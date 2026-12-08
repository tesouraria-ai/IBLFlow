import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

// Banco simulado: tabelas preparadas por teste; has_role conforme o papel do usuário.
const sb = vi.hoisted(() => ({ tabelas: {} as Record<string, any[]>, papeis: [] as string[], movimentos: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => {
  const builder = (t: string) => {
    const q: any = {};
    for (const op of ['select', 'eq', 'order', 'limit', 'range', 'ilike', 'in', 'is', 'or', 'gte', 'lt', 'lte']) q[op] = () => q;
    q.maybeSingle = async () => ({ data: null, error: null });
    q.then = (ok: any, erro: any) => Promise.resolve({ data: sb.tabelas[t] ?? [], error: null }).then(ok, erro);
    return q;
  };
  return {
    supabase: {
      from: (t: string) => builder(t),
      rpc: async (fn: string, args: any) => (fn === 'has_role' ? { data: sb.papeis.includes(args?._role), error: null } : { data: null, error: { code: '42883', message: 'no function' } }),
      auth: { getUser: async () => ({ data: { user: { id: 'u-analista', user_metadata: { nome: 'Analista 3' } } } }) },
    },
  };
});
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => false, useUserEmail: () => 'x', useNomeUsuario: () => 'x' }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
vi.mock('@/hooks/use-lancamentos-filtro', async () => { const { completosDe } = await import('./completos-mock'); return { useLancamentosDoFiltro: () => ({ movimentos: sb.movimentos, carregando: false, completos: completosDe(() => sb.movimentos) }) }; });
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-08-15T12:00:00-03:00') });  // calendário de Brasília = mês dos fixtures
vi.mock('@/hooks/use-orcamento', () => ({ useOrcamentoDoMes: () => ({ linhas: [], outras: [], disponivel: true, carregando: false }) }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));

import { calcularAcesso, restricaoDoAcesso, type GrupoAcesso, type Vinculo } from '@/lib/acesso';
import { contaPertenceEmpresa, definirEmpresasLiberadas, movimentoPertenceEmpresa, obterEmpresasLiberadas } from '@/lib/utils';
import { analiticoDoExecutado, daEmpresasLiberadas, orcamentoConsolidado, outrasDoMes, TODAS } from '@/lib/orcamento';
import { buscarRetiradas } from '@/lib/retiradas';
import { empresasParaFiltro } from '@/components/filtro-empresa-conta';
import { useCarregarAcesso, useAcessoStore } from '@/hooks/use-acesso';
import { useStore } from '@/lib/store';
import { Orcamento } from '@/components/pages/orcamento';
import { Retiradas } from '@/components/pages/retiradas';
import { ContasPagar } from '@/components/pages/contas-pagar';

// Grupo 3 do analista e lançamentos sintéticos (sem dados reais).
const GRUPO_3: GrupoAcesso = { id: 3, nome: 'Analista 3', ativo: true, empresas: ['ATALAIA', 'H3', 'VE', 'M2'] };
const VINCULO: Vinculo = { userId: 'u-analista', grupoId: 3, validoAte: null };
let n = 0;
const mov = (empresaNome: string, x: Record<string, unknown> = {}): Movimento => ({
  id: `m${++n}`, classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: `Despesa ${empresaNome} ${n}`, formaPagamento: 'Boleto',
  banco: `BANCO ${empresaNome}`, centroCusto: '', competencia: '2026-08', filial: '', valor: 100, dataLancamento: '2026-08-10', dataVencimento: '2026-08-10',
  dataPagamento: '2026-08-10', status: 'pendente', origem: 'manual', empresaNome, lote: 'MANUAL-1', ...x,
} as Movimento);
const retirada = (empresaNome: string) => mov(empresaNome, { classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: 'Retirada Otavio Socorro Alves Santa Rosa', item: `Retirada ${empresaNome}` });
const linhasBanco = (lista: Movimento[]) => lista.map(m => ({ id: m.id, dados: m }));

function comoAnalistaDoGrupo3() {
  const acesso = calcularAcesso({ isAdmin: false, grupos: [GRUPO_3], vinculos: [VINCULO], userId: 'u-analista' });
  definirEmpresasLiberadas(restricaoDoAcesso(acesso));
  return acesso;
}
const prepararStore = () => useStore.setState({
  mesAno: '2026-08', empresaSelecionada: 'Todas', modoCompetencia: true, dataReferencia: 'pagamento', bancos: [], planoDespesas: [],
  empresas: ['ATALAIA', 'H3', 'VE', 'M2', 'RA', 'IBL NET'].map((nome, i) => ({ id: i + 1, nome })),
} as any);

beforeEach(() => { cleanup(); n = 0; sb.tabelas = {}; sb.papeis = []; sb.movimentos = []; prepararStore(); Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 }); try { localStorage.clear(); } catch { /* */ } });
afterEach(() => { definirEmpresasLiberadas(null); });

describe('analista do grupo 3 (ATALAIA, H3, VE, M2)', () => {
  it('acesso: só as empresas do grupo', () => {
    const acesso = comoAnalistaDoGrupo3();
    expect(acesso.todas).toBe(false);
    expect(acesso.empresas).toEqual(['ATALAIA', 'H3', 'M2', 'VE']);
    expect(obterEmpresasLiberadas()).toEqual(['ATALAIA', 'H3', 'M2', 'VE']);
  });

  it('Orçamento: executado, receita, outras receitas e analítico de todas as empresas', () => {
    comoAnalistaDoGrupo3();
    const movs = [mov('H3', { valor: 100 }), mov('RA', { valor: 250 }), mov('IBL NET', { valor: 50 })];
    const base = { movimentos: movs, tipos: [], linhas: [], outras: [], catalogo: [], mes: '2026-08', modo: 'competencia' as const };
    expect(orcamentoConsolidado({ ...base, todasAsEmpresas: true }).totais.executado).toBe(400);   // tela Orçamento
    expect(orcamentoConsolidado(base).totais.executado).toBe(100);                                 // card da Visão Geral (liberadas)
    const outras = [{ competencia: '2026-08', empresa: 'RA', descricao: 'Aluguel', valor: 30 }, { competencia: '2026-08', empresa: 'H3', descricao: 'x', valor: 20 }] as any;
    expect(outrasDoMes(outras, '2026-08', TODAS, true).map(o => o.empresa)).toEqual(['RA', 'H3']);
    expect(outrasDoMes(outras, '2026-08', TODAS).map(o => o.empresa)).toEqual(['H3']);
    expect(analiticoDoExecutado(movs, [], '2026-08', { tipo: 'todos' }, true).map(m => m.empresaNome)).toEqual(['H3', 'RA', 'IBL NET']);
    expect(analiticoDoExecutado(movs, [], '2026-08', { tipo: 'todos' }).map(m => m.empresaNome)).toEqual(['H3']);
  });

  it('Orçamento (tela): subtítulo "Consolidado de todas as empresas"; seletor de empresa com "Todas" e todas as empresas', async () => {
    comoAnalistaDoGrupo3();
    sb.movimentos = [mov('H3'), mov('RA')];
    render(<Orcamento />);
    expect(await screen.findByText(/Consolidado de todas as empresas · Competência/)).toBeTruthy();
    expect(screen.queryByText(/liberadas para você/)).toBeNull();
    // Analítico do mês: lançamentos e seletor de empresa com todas as empresas (inclusive fora do grupo 3) e "Todas"
    fireEvent.click(screen.getByRole('button', { name: 'Analítico completo do mês' }));
    const seletor = await screen.findByLabelText('Empresa do analítico') as HTMLSelectElement;
    expect([...seletor.options].map(o => o.value)).toEqual(['Todas', 'H3', 'RA']);
  });

  it('Fichas e Retiradas: retiradas de todas as empresas (a leitura não usa o filtro de empresas)', async () => {
    comoAnalistaDoGrupo3();
    sb.tabelas.movimentos = linhasBanco([retirada('H3'), retirada('RA'), retirada('IBL NET')]);
    const lidas = await buscarRetiradas();                       // a mesma leitura de Fichas e Retiradas
    expect(lidas.map(m => m.empresaNome)).toEqual(['H3', 'RA', 'IBL NET']);
    render(<Retiradas />);
    const centro = await screen.findByLabelText('Centro') as HTMLSelectElement;
    await waitFor(() => expect([...centro.options].map(o => o.textContent)).toEqual(expect.arrayContaining(['Todos', 'H3', 'RA', 'IBL NET'])));
  });

  it('demais telas: só as empresas do grupo (Contas a Pagar, filtros, contas, card do orçamento)', () => {
    comoAnalistaDoGrupo3();
    expect(movimentoPertenceEmpresa(mov('H3'), 'Todas')).toBe(true);
    expect(movimentoPertenceEmpresa(mov('RA'), 'Todas')).toBe(false);
    expect(empresasParaFiltro(['ATALAIA', 'H3', 'VE', 'M2', 'RA', 'IBL NET'])).toEqual(['ATALAIA', 'H3', 'M2', 'VE']);
    expect(contaPertenceEmpresa({ nome: 'BB RA', empresaNome: 'RA', tipo: 'banco' }, 'Todas')).toBe(false);
    expect(daEmpresasLiberadas([mov('H3'), mov('RA')]).map(m => m.empresaNome)).toEqual(['H3']);
    sb.movimentos = [mov('H3', { item: 'Conta da H3', dataPagamento: '' }), mov('RA', { item: 'Conta da RA', dataPagamento: '' })];
    render(<ContasPagar />);
    const tabela = screen.getByRole('table', { name: 'Contas a pagar' });
    expect(within(tabela).queryByText('Conta da H3')).toBeTruthy();
    expect(within(tabela).queryByText('Conta da RA')).toBeNull();
  });
});

describe('Aprovador', () => {
  it('acesso: todas as empresas (como o administrador), mesmo com grupo restrito', () => {
    const acesso = calcularAcesso({ isAdmin: false, aprovador: true, grupos: [GRUPO_3], vinculos: [VINCULO], userId: 'u-analista' });
    expect(acesso).toMatchObject({ todas: true, semAcesso: false, gruposAtivos: ['Aprovador'] });
    expect(restricaoDoAcesso(acesso)).toBeNull();
  });

  it('ao entrar: sem restrição; tudo aparece em todas as telas', async () => {
    sb.papeis = ['aprovador'];
    sb.tabelas.grupos_acesso = [{ id: 3, nome: 'Analista 3', ativo: true, empresas: ['H3'] }];
    sb.tabelas.usuarios_grupos = [{ user_id: 'u-analista', grupo_id: 3, valido_ate: null }];
    renderHook(() => useCarregarAcesso());
    await waitFor(() => expect(useAcessoStore.getState().acesso.gruposAtivos).toEqual(['Aprovador']));
    expect(obterEmpresasLiberadas()).toBeNull();
    expect(movimentoPertenceEmpresa(mov('RA'), 'Todas')).toBe(true);
    expect(empresasParaFiltro(['H3', 'RA'])).toEqual(['H3', 'RA']);
    sb.movimentos = [mov('H3', { item: 'Conta da H3', dataPagamento: '' }), mov('RA', { item: 'Conta da RA', dataPagamento: '' })];
    render(<ContasPagar />);
    const tabela = screen.getByRole('table', { name: 'Contas a pagar' });
    expect(within(tabela).queryByText('Conta da H3')).toBeTruthy();
    expect(within(tabela).queryByText('Conta da RA')).toBeTruthy();
    const base = { movimentos: [mov('H3'), mov('RA')], tipos: [], linhas: [], outras: [], catalogo: [], mes: '2026-08', modo: 'competencia' as const };
    expect(orcamentoConsolidado(base).totais.executado).toBe(200);
  });

  it('usuário comum ao entrar: as empresas do grupo', async () => {
    sb.papeis = ['user'];
    sb.tabelas.grupos_acesso = [{ id: 3, nome: 'Analista 3', ativo: true, empresas: ['ATALAIA', 'H3', 'VE', 'M2'] }];
    sb.tabelas.usuarios_grupos = [{ user_id: 'u-analista', grupo_id: 3, valido_ate: null }];
    renderHook(() => useCarregarAcesso());
    await waitFor(() => expect(obterEmpresasLiberadas()).toEqual(['ATALAIA', 'H3', 'M2', 'VE']));
  });
});
