import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup, fireEvent, waitFor } from '@testing-library/react';
import type { ContaBancaria, Movimento } from '@/lib/types';

// Contas a Pagar grava de verdade: cada ação da tela chega ao banco com o updateMovimento REAL do store, com os
// lançamentos FORA do cache dos meses (como no app: a lista da tela é lida à parte e é leve). Desde 03/12 (617d56b) essas
// ações não gravavam nada: updateMovimento só gravava linhas do cache. O banco simulado guarda o JSON completo; a tela
// recebe só o recorte leve; os campos fora do recorte (historicoBanco, centroCusto, documentoBanco) têm de continuar
// gravados depois de cada ação.
const sb = vi.hoisted(() => ({
  db: new Map<string, any>(), leves: [] as any[], updates: [] as { id: string; dados: any }[], excluidos: [] as any[], toasts: [] as string[],
}));
vi.mock('@/integrations/supabase/client', () => {
  const lista: any = {};
  for (const op of ['select', 'eq', 'order', 'range', 'in', 'gte', 'lte', 'lt', 'or', 'is', 'not', 'limit', 'ilike', 'neq', 'single', 'maybeSingle']) lista[op] = () => lista;
  lista.then = (ok: any, erro: any) => Promise.resolve({ data: [], error: null }).then(ok, erro);
  lista.insert = async () => ({ error: null });
  lista.upsert = async () => ({ error: null });
  lista.delete = () => ({ eq: async () => ({ error: null }), in: async () => ({ error: null }) });
  const movimentos = {
    ...lista,
    // Lançamento completo pelos ids (buscarCompletos).
    select: () => ({ in: async (_c: string, ids: string[]) => ({ data: ids.filter(id => sb.db.has(id)).map(id => ({ id, dados: JSON.parse(JSON.stringify(sb.db.get(id))) })), error: null }) }),
    update: (linha: any) => ({ eq: (_c: string, id: string) => {
      sb.updates.push({ id, dados: JSON.parse(JSON.stringify(linha.dados)) });
      sb.db.set(id, JSON.parse(JSON.stringify(linha.dados)));
      return Promise.resolve({ error: null });
    } }),
  };
  return { supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u-1', user_metadata: { nome: 'Jhonatan' } } } }) },
    from: (t: string) => (t === 'movimentos' ? movimentos : lista),
    rpc: async () => ({ data: true, error: null }),
    channel: () => ({ on: () => ({ subscribe: () => ({}) }) }), removeChannel: () => {},
  } };
});
// Lista da tela: o recorte leve (como a leitura real); o completo vem do banco simulado pela função real.
vi.mock('@/hooks/use-lancamentos-filtro', async () => {
  const lib = await vi.importActual<typeof import('@/lib/contas-pagar-lancamentos')>('@/lib/contas-pagar-lancamentos');
  const { supabase } = await import('@/integrations/supabase/client');
  return { useLancamentosDoFiltro: () => ({ movimentos: sb.leves, carregando: false, completos: (ids: string[]) => lib.buscarCompletos(supabase, ids) }) };
});
vi.mock('@/lib/exclusao-lancamento', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/exclusao-lancamento')>()),
  excluirLancamento: vi.fn(async (m: any) => { sb.excluidos.push(m); return { atualizados: [] }; }),
}));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x', useNomeUsuario: () => 'Jhonatan' }));
vi.mock('@/hooks/use-can-aprovar', () => ({ useCanAprovar: () => true, consultarPodeAprovar: async () => true }));
vi.mock('@/hooks/use-decisoes-aprovacao', () => ({ useDecisoesAprovacao: () => [] }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: (m: string) => sb.toasts.push(`ok: ${m}`), error: (m: string) => sb.toasts.push(`erro: ${m}`), info: () => {}, warning: () => {} } }));
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-08-15T12:00:00-03:00') });

import { useStore } from '@/lib/store';
import { lancamentoLeve } from '@/lib/contas-pagar-lancamentos';
import { ContasPagar } from '@/components/pages/contas-pagar';

const OCULTOS = { historicoBanco: 'HIST BANCO 123', centroCusto: 'CC-9', documentoBanco: { documento: '777' } };
let n = 0;
const mov = (x: Record<string, unknown> = {}): Movimento => ({
  id: `m${++n}`, classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: `Despesa ${n}`, formaPagamento: 'Boleto',
  banco: 'AÇAILÂNDIA / 21754-9', competencia: '2026-08', filial: 'Filial - Açailândia', valor: 100,
  dataLancamento: '2026-08-20', dataVencimento: '2026-08-20', dataPagamento: '', status: 'pendente', origem: 'manual', empresaNome: 'RA', lote: 'MANUAL-1',
  ...OCULTOS, ...x,
} as Movimento);
const CONTA: ContaBancaria = { id: 13, nome: 'AÇAILÂNDIA / 21754-9', tipo: 'banco', empresaNome: 'RA', filial: 'Filial - Açailândia', saldoInicial: 0 } as any;

function abrir(lista: Movimento[]) {
  sb.db = new Map(lista.map(m => [String(m.id), JSON.parse(JSON.stringify(m))]));
  sb.leves = lista.map(m => lancamentoLeve(m));
  sb.updates = []; sb.excluidos = []; sb.toasts = [];
  // Cache dos meses vazio: a linha da tela não está nele (como no app).
  useStore.setState({ mesAno: '2026-08', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [CONTA], planoDespesas: [],
    periodos: {}, agregados: null } as any);
  return render(<ContasPagar />);
}
const linhaDe = (item: string) => screen.getByLabelText(`Selecionar ${item}`).closest('tr')!;
const selecionar = (item: string) => fireEvent.click(screen.getByLabelText(`Selecionar ${item}`));
const barra = () => screen.getByRole('toolbar', { name: 'Ações nos selecionados' });
/** Gravou no banco o JSON inteiro: a alteração e os campos que a lista leve não traz. */
const gravado = async (id: string) => {
  await waitFor(() => expect(sb.updates.some(u => u.id === id)).toBe(true));
  const u = sb.updates.filter(x => x.id === id).at(-1)!;
  expect(u.dados).toMatchObject(OCULTOS);
  return u.dados;
};

beforeEach(() => { cleanup(); n = 0; Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 }); try { localStorage.clear(); } catch { /* */ } });

describe('Contas a Pagar: cada ação grava no banco (lançamento fora do cache dos meses)', () => {
  it('a lista da tela é leve (sem os campos ocultos)', () => {
    const m = mov();
    abrir([m]);
    expect(sb.leves[0]).not.toHaveProperty('historicoBanco');
    expect(sb.leves[0]).not.toHaveProperty('centroCusto');
  });

  it('edição', async () => {
    const m = mov();
    abrir([m]);
    fireEvent.click(within(linhaDe(m.item)).getByRole('button', { name: 'Editar' }));
    const dlg = await screen.findByRole('dialog', { name: 'Editar lançamento' });
    fireEvent.change(within(dlg).getByLabelText('Descrição'), { target: { value: 'Despesa revisada' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Salvar' }));
    expect((await gravado(String(m.id))).item).toBe('Despesa revisada');
  });

  it('marcar data de pagamento', async () => {
    const m = mov();
    abrir([m]);
    selecionar(m.item);
    fireEvent.click(within(barra()).getByRole('button', { name: 'Marcar como pago' }));
    const dlg = await screen.findByRole('dialog');
    fireEvent.change(within(dlg).getByLabelText('Data de pagamento'), { target: { value: '2026-08-15' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Confirmar' }));
    expect(await gravado(String(m.id))).toMatchObject({ dataPagamento: '2026-08-15', marcadoPagamento: true });
  });

  it('remover data de pagamento', async () => {
    const m = mov({ dataPagamento: '2026-08-10' });
    abrir([m]);
    fireEvent.click(screen.getByRole('button', { name: `Data de pagamento de ${m.item}` }));
    const dlg = await screen.findByRole('dialog');
    fireEvent.click(within(dlg).getByRole('button', { name: 'Remover data' }));
    expect((await gravado(String(m.id))).dataPagamento).toBe('');
  });

  it('situação (Marcar válida)', async () => {
    const m = mov();
    abrir([m]);
    selecionar(m.item);
    fireEvent.click(within(barra()).getByRole('button', { name: /^Marcar válida/ }));
    expect((await gravado(String(m.id))).situacaoPagamento).toBe('valida');
  });

  it('desfazer pagamento', async () => {
    const m = mov({ dataPagamento: '2026-08-10', marcadoPagamento: true, marcadoPagamentoPor: 'Ana', marcadoPagamentoEm: '2026-08-10T10:00:00Z',
      historicoEnvio: [{ tipo: 'enviado', em: '2026-08-10T10:00:00Z', por: 'Ana' }] });
    abrir([m]);
    selecionar(m.item);
    fireEvent.click(within(barra()).getByRole('button', { name: /^Desfazer pagamento/ }));
    const d = await gravado(String(m.id));
    expect(d.dataPagamento).toBe('');
    expect(d.marcadoPagamento).toBe(false);
  });

  it('retirar do envio', async () => {
    const m = mov({ marcadoPagamento: true, marcadoPagamentoPor: 'Ana', marcadoPagamentoEm: '2026-08-10T10:00:00Z', situacaoPagamento: 'valida',
      historicoEnvio: [{ tipo: 'enviado', em: '2026-08-10T10:00:00Z', por: 'Ana' }] });
    abrir([m]);
    selecionar(m.item);
    fireEvent.click(within(barra()).getByRole('button', { name: /Retirar do envio/ }));
    const d = await gravado(String(m.id));
    expect(d.marcadoPagamento).toBe(false);
    expect(d.historicoEnvio.map((e: any) => e.tipo)).toEqual(['enviado', 'retirado']);
  });

  it('descrição do resumo em lote (vários lançamentos, uma leitura)', async () => {
    const a = mov({ entraResumoFechamento: true }); const b = mov({ entraResumoFechamento: true });
    abrir([a, b]);
    selecionar(a.item); selecionar(b.item);
    fireEvent.click(within(barra()).getByRole('button', { name: /^Descrição no resumo/ }));
    fireEvent.change(screen.getByLabelText('Descrição no resumo (em lote)'), { target: { value: 'ENERGIA' } });
    fireEvent.click(screen.getByRole('button', { name: /^Aplicar em 2/ }));
    expect((await gravado(String(a.id))).descricaoResumoFechamento).toBe('ENERGIA');
    expect((await gravado(String(b.id))).descricaoResumoFechamento).toBe('ENERGIA');
  });

  it('excluir usa o lançamento completo (registro na auditoria com todos os campos)', async () => {
    const m = mov();
    abrir([m]);
    fireEvent.click(within(linhaDe(m.item)).getByRole('button', { name: 'Excluir lançamento' }));
    const dlg = await screen.findByRole('alertdialog');
    fireEvent.click(within(dlg).getByRole('button', { name: 'Excluir' }));
    await waitFor(() => expect(sb.excluidos).toHaveLength(1));
    expect(sb.excluidos[0]).toMatchObject({ id: m.id, ...OCULTOS });
  });
});
