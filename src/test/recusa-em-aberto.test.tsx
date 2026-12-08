import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

// Banco simulado: movimentos (leitura e atualização) e aprovacoes_pagamento (inserção das decisões).
const sb = vi.hoisted(() => ({ movimentos: [] as any[], eventos: [] as any[], inseridos: [] as any[], atualizados: [] as { id: string; dados: any }[], toasts: [] as string[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u-apr', user_metadata: { nome: 'Gil Gerente' } } } }) },
    rpc: async (fn: string, args: any) => (fn === 'has_role' ? { data: args._role === 'aprovador', error: null } : { data: null, error: { message: 'rpc' } }),
    from: (t: string) => {
      let ids: string[] | null = null;
      const q: any = {
        select: () => q, eq: () => q, gte: () => q, lte: () => q, order: () => q, range: () => q, limit: () => q, gt: () => q,
        in: (_c: string, v: string[]) => { ids = v; return q; },
        insert: async (linhas: any[]) => { sb.inseridos.push(...linhas); sb.eventos.push(...linhas.map((l, i) => ({ ...l, id: sb.eventos.length + i + 1, criado_em: '2026-11-08T15:00:00Z' }))); return { error: null }; },
        update: (v: any) => ({ eq: async (_c: string, id: string) => { sb.atualizados.push({ id, dados: v.dados }); sb.movimentos = sb.movimentos.map(m => (String(m.id) === id ? { ...v.dados } : m)); return { error: null }; } }),
        then: (ok: any) => {
          const lista = t === 'movimentos' ? sb.movimentos.filter(m => !ids || ids.includes(String(m.id))).map(m => ({ id: m.id, dados: m })) : sb.eventos;
          return Promise.resolve({ data: lista, error: null }).then(ok);
        },
      };
      return q;
    },
  },
}));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => false, useUserEmail: () => 'x' }));
vi.mock('@/hooks/use-can-aprovar', () => ({ useCanAprovar: () => true, consultarPodeAprovar: async () => true, PAPEIS_APROVACAO: ['admin', 'aprovador'] }));
vi.mock('@/hooks/use-perfil-acoes', () => ({ usePerfilAcoes: () => ({ perfil: 'gestao', cargo: 'Gerente' }) }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
vi.mock('@/hooks/use-lancamentos-filtro', async () => { const { completosDe } = await import('./completos-mock'); return { useLancamentosDoFiltro: () => ({ movimentos: sb.movimentos, carregando: false, completos: completosDe(() => sb.movimentos) }) }; });
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-15T12:00:00-03:00') });  // calendário de Brasília = mês dos fixtures
vi.mock('@/hooks/use-decisoes-aprovacao', () => ({ useDecisoesAprovacao: () => [] }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: (m: string) => sb.toasts.push(`ok: ${m}`), error: (m: string) => sb.toasts.push(`erro: ${m}`), info: () => {}, warning: () => {} } }));

import { alteracaoDeEnvio, decisoes, linhaDoTempo, montarLinhas, type EventoAprovacao } from '@/lib/aprovacoes';
import { alteracoesDaRecusa, colunaPagamento, motivoDaRecusa } from '@/lib/situacao-pagamento';
import { useStore } from '@/lib/store';
import { AprovacaoPagamentos } from '@/components/pages/aprovacao-pagamentos';
import { ContasPagar } from '@/components/pages/contas-pagar';

// Lançamentos sintéticos (sem dados reais): enviado ao banco, com data de pagamento (Marcar como pago / Pagar).
let n = 0;
const AGORA = new Date(2026, 10, 8, 10, 0, 0);
const enviado = (x: Record<string, unknown> = {}): Movimento => {
  const base = {
    id: `p${++n}`, classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: `Fornecedor ${n} - NF 1`, formaPagamento: 'Boleto',
    banco: 'AÇAILÂNDIA / 21754-9', centroCusto: '', competencia: '2026-11', filial: 'Filial - Açailândia', valor: 100,
    dataLancamento: '2026-11-10', dataVencimento: '2026-11-10', dataPagamento: '2026-11-07', status: 'pendente', origem: 'manual', empresaNome: 'RA', lote: 'MANUAL-1',
    situacaoPagamento: 'selecionada', ...x,
  } as any;
  return { ...base, ...alteracaoDeEnvio(base, true, 'Ana Analista', new Date('2026-11-07T09:00:00Z')) } as Movimento;
};
const hojeBr = () => { const d = new Date(); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`; };

beforeEach(() => { cleanup(); n = 0; sb.movimentos = []; sb.eventos = []; sb.inseridos = []; sb.atualizados = []; sb.toasts = []; Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 }); try { localStorage.clear(); } catch { /* */ } });

describe('regras da recusa', () => {
  it('sem motivo é bloqueada (decisão e volta para Em aberto)', () => {
    const m = enviado();
    expect(() => decisoes(montarLinhas([m], []), 'recusado', '  ', true, { id: 'u', nome: 'Gil' })).toThrow(/escreva o motivo/);
    expect(() => alteracoesDaRecusa(m, 'Gil', '')).toThrow(/escreva o motivo/);
  });

  it('com motivo: Em aberto, motivo "Recusada por <nome> em <data>: <motivo>", sem data de pagamento e sem envio', () => {
    const m = enviado();
    const alt = alteracoesDaRecusa(m, 'Gil Gerente', '  valor errado ', AGORA) as any;
    expect(motivoDaRecusa('Gil Gerente', 'valor errado', AGORA)).toBe('Recusada por Gil Gerente em 08/11/2026: valor errado');
    expect(alt).toMatchObject({ situacaoPagamento: 'em_aberto', motivoEmAberto: 'Recusada por Gil Gerente em 08/11/2026: valor errado', dataPagamento: '', marcadoPagamento: false, marcadoPagamentoPor: null });
    expect(alt.historicoEnvio.map((e: any) => e.tipo)).toEqual(['enviado', 'retirado']);
  });
});

describe('Aprovação de pagamentos: recusar pela tela', () => {
  it('sem motivo o botão fica bloqueado; com motivo grava a recusa e volta o lançamento para Em aberto, sem data e sem envio', async () => {
    const m = enviado({ item: 'Fornecedor X - NF 9' });
    sb.movimentos = [m];
    useStore.setState({ mesAno: '2026-11', empresas: [{ id: 1, nome: 'RA' }] as any, bancos: [], empresaSelecionada: 'Todas' } as any);
    render(<AprovacaoPagamentos />);
    const tabela = await screen.findByRole('table', { name: 'Pagamentos para aprovação' });
    await waitFor(() => expect(within(tabela).getAllByRole('row')).toHaveLength(2));
    fireEvent.click(within(tabela).getAllByRole('row')[1]);
    const det = await screen.findByRole('dialog');
    fireEvent.click(within(det).getByRole('button', { name: 'Recusar' }));
    const rec = await screen.findByRole('dialog', { name: /Recusar 1 pagamento/ });
    const botao = within(rec).getByRole('button', { name: 'Recusar' }) as HTMLButtonElement;
    expect(botao.disabled).toBe(true);                                         // sem motivo: bloqueada
    fireEvent.change(within(rec).getByLabelText('Motivo da recusa'), { target: { value: '   ' } });
    expect(botao.disabled).toBe(true);                                         // só espaços: bloqueada
    expect(sb.inseridos).toEqual([]);
    fireEvent.change(within(rec).getByLabelText('Motivo da recusa'), { target: { value: 'valor errado' } });
    fireEvent.click(botao);
    // A recusa continua em aprovacoes_pagamento
    await waitFor(() => expect(sb.inseridos).toHaveLength(1));
    expect(sb.inseridos[0]).toMatchObject({ movimento_id: m.id, status: 'recusado', motivo: 'valor errado', usuario_nome: 'Gil Gerente' });
    // E o lançamento volta para Em aberto, sem data de pagamento e fora do envio
    await waitFor(() => expect(sb.atualizados).toHaveLength(1));
    const d = sb.atualizados[0].dados;
    expect(d).toMatchObject({ id: m.id, situacaoPagamento: 'em_aberto', motivoEmAberto: `Recusada por Gil Gerente em ${hojeBr()}: valor errado`, dataPagamento: '', marcadoPagamento: false });
    expect(d.valor).toBe(100);                                                 // o resto do lançamento fica
    expect(sb.toasts.some(t => /recusado\(s\): voltaram para Em aberto/.test(t))).toBe(true);
    // Histórico do lançamento: enviado, recusado (com o motivo) e retirado do envio
    const eventos: EventoAprovacao[] = sb.eventos.map(e => ({ movimentoId: e.movimento_id, status: e.status, motivo: e.motivo, fotografia: e.fotografia, usuarioNome: e.usuario_nome, criadoEm: e.criado_em }));
    const tempo = linhaDoTempo(d, eventos);
    expect(tempo.map(e => e.tipo)).toEqual(expect.arrayContaining(['enviado', 'recusado', 'retirado']));
    expect(tempo.find(e => e.tipo === 'recusado')).toMatchObject({ motivo: 'valor errado', por: 'Gil Gerente' });
    // Fora da lista de aprovação (não está mais enviado ao banco)
    expect(montarLinhas([d], eventos)).toEqual([]);
  });
});

describe('Contas a Pagar: tooltip do Em aberto', () => {
  it('a coluna Pagamento mostra "Em aberto" com o motivo da recusa no tooltip', () => {
    const recusado = { ...enviado({ item: 'Fornecedor Y - NF 3' }), ...alteracoesDaRecusa(enviado(), 'Gil Gerente', 'boleto vencido', AGORA) } as Movimento;
    expect(colunaPagamento(recusado)).toMatchObject({ rotulo: 'Em aberto', motivo: 'Recusada por Gil Gerente em 08/11/2026: boleto vencido' });
    sb.movimentos = [recusado];
    useStore.setState({ mesAno: '2026-11', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoDespesas: [] } as any);
    render(<ContasPagar />);
    const selo = screen.getByLabelText('Selecionar Fornecedor Y - NF 3').closest('tr')!.querySelector('[data-situacao-pagamento]') as HTMLElement;
    expect(selo.textContent).toBe('Em aberto');
    expect(selo.getAttribute('data-situacao-pagamento')).toBe('em_aberto');
    expect(selo.getAttribute('title')).toBe('Motivo: Recusada por Gil Gerente em 08/11/2026: boleto vencido');
  });
});
