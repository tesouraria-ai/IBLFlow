import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

// Contas a Pagar com a lista do mês e as decisões de aprovação simuladas (sem banco).
const sb = vi.hoisted(() => ({ movimentos: [] as any[], eventos: [] as any[], toasts: [] as string[], perfil: 'gestao' as 'analista' | 'gestao' | 'admin' }));
vi.mock('@/integrations/supabase/client', () => {
  const q: any = {};
  for (const op of ['select', 'eq', 'order', 'gte', 'lt', 'lte', 'is', 'or', 'in', 'limit', 'range']) q[op] = () => q;
  q.then = (ok: any, erro: any) => Promise.resolve({ data: [], error: null }).then(ok, erro);
  return { supabase: { from: () => q, rpc: async () => ({ data: true, error: null }), auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { nome: 'Gil Gerente' } } } }) } } };
});
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => false, useUserEmail: () => 'x', useNomeUsuario: () => 'Gil Gerente' }));
vi.mock('@/hooks/use-can-aprovar', () => ({ useCanAprovar: () => true, consultarPodeAprovar: async () => true, PAPEIS_APROVACAO: ['admin', 'aprovador'] }));
vi.mock('@/hooks/use-perfil-acoes', () => ({ usePerfilAcoes: () => ({ perfil: sb.perfil, cargo: 'Gerente' }) }));
vi.mock('@/hooks/use-decisoes-aprovacao', () => ({ useDecisoesAprovacao: () => sb.eventos }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
vi.mock('@/hooks/use-lancamentos-filtro', async () => { const { completosDe } = await import('./completos-mock'); return { useLancamentosDoFiltro: () => ({ movimentos: sb.movimentos, carregando: false, completos: completosDe(() => sb.movimentos) }) }; });
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-15T12:00:00-03:00') });  // calendário de Brasília = mês dos fixtures
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: (m: string) => sb.toasts.push(`ok: ${m}`), error: (m: string) => sb.toasts.push(`erro: ${m}`), info: () => {}, warning: () => {} } }));

import { alteracaoDeEnvio, fotografia, type EventoAprovacao } from '@/lib/aprovacoes';
import { aplicarSituacao, bloqueioDaAcao, eventosSituacao } from '@/lib/situacao-pagamento';
import { useStore } from '@/lib/store';
import { ContasPagar } from '@/components/pages/contas-pagar';
import { HistoricoLancamento } from '@/components/historico-lancamento';

// Lançamentos sintéticos (sem dados reais).
let n = 0;
const mov = (x: Record<string, unknown> = {}): Movimento => ({
  id: `v${++n}`, classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: `Despesa ${n}`, formaPagamento: 'Boleto',
  banco: 'BB 1234-5', centroCusto: '', competencia: '2026-11', filial: 'Filial - X', valor: 100, dataLancamento: '2026-11-01',
  dataVencimento: '2026-11-20', dataPagamento: '', status: 'pendente', origem: 'manual', empresaNome: 'ALFA', lote: 'MANUAL-1', ...x,
} as Movimento);
const AGORA = new Date('2026-11-07T14:30:00Z');
/** Selecionada e enviada ao banco (Marcar como pago / Pagar), sem decisão. */
const enviada = (x: Record<string, unknown> = {}) => { const m = mov({ situacaoPagamento: 'selecionada', ...x }); return { ...m, ...alteracaoDeEnvio(m, true, 'Ana Analista', new Date('2026-11-06T10:00:00Z')) } as Movimento; };
const aprovacao = (m: Movimento): EventoAprovacao => ({ id: 1, movimentoId: String(m.id), status: 'aprovado', motivo: null, fotografia: fotografia(m), usuarioNome: 'Bia Aprovadora', criadoEm: '2026-11-06T12:00:00Z' } as any);

function abrir(lista: Movimento[]) {
  const atualizados: [string, any][] = [];
  sb.movimentos = lista;
  useStore.setState({
    mesAno: '2026-11', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoDespesas: [], planoReceitas: [],
    updateMovimento: (id: string, u: any) => { atualizados.push([id, u]); },
  } as any);
  render(<ContasPagar />);
  return atualizados;
}
const barra = () => screen.getByRole('toolbar', { name: 'Ações nos selecionados' });
const marcar = (...itens: string[]) => { for (const i of itens) fireEvent.click(screen.getByLabelText(`Selecionar ${i}`)); };
const botaoVoltar = () => within(barra()).queryByRole('button', { name: /^Voltar para válida/ }) as HTMLButtonElement | null;

beforeEach(() => {
  cleanup(); n = 0; sb.movimentos = []; sb.eventos = []; sb.toasts = []; sb.perfil = 'gestao';
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 });
  try { localStorage.clear(); } catch { /* */ }
});

describe('regra: Voltar para válida', () => {
  it('Selecionada volta para Válida com quem e quando; sem data de pagamento nem envio; histórico acrescenta o evento', () => {
    const sel = mov({ situacaoPagamento: 'selecionada', historicoSituacao: [{ tipo: 'voltou_valida', de: 'selecionada', para: 'valida', em: '2026-11-01T10:00:00Z', por: 'Caio' }] });
    const { atualizar, ignorados } = aplicarSituacao([sel], 'voltar_valida', 'Gil Gerente', AGORA);
    expect(ignorados).toEqual([]);
    expect(atualizar).toHaveLength(1);
    const alt = atualizar[0].alteracoes as any;
    expect(alt).toEqual({
      situacaoPagamento: 'valida', motivoEmAberto: '', situacaoPagamentoPor: 'Gil Gerente', situacaoPagamentoEm: AGORA.toISOString(),
      historicoSituacao: [
        { tipo: 'voltou_valida', de: 'selecionada', para: 'valida', em: '2026-11-01T10:00:00Z', por: 'Caio' },   // o anterior fica
        { tipo: 'voltou_valida', de: 'selecionada', para: 'valida', em: AGORA.toISOString(), por: 'Gil Gerente' },
      ],
    });
    for (const campo of ['dataPagamento', 'marcadoPagamento', 'marcadoPagamentoPor', 'marcadoPagamentoEm', 'historicoEnvio']) expect(alt).not.toHaveProperty(campo);
    expect(eventosSituacao({ ...sel, ...alt })).toHaveLength(2);
  });

  it('só Selecionada; enviada ao banco, aprovada ou paga fica bloqueada com o motivo', () => {
    expect(bloqueioDaAcao(mov({ situacaoPagamento: 'selecionada' }), 'voltar_valida')).toBeNull();
    expect(bloqueioDaAcao(mov({ situacaoPagamento: 'valida' }), 'voltar_valida')).toBe('só lançamentos Selecionada');
    expect(bloqueioDaAcao(mov(), 'voltar_valida')).toBe('só lançamentos Selecionada');
    const env = enviada();
    expect(bloqueioDaAcao(env, 'voltar_valida')).toBe('já enviado ao banco');
    expect(bloqueioDaAcao(env, 'voltar_valida', [aprovacao(env)])).toBe('já aprovado');
    expect(bloqueioDaAcao(mov({ situacaoPagamento: 'selecionada', dataPagamento: '2026-11-05' }), 'voltar_valida')).toBe('já pago');
    const r = aplicarSituacao([env], 'voltar_valida', 'Gil', AGORA, [aprovacao(env)]);
    expect(r.atualizar).toEqual([]);
    expect(r.ignorados.map(i => i.motivo)).toEqual(['já aprovado']);
  });
});

describe('Contas a Pagar: Voltar para válida na barra da gestão', () => {
  it('aparece só com uma Selecionada na seleção; volta para Válida e avisa', async () => {
    const atualizados = abrir([mov({ item: 'Válida A', situacaoPagamento: 'valida' }), mov({ item: 'Selecionada B', situacaoPagamento: 'selecionada' })]);
    await act(async () => {});                                                // nome de quem está logado (auth.getUser)
    marcar('Válida A');
    expect(botaoVoltar()).toBeNull();                                         // só Válida: não aparece
    marcar('Selecionada B');
    const b = botaoVoltar()!;
    expect(b.disabled).toBe(false);
    expect(b.textContent).toBe('Voltar para válida (1)');                     // só a Selecionada é apta
    fireEvent.click(b);
    await waitFor(() => expect(atualizados).toHaveLength(1));                 // lê os completos antes de gravar
    const [id, u] = atualizados[0];
    expect(id).toBe('v2');
    expect(u).toMatchObject({ situacaoPagamento: 'valida', situacaoPagamentoPor: 'Gil Gerente' });
    expect(u.historicoSituacao).toEqual([expect.objectContaining({ tipo: 'voltou_valida', por: 'Gil Gerente' })]);
    expect(u).not.toHaveProperty('dataPagamento');
    expect(u).not.toHaveProperty('marcadoPagamento');
    expect(sb.toasts.some(t => /^ok: Voltar para válida: 1 lançamento\(s\)\. 1 sem alteração \(só lançamentos Selecionada\)/.test(t))).toBe(true);
  });

  it('Selecionada enviada ao banco: botão bloqueado e o motivo na tela; nada é gravado', () => {
    const atualizados = abrir([enviada({ item: 'Enviada C' })]);
    marcar('Enviada C');
    const b = botaoVoltar()!;
    expect(b.disabled).toBe(true);
    expect(b.getAttribute('title')).toBe('Bloqueado: Enviada C: já enviado ao banco');
    expect(within(barra()).getByText('Bloqueado: Enviada C: já enviado ao banco').getAttribute('data-bloqueio-acao')).toBe('voltar_valida');
    fireEvent.click(b);
    expect(atualizados).toEqual([]);
  });

  it('Selecionada aprovada: bloqueada com "já aprovado"; misturada com uma livre, só a livre volta', async () => {
    const aprov = enviada({ item: 'Aprovada D' });
    sb.eventos = [aprovacao(aprov)];
    const atualizados = abrir([aprov, mov({ item: 'Livre E', situacaoPagamento: 'selecionada' })]);
    marcar('Aprovada D');
    expect(botaoVoltar()!.disabled).toBe(true);
    expect(within(barra()).getByText('Bloqueado: Aprovada D: já aprovado')).toBeTruthy();
    marcar('Livre E');
    const b = botaoVoltar()!;
    expect(b.disabled).toBe(false);
    expect(b.getAttribute('title')).toBe('Bloqueado: Aprovada D: já aprovado');
    fireEvent.click(b);
    await waitFor(() => expect(atualizados).toHaveLength(1));
    expect(atualizados.map(([id]) => id)).toEqual(['v2']);
    expect(sb.toasts.some(t => /1 sem alteração \(já aprovado\)/.test(t))).toBe(true);
  });

  it('analista não vê a ação', () => {
    sb.perfil = 'analista';
    abrir([mov({ item: 'Selecionada F', situacaoPagamento: 'selecionada' })]);
    marcar('Selecionada F');
    expect(botaoVoltar()).toBeNull();
  });
});

describe('Histórico do lançamento: quem voltou para válida e quando', () => {
  it('mostra "Voltou para válida por <nome> em <data>"', async () => {
    const sel = mov({ item: 'Selecionada G', situacaoPagamento: 'selecionada' });
    const alt = aplicarSituacao([sel], 'voltar_valida', 'Gil Gerente', AGORA).atualizar[0].alteracoes;
    const depois = { ...sel, ...alt } as Movimento;
    render(<HistoricoLancamento id={String(depois.id)} titulo={depois.item} lancamento={depois} />);
    fireEvent.click(screen.getByRole('button', { name: 'Histórico do lançamento Selecionada G' }));
    const dlg = await screen.findByRole('dialog', { name: 'Histórico do lançamento' });
    const secao = dlg.querySelector('[data-secao="situacao"]') as HTMLElement;
    expect(within(secao).getByText('Situação de pagamento')).toBeTruthy();
    const itens = [...secao.querySelectorAll('li[data-evento="voltou_valida"]')].map(li => li.textContent);
    expect(itens).toEqual([`Voltou para válida por Gil Gerente em ${AGORA.toLocaleString('pt-BR')}`]);
  });
});
