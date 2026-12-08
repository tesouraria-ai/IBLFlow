import { describe, expect, it } from 'vitest';
import { classificarMovimento } from '@/lib/classificador';

const c = (h: string, fluxo: 'ENTRADA' | 'SAÍDA', conta: string, valor?: number) => { const r = classificarMovimento(h, fluxo, conta, valor); return [r.classificacao, r.planoContas]; };
const ACAILANDIA = '21754-9';
const DOM_ELISEU = '29270-2';
const TRANSF = ['REPASSES ( C )', 'Transferencias bancarias entre filiais'];

describe('Importar Extratos: classificação automática (05/11/2026)', () => {
  it('TAR COMANDADA COBRANCA BX TIT PELO BENEFICIARIO00000506 de saída é tarifa bancária', () => {
    expect(c('TAR COMANDADA COBRANCA BX TIT PELO BENEFICIARIO00000506 - SAÍDA', 'SAÍDA', ACAILANDIA)).toEqual(['DESPESAS FINANCEIRAS', 'Tarifas Bancárias']);
    expect(c('TAR. COMANDADA COBRANÇA BX TIT PELO BENEFICIARIO00000506', 'SAÍDA', ACAILANDIA)).toEqual(['DESPESAS FINANCEIRAS', 'Tarifas Bancárias']);
    expect(c('TAR COMANDADA COBRANCA BX TIT PELO BENEFICIARIO00000506', 'ENTRADA', ACAILANDIA)).toEqual(['', '']);
  });
  it('TRANSF.EXCEDENTE em qualquer conta → REPASSES ( C ) / transferência entre filiais', () => {
    expect(c('TRANSF.EXCEDENTEGARANTIA 02365 00438146', 'ENTRADA', ACAILANDIA)).toEqual(TRANSF);
    expect(c('TRANSF.EXCEDENTEGARANTIA 02365 00438146', 'ENTRADA', DOM_ELISEU)).toEqual(TRANSF);
  });
  it('PIX da V E SERVICOS / VE SERVICOS → RECEITAS / Cartão, em qualquer conta', () => {
    expect(c('PIX RECEBIDO REM: V E SERVICOS DE TELEC 04/11', 'ENTRADA', DOM_ELISEU)).toEqual(['RECEITAS', 'Cartão']);
    expect(c('PIX REM: VE SERVICOS DE TELECOMUNICACOES', 'ENTRADA', ACAILANDIA)).toEqual(['RECEITAS', 'Cartão']);
  });
  it('PIX da RA TELECOMUNICACOES na conta da própria RA (abaixo de R$ 500): Cartão; em outra empresa segue as demais regras; nunca REPASSES', () => {
    expect(c('PIX RECEBIDO REM: RA TELECOMUNICACOES LTDA 04/11', 'ENTRADA', ACAILANDIA, 99.08)).toEqual(['RECEITAS', 'Cartão']);
    expect(c('PIX REM: RA TELECOMUNICACOES LTDA', 'ENTRADA', 'SANTA INÊS / 23280-7', 50)).toEqual(['RECEITAS', 'Cartão']);
    expect(c('PIX RECEBIDO REM: RA TELECOMUNICACOES LTDA 04/11', 'ENTRADA', DOM_ELISEU)).toEqual(['RECEITAS', 'Pix']);
  });
  it('bloqueio intercompany só para TED/TRANSF; demais casos com empresa do grupo não ficam sem classificação', () => {
    expect(c('TED RECEBIDA NOVA FIBRA LTDA', 'ENTRADA', DOM_ELISEU)).toEqual(TRANSF);
    expect(c('PIX RECEBIDO REM: M2 TELECOMUNICACOES', 'ENTRADA', DOM_ELISEU)).toEqual(['RECEITAS', 'Pix']);
    expect(c('DEP DINHEIRO ML NET', 'ENTRADA', DOM_ELISEU)).toEqual(['RECEITAS', 'Depósitos']);
  });
  it('ELO, VISA, MASTER, CIELO e HIPERCARD só como palavra inteira; "PELO BENEFICIARIO" não é Cartão', () => {
    expect(c('TAR COMANDADA COBRANCA PELO BENEFICIARIO', 'SAÍDA', ACAILANDIA)[1]).not.toBe('Cartão');
    expect(c('TAR COMANDADA COBRANCA PELO BENEFICIARIO', 'ENTRADA', ACAILANDIA)[1]).not.toBe('Cartão');
    expect(c('VENDA ELO DEBITO 0001', 'ENTRADA', ACAILANDIA)).toEqual(['RECEITAS', 'Cartão']);
    expect(c('CRED HIPERCARD 123', 'ENTRADA', ACAILANDIA)).toEqual(['RECEITAS', 'Cartão']);
    expect(c('LIQ. CIELO 999', 'ENTRADA', ACAILANDIA)).toEqual(['RECEITAS', 'Cartão']);
    expect(c('PIX QR CODE DINAMICO 1718544', 'ENTRADA', ACAILANDIA)).toEqual(['RECEITAS', 'Cartão']);
  });
  it('TRANSF.MMA.TITULARIDADE e TRANSF CC PARA CC: entrada C, saída D', () => {
    expect(c('TRANSF.MMA.TITULARIDADE* RA TELECOMUNICACOES LTDA.', 'ENTRADA', ACAILANDIA)).toEqual(TRANSF);
    expect(c('TRANSF.MMA.TITULARIDADE* RA TELECOMUNICACOES LTDA.', 'SAÍDA', ACAILANDIA)).toEqual(['REPASSES ( D )', 'Transferencias bancarias entre filiais']);
    expect(c('TRANSF CC PARA CC NOVA FIBRA LTDA.', 'ENTRADA', ACAILANDIA)).toEqual(TRANSF);
    expect(c('TRANSF CC PARA CC NOVA FIBRA LTDA.', 'SAÍDA', ACAILANDIA)).toEqual(['REPASSES ( D )', 'Transferencias bancarias entre filiais']);
    expect(c('TRANSF CC PARA CC PJ RA TELECOMUNICACOES LTDA SALDO CARTÃO VISA 04/11', 'ENTRADA', ACAILANDIA)).toEqual(TRANSF);
  });
  it('demais regras continuam iguais', () => {
    expect(c('TARIFA PACOTE SERVICOS', 'SAÍDA', ACAILANDIA)).toEqual(['DESPESAS FINANCEIRAS', 'Tarifas Bancárias']);
    expect(c('PIX RECEBIDO REM: FULANO DE TAL 04/11', 'ENTRADA', ACAILANDIA)).toEqual(['RECEITAS', 'Pix']);
    expect(c('LIQUIDACAO DE COBRANCA', 'ENTRADA', ACAILANDIA)).toEqual(['RECEITAS', 'Retorno']);
    expect(c('PAGTO ELETRON COBRANCA 4103 CONNECTO', 'SAÍDA', ACAILANDIA)).toEqual(['', '']);
  });
});

describe('Ordem das regras de receita: Cartão antes de Pix', () => {
  it('PIX de adquirente/bandeira é Cartão; PIX de pessoa continua Pix', () => {
    expect(c('PIX RECEBIDO REM: CIELO IP S.A 04/11', 'ENTRADA', ACAILANDIA)).toEqual(['RECEITAS', 'Cartão']);
    expect(c('PIX RECEBIDO REM: Fulano', 'ENTRADA', ACAILANDIA)).toEqual(['RECEITAS', 'Pix']);
    expect(c('CRED PIX QR CODE DINAMIC', 'ENTRADA', ACAILANDIA)).toEqual(['RECEITAS', 'Cartão']);
    expect(c('PIX REM: HIPERCARD BANCO 05/11', 'ENTRADA', ACAILANDIA)).toEqual(['RECEITAS', 'Cartão']);
  });
  it('regras anteriores ao bloco de receitas não mudam (V E SERVICOS, repasses, tarifas, depósitos, retorno)', () => {
    expect(c('PIX RECEBIDO REM: V E SERVICOS DE TELEC 04/11', 'ENTRADA', DOM_ELISEU)).toEqual(['RECEITAS', 'Cartão']);
    expect(c('PIX REM: RA TELECOMUNICACOES LTDA', 'ENTRADA', DOM_ELISEU)).toEqual(['RECEITAS', 'Pix']);
    expect(c('TRANSF CC PARA CC NOVA FIBRA LTDA.', 'ENTRADA', ACAILANDIA)).toEqual(TRANSF);
    expect(c('TARIFA CIELO 04/11', 'SAÍDA', ACAILANDIA)).toEqual(['DESPESAS FINANCEIRAS', 'Tarifas Bancárias']);
    expect(c('DEP DINHEIRO ATM', 'ENTRADA', ACAILANDIA)).toEqual(['RECEITAS', 'Depósitos']);
    expect(c('LIQUIDACAO DE COBRANCA', 'ENTRADA', ACAILANDIA)).toEqual(['RECEITAS', 'Retorno']);
    expect(c('DEP CHEQUE 123', 'ENTRADA', ACAILANDIA)).toEqual(['RECEITAS', 'Pix']);
  });

  it('Cartão antes de Pix também nas regras V E SERVICOS e RA TELECOMUNICACOES; QR CODE em qualquer forma', () => {
    // PIX da RA com CIELO numa conta que não é de cartão: Cartão (antes virava Vendas Online)
    expect(c('PIX RECEBIDO REM: RA TELECOMUNICACOES LTDA CIELO 04/11', 'ENTRADA', DOM_ELISEU)).toEqual(['RECEITAS', 'Cartão']);
    expect(c('PIX RECEBIDO REM: RA TELECOMUNICACOES QR CODE', 'ENTRADA', DOM_ELISEU)).toEqual(['RECEITAS', 'Cartão']);
    expect(c('PIX RECEBIDO REM: V E SERVICOS DE TELEC VISA', 'ENTRADA', DOM_ELISEU)).toEqual(['RECEITAS', 'Cartão']);
    // QR CODE em qualquer forma
    for (const t of ['QR CODE 123', 'CRED QRCODE VENDA', 'RECEB QR-CODE 99', 'PIX RECEBIDO QR CODE']) expect(c(t, 'ENTRADA', ACAILANDIA)).toEqual(['RECEITAS', 'Cartão']);
    // Pix continua igual para os demais
    expect(c('PIX RECEBIDO REM: FULANO DE TAL 04/11', 'ENTRADA', DOM_ELISEU)).toEqual(['RECEITAS', 'Pix']);
    expect(c('PIX RECEBIDO REM: RA TELECOMUNICACOES LTDA 04/11', 'ENTRADA', DOM_ELISEU)).toEqual(['RECEITAS', 'Pix']);
    // Saída com QR CODE continua tarifa quando é tarifa
    expect(c('LIQUIDACAO QRCODE PIX', 'SAÍDA', ACAILANDIA)).toEqual(['DESPESAS FINANCEIRAS', 'Tarifas Bancárias']);
  });
});
