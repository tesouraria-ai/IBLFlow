import { describe, it, expect } from 'vitest';
import { cartoesPor, filtrarCobranca, FILTROS_VAZIOS, linhasExcelCobranca, pendenciasDoAnalista } from '@/lib/cobranca-tela';
import type { PendenciaCobranca } from '@/lib/cobranca-baixas';

const p = (over: Partial<PendenciaCobranca> & { id: string }): PendenciaCobranca => ({
  chave: `falta_baixar|SISGP|${over.id}`, tipo: 'falta_baixar', sistema: 'SISGP', empresa: 'ALFA', filial: 'Filial - X', titulo: over.id,
  fornecedor: 'Fornecedor', valor: 150, dataFato: '2026-11-20', diasAtraso: 5, responsavel: { fonte: 'sem' }, evidenciaId: `sisgp-alfa-${over.id}`, ...over,
} as PendenciaCobranca);

const lista = [
  p({ id: '1', diasAtraso: 9, responsavel: { usuario: 'u-ana', fonte: 'tabela' }, valor: 100 }),
  p({ id: '2', diasAtraso: 1, responsavel: { usuario: 'u-ana', fonte: 'tabela' }, valor: 50 }),
  p({ id: '3', empresa: 'BETA', sistema: 'IXC', chave: 'falta_corrigir|IXC|ixc-1', tipo: 'falta_corrigir', diasAtraso: 4, responsavel: { fonte: 'sem' } }),
];

describe('filtros da tela', () => {
  it('filtra por analista (inclusive "sem responsável"), empresa, sistema, tipo e idade', () => {
    expect(filtrarCobranca(lista, { ...FILTROS_VAZIOS, analista: 'u-ana' }).map(x => x.titulo)).toEqual(['1', '2']);
    expect(filtrarCobranca(lista, { ...FILTROS_VAZIOS, analista: '_sem' }).map(x => x.titulo)).toEqual(['3']);
    expect(filtrarCobranca(lista, { ...FILTROS_VAZIOS, empresa: 'BETA' }).map(x => x.titulo)).toEqual(['3']);
    expect(filtrarCobranca(lista, { ...FILTROS_VAZIOS, sistema: 'SISGP' }).map(x => x.titulo)).toEqual(['1', '2']);
    expect(filtrarCobranca(lista, { ...FILTROS_VAZIOS, tipo: 'falta_corrigir' }).map(x => x.titulo)).toEqual(['3']);
    expect(filtrarCobranca(lista, { ...FILTROS_VAZIOS, idade: 'mais7' }).map(x => x.titulo)).toEqual(['1']);
    expect(filtrarCobranca(lista, { ...FILTROS_VAZIOS, idade: 'ate2' }).map(x => x.titulo)).toEqual(['2']);
  });
});

describe('cartões', () => {
  it('somam quantidade e valor e mostram a pendência mais antiga, do maior atraso para o menor', () => {
    const c = cartoesPor(lista, x => x.responsavel.usuario ?? '_sem', k => k);
    expect(c[0]).toEqual({ chave: 'u-ana', rotulo: 'u-ana', quantidade: 2, valor: 150, maisAntiga: 9 });
    expect(c[1]).toEqual({ chave: '_sem', rotulo: '_sem', quantidade: 1, valor: 150, maisAntiga: 4 });
  });

  it('mensagem por analista usa só as pendências dele', () => {
    expect(pendenciasDoAnalista(lista, 'u-ana').map(x => x.titulo)).toEqual(['1', '2']);
  });
});

describe('Excel', () => {
  it('cabeçalho, data em dd/mm/aaaa, rótulo do tipo e responsável por nome', () => {
    const linhas = linhasExcelCobranca([lista[0]!], u => (u === 'u-ana' ? 'Ana Silva' : 'x'));
    expect(linhas[0]).toEqual(['Tipo', 'Sistema', 'Empresa', 'Filial', 'Título', 'Fornecedor', 'Valor', 'Data do fato', 'Dias', 'Responsável', 'O que corrigir', 'Evidência']);
    expect(linhas[1]!.slice(7)).toEqual(['20/11/2026', 9, 'Ana Silva', '', 'sisgp-alfa-1']);
    expect(linhas[1]![0]).toBe('Falta baixar');
  });
});
