import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, cleanup, waitFor } from '@testing-library/react';
import type { ContaBancaria, Movimento } from '@/lib/types';

const sb = vi.hoisted(() => ({ tabelas: {} as Record<string, any[]>, rpc: {} as Record<string, any>, escritas: [] as string[] }));
vi.mock('@/lib/cobranca-baixas.functions', () => ({ lerAcessoCobranca: async () => ({ podeVer: true }), lerCadastroCobranca: 'lerCadastroCobranca', salvarCadastroCobranca: 'salvarCadastroCobranca', definirLiberacaoCobranca: 'definirLiberacaoCobranca', lerCobranca: 'lerCobranca', atribuirCobranca: 'atribuirCobranca' }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u-admin' } } }), signOut: async () => ({}) },
    rpc: async (nome: string) => (nome in sb.rpc ? { data: sb.rpc[nome], error: null } : { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }),
    from: (t: string) => {
      let de = 0; let ate = 999;
      const escrever = (op: string) => () => { sb.escritas.push(`${op} ${t}`); const r: any = { eq: () => r, then: (ok: any) => Promise.resolve({ error: null }).then(ok) }; return r; };
      const q: any = {
        select: () => q, order: () => q, ilike: () => q, eq: () => q,
        range: (a: number, b: number) => { de = a; ate = b; return q; }, limit: (n: number) => { de = 0; ate = n - 1; return q; }, gt: () => q,
        insert: escrever('insert'), update: escrever('update'), delete: escrever('delete'), upsert: escrever('upsert'),
        then: (ok: any) => Promise.resolve({ data: (sb.tabelas[t] ?? []).slice(de, ate + 1), error: null }).then(ok),
      };
      return q;
    },
  },
}));
const admin = vi.hoisted(() => ({ valor: false }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => admin.valor, useUserEmail: () => 'x@x.com', useNomeUsuario: () => 'Teste' }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn(), listarUsuarios: 'listarUsuarios' }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@/lib/senha.functions', () => ({ registrarSenhaAlterada: 'senhaAlterada', exigirTrocaSenha: 'exigirTroca' }));
vi.mock('@tanstack/react-start', () => ({ useServerFn: () => async () => [] }));

import { atribuirGrupo, calcularAcesso, contaVisivel, empresaPermitida, listarUsuariosAcesso, restricaoDoAcesso, salvarEmpresasDoGrupo, SemPermissaoAcesso, type GrupoAcesso, type Vinculo } from '@/lib/acesso';
import { bancosDaEmpresa } from '@/lib/opcoes-edicao';
import { filtroConta } from '@/lib/calendar-utils';
import { contaPertenceEmpresa, definirEmpresasLiberadas, movimentoPertenceEmpresa } from '@/lib/utils';
import { useAcessoStore } from '@/hooks/use-acesso';
import { useStore } from '@/lib/store';
import { TopBar } from '@/components/top-bar';
import { Fichas } from '@/components/pages/fichas';
import { Retiradas } from '@/components/pages/retiradas';
import { Sidebar } from '@/components/sidebar';
import { AcessosAdmin } from '@/components/acessos-admin';
import { salvarAjuste, criarLancamento } from '@/lib/fichas';
import { limparCacheRetiradas } from '@/lib/retiradas';

const AGORA = new Date('2026-11-02T12:00:00');
// Configuração aplicada no banco (grupos_acesso), com os nomes exatos de empresaNome
const GRUPOS: GrupoAcesso[] = [
  { id: 1, nome: 'Analista 1', empresas: ['RA'], ativo: true },
  { id: 2, nome: 'Analista 2', empresas: ['IBL NET', 'ML NET', 'NET PARA', 'LA', 'OLIVEIRA'], ativo: true },
  { id: 3, nome: 'Analista 3', empresas: ['ATALAIA', 'H3', 'VE', 'M2'], ativo: true },
  { id: 4, nome: 'Todas', empresas: [], ativo: true },
];
// valido_ate é uma data (vale até o fim do dia)
const v = (grupoId: number, validoAte: string | null = null, userId = 'u1'): Vinculo => ({ userId, grupoId, validoAte });
const acessoDe = (vinculos: Vinculo[], isAdmin = false, agora = AGORA) => calcularAcesso({ isAdmin, grupos: GRUPOS, vinculos, userId: 'u1', agora });
// As 10 empresas dos dados
const NOMES = ['ATALAIA', 'H3', 'IBL NET', 'LA', 'M2', 'ML NET', 'NET PARA', 'OLIVEIRA', 'RA', 'VE'];
const EMPRESAS = NOMES.map((nome, i) => ({ id: i + 1, nome }));
const BANCOS: ContaBancaria[] = [
  { id: 13, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', saldoInicial: 0 },
  { id: 2, nome: 'IMPERATRIZ / 5153-5', empresaNome: 'IBL NET', saldoInicial: 0 },
  { id: 3, nome: 'BRAGANÇA / 38370-8', empresaNome: 'M2', saldoInicial: 0 },
  { id: 100, nome: 'Dinheiro', tipo: 'caixa', empresaNome: 'Todas', saldoInicial: 0 },
  { id: 143, nome: 'Ficha Sócio', tipo: 'ficha', empresaNome: 'Todas', saldoInicial: 0 },
];
const opcoesDoTopo = () => within(screen.getAllByRole('combobox')[0]).getAllByRole('option').map(o => o.textContent);
function renderTopo(acesso: ReturnType<typeof acessoDe>, empresaSelecionada = 'Todas', empresas = EMPRESAS) {
  useStore.setState({ empresas: empresas as any, empresaSelecionada });
  useAcessoStore.getState().aplicar(acesso);
  return render(<TopBar toggleSidebar={() => {}} />);
}

beforeEach(() => { cleanup(); definirEmpresasLiberadas(null); sb.tabelas = {}; sb.rpc = {}; sb.escritas = []; admin.valor = false; limparCacheRetiradas(); });
afterEach(() => { definirEmpresasLiberadas(null); });

describe('empresas liberadas no seletor do topo', () => {
  it('Analista 1 vê só RA', () => {
    const a = acessoDe([v(1)]);
    expect(a.empresas).toEqual(['RA']);
    renderTopo(a);
    expect(opcoesDoTopo()).toEqual(['Todas as empresas liberadas', 'RA']);
  });

  it('Analista 2 vê IBL NET, ML NET, NET PARA, LA e OLIVEIRA', () => {
    const a = acessoDe([v(2)]);
    renderTopo(a);
    expect(opcoesDoTopo()).toEqual(['Todas as empresas liberadas', 'IBL NET', 'LA', 'ML NET', 'NET PARA', 'OLIVEIRA']);
  });

  it('Analista 1 + Analista 2 vê a união das duas listas', () => {
    const a = acessoDe([v(1), v(2)]);
    expect(a.empresas).toEqual(['IBL NET', 'LA', 'ML NET', 'NET PARA', 'OLIVEIRA', 'RA']);
    renderTopo(a);
    expect(opcoesDoTopo()).toEqual(['Todas as empresas liberadas', 'IBL NET', 'LA', 'ML NET', 'NET PARA', 'OLIVEIRA', 'RA']);
  });

  it('grupo "Todas" vê tudo, inclusive empresa nova cadastrada depois', () => {
    const a = acessoDe([v(4)]);
    expect([a.todas, restricaoDoAcesso(a)]).toEqual([true, null]);
    const comNova = [...EMPRESAS, { id: 99, nome: 'EMPRESA NOVA' }];
    renderTopo(a, 'Todas', comNova);
    expect(opcoesDoTopo()).toEqual(['Todas as empresas', ...NOMES, 'EMPRESA NOVA']);
    expect(contaVisivel(a, { empresaNome: 'EMPRESA NOVA' })).toBe(true);
  });

  it('valido_ate vencido não libera a empresa (vale até o fim do dia do prazo)', () => {
    expect(acessoDe([v(3, '2026-11-02')]).empresas).toEqual(['ATALAIA', 'H3', 'M2', 'VE']); // hoje: ainda vale
    const a = acessoDe([v(3, '2026-11-01')]);                                               // ontem: vencido
    expect([a.semAcesso, a.empresas]).toEqual([true, []]);
    expect(acessoDe([v(1), v(3, '2026-11-01')]).empresas).toEqual(['RA']);                    // só o grupo vencido cai
    renderTopo(a);
    expect(opcoesDoTopo()).toEqual(['Sem acesso a empresas']);
    expect(screen.getByText(/Sem acesso a empresas: peça ao administrador/)).toBeTruthy();
    // vence sozinho: o mesmo vínculo, um dia depois, deixa de valer
    expect(acessoDe([v(3, '2026-11-02')], false, new Date('2026-11-03T00:00:01')).semAcesso).toBe(true);
  });

  it('admin vê tudo, mesmo sem grupo', () => {
    const a = acessoDe([], true);
    expect(a.todas).toBe(true);
    renderTopo(a);
    expect(opcoesDoTopo()).toHaveLength(EMPRESAS.length + 1);
  });

  it('empresa não liberada (estado salvo antigo) volta para a primeira liberada', async () => {
    const a = acessoDe([v(2)]);
    expect(empresaPermitida(a, 'RA', NOMES)).toBe('IBL NET');
    renderTopo(a, 'RA');
    await waitFor(() => expect(useStore.getState().empresaSelecionada).toBe('IBL NET'));
  });

  it('acesso temporário com até 7 dias para vencer mostra aviso no cabeçalho', () => {
    const a = acessoDe([v(1), v(2, '2026-11-06')]);
    expect([a.vencendo, a.expiraEm]).toEqual([true, '2026-11-06']);
    expect(acessoDe([v(2, '2026-11-20')]).vencendo).toBe(false);
    renderTopo(a);
    expect(screen.getByText('Acesso temporário vence em 06/11/2026')).toBeTruthy();
  });
});

describe('filtros das telas e contas "Todas"', () => {
  const mov = (empresaNome: string, banco = 'AÇAILÂNDIA / 21754-9'): Movimento => ({ id: empresaNome + banco, empresaNome, banco, classificacao: 'DESPESAS', valor: 10, dataPagamento: '2026-09-10', dataVencimento: '2026-09-10', dataLancamento: '2026-09-10' } as Movimento);

  it('lançamentos de empresas não liberadas não aparecem (mesmo com "Todas" no seletor)', () => {
    definirEmpresasLiberadas(restricaoDoAcesso(acessoDe([v(1)])));  // só RA
    const movs = [mov('RA'), mov('IBL NET'), mov('M2'), mov('OLIVEIRA', 'Dinheiro')];
    expect(movs.filter(m => movimentoPertenceEmpresa(m, 'Todas')).map(m => m.empresaNome)).toEqual(['RA']);
    expect(movs.filter(m => movimentoPertenceEmpresa(m, 'M2'))).toEqual([]);
    expect(movs.filter(filtroConta('Dinheiro', 'Todas', 'Todas'))).toEqual([]); // Dinheiro da OLIVEIRA: empresa não liberada
  });

  it('contas "Todas" aparecem para quem tem ao menos uma empresa; somem sem grupo ativo', () => {
    definirEmpresasLiberadas(restricaoDoAcesso(acessoDe([v(1)])));  // só RA
    expect(bancosDaEmpresa(BANCOS, 'Todas').map(b => b.id).sort((x, y) => x - y)).toEqual([13, 100, 143]);
    expect(contaPertenceEmpresa(BANCOS[3], 'RA')).toBe(true);
    expect(contaPertenceEmpresa(BANCOS[2], 'Todas')).toBe(false); // M2
    definirEmpresasLiberadas(restricaoDoAcesso(acessoDe([v(1, '2026-10-01')]))); // vencido: sem grupo ativo
    expect(bancosDaEmpresa(BANCOS, 'Todas')).toEqual([]);
    expect(contaVisivel(acessoDe([]), BANCOS[3])).toBe(false);
    expect(contaVisivel(acessoDe([v(3)]), BANCOS[4])).toBe(true);
  });
});

describe('Fichas e Retiradas para qualquer autenticado', () => {
  const dados = () => {
    sb.tabelas = {
      fichas_socios: [{ id: 1, nome: 'Leonardo Oliveira', saldo_inicial: 300000, ativa: true }, { id: 2, nome: 'Edgar Oliveira Abreu', saldo_inicial: 100000, ativa: true }],
      fichas_lancamentos: [], fichas_ajustes_mes: [],
      // retirada de uma empresa NÃO liberada para o usuário (M2)
      movimentos: [{ id: 1, dados: { id: '1', classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: 'Retirada Leonardo Oliveira', valor: 1000, dataPagamento: '2026-09-10', competencia: '2026-09', empresaNome: 'M2', banco: 'BRAGANÇA / 38370-8' } }],
    };
  };

  it('menu mostra Fichas e Retiradas', () => {
    render(<Sidebar page="visao-geral" setPage={() => {}} open setOpen={() => {}} />);
    expect(screen.getByText('Fichas')).toBeTruthy();
    expect(screen.getByText('Retiradas')).toBeTruthy();
  });

  it('usuário sem nenhuma empresa vê todas as fichas e as retiradas de outras empresas, sem editar', async () => {
    dados();
    definirEmpresasLiberadas([]);
    useStore.setState({ mesAno: '2026-09' });
    render(<Fichas />);
    const t = await screen.findByRole('table', { name: 'Fichas dos sócios' });
    await waitFor(() => expect(within(t).getByText('Leonardo Oliveira').closest('tr')!.querySelector('[data-saldo]')!.textContent).toContain('299.000,00'));
    expect(screen.queryByRole('button', { name: /Nova operação/ })).toBeNull();
    expect(screen.queryByLabelText(/Ajuste do mês de/)).toBeNull();
    await expect(salvarAjuste(1, '2026-09', 10, false)).rejects.toThrow(/administrador/);
    await expect(criarLancamento({ tipo: 'credito', destinoId: 1, data: '2026-09-01', competencia: '2026-09', valor: 1, descricao: '' }, false)).rejects.toThrow(/administrador/);
    expect(sb.escritas).toEqual([]);
  });

  it('Retiradas mostra a retirada da empresa não liberada', async () => {
    dados();
    definirEmpresasLiberadas(['RA']);
    useStore.setState({ mesAno: '2026-09' });
    render(<Retiradas />);
    const matriz = await screen.findByRole('table', { name: 'Total de retiradas por centro e sócio' });
    await waitFor(() => expect(matriz.querySelector('[data-total-socio="Leonardo Oliveira"]')!.textContent).toContain('1.000,00'));
  });
});

describe('Configurações > Acessos (admin)', () => {
  it('lista grupos e usuários com empresas liberadas e expiração; não-admin não lista nem altera', async () => {
    await expect(listarUsuariosAcesso(false)).rejects.toBeInstanceOf(SemPermissaoAcesso);
    await expect(atribuirGrupo('u1', 1, null, false)).rejects.toBeInstanceOf(SemPermissaoAcesso);
    await expect(salvarEmpresasDoGrupo(GRUPOS[0], ['RA'], false)).rejects.toBeInstanceOf(SemPermissaoAcesso);
    await expect(salvarEmpresasDoGrupo(GRUPOS[3], ['RA'], true)).rejects.toThrow(/não tem lista/);
    await expect(atribuirGrupo('u1', 1, '2026-11-30T23:59', true)).rejects.toThrow(/Prazo inválido/);

    sb.tabelas = {
      grupos_acesso: GRUPOS.map(g => ({ id: g.id, nome: g.nome, empresas: g.empresas, ativo: g.ativo })),
      usuarios_grupos: [
        { user_id: 'u1', grupo_id: 1, valido_ate: null }, { user_id: 'u1', grupo_id: 3, valido_ate: '2099-12-31' },
        { user_id: 'u2', grupo_id: 2, valido_ate: '2020-01-01' },
      ],
    };
    sb.rpc = { listar_usuarios_acesso: [
      { id: 'u1', nome: 'Ana', email: 'ana@x.com', telefone: '', admin: false },
      { id: 'u2', nome: 'Bia', email: '', telefone: '+5591999990000', admin: false },
      { id: 'u-admin', nome: 'Admin', email: 'adm@x.com', telefone: '', admin: true },
    ] };
    useStore.setState({ empresas: EMPRESAS as any, bancos: BANCOS as any });
    render(<AcessosAdmin isAdmin />);
    const t = await screen.findByRole('table', { name: 'Usuários e grupos de acesso' });
    const linha = (id: string) => t.querySelector(`[data-usuario="${id}"]`)!;
    expect(linha('u1').querySelector('[data-empresas]')!.textContent).toBe('ATALAIA, H3, M2, RA, VE');
    expect(linha('u1').querySelector('[data-expira]')!.textContent).toBe('31/12/2099');
    expect(linha('u2').querySelector('[data-empresas]')!.textContent).toBe('Sem acesso');
    expect(linha('u-admin').querySelector('[data-empresas]')!.textContent).toBe('Todas as empresas');
    expect(screen.getAllByText(/Analista 1|Analista 2|Analista 3|Todas/).length).toBeGreaterThan(0);
    expect(screen.getByText('Todas as empresas, inclusive futuras.')).toBeTruthy();
  });
});
