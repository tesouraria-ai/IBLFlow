import { describe, expect, it } from 'vitest';
import { aplicarEscolhas, CAMPOS, converterPlanilha, criarCasadorDeBancos, empresaDoCadastro } from '@/lib/importacao-planilha';
import type { ContaBancaria } from '@/lib/types';

const bancos: ContaBancaria[] = [{ id: 13, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia', saldoInicial: 0 }];
function converter(grupo?: string, aba = 'pendencias', empresaPadrao?: string) {
  const cabecalhos = [...Object.values(CAMPOS), ...(grupo === undefined ? [] : ['Grupo'])];
  const valores = ['15/11/2026', 'OUTRAS DESPESAS OPERACIONAIS', 'Energia', 'ÁGUA', 'Boleto', 'AÇAILÂNDIA / 21754-9', '11/2026', 'Filial - Açailândia', '12,50', '', ...(grupo === undefined ? [] : [grupo])];
  return converterPlanilha([{ nome: aba, cabecalhos, linhas: [{ ...Object.fromEntries(cabecalhos.map((c, i) => [c, valores[i]])), __LINHA: 2 }] }], {
    lote: 'TESTE-CADASTRO', empresas: ['RA TELECOM', 'LA TELECOM'], casarBanco: criarCasadorDeBancos(bancos), empresaPadrao,
  }).convertidas[0];
}

describe('empresa cadastrada na importação', () => {
  it('Grupo RA (cadastro RA TELECOM): grava o nome usado nos lançamentos, RA', () => {
    const linha = converter('RA');
    expect(linha.movimento.empresaNome).toBe('RA');
    expect(linha.empresaLinha).toBe('RA');
    expect(linha.pendencias).toEqual([]);
    expect(linha.movimento.filial).toBe('Filial - Açailândia');
    expect(linha.movimento.valor).toBe(12.5);
  });
  it('aba RA: grava RA', () => {
    expect(converter(undefined, 'RA').movimento.empresaNome).toBe('RA');
  });
  it('empresa pela conta: grava RA', () => {
    expect(converter().movimento.empresaNome).toBe('RA');
  });
  it('aceita apelidos (RA TELECOM LTDA) e grava o nome canônico', () => {
    expect(converter('ra telecom ltda').movimento.empresaNome).toBe('RA');
    expect(empresaDoCadastro('la telecom', ['LA TELECOM'])).toBe('LA');
  });
  it('não aceita empresa conhecida por alias mas ausente do cadastro', () => {
    const linha = converter('IBL');
    expect(linha.movimento.empresaNome).toBeUndefined();
    expect(linha.pendencias).toContain('empresa');
  });
  it('dois nomes do catálogo do mesmo grupo contam como uma empresa só (antes: "IBL" e "ER DE ABREU" deixavam IBL NET sem empresa)', () => {
    expect(empresaDoCadastro('RA', ['RA TELECOM', 'RA TELECOM LTDA'])).toBe('RA');
    expect(empresaDoCadastro('IBL NET', ['IBL', 'ER DE ABREU', 'RA TELECOM'])).toBe('IBL NET');
    expect(empresaDoCadastro('EMPRESA X', ['IBL', 'RA TELECOM'])).toBeUndefined(); // fora do cadastro continua sem empresa
  });
  it('empresa escolhida na revisão pelo nome do cadastro (RA TELECOM) grava RA', () => {
    const linha = converter('desconhecida');
    const [resolvida] = aplicarEscolhas([linha], bancos, { [linha.movimento.id]: { empresa: 'RA TELECOM' } }, {});
    expect(resolvida.movimento.empresaNome).toBe('RA');
    expect(resolvida.pendencias).toEqual([]);
  });
});