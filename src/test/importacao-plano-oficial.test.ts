import { describe, expect, it } from 'vitest';
import { CAMPOS, converterPlanilha, criarCasadorDeBancos } from '@/lib/importacao-planilha';
import { corrigirPlanos, MOTIVO_PLANO_NAO_CADASTRADO, nomeOficialDoPlano } from '@/lib/planos-oficiais';
import type { ContaBancaria, PlanoContas } from '@/lib/types';

// Grafia antiga, escrita sem o literal no código (não deve restar ocorrência dela).
const ANTIGO = 'Manute' + String.fromCharCode(0xe7, 0xe3) + 'o Maquinas e Equip.';
const OFICIAL = 'Manutenção Maquinas e Equip.';
const BANCOS: ContaBancaria[] = [{ id: 1, nome: 'DOM ELISEU / 29270-2', tipo: 'banco', empresaNome: 'VE', filial: 'Filial - VE', saldoInicial: 0 }];
// Lista do catálogo como vem do banco (ainda com a grafia antiga): a lista do app já sai corrigida.
const PLANOS: PlanoContas[] = corrigirPlanos([
  { codigo: '2.7.20', nome: ANTIGO, categoria: 'OUTRAS DESPESAS OPERACIONAIS', codigoCategoria: '2.7' },
  { codigo: '2.4.1', nome: 'Tarifas Bancárias', categoria: 'DESPESAS FINANCEIRAS', codigoCategoria: '2.4' },
]);
const linha = (plano: string, l: number) => ({ [CAMPOS.vencimento]: '10/11/2026', [CAMPOS.classificacao]: 'OUTRAS DESPESAS OPERACIONAIS', [CAMPOS.plano]: plano, [CAMPOS.item]: `linha ${l}`, [CAMPOS.forma]: '', [CAMPOS.banco]: 'DOM ELISEU / 29270-2', [CAMPOS.competencia]: '', [CAMPOS.filial]: 'Filial - VE', [CAMPOS.valor]: 50, [CAMPOS.pagamento]: '', __LINHA: l });
const importar = (linhas: any[]) => converterPlanilha([{ nome: 'Nov', cabecalhos: Object.values(CAMPOS), linhas }], { lote: 'L', casarBanco: criarCasadorDeBancos(BANCOS), planos: PLANOS, empresas: ['VE'] });

describe('Plano de contas oficial', () => {
  it('lista dos planos (dropdown) já vem com o nome oficial', () => {
    expect(PLANOS.map(p => p.nome)).toEqual([OFICIAL, 'Tarifas Bancárias']);
    expect(nomeOficialDoPlano(ANTIGO)).toBe(OFICIAL);
    expect(nomeOficialDoPlano('manutecao maquinas e equip.')).toBe(OFICIAL);
  });
  it('importa a grafia antiga e grava o nome oficial; sem diferença de maiúsculas/acentos também', () => {
    const r = importar([linha(ANTIGO, 2), linha('TARIFAS BANCARIAS', 3)]);
    expect(r.descartadas).toEqual([]);
    expect(r.convertidas.map(c => c.movimento.planoContas)).toEqual([OFICIAL, 'Tarifas Bancárias']);
  });
  it('plano inexistente é recusado com o motivo e não é importado; as demais seguem', () => {
    const r = importar([linha('Plano Que Não Existe', 2), linha(OFICIAL, 3)]);
    expect(r.descartadas.map(d => [d.item, d.motivo])).toEqual([['linha 2', 'plano não cadastrado']]);
    expect(r.descartadas[0].detalhe).toContain(MOTIVO_PLANO_NAO_CADASTRADO);
    expect(r.convertidas.map(c => c.movimento.item)).toEqual(['linha 3']);
  });
});
