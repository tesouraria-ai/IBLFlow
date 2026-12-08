import { describe, it, expect } from 'vitest';
import { CAMPOS, converterPlanilha, criarCasadorDeBancos, linhasQueFaltam } from '@/lib/importacao-planilha';
import { filtroConta, resumoDiario } from '@/lib/calendar-utils';
import { ehReceita } from '@/lib/utils';
import type { ContaBancaria, Movimento } from '@/lib/types';

// Caso real: AÇAILÂNDIA / 21754-9. Sete linhas RATEIOS (RECEITAS) com vencimento em outubro/2025 e pagamento em
// 08/01/2026 (total 4.854,82). A mesma operação tem a linha de despesa (mesmo item, valor e vencimento), paga em 09/01.
// O importador antigo de receitas deduplicava pela chave vencimento+item+valor+banco+competência e as descartava
// em silêncio como "já existem no sistema".
const ACAI = 'AÇAILÂNDIA / 21754-9';
const BANCOS: ContaBancaria[] = [{ id: 13, nome: ACAI, empresaNome: 'RA', saldoInicial: 338601.29 }];
const RATEIOS: [string, string, string, number][] = [ // vencimento, item, plano da despesa, valor
  ['10/10/2025', 'RA TELECOM/CC AÇAILÂNDIA - DESCRIÇÃO: RATEIO ALUGUEL', 'Aluguel', 998.24],
  ['12/10/2025', 'RA TELECOM/CC AÇAILÂNDIA - DESCRIÇÃO: RATEIO SISTEMA A', 'Despesas com Sistemas', 10],
  ['12/10/2025', 'RA TELECOM/CC AÇAILÂNDIA - DESCRIÇÃO: RATEIO SISTEMA B', 'Despesas com Sistemas', 20],
  ['12/10/2025', 'RA TELECOM/CC AÇAILÂNDIA - DESCRIÇÃO: RATEIO SISTEMA C', 'Despesas com Sistemas', 209.49],
  ['12/10/2025', 'RA TELECOM/CC AÇAILÂNDIA - DESCRIÇÃO: RATEIO MARKETING', 'Publicidade e Propaganda (Marketing)', 900],
  ['20/10/2025', 'RA TELECOM/CC AÇAILÂNDIA - DESCRIÇÃO: RATEIO SISTEMA D', 'Despesas com Sistemas', 2500],
  ['20/10/2025', 'RA TELECOM/CC IGARAPÉ AÇU - DESCRIÇÃO: RATEIO SVA', 'SVA - Serviço de Valor Agregado', 217.09],
];
const linha = (venc: string, cl: string, plano: string, item: string, forma: string, valor: number, comp: string, pag: string, l: number) =>
  ({ 'Data De Vencimento': venc, 'Classificação': cl, 'Plano de Contas': plano, Item: item, 'Forma de Pagamento': forma, Banco: ACAI, Competencia: comp, Filial: 'Filial - Açailândia', Valor: valor, 'Data do Pagamento': pag, __LINHA: l });
const planilha = [{
  nome: 'Programação', cabecalhos: Object.values(CAMPOS), linhas: [
    // linhas 1349–1355: receitas do rateio (competência de outubro na planilha, pagamento em janeiro)
    ...RATEIOS.map(([venc, item, , valor], i) => linha(venc, 'RATEIOS (RECEITAS)', 'Rateio', item, '', valor, i % 2 ? '10/2025' : '', '08/01/2026', 1349 + i)),
    // a despesa da mesma operação, paga em 09/01
    ...RATEIOS.map(([venc, item, plano, valor], i) => linha(venc, 'OUTRAS DESPESAS OPERACIONAIS', plano, item, 'Transferencia', valor, '', '09/01/2026', 5000 + i)),
  ],
}];
const { convertidas, descartadas } = converterPlanilha(planilha, { lote: 'IMPORT-PLANILHA-1', casarBanco: criarCasadorDeBancos(BANCOS) });
const receitas = convertidas.filter(c => c.tipo === 'receita');

describe('RATEIOS (RECEITAS) com vencimento fora do mês e pagamento no mês', () => {
  it('as 7 linhas são importadas como REPASSES ( C ) / Repasse, pagas em 08/01, sem descarte', () => {
    expect(descartadas).toEqual([]);
    expect(receitas).toHaveLength(7);
    expect(receitas.every(r => r.movimento.classificacao === 'REPASSES ( C )' && r.movimento.planoContas === 'Repasse' && r.movimento.dataPagamento === '2026-01-08')).toBe(true);
    expect(Math.round(receitas.reduce((s, r) => s + r.movimento.valor, 0) * 100) / 100).toBe(4854.82);
    expect(receitas.map(r => r.movimento.dataVencimento.slice(0, 7))).toEqual(['2025-10', '2025-10', '2025-10', '2025-10', '2025-10', '2025-10', '2025-10']);
  });

  it('competência: da coluna quando preenchida (10/2025); senão do pagamento (2026-01)', () => {
    expect(receitas.map(r => r.movimento.competencia)).toEqual(['2026-01', '2025-10', '2026-01', '2025-10', '2026-01', '2025-10', '2026-01']);
  });

  it('a chave do importador antigo coincidia com a despesa (por isso as linhas sumiam)', () => {
    const chaveAntiga = (m: Movimento) => [m.dataVencimento, m.item, m.valor.toFixed(2), m.banco, '2026-01'].join('|');
    const despesas = convertidas.filter(c => c.tipo === 'despesa').map(c => c.movimento);
    for (const r of receitas) expect(despesas.some(d => chaveAntiga(d) === chaveAntiga(r.movimento))).toBe(true);
  });
});

describe('importar só o que falta', () => {
  // App hoje: só as despesas (gravadas pelo importador antigo com item "Item - Forma") e nenhuma das 7 receitas.
  const app: Movimento[] = convertidas.filter(c => c.tipo === 'despesa').map(c => ({ ...c.movimento, id: `antigo-${c.linha}`, item: `${c.movimento.item} - ${c.movimento.formaPagamento}`, formaPagamento: '46031' }));
  const doTipo = (lista: Movimento[], receita: boolean) => lista.filter(m => ehReceita(m) === receita);

  it('receitas de janeiro (pagamento): faltam exatamente as 7 linhas 1349–1355', () => {
    const faltam = linhasQueFaltam(receitas, doTipo(app, true));
    expect(faltam.map(f => f.linha)).toEqual([1349, 1350, 1351, 1352, 1353, 1354, 1355]);
  });

  it('despesas: nada falta (casa também com o item antigo "Item - Forma"); depois de importar, nada mais falta', () => {
    expect(linhasQueFaltam(convertidas.filter(c => c.tipo === 'despesa'), doTipo(app, false))).toEqual([]);
    const depois = [...app, ...receitas.map(r => r.movimento)];
    expect(linhasQueFaltam(receitas, doTipo(depois, true))).toEqual([]);
  });
});

describe('aceitação: Açailândia, janeiro/2026', () => {
  // Totais por dia (pagamento) gravados hoje no banco, sem as 7 linhas.
  const DIAS: [string, number, number][] = [
    ['2026-01-02', 643876.73, 526675.54], ['2026-01-05', 405619.72, 48648.39], ['2026-01-06', 2282449.61, 145256.95],
    ['2026-01-07', 174900.41, 2889400.5], ['2026-01-08', 2373352.73, 1397778.47], ['2026-01-09', 211168.48, 877947.39],
  ];
  let n = 0;
  const m = (data: string, classificacao: string, valor: number): Movimento => ({ id: `d${++n}`, banco: ACAI, dataLancamento: data, dataVencimento: data, dataPagamento: data, classificacao, valor, item: '', empresaNome: 'RA', planoContas: '', formaPagamento: '', centroCusto: '', filial: '', status: 'pendente' });
  const hoje = DIAS.flatMap(([d, e, s]) => [m(d, 'RECEITAS', e), m(d, 'DESPESAS FINANCEIRAS', s)]);
  const calendario = (lista: Movimento[]) => resumoDiario(lista, { dataInicial: '2026-01-01', dataFinal: '2026-01-31', saldoInicial: 338601.29, filtro: filtroConta(ACAI, 'Todas', 'RA') }).dias;

  it('hoje: dia 8 com receita 2.373.352,73 e acumulado do dia 9 em 544.261,73', () => {
    const d = calendario(hoje);
    expect(d[7].entradas).toBe(2373352.73);
    expect(d[8].acumulado).toBe(544261.73);
  });

  it('depois de importar as 7 linhas: receita do dia 8 = 2.378.207,55 e acumulado do dia 9 = 549.116,55', () => {
    const d = calendario([...hoje, ...receitas.map(r => r.movimento)]);
    expect(d[7].entradas).toBe(2378207.55);
    expect(d[8].acumulado).toBe(549116.55);
  });
});
