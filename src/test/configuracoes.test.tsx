import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';

// Supabase simulado: registra o que cada tela consulta (para garantir que Configurações não baixa os lançamentos).
const consultas: string[] = [];
const tabelas: Record<string, any[]> = {};
const upserts: any[] = [];
function consulta(tabela: string) {
  const q: any = {
    select: (_c: string, opcoes?: { count?: string; head?: boolean }) => { consultas.push(`${tabela}:${opcoes?.head ? 'count' : 'select'}`); return q; },
    eq: () => q, order: () => q, ilike: () => q, contains: () => q,
    upsert: async (linha: any) => { upserts.push([tabela, linha]); return { error: null }; },
    insert: async (linha: any) => { upserts.push([tabela, linha]); return { error: null }; },
    then: (ok: (r: any) => void) => ok(tabela === 'movimentos' ? { count: 16020, error: null, data: null } : { data: tabelas[tabela] ?? [], error: null }),
  };
  return q;
}
let admin = true;
const excluirFilialMock = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getUser: async () => ({ data: { user: null } }) }, from: (t: string) => consulta(t) } }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => admin, useUserEmail: () => 'adm@x.com' }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn(), excluirFilial: 'excluirFilial', listarUsuarios: 'l', criarUsuario: 'c', redefinirSenhaUsuario: 'r', definirTelefoneUsuario: 't', alterarPapelUsuario: 'p' }));
vi.mock('@/lib/ixc.functions', () => ({ testarConexaoIxc: 'testarConexaoIxc' }));
vi.mock('@/lib/ixc-sincronizacao.functions', () => ({ simularSincronizacaoIxc: 's', gravarSincronizacaoIxc: 'g', confirmarVinculoIxc: 'v' }));
vi.mock('@/lib/ixc-agenda.functions', () => ({ lerAgendaIxc: 'lerAgendaIxc', salvarAgendaIxc: 'salvarAgendaIxc' }));
vi.mock('@/lib/cobranca-baixas.functions', () => ({ lerCadastroCobranca: 'lerCadastroCobranca', salvarCadastroCobranca: 'salvarCadastroCobranca', definirLiberacaoCobranca: 'definirLiberacaoCobranca' }));
vi.mock('@/lib/exportacao-sheets.functions', () => ({ lerExportacaoSheets: 'lerExportacaoSheets', salvarExportacaoSheets: 'salvarExportacaoSheets', atualizarExportacaoSheets: 'atualizarExportacaoSheets' }));
vi.mock('@/components/exportacao-sheets-admin', () => ({ ExportacaoSheetsAdmin: () => null }));
vi.mock('@/lib/senha.functions', () => ({ registrarSenhaAlterada: 'senhaAlterada', exigirTrocaSenha: 'exigirTroca' }));
const listarUsuariosMock = vi.hoisted(() => vi.fn(async (): Promise<any[]> => []));
vi.mock('@tanstack/react-start', () => ({ useServerFn: (nome: string) => nome === 'excluirFilial' ? excluirFilialMock : nome === 'l' ? listarUsuariosMock : async () => [] }));

import { useStore } from '@/lib/store';
import { Configuracoes } from '@/components/pages/configuracoes';

beforeEach(() => {
  cleanup(); consultas.length = 0; upserts.length = 0; admin = true; excluirFilialMock.mockReset();
  listarUsuariosMock.mockReset(); listarUsuariosMock.mockResolvedValue([]);
  try { localStorage.clear(); } catch { /* */ }
  vi.spyOn(window, 'matchMedia').mockImplementation((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} }) as any);
  useStore.setState({ empresaSelecionada: 'Todas', empresas: [{ id: 4, nome: 'RA TELECOM', cnpj: '' }] as any, movimentos: [], planoDespesas: [], planoReceitas: [],
    bancos: [{ id: 13, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', saldoInicial: 0 }, { id: 132, nome: 'Dinheiro', tipo: 'caixa', empresaNome: 'RA', saldoInicial: 0 }] as any });
});

describe('Configurações', () => {
  it('abre sem baixar lançamentos: total por contagem; seções pesadas só com o menu aberto', async () => {
    const r = render(<Configuracoes />);
    await screen.findByText(/16\.020 movimentos no banco/);
    expect(consultas.filter(c => c.startsWith('movimentos'))).toEqual(['movimentos:count']);
    expect(r.queryByText('Contas bancárias e saldos iniciais')).toBeNull();
    expect(r.queryByText('Filiais')).toBeNull();
  });

  it('excluir filial: confirma; recusa quando há lançamentos (mostra quantos); exclui quando não há', async () => {
    const r = render(<Configuracoes />);
    fireEvent.click(r.getByRole('button', { name: /Cadastros/ }));
    fireEvent.change(r.getByLabelText('Grupo das filiais'), { target: { value: 'RA' } });
    const confirmar = vi.spyOn(window, 'confirm').mockReturnValue(true);
    excluirFilialMock.mockResolvedValueOnce({ excluida: false, lancamentos: 376 });
    fireEvent.click(r.getByLabelText('Excluir filial Filial - Rondon'));
    await waitFor(() => expect(excluirFilialMock).toHaveBeenCalledWith({ data: { grupo: 'RA', filial: 'Filial - Rondon' } }));
    expect(confirmar).toHaveBeenCalled();
    expect(r.getByLabelText('Excluir filial Filial - Rondon')).toBeTruthy(); // continua na lista
    excluirFilialMock.mockResolvedValueOnce({ excluida: true, lancamentos: 0 });
    fireEvent.click(r.getByLabelText('Excluir filial Filial - Timon'));
    await waitFor(() => expect(r.queryByLabelText('Excluir filial Filial - Timon')).toBeNull());
  });

  it('não administrador não vê o botão de excluir filial', () => {
    admin = false;
    const r = render(<Configuracoes />);
    fireEvent.click(r.getByRole('button', { name: /Cadastros/ }));
    fireEvent.change(r.getByLabelText('Grupo das filiais'), { target: { value: 'RA' } });
    expect(r.queryByLabelText(/Excluir filial/)).toBeNull();
  });
});

describe('Configurações: seção Usuários recolhível', () => {
  const usuario = { id: 'u1', nome: 'Ana Teste', email: 'ana@x', telefone: '', confirmado: true, admin: false, papel: 'user', criadoEm: '2026-01-01T00:00:00Z' };
  const cabecalho = (r: ReturnType<typeof render>) => r.getByRole('button', { name: /^Usuários/ });

  it('inicia recolhida: sem o formulário nem a tabela, e o cabeçalho diz que está fechado', async () => {
    const r = render(<Configuracoes />);
    await screen.findByText(/16\.020 movimentos no banco/);
    const botao = cabecalho(r);
    expect(botao.getAttribute('aria-expanded')).toBe('false');
    expect(botao.getAttribute('aria-controls')).toBeTruthy();
    expect(r.queryByRole('button', { name: 'Criar usuário' })).toBeNull();
    expect(listarUsuariosMock).not.toHaveBeenCalled();
  });

  it('clicar abre e mostra o formulário e a tabela; clicar de novo fecha', async () => {
    listarUsuariosMock.mockResolvedValue([usuario]);
    const r = render(<Configuracoes />);
    await screen.findByText(/16\.020 movimentos no banco/);
    fireEvent.click(cabecalho(r));
    expect(cabecalho(r).getAttribute('aria-expanded')).toBe('true');
    expect(r.getByRole('button', { name: 'Criar usuário' })).toBeTruthy();
    expect(await r.findByText('Ana Teste')).toBeTruthy();
    fireEvent.click(cabecalho(r));
    expect(cabecalho(r).getAttribute('aria-expanded')).toBe('false');
    expect(r.queryByRole('button', { name: 'Criar usuário' })).toBeNull();
    expect(r.queryByText('Ana Teste')).toBeNull();
  });

  it('as ações da tabela continuam funcionando depois de abrir (ex.: redefinir senha abre e cancela)', async () => {
    listarUsuariosMock.mockResolvedValue([usuario]);
    const r = render(<Configuracoes />);
    await screen.findByText(/16\.020 movimentos no banco/);
    fireEvent.click(cabecalho(r));
    const linha = (await r.findByText('Ana Teste')).closest('tr') as HTMLElement;
    fireEvent.click(within(linha).getByRole('button', { name: 'Redefinir senha' }));
    expect(within(linha).getByRole('button', { name: 'Cancelar' })).toBeTruthy();
    fireEvent.click(within(linha).getByRole('button', { name: 'Cancelar' }));
    expect(within(linha).queryByRole('button', { name: 'Cancelar' })).toBeNull();
  });

  it('a seção Usuários não usa localStorage (o estado vale só nesta tela)', async () => {
    const r = render(<Configuracoes />);
    await screen.findByText(/16\.020 movimentos no banco/);
    fireEvent.click(cabecalho(r));
    expect(localStorage.getItem('cf-config-usuarios')).toBeNull();
  });
});
