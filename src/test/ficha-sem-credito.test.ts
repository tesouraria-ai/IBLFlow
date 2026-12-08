import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ContaBancaria } from '@/lib/types';
import type { XlsxSheetData } from '@/lib/xlsx-parser';

const sb = vi.hoisted(() => ({ gravados: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u-admin' } } }) },
    from: () => {
      const q: any = {
        select: () => q, ilike: () => q,
        insert: (linhas: any[]) => { sb.gravados.push(...linhas); return Promise.resolve({ error: null }); },
        // O que já está gravado em fichas_lancamentos (para a checagem da referência)
        then: (ok: any) => Promise.resolve({ data: sb.gravados.map(l => ({ descricao: l.descricao })), error: null }).then(ok),
      };
      return q;
    },
  },
}));

import { aplicarEscolhas, converterPlanilha, creditosDeFicha, criarCasadorDeBancos, CAMPOS } from '@/lib/importacao-planilha';
import { gravarCreditosDeFicha, type Ficha } from '@/lib/fichas';
import { fichaSemCredito } from '@/lib/regras-contas';
import { SOCIOS } from '@/lib/socios';

const BANCOS: ContaBancaria[] = [
  { id: 13, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', saldoInicial: 0 },
  { id: 129, nome: 'Pagbank', empresaNome: 'OLIVEIRA', saldoInicial: 0 },
  // IBL NET precisa estar no cadastro: a empresa da linha (coluna Grupo) só vale se for uma empresa cadastrada.
  { id: 150, nome: 'IBL PARAGOMINAS / 12345-6', empresaNome: 'IBL NET', saldoInicial: 0 },
  { id: 143, nome: 'Ficha Sócio', tipo: 'ficha', empresaNome: 'Todas', saldoInicial: 0 },
];
const FICHAS: Ficha[] = SOCIOS.map((nome, i) => ({ id: i + 1, nome, saldoInicial: 0, ativa: true }));
const CAB = [...Object.values(CAMPOS), 'Grupo'];
function aba(linhas: (string | number)[][]): XlsxSheetData {
  return { nome: 'FICHA', cabecalhos: CAB, linhas: linhas.map((l, i) => ({ ...Object.fromEntries(CAB.map((c, j) => [c, l[j] ?? ''])), __LINHA: i + 2 })) };
}
// Data venc., Classificação, Plano, Item, Forma, Banco, Competência, Filial, Valor, Data pag., Grupo
const linha = (classificacao: string, plano: string, item: string, valor: number, grupo = 'RA') =>
  ['10/09/2026', classificacao, plano, item, 'PIX', 'FICHA SÓCIO', '09/2026', '', valor, '10/09/2026', grupo];
const converter = (linhas: (string | number)[][]) => converterPlanilha([aba(linhas)], { lote: 'IMPORT-T', casarBanco: criarCasadorDeBancos(BANCOS) }).convertidas;

beforeEach(() => { sb.gravados = []; });

describe('Ficha Sócio: linhas que não geram crédito', () => {
  it('"RETIRADA LEONARDO" gera a despesa da empresa e nenhum crédito', () => {
    const [l] = converter([linha('RETIRADA', 'Retirada Leonardo Oliveira', 'RETIRADA LEONARDO - R$ 1.433,82', 1433.82)]);
    expect(l.semCredito).toBe('retirada');
    expect(l.socio).toBe('Leonardo Oliveira');
    expect(l.pendencias).toEqual([]);
    expect(l.tipo).toBe('despesa');
    expect(l.movimento).toMatchObject({ banco: 'Ficha Sócio', empresaNome: 'RA', valor: 1433.82, classificacao: 'RETIRADA', planoContas: 'Retirada Leonardo Oliveira' });
    expect(creditosDeFicha([l]).creditos).toEqual([]);
  });

  it('retirada sem sócio identificado fica pendente e nunca gera crédito (nem depois de escolher o sócio)', () => {
    const [l] = converter([linha('RETIRADA', 'Retiradas', 'RETIRADA - PIX', 500)]);
    expect(l.pendencias).toEqual(['socio']);
    expect(creditosDeFicha([l]).creditos).toEqual([]);
    const [r] = aplicarEscolhas([l], BANCOS, { [l.movimento.id]: { socio: 'Victor Oliveira' } }, {});
    expect(r.pendencias).toEqual([]);
    expect(creditosDeFicha([r]).creditos).toEqual([]);
  });

  it('"REEMBOLSO CUSTAS" gera despesa na conta escolhida e nenhum crédito', () => {
    const [l] = converter([linha('DESPESAS ADMINISTRATIVAS', 'Cartório', 'EDGAR OLIVERA - REEMBOLSO CUSTAS DE CARTORIO (OLIVEIRA)', 320, 'OLIVEIRA')]);
    expect(l.semCredito).toBe('reembolso');
    expect(l.pendencias).toEqual(['conta']);
    expect(l.motivoPendencia).toBe('Reembolso/custas: não é ficha de sócio; escolha a conta destino');
    expect(l.movimento.banco).toBe('');
    const [r] = aplicarEscolhas([l], BANCOS, { [l.movimento.id]: { contaId: 129 } }, {});
    expect(r.pendencias).toEqual([]);
    expect(r.movimento).toMatchObject({ banco: 'Pagbank', empresaNome: 'OLIVEIRA', valor: 320 });
    expect(r.tipo).toBe('despesa');
    expect(creditosDeFicha([l, r]).creditos).toEqual([]);
    expect(fichaSemCredito('PAGAMENTO DE CUSTAS', '')?.motivo).toBe('reembolso');
  });

  it('"APENAS EXECUÇÃO" é só aviso: segue na Ficha Sócio e credita o sócio (decisão de 04/11/2026)', () => {
    const [l] = converter([linha('DESPESAS ADMINISTRATIVAS', 'Aluguel', 'EDGAR RIBEIRO DE ABREU - ALUGUEL LOJA PARAGOMINAS (APENAS EXECUÇÃO) (IBL NET)', 7500, 'IBL NET')]);
    expect(l.semCredito).toBeUndefined();
    expect(l.aviso).toBe('APENAS EXECUÇÃO (aviso): escolha o sócio para creditar a ficha');
    expect(l.pendencias).toEqual([]);
    expect(l.movimento.banco).toBe('Ficha Sócio');
    expect(creditosDeFicha([l]).creditos.map(c => [c.socio, c.valor])).toEqual([['Edgar Ribeiro', 7500]]);
    // sem sócio no texto: pede o sócio (com o aviso); escolhido, credita
    const [s2] = converter([linha('DESPESAS ADMINISTRATIVAS', 'Aluguel', 'ALUGUEL LOJA (APENAS EXECUÇÃO)', 300, 'IBL NET')]);
    expect(s2.pendencias).toEqual(['socio']);
    expect(s2.motivoPendencia).toBe('APENAS EXECUÇÃO (aviso): escolha o sócio para creditar a ficha');
    const [r] = aplicarEscolhas([s2], BANCOS, { [s2.movimento.id]: { socio: 'Edgar Ribeiro' } }, {});
    expect(r.pendencias).toEqual([]);
    expect(creditosDeFicha([r]).creditos.map(c => [c.socio, c.valor])).toEqual([['Edgar Ribeiro', 300]]);
  });

  it('"ALUGUEL ... VALOR VAI ENTRAR NA FICHA DO SÓCIO" continua gerando crédito para Edgar Ribeiro', () => {
    const [l] = converter([linha('DESPESAS ADMINISTRATIVAS', 'Aluguel', 'EDGAR RIBEIRO DE ABREU - ALUGUEL LOJA PARAGOMINAS (VALOR VAI ENTRAR NA FICHA DO SÓCIO) (IBL NET)', 7500, 'IBL NET')]);
    expect(l.semCredito).toBeUndefined();
    expect(l.pendencias).toEqual([]);
    expect(l.movimento).toMatchObject({ banco: 'Ficha Sócio', empresaNome: 'IBL NET' });
    expect(creditosDeFicha([l]).creditos.map(c => [c.socio, c.valor, c.competencia])).toEqual([['Edgar Ribeiro', 7500, '2026-09']]);
  });
});

describe('reimportação', () => {
  it('reimportar a mesma linha não duplica o crédito (referência na descrição)', async () => {
    const planilha = [linha('DESPESAS ADMINISTRATIVAS', 'Aluguel', 'EDGAR RIBEIRO DE ABREU - ALUGUEL (VALOR VAI ENTRAR NA FICHA DO SÓCIO)', 7500, 'IBL NET')];
    const primeira = creditosDeFicha(converter(planilha)).creditos;
    expect(await gravarCreditosDeFicha(primeira, FICHAS, true)).toEqual({ gravados: 1, repetidos: 0, semFicha: [] });
    // Nova importação (outro lote) da mesma planilha
    const segunda = creditosDeFicha(converterPlanilha([aba(planilha)], { lote: 'IMPORT-OUTRO', casarBanco: criarCasadorDeBancos(BANCOS) }).convertidas).creditos;
    expect(segunda[0].chave).toBe(primeira[0].chave);
    expect(await gravarCreditosDeFicha(segunda, FICHAS, true)).toEqual({ gravados: 0, repetidos: 1, semFicha: [] });
    expect(sb.gravados).toHaveLength(1);
    expect(sb.gravados[0]).toMatchObject({ tipo: 'credito', ficha_destino_id: 5, valor: 7500 }); // Edgar Ribeiro = 5º da lista
  });
});
