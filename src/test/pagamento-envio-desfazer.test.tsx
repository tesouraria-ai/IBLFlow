import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup, fireEvent, waitFor } from '@testing-library/react';
import type { ContaBancaria, Movimento } from '@/lib/types';

const sb = vi.hoisted(() => ({ movimentos: [] as any[], eventos: [] as any[], toasts: [] as string[], db: new Map<string, { dados: any; updated_at: string }>(), gravacoes: 0 }));
vi.mock('@/integrations/supabase/client', () => {
  // Demais tabelas: consultas encadeadas devolvem vazio; insert/delete sem erro.
  const lista: any = {};
  for (const op of ['select', 'eq', 'order', 'range', 'in', 'gte', 'lte', 'lt', 'or', 'is', 'limit', 'ilike', 'neq']) lista[op] = () => lista;
  lista.then = (ok: any, erro: any) => Promise.resolve({ data: [], error: null }).then(ok, erro);
  lista.insert = async () => ({ error: null });
  lista.delete = () => ({ eq: async () => ({ error: null }), in: async () => ({ error: null }) });
  // movimentos: leitura por id e gravação com conferência de versão (gravarPagamentoDoLote, usado pelo "Pagar").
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
  return { supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u-1', user_metadata: { nome: 'Jhonatan' } } } }) },
    from: (t: string) => (t === 'movimentos' ? { ...lista, ...movimentos() } : lista),
    rpc: async () => ({ data: true, error: null }),
    channel: () => ({ on: () => ({ subscribe: () => ({}) }) }), removeChannel: () => {},
  } };
});
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x' }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
vi.mock('@/hooks/use-lancamentos-filtro', async () => { const { completosDe } = await import('./completos-mock'); return { useLancamentosDoFiltro: () => ({ movimentos: sb.movimentos, carregando: false, completos: completosDe(() => sb.movimentos) }) }; });
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-08-15T12:00:00-03:00') });  // calendário de Brasília = mês dos fixtures
vi.mock('@/hooks/use-decisoes-aprovacao', () => ({ useDecisoesAprovacao: () => sb.eventos }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: (m: string) => sb.toasts.push(`ok: ${m}`), error: (m: string) => sb.toasts.push(`erro: ${m}`), info: () => {}, warning: () => {} } }));

import {
  alteracoesDePagamento, dataHoje, desfazerPagamento, MOTIVO_DESFAZER_APROVADO, MOTIVO_DESFAZER_CONCILIADO, MOTIVO_DESFAZER_EXTRATO, pagarNoBanco,
} from '@/lib/pagamento';
import { alteracaoDeEnvio, fotografia, statusPrincipal } from '@/lib/aprovacoes';
import { useStore } from '@/lib/store';
import { ContasPagar } from '@/components/pages/contas-pagar';

// Lançamentos e contas sintéticos (sem dados reais).
let n = 0;
const mov = (x: Partial<Movimento> & Record<string, unknown> = {}): Movimento => ({
  id: `m${++n}`, classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: `Despesa ${n}`, formaPagamento: 'Boleto',
  banco: 'AÇAILÂNDIA / 21754-9', centroCusto: '', competencia: '2026-08', filial: 'Filial - Açailândia', valor: 100,
  dataLancamento: '2026-08-20', dataVencimento: '2026-08-20', dataPagamento: '', status: 'pendente', origem: 'manual', empresaNome: 'RA', lote: 'MANUAL-1', ...x,
} as Movimento);
const CONTA: ContaBancaria = { id: 13, nome: 'AÇAILÂNDIA / 21754-9', tipo: 'banco', empresaNome: 'RA', filial: 'Filial - Açailândia', saldoInicial: 0 } as any;
const CAIXA: ContaBancaria = { id: 99, nome: 'Dinheiro', tipo: 'caixa', empresaNome: 'TODAS', saldoInicial: 0 } as any;
const AGORA = new Date('2026-11-07T12:00:00Z');
const decisao = (m: Movimento, status: 'aprovado' | 'recusado') => ({ movimentoId: String(m.id), status, motivo: null, fotografia: fotografia(m), usuarioNome: 'Caio', criadoEm: '2026-11-08T10:00:00Z' }); // decisão depois do envio (AGORA)

function abrir(lista: Movimento[]) {
  const atualizados: [string, any][] = [];
  sb.movimentos = lista;
  // O banco começa com os mesmos lançamentos da tela (versão v0).
  sb.db = new Map(lista.map(m => [String(m.id), { dados: { ...m }, updated_at: 'v0' }])); sb.gravacoes = 0;
  useStore.setState({
    mesAno: '2026-08', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [CONTA, CAIXA], planoDespesas: [],
    updateMovimento: (id: string, u: any) => { atualizados.push([id, u]); sb.movimentos = sb.movimentos.map(m => (m.id === id ? { ...m, ...u } : m)); },
    // "Pagar" grava no banco com versão (gravarPagamentoDoLote) e depois aplica as linhas gravadas no cache da tela.
    aplicarMovimentos: (movs: Movimento[]) => { for (const g of movs) atualizados.push([String(g.id), g]); sb.movimentos = sb.movimentos.map(m => movs.find(x => String(x.id) === String(m.id)) ?? m); },
  } as any);
  const r = render(<ContasPagar />);
  return { atualizados, r };
}
const selecionar = (m: Movimento) => fireEvent.click(screen.getByLabelText(`Selecionar ${m.item}`));
const barra = () => screen.getByRole('toolbar', { name: 'Ações nos selecionados' });

beforeEach(() => { cleanup(); n = 0; sb.eventos = []; sb.toasts = []; Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 }); try { localStorage.clear(); } catch { /* */ } });

describe('1. "Marcar como pago" também envia para a Aprovação de pagamentos', () => {
  it('regra: data + envio (marcadoPagamento, por, em, historicoEnvio); mesma função do "Pagar"', () => {
    const m = mov();
    const [{ alteracoes }] = alteracoesDePagamento([m], '2026-08-15', { por: 'Jhonatan', bancos: [CONTA], agora: AGORA }).atualizar;
    expect(alteracoes).toEqual({ dataPagamento: '2026-08-15', ...alteracaoDeEnvio(m, true, 'Jhonatan', AGORA) });
    expect(alteracoes).toMatchObject({ marcadoPagamento: true, marcadoPagamentoPor: 'Jhonatan', marcadoPagamentoEm: AGORA.toISOString() });
    expect((alteracoes as any).historicoEnvio).toEqual([{ tipo: 'enviado', em: AGORA.toISOString(), por: 'Jhonatan' }]);
  });

  it('não reenvia: já enviado, ou alteração da data de um já pago; caixa Dinheiro não passa pela aprovação', () => {
    const enviado = mov({ marcadoPagamento: true, historicoEnvio: [{ tipo: 'enviado', em: '2026-11-01T10:00:00Z', por: 'Ana' }] });
    const pago = mov({ dataPagamento: '2026-08-10' });
    const caixa = mov({ banco: 'Dinheiro' });
    const r = alteracoesDePagamento([enviado, pago, caixa], '2026-08-15', { por: 'Jhonatan', bancos: [CONTA, CAIXA], agora: AGORA }).atualizar;
    expect(r.map(x => x.alteracoes)).toEqual([{ dataPagamento: '2026-08-15' }, { dataPagamento: '2026-08-15' }, { dataPagamento: '2026-08-15' }]);
  });

  it('pela barra da seleção: grava a data e o envio com o nome de quem marcou', async () => {
    const m = mov();
    const { atualizados } = abrir([m]);
    await Promise.resolve(); // nome do usuário carregado
    selecionar(m);
    fireEvent.click(within(barra()).getByRole('button', { name: 'Marcar como pago' }));
    const dlg = await screen.findByRole('dialog');
    fireEvent.change(within(dlg).getByLabelText('Data de pagamento'), { target: { value: '2026-08-15' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(atualizados).toHaveLength(1));
    expect(atualizados[0][1]).toMatchObject({ dataPagamento: '2026-08-15', marcadoPagamento: true, marcadoPagamentoPor: 'Jhonatan' });
    expect(atualizados[0][1].historicoEnvio.map((e: any) => e.tipo)).toEqual(['enviado']);
  });
});

describe('2. "Desfazer pagamento"', () => {
  it('regra: limpa a data e retira o envio; aprovado, conciliado e extrato não', () => {
    const m = mov({ dataPagamento: '2026-08-15', ...alteracaoDeEnvio(mov(), true, 'Ana', AGORA) });
    const r = desfazerPagamento(m, [], 'Jhonatan', AGORA);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.alteracoes).toMatchObject({ dataPagamento: '', marcadoPagamento: false, marcadoPagamentoPor: null });
      expect((r.alteracoes as any).historicoEnvio.map((e: any) => e.tipo)).toEqual(['enviado', 'retirado']);
    }
    expect(desfazerPagamento(m, [decisao(m, 'aprovado') as any], 'J', AGORA)).toEqual({ ok: false, motivo: MOTIVO_DESFAZER_APROVADO });
    expect(desfazerPagamento(m, [decisao(m, 'recusado') as any], 'J', AGORA).ok).toBe(true); // recusado pode
    expect(desfazerPagamento(mov({ dataPagamento: '2026-08-15', status: 'conciliado', conciliadoCom: 'ext-1' }), [], 'J')).toEqual({ ok: false, motivo: MOTIVO_DESFAZER_CONCILIADO });
    expect(desfazerPagamento(mov({ dataPagamento: '2026-08-15', origem: 'extrato', lote: 'LOTE-1' }), [], 'J')).toEqual({ ok: false, motivo: MOTIVO_DESFAZER_EXTRATO });
    // Pago sem envio (data só): desfaz só a data
    const r2 = desfazerPagamento(mov({ dataPagamento: '2026-08-15' }), [], 'J');
    expect(r2.ok && r2.alteracoes).toEqual({ dataPagamento: '' });
  });

  it('pela barra: aparece só com selecionado com data; desfaz o pendente de aprovação', async () => {
    const pago = mov({ dataPagamento: '2026-08-15', ...alteracaoDeEnvio(mov(), true, 'Ana', AGORA) });
    const aberto = mov();
    const { atualizados } = abrir([pago, aberto]);
    selecionar(aberto);
    expect(within(barra()).queryByRole('button', { name: /Desfazer pagamento/ })).toBeNull();
    selecionar(pago);
    fireEvent.click(within(barra()).getByRole('button', { name: 'Desfazer pagamento (1)' }));
    await vi.waitFor(() => expect(atualizados).toHaveLength(1));
    expect(atualizados[0][0]).toBe(pago.id);
    expect(atualizados[0][1]).toMatchObject({ dataPagamento: '', marcadoPagamento: false });
  });

  it('pela barra: aprovado ou conciliado não desfaz nada e mostra o motivo', async () => {
    const aprovado = mov({ dataPagamento: '2026-08-15', ...alteracaoDeEnvio(mov(), true, 'Ana', AGORA) });
    const conciliado = mov({ dataPagamento: '2026-08-16', status: 'conciliado', conciliadoCom: 'ext-9' });
    const pendente = mov({ dataPagamento: '2026-08-17' });
    sb.eventos = [decisao(aprovado, 'aprovado')];
    const { atualizados } = abrir([aprovado, conciliado, pendente]);
    fireEvent.click(screen.getByLabelText('Selecionar todos os visíveis'));
    fireEvent.click(within(barra()).getByRole('button', { name: 'Desfazer pagamento (3)' }));
    await vi.waitFor(() => expect(sb.toasts.some(t => t.startsWith('erro: Pagamento não desfeito'))).toBe(true));
    const aviso = sb.toasts.find(t => t.startsWith('erro:'))!;
    expect(aviso).toContain(MOTIVO_DESFAZER_APROVADO);
    expect(aviso).toContain(MOTIVO_DESFAZER_CONCILIADO);
    expect(atualizados).toEqual([]); // nada alterado, nem o pendente
  });
});

describe('3. "Pagar" grava a data de pagamento junto com o envio', () => {
  it('regra: pagarNoBanco com data (aceita data anterior); data inválida recusa', () => {
    const m = mov();
    expect(pagarNoBanco(m, CONTA, 'Ana', AGORA, '2026-07-31')).toMatchObject({ banco: CONTA.nome, dataPagamento: '2026-07-31', marcadoPagamento: true, marcadoPagamentoPor: 'Ana' });
    expect(() => pagarNoBanco(m, CONTA, 'Ana', AGORA, '31/07/2026')).toThrow(/data de pagamento válida/);
    expect(pagarNoBanco(m, CONTA, 'Ana', AGORA)).not.toHaveProperty('dataPagamento'); // sem data: como antes
  });

  it('diálogo: data de hoje preenchida e editável; data anterior gravada junto com o envio', async () => {
    const m = mov({ situacaoPagamento: 'valida' });
    const { atualizados } = abrir([m]);
    selecionar(m);
    fireEvent.click(within(barra()).getByRole('button', { name: 'Pagar selecionados' }));
    const dlg = await screen.findByRole('dialog', { name: 'Pagar' });
    const campo = within(dlg).getByLabelText('Data de pagamento') as HTMLInputElement;
    expect(campo.value).toBe(dataHoje());
    expect(campo.disabled).toBe(false);
    fireEvent.change(campo, { target: { value: '2026-08-05' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Pagar' }));
    await vi.waitFor(() => expect(atualizados).toHaveLength(1));
    expect(atualizados[0][1]).toMatchObject({ banco: CONTA.nome, dataPagamento: '2026-08-05', marcadoPagamento: true, marcadoPagamentoPor: 'Jhonatan' });
    // O envio continua visível na Aprovação (marcadoPagamento); a coluna Status passa a "Pago (não conciliado)" pela regra atual
    expect(statusPrincipal({ ...m, ...atualizados[0][1] }, [], '2026-11-07').status).toBe('pago');
  });

  it('diálogo: sem data válida o botão Pagar fica desabilitado', async () => {
    const m = mov({ situacaoPagamento: 'selecionada' });
    abrir([m]);
    selecionar(m);
    fireEvent.click(within(barra()).getByRole('button', { name: 'Pagar selecionados' }));
    const dlg = await screen.findByRole('dialog', { name: 'Pagar' });
    fireEvent.change(within(dlg).getByLabelText('Data de pagamento'), { target: { value: '' } });
    expect((within(dlg).getByRole('button', { name: 'Pagar' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
