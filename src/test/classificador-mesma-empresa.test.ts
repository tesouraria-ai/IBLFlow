import { describe, expect, it } from 'vitest';
import { classificarMovimento, ehRazaoSocial, empresaDaContraparte } from '@/lib/classificador';
import { parseCsvText } from '@/lib/extrato-parser';
import { movimentosDoExtrato } from '@/lib/extrato-importacao';

const c = (h: string, fluxo: 'ENTRADA' | 'SAÍDA', conta: string, valor?: number) => { const r = classificarMovimento(h, fluxo, conta, valor); return [r.classificacao, r.planoContas]; };
const TRANSF_C = ['REPASSES ( C )', 'Transferencias bancarias entre filiais'];
const TRANSF_D = ['REPASSES ( D )', 'Transferencias bancarias entre filiais'];
const NORTE = 'NORTE EDITORIAL / 356-5';   // RA (titular no banco: NORTE EDITORIAL)
const ACAILANDIA = '21754-9';              // RA, conta de cartão
const DOM_ELISEU = '29270-2';              // VE
const AUGUSTO = '26809-7';                 // LA

describe('PIX da própria empresa: transferência entre contas da mesma empresa (nome truncado pelo banco)', () => {
  it('caso relatado: "PIX RECEBIDO REM: RA TELECOMUNICACOES L 09/11" na NORTE EDITORIAL / 356-5 (RA) → REPASSES ( C )', () => {
    expect(c('PIX RECEBIDO REM: RA TELECOMUNICACOES L 09/11', 'ENTRADA', NORTE)).toEqual(TRANSF_C);
    expect(c('PIX RECEBIDO REM: RA TELECOMUNICACOES L 09/11', 'ENTRADA', '356-5')).toEqual(TRANSF_C);
    // titular da conta no banco (NORTE EDITORIAL) também é a RA
    expect(c('PIX RECEBIDO REM: NORTE EDITORIAL LTDA 09/11', 'ENTRADA', NORTE)).toEqual(TRANSF_C);
  });

  it('extrato da conta 356-5: identificada como NORTE EDITORIAL / 356-5, RA, Filial - Açailândia; a linha vira transferência', () => {
    const r = parseCsvText(['Extrato de: Agência: 1234 | Conta: 356-5', 'Data da operação: 10/11/2026', 'Data;Lançamento;Dcto.;Crédito (R$);Débito (R$);Saldo (R$)',
      '09/11/2026;PIX RECEBIDO REM: RA TELECOMUNICACOES L 09/11;1234567;71.163,32;;',
      '09/11/2026;PIX RECEBIDO REM: CLIENTE FULANO DE TAL 09/11;45-6;150,00;;'].join('\n'));
    expect([r.conta, r.contaNumero, r.empresa, r.filial]).toEqual(['NORTE EDITORIAL / 356-5', '356-5', 'RA', 'Filial - Açailândia']);
    const { movimentos } = movimentosDoExtrato(r.rows, { conta: r.conta!, contaNumero: r.contaNumero!, filial: r.filial!, empresa: r.empresa! });
    expect(movimentos.map(m => [m.valor, m.formaPagamento, m.classificacao, m.planoContas])).toEqual([
      [71163.32, 'ENTRADA', 'REPASSES ( C )', 'Transferencias bancarias entre filiais'],
      [150, 'ENTRADA', 'RECEITAS', 'Pix'],
    ]);
  });

  it('PIX enviado da RA para outra empresa do grupo: como hoje (sem classificação); para a própria RA: REPASSES ( D )', () => {
    expect(c('PIX ENVIADO DES: M2 TELECOMUNICACOES LT 09/11', 'SAÍDA', NORTE)).toEqual(['', '']);
    expect(c('PIX ENVIADO DES: LA TELECOM LTDA 09/11', 'SAÍDA', NORTE)).toEqual(['', '']);
    expect(c('PIX ENVIADO DES: RA TELECOMUNICACOES L 09/11', 'SAÍDA', NORTE)).toEqual(TRANSF_D);
  });

  it('PIX recebido de cliente comum continua Pix; regras de antes não mudam', () => {
    expect(c('PIX RECEBIDO REM: FULANO DE TAL 09/11', 'ENTRADA', NORTE)).toEqual(['RECEITAS', 'Pix']);
    expect(c('PIX RECEBIDO REM: RA TELECOMUNICACOES LTDA 04/11', 'ENTRADA', ACAILANDIA, 99.08)).toEqual(['RECEITAS', 'Cartão']); // RA na conta da RA, abaixo de R$ 500
    expect(c('PIX RECEBIDO REM: RA TELECOMUNICACOES L 04/11', 'ENTRADA', ACAILANDIA, 99.08)).toEqual(['RECEITAS', 'Cartão']);
    expect(c('PIX RECEBIDO REM: RA TELECOMUNICACOES LTDA 04/11', 'ENTRADA', DOM_ELISEU)).toEqual(['RECEITAS', 'Pix']); // outra empresa: demais regras
    expect(c('PIX RECEBIDO REM: V E SERVICOS DE TELEC 04/11', 'ENTRADA', DOM_ELISEU)).toEqual(['RECEITAS', 'Cartão']);         // regra da VE mantida
    expect(c('PIX RECEBIDO REM: M2 TELECOMUNICACOES', 'ENTRADA', DOM_ELISEU)).toEqual(['RECEITAS', 'Pix']);
    expect(c('PIX RECEBIDO REM: LA TELECOM LTDA 04/11', 'ENTRADA', AUGUSTO)).toEqual(TRANSF_C);                                // mesma empresa (LA)
  });

  it('nome truncado: começo da razão social com tamanho mínimo; nomes parecidos não confundem', () => {
    expect(ehRazaoSocial('RA TELECOMUNICACOES L', 'RA TELECOMUNICACOES')).toBe(true);
    expect(ehRazaoSocial('RA TELECOMUNICACOES LTDA', 'RA TELECOMUNICACOES')).toBe(true);
    expect(ehRazaoSocial('RA TELECOMUNICACOE', 'RA TELECOMUNICACOES')).toBe(true);
    expect(ehRazaoSocial('RA TELE', 'RA TELECOMUNICACOES')).toBe(false);      // curto demais
    expect(ehRazaoSocial('RA TECNOLOGIA LTDA', 'RA TELECOMUNICACOES')).toBe(false);
    expect(ehRazaoSocial('RAFAEL TELES', 'RA TELECOMUNICACOES')).toBe(false);
    expect(empresaDaContraparte('PIX RECEBIDO REM: RA TÉLÉCOMUNICAÇÕES L 09/11'.normalize('NFD').replace(/[̀-ͯ]/g, ''))).toBe('RA');
    expect(empresaDaContraparte('PIX RECEBIDO REM: RA TELE 09/11')).toBeUndefined();
    expect(c('PIX RECEBIDO REM: RA TELE 09/11', 'ENTRADA', NORTE)).toEqual(['RECEITAS', 'Pix']);
  });
});
