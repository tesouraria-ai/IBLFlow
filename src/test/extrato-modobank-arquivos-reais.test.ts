import { describe, it, expect } from 'vitest';
import { ehExtratoModobank, lerExtratoModobank } from '@/lib/extrato-modobank';
import { movimentosDoExtrato } from '@/lib/extrato-importacao';
import { separarDuplicadas } from '@/lib/extrato-duplicadas';
import { parseCsvText } from '@/lib/extrato-parser';

// Arquivos reais (MODOBANK, ML NET). Nomes de pagadores pessoas físicas trocados por PAGADOR A…G: valores, datas,
// transações, E2E e empresas são os do arquivo.
// Original (vírgula decimal, com BOM e CRLF):
const ARQUIVO_ORIGINAL = "﻿Descrição;Referência 1;Referência 2;Referência 3;Creditado;Debitado;Data;Valor;Saldo\r\nRecebimento Pix (CRÉDITO)  - Transação #9926548059;E10573521202611101224AuF7fC44pNf;9decf9323413647351c685c96aa5463c;'---;M L NET SERV. DE TELECOMUNICACOES LTDA;PAGADOR A;10/11/2026 09:24:21;134,64;241,29\r\nServiços DÉBITO - Transação #9926548065;'---;;D-9926548059;MODO PAGAMENTOS S.A.;M L NET SERV. DE TELECOMUNICACOES LTDA;10/11/2026 09:24:21;-0,20;241,09\r\nTransação Pix (DÉBITO)  - Transação #9927071781;E0825353920261111175708662f5885f;;'---;M L NET SERV. DE TELECOMUNICACOES LTDA;M L NET SERV. DE TELECOMUNICACOES LTDA;11/11/2026 14:57:09;-241,09;0,00\r\nRecebimento Pix (CRÉDITO)  - Transação #9927920597;E60701190202611161853DY5DLGF2776;f65e936ed31f997a82d3dc52c241b6a9;'---;M L NET SERV. DE TELECOMUNICACOES LTDA;PAGADOR B;16/11/2026 15:54:05;49,95;49,95\r\nServiços DÉBITO - Transação #9927920601;'---;;D-9927920597;MODO PAGAMENTOS S.A.;M L NET SERV. DE TELECOMUNICACOES LTDA;16/11/2026 15:54:06;-0,20;49,75\r\nRecebimento Pix (CRÉDITO)  - Transação #9928271584;E105735212026111812423jxF7m9k9s2;b0841a1dd888c4e7251aa8f3936d54cb;'---;M L NET SERV. DE TELECOMUNICACOES LTDA;PAGADOR C;18/11/2026 09:42:24;135,93;185,68\r\nServiços DÉBITO - Transação #9928271586;'---;;D-9928271584;MODO PAGAMENTOS S.A.;M L NET SERV. DE TELECOMUNICACOES LTDA;18/11/2026 09:42:24;-0,20;185,48\r\nRecebimento Pix (CRÉDITO)  - Transação #9928301088;E18236120202611181413s1993fc4432;2c1de1bedf090aad93f1d80320a15430;'---;M L NET SERV. DE TELECOMUNICACOES LTDA;PAGADOR D;18/11/2026 11:14:09;96,68;282,16\r\nServiços DÉBITO - Transação #9928301095;'---;;D-9928301088;MODO PAGAMENTOS S.A.;M L NET SERV. DE TELECOMUNICACOES LTDA;18/11/2026 11:14:09;-0,20;281,96\r\nRecebimento Pix (CRÉDITO)  - Transação #9929584936;E18236120202611251805s03e9a28d4d;f3d5b6fbca8d71f34e7a2f9ceda55875;'---;M L NET SERV. DE TELECOMUNICACOES LTDA;PAGADOR E;25/11/2026 15:05:26;49,95;331,91\r\nServiços DÉBITO - Transação #9929584937;'---;;D-9929584936;MODO PAGAMENTOS S.A.;M L NET SERV. DE TELECOMUNICACOES LTDA;25/11/2026 15:05:26;-0,20;331,71\r\nRecebimento Pix (CRÉDITO)  - Transação #9929614163;E082535392026112519352630520ab8f;0c13edf754171305e9ef73efa5a9831a;'---;M L NET SERV. DE TELECOMUNICACOES LTDA;PAGADOR F LTDA;25/11/2026 17:06:31;119,95;451,66\r\nServiços DÉBITO - Transação #9929614168;'---;;D-9929614163;MODO PAGAMENTOS S.A.;M L NET SERV. DE TELECOMUNICACOES LTDA;25/11/2026 17:06:31;-0,20;451,46\r\n";
// Salvo pelo Excel (ponto decimal, sem BOM, LF):
const ARQUIVO_EXCEL = "Descrição;Referência 1;Referência 2;Referência 3;Creditado;Debitado;Data;Valor;Saldo\nTransação Pix (DÉBITO)  - Transação #9924585164;E0825353920261103124305527f99686;;'---;M L NET SERV. DE TELECOMUNICACOES LTDA;M L NET SERV. DE TELECOMUNICACOES LTDA;03/11/2026 09:43:05;-177.99;0.00\nRecebimento Pix (CRÉDITO)  - Transação #9924945668;E228964312026110415418Wq6820db11;a6ba547a8862ddb6e0e1b6512f4cabbe;'---;M L NET SERV. DE TELECOMUNICACOES LTDA;PAGADOR G;04/11/2026 12:42:12;106.85;106.85\nServiços DÉBITO - Transação #9924945701;'---;;D-9924945668;MODO PAGAMENTOS S.A.;M L NET SERV. DE TELECOMUNICACOES LTDA;04/11/2026 12:42:17;-0.20;106.65\nRecebimento Pix (CRÉDITO)  - Transação #9926548059;E10573521202611101224AuF7fC44pNf;9decf9323413647351c685c96aa5463c;'---;M L NET SERV. DE TELECOMUNICACOES LTDA;PAGADOR A;10/11/2026 09:24:21;134.64;241.29\nServiços DÉBITO - Transação #9926548065;'---;;D-9926548059;MODO PAGAMENTOS S.A.;M L NET SERV. DE TELECOMUNICACOES LTDA;10/11/2026 09:24:21;-0.20;241.09";

// O mesmo texto, lido como Latin-1 (UTF-8 desfeito): "DescriÃ§Ã£o", "ServiÃ§os" etc.
const comoLatin1 = (t: string) => Array.from(new TextEncoder().encode(t), x => String.fromCharCode(x)).join('');
const DESTINO = { conta: 'MODOBANK MLNET', contaNumero: '', filial: '', empresa: 'ML NET' };
const soma = (xs: { valor: number }[]) => Math.round(xs.reduce((s, x) => s + x.valor, 0) * 100) / 100;

describe('arquivo original (vírgula decimal, BOM e CRLF)', () => {
  const r = lerExtratoModobank(ARQUIVO_ORIGINAL);
  const recebimentos = r.rows.filter(x => x.CLASSIFICACAO === 'RECEITAS').map(x => ({ valor: Number(x.valor) }));
  const tarifas = r.rows.filter(x => x.PLANO === 'Tarifas Bancárias').map(x => ({ valor: Number(x.valor) }));
  const transf = r.rows.filter(x => x.CLASSIFICACAO === 'REPASSES ( D )');

  it('detecta o formato mesmo com BOM e CRLF', () => {
    expect(ehExtratoModobank(ARQUIVO_ORIGINAL)).toBe(true);
    expect(r.rows).toHaveLength(13);
  });
  it('6 recebimentos Retorno = R$ 587,10', () => {
    expect(recebimentos).toHaveLength(6);
    expect(soma(recebimentos)).toBe(587.1);
  });
  it('6 tarifas de R$ 0,20 = R$ 1,20', () => {
    expect(tarifas).toHaveLength(6);
    expect(tarifas.every(t => t.valor === 0.2)).toBe(true);
    expect(soma(tarifas)).toBe(1.2);
  });
  it('1 transferência de R$ 241,09 em 11/11 (REPASSES ( D ))', () => {
    expect(transf).toHaveLength(1);
    expect(transf[0]).toMatchObject({ valor: '241.09', dataLancamento: '2026-11-11', fluxo: 'SAÍDA' });
  });
  it('conferência: saldo inicial R$ 106,65 + operações = saldo final R$ 451,46 (coluna Saldo)', () => {
    expect(r.conferencia).toMatchObject({ saldoInicial: 106.65, saldoFinal: 451.46, entradas: 587.1, saidas: 242.29, ok: true, diferenca: 0 });
  });
  it('sem avisos: todos os valores estão dentro do padrão', () => {
    expect(r.avisos).toEqual([]);
  });
});

describe('arquivo salvo pelo Excel (ponto decimal)', () => {
  const r = lerExtratoModobank(ARQUIVO_EXCEL);
  it('valores lidos com ponto decimal (106.85 é 106,85, não 10.685)', () => {
    expect(r.rows.map(x => Number(x.valor))).toEqual([177.99, 106.85, 0.2, 134.64, 0.2]);
    expect(r.rows.map(x => x.fluxo)).toEqual(['SAÍDA', 'ENTRADA', 'SAÍDA', 'ENTRADA', 'SAÍDA']);
  });
  it('a transferência de 03/11 e as tarifas são classificadas como no original', () => {
    expect(r.rows[0]).toMatchObject({ CLASSIFICACAO: 'REPASSES ( D )', dataLancamento: '2026-11-03' });
    expect(r.rows[2]!.PLANO).toBe('Tarifas Bancárias');
  });
  it('conferência de saldo fecha em R$ 241,09', () => {
    expect(r.conferencia).toMatchObject({ saldoInicial: 177.99, saldoFinal: 241.09, ok: true, diferenca: 0 });
  });
  it('cabeçalho corrompido pelo Excel (UTF-8 lido como Latin-1) também é reconhecido e lido igual', () => {
    const corrompido = comoLatin1(ARQUIVO_EXCEL);
    expect(corrompido).toContain('DescriÃ§Ã£o');
    expect(ehExtratoModobank(corrompido)).toBe(true);
    const rc = lerExtratoModobank(corrompido);
    expect(rc.rows.map(x => x.item)).toEqual(r.rows.map(x => x.item));
    expect(rc.rows.map(x => x.CLASSIFICACAO)).toEqual(r.rows.map(x => x.CLASSIFICACAO));
    expect(rc.conferencia).toMatchObject({ ok: true, saldoFinal: 241.09 });
  });
});

describe('reimportar e períodos sobrepostos', () => {
  it('o arquivo Excel sobrepõe o original em 10/11: as 2 linhas repetidas são duplicadas, 3 são novas', () => {
    const primeiro = movimentosDoExtrato(lerExtratoModobank(ARQUIVO_ORIGINAL).rows, DESTINO).movimentos;
    const existentes = primeiro.map(m => ({ ...m, banco: 'MODOBANK MLNET' }));
    const segundo = movimentosDoExtrato(lerExtratoModobank(ARQUIVO_EXCEL).rows, DESTINO).movimentos;
    const r = separarDuplicadas(segundo as any, existentes as any);
    expect(r.duplicadas).toHaveLength(2);
    expect(r.novas).toHaveLength(3);
  });
  it('reimportar o mesmo arquivo não cria nada', () => {
    const primeiro = movimentosDoExtrato(lerExtratoModobank(ARQUIVO_EXCEL).rows, DESTINO).movimentos;
    const existentes = primeiro.map(m => ({ ...m, banco: 'MODOBANK MLNET' }));
    const again = movimentosDoExtrato(lerExtratoModobank(ARQUIVO_EXCEL).rows, DESTINO).movimentos;
    const r = separarDuplicadas(again as any, existentes as any);
    expect(r.novas).toHaveLength(0);
    expect(r.duplicadas).toHaveLength(5);
  });
});

describe('trava de segurança: valores fora do padrão avisam, não bloqueiam', () => {
  it('recebimento acima de R$ 5.000 e tarifa diferente de R$ 0,20 geram aviso na prévia', () => {
    const texto = ARQUIVO_EXCEL.replace(/\n?$/, '\n') + 'Recebimento Pix (CRÉDITO)  - Transação #9900000001;E1;;;M L NET SERV. DE TELECOMUNICACOES LTDA;FULANO;12/11/2026 10:00:00;5500,00;5606,46\n'
      + 'Serviços DÉBITO - Transação #9900000002;;;;M L NET;MODO PAGAMENTOS S.A.;12/11/2026 10:01:00;-0,50;5605,96\n';
    const r = lerExtratoModobank(texto);
    expect(r.avisos).toHaveLength(2);
    expect(r.avisos![0]).toMatch(/R\$ 5\.500,00 \(Transação #9900000001\).*acima de R\$ 5\.000,00/);
    expect(r.avisos![1]).toMatch(/Tarifa de R\$ 0,50.*Transação #9900000002/);
    expect(r.rows).toHaveLength(7);
  });
});

describe('entrada pelo leitor de CSV geral', () => {
  it('parseCsvText reconhece os dois arquivos reais', () => {
    expect(parseCsvText(ARQUIVO_ORIGINAL).rows).toHaveLength(13);
    expect(parseCsvText(ARQUIVO_EXCEL).conta).toBe('MODOBANK MLNET');
  });
});
