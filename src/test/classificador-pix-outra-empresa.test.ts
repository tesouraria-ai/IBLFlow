import { describe, it, expect } from 'vitest';
import { classificarMovimento } from '@/lib/classificador';

const TRANSF_C = { classificacao: 'REPASSES ( C )', planoContas: 'Transferencias bancarias entre filiais' };
const PIX = { classificacao: 'RECEITAS', planoContas: 'Pix' };
const CARTAO = { classificacao: 'RECEITAS', planoContas: 'Cartão' };
const c = (h: string, valor: number, conta: string) => { const r = classificarMovimento(h, 'ENTRADA', conta, valor); return [r.classificacao, r.planoContas]; };

const PARAGOMINAS = '14455-0'; // IBL NET
const ACAILANDIA = '21754-9';  // RA
const H3 = '37212-9';
const DOM_ELISEU = '29270-2';  // VE

describe('Pix de OUTRA empresa do grupo a partir do limite → transferência entre filiais', () => {
  it('IBL, Paragominas: "V. E. SERVICOS DE TEL" R$ 50.000 → transferência (antes da regra da VE)', () => {
    expect(c('PIX RECEBIDO REM: V. E. SERVICOS DE TEL 16/11', 50000, PARAGOMINAS)).toEqual([TRANSF_C.classificacao, TRANSF_C.planoContas]);
  });
  it('IBL: "RA TELECOMUNICACOES L" R$ 49.000 → transferência', () => {
    expect(c('PIX RECEBIDO REM: RA TELECOMUNICACOES L 24/11', 49000, PARAGOMINAS)).toEqual([TRANSF_C.classificacao, TRANSF_C.planoContas]);
  });
  it('IBL: "ATALAIA FIBRA LTDA" R$ 25.000 → transferência', () => {
    expect(c('PIX RECEBIDO REM: ATALAIA FIBRA LTDA 16/11', 25000, PARAGOMINAS)).toEqual([TRANSF_C.classificacao, TRANSF_C.planoContas]);
  });
  it('RA, Açailândia: "IBL - BANDA LARGA INT" R$ 11.084,63 → transferência', () => {
    expect(c('PIX RECEBIDO REM: IBL - BANDA LARGA INT 23/11', 11084.63, ACAILANDIA)).toEqual([TRANSF_C.classificacao, TRANSF_C.planoContas]);
  });
  it('H3: "ATALAIA FIBRA LTDA" R$ 8.000 → transferência', () => {
    expect(c('PIX RECEBIDO REM: ATALAIA FIBRA LTDA 24/11', 8000, H3)).toEqual([TRANSF_C.classificacao, TRANSF_C.planoContas]);
  });
  it('abreviações: "M2 SERVICOS DE TELECO", "LA TELECOMUNICACOES L" e "M L NET SERV. DE TELE" também contam', () => {
    expect(c('PIX RECEBIDO REM: M2 SERVICOS DE TELECO 10/11', 25000, ACAILANDIA)).toEqual(['REPASSES ( C )', 'Transferencias bancarias entre filiais']);
    expect(c('PIX RECEBIDO REM: LA TELECOMUNICACOES L 10/11', 25000, ACAILANDIA)).toEqual(['REPASSES ( C )', 'Transferencias bancarias entre filiais']);
    expect(c('PIX RECEBIDO REM: M L NET SERV. DE TELE 10/11', 25000, ACAILANDIA)).toEqual(['REPASSES ( C )', 'Transferencias bancarias entre filiais']);
  });
});

describe('abaixo do limite e clientes: mantém a regra atual', () => {
  it('M2 no DOM ELISEU, R$ 99 → continua como hoje (Pix)', () => {
    expect(c('PIX RECEBIDO REM: M2 TELECOMUNICACOES', 99, DOM_ELISEU)).toEqual([PIX.classificacao, PIX.planoContas]);
  });
  it('VE abaixo do limite segue Cartão (regra da V E SERVICOS)', () => {
    expect(c('PIX RECEBIDO REM: V E SERVICOS DE TELEC 12/11', 99.08, DOM_ELISEU)).toEqual([CARTAO.classificacao, CARTAO.planoContas]);
  });
  it('cliente qualquer R$ 25.000 → Pix', () => {
    expect(c('PIX RECEBIDO REM: JOAO DA SILVA 16/11', 25000, ACAILANDIA)).toEqual([PIX.classificacao, PIX.planoContas]);
  });
});
