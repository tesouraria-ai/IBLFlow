import { describe, it, expect } from 'vitest';
import { escopoCobranca, filtrarPorEscopo, type PendenciaCobranca } from '@/lib/cobranca-baixas';

const p = (usuario: string | undefined, id: string) => ({ chave: id, tipo: 'falta_baixar', sistema: 'SISGP', empresa: 'ALFA', filial: '', titulo: id, fornecedor: '', valor: 1, dataFato: '2026-11-20', diasAtraso: 1, responsavel: usuario ? { usuario, fonte: 'tabela' } : { fonte: 'sem' }, evidenciaId: id } as PendenciaCobranca);

describe('quem vê a cobrança (escopo)', () => {
  it('desligada: só o admin vê; os demais não veem nada', () => {
    expect(escopoCobranca('admin', false)).toBe('todas');
    expect(escopoCobranca('aprovador', false)).toBe('nenhum');
    expect(escopoCobranca('analista', false)).toBe('nenhum');
    expect(escopoCobranca('outro', false)).toBe('nenhum');
  });

  it('ligada: admin e aprovador veem tudo; analista vê só as dele; outro nada', () => {
    expect(escopoCobranca('admin', true)).toBe('todas');
    expect(escopoCobranca('aprovador', true)).toBe('todas');
    expect(escopoCobranca('analista', true)).toBe('proprias');
    expect(escopoCobranca('outro', true)).toBe('nenhum');
  });

  it('analista só recebe as pendências que são dele', () => {
    const lista = [p('u-ana', '1'), p('u-bia', '2'), p(undefined, '3')];
    expect(filtrarPorEscopo(lista, 'proprias', 'u-ana').map(x => x.evidenciaId)).toEqual(['1']);
    expect(filtrarPorEscopo(lista, 'nenhum', 'u-ana')).toEqual([]);
    expect(filtrarPorEscopo(lista, 'todas', 'u-ana')).toHaveLength(3);
  });
});
