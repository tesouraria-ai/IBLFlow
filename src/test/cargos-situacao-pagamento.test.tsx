import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

// Banco simulado: usuarios_cargos (leitura e upsert), has_role por papel; perfil das ações controlado por teste.
const sb = vi.hoisted(() => ({
  cargos: [] as { user_id: string; cargo: string }[], upserts: [] as any[], papeis: [] as string[], movimentos: [] as any[],
  perfil: 'analista' as 'analista' | 'gestao' | 'admin', isAdmin: true, toasts: [] as string[], usuarios: [] as any[],
}));
vi.mock('@/integrations/supabase/client', () => {
  const builder = (t: string) => {
    let filtroUser: string | null = null;
    const q: any = {};
    for (const op of ['select', 'order', 'limit', 'range', 'in']) q[op] = () => q;
    q.eq = (_c: string, v: string) => { filtroUser = v; return q; };
    q.upsert = async (linha: any) => { if (t === 'usuarios_cargos') sb.upserts.push(linha); return { error: null }; };
    q.maybeSingle = async () => ({ data: sb.cargos.find(c => c.user_id === filtroUser) ?? null, error: null });
    q.then = (ok: any, erro: any) => Promise.resolve({ data: t === 'usuarios_cargos' ? sb.cargos : [], error: null }).then(ok, erro);
    return q;
  };
  return { supabase: {
    from: (t: string) => builder(t),
    rpc: async (_f: string, a: any) => ({ data: sb.papeis.includes(a?._role), error: null }),
    auth: { getUser: async () => ({ data: { user: { id: 'u-1', user_metadata: { nome: 'Ana' } } } }) },
  } };
});
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => sb.isAdmin, useUserEmail: () => 'x', useNomeUsuario: () => 'Ana' }));
vi.mock('@/hooks/use-perfil-acoes', () => ({ usePerfilAcoes: () => ({ perfil: sb.perfil, cargo: null }) }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
vi.mock('@/hooks/use-lancamentos-filtro', async () => { const { completosDe } = await import('./completos-mock'); return { useLancamentosDoFiltro: () => ({ movimentos: sb.movimentos, carregando: false, completos: completosDe(() => sb.movimentos) }) }; });
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-08-15T12:00:00-03:00') });  // calendário de Brasília = mês dos fixtures
vi.mock('@/hooks/use-decisoes-aprovacao', () => ({ useDecisoesAprovacao: () => [] }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn(), listarUsuarios: 'listar', criarUsuario: 'criar', redefinirSenhaUsuario: 'r', definirTelefoneUsuario: 't', alterarPapelUsuario: 'p' }));
vi.mock('@/lib/correcoes-pagamentos.functions', () => ({ voltarPendente: 'pendente', moverEmpresa: 'mover' }));
vi.mock('@/lib/senha.functions', () => ({ registrarSenhaAlterada: 'senhaAlterada', exigirTrocaSenha: 'exigirTroca' }));
vi.mock('@tanstack/react-start', () => ({ useServerFn: (f: string) => async () => (f === 'listar' ? sb.usuarios : {}) }));
vi.mock('sonner', () => ({ toast: { success: (m: string) => sb.toasts.push(`ok: ${m}`), error: (m: string) => sb.toasts.push(`erro: ${m}`), info: () => {}, warning: () => {} } }));

import { CARGOS, cargoDe, carregarCargoDoUsuario, perfilDeAcoes, salvarCargo, validarCargo } from '@/lib/cargos';
import {
  ACOES_DO_PERFIL, aplicarSituacao, ROTULO_ACAO, bloqueioDaAcao, colunaPagamento, podeIrParaPagar, primeiroEmAberto, situacaoDe,
} from '@/lib/situacao-pagamento';
import { passaFiltroStatus, statusPrincipal } from '@/lib/aprovacoes';
import { resumirMes } from '@/lib/resumo-mes';
import { useStore } from '@/lib/store';
import { ContasPagar } from '@/components/pages/contas-pagar';
import { UsuariosAdmin } from '@/components/usuarios-admin';

// Lançamentos sintéticos (sem dados reais).
let n = 0;
const mov = (x: Partial<Movimento> & Record<string, unknown> = {}): Movimento => ({
  id: `m${++n}`, classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: `Despesa ${n}`, formaPagamento: 'Boleto',
  banco: 'AÇAILÂNDIA / 21754-9', centroCusto: '', competencia: '2026-08', filial: 'Filial - Açailândia', valor: 100,
  dataLancamento: '2026-08-20', dataVencimento: '2026-08-20', dataPagamento: '', status: 'pendente', origem: 'manual', empresaNome: 'RA', lote: 'MANUAL-1', ...x,
} as Movimento);
const AGORA = new Date('2026-11-07T12:00:00Z');

function abrirContasPagar(lista: Movimento[]) {
  const atualizados: [string, any][] = [];
  sb.movimentos = lista;
  useStore.setState({
    mesAno: '2026-08', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoDespesas: [],
    updateMovimento: (id: string, u: any) => { atualizados.push([id, u]); sb.movimentos = sb.movimentos.map(m => (m.id === id ? { ...m, ...u } : m)); },
  } as any);
  return { atualizados, r: render(<ContasPagar />) };
}
const barra = () => screen.getByRole('toolbar', { name: 'Ações nos selecionados' });
const botoesDaBarra = () => within(barra()).getAllByRole('button').map(b => b.textContent?.replace(/\s*\(\d+\)$/, ''));

beforeEach(() => {
  cleanup(); n = 0; sb.cargos = []; sb.upserts = []; sb.papeis = []; sb.movimentos = []; sb.perfil = 'analista'; sb.isAdmin = true; sb.toasts = []; sb.usuarios = [];
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 });
  try { localStorage.clear(); } catch { /* */ }
});

describe('cargo × papel', () => {
  it('Analista só com Usuário; Gerente, Coordenador e Supervisor só com Aprovador; Administrador sem restrição', () => {
    expect(validarCargo('Analista', 'user')).toBeNull();
    expect(validarCargo('Analista', 'aprovador')).toMatch(/Analista só com o papel Usuário/);
    for (const c of ['Gerente', 'Coordenador', 'Supervisor'] as const) {
      expect(validarCargo(c, 'aprovador')).toBeNull();
      expect(validarCargo(c, 'user')).toMatch(/só com o papel Aprovador/);
    }
    for (const c of ['Analista', 'Gerente', 'Coordenador', 'Supervisor'] as const) expect(validarCargo(c, 'admin')).toBeNull();
  });

  it('perfil das ações: admin; gestão (Gerente/Coordenador/Supervisor ou Aprovador sem cargo); analista', () => {
    expect(perfilDeAcoes('admin', 'Analista')).toBe('admin');
    expect(perfilDeAcoes('aprovador', 'Gerente')).toBe('gestao');
    expect(perfilDeAcoes('aprovador', 'Supervisor')).toBe('gestao');
    expect(perfilDeAcoes('aprovador', null)).toBe('gestao');
    expect(perfilDeAcoes('user', 'Analista')).toBe('analista');
    expect(perfilDeAcoes('user', null)).toBe('analista');
  });

  it('gravar: só administrador; validado com o papel; upsert em usuarios_cargos', async () => {
    await expect(salvarCargo(false, 'u-2', 'Analista', 'user')).rejects.toThrow(/Somente o administrador/);
    await expect(salvarCargo(true, 'u-2', 'Gerente', 'user')).rejects.toThrow(/só com o papel Aprovador/);
    await expect(salvarCargo(true, 'u-2', 'Analista', 'aprovador')).rejects.toThrow(/Analista só com o papel Usuário/);
    expect(sb.upserts).toEqual([]);
    await salvarCargo(true, 'u-2', 'Coordenador', 'aprovador');
    expect(sb.upserts).toEqual([{ user_id: 'u-2', cargo: 'Coordenador' }]);
    sb.cargos = [{ user_id: 'u-9', cargo: 'Supervisor' }];
    expect(await carregarCargoDoUsuario('u-9')).toBe('Supervisor');
    // leitura aceita qualquer caixa e devolve a grafia do banco
    sb.cargos = [{ user_id: 'u-9', cargo: 'supervisor' }];
    expect(await carregarCargoDoUsuario('u-9')).toBe('Supervisor');
    expect(cargoDe('GERENTE')).toBe('Gerente');
    expect(cargoDe('diretor')).toBeNull();
    expect(CARGOS).toEqual(['Analista', 'Gerente', 'Coordenador', 'Supervisor']);
  });

  it('tela Usuários: coluna Cargo, opções incompatíveis desabilitadas, troca grava', async () => {
    sb.usuarios = [
      { id: 'u-a', nome: 'Ana Analista', telefone: '', email: '', confirmado: true, admin: false, papel: 'user', criadoEm: '2026-01-01' },
      { id: 'u-g', nome: 'Gil Gerente', telefone: '', email: '', confirmado: true, admin: false, papel: 'aprovador', criadoEm: '2026-01-01' },
    ];
    sb.cargos = [{ user_id: 'u-g', cargo: 'Gerente' }];
    render(<UsuariosAdmin />);
    expect(await screen.findByRole('columnheader', { name: 'Cargo' })).toBeTruthy();
    const cargoGil = await screen.findByLabelText('Cargo de Gil Gerente') as HTMLSelectElement;
    await waitFor(() => expect(cargoGil.value).toBe('Gerente'));
    const cargoAna = screen.getByLabelText('Cargo de Ana Analista') as HTMLSelectElement;
    const habilitadas = (s: HTMLSelectElement) => [...s.options].filter(o => !o.disabled).map(o => o.value);
    expect(habilitadas(cargoAna)).toEqual(['Analista']);
    expect(habilitadas(cargoGil)).toEqual(['Gerente', 'Coordenador', 'Supervisor']);
    fireEvent.change(cargoAna, { target: { value: 'Analista' } });
    await waitFor(() => expect(sb.upserts).toEqual([{ user_id: 'u-a', cargo: 'Analista' }]));
  });
});

describe('situação de pagamento', () => {
  it('cada situação na coluna Pagamento; sem o campo é Pendente; pago é a data preenchida', () => {
    expect(situacaoDe(mov())).toBe('pendente');
    expect(colunaPagamento(mov()).rotulo).toBe('Pendente');
    expect(colunaPagamento(mov({ situacaoPagamento: 'valida' })).rotulo).toBe('Válida');
    expect(colunaPagamento(mov({ situacaoPagamento: 'selecionada' })).rotulo).toBe('Selecionada');
    expect(colunaPagamento(mov({ situacaoPagamento: 'em_aberto', motivoEmAberto: 'sem nota' }))).toMatchObject({ rotulo: 'Em aberto', motivo: 'sem nota' });
    expect(colunaPagamento(mov({ situacaoPagamento: 'cancelada' })).rotulo).toBe('Cancelada');
    expect(colunaPagamento(mov({ situacaoPagamento: 'selecionada', dataPagamento: '2026-08-21' })).rotulo).toBe('Pago (não conciliado)');
    expect(colunaPagamento(mov({ dataPagamento: '2026-08-21', status: 'conciliado', conciliadoCom: 'ext-1' })).rotulo).toBe('Conciliado');
  });

  it('regras: selecionar só Válida; ninguém marca em aberto pela barra; pago, enviado e extrato não mudam', () => {
    const pendente = mov(); const valida = mov({ situacaoPagamento: 'valida' }); const pago = mov({ dataPagamento: '2026-08-21' });
    const enviado = mov({ marcadoPagamento: true }); const extrato = mov({ origem: 'extrato', lote: 'LOTE-1' });
    expect(bloqueioDaAcao(pendente, 'selecionada')).toBe('só lançamentos Válida');
    expect(bloqueioDaAcao(valida, 'selecionada')).toBeNull();
    expect(bloqueioDaAcao(pago, 'valida')).toBe('já pago');
    expect(bloqueioDaAcao(enviado, 'cancelada')).toBe('já enviado ao banco');
    expect(bloqueioDaAcao(extrato, 'valida')).toBe('linha do extrato');
    // "Marcar em aberto" não existe mais em nenhum perfil (só a recusa na Aprovação de pagamentos volta para Em aberto).
    for (const perfil of ['analista', 'gestao', 'admin'] as const) expect(ACOES_DO_PERFIL[perfil]).not.toContain('em_aberto' as any);
    expect(Object.values(ROTULO_ACAO)).not.toContain('Marcar em aberto');
    expect(aplicarSituacao([valida, pendente], 'selecionada', 'Gil', AGORA)).toMatchObject({ atualizar: [{ id: valida.id }], ignorados: [{ motivo: 'só lançamentos Válida' }] });
    expect(aplicarSituacao([pendente], 'cancelada', 'Ana', AGORA).atualizar[0].alteracoes).toMatchObject({ situacaoPagamento: 'cancelada', motivoEmAberto: '' });
    // "Pagar" só Válida ou Selecionada
    expect([mov(), valida, mov({ situacaoPagamento: 'selecionada' }), mov({ situacaoPagamento: 'cancelada' })].map(podeIrParaPagar)).toEqual([false, true, true, false]);
  });

  it('Cancelada sai dos vencidos (filtro, status, alertas do resumo, cartão da tela)', () => {
    const cancelada = mov({ situacaoPagamento: 'cancelada', dataVencimento: '2026-08-01' });
    const vencida = mov({ dataVencimento: '2026-08-01' });
    expect(passaFiltroStatus(cancelada, 'Vencidos', [], '2026-11-07')).toBe(false);
    expect(passaFiltroStatus(vencida, 'Vencidos', [], '2026-11-07')).toBe(true);
    expect(statusPrincipal(cancelada, [], '2026-11-07').status).toBe('cancelado');
    const resumo = resumirMes([cancelada, vencida], '2026-08', 'pagamento', 'pagamento');
    expect(resumo.abertas.reduce((s, a) => s + a.qtd, 0)).toBe(1);
    abrirContasPagar([cancelada, vencida]);
    const cartao = [...document.querySelectorAll('[data-cartoes] p')].find(p => p.textContent === 'Vencido sem pagamento')!.parentElement!.querySelector('p:last-child')!.textContent;
    expect(cartao).toMatch(/100,00/);
  });

  it('lista do mês: primeiro as despesas em aberto (qualquer situação), depois as pagas', () => {
    const pago1 = mov({ item: 'Paga A', dataPagamento: '2026-08-02' }); const aberta = mov({ item: 'Aberta B', situacaoPagamento: 'cancelada' });
    const pago2 = mov({ item: 'Paga C', dataPagamento: '2026-08-03' }); const aberta2 = mov({ item: 'Aberta D', situacaoPagamento: 'em_aberto', motivoEmAberto: 'x' });
    expect(primeiroEmAberto([pago1, aberta, pago2, aberta2]).map(m => m.item)).toEqual(['Aberta B', 'Aberta D', 'Paga A', 'Paga C']);
    abrirContasPagar([pago1, aberta, pago2, aberta2]);
    const linhas = [...screen.getByRole('table', { name: 'Contas a pagar' }).querySelectorAll('tbody tr')].map(tr => tr.querySelector('[data-descricao]')?.textContent);
    expect(linhas).toEqual(['Aberta B', 'Aberta D', 'Paga A', 'Paga C']);
  });
});

describe('barra de seleção por cargo', () => {
  const lista = () => [mov({ item: 'L1' }), mov({ item: 'L2', situacaoPagamento: 'valida' }), mov({ item: 'L3', dataPagamento: '2026-08-21' })];

  it('analista: Marcar válida, Marcar cancelada, Pagar e Marcar como pago (sem selecionar / em aberto)', () => {
    sb.perfil = 'analista';
    abrirContasPagar(lista());
    fireEvent.click(screen.getByLabelText('Selecionar todos os visíveis'));
    const b = botoesDaBarra();
    expect(b).toEqual(expect.arrayContaining(['Marcar válida', 'Marcar cancelada', 'Pagar selecionados', 'Marcar como pago', 'Desfazer pagamento']));
    expect(b).not.toContain('Selecionar para pagamento');
    expect(b).not.toContain('Marcar em aberto');
  });

  it('gestão (Gerente/Coordenador/Supervisor): só Selecionar para pagamento (sem Marcar em aberto, válida, cancelada, Pagar)', () => {
    sb.perfil = 'gestao';
    abrirContasPagar(lista());
    fireEvent.click(screen.getByLabelText('Selecionar todos os visíveis'));
    const b = botoesDaBarra();
    expect(b).toEqual(expect.arrayContaining(['Selecionar para pagamento', 'Desfazer pagamento']));
    for (const x of ['Marcar em aberto', 'Marcar válida', 'Marcar cancelada', 'Pagar selecionados', 'Marcar como pago']) expect(b).not.toContain(x);
    expect(ACOES_DO_PERFIL.gestao).toEqual(['selecionada', 'voltar_valida']);
  });

  it('administrador: todas as ações', () => {
    sb.perfil = 'admin';
    abrirContasPagar(lista());
    fireEvent.click(screen.getByLabelText('Selecionar todos os visíveis'));
    expect(botoesDaBarra()).toEqual(expect.arrayContaining(['Marcar válida', 'Marcar cancelada', 'Selecionar para pagamento', 'Pagar selecionados', 'Marcar como pago']));
    expect(botoesDaBarra()).not.toContain('Marcar em aberto');                  // nem o administrador
    expect(screen.queryByRole('dialog', { name: 'Marcar em aberto' })).toBeNull();
  });

  it('analista marca válida: grava a situação nos aptos; o pago fica de fora', async () => {
    sb.perfil = 'analista';
    const { atualizados } = abrirContasPagar(lista());
    fireEvent.click(screen.getByLabelText('Selecionar todos os visíveis'));
    fireEvent.click(within(barra()).getByRole('button', { name: /^Marcar válida/ }));
    await waitFor(() => expect(atualizados).toHaveLength(1)); // lê os lançamentos completos antes de gravar
    expect(atualizados.map(([id, u]) => [id, u.situacaoPagamento])).toEqual([['m1', 'valida']]); // L2 já válida, L3 pago
    expect(sb.toasts.some(t => /Marcar válida: 1 lançamento/.test(t))).toBe(true);
  });

  it('gestão seleciona só as Válida; a Válida não selecionada continua Válida e aparece na lista', async () => {
    sb.perfil = 'gestao';
    const base = lista();                                                       // L1 = m1, L2 = m2, L3 = m3
    const outraValida = mov({ item: 'L4', situacaoPagamento: 'valida' });
    const { atualizados } = abrirContasPagar([...base, outraValida]);
    // Seleciona L1 (pendente), L2 (válida) e L3 (pago); L4 (válida) fica de fora.
    for (const item of ['L1', 'L2', 'L3']) fireEvent.click(screen.getByLabelText(`Selecionar ${item}`));
    fireEvent.click(within(barra()).getByRole('button', { name: /^Selecionar para pagamento/ }));
    await waitFor(() => expect(atualizados).toHaveLength(1));
    expect(atualizados.map(([id, u]) => [id, u.situacaoPagamento])).toEqual([['m2', 'selecionada']]); // só a Válida selecionada
    expect(atualizados.some(([id]) => id === outraValida.id)).toBe(false);                           // L4 não é gravada
    const situacao = (item: string) => screen.getByLabelText(`Selecionar ${item}`).closest('tr')!.querySelector('[data-situacao-pagamento]')!;
    expect(situacao('L4').getAttribute('data-situacao-pagamento')).toBe('valida');
    expect(situacao('L4').textContent).toBe('Válida');
    expect(situacao('L1').textContent).toBe('Pendente');
    expect(screen.queryByRole('button', { name: /^Marcar em aberto/ })).toBeNull();
  });

  it('"Pagar selecionados" só habilita com Válida ou Selecionada', () => {
    sb.perfil = 'analista';
    abrirContasPagar([mov({ item: 'Só pendente' })]);
    fireEvent.click(screen.getByLabelText('Selecionar Só pendente'));
    expect((within(barra()).getByRole('button', { name: 'Pagar selecionados' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('perfil do usuário logado (hook)', () => {
  it('lê papel e cargo: Aprovador com cargo Supervisor → gestão; Usuário Analista → analista', async () => {
    const { usePerfilAcoes } = await vi.importActual<typeof import('@/hooks/use-perfil-acoes')>('@/hooks/use-perfil-acoes');
    sb.isAdmin = false;
    sb.papeis = ['aprovador']; sb.cargos = [{ user_id: 'u-1', cargo: 'Supervisor' }];
    const a = renderHook(() => usePerfilAcoes());
    await waitFor(() => expect(a.result.current).toEqual({ perfil: 'gestao', cargo: 'Supervisor' }));
    sb.papeis = ['user']; sb.cargos = [{ user_id: 'u-1', cargo: 'Analista' }];
    const b = renderHook(() => usePerfilAcoes());
    await waitFor(() => expect(b.result.current).toEqual({ perfil: 'analista', cargo: 'Analista' }));
    sb.isAdmin = true;
    expect(renderHook(() => usePerfilAcoes()).result.current.perfil).toBe('admin');
  });
});
