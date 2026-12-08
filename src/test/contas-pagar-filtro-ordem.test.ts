import { describe, expect, it } from 'vitest';
import { avisoSemDataPagamento, filtrarPorPagamento, ordenarLancamentos, periodoRapido, proximaOrdem, totalExibido, type Ordem } from '@/lib/filtro-pagamento';

// Dados sintéticos.
const l = (id: string, valor: number, dataPagamento = '', dataVencimento = '2026-11-10') => ({ id, valor, dataPagamento, dataVencimento });

describe('Contas a Pagar: filtro por data de pagamento', () => {
  const lista = [l('a', 10, '2026-11-01'), l('b', 20, '2026-11-15'), l('c', 30, '2026-11-30'), l('d', 40, '2026-12-01'), l('e', 50), l('f', 60, '')];
  it('inclui só lançamentos com data de pagamento dentro do período', () => {
    expect(filtrarPorPagamento(lista, '2026-11-01', '2026-11-30').dentro.map(m => m.id)).toEqual(['a', 'b', 'c']);
    expect(filtrarPorPagamento(lista, '2026-11-15', '').dentro.map(m => m.id)).toEqual(['b', 'c', 'd']);
    expect(filtrarPorPagamento(lista, '', '').dentro).toHaveLength(6); // sem filtro: todos
  });
  it('sem data de pagamento fica fora e entra no aviso', () => {
    const r = filtrarPorPagamento(lista, '2026-11-01', '2026-11-30');
    expect(r.semData.map(m => m.id)).toEqual(['e', 'f']);
    expect(avisoSemDataPagamento(r.semData.length)).toBe('2 lançamentos sem data de pagamento ficaram fora do filtro');
  });
  it('opções rápidas', () => {
    expect(periodoRapido('hoje', '2026-11-05')).toEqual({ de: '2026-11-05', ate: '2026-11-05' });
    expect(periodoRapido('semana', '2026-11-05')).toEqual({ de: '2026-11-02', ate: '2026-11-08' }); // quinta → seg a dom
    expect(periodoRapido('mes', '2026-11-05')).toEqual({ de: '2026-11-01', ate: '2026-11-30' });
    expect(periodoRapido('mes_anterior', '2026-01-10')).toEqual({ de: '2025-12-01', ate: '2025-12-31' });
    expect(periodoRapido('personalizado', '2026-11-05')).toBeUndefined();
  });
});

describe('Contas a Pagar: ordenação por coluna', () => {
  const lista = [l('a', 1000, '2026-11-10', '2026-11-20'), l('b', 9.9, '', '2026-11-05'), l('c', 150.5, '2026-11-02', ''), l('d', 20, '2026-11-25', '2026-11-12')];
  it('valor é numérico nos dois sentidos (R$ 9,90 antes de R$ 1.000,00)', () => {
    expect(ordenarLancamentos(lista, { coluna: 'valor', direcao: 'asc' }).map(m => m.valor)).toEqual([9.9, 20, 150.5, 1000]);
    expect(ordenarLancamentos(lista, { coluna: 'valor', direcao: 'desc' }).map(m => m.valor)).toEqual([1000, 150.5, 20, 9.9]);
    expect(ordenarLancamentos([l('x', '1000' as any), l('y', '9.9' as any)], { coluna: 'valor', direcao: 'asc' }).map(m => m.id)).toEqual(['y', 'x']);
  });
  it('datas em ordem cronológica, sem data no fim (crescente e decrescente)', () => {
    expect(ordenarLancamentos(lista, { coluna: 'dataPagamento', direcao: 'asc' }).map(m => m.id)).toEqual(['c', 'a', 'd', 'b']);
    expect(ordenarLancamentos(lista, { coluna: 'dataPagamento', direcao: 'desc' }).map(m => m.id)).toEqual(['d', 'a', 'c', 'b']);
    expect(ordenarLancamentos(lista, { coluna: 'vencimento', direcao: 'asc' }).map(m => m.id)).toEqual(['b', 'd', 'a', 'c']);
    expect(ordenarLancamentos(lista, { coluna: 'vencimento', direcao: 'desc' }).map(m => m.id)).toEqual(['a', 'd', 'b', 'c']);
  });
  it('terceiro clique volta à ordem padrão', () => {
    let o: Ordem = null;
    o = proximaOrdem(o, 'valor'); expect(o).toEqual({ coluna: 'valor', direcao: 'asc' });
    o = proximaOrdem(o, 'valor'); expect(o).toEqual({ coluna: 'valor', direcao: 'desc' });
    o = proximaOrdem(o, 'valor'); expect(o).toBeNull();
    expect(ordenarLancamentos(lista, o).map(m => m.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(proximaOrdem({ coluna: 'valor', direcao: 'desc' }, 'vencimento')).toEqual({ coluna: 'vencimento', direcao: 'asc' });
  });
  it('total do rodapé soma só os exibidos e não muda com a ordem', () => {
    const exibidos = filtrarPorPagamento(lista, '2026-11-01', '2026-11-15').dentro; // a (1000) e c (150,50)
    expect(totalExibido(exibidos)).toBe(1150.5);
    expect(totalExibido(ordenarLancamentos(exibidos, { coluna: 'valor', direcao: 'desc' }))).toBe(1150.5);
  });
});
