import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

// Captura as abas entregues ao gerador de Excel (o arquivo não é lido aqui). Dados sintéticos.
const capturado = vi.hoisted(() => ({ abas: [] as any[], nome: '', movimentos: [] as any[] }));
vi.mock('@/lib/xlsx-writer', async orig => ({
  ...(await orig<typeof import('@/lib/xlsx-writer')>()),
  gerarXlsxFormatadoAbas: (abas: any[]) => { capturado.abas = abas; return new Uint8Array(4); },
}));
vi.mock('@/integrations/supabase/client', () => {
  const lista: any = {};
  for (const op of ['select', 'eq', 'order', 'range', 'in', 'gte', 'lte', 'lt', 'or', 'is', 'limit', 'ilike', 'neq']) lista[op] = () => lista;
  lista.then = (ok: any, erro: any) => Promise.resolve({ data: [], error: null }).then(ok, erro);
  return { supabase: {
    from: () => lista, rpc: async () => ({ data: true, error: null }),
    auth: { getUser: async () => ({ data: { user: { id: 'u1', email: 'ana@exemplo.test', user_metadata: { nome: 'Ana Teste' } } } }) },
    channel: () => ({ on: () => ({ subscribe: () => ({}) }) }), removeChannel: () => {},
  } };
});
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'ana@exemplo.test', useNomeUsuario: () => 'Ana Teste' }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: capturado.movimentos, carregando: false }) }));
vi.mock('@/lib/admin.functions', async orig => ({ ...(await orig<any>()), importarDadosIniciais: vi.fn() }));
vi.mock('@tanstack/react-start', async orig => ({ ...(await orig<any>()), useServerFn: () => async () => ({}) }));
vi.mock('sonner', () => ({ toast: { success: () => {}, error: () => {}, info: () => {}, warning: () => {} } }));

import { useStore } from '@/lib/store';
import { Receitas } from '@/components/pages/receitas';
import { definirEmpresasLiberadas } from '@/lib/utils';

(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const CONTA = 'BB TESTE / 12345-6';
let n = 0;
const rec = (x: Record<string, unknown> = {}): Movimento => ({
  id: `r${++n}`, classificacao: 'RECEITAS', planoContas: 'Pix', item: `Receita ${n}`, formaPagamento: 'Pix', banco: CONTA, centroCusto: '',
  competencia: '2026-11', filial: 'Filial - X', valor: 100, dataLancamento: '2026-11-10', dataVencimento: '2026-11-10', dataPagamento: '',
  status: 'pendente', origem: 'manual', empresaNome: 'ALFA', lote: 'MANUAL-1', ...x,
} as Movimento);

afterEach(() => definirEmpresasLiberadas(null));
beforeEach(() => {
  cleanup(); n = 0; capturado.abas = []; capturado.nome = '';
  useStore.setState({ mesAno: '2026-11', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [{ id: 1, nome: CONTA, tipo: 'banco', empresaNome: 'ALFA', saldoInicial: 0 }], empresas: [], planoReceitas: [], planoDespesas: [] } as any);
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 });
  try { localStorage.clear(); } catch { /* */ }
  (URL as any).createObjectURL = () => 'blob:x'; (URL as any).revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { capturado.nome = this.download; });
});

const texto = (c: any) => (c !== null && typeof c === 'object' ? c.v : c);
const cartao = (rotulo: string) => within(document.querySelector('[data-cartoes]') as HTMLElement).getByText(rotulo).nextElementSibling!.textContent!.replace(/\s/g, ' ');

describe('Receitas · Exportar Excel', () => {
  it('lista vazia: o botão fica desabilitado', () => {
    capturado.movimentos = [];
    render(<Receitas />);
    expect((screen.getByRole('button', { name: /Exportar Excel/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('abas: Lançamentos e Filtros (sem a aba de situação); total = Total do período da tela; rejeitada fora', async () => {
    capturado.movimentos = [
      rec({ valor: 500, dataPagamento: '2026-11-10', status: 'conciliado', conciliadoCom: 'X' }),   // recebida
      rec({ valor: 250.5 }),                                                                        // prevista
      rec({ valor: 80, status: 'conciliado', conciliadoCom: 'SISGP-CAIXA-REC-9', dataPagamento: '2026-11-10', situacaoPagamento: 'cancelada' }), // cancelada
      rec({ valor: 999, status: 'rejeitado' }),                                                     // rejeitada: fora de todos os totais
    ];
    render(<Receitas />);
    const totalTela = cartao('Total do período');
    fireEvent.click(screen.getByRole('button', { name: /Exportar Excel/ }));
    await waitFor(() => expect(capturado.abas.length).toBeGreaterThan(0));

    expect(capturado.abas.map(a => a.nome)).toEqual(['Lançamentos', 'Filtros']);
    const lan = capturado.abas[0];
    expect(lan.linhas[0].map(texto)).toContain('Valor');
    const total = lan.linhas[lan.linhas.length - 1];
    expect(texto(total[0])).toBe('Total');
    // recebida + prevista; a cancelada e a rejeitada não entram
    expect(texto(total[9])).toBe(500 + 250.5);
    expect(totalTela).toContain('750,50');
  });

  it('nome do arquivo: Receitas_<empresa>_<mês>_<critério>.xlsx', async () => {
    capturado.movimentos = [rec({ valor: 100 })];
    render(<Receitas />);
    fireEvent.click(screen.getByRole('button', { name: /Exportar Excel/ }));
    await waitFor(() => expect(capturado.nome).not.toBe(''));
    expect(capturado.nome).toBe('Receitas_Todas_2026-11_Caixa.xlsx');
  });

  it('analista com escopo de um grupo de empresas: exporta só as empresas do escopo (aba e total)', async () => {
    definirEmpresasLiberadas(['ALFA']);
    capturado.movimentos = [
      rec({ item: 'Da ALFA', empresaNome: 'ALFA', valor: 300, dataPagamento: '2026-11-10', status: 'conciliado', conciliadoCom: 'X' }),
      rec({ item: 'Fora do escopo', empresaNome: 'BETA', valor: 900, dataPagamento: '2026-11-10', status: 'conciliado', conciliadoCom: 'Y' }),
    ];
    render(<Receitas />);
    fireEvent.click(screen.getByRole('button', { name: /Exportar Excel/ }));
    await waitFor(() => expect(capturado.abas.length).toBeGreaterThan(0));
    const lan = capturado.abas[0];
    const linhas = lan.linhas.slice(1, -1).map((l: any[]) => texto(l[5]));
    expect(linhas).toEqual(['Da ALFA']);
    expect(texto(lan.linhas[lan.linhas.length - 1][9])).toBe(300);
  });
});
