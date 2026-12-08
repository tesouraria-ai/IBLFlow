import { describe, it, expect } from 'vitest';
import { calcularCalendario, conferirComPlanilha, filtroConta, resumoDiario } from '@/lib/calendar-utils';
import { lerFontesConferencia, referenciaDaPlanilha } from '@/components/conferencia-planilha';
import { compararLancamentos } from '@/lib/comparar-lancamentos';
import { mesmaConta } from '@/lib/utils';
import { CAMPOS } from '@/lib/importacao-planilha';
import type { ContaBancaria, Movimento } from '@/lib/types';

// Cadastro real das contas da RA e os nomes de banco distintos gravados nos lançamentos (consulta de 31/10/2026).
const CADASTRO: ContaBancaria[] = [
  [9, 'ITINGA / 301-8'], [11, 'BALSAS / 38356-2'], [12, 'CAXIAS / 40382-2'], [13, 'AÇAILÂNDIA / 21754-9'], [14, 'GARANTIA / 43814-6'],
  [15, 'MARABÁ / 28463-7'], [16, 'IGARAPE-AÇU / 25660-9'], [17, 'BARCARENA / 24865-7'], [18, 'SANTA INÊS / 23280-7'], [19, 'SANTA IZABEL / 28397-5'],
  [20, 'MARITUBA / 26788-0'], [21, 'BENEVIDES / 28675-3'], [22, 'SANTA MARIA / 28672-9'], [23, 'ABAETETUBA / 24863-0'], [24, 'SÃO MIGUEL / 28679-6'],
].map(([id, nome]) => ({ id: id as number, nome: nome as string, empresaNome: 'RA', saldoInicial: 0 }));
const BANCOS_DOS_LANCAMENTOS: [string, number][] = [
  ['AÇAILÂNDIA / 21754-9', 40], ['GARANTIA / 43814-6', 3], ['SANTA INES / 23280-7', 12], ['SANTA IZABEL / 28397-5', 6], ['MARABÁ / 28463-7', 9],
  ['CAIXA DINHEIRO', 4], ['MARITUBA / 26788-0', 5], ['SÃO MIGUEL / 28679-6', 5], ['SANTA MARIA / 28672-9', 5], ['ABAETETUBA / 24863-0', 7],
  ['IGARAPE / 25660-9', 11], ['BENEVIDES / 28675-3', 4], ['BARCARENA / 24865-7', 3], ['INDIQUE E GANHE', 2],
];
let n = 0;
const mov = (banco: string, data: string, classificacao: string, valor: number, extra: Partial<Movimento> = {}): Movimento => ({
  id: `m${++n}`, banco, dataLancamento: data, dataVencimento: data, dataPagamento: data, classificacao, valor, item: `item ${n}`, empresaNome: 'RA',
  planoContas: '', formaPagamento: '', centroCusto: '', filial: '', status: 'pendente', ...extra,
});
const MOVS = BANCOS_DOS_LANCAMENTOS.flatMap(([banco, qtd]) => Array.from({ length: qtd }, (_, i) => mov(banco, `2026-01-${String(2 + (i % 20)).padStart(2, '0')}`, i % 2 ? 'RECEITAS' : 'DESPESAS FINANCEIRAS', 10 + i)));

describe('calendário encontra os lançamentos de todas as contas cadastradas', () => {
  it('a grafia do lançamento casa com o cadastro pelo número da conta', () => {
    expect(mesmaConta('IGARAPE / 25660-9', 'IGARAPE-AÇU / 25660-9')).toBe(true);
    expect(mesmaConta('SANTA INES / 23280-7', 'SANTA INÊS / 23280-7')).toBe(true);
    expect(mesmaConta('SANTA INES/23280-7', 'SANTA INÊS / 23280-7')).toBe(true);
    expect(mesmaConta('SANTA IZABEL / 28397-5', 'SANTA INÊS / 23280-7')).toBe(false);
    expect(mesmaConta('Pagbank', 'PAGBANK')).toBe(true);
    expect(mesmaConta('', 'X')).toBe(false);
  });

  it.each(CADASTRO.map(c => [c.nome, c] as const))('%s: total no calendário = total filtrado pelo banco da lista', (_nome, conta) => {
    const cal = calcularCalendario(MOVS, 2026, 1, 0, conta.nome, 'Todas', 'RA');
    const noCalendario = cal.reduce((s, d) => s + d.movimentos, 0);
    const naLista = MOVS.filter(m => mesmaConta(m.banco, conta.nome)).length;
    expect(noCalendario).toBe(naLista);
  });

  it('Igarapé e Santa Inês aparecem; nenhum lançamento cai em duas contas', () => {
    const qtd = (nome: string) => calcularCalendario(MOVS, 2026, 1, 0, nome, 'Todas', 'RA').reduce((s, d) => s + d.movimentos, 0);
    expect(qtd('IGARAPE-AÇU / 25660-9')).toBe(11);
    expect(qtd('SANTA INÊS / 23280-7')).toBe(12);
    for (const m of MOVS) expect(CADASTRO.filter(c => mesmaConta(m.banco, c.nome)).length).toBeLessThanOrEqual(1);
  });
});

describe('Igarapé e Santa Inês: calendário = aba FC_dia (janeiro/2026, pagamento)', () => {
  // Valores conferidos no banco; batem com a FC_dia.
  const lanc = [
    mov('IGARAPE / 25660-9', '2026-01-02', 'RECEITAS', 1269.21), mov('IGARAPE / 25660-9', '2026-01-02', 'DESPESAS FINANCEIRAS', 17.19),
    mov('IGARAPE / 25660-9', '2026-01-05', 'RECEITAS', 1520.49), mov('IGARAPE / 25660-9', '2026-01-05', 'DESPESAS FINANCEIRAS', 9.68),
    mov('SANTA INES / 23280-7', '2026-01-02', 'RECEITAS', 460), mov('SANTA INES / 23280-7', '2026-01-02', 'DESPESAS FINANCEIRAS', 8.86),
    mov('SANTA INES / 23280-7', '2026-01-05', 'RECEITAS', 4028.64), mov('SANTA INES / 23280-7', '2026-01-05', 'REPASSES ( D )', 24534.84), mov('SANTA INES / 23280-7', '2026-01-05', 'DESPESAS FINANCEIRAS', 316.22),
  ];
  const fcDia = [{
    nome: 'FC_dia', cabecalhos: ['Data', 'Banco', 'Receita', 'Despesa'], linhas: [
      { Data: '02/01/2026', Banco: 'IGARAPE / 25660-9', Receita: '1.269,21', Despesa: '17,19' },
      { Data: '05/01/2026', Banco: 'IGARAPE / 25660-9', Receita: '1.520,49', Despesa: '9,68' },
      { Data: '02/01/2026', Banco: 'SANTA INES / 23280-7', Receita: '460,00', Despesa: '8,86' },
      { Data: '05/01/2026', Banco: 'SANTA INES / 23280-7', Receita: '4.028,64', Despesa: '24.851,06' },
    ],
  }];
  it.each([
    ['IGARAPE-AÇU / 25660-9', [1269.21, 17.19], [1520.49, 9.68]],
    ['SANTA INÊS / 23280-7', [460, 8.86], [4028.64, 24851.06]],
  ] as const)('%s', (conta, dia2, dia5) => {
    const cal = calcularCalendario(lanc, 2026, 1, 0, conta, 'Todas', 'RA');
    expect([cal[1].entradas, cal[1].saidas]).toEqual(dia2);
    expect([cal[4].entradas, cal[4].saidas]).toEqual(dia5);
    const fonte = lerFontesConferencia(fcDia, CADASTRO)[0];
    expect(fonte.formato).toBe('resumo');
    const ref = referenciaDaPlanilha(fonte, { ano: 2026, mes: 1, saldoAbertura: 0, referencia: 'pagamento', filtro: filtroConta(conta, 'Todas', 'RA'), separarTransferencias: false });
    const dias = resumoDiario(lanc, { dataInicial: '2026-01-01', dataFinal: '2026-01-31', saldoInicial: 0, filtro: filtroConta(conta, 'Todas', 'RA') }).dias;
    expect(conferirComPlanilha(dias, ref).every(d => d.ok)).toBe(true);
  });
});

describe('comparação linha a linha (Açailândia)', () => {
  const ACAI = 'AÇAILÂNDIA / 21754-9';
  const linha = (venc: string, cl: string, item: string, banco: string, valor: string, filial: string, l: number) =>
    ({ 'Data De Vencimento': venc, 'Classificação': cl, 'Plano de Contas': '', Item: item, 'Forma de Pagamento': '', Banco: banco, Competencia: '', Filial: filial, Valor: valor, 'Data do Pagamento': venc, __LINHA: l });
  const planilha = lerFontesConferencia([{ nome: 'Programação', cabecalhos: Object.values(CAMPOS), linhas: [
    linha('02/01/2026', 'RECEITAS', 'TED-TRANSF ELET DISPON REMET.CIELO', ACAI, '145,24', 'Filial - Açailândia', 36),
    linha('02/01/2026', 'RECEITAS', 'TED-TRANSF ELET DISPON REMET.CIELO', ACAI, '145,24', 'Filial - Açailândia', 37),
    linha('08/01/2026', 'REPASSES ( C )', 'TRANSF CC PARA CC FIBRA X', ACAI, '4.854,82', 'Filial - Açailândia', 1350),
    linha('06/01/2026', 'DESPESAS FINANCEIRAS', 'TARIFA', ACAI, '10,00', 'Filial - Açailândia', 900),
  ] }], CADASTRO)[0];
  const app = [
    mov(ACAI, '2026-01-02', 'RECEITAS', 145.24, { item: 'TED-TRANSF ELET DISPON REMET.CIELO', filial: 'Filial - Açailândia', id: 'IMPORT-RECEITAS-1-36' }),
    mov(ACAI, '2026-01-07', 'DESPESAS FINANCEIRAS', 10, { item: 'TARIFA', filial: 'Filial - Açailândia', id: 'app-tarifa' }),
    mov(ACAI, '2026-01-09', 'DESPESAS FINANCEIRAS', 99, { item: 'EXTRA', filial: 'Filial - Açailândia', id: 'app-extra' }),
  ];
  const r = compararLancamentos(planilha.formato === 'programacao' ? planilha.movimentos : [], app, { dataInicial: '2026-01-01', dataFinal: '2026-01-31', referencia: 'pagamento', filtro: filtroConta(ACAI, 'Todas', 'RA') });
  it('lista o que falta e sobra com o motivo', () => {
    expect(r.faltam.map(f => [f.id, f.valor, f.motivo])).toEqual([
      ['linha 37', 145.24, 'linha repetida na planilha (2×, rateio) — o app tem 1'],
      ['linha 900', 10, 'no app com outra data (07/01/2026)'],
      ['linha 1350', 4854.82, 'não está no app (não importado)'],
    ]);
    expect(r.sobram.map(s => [s.id, s.motivo])).toEqual([['app-tarifa', 'na planilha com outra data (06/01/2026)'], ['app-extra', 'não está na planilha']]);
  });
});

describe('Açailândia: acumulado do dia 9', () => {
  it('com as 7 linhas (4.854,82) que faltam no banco, o acumulado do dia 9 fecha em 549.116,55', () => {
    // No banco: abertura 338.601,29 e acumulado do dia 9 = 544.261,73 (faltam as linhas 1349–1355 da planilha de receitas, dia 8).
    const ACAI = 'AÇAILÂNDIA / 21754-9';
    const liquidoAteDia9 = 544261.73 - 338601.29;
    const base = [mov(ACAI, '2026-01-02', 'RECEITAS', Math.round(liquidoAteDia9 * 100) / 100)];
    const comFaltantes = [...base, mov(ACAI, '2026-01-08', 'REPASSES ( C )', 4854.82)];
    const acum = (lista: Movimento[]) => resumoDiario(lista, { dataInicial: '2026-01-01', dataFinal: '2026-01-31', saldoInicial: 338601.29, filtro: filtroConta(ACAI, 'Todas', 'RA') }).dias[8].acumulado;
    expect(acum(base)).toBe(544261.73);
    expect(acum(comFaltantes)).toBe(549116.55);
  });
});
