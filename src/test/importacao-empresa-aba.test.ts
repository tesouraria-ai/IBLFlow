import { describe, it, expect } from 'vitest';
import type { XlsxSheetData } from '@/lib/xlsx-parser';
import { converterPlanilha, criarCasadorDeBancos, CAMPOS } from '@/lib/importacao-planilha';
import type { ContaBancaria } from '@/lib/types';

// Empresa da linha pelo nome da aba (aba "RA" sem coluna Grupo) e pela coluna Grupo (aba "DEMAIS").
const CAB = Object.values(CAMPOS);
const BANCOS: ContaBancaria[] = [
  { id: 1, nome: 'IMPERATRIZ / 40983-9', empresaNome: 'RA', filial: 'Filial - Imperatriz', saldoInicial: 0 } as ContaBancaria,
  { id: 2, nome: 'IMPERATRIZ / 5153-5', empresaNome: 'IBL NET', saldoInicial: 0 } as ContaBancaria,
  { id: 3, nome: 'Mercado Pago', empresaNome: 'RA', saldoInicial: 0 } as ContaBancaria,
  { id: 4, nome: 'Mercado Pago', empresaNome: 'IBL NET', saldoInicial: 0 } as ContaBancaria,
  // Regra automática (src/lib/regras-contas.ts): banco "MERCADO PAGO" → conta "Vendas Online" da empresa da linha.
  { id: 6, nome: 'Vendas Online', empresaNome: 'RA', saldoInicial: 0 } as ContaBancaria,
  { id: 7, nome: 'Vendas Online', empresaNome: 'IBL NET', saldoInicial: 0 } as ContaBancaria,
  // Contas da IBL NET a mais: sem a correção, o arquivo inteiro era tratado como IBL NET.
  { id: 5, nome: 'PARAGOMINAS / 14455-0', empresaNome: 'IBL NET', saldoInicial: 0 } as ContaBancaria,
];
const casar = criarCasadorDeBancos(BANCOS);

const linha = (banco: string, filial: string, grupo?: string) => {
  const l: (string | number)[] = ['10/09/2026', 'OUTRAS DESPESAS OPERACIONAIS', 'Energia', 'EQUATORIAL', 'Boleto', banco, '09/2026', filial, '100,00', '10/09/2026'];
  return grupo === undefined ? l : [...l, grupo];
};
function aba(nome: string, linhas: (string | number)[][], cabecalhos: string[]): XlsxSheetData {
  return { nome, cabecalhos, linhas: linhas.map((l, i) => ({ ...Object.fromEntries(cabecalhos.map((c, j) => [c, l[j] ?? ''])), __LINHA: i + 2 })) };
}

const abaRA = aba('RA', [
  linha('IMPERATRIZ / 40983', 'Filial - Imperatriz'),
  linha('MERCADO PAGO', 'Filial - Açailândia'),
], CAB);
const abaDemais = aba('DEMAIS', [
  linha('IMPERATRIZ / 5153-5', 'Filial - Imperatriz', 'IBL NET'),
  linha('PARAGOMINAS / 14455-0', 'Filial - Paragominas', 'IBL NET'),
  linha('PARAGOMINAS / 14455-0', 'Filial - Paragominas', 'IBL NET'),
], [...CAB, 'Grupo']);

const { convertidas } = converterPlanilha([abaRA, abaDemais], { lote: 'IMPORT-T', casarBanco: casar });
const daAba = (nome: string) => convertidas.filter(c => c.aba === nome);

describe('empresa da linha pela aba', () => {
  it('aba RA, banco "IMPERATRIZ / 40983" e filial Imperatriz → conta IMPERATRIZ / 40983-9 (RA)', () => {
    const l = daAba('RA')[0];
    expect(l.empresaLinha).toBe('RA');
    expect(l.pendencias).toEqual([]);
    expect(l.movimento.banco).toBe('IMPERATRIZ / 40983-9');
    expect(l.movimento.empresaNome).toBe('RA');
    expect(l.motivoPendencia ?? '').not.toContain('IBL NET');
  });

  it('aba RA, banco "MERCADO PAGO" → conta Vendas Online da RA (regra automática)', () => {
    const l = daAba('RA')[1];
    expect(l.pendencias).toEqual([]);
    expect(l.casamento).toBe('regra automática');
    expect(l.contaId).toBe(6);
    expect(l.movimento.banco).toBe('Vendas Online');
    expect(l.movimento.empresaNome).toBe('RA');
  });

  it('aba DEMAIS, banco "IMPERATRIZ / 5153-5" continua na IBL NET (coluna Grupo)', () => {
    const l = daAba('DEMAIS')[0];
    expect(l.empresaLinha).toBe('IBL NET');
    expect(l.pendencias).toEqual([]);
    expect(l.movimento.banco).toBe('IMPERATRIZ / 5153-5');
    expect(l.movimento.empresaNome).toBe('IBL NET');
  });

  it('MERCADO PAGO na aba DEMAIS com Grupo IBL NET vai para a Vendas Online da IBL NET', () => {
    const r = converterPlanilha([aba('DEMAIS', [linha('MERCADO PAGO', 'Filial - Imperatriz', 'IBL NET')], [...CAB, 'Grupo'])], { lote: 'IMPORT-T', casarBanco: casar });
    expect(r.convertidas[0].contaId).toBe(7);
    expect(r.convertidas[0].movimento.empresaNome).toBe('IBL NET');
    expect(r.convertidas[0].pendencias).toEqual([]);
  });
});
