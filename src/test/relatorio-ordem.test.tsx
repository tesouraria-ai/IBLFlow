import { describe, expect, it, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const sb = vi.hoisted(() => ({ movimentos: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({}), auth: { getUser: async () => ({ data: { user: null } }) } } }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));

import { ordenarRelatorio, paginar } from '@/lib/relatorio-ordem';
import { useStore } from '@/lib/store';
import { Relatorios } from '@/components/pages/relatorios';

// Dados sintéticos (outubro/2026, conta fictícia).
let n = 0;
const mov = (data: string, classificacao: string, valor: number, c: Record<string, any> = {}): any => ({
  id: `m${++n}`, item: `${classificacao} ${data} ${valor}`, classificacao, planoContas: 'Plano', banco: 'BB 1111-1', filial: 'Filial - Teste', empresaNome: 'RA',
  valor, dataLancamento: data, dataVencimento: data, dataPagamento: data, status: 'pendente', origem: 'manual', ...c,
});
const datasDe = (l: any[]) => l.map(m => m.dataPagamento);

describe('ordem do resultado do relatório', () => {
  it('fora de ordem de data: sai do dia 1 para o último dia', () => {
    const l = [mov('2026-10-31', 'DESPESAS', 10), mov('2026-10-01', 'DESPESAS', 10), mov('2026-10-15', 'RECEITAS', 10), mov('2026-10-02', 'DESPESAS', 10)];
    expect(datasDe(ordenarRelatorio(l, false, 'pagamento'))).toEqual(['2026-10-01', '2026-10-02', '2026-10-15', '2026-10-31']);
  });
  it('no mesmo dia, entradas antes das saídas (REPASSES ( C ) conta como entrada)', () => {
    const l = [mov('2026-10-05', 'DESPESAS', 50), mov('2026-10-05', 'RECEITAS', 10), mov('2026-10-05', 'REPASSES ( D )', 70), mov('2026-10-05', 'REPASSES ( C )', 30)];
    expect(ordenarRelatorio(l, false, 'pagamento').map(m => m.classificacao)).toEqual(['REPASSES ( C )', 'RECEITAS', 'REPASSES ( D )', 'DESPESAS']);
  });
  it('dois dias seguidos: o segundo só começa depois de todas as linhas do primeiro', () => {
    const l = [mov('2026-10-06', 'RECEITAS', 1), mov('2026-10-05', 'DESPESAS', 2), mov('2026-10-06', 'DESPESAS', 3), mov('2026-10-05', 'RECEITAS', 4), mov('2026-10-05', 'DESPESAS', 5)];
    expect(ordenarRelatorio(l, false, 'pagamento').map(m => [m.dataPagamento, m.classificacao, m.valor])).toEqual([
      ['2026-10-05', 'RECEITAS', 4], ['2026-10-05', 'DESPESAS', 5], ['2026-10-05', 'DESPESAS', 2], ['2026-10-06', 'RECEITAS', 1], ['2026-10-06', 'DESPESAS', 3],
    ]);
  });
  it('dentro do grupo: ordem do extrato quando existe; senão horário do lote; senão valor do maior para o menor', () => {
    const extrato = [mov('2026-10-05', 'DESPESAS', 10, { ordemExtrato: 2 }), mov('2026-10-05', 'DESPESAS', 99, { ordemExtrato: 1 })];
    expect(ordenarRelatorio(extrato, false, 'pagamento').map(m => m.valor)).toEqual([99, 10]);
    const lotes = [mov('2026-10-05', 'DESPESAS', 99, { lote: 'LOTE-1730000000500' }), mov('2026-10-05', 'DESPESAS', 1, { lote: 'LOTE-1730000000100' })];
    expect(ordenarRelatorio(lotes, false, 'pagamento').map(m => m.valor)).toEqual([1, 99]);
    expect(ordenarRelatorio([mov('2026-10-05', 'DESPESAS', 5), mov('2026-10-05', 'DESPESAS', 80)], false, 'pagamento').map(m => m.valor)).toEqual([80, 5]);
  });
  it('modo Competência: ordena pela data que a coluna mostra, que é a data de referência escolhida', () => {
    const l = [mov('2026-10-03', 'DESPESAS', 1, { dataPagamento: '2026-10-09' }), mov('2026-10-02', 'DESPESAS', 1, { dataPagamento: '2026-10-01' })];
    expect(ordenarRelatorio(l, true, 'pagamento').map(m => m.dataPagamento)).toEqual(['2026-10-01', '2026-10-09']);
    expect(ordenarRelatorio(l, true, 'lancamento').map(m => m.dataLancamento)).toEqual(['2026-10-02', '2026-10-03']);
  });
  it('paginação: 100 por página e o último dia na última página', () => {
    const l = ordenarRelatorio(Array.from({ length: 250 }, (_, i) => mov(`2026-10-${String((i % 31) + 1).padStart(2, '0')}`, 'DESPESAS', 1)), false, 'pagamento');
    expect(paginar(l, 1)).toMatchObject({ de: 1, ate: 100, total: 250, paginas: 3 });
    const ultima = paginar(l, 3);
    expect([ultima.de, ultima.ate]).toEqual([201, 250]);
    expect(ultima.itens.at(-1).dataPagamento).toBe('2026-10-31');
  });
});

describe('tela Relatórios', () => {
  beforeEach(() => {
    cleanup(); n = 0;
    useStore.setState({ empresas: [{ id: 1, nome: 'RA', cnpj: '' }], bancos: [{ id: 1, nome: 'BB 1111-1', empresaNome: 'RA', saldoInicial: 0 }], planoDespesas: [], planoReceitas: [],
      mesAno: '2026-10', modoCompetencia: false, dataReferencia: 'pagamento', agregados: [] } as any);
  });
  it('sem o resumo por dia; 130 lançamentos: página 1 começa no dia 1 e a última termina no último dia; total sobre a lista completa', () => {
    const lista = Array.from({ length: 130 }, (_, i) => mov(`2026-10-${String(31 - (i % 31)).padStart(2, '0')}`, i % 2 ? 'RECEITAS' : 'DESPESAS', 1));
    sb.movimentos = lista;
    render(<Relatorios />);
    expect(screen.queryByText('Resumo por dia da conta')).toBeNull();
    expect(screen.queryByText(/Saldo anterior/)).toBeNull();
    const linhas = () => [...document.querySelectorAll('[data-linha-relatorio]')] as HTMLElement[];
    expect(linhas()).toHaveLength(100);
    expect(linhas()[0].getAttribute('data-data')).toBe('2026-10-01');
    expect(linhas()[0].getAttribute('data-sentido')).toBe('entrada');
    expect(screen.getByText('Mostrando 1 a 100 de 130 lançamentos')).toBeTruthy();
    const datas = linhas().map(l => l.getAttribute('data-data')!);
    expect([...datas].sort()).toEqual(datas); // crescente
    fireEvent.click(screen.getByRole('button', { name: /Próxima/ }));
    expect(screen.getByText('Mostrando 101 a 130 de 130 lançamentos')).toBeTruthy();
    expect(linhas().at(-1)!.getAttribute('data-data')).toBe('2026-10-31');
    expect((screen.getByRole('button', { name: /Próxima/ }) as HTMLButtonElement).disabled).toBe(true);
    // Movimentos no topo: a lista completa, não a página.
    expect(screen.getByText('Movimentos').parentElement!.textContent).toContain('130');
  });
});
