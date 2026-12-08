import { describe, expect, it } from 'vitest';
import { camposLinhaParSisgp, QUEM_CONCILIA_SISGP, type ParSisgp } from '@/lib/sisgp';
import { camposLinhaVinculada } from '@/lib/ixc-sincronizacao';
import { extratoVinculadoComValor } from '@/lib/conciliacao-mescla';

const AGORA = '2026-12-07T12:00:00.000Z';
const par = (linhaDados: Record<string, any>): ParSisgp => ({
  chave: 'SISGP-PAR-M2-465085', linhaId: 'mx8zjz7zecnrl2w37', linhaVersao: '2026-12-06T10:00:00.000Z', linhaDados,
  pagamento: '2026-12-05', despesaId: 'sisgp-m2-465085', bancoSaida: 'BB ML', contaPagamento: 'BB ML',
});
const LINHA = { item: 'PAGTO FORNECEDOR', banco: 'BB ML', valor: 683.58, status: 'pendente', origem: 'extrato' };

describe('pareamento SISGP: a linha do extrato vira só o lado banco (valor 0, sem contar duas vezes)', () => {
  it('linha de 683.58 fica com valor 0, valorOriginal 683.58, mescladoEm e vinculadoA = despesa', () => {
    const c = camposLinhaParSisgp(par(LINHA), AGORA);
    expect(c.valor).toBe(0);
    expect(c.valorOriginal).toBe(683.58);
    expect(c.mescladoEm).toBe(AGORA);
    expect(c.vinculadoA).toBe('sisgp-m2-465085');
    expect(c.status).toBe('conciliado');
    expect(c.conciliadoCom).toBe('SISGP-PAR-M2-465085');
    expect(c.conciliadoPor).toBe(QUEM_CONCILIA_SISGP);
  });

  it('valor guardado como texto ("683.58") vira valorOriginal numérico', () => {
    const c = camposLinhaParSisgp(par({ ...LINHA, valor: '683.58' }), AGORA);
    expect(c.valor).toBe(0);
    expect(c.valorOriginal).toBe(683.58);
  });

  it('quando valorOriginal já existe, ele é preservado (não é trocado pelo valor já zerado)', () => {
    const c = camposLinhaParSisgp(par({ ...LINHA, valor: 0, valorOriginal: 683.58 }), AGORA);
    expect(c.valor).toBe(0);
    expect(c.valorOriginal).toBe(683.58);
  });

  it('o mesmo ajuste vale para o pareamento do IXC (camposLinhaVinculada)', () => {
    const c = camposLinhaVinculada(LINHA, 'IXC-1', AGORA, 'ixc-despesa-1');
    expect(c).toMatchObject({ valor: 0, valorOriginal: 683.58, vinculadoA: 'ixc-despesa-1', mescladoEm: AGORA, status: 'conciliado' });
  });
});

describe('guarda: linha do extrato com vínculo e valor (extratoVinculadoComValor)', () => {
  it('sinaliza a linha vinculada que ainda tem valor', () => {
    const comValor = { id: 'a', origem: 'extrato', vinculadoA: 'd1', valor: 683.58 };
    const mesclada = { id: 'b', origem: 'extrato', vinculadoA: 'd2', valor: 0, valorOriginal: 100 };
    const semVinculo = { id: 'c', origem: 'extrato', valor: 50 };
    const despesa = { id: 'd', origem: 'manual', vinculadoA: 'x', valor: 10 };
    expect(extratoVinculadoComValor([comValor, mesclada, semVinculo, despesa]).map(m => m.id)).toEqual(['a']);
  });

  it('ignora listas vazias, nulas e valores ausentes', () => {
    expect(extratoVinculadoComValor([])).toEqual([]);
    expect(extratoVinculadoComValor(null)).toEqual([]);
    expect(extratoVinculadoComValor([null, undefined])).toEqual([]);
  });

  it('não altera os dados (função pura: entrada intacta)', () => {
    const l = { id: 'a', origem: 'extrato', vinculadoA: 'd1', valor: 683.58 };
    extratoVinculadoComValor([l]);
    expect(l.valor).toBe(683.58);
  });
});
