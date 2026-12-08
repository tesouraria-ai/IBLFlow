import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { extratoConciliadoSemVinculo, camposMesclaExtrato } from '@/lib/conciliacao-mescla';
import { AvisoExtratoSemVinculo } from '@/components/pages/conciliacao';

const linha = (id: string, c: Record<string, unknown>) => ({ id, origem: 'extrato', status: 'conciliado', valor: 100, item: 'PAGTO', banco: 'BB ML', ...c });

describe('linha do extrato conciliada sem vínculo (aviso do painel Conciliados)', () => {
  it('linha criada do extrato (sem conciliadoCom, já com plano) é o próprio lançamento: não gera aviso', () => {
    const criada = linha('criada', { planoContas: 'Frete', classificacao: 'DESPESAS' });
    expect(extratoConciliadoSemVinculo([criada])).toEqual([]);
  });

  it('linha conciliada em lote (LOTE-…) sem vínculo e com valor: gera aviso', () => {
    const lote = linha('em-lote', { conciliadoCom: 'LOTE-1767225600000' });
    expect(extratoConciliadoSemVinculo([lote]).map(m => m.id)).toEqual(['em-lote']);
  });

  it('linha conciliada na tela (CONC-…) sem vínculo e com valor: gera aviso', () => {
    const tela = linha('na-tela', { conciliadoCom: 'CONC-1767225600000' });
    expect(extratoConciliadoSemVinculo([tela]).map(m => m.id)).toEqual(['na-tela']);
  });

  it('linha mesclada (vinculadoA, valor 0) não gera aviso', () => {
    const mesclada = linha('mesclada', { conciliadoCom: 'LOTE-1767225600000', vinculadoA: 'i1', valor: 0, valorOriginal: 100 });
    expect(extratoConciliadoSemVinculo([mesclada])).toEqual([]);
  });

  it('outros casos ficam de fora: pendente, lançamento de origem manual, zerada e outro código em conciliadoCom', () => {
    const lista = [
      linha('pendente', { status: 'pendente', conciliadoCom: 'LOTE-1767225600000' }),
      { id: 'interno', origem: 'manual', status: 'conciliado', valor: 100, conciliadoCom: 'LOTE-1767225600000' },
      linha('zerada', { conciliadoCom: 'LOTE-1767225600000', valor: 0 }),
      linha('outro-codigo', { conciliadoCom: 'MANUAL-CAIXA-1767225600000' }),
    ];
    expect(extratoConciliadoSemVinculo(lista)).toEqual([]);
  });

  it('nenhuma linha: o aviso não aparece', () => {
    const { container } = render(<AvisoExtratoSemVinculo linhas={[]} />);
    expect(container.querySelector('[data-aviso-extrato-sem-vinculo]')).toBeNull();
  });

  it('com linhas: texto "conciliada em lote/grupo sem vínculo", a quantidade, o valor somado e o código do lote', () => {
    const lista = [linha('sem-vinculo', { conciliadoCom: 'LOTE-1767225600000' }), linha('outra', { valor: 50, conciliadoCom: 'CONC-1767225700000' })];
    render(<AvisoExtratoSemVinculo linhas={extratoConciliadoSemVinculo(lista)} />);
    const alerta = screen.getByRole('alert').textContent ?? '';
    expect(alerta).toMatch(/2 linha\(s\) do extrato conciliada\(s\) em lote\/grupo sem vínculo/);
    expect(alerta).toMatch(/150,00/);
    expect(document.querySelector('[data-linha-sem-vinculo="sem-vinculo"]')!.textContent).toMatch(/conciliada em lote\/grupo sem vínculo/);
    expect(document.querySelector('[data-linha-sem-vinculo="sem-vinculo"] [data-codigo-lote]')!.textContent).toBe('LOTE-1767225600000');
    expect(document.querySelector('[data-linha-sem-vinculo="outra"] [data-codigo-lote]')!.textContent).toBe('CONC-1767225700000');
  });

  it('a mescla da linha: vinculada ao interno, valor original guardado, valor zero', () => {
    expect(camposMesclaExtrato({ valor: 100 }, 'i1', '2026-12-02T10:00:00.000Z')).toEqual({ vinculadoA: 'i1', valorOriginal: 100, valor: 0, mescladoEm: '2026-12-02T10:00:00.000Z' });
    expect(camposMesclaExtrato({ valor: 0, valorOriginal: 80 }, 'i1', 'x').valorOriginal).toBe(80);
  });
});
