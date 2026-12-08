import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

// Relatórios: o período vale pelo dia e pela data de referência escolhida (sem completar com outra data), nos dois
// modos do topo. Dados sintéticos; banco simulado vazio (aprovações) e lista do período simulada.
const sb = vi.hoisted(() => ({ movimentos: [] as any[], blobs: [] as string[] }));
vi.mock('@/integrations/supabase/client', () => {
  const q: any = {};
  for (const op of ['select', 'eq', 'in', 'order', 'limit', 'range', 'gte', 'lte', 'lt', 'is', 'or']) q[op] = () => q;
  q.then = (ok: any, erro: any) => Promise.resolve({ data: [], error: null }).then(ok, erro);
  return { supabase: { from: () => q, auth: { getUser: async () => ({ data: { user: null } }) } } };
});
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));

import { useStore } from '@/lib/store';
import { Relatorios } from '@/components/pages/relatorios';
import { dataDoRelatorio, noPeriodoDoRelatorio } from '@/lib/relatorio-ordem';
import { formatCurrency } from '@/lib/utils';

const DIA = '2026-11-11';
let n = 0;
const mov = (item: string, c: Record<string, any>): any => ({
  id: `r${++n}`, item, classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia', banco: 'BB 1111-1', filial: 'Filial - Teste', empresaNome: 'RA',
  valor: 10, dataLancamento: '', dataVencimento: '', dataPagamento: '', status: 'pendente', origem: 'manual', ...c,
});
const cenario = () => [
  mov('Receita paga no dia', { classificacao: 'RECEITAS', planoContas: 'Pix', valor: 100, dataLancamento: '2026-11-05', dataPagamento: DIA }),
  mov('Despesa paga no dia, lançada em setembro', { valor: 40, dataLancamento: '2026-09-20', dataVencimento: '2026-09-20', dataPagamento: DIA, status: 'conciliado', conciliadoCom: 'EXT-1' }),
  mov('Extrato do dia, lançado em outubro', { valor: 7, dataLancamento: '2026-10-30', dataPagamento: DIA, origem: 'extrato' }),
  mov('Pendente sem pagamento, vence no dia', { valor: 500, dataLancamento: DIA, dataVencimento: DIA }),
  mov('Pago no dia anterior, lançado no dia', { valor: 30, dataLancamento: DIA, dataPagamento: '2026-11-10' }),
  mov('Pago no dia seguinte', { valor: 60, dataLancamento: '2026-11-01', dataPagamento: '2026-11-12' }),
  mov('Pendente lançado em setembro', { valor: 900, dataLancamento: '2026-09-20', dataVencimento: '2026-11-30' }),
];
const PAGOS_NO_DIA = ['Despesa paga no dia, lançada em setembro', 'Extrato do dia, lançado em outubro', 'Receita paga no dia'];
const LANCADOS_NO_DIA = ['Pago no dia anterior, lançado no dia', 'Pendente sem pagamento, vence no dia'];

const linhas = () => [...document.querySelectorAll('[data-linha-relatorio]')] as HTMLElement[];
const itens = () => linhas().map(l => l.querySelectorAll('td')[2]!.textContent).sort();
const cartao = (rotulo: string) => screen.getByText(rotulo).parentElement!.textContent!.replace(rotulo, '').replace(/\s/g, ' ');
const abrir = (modoCompetencia: boolean, dataReferencia: 'pagamento' | 'lancamento', situacao: 'Todos' | 'Pagas' = 'Pagas') => {
  useStore.setState({ empresas: [{ id: 1, nome: 'RA', cnpj: '' }], bancos: [{ id: 1, nome: 'BB 1111-1', empresaNome: 'RA', saldoInicial: 0 }], planoDespesas: [], planoReceitas: [],
    mesAno: '2026-11', modoCompetencia, dataReferencia, agregados: [] } as any);
  sb.movimentos = cenario();
  render(<Relatorios />);
  // A referência do relatório é local (o topo não muda): escolhe-a no próprio seletor do relatório.
  const grupo = screen.getByRole('group', { name: 'Data de referência' });
  fireEvent.click(within(grupo).getByRole('button', { name: dataReferencia === 'pagamento' ? 'Pagamento' : 'Lançamento' }));
  fireEvent.change(screen.getByLabelText('Data inicial'), { target: { value: DIA } });
  fireEvent.change(screen.getByLabelText('Data final'), { target: { value: DIA } });
  fireEvent.change(screen.getByDisplayValue('Todos'), { target: { value: situacao } });
};

beforeEach(() => {
  cleanup(); n = 0; sb.blobs = [];
  (globalThis as any).URL.createObjectURL = vi.fn(() => 'blob:x'); (globalThis as any).URL.revokeObjectURL = vi.fn();
  const B = globalThis.Blob;
  vi.stubGlobal('Blob', class extends B { constructor(partes: any[], o?: any) { super(partes, o); sb.blobs.push(partes.join('')); } });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('regra do período do Relatórios (função)', () => {
  it('Pagamento: só a data de pagamento; Lançamento: só a data de lançamento; sem a data, fora; período inclusive', () => {
    const pend = mov('p', { dataLancamento: DIA, dataVencimento: DIA });
    expect(dataDoRelatorio(pend, 'pagamento')).toBe(DIA);                    // em aberto: pela data de VENCIMENTO (regra nova)
    expect(noPeriodoDoRelatorio(pend, 'pagamento', DIA, DIA)).toBe(true);    // em aberto entra pelo vencimento (no dia)
    expect(noPeriodoDoRelatorio(pend, 'lancamento', DIA, DIA)).toBe(true);
    const sem = mov('s', { dataPagamento: DIA });
    expect(noPeriodoDoRelatorio(sem, 'lancamento', DIA, DIA)).toBe(false);   // sem data de lançamento: fora
    expect(noPeriodoDoRelatorio(mov('a', { dataPagamento: '2026-11-01' }), 'pagamento', '2026-11-01', '2026-11-30')).toBe(true);
    expect(noPeriodoDoRelatorio(mov('b', { dataPagamento: '2026-11-30T10:00:00' }), 'pagamento', '2026-11-01', '2026-11-30')).toBe(true);
    expect(noPeriodoDoRelatorio(mov('c', { dataPagamento: '2026-12-01' }), 'pagamento', '2026-11-01', '2026-11-30')).toBe(false);
  });
});

for (const modoCompetencia of [false, true]) {
  const modo = modoCompetencia ? 'Competência' : 'Caixa';
  describe(`tela Relatórios · topo em ${modo} · período 11/11/2026 a 11/11/2026`, () => {
    it('Pagamento: só os pagos no dia (sem pendentes, sem outras datas); coluna Data = pagamento; cartões da mesma lista', () => {
      abrir(modoCompetencia, 'pagamento');
      expect(itens()).toEqual(PAGOS_NO_DIA);
      expect(linhas().map(l => l.getAttribute('data-data'))).toEqual([DIA, DIA, DIA]);
      expect(linhas().map(l => l.querySelector('td')!.textContent)).toEqual(['11/11/2026', '11/11/2026', '11/11/2026']);
      expect(cartao('Movimentos')).toBe('3');
      expect(cartao('Entradas')).toBe(formatCurrency(100).replace(/\s/g, ' '));
      expect(cartao('Saídas')).toBe(formatCurrency(47).replace(/\s/g, ' '));
      expect(cartao('Saldo')).toBe(formatCurrency(53).replace(/\s/g, ' '));
      expect(cartao('Executados')).toBe('2'); // conciliado + extrato
      expect(cartao('Transferências entre contas')).toBe(formatCurrency(0).replace(/\s/g, ' '));
    });

    it('Lançamento: só os lançados no dia (inclusive pendentes); coluna Data = lançamento', () => {
      abrir(modoCompetencia, 'lancamento', 'Todos');
      expect(itens()).toEqual(LANCADOS_NO_DIA);
      expect(linhas().map(l => l.getAttribute('data-data'))).toEqual([DIA, DIA]);
      expect(cartao('Movimentos')).toBe('2');
    });

    it('Receitas e Despesas seguem o mesmo período', () => {
      abrir(modoCompetencia, 'pagamento');
      fireEvent.click(screen.getByRole('button', { name: 'Receitas' }));
      expect(itens()).toEqual(['Receita paga no dia']);
      fireEvent.click(screen.getByRole('button', { name: 'Despesas' }));
      expect(itens()).toEqual(['Despesa paga no dia, lançada em setembro', 'Extrato do dia, lançado em outubro']);
      expect(cartao('Movimentos')).toBe('2');
    });

    it('CSV: a mesma lista filtrada', async () => {
      abrir(modoCompetencia, 'pagamento');
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Exportar CSV/ })); });
      const csv = sb.blobs.at(-1)!;
      for (const item of PAGOS_NO_DIA) expect(csv).toContain(item);
      for (const fora of ['Pendente sem pagamento', 'Pago no dia anterior', 'Pago no dia seguinte', 'Pendente lançado em setembro']) expect(csv).not.toContain(fora);
      const linhasDeDados = csv.split('\n').filter(l => /dia|Pendente|Pago no/.test(l) && !l.startsWith('Totais'));
      expect(linhasDeDados).toHaveLength(3);
    });
  });
}
