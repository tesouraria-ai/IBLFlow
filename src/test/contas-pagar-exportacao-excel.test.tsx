import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

// Captura as abas que a exportação entrega ao gerador de Excel (o arquivo em si não é lido aqui).
const capturado = vi.hoisted(() => ({ abas: [] as any[], nome: '' }));
vi.mock('@/lib/xlsx-writer', async orig => ({
  ...(await orig<typeof import('@/lib/xlsx-writer')>()),
  gerarXlsxFormatadoAbas: (abas: any[]) => { capturado.abas = abas; return new Uint8Array(4); },
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u-adm', email: 'ana@x', user_metadata: {} } } }) },
    rpc: async () => ({ data: true, error: null }),
    from: () => { const q: any = { select: () => q, eq: () => q, in: () => q, order: () => q, then: (ok: any) => Promise.resolve({ data: [], error: null }).then(ok) }; return q; },
  },
}));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'ana@x' }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
vi.mock('@/hooks/use-lancamentos-filtro', async () => { const { completosDe } = await import('./completos-mock'); return { useLancamentosDoFiltro: () => ({ movimentos: sb.movimentos, carregando: false, completos: completosDe(() => sb.movimentos) }) }; });
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-08-15T12:00:00-03:00') });  // calendário de Brasília = mês dos fixtures
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: () => {}, error: () => {}, info: () => {}, warning: () => {} } }));

const sb = vi.hoisted(() => ({ movimentos: [] as any[] }));
import { ContasPagar } from '@/components/pages/contas-pagar';
import { useStore } from '@/lib/store';
import { definirEmpresasLiberadas, formatCurrency } from '@/lib/utils';

let n = 0;
const mov = (x: Partial<Movimento> & Record<string, unknown> = {}): Movimento => ({
  id: `m${++n}`, classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: `Despesa ${n}`, formaPagamento: 'Boleto',
  banco: 'AÇAILÂNDIA / 21754-9', centroCusto: '', competencia: '2026-08', filial: 'Filial - Açailândia', valor: 100,
  dataLancamento: '2026-08-20', dataVencimento: '2026-08-20', dataPagamento: '', status: 'pendente', origem: 'manual', empresaNome: 'RA', lote: 'MANUAL-1',
  marcadoPagamento: true, ...x,
} as Movimento);

function abrir(movimentos: Movimento[]) {
  sb.movimentos = movimentos;
  useStore.setState({ mesAno: '2026-08', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoDespesas: [] } as any);
  return render(<ContasPagar />);
}
const botaoExcel = () => screen.getByRole('button', { name: /Exportar Excel|Exportando/ }) as HTMLButtonElement;
const totalDaTela = () => document.querySelector('tfoot')!.textContent!;
const texto = (c: any) => (c !== null && typeof c === 'object' ? c.v : c);

afterEach(() => definirEmpresasLiberadas(null));
beforeEach(() => {
  cleanup(); n = 0; capturado.abas = []; capturado.nome = '';
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 });
  try { localStorage.clear(); } catch { /* */ }
  (URL as any).createObjectURL = () => 'blob:x'; (URL as any).revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { capturado.nome = this.download; });
});

describe('Contas a Pagar · Exportar Excel', () => {
  it('lista vazia: o botão fica desabilitado', () => {
    abrir([]);
    expect(botaoExcel().disabled).toBe(true);
  });

  it('botão ao lado de Colunas, com ícone de download e rótulo', () => {
    abrir([mov({ valor: 100 })]);
    expect(botaoExcel().disabled).toBe(false);
    expect(botaoExcel().textContent).toContain('Exportar Excel');
    expect(botaoExcel().parentElement!.textContent).toContain('Colunas');
  });

  it('filtros combinados (busca + situação): as linhas e o total exportados são os da tela', async () => {
    abrir([
      mov({ item: 'Energia loja', valor: 1000 }),
      mov({ item: 'Energia depósito', valor: 250.5, situacaoPagamento: 'valida' }),
      mov({ item: 'Água loja', planoContas: 'Água', valor: 80 }),
      mov({ item: 'Energia cancelada', valor: 40, situacaoPagamento: 'cancelada' }),
    ]);
    fireEvent.change(screen.getByPlaceholderText(/Buscar fornecedor/), { target: { value: 'Energia' } });
    await waitFor(() => expect(screen.queryByText('Água loja')).toBeNull());
    fireEvent.click(botaoExcel());
    await waitFor(() => expect(capturado.abas.length).toBeGreaterThan(0));

    const lancamentos = capturado.abas.find(a => a.nome === 'Lançamentos')!;
    const linhasDeDados = lancamentos.linhas.slice(1, -1);
    expect(linhasDeDados).toHaveLength(3);                          // Energia: loja, depósito e cancelada (sem Água)
    const total = lancamentos.linhas[lancamentos.linhas.length - 1];
    const valorTotal = total[9] !== null && typeof total[9] === 'object' ? total[9].v : total[9];
    expect(valorTotal).toBe(1000 + 250.5);                          // o total da tela não conta a cancelada
    expect(totalDaTela()).toContain(formatCurrency(1000 + 250.5));
  });

  it('situação: o Total geral da aba de situação bate com a aba Lançamentos; a cancelada fica fora, numa linha própria', async () => {
    abrir([mov({ valor: 1000 }), mov({ valor: 250.5, situacaoPagamento: 'valida' }), mov({ valor: 40, situacaoPagamento: 'cancelada' })]);
    fireEvent.click(botaoExcel());
    await waitFor(() => expect(capturado.abas.length).toBeGreaterThan(0));
    expect(capturado.abas.map(a => a.nome)).toEqual(['Lançamentos', 'Situação de pagamento', 'Filtros']);
    const lan = capturado.abas.find(a => a.nome === 'Lançamentos')!;
    const totalLancamentos = texto(lan.linhas[lan.linhas.length - 1][9]);
    expect(totalLancamentos).toBe(1000 + 250.5);
    const sit = capturado.abas.find(a => a.nome === 'Situação de pagamento')!;
    const totalResumo = sit.linhas.find((l: any[]) => texto(l[0]) === 'Total geral');
    expect(texto(totalResumo[2])).toBe(totalLancamentos);
    const fora = sit.linhas.find((l: any[]) => texto(l[0]) === 'Canceladas (fora do total)');
    expect([texto(fora[1]), texto(fora[2])]).toEqual([1, 40]);
    expect(totalDaTela()).toContain(formatCurrency(totalLancamentos));
  });

  it('nome do arquivo com o prefixo ContasAPagar_, a empresa, o mês e o critério', async () => {
    abrir([mov({ valor: 100 })]);
    fireEvent.click(botaoExcel());
    await waitFor(() => expect(capturado.nome).not.toBe(''));
    expect(capturado.nome).toBe('ContasAPagar_Todas_2026-08_Vencimento.xlsx');
  });

  it('analista com escopo de um grupo de empresas: exporta só as empresas do escopo (aba e total)', async () => {
    definirEmpresasLiberadas(['RA']);
    abrir([
      mov({ item: 'Da RA', empresaNome: 'RA', valor: 300 }),
      mov({ item: 'Fora do escopo', empresaNome: 'IBL NET', valor: 900 }),
    ]);
    expect(screen.queryByText('Fora do escopo')).toBeNull();
    fireEvent.click(botaoExcel());
    await waitFor(() => expect(capturado.abas.length).toBeGreaterThan(0));
    const lan = capturado.abas.find(a => a.nome === 'Lançamentos')!;
    const linhas = lan.linhas.slice(1, -1).map((l: any[]) => texto(l[5]));
    expect(linhas).toEqual(['Da RA']);
    expect(texto(lan.linhas[lan.linhas.length - 1][9])).toBe(300);
    const sit = capturado.abas.find(a => a.nome === 'Situação de pagamento')!;
    expect(texto(sit.linhas.find((l: any[]) => texto(l[0]) === 'Total geral')[2])).toBe(300);
  });
});
