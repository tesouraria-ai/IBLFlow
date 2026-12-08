import { describe, it, expect, vi } from 'vitest';
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({}) , auth: { getUser: async () => ({ data: { user: null } }) } } }));
import type { ContaBancaria, Movimento } from '@/lib/types';
import { resultadoDoMes, totalDoGrupo, aplicarFechamentos, apurarMes, contaDaApuracao, ehRetorno, empresasDoApp, linhasDaPlanilha, mesAnterior, pendenciasDeConciliacao, registrosDoFechamento, EMPRESA_GRUPO, type EntradaApuracao } from '@/lib/apuracao-saldos';
import { MENU_PADRAO } from '@/lib/menu';

// Dados sintéticos: empresas ALFA e BETA; apuração de 11/2026.
const conta = (id: number, nome: string, empresaNome: string, saldoInicial = 0, extra: Partial<ContaBancaria> = {}): ContaBancaria => ({ id, nome, empresaNome, saldoInicial, tipo: 'banco', ...extra });
const mov = (m: Partial<Movimento>): Partial<Movimento> => ({ id: Math.random().toString(36), empresaNome: 'ALFA', status: 'pendente', valor: 0, dataPagamento: '', dataVencimento: '', dataLancamento: '', competencia: '2026-11', ...m });

const BANCOS: ContaBancaria[] = [
  conta(1, 'BB 1234-5', 'ALFA', 1000),
  conta(2, 'Indique e Ganhe', 'ALFA', 50),
  conta(4, 'PagBank', 'ALFA', 10),
  conta(5, 'Vendas Online', 'ALFA', 10),
  conta(3, 'Sicredi 999-1', 'BETA', 200),
  // O caixa pode ficar fora da conciliação, mas continua sendo saldo manual da apuração.
  { id: 100, nome: 'Dinheiro', tipo: 'caixa', saldoInicial: 0, empresaNome: 'Todas', entraConciliacao: false },
];
// Saldo final das contas: BB informado 1400; Sicredi sem informado (vale o calculado 500).
const saldoFinalDe = (_empresa: string, c: ContaBancaria) => (c.nome === 'BB 1234-5' ? { valor: 1400, informado: true } : { valor: 500, informado: false });
const base = (extra: Partial<EntradaApuracao> = {}): EntradaApuracao => ({ mes: '2026-11', empresas: ['ALFA', 'BETA'], bancos: BANCOS, saldoFinalDe, movimentosDaCompetencia: [], retiradas: [], manuais: [], ...extra });
const grupos = (linhas: { grupo: string; descricao: string; valor: number }[]) => linhas.map(l => [l.grupo, l.descricao, l.valor]);

describe('Apuração de Saldos · contas e saldo do mês', () => {
  it('mês anterior', () => {
    expect(mesAnterior('2026-11')).toBe('2026-10');
    expect(mesAnterior('2027-01')).toBe('2026-12');
  });
  it('contas fora da apuração: Indique e Ganhe, PagBank, Vendas Online (e caixa Dinheiro)', () => {
    expect(BANCOS.map(c => [c.nome, contaDaApuracao(c)])).toEqual([
      ['BB 1234-5', true], ['Indique e Ganhe', false], ['PagBank', false], ['Vendas Online', false], ['Sicredi 999-1', true], ['Dinheiro', false],
    ]);
  });
  it('entradas começam pelo saldo final de cada conta (informado; sem ele, o calculado) e o caixa Dinheiro', () => {
    const a = apurarMes(base({ caixaDe: (empresa, c) => (empresa === 'ALFA' && c === 'Dinheiro' ? 250 : null) }));
    expect(grupos(a.empresas[0].entradas)).toEqual([['saldo_final', 'BB 1234-5', 1400], ['caixa', 'Dinheiro', 250]]);
    expect(a.empresas[0].entradas[0].detalhe).toBe('informado');
    expect(grupos(a.empresas[1].entradas)).toEqual([['saldo_final', 'Sicredi 999-1', 500], ['caixa', 'Dinheiro', 0]]);
    expect(a.empresas[1].entradas[0].detalhe).toBe('calculado (Acum. do Calendário)');
  });
  it('saldo do mês = saldo final das contas + caixa Dinheiro (não é entradas − saídas)', () => {
    const a = apurarMes(base({
      caixaDe: (empresa, c) => (empresa === 'ALFA' && c === 'Dinheiro' ? 250 : null),
      movimentosDaCompetencia: [mov({ classificacao: 'DESPESAS ADMINISTRATIVAS', valor: 300, dataPagamento: '2026-12-05' }), mov({ classificacao: 'RECEITAS', planoContas: 'Pix', valor: 80, dataPagamento: '2026-12-03' })],
    }));
    expect(a.empresas[0].saldo).toBe(1650);
    expect(a.empresas[0].totalEntradas).toBe(1650 + 80);
    expect(a.empresas[0].totalSaidas).toBe(300);
  });
});

describe('Apuração de Saldos · retorno e receitas pela competência gravada', () => {
  const ret = (data: string, competencia: string, valor: number) =>
    mov({ origem: 'extrato', banco: 'BB 1234-5', item: 'LIQUIDACAO DE COBRANCA VALOR DISPONIVEL', classificacao: 'RECEITAS', planoContas: 'Retorno', valor, dataPagamento: data, dataLancamento: data, competencia });
  it('exemplo: retorno pago em 05/11 com competência de outubro aparece na aba de outubro, não na de novembro', () => {
    const r = ret('2026-11-05', '2026-10', 900);
    const outubro = apurarMes(base({ mes: '2026-10', movimentosDaCompetencia: [r] })).empresas[0];
    const linha = outubro.entradas.find(l => l.grupo === 'retorno')!;
    expect(linha.valor).toBe(900);
    expect(linha.itens).toEqual([{ id: r.id, dataPagamento: '2026-11-05', descricao: 'LIQUIDACAO DE COBRANCA VALOR DISPONIVEL', valor: 900 }]);
    expect(apurarMes(base({ mes: '2026-11', movimentosDaCompetencia: [r] })).empresas[0].entradas.some(l => l.grupo === 'retorno')).toBe(false);
  });
  it('retornos de 05/11 e 06/11 com competência 11 (a gravada) não entram na aba de novembro: pagos no próprio mês (já no saldo)', () => {
    const a = apurarMes(base({ movimentosDaCompetencia: [ret('2026-11-05', '2026-11', 50), ret('2026-11-06', '2026-11', 60)] })).empresas[0];
    expect(a.entradas.some(l => l.grupo === 'retorno')).toBe(false);
    expect(ehRetorno(ret('2026-11-05', '2026-11', 50), '2026-11')).toBe(true);    // é retorno, só não entra
  });
  it('outras receitas de competência M pagas em M+1 entram nas entradas da aba de M (com a lista); pagas no mês, não', () => {
    const tarde = mov({ classificacao: 'RECEITAS', planoContas: 'Cartão', item: 'Cartão de outubro', valor: 120, competencia: '2026-10', dataPagamento: '2026-11-02' });
    const noMes = mov({ classificacao: 'RECEITAS', planoContas: 'Pix', item: 'Pix de outubro', valor: 30, competencia: '2026-10', dataPagamento: '2026-10-20' });
    const outubro = apurarMes(base({ mes: '2026-10', movimentosDaCompetencia: [tarde, noMes] })).empresas[0];
    expect(grupos(outubro.entradas.filter(l => l.grupo === 'receitas_mes_seguinte'))).toEqual([['receitas_mes_seguinte', 'Cartão', 120]]);
    expect(outubro.entradas.find(l => l.grupo === 'receitas_mes_seguinte')!.itens!.map(i => [i.dataPagamento, i.descricao])).toEqual([['2026-11-02', 'Cartão de outubro']]);
  });
  it('receita manual (Novo lançamento) não conciliada entra; conciliada não entra duas vezes', () => {
    const naoConciliada = mov({ classificacao: 'RECEITAS', planoContas: 'Pix', valor: 70, lote: 'MANUAL-1', origem: 'manual' });
    const conciliadaNoMes = mov({ classificacao: 'RECEITAS', planoContas: 'Pix', valor: 40, lote: 'MANUAL-2', origem: 'manual', status: 'conciliado', conciliadoCom: 'ext-1', dataPagamento: '2026-11-10' });
    const conciliadaDepois = mov({ classificacao: 'RECEITAS', planoContas: 'Pix', valor: 25, lote: 'MANUAL-3', origem: 'manual', status: 'conciliado', conciliadoCom: 'ext-2', dataPagamento: '2026-12-03' });
    const planilha = mov({ classificacao: 'RECEITAS', planoContas: 'Pix', valor: 999, lote: 'PLAN-x', origem: 'manual' }); // não é do Novo lançamento
    const alfa = apurarMes(base({ movimentosDaCompetencia: [naoConciliada, conciliadaNoMes, conciliadaDepois, planilha] })).empresas[0];
    expect(grupos(alfa.entradas.filter(l => l.grupo === 'receitas_manuais'))).toEqual([['receitas_manuais', 'Pix', 70]]);
    expect(grupos(alfa.entradas.filter(l => l.grupo === 'receitas_mes_seguinte'))).toEqual([['receitas_mes_seguinte', 'Pix', 25]]); // uma vez só
    expect(alfa.totalEntradas).toBe(1400 + 0 + 70 + 25);                                                                      // saldo + Dinheiro + manual + mês seguinte
  });
  it('linhas manuais da própria tela somam; canceladas ficam fora', () => {
    const alfa = apurarMes(base({
      manuais: [{ empresa: 'ALFA', competencia: '2026-11', tipo: 'entrada', chave: 'livre:1', descricao: 'Aporte', valor: 100 }, { empresa: 'ALFA', competencia: '2026-11', tipo: 'saida', chave: 'livre:2', descricao: 'Reserva', valor: 50 }],
      movimentosDaCompetencia: [mov({ classificacao: 'RECEITAS', planoContas: 'Pix', valor: 5, dataPagamento: '2026-12-01', situacaoPagamento: 'cancelada' } as any)],
    })).empresas[0];
    expect(grupos(alfa.entradas.filter(l => l.grupo === 'entrada_manual'))).toEqual([['entrada_manual', 'Aporte', 100]]);
    expect(grupos(alfa.saidas)).toEqual([['saida_manual', 'Reserva', 50]]);
    expect(alfa.entradas.some(l => l.grupo === 'receitas_mes_seguinte')).toBe(false);
  });
});

describe('Apuração de Saldos · saídas', () => {
  const entrada = base({
    movimentosDaCompetencia: [
      mov({ classificacao: 'DESPESAS ADMINISTRATIVAS', item: 'Aluguel nov', valor: 300, dataPagamento: '2026-12-05' }),   // M+1: entra
      mov({ classificacao: 'DESPESAS ADMINISTRATIVAS', item: 'Internet nov', valor: 45, dataPagamento: '2027-01-02' }),   // M+2: entra
      mov({ classificacao: 'DESPESAS ADMINISTRATIVAS', valor: 70, dataPagamento: '2026-11-10' }),                           // paga no mês: fora
      mov({ classificacao: 'IMPOSTOS', valor: 120, dataVencimento: '2026-12-10' }),                                          // em aberto: fora
      mov({ classificacao: 'DESPESAS ADMINISTRATIVAS', valor: 333, dataPagamento: '2026-11-10', competencia: '2026-10' }),   // outra competência: fora
    ],
    retiradas: [
      mov({ classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: 'Retirada Leonardo Oliveira', valor: 200, dataPagamento: '2026-12-05' }), // M+1: saída
      mov({ classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: 'Retirada Leonardo Oliveira', valor: 60, dataPagamento: '2026-11-20' }),  // paga no mês: fora
      mov({ classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: 'Retirada Leonardo Oliveira', valor: 80 }),                                // a executar: informativo
    ],
  });
  it('despesas e retiradas de competência M pagas em M+1 ou depois; em aberto e pagas no mês ficam fora', () => {
    const alfa = apurarMes(entrada).empresas[0];
    expect(grupos(alfa.saidas)).toEqual([['pagas_mes_seguinte', 'DESPESAS ADMINISTRATIVAS', 345], ['retiradas_pagas', 'Leonardo Oliveira', 200]]);
    expect(alfa.saidas.find(l => l.grupo === 'pagas_mes_seguinte')!.itens!.map(i => [i.dataPagamento, i.descricao])).toEqual([['2026-12-05', 'Aluguel nov'], ['2027-01-02', 'Internet nov']]);
    expect(alfa.totalSaidas).toBe(545);
  });
  it('retiradas a executar: informativo, fora dos totais', () => {
    const alfa = apurarMes(entrada).empresas[0];
    expect(grupos(alfa.informativos!)).toEqual([['retiradas_a_executar', 'Leonardo Oliveira', 80]]);
    expect(alfa.totalSaidas).toBe(545);
  });
  it('despesa de competência de outubro paga em janeiro aparece na aba de outubro, com a data de janeiro', () => {
    const jan = mov({ classificacao: 'DESPESAS ADMINISTRATIVAS', item: 'Energia de outubro', valor: 250, competencia: '2026-10', dataPagamento: '2027-01-12' });
    const outubro = apurarMes(base({ mes: '2026-10', movimentosDaCompetencia: [jan] })).empresas[0];
    expect(outubro.saidas.map(l => [l.grupo, l.valor])).toEqual([['pagas_mes_seguinte', 250]]);
    expect(outubro.saidas[0].itens!.map(i => [i.dataPagamento, i.descricao])).toEqual([['2027-01-12', 'Energia de outubro']]);
    expect(apurarMes(base({ mes: '2026-11', movimentosDaCompetencia: [jan] })).empresas[0].saidas).toEqual([]);
  });
  it('exemplo: despesa de competência de outubro paga em novembro aparece na aba de outubro, não na de novembro', () => {
    const outubro = mov({ classificacao: 'DESPESAS ADMINISTRATIVAS', item: 'Energia de outubro', valor: 250, competencia: '2026-10', dataPagamento: '2026-11-12' });
    expect(grupos(apurarMes(base({ mes: '2026-10', movimentosDaCompetencia: [outubro] })).empresas[0].saidas)).toEqual([['pagas_mes_seguinte', 'DESPESAS ADMINISTRATIVAS', 250]]);
    expect(apurarMes(base({ mes: '2026-11', movimentosDaCompetencia: [outubro] })).empresas[0].saidas).toEqual([]);
  });
  it('fichas dos sócios: informativo do grupo, fora dos totais', () => {
    const fichas = { fichas: [{ id: 1, nome: 'Leonardo Oliveira', saldoInicial: 1000, ativa: true }], lancamentos: [], ajustes: [], fechamentos: [],
      saldosIniciais: [{ socioId: 1, competencia: '2026-11', valor: 1000 }] };
    const a = apurarMes({ ...entrada, fichas });
    expect(a.grupo.empresa).toBe(EMPRESA_GRUPO);
    expect(a.grupo.saidas).toEqual([]);
    expect(a.grupo.informativos!.map(l => [l.grupo, l.descricao])).toEqual([['fichas_pendentes', 'Leonardo Oliveira']]);
    expect(a.grupo.saldo).toBe(0);
  });
});

describe('Apuração de Saldos · pendência de conciliação', () => {
  const ext = (data: string, status: Movimento['status'] = 'pendente', banco = 'BB 1234-5') => mov({ origem: 'extrato', banco, dataPagamento: data, dataLancamento: data, status, valor: 10 });
  it('dias com extrato não conciliado até a última data importada; dia sem extrato não gera aviso', () => {
    const p = pendenciasDeConciliacao([ext('2026-11-03'), ext('2026-11-03'), ext('2026-11-04', 'conciliado'), ext('2026-11-06'), mov({ banco: 'BB 1234-5', dataPagamento: '2026-11-05' })], [BANCOS[0], BANCOS[4]]);
    expect(p).toEqual([{ conta: 'BB 1234-5', ultimaData: '2026-11-06', dias: [{ data: '2026-11-03', quantidade: 2 }, { data: '2026-11-06', quantidade: 1 }] }]);
    expect(pendenciasDeConciliacao([ext('2026-11-03', 'conciliado')], [BANCOS[0]])).toEqual([]);
    expect(pendenciasDeConciliacao([{ ...ext('2026-11-03'), vinculadoA: 'x' } as any], [BANCOS[0]])).toEqual([]);
  });
});

describe('Apuração de Saldos · fechamento e planilha', () => {
  it('mês fechado mostra o gravado; empresas sem fechamento seguem calculadas', () => {
    const a = apurarMes(base());
    const regs = registrosDoFechamento(a, 'u1', new Date('2026-12-01T10:00:00Z'));
    expect(regs.map(r => r.empresa)).toEqual(['ALFA', 'BETA', EMPRESA_GRUPO]);
    expect(regs[0]).toMatchObject({ competencia: '2026-11', total: 1400, fechado_por: 'u1', fechado_em: '2026-12-01T10:00:00.000Z' });
    const f = aplicarFechamentos(a, [{ empresa: 'ALFA', competencia: '2026-11', entradas: [], saidas: [], totalEntradas: 10, totalSaidas: 4, total: 6, fechadoEm: 'x', fechadoPor: null }]);
    expect(f.empresas[0].saldo).toBe(6);
    expect(f.empresas[1].saldo).toBe(500);
    expect(f.total).toBe(506);
    expect(Object.keys(f.fechados)).toEqual(['ALFA']);
  });
  it('planilha com ENTRADA e SAIDA por empresa, saldo do mês, informativos e o total geral', () => {
    const linhas = linhasDaPlanilha(apurarMes(base({ retiradas: [mov({ classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: 'Retirada Leonardo Oliveira', valor: 80 })] })));
    expect(linhas[0][0]).toBe('SALDOS GRUPO · 11/2026');
    expect(linhas).toContainEqual(['ENTRADA', '', '', 'SAIDA', '']);
    // Resultado do mês por empresa (Total entradas − Total saídas); o saldo em contas e caixa não vai mais para a planilha
    const a = apurarMes(base({ retiradas: [mov({ classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: 'Retirada Leonardo Oliveira', valor: 80 })] }));
    const [alfa, beta] = a.empresas as [any, any];
    const i = linhas.findIndex(l => l[0] === 'RESULTADO DO MÊS');
    expect(linhas[i - 1]).toEqual(['TOTAL ENTRADA', alfa.totalEntradas, '', 'TOTAL SAIDA', alfa.totalSaidas]);
    expect(linhas[i]).toEqual(['RESULTADO DO MÊS', alfa.totalEntradas - alfa.totalSaidas]);
    expect(linhas.some(l => l[0] === 'SALDO DO MÊS' || l[0] === 'TOTAL GERAL DO GRUPO')).toBe(false);
    expect(linhas).toContainEqual(['INFORMATIVO · Retiradas a executar (informativo) · Leonardo Oliveira', 80]);
    // Total do grupo: soma das empresas (como a linha final do Resumo)
    const tE = alfa.totalEntradas + beta.totalEntradas; const tS = alfa.totalSaidas + beta.totalSaidas;
    expect(linhas.slice(-2)).toEqual([['TOTAL DO GRUPO · ENTRADA', tE, '', 'TOTAL DO GRUPO · SAIDA', tS], ['TOTAL DO GRUPO · RESULTADO DO MÊS', tE - tS]]);
  });
  it('empresas do app sem repetir e item no menu (Operação)', () => {
    expect(empresasDoApp([{ nome: 'BETA' }, { nome: 'ALFA' }, { nome: 'BETA' }])).toEqual(['ALFA', 'BETA']);
    expect(MENU_PADRAO.find(i => i.id === 'apuracao-saldos')).toMatchObject({ rotulo: 'Apuração de Saldos', grupo: 'Operação' });
  });
});

describe('Resultado do mês e total do grupo', () => {
  it('Total entradas − Total saídas, com centavos e sinal; nenhum outro cálculo muda', () => {
    expect(resultadoDoMes({ totalEntradas: 2740, totalSaidas: 1000.1 })).toBe(1739.9);
    expect(resultadoDoMes({ totalEntradas: 100, totalSaidas: 350.55 })).toBe(-250.55);
    const a = apurarMes(base());
    const antes = a.empresas.map(x => [x.totalEntradas, x.totalSaidas, x.saldo]);
    a.empresas.forEach(x => resultadoDoMes(x));
    expect(a.empresas.map(x => [x.totalEntradas, x.totalSaidas, x.saldo])).toEqual(antes);
  });
  it('total do grupo: soma de entradas, saídas e resultado; "calculando" se alguma empresa ainda calcula', () => {
    expect(totalDoGrupo([{ totalEntradas: 100.1, totalSaidas: 50 }, { totalEntradas: 20, totalSaidas: 200.2 }])).toEqual({ totalEntradas: 120.1, totalSaidas: 250.2, resultado: -130.1, calculando: false });
    expect(totalDoGrupo([{ totalEntradas: 1, totalSaidas: 0, calculando: true }]).calculando).toBe(true);
  });
});
