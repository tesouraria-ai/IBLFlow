import { describe, expect, it } from 'vitest';
import type { LinhaPdf } from '@/lib/extrato-parser';
import { resultadoDasLinhasPdf } from '@/lib/extrato-parser';
import { cabecalhoMercadoPago, classificarMercadoPago, ehExtratoMercadoPago, resultadoMercadoPago } from '@/lib/extrato-mercado-pago';
import { movimentosDoExtrato } from '@/lib/extrato-importacao';
import { separarDuplicadas } from '@/lib/extrato-duplicadas';

// Linhas sintéticas (nomes fictícios) no layout do extrato do Mercado Pago: cabeçalho, tabela, âncoras e descrições.
const L = (texto: string, y: number, pagina = 1): LinhaPdf => ({ texto, y, pagina });
const CABECALHO = (titular = 'TITULAR TESTE LTDA.'): LinhaPdf[] => [
  L('EXTRATO DE CONTA', 800), L('DETALHE DOS MOVIMENTOS', 790), L(titular, 770),
  L('CPF/CNPJ: 11122233000144 Agência: 1 Conta: 12345678901', 760), L('Periodo: De 01-11-2026 al 23-11-2026', 750),
  L('Saldo inicial: R$ 1.000,00', 740), L('Saldo final: R$ 1.080,00', 730), L('Entradas: R$ 200,00', 720), L('Saidas: R$ -120,00', 710),
];
const TABELA = (y: number, pagina = 1): LinhaPdf => L('Data Descrição ID da operação Valor Saldo', y, pagina);
const ANCORA = (data: string, id: string, valor: string, saldo: string, y: number, pagina = 1): LinhaPdf => L(`${data} ${id} R$ ${valor} R$ ${saldo}`, y, pagina);
const RODAPE = (pagina: number, y: number): LinhaPdf[] => [L(`${pagina}/2`, y, pagina), L('Mercado Pago Instituição de Pagamento', y - 5, pagina)];

describe('Mercado Pago · detecção e cabeçalho', () => {
  it('detecta o layout do Mercado Pago e não confunde com um extrato genérico', () => {
    expect(ehExtratoMercadoPago(CABECALHO().concat([TABELA(700), RODAPE(1, 50)[1]!]))).toBe(true);
    expect(ehExtratoMercadoPago('EXTRATO\nData Histórico Crédito Débito Saldo\nBANCO TESTE S.A.')).toBe(false);
  });

  it('lê titular, CPF/CNPJ, conta, período e saldos do cabeçalho', () => {
    const c = cabecalhoMercadoPago(CABECALHO());
    expect(c).toMatchObject({ titular: 'TITULAR TESTE LTDA.', cpfCnpj: '11122233000144', conta: '12345678901', periodoInicio: '2026-11-01', periodoFim: '2026-11-23', saldoInicial: 1000, saldoFinal: 1080, entradas: 200, saidas: -120 });
  });
});

describe('Mercado Pago · montagem dos movimentos', () => {
  it('descrição de 4 linhas, metade acima e metade abaixo da âncora, vai toda para a mesma operação (linhas medidas: operações a 23 pt ou mais)', () => {
    const linhas = [
      ...CABECALHO(), TABELA(700),
      L('Pix enviado para', 690), L('Pessoa Ficticia', 685), ANCORA('05-11-2026', '11122233344', '-50,00', '950,00', 680), L('Cancelamento de Pix', 675), L('Banco Teste', 670),
      L('Recebimento Ficticio', 640), ANCORA('06-11-2026', '22233344455', '200,00', '1.150,00', 635),
      ...RODAPE(1, 40),
    ];
    const r = resultadoMercadoPago(linhas);
    expect(r.rows).toEqual([
      expect.objectContaining({ DATA: '2026-11-05', LANCAMENTO: 'Pix enviado para Pessoa Ficticia Cancelamento de Pix Banco Teste', VALOR: '-50,00', FLUXO: 'SAÍDA', SALDO: '950', DCTO: '11122233344' }),
      expect.objectContaining({ DATA: '2026-11-06', LANCAMENTO: 'Recebimento Ficticio', VALOR: '200,00', FLUXO: 'ENTRADA', SALDO: '1150', DCTO: '22233344455' }),
    ]);
    for (const row of r.rows) expect(row.LANCAMENTO).not.toMatch(/R\$|\b\d{11,12}\b|\d{2}-\d{2}-\d{4}/);
    expect(r.conferirDescricao).toEqual([]);
  });
  it('quebra de página: descrição que começa no fim de uma página e segue no topo da seguinte fica com a sua operação', () => {
    const linhas = [
      ...CABECALHO(), TABELA(700),
      L('Pix enviado para', 690), L('Pessoa Ficticia', 685), ANCORA('05-11-2026', '11122233344', '-50,00', '950,00', 680), L('Banco Teste', 675),
      ...RODAPE(1, 40),
      TABELA(790, 2), L('Recebimento Ficticio', 780, 2), ANCORA('06-11-2026', '22233344455', '200,00', '1.150,00', 770, 2),
      ...RODAPE(2, 40).map(l => ({ ...l, pagina: 2 })),
    ];
    const r = resultadoMercadoPago(linhas);
    expect(r.rows.map(x => [x.DCTO, x.LANCAMENTO])).toEqual([
      ['11122233344', 'Pix enviado para Pessoa Ficticia Banco Teste'],
      ['22233344455', 'Recebimento Ficticio'],
    ]);
  });

  it('saldo e totais: entradas e saídas lidas batem com o cabeçalho; saldo inicial + entradas + saídas = saldo final', () => {
    const linhas = [...CABECALHO(), TABELA(700), L('Liberação de dinheiro', 690), ANCORA('05-11-2026', '11122233344', '200,00', '1.200,00', 680),
      L('Pix enviado para', 640), L('Pessoa Ficticia', 635), ANCORA('06-11-2026', '22233344455', '-120,00', '1.080,00', 630)];
    const r = resultadoMercadoPago(linhas);
    expect(r.conferencia).toMatchObject({ saldoInicial: 1000, entradas: 200, saidas: -120, saldoFinal: 1080, diferenca: 0, diferencaEntradas: 0, diferencaSaidas: 0, ok: true, lidas: { quantidade: 2, entradas: 200, saidas: -120 } });
    expect(r.saldoAnterior).toBe(1000);
    expect(r.dataOperacao).toBe('2026-11-23');
    const trocado = resultadoMercadoPago(linhas.map(l => (l.texto.startsWith('Saldo final') ? L('Saldo final: R$ 1.090,00', l.y) : l)));
    expect(trocado.conferencia).toMatchObject({ diferenca: -10, ok: false });
  });
  it('o leitor de PDF usa o layout do Mercado Pago quando detecta, e os demais seguem o genérico', () => {
    const r = resultadoDasLinhasPdf([...CABECALHO('RA TELECOMUNICACOES LTDA.'), TABELA(700), L('Liberação de dinheiro', 690), ANCORA('05-11-2026', '11122233344', '50,00', '1.050,00', 680), ...RODAPE(1, 40)]);
    expect(r.rows[0]).toMatchObject({ LAYOUT: 'MERCADO PAGO', DCTO: '11122233344' });
    expect(r.empresa).toBe('RA');
    expect(r.conta).toBe('Vendas Online');
    expect(r.filial).toBe('Filial - Açailândia');
  });

  it('titular que não é de nenhuma empresa conhecida: sem conta nem empresa (escolhe-se como hoje)', () => {
    const r = resultadoDasLinhasPdf([...CABECALHO('EMPRESA DESCONHECIDA LTDA.'), TABELA(700), ANCORA('05-11-2026', '11122233344', '50,00', '1.050,00', 680)]);
    expect(r.empresa).toBeUndefined();
    expect(r.conta).toBeUndefined();
    expect(r.rows).toHaveLength(1);
  });
});

describe('Mercado Pago · classificação (item 4)', () => {
  it('saída para empresa do grupo (letras separadas) → REPASSES ( D ); Pix a pessoa e cancelamento → Estornos', () => {
    expect(classificarMercadoPago('Pix enviado I B L Banda Larga', 'SAÍDA')).toMatchObject({ classificacao: 'REPASSES ( D )', planoContas: 'Transferencias bancarias entre filiais' });
    expect(classificarMercadoPago('Pix enviado para Pessoa Ficticia', 'SAÍDA')).toMatchObject({ classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Estornos' });
    expect(classificarMercadoPago('Cancelamento de Pix recebido', 'SAÍDA')).toMatchObject({ classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Estornos' });
    // palavra que contém "IBL" dentro de outra palavra não é a empresa
    expect(classificarMercadoPago('Pagamento BIBLIOTECA Ficticia', 'SAÍDA')).toMatchObject({ planoContas: 'Estornos' });
  });

  it('entradas: liberação de dinheiro, reembolso de transferência enviada e devolução de Pix enviado → RECEITAS / Vendas Online', () => {
    expect(classificarMercadoPago('Liberação de dinheiro', 'ENTRADA')).toEqual({ classificacao: 'RECEITAS', planoContas: 'Vendas Online', centroCusto: '' });
    expect(classificarMercadoPago('Reembolso de transferência enviada Ficticia', 'ENTRADA')).toEqual({ classificacao: 'RECEITAS', planoContas: 'Vendas Online', centroCusto: '' });
    expect(classificarMercadoPago('Devolução de Pix enviado Ficticia', 'ENTRADA')).toEqual({ classificacao: 'RECEITAS', planoContas: 'Vendas Online', centroCusto: '' });
  });

  it('reembolso de pagamento continua sem classificação (o analista confere)', () => {
    expect(classificarMercadoPago('Reembolso de pagamento', 'ENTRADA')).toEqual({ classificacao: '', planoContas: '', centroCusto: '' });
  });

  it('a importação aplica essa classificação às linhas do Mercado Pago (e não à regra geral)', () => {
    const rows = [{ DATA: '2026-11-05', LANCAMENTO: 'Pix enviado I B L Banda Larga', VALOR: '-50,00', FLUXO: 'SAÍDA', DCTO: '1', LAYOUT: 'MERCADO PAGO' }];
    const [m] = movimentosDoExtrato(rows, { conta: 'Vendas Online', contaNumero: '', filial: 'Filial - Açailândia', empresa: 'RA' }).movimentos;
    expect(m).toMatchObject({ classificacao: 'REPASSES ( D )', planoContas: 'Transferencias bancarias entre filiais', valor: 50, formaPagamento: 'SAÍDA' });
  });
});

describe('Mercado Pago · duplicidade (DCTO + sentido + valor)', () => {
  const pixEnviado = { DATA: '2026-11-05', LANCAMENTO: 'Pix enviado para Pessoa Ficticia', VALOR: '-50,00', FLUXO: 'SAÍDA', DCTO: '99887766551', LAYOUT: 'MERCADO PAGO' };
  const devolucao = { DATA: '2026-11-05', LANCAMENTO: 'Devolução de Pix enviado Pessoa Ficticia', VALOR: '50,00', FLUXO: 'ENTRADA', DCTO: '99887766551', LAYOUT: 'MERCADO PAGO' };
  const opcoes = { conta: 'Vendas Online', contaNumero: '', filial: 'Filial - Açailândia', empresa: 'RA' };

  it('Pix enviado e a devolução dele, com o mesmo ID: as duas são importadas (nenhuma descartada)', () => {
    const { movimentos } = movimentosDoExtrato([pixEnviado, devolucao], opcoes);
    const { novas, duplicadas } = separarDuplicadas(movimentos, []);
    expect(novas).toHaveLength(2);
    expect(duplicadas).toHaveLength(0);
  });

  it('já gravado o Pix enviado: a devolução (sentido diferente) entra; o Pix repetido é a duplicata', () => {
    const [pix] = movimentosDoExtrato([pixEnviado], opcoes).movimentos;
    const [dev] = movimentosDoExtrato([devolucao], opcoes).movimentos;
    const gravado = { ...pix!, id: 'gravado-1', documentoBanco: { documento: '99887766551' } } as any;
    const { novas, duplicadas } = separarDuplicadas([pix!, dev!], [gravado]);
    expect(novas.map(m => m.valor)).toEqual([50]);
    expect(duplicadas.map(d => d.valor)).toEqual([50]);
  });
});

// ---- Layout medido: âncora na linha da data, quebra de página, 1/2/4 linhas, conferência e arquivo de 703 operações ----
const brl = (n: number) => {
  const [i, d] = Math.abs(n).toFixed(2).split('.') as [string, string];
  return `${n < 0 ? '-' : ''}${i.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${d}`;
};
const CABECALHO_VALORES = (titular: string, ini: number, ent: number, sai: number, fin: number): LinhaPdf[] => [
  L('EXTRATO DE CONTA', 800), L('DETALHE DOS MOVIMENTOS', 790), L(titular, 770),
  L('CPF/CNPJ: 11122233000144 Agência: 1 Conta: 12345678901', 760), L('Periodo: De 01-09-2026 al 30-09-2026', 750),
  L(`Saldo inicial: R$ ${brl(ini)}`, 740), L(`Saldo final: R$ ${brl(fin)}`, 730), L(`Entradas: R$ ${brl(ent)}`, 720), L(`Saidas: R$ ${brl(sai)}`, 710),
];

describe('Mercado Pago · âncora na linha da data, quebra de página e conferência (layout medido)', () => {
  it('descrição na mesma linha da data: a operação não se perde, e a descrição fica com ela (sem a data, o ID nem o R$)', () => {
    const linhas = [...CABECALHO(), TABELA(700), L('03-11-2026 Pix recebido ANA B S LOPES 186450135509 R$ 49,95 R$ 1.100,00', 680), L('Pix enviado para', 640), ANCORA('04-11-2026', '11122233344', '-20,00', '1.080,00', 635)];
    const r = resultadoMercadoPago(linhas);
    expect(r.rows.map(x => [x.DATA, x.DCTO, x.VALOR, x.LANCAMENTO])).toEqual([
      ['2026-11-03', '186450135509', '49,95', 'Pix recebido ANA B S LOPES'],
      ['2026-11-04', '11122233344', '-20,00', 'Pix enviado para'],
    ]);
  });

  it('nome partido entre o pé de uma página e o topo da seguinte: volta para a operação da âncora (que tem parte do nome)', () => {
    const linhas = [
      ...CABECALHO(), TABELA(700),
      L('Pix enviado para', 690), ANCORA('05-11-2026', '11122233344', '-50,00', '950,00', 680),
      L('Cancelamento de Pix / recebido MARIA EMILIA', 60), ...RODAPE(1, 40),
      TABELA(790, 2), L('11-09-2026 BRASIL LIMA 177047880984 R$ -49,95 R$ 900,00', 780, 2), ...RODAPE(2, 40).map(l => ({ ...l, pagina: 2 })),
    ];
    const r = resultadoMercadoPago(linhas);
    expect(r.rows.map(x => [x.DCTO, x.VALOR, x.LANCAMENTO])).toEqual([
      ['11122233344', '-50,00', 'Pix enviado para'],
      ['177047880984', '-49,95', 'Cancelamento de Pix / recebido MARIA EMILIA BRASIL LIMA'],
    ]);
  });

  it('descrição de 1 e de 2 linhas (operações a 23 pt ou mais)', () => {
    const linhas = [...CABECALHO(), TABELA(700), L('Liberação de dinheiro', 690), ANCORA('05-11-2026', '11122233344', '50,00', '1.050,00', 685),
      L('Reembolso de', 660), L('transferencia', 655), ANCORA('06-11-2026', '22233344455', '-10,00', '1.040,00', 650)];
    expect(resultadoMercadoPago(linhas).rows.map(x => x.LANCAMENTO)).toEqual(['Liberação de dinheiro', 'Reembolso de transferencia']);
  });

  it('bloco com duas âncoras (operações juntas, fora do layout medido): as duas saem, e a descrição vai para "conferir"', () => {
    const linhas = [...CABECALHO(), TABELA(700), L('Pix A', 690), ANCORA('05-11-2026', '11122233344', '50,00', '1.050,00', 685), ANCORA('06-11-2026', '22233344455', '-10,00', '1.040,00', 680)];
    const r = resultadoMercadoPago(linhas);
    expect(r.rows).toHaveLength(2);
    expect(r.conferirDescricao?.map(c => c.dcto)).toEqual(['11122233344', '22233344455']);
  });

  it('conferência: entradas lidas diferentes do cabeçalho → não confere (diferença e ok falso)', () => {
    const linhas = [...CABECALHO_VALORES('TITULAR TESTE LTDA.', 1000, 200, -120, 1080), TABELA(700), L('Liberação de dinheiro', 690), ANCORA('05-11-2026', '11122233344', '150,00', '1.150,00', 685),
      L('Pix enviado para', 640), ANCORA('06-11-2026', '22233344455', '-120,00', '1.030,00', 635)];
    expect(resultadoMercadoPago(linhas).conferencia).toMatchObject({ diferencaEntradas: -50, diferencaSaidas: 0, ok: false, lidas: { quantidade: 2, entradas: 150, saidas: -120 } });
  });

  // Arquivo sintético de 703 operações (nomes fictícios, sem dígitos nas descrições): descrição de 1, 2 e 4 linhas, âncora
  // com texto na linha da data, operações cortadas entre páginas. Critério: 703 linhas, entradas/saídas do cabeçalho.
  function gerarExtrato(n: number, semente: number) {
    let estado = semente;
    const rnd = (m: number) => { estado = (estado * 1103515245 + 12345) % 2147483648; return estado % m; };
    const PALAVRAS = ['Pix', 'recebido', 'enviado', 'para', 'Pessoa', 'Ficticia', 'Cancelamento', 'de', 'Banco', 'Teste', 'Liberacao', 'dinheiro', 'Reembolso', 'Nome', 'Fulano', 'Sicrano', 'Cliente', 'Demo', 'Loja', 'Alfa', 'Beta'];
    const trecho = () => Array.from({ length: 1 + rnd(3) }, () => PALAVRAS[rnd(PALAVRAS.length)]).join(' ');
    const ops = Array.from({ length: n }, (_, i) => {
      const valor = (rnd(2) === 0 ? -1 : 1) * (1 + rnd(900000)) / 100;
      const dia = 1 + rnd(28);
      const desc = Array.from({ length: [1, 2, 4][rnd(3)]!}, trecho);
      const pos = rnd(desc.length + 1);
      return { i, valor: Math.round(valor * 100) / 100, data: `${String(dia).padStart(2, '0')}-09-2026`, id: String(10000000000 + rnd(89999999999)), desc, pos, pre: rnd(3) === 0 ? trecho() : '', post: rnd(4) === 0 ? trecho() : '' };
    });
    let saldo = 1000;
    const esperado = ops.map(o => {
      saldo = Math.round((saldo + o.valor) * 100) / 100;
      const partes = [...o.desc.slice(0, o.pos), o.pre, o.post, ...o.desc.slice(o.pos)].filter(Boolean);
      return { data: `2026-09-${o.data.slice(0, 2)}`, dcto: o.id, valor: o.valor, descricao: partes.join(' '), saldo };
    });
    const entradas = Math.round(ops.filter(o => o.valor > 0).reduce((t, o) => t + o.valor, 0) * 100) / 100;
    const saidas = Math.round(ops.filter(o => o.valor < 0).reduce((t, o) => t + o.valor, 0) * 100) / 100;
    // Linhas: cabeçalho, tabela, operações (com quebra de página no meio de uma operação quando o y chega ao pé).
    const linhas: LinhaPdf[] = [...CABECALHO_VALORES('TITULAR TESTE LTDA.', 1000, entradas, saidas, Math.round((1000 + entradas + saidas) * 100) / 100), TABELA(700)];
    let pagina = 1; let y = 690;
    const emitir = (texto: string) => {
      if (y < 100) { linhas.push(...RODAPE(pagina, 40)); pagina++; linhas.push(TABELA(790, pagina)); y = 780; }
      linhas.push(L(texto, y, pagina)); y -= 5;
    };
    ops.forEach((o, k) => {
      const e = esperado[k]!;
      const textos: string[] = [];
      o.desc.forEach((d, j) => { if (j === o.pos) textos.push(`${o.data} ${o.pre} ${o.id} R$ ${brl(o.valor)} R$ ${brl(e.saldo)}${o.post ? ` ${o.post}` : ''}`.replace(/\s+/g, ' ').replace(' R$', ' R$')); textos.push(d); });
      if (o.pos === o.desc.length) textos.push(`${o.data} ${o.pre} ${o.id} R$ ${brl(o.valor)} R$ ${brl(e.saldo)}${o.post ? ` ${o.post}` : ''}`.replace(/\s+/g, ' '));
      textos.forEach(t => emitir(t.replace(/\s+/g, ' ').trim()));
      y -= 20;
    });
    return { linhas, esperado, entradas, saidas, saldoFinal: Math.round((1000 + entradas + saidas) * 100) / 100 };
  }

  it('arquivo de 703 operações sintéticas: sai com 703 linhas, entradas e saídas iguais ao cabeçalho, e as descrições certas', () => {
    const { linhas, esperado, entradas, saidas } = gerarExtrato(703, 11);
    const r = resultadoMercadoPago(linhas);
    expect(r.rows).toHaveLength(703);
    expect(r.conferencia).toMatchObject({ entradas, saidas, diferencaEntradas: 0, diferencaSaidas: 0, diferenca: 0, ok: true });
    expect(r.conferencia!.lidas).toMatchObject({ quantidade: 703, entradas, saidas });
    r.rows.forEach((row, k) => {
      expect([row.DATA, row.DCTO, row.LANCAMENTO]).toEqual([esperado[k]!.data, esperado[k]!.dcto, esperado[k]!.descricao]);
      expect(Number(row.VALOR.replace(/\./g, '').replace(',', '.'))).toBe(esperado[k]!.valor);
      expect(row.LANCAMENTO).not.toMatch(/R\$|\b\d{11,12}\b|\d{2}-\d{2}-\d{4}/);
    });
  });
});

import { correcoesDeDescricao } from '@/lib/importacao-lote';
describe('Mercado Pago · reimportação corrige a descrição (item 5)', () => {
  const destino = { conta: 'Vendas Online', contaNumero: '', filial: 'Filial - Açailândia', empresa: 'RA' } as any;
  const linhaNova = (over: Record<string, string> = {}) => ({ DATA: '2026-11-05', LANCAMENTO: 'Pix enviado para Pessoa Ficticia', VALOR: '-50,00', FLUXO: 'SAÍDA', DCTO: '99887766551', LAYOUT: 'MERCADO PAGO', ...over });
  const existente = (item: string, over: Record<string, any> = {}) => ({ id: 'm-1', origem: 'extrato', formaPagamento: 'SAÍDA', valor: 50, item, documentoBanco: { documento: '99887766551' }, ...over }) as any;
  const textoNovo = movimentosDoExtrato([linhaNova()], destino).movimentos[0]!.item;

  it('lançamento com descrição antiga (mesmo DCTO, sentido e valor): oferece o texto novo; nada além do texto muda', () => {
    expect(correcoesDeDescricao([linhaNova()], destino, [existente('Pix enviado - Estornos')])).toEqual([
      { id: 'm-1', dcto: '99887766551', atual: 'Pix enviado - Estornos', nova: textoNovo },
    ]);
  });
  it('sentido ou valor diferentes: não corrige (não é o mesmo lançamento)', () => {
    expect(correcoesDeDescricao([linhaNova()], destino, [existente('Antigo', { formaPagamento: 'ENTRADA' })])).toEqual([]);
    expect(correcoesDeDescricao([linhaNova()], destino, [existente('Antigo', { valor: 51 })])).toEqual([]);
  });
  it('dois candidatos com o mesmo DCTO, sentido e valor: ambíguo, não corrige', () => {
    expect(correcoesDeDescricao([linhaNova()], destino, [existente('A'), existente('B', { id: 'm-2' })])).toEqual([]);
  });
  it('texto já igual: nada a corrigir', () => {
    expect(correcoesDeDescricao([linhaNova()], destino, [existente(textoNovo)])).toEqual([]);
  });
});
