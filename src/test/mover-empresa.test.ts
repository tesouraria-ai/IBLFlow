import { describe, expect, it } from 'vitest';
import { corrigirEmpresa } from '@/lib/mover-empresa';

const empresas = [{ nome: 'LA TELECOM' }, { nome: 'RA TELECOM' }];
describe('correção da empresa', () => {
  it.each(['DESPESAS FINANCEIRAS', 'RECEITAS'])('administrador move %s sem duplicar nem alterar filial, valor ou estado', classificacao => {
    const original = { id: 'teste', empresaNome: 'LA TELECOM', empresa: 'LA', filial: 'Augusto Correa', valor: 7305.74, classificacao, status: 'pendente', dataLancamento: '2026-11-10' };
    // Grava o nome usado nos lançamentos (RA), nunca o do cadastro (RA TELECOM), escolhendo por um ou pelo outro.
    expect(corrigirEmpresa(original, 'RA TELECOM', empresas, true)).toEqual({ ...original, empresaNome: 'RA', empresa: 'RA' });
    expect(corrigirEmpresa(original, 'RA', empresas, true)).toEqual({ ...original, empresaNome: 'RA', empresa: 'RA' });
    expect(original.empresaNome).toBe('LA TELECOM');
  });
  it('não permite que não administrador troque a empresa', () => {
    expect(() => corrigirEmpresa({ id: 'teste' }, 'RA TELECOM', empresas, false)).toThrow('Somente o administrador');
  });
  it('não aceita empresa inexistente', () => {
    expect(() => corrigirEmpresa({ id: 'teste' }, 'Inexistente', empresas, true)).toThrow('empresa cadastrada');
  });
});