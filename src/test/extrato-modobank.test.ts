import { describe, it, expect, vi, beforeEach } from 'vitest';

// Banco simulado para o par (busca do período e reclassificação com versão conferida).
const sb = vi.hoisted(() => ({ lidos: [] as any[], updates: [] as any[], versaoAtual: 'v-atual' }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      select: () => {
        const q: any = {};
        for (const m of ['eq', 'in', 'gte', 'lte']) q[m] = () => q;
        q.then = (ok: any, ko?: any) => Promise.resolve({ data: sb.lidos, error: null }).then(ok, ko);
        return q;
      },
      update: (dados: any) => {
        const q: any = { cond: {} as Record<string, unknown> };
        q.eq = (c: string, v: unknown) => { q.cond[c] = v; return q; };
        q.select = async () => {
          const casa = q.cond.updated_at === sb.versaoAtual;
          sb.updates.push({ dados, cond: q.cond, casou: casa });
          return { data: casa ? [{ id: q.cond.id }] : [], error: null };
        };
        return q;
      },
    }),
  },
}));

import {
  casarTransferenciasModobank, classificarModobank, conferenciaModobank, diaUtilSeguinte, dataDoModobank, ehCreditoMLNetPix,
  ehExtratoModobank, lerExtratoModobank, planejarParesModobank, valorDoModobank,
} from '@/lib/extrato-modobank';
import { prepararParesModobank, reclassificarExistentesModobank } from '@/lib/extrato-modobank-gravacao';
import { movimentosDoExtrato } from '@/lib/extrato-importacao';
import { parseCsvText } from '@/lib/extrato-parser';
import { separarDuplicadas } from '@/lib/extrato-duplicadas';

beforeEach(() => { sb.lidos = []; sb.updates = []; sb.versaoAtual = 'v-atual'; });

const CABECALHO = 'Descrição;Referência 1;Referência 2;Referência 3;Creditado;Debitado;Data;Valor;Saldo';
// Ordem do arquivo: a mais recente primeiro (a conferência ordena pela data e hora).
const ARQUIVO = [
  '﻿' + CABECALHO,
  '',
  'Recebimento Pix (CRÉDITO);E2E30000000000000000012;;Transação #4;M L NET SERVICOS DE TELEC;JOSE ANTONIO;12/11/2026 18:02:10;100,00;908,71',
  "'---",
  'Transação Pix (DÉBITO);E2E30000000000000000011;;Transação #3;M L NET SERVICOS DE TELEC;;11/11/2026 10:00:00;-241,09;808,71',
  'Serviços DÉBITO;;;Transação #2;;;10/11/2026 09:16:00;-0,20;1049,80',
  'Recebimento Pix (CRÉDITO);E2E30000000000000000001;;Transação #1;M2 SERVICOS DE TELECO;JOSE ANTONIO;10/11/2026 09:15:00;50,00;1050,00',
  '',
].join('\n');

describe('detecção e leitura do extrato do Modobank', () => {
  it('detecta pelo cabeçalho exato; outro cabeçalho não', () => {
    expect(ehExtratoModobank(ARQUIVO)).toBe(true);
    expect(ehExtratoModobank('Data;Lançamento;Crédito;Débito;Saldo\n10/11/2026;X;1;;2')).toBe(false);
  });

  it('lê as linhas, ignora vazias e "\'---", e usa só a data da coluna Data', () => {
    const r = lerExtratoModobank(ARQUIVO);
    expect(r.rows).toHaveLength(4);
    expect(r.conta).toBe('MODOBANK MLNET');
    expect(r.rows[0]!.dataLancamento).toBe('2026-11-12');
    expect(dataDoModobank('10/11/2026 09:15:00')).toEqual({ data: '2026-11-10', dataHora: '2026-11-10 09:15:00' });
  });

  it('valores com vírgula decimal e sinal (negativo = saída)', () => {
    expect(valorDoModobank('-241,09')).toBe(-241.09);
    expect(valorDoModobank('1.234,50')).toBe(1234.5);
    expect(valorDoModobank('')).toBeNull();
  });

  it('parseCsvText usa o leitor do Modobank quando o cabeçalho é dele', () => {
    const r = parseCsvText(ARQUIVO);
    expect(r.conta).toBe('MODOBANK MLNET');
    expect(r.rows).toHaveLength(4);
  });
});

describe('classificação', () => {
  it('Recebimento Pix (CRÉDITO) → RECEITAS · Retorno, com o pagador (Debitado) e a transação', () => {
    const [r] = lerExtratoModobank(ARQUIVO.split('\n').filter(l => l.startsWith('Recebimento Pix (CRÉDITO);E2E30000000000000000001')).join('\n').replace(/^/, '﻿' + CABECALHO + '\n')).rows;
    expect(r).toMatchObject({ CLASSIFICACAO: 'RECEITAS', PLANO: 'Retorno', item: 'JOSE ANTONIO - Recebimento Pix (CRÉDITO) - Transação #1', valor: '50', fluxo: 'ENTRADA' });
  });
  it('Serviços DÉBITO → DESPESAS FINANCEIRAS · Tarifas Bancárias', () => {
    expect(classificarModobank('Serviços DÉBITO', '', -0.2)).toEqual({ classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Tarifas Bancárias' });
    const r = lerExtratoModobank(ARQUIVO);
    expect(r.rows.find(x => x.item.startsWith('Tarifa Modo Pagamentos'))).toMatchObject({ item: 'Tarifa Modo Pagamentos - Transação #2', CLASSIFICACAO: 'DESPESAS FINANCEIRAS', fluxo: 'SAÍDA' });
  });
  it('Transação Pix (DÉBITO) com Creditado da ML NET → REPASSES ( D ); Creditado de outra empresa não', () => {
    expect(classificarModobank('Transação Pix (DÉBITO)', 'M L NET SERVICOS DE TELEC', -241.09)).toEqual({ classificacao: 'REPASSES ( D )', planoContas: 'Transferencias bancarias entre filiais' });
    expect(classificarModobank('Transação Pix (DÉBITO)', 'JOAO DA SILVA', -10).classificacao).not.toBe('REPASSES ( D )');
  });
  it('documento do dedupe: Transação #n e o E2E', () => {
    const r = lerExtratoModobank(ARQUIVO);
    expect(r.rows.find(x => x.item.includes('Transação #3'))!.documento).toBe('Transação #3 | E2E30000000000000000011');
  });
});

describe('conferência do saldo (coluna Saldo)', () => {
  it('saldo inicial 1.000,00 + movimentos = saldo final 908,71; entradas, saídas e linhas', () => {
    const r = lerExtratoModobank(ARQUIVO);
    expect(r.conferencia).toMatchObject({ saldoInicial: 1000, saldoFinal: 908.71, entradas: 150, saidas: 241.29, ok: true, diferenca: 0 });
    expect(r.conferencia!.lidas).toEqual({ quantidade: 4, entradas: 150, saidas: 241.29 });
  });
  it('um saldo que não fecha aparece como diferença', () => {
    const lidas = [
      { ordem: 0, linha: 2, data: '2026-11-10', dataHora: '2026-11-10 09:00:00', descricao: 'x', transacao: '1', e2e: '', creditado: '', debitado: '', valor: 10, saldo: 110, classificacao: '', planoContas: '', item: '' },
      { ordem: 1, linha: 3, data: '2026-11-11', dataHora: '2026-11-11 09:00:00', descricao: 'x', transacao: '2', e2e: '', creditado: '', debitado: '', valor: 5, saldo: 999, classificacao: '', planoContas: '', item: '' },
    ];
    const c = conferenciaModobank(lidas);
    expect(c.ok).toBe(false);
    expect(c.diferenca).toBeCloseTo(-884, 2); // 100 + 15 = 115 esperado; saldo final 999
  });
});

describe('transferência: dia útil seguinte e pareamento', () => {
  it('dia útil seguinte: sexta → segunda; quarta → quinta', () => {
    expect(diaUtilSeguinte('2026-11-13')).toBe('2026-11-16'); // sexta
    expect(diaUtilSeguinte('2026-11-11')).toBe('2026-11-12'); // quarta
  });
  it('pareia pelo mesmo valor e data igual ou no dia útil seguinte; um para um', () => {
    const debitos = [{ id: 'D1', valor: -241.09, data: '2026-11-13' }];
    const creditos = [{ id: 'C1', valor: 241.09, data: '2026-11-16' }, { id: 'C2', valor: 241.09, data: '2026-11-16' }];
    expect(casarTransferenciasModobank(debitos, creditos)).toEqual([{ debito: 'D1', credito: 'C1' }]);
  });
  it('valor diferente ou data fora da janela não pareia', () => {
    expect(casarTransferenciasModobank([{ id: 'D', valor: -241.09, data: '2026-11-11' }], [{ id: 'C', valor: 241.10, data: '2026-11-11' }])).toHaveLength(1); // 1 centavo: pareia
    expect(casarTransferenciasModobank([{ id: 'D', valor: -241.09, data: '2026-11-11' }], [{ id: 'C', valor: 250, data: '2026-11-11' }])).toHaveLength(0);
    expect(casarTransferenciasModobank([{ id: 'D', valor: -241.09, data: '2026-11-11' }], [{ id: 'C', valor: 241.09, data: '2026-11-14' }])).toHaveLength(0);
  });
  it('crédito da ML NET é identificado pelo texto "PIX RECEBIDO REM: M L NET…"', () => {
    expect(ehCreditoMLNetPix('PIX RECEBIDO REM: M L NET SERV DE TELEC 11/11 - Pix')).toBe(true);
    expect(ehCreditoMLNetPix('PIX RECEBIDO REM: RA TELECOMUNICACOES L 11/11')).toBe(false);
  });
});

describe('planejamento do par nos dois sentidos', () => {
  const credito = { id: 'CAP-1', item: 'PIX RECEBIDO REM: M L NET SERV DE TELEC 11/11 - Pix', valor: 241.09, data: '2026-11-11', classificacao: 'RECEITAS', status: 'pendente' };
  const debito = { id: 'NOV-D', item: 'Transação #3', valor: 241.09, data: '2026-11-11', classificacao: 'REPASSES ( D )' };
  it('importando o Modobank: o crédito da Capanema já no app vai para reclassificar (só proposta)', () => {
    const p = planejarParesModobank([debito], [credito], { contaEhModobank: true, contaEhMLNet: false });
    expect(p.pares).toEqual([{ debito: 'NOV-D', credito: 'CAP-1' }]);
    expect(p.existentesReclassificar.map(x => x.id)).toEqual(['CAP-1']);
    expect(p.novosReclassificar).toEqual([]);
  });
  it('importando a Capanema depois: o crédito novo vira REPASSES ( C ) contra o débito do Modobank já no app', () => {
    const novo = { id: 'NOV-C', item: credito.item, valor: 241.09, data: '2026-11-11', classificacao: 'RECEITAS' };
    const debitoJaNoApp = { ...debito, id: 'APP-D', banco: 'MODOBANK MLNET' };
    const p = planejarParesModobank([novo], [debitoJaNoApp], { contaEhModobank: false, contaEhMLNet: true });
    expect(p.novosReclassificar).toEqual(['NOV-C']);
    expect(p.existentesReclassificar).toEqual([]);
  });
  it('crédito já conciliado com extrato não é reclassificado', () => {
    const p = planejarParesModobank([debito], [{ ...credito, conciliadoCom: 'extrato-9', status: 'conciliado' }], { contaEhModobank: true, contaEhMLNet: false });
    expect(p.existentesReclassificar).toEqual([]);
  });
});

describe('importação: prévia, reimportação e o par no banco', () => {
  const destino = { conta: 'MODOBANK MLNET', contaNumero: '', filial: '', empresa: 'ML NET' };

  it('movimentos: classificação do arquivo, item do leitor, documento para o dedupe', () => {
    const { movimentos } = movimentosDoExtrato(lerExtratoModobank(ARQUIVO).rows, destino);
    expect(movimentos).toHaveLength(4);
    const transf = movimentos.find(m => m.item.includes('Transação #3'))!;
    expect(transf).toMatchObject({ classificacao: 'REPASSES ( D )', planoContas: 'Transferencias bancarias entre filiais', formaPagamento: 'SAÍDA', valor: 241.09 });
    expect((transf as any).documentoBanco).toEqual({ documento: 'Transação #3 | E2E30000000000000000011' });
  });

  it('reimportar o mesmo arquivo: todas as linhas são duplicadas (mesmo documento, dia, valor e conta)', () => {
    const primeira = movimentosDoExtrato(lerExtratoModobank(ARQUIVO).rows, destino).movimentos;
    const existentes = primeira.map(m => ({ ...m, banco: 'MODOBANK MLNET', dataPagamento: m.dataPagamento, documentoBanco: (m as any).documentoBanco }));
    const segunda = movimentosDoExtrato(lerExtratoModobank(ARQUIVO).rows, destino).movimentos;
    const r = separarDuplicadas(segunda as any, existentes as any);
    expect(r.novas).toHaveLength(0);
    expect(r.duplicadas).toHaveLength(4);
  });

  it('prévia do importar Modobank: vai reclassificar 1 lançamento da Capanema (sem gravar)', async () => {
    const movimentos = movimentosDoExtrato(lerExtratoModobank(ARQUIVO).rows, destino).movimentos;
    sb.lidos = [{ id: 'CAP-1', updated_at: 'v-atual', dados: { id: 'CAP-1', item: 'PIX RECEBIDO REM: M L NET SERV DE TELEC 11/11', valor: 241.09, dataPagamento: '2026-11-11', banco: 'CAPANEMA / 32441-8', classificacao: 'RECEITAS', planoContas: 'Pix', status: 'pendente' } }];
    const r = await prepararParesModobank({ novos: movimentos, conta: 'MODOBANK MLNET', contaEhMLNet: false, contasMLNet: ['CAPANEMA / 32441-8'] });
    expect(r.plano.existentesReclassificar.map(x => x.id)).toEqual(['CAP-1']);
    expect(sb.updates).toHaveLength(0); // a prévia não grava
  });

  it('importar a Capanema depois: o crédito novo vira REPASSES ( C ) e o débito do Modobank já no app é o par', async () => {
    const novos = [{ id: 'NOV-C', item: 'PIX RECEBIDO REM: M L NET SERV DE TELEC 11/11 - Pix', valor: 241.09, dataPagamento: '2026-11-11', dataLancamento: '2026-11-11', classificacao: 'RECEITAS', planoContas: 'Pix', banco: 'CAPANEMA / 32441-8' }] as any[];
    sb.lidos = [{ id: 'MOD-D', updated_at: 'v-atual', dados: { item: 'Transação #3', valor: 241.09, dataPagamento: '2026-11-11', banco: 'MODOBANK MLNET', classificacao: 'REPASSES ( D )' } }];
    const r = await prepararParesModobank({ novos, conta: 'CAPANEMA / 32441-8', contaEhMLNet: true, contasMLNet: ['CAPANEMA / 32441-8'] });
    expect(r.novos[0]).toMatchObject({ classificacao: 'REPASSES ( C )', planoContas: 'Transferencias bancarias entre filiais' });
    expect(r.plano.novosReclassificar).toEqual(['NOV-C']);
  });

  it('gravar a reclassificação: só o que foi confirmado, com a versão conferida (fora do período: nada)', async () => {
    const brutos = new Map([['CAP-1', { updated_at: 'v-atual', dados: { item: 'PIX RECEBIDO REM: M L NET', classificacao: 'RECEITAS', planoContas: 'Pix', valor: 241.09 } }]]);
    const r = await reclassificarExistentesModobank([{ id: 'CAP-1' }], brutos, '2026-11-25T12:00:00Z');
    expect(r.ok).toBe(1);
    expect(sb.updates[0]!.dados.dados).toMatchObject({ classificacao: 'REPASSES ( C )', planoContas: 'Transferencias bancarias entre filiais', item: 'PIX RECEBIDO REM: M L NET' });
    sb.versaoAtual = 'v-outra';
    const falha = await reclassificarExistentesModobank([{ id: 'CAP-1' }], brutos, '2026-11-25T12:00:00Z');
    expect(falha.falhas).toEqual([{ id: 'CAP-1', motivo: 'alterado no meio: não reclassificado' }]);
  });
});
