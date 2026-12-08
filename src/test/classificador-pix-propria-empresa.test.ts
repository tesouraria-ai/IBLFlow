import { describe, it, expect } from 'vitest';
import { classificarMovimento, LIMITE_PIX_PROPRIA_EMPRESA } from '@/lib/classificador';

const RECEITA_PIX = { classificacao: 'RECEITAS', planoContas: 'Pix' };
const TRANSFERENCIA = { classificacao: 'REPASSES ( C )', planoContas: 'Transferencias bancarias entre filiais' };
const CAPANEMA = 'CAPANEMA / 32441-8'; // conta da ML NET

const entrada = (historico: string, valor: number, conta = CAPANEMA) =>
  classificarMovimento(historico, 'ENTRADA', conta, valor);

describe('Pix da própria empresa da conta (ML NET na conta Capanema)', () => {
  it('limite nomeado: R$ 500,00, com o histórico da conta Capanema no comentário', () => {
    expect(LIMITE_PIX_PROPRIA_EMPRESA).toBe(500);
  });

  it('Pix de cliente da própria empresa, abaixo de R$ 500 → RECEITAS · Pix', () => {
    expect(entrada('PIX RECEBIDO REM: M L NET SERV DE TELEC', 104.17)).toMatchObject(RECEITA_PIX);
  });

  it('mesmo texto de R$ 2.500 → transferência entre filiais', () => {
    expect(entrada('PIX RECEBIDO REM: M L NET SERV DE TELEC', 2500)).toMatchObject(TRANSFERENCIA);
  });

  it('exatamente R$ 500,00 já é transferência; R$ 499,99 ainda é Pix', () => {
    expect(entrada('PIX RECEBIDO REM: M L NET SERV DE TELEC', 500)).toMatchObject(TRANSFERENCIA);
    expect(entrada('PIX RECEBIDO REM: M L NET SERV DE TELEC', 499.99)).toMatchObject(RECEITA_PIX);
  });

  it('TED de cliente continua Pix (não é Pix da própria empresa)', () => {
    expect(entrada('TED-TRANSF ELET DISPON 001 JOAO DA SILVA SANTOS', 1800)).toMatchObject(RECEITA_PIX);
  });

  it('a regra só vale para entrada: Pix da própria empresa na saída continua transferência', () => {
    const saida = classificarMovimento('PIX RECEBIDO REM: M L NET SERV DE TELEC', 'SAÍDA', CAPANEMA, 104.17);
    expect(saida).toMatchObject({ classificacao: 'REPASSES ( D )', planoContas: 'Transferencias bancarias entre filiais' });
  });
});

describe('Pix da própria empresa: empresas com Pix (ML NET) e demais (Cartão)', () => {
  const AC = '21754-9';       // conta AÇAILÂNDIA, RA
  const DOM = '29270-2';      // conta Dom Eliseu, VE
  it('RA, conta AÇAILÂNDIA, "PIX RECEBIDO REM: RA TELECOMUNICACOES L 03/11", R$ 99,08 → RECEITAS · Cartão', () => {
    expect(entrada('PIX RECEBIDO REM: RA TELECOMUNICACOES L 03/11', 99.08, AC)).toMatchObject({ classificacao: 'RECEITAS', planoContas: 'Cartão' });
  });
  it('VE, conta Dom Eliseu, "PIX RECEBIDO REM: V E SERVICOS DE TELEC 12/11", R$ 0,10 e R$ 99,08 → RECEITAS · Cartão', () => {
    expect(entrada('PIX RECEBIDO REM: V E SERVICOS DE TELEC 12/11', 0.10, DOM)).toMatchObject({ classificacao: 'RECEITAS', planoContas: 'Cartão' });
    expect(entrada('PIX RECEBIDO REM: V E SERVICOS DE TELEC 12/11', 99.08, DOM)).toMatchObject({ classificacao: 'RECEITAS', planoContas: 'Cartão' });
  });
  it('ML NET, Capanema, "PIX RECEBIDO REM: M L NET SERV DE TELEC", R$ 104,17 → RECEITAS · Pix', () => {
    expect(entrada('PIX RECEBIDO REM: M L NET SERV DE TELEC', 104.17, CAPANEMA)).toMatchObject(RECEITA_PIX);
  });
  it('RA própria, conta AÇAILÂNDIA, R$ 65.000 → transferência entre filiais (também na conta de cartão)', () => {
    expect(entrada('PIX RECEBIDO REM: RA TELECOMUNICACOES L 03/11', 65000, AC)).toMatchObject(TRANSFERENCIA);
  });
  it('ML NET, Capanema, R$ 2.500 → transferência entre filiais', () => {
    expect(entrada('PIX RECEBIDO REM: M L NET SERV DE TELEC', 2500, CAPANEMA)).toMatchObject(TRANSFERENCIA);
  });
});
