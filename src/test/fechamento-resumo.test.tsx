import { describe, expect, it } from 'vitest';
import {
  campoDescricaoResumo, nomesDeDescricaoResumo, sugerirDescricaoResumo,
  avisoContadoDuasVezes, campoResumoFechamento, erroFlagResumo, HISTORICO_PLANILHA, montarResumoSaldos, passaFiltroResumo, somaNosTotaisDoFechamento,
} from '@/lib/fechamento-resumo';
import { converterPlanilha, mapearCabecalhos, marcaResumoFechamento } from '@/lib/importacao-planilha';
import { abasDoFechamento, montarFechamento, periodoFechamento } from '@/lib/fechamento';
import { TIPOS_PADRAO } from '@/lib/tipos-receita';

const RECEITA_CARTAO = { classificacao: 'RECEITAS', planoContas: 'Cartão', item: 'Venda cartão', valor: 100 };
const OUTRAS_RECEITAS = { classificacao: 'RECEITAS', planoContas: 'Outras Receitas', item: 'RECEITA RENTABILIDADE', valor: 254.27 };
const REPASSE_C = { classificacao: 'REPASSES ( C )', planoContas: 'Repasse', item: 'REPASSE COELHO', valor: 5664.25 };
const DESPESA = { classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Material de escritório', item: 'Papel', valor: 50 };

describe('flag "Entra no resumo do fechamento?"', () => {
  it('lançamento que já soma nas receitas ou despesas: aviso de contar duas vezes; repasse e outras receitas podem', () => {
    expect(somaNosTotaisDoFechamento(RECEITA_CARTAO)).toBe('receita');
    expect(somaNosTotaisDoFechamento(DESPESA)).toBe('despesa');
    expect(somaNosTotaisDoFechamento(REPASSE_C)).toBeNull();
    expect(somaNosTotaisDoFechamento(OUTRAS_RECEITAS)).toBeNull();
    expect(erroFlagResumo(RECEITA_CARTAO, true)).toBe(avisoContadoDuasVezes('receita'));
    expect(erroFlagResumo(DESPESA, true)).toMatch(/já entra nas despesas e seria contado duas vezes/);
    expect(erroFlagResumo(RECEITA_CARTAO, false)).toBeNull();
    expect(erroFlagResumo(REPASSE_C, true)).toBeNull();
  });
  it('grava só quando liga ou desliga; salvar sem mexer não muda nada', () => {
    expect(campoResumoFechamento({}, true)).toEqual({ entraResumoFechamento: true });
    expect(campoResumoFechamento({ entraResumoFechamento: true }, true)).toEqual({});
    expect(campoResumoFechamento({ entraResumoFechamento: true }, false)).toEqual({ entraResumoFechamento: false });
    expect(campoResumoFechamento({}, false)).toEqual({});
  });
  it('filtro Resumo do fechamento', () => {
    expect(passaFiltroResumo({ entraResumoFechamento: true }, 'Sim')).toBe(true);
    expect(passaFiltroResumo({}, 'Sim')).toBe(false);
    expect(passaFiltroResumo({}, 'Não')).toBe(true);
    expect(passaFiltroResumo({ entraResumoFechamento: true }, 'Todos')).toBe(true);
  });
  it('importação: coluna "Resumo Fechamento" (sim/x/1) marca; linha que já soma nas receitas fica com aviso e sem a marca', () => {
    expect(['Sim', 'x', '1', 'S'].every(marcaResumoFechamento)).toBe(true);
    expect(['', 'não', '0'].some(marcaResumoFechamento)).toBe(false);
    const cab = ['Data de Vencimento', 'Classificação', 'Plano de Contas', 'Item', 'Forma de Pagamento', 'Banco', 'Competência', 'Filial', 'Valor', 'Data do Pagamento', 'Resumo Fechamento'];
    const { mapa } = mapearCabecalhos(cab);
    expect(mapa?.resumo).toBe('Resumo Fechamento');
    const linha = (classificacao: string, plano: string, item: string, resumo: string) => ({ 'Data de Vencimento': '2026-11-05', 'Classificação': classificacao, 'Plano de Contas': plano, Item: item, 'Forma de Pagamento': 'Pix', Banco: '', 'Competência': '2026-11', Filial: '', Valor: 100, 'Data do Pagamento': '', 'Resumo Fechamento': resumo });
    const r = converterPlanilha([{ nome: 'RA', cabecalhos: cab, linhas: [linha('RECEITAS', 'Outras Receitas', 'RENDIMENTO', 'x'), linha('RECEITAS', 'Cartão', 'Venda', 'sim'), linha('RECEITAS', 'Outras Receitas', 'SEM MARCA', '')] }] as any, { lote: 'L', casarBanco: Object.assign(() => null, { contas: [] }), podeMarcarResumo: true } as any);
    const por = (item: string) => r.convertidas.find(c => c.movimento.item === item)!;
    expect(por('RENDIMENTO').movimento.entraResumoFechamento).toBe(true);
    expect(por('Venda').movimento.entraResumoFechamento).toBeUndefined();
    expect(por('Venda').aviso).toMatch(/seria contado duas vezes/);
    expect(por('SEM MARCA').movimento.entraResumoFechamento).toBeUndefined();
    expect(r.resumoIgnoradas).toBe(0);
    // Analista (não é admin/aprovador): a coluna é ignorada e contada para o aviso do resumo da importação.
    const analista = converterPlanilha([{ nome: 'RA', cabecalhos: cab, linhas: [linha('RECEITAS', 'Outras Receitas', 'RENDIMENTO', 'x')] }] as any, { lote: 'L', casarBanco: Object.assign(() => null, { contas: [] }), podeMarcarResumo: false } as any);
    expect(analista.convertidas[0]!.movimento.entraResumoFechamento).toBeUndefined();
    expect(analista.resumoIgnoradas).toBe(1);
  });
});

describe('Resumo saldos', () => {
  it('10/2026 com o histórico da planilha: entradas 4.150.507,05, saídas 4.111.804,23, saldo 38.702,82 (sem ponto de partida)', () => {
    expect(HISTORICO_PLANILHA.filter(l => l.lado === 'entrada')).toHaveLength(32);
    expect(HISTORICO_PLANILHA.filter(l => l.lado === 'saida')).toHaveLength(17);
    const r = montarResumoSaldos({ mes: '2026-10', manuais: HISTORICO_PLANILHA, saldosFinais: {}, lancamentos: [], cortes: {} });
    expect(r.totalEntradas).toBe(4150507.05);
    expect(r.totalSaidas).toBe(4111804.23);
    expect(r.saldo).toBe(38702.82);
    expect([...r.entradas, ...r.saidas].some(l => /73\.283|PONTO DE PARTIDA/i.test(l.descricao) || l.valor === 73283.75)).toBe(false);
  });
  it('acumula até a competência: manual + RET.SÓCIO automática (desde 11/2026) + lançamentos marcados (crédito = entrada, débito = saída)', () => {
    const manuais = [{ competencia: '2026-10', lado: 'entrada' as const, descricao: 'SALDO', valor: 1000 }, { competencia: '2027-02', lado: 'saida' as const, descricao: 'FUTURO', valor: 1 }];
    const lancamentos = [
      { id: 'a', entraResumoFechamento: true, classificacao: 'REPASSES ( C )', planoContas: 'Repasse', item: 'REPASSE COELHO', valor: 300, competencia: '2026-11', dataPagamento: '2026-11-10' },
      { id: 'b', entraResumoFechamento: true, classificacao: 'REPASSES ( D )', planoContas: 'Repasse', item: 'CONSÓRCIO', valor: 120, competencia: '2026-12', dataPagamento: '2026-12-05' },
      { id: 'c', entraResumoFechamento: true, classificacao: 'REPASSES ( C )', planoContas: 'Repasse', item: 'NÃO PAGO', valor: 999, competencia: '2026-12', dataPagamento: '' },
      { id: 'd', entraResumoFechamento: true, classificacao: 'REPASSES ( C )', planoContas: 'Repasse', item: 'DEPOIS DO CORTE', valor: 999, competencia: '2026-12', dataPagamento: '2026-12-20' },
      { id: 'e', classificacao: 'REPASSES ( C )', planoContas: 'Repasse', item: 'SEM MARCA', valor: 999, competencia: '2026-12', dataPagamento: '2026-12-05' },
      { id: 'a', entraResumoFechamento: true, classificacao: 'REPASSES ( C )', planoContas: 'Repasse', item: 'REPASSE COELHO', valor: 300, competencia: '2026-11', dataPagamento: '2026-11-10' },
    ];
    const r = montarResumoSaldos({ mes: '2026-12', manuais, saldosFinais: { '2026-10': 5, '2026-11': 2000, '2026-12': -700 }, lancamentos, cortes: { '2026-11': '2026-11-30', '2026-12': '2026-12-15' } });
    expect(r.entradas.map(l => [l.competencia, l.descricao, l.valor])).toEqual([['2026-10', 'SALDO', 1000], ['2026-11', 'REPASSE', 300], ['2026-11', 'SALDO GRUPO 11/2026', 2000]]);   // sem descrição no resumo: o plano (sugestão)
    expect(r.saidas.map(l => [l.competencia, l.descricao, l.valor])).toEqual([['2026-12', 'RECEITA CONSÓRCIOS', 120], ['2026-12', 'RET.SÓCIO MÊS 12/2026', 700]]);
    expect(r.saldo).toBe(3300 - 820);
  });
  it('linha automática: positivo → ENTRADAS "SALDO GRUPO"; negativo → SAÍDAS "RET.SÓCIO MÊS" em módulo; em andamento "(parcial)"; histórico manual não muda', () => {
    const manuais = [{ competencia: '2026-10', lado: 'saida' as const, descricao: 'RET.SÓCIO MÊS 10/2026', valor: 50 }];
    const r = montarResumoSaldos({ mes: '2027-01', manuais, saldosFinais: { '2026-11': 1500.5, '2026-12': -320.1, '2027-01': 80 }, lancamentos: [], cortes: {}, parciais: ['2027-01'] });
    expect(r.entradas.map(l => [l.descricao, l.valor])).toEqual([['SALDO GRUPO 11/2026', 1500.5], ['SALDO GRUPO 01/2027 (parcial)', 80]]);
    expect(r.saidas.map(l => [l.descricao, l.valor])).toEqual([['RET.SÓCIO MÊS 10/2026', 50], ['RET.SÓCIO MÊS 12/2026', 320.1]]);
    const neg = montarResumoSaldos({ mes: '2026-11', manuais: [], saldosFinais: { '2026-11': -10 }, lancamentos: [], cortes: {}, parciais: ['2026-11'] });
    expect(neg.saidas.map(l => [l.descricao, l.valor])).toEqual([['RET.SÓCIO MÊS 11/2026 (parcial)', 10]]);
  });

  it('montarFechamento: mês atual e 1ª quinzena ficam "(parcial)"; mês já encerrado não', () => {
    const fichas = { fichas: [], lancamentos: [], ajustes: [], movimentos: [], fechamentos: [], saldosIniciais: [] };
    const movs = [{ id: 'r1', classificacao: 'RECEITAS', planoContas: 'Cartão', item: 'Venda', valor: 1000, competencia: '2026-11', dataPagamento: '2026-11-05', empresaNome: 'RA' }];
    const desc = (mes: string, tipo: 'mes' | 'quinzena', hoje: string) => montarFechamento({ periodo: periodoFechamento(mes, tipo, hoje), hoje, base: [], tipos: TIPOS_PADRAO, orcamento: [], movimentos: movs, fichas, resumoManual: [] } as any).resumoSaldos.entradas.map(l => l.descricao);
    expect(desc('2026-11', 'mes', '2026-11-20')).toEqual(['SALDO GRUPO 11/2026 (parcial)']);
    expect(desc('2026-11', 'quinzena', '2026-12-20')).toEqual(['SALDO GRUPO 11/2026 (parcial)']);
    expect(desc('2026-11', 'mes', '2026-12-20')).toEqual(['SALDO GRUPO 11/2026']);
  });

  it('montarFechamento: RET.SÓCIO do mês = saldo final geral; aba RESUMO SALDOS no Excel com os totais', () => {
    const periodo = periodoFechamento('2026-11', 'mes', '2026-12-10');
    const f = montarFechamento({
      periodo, hoje: '2026-12-10', base: [], tipos: TIPOS_PADRAO, orcamento: [],
      movimentos: [
        { id: 'r1', classificacao: 'RECEITAS', planoContas: 'Cartão', item: 'Venda', valor: 1000, competencia: '2026-11', dataPagamento: '2026-11-05', empresaNome: 'RA' },
        { id: 'd1', classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Material', item: 'Papel', valor: 400, competencia: '2026-11', dataPagamento: '2026-11-06', empresaNome: 'RA' },
        { id: 'x1', entraResumoFechamento: true, classificacao: 'REPASSES ( C )', planoContas: 'Repasse', item: 'REPASSE TESTE', descricaoResumoFechamento: 'REPASSE TESTE', valor: 50, competencia: '2026-11', dataPagamento: '2026-11-07', empresaNome: 'RA' },
      ],
      fichas: { fichas: [], lancamentos: [], ajustes: [], movimentos: [], fechamentos: [], saldosIniciais: [] },
      resumoManual: HISTORICO_PLANILHA,
    } as any);
    const saldoFinal = f.resultado.saldoFinal;
    // 11/2026 visto em 10/12/2026: mês fechado (sem "parcial"); saldo positivo → SALDO GRUPO em entradas.
    expect(saldoFinal).toBeGreaterThan(0);
    expect(f.resumoSaldos.entradas.find(l => l.descricao === 'SALDO GRUPO 11/2026')?.valor).toBe(saldoFinal);
    expect(f.resumoSaldos.entradas.find(l => l.descricao === 'REPASSE TESTE')?.valor).toBe(50);
    expect(f.resumoSaldos.totalEntradas).toBe(Math.round((4150507.05 + saldoFinal + 50) * 100) / 100);
    // A flag não muda receitas nem despesas.
    expect(f.receitas.total).toBe(f.resultado.receitas);
    expect(f.despesas.some((m: any) => m.id === 'x1')).toBe(false);
    const aba = abasDoFechamento(f).find(a => a.nome === 'RESUMO SALDOS')!;
    expect(aba.linhas[0]![0]).toMatchObject({ v: 'RECEITA' });
    expect(aba.linhas[0]![4]).toMatchObject({ v: 'DESPESA' });
    const linhaTotal = aba.linhas.findIndex(l => l[0]?.v === 'TOTAL RECEITA');
    expect(aba.linhas[linhaTotal]![2]).toMatchObject({ v: f.resumoSaldos.totalEntradas });
    expect(aba.linhas[linhaTotal]![6]).toMatchObject({ v: f.resumoSaldos.totalSaidas });
    expect(aba.linhas[linhaTotal + 2]![0]).toMatchObject({ v: 'SALDO ACUMULADO CAIXA' });
    expect(aba.linhas[linhaTotal + 2]![2]).toMatchObject({ v: f.resumoSaldos.saldo });
    // Sem o quadro "Fichas dos sócios": só ENTRADAS, SAÍDAS e o rodapé.
    expect(aba.linhas.flat().some(c => /SÓCIO$|SALDO INICIAL$|SITUAÇÃO/.test(String(c?.v ?? '')))).toBe(false);
    expect(Math.max(...aba.linhas.map(l => l.length))).toBeLessThanOrEqual(7);
    expect(aba.mesclas).toEqual(expect.arrayContaining(['A1:C1', 'E1:G1', `A${linhaTotal + 1}:B${linhaTotal + 1}`]));
  });
});

describe('Excel: gráficos da aba RESULTADOS FINANCEIROS GERAL', () => {
  const f = () => montarFechamento({
    periodo: periodoFechamento('2026-11', 'mes', '2026-12-10'), hoje: '2026-12-10', base: [], tipos: TIPOS_PADRAO, orcamento: [],
    movimentos: [
      { id: 'r1', classificacao: 'RECEITAS', planoContas: 'Cartão', item: 'Venda', valor: 1000, competencia: '2026-11', dataPagamento: '2026-11-05', empresaNome: 'RA' },
      { id: 'r2', classificacao: 'RECEITAS', planoContas: 'Cartão', item: 'Venda', valor: 900, competencia: '2026-11', dataPagamento: '2026-11-05', empresaNome: 'IBL NET' },
      { id: 'r3', classificacao: 'RECEITAS', planoContas: 'Cartão', item: 'Venda', valor: 100, competencia: '2026-11', dataPagamento: '2026-11-05', empresaNome: 'NET PARA' },
      { id: 'd1', classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: 'Energia', valor: 400, competencia: '2026-11', dataPagamento: '2026-11-06', empresaNome: 'RA' },
      { id: 'd2', classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: 'Energia', valor: 300, competencia: '2026-11', dataPagamento: '2026-11-06', empresaNome: 'NET PARA' },
    ],
    fichas: { fichas: [], lancamentos: [], ajustes: [], movimentos: [], fechamentos: [], saldosIniciais: [] }, resumoManual: [],
  } as any);
  it('7 gráficos (5 de colunas a partir da coluna D + 2 pizzas), séries apontando para células da aba', () => {
    const R = abasDoFechamento(f()).find(a => a.nome === 'RESULTADOS FINANCEIROS GERAL')!;
    const g = R.graficos!;
    expect(g.map(x => [x.tipo, x.titulo])).toEqual([
      ['colunas', 'RECEITA POR FILIAL'], ['colunas', 'RECEITA MENSAL 2026'], ['colunas', 'DESPESA POR FILIAL'], ['colunas', 'DESPESA MENSAL 2026'],
      ['pizza', 'MARGENS FINANCEIRAS'], ['pizza', 'PERCENTUAL DE LUCROS'], ['colunas', 'DESPESA POR CLASSIFICAÇÃO'],
    ]);
    expect(g.filter(x => x.tipo === 'colunas').every(x => x.de.col === 3)).toBe(true);
    const celula = (ref: string) => { const m = /^([A-Z])(\d+)$/.exec(ref)!; return R.linhas[Number(m[2]) - 1]![m[1]!.charCodeAt(0) - 65]; };
    // 1.1: categorias = empresas da tabela (IBL NET e NET PARA separadas), valores = receitas
    const [c1, c2] = g[0]!.categorias.split(':'); const [v1] = g[0]!.valores.split(':');
    expect(celula(c1!)?.v).toBe(f().receitas.porEmpresa[0]!.empresa);
    expect(celula(v1!)?.v).toBe(f().receitas.porEmpresa[0]!.total);
    expect(Number(c2!.slice(1)) - Number(c1!.slice(1)) + 1).toBe(f().receitas.porEmpresa.length);
  });
  it('pizzas: dados em M:N por fórmula; PERCENTUAL DE LUCROS só com lucro positivo; negativos listados abaixo', () => {
    const fe = f();
    const R = abasDoFechamento(fe).find(a => a.nome === 'RESULTADOS FINANCEIROS GERAL')!;
    const pizza = R.graficos!.find(x => x.titulo === 'PERCENTUAL DE LUCROS')!;
    const [a, b] = pizza.valores.split(':').map(x => Number(x.slice(1)));
    const nomes = Array.from({ length: b! - a! + 1 }, (_, i) => R.linhas[a! - 1 + i]![12]);
    expect(nomes.map(c => c?.v)).toEqual(['IBL NET', 'RA']);             // NET PARA (100 − 300) fica fora
    expect(nomes.every(c => /^B\d+$/.test(String(c?.f)))).toBe(true);
    expect(R.linhas[a! - 1]![13]).toMatchObject({ v: 900, f: expect.stringMatching(/^E\d+$/) });
    const texto = R.linhas.flat().map(c => String(c?.v ?? ''));
    expect(texto).toContain('Fora do gráfico (lucro bruto negativo):');
    expect(texto).toContain('NET PARA');
    const margens = R.graficos!.find(x => x.titulo === 'MARGENS FINANCEIRAS')!;
    const [m1, m2] = margens.valores.split(':').map(x => Number(x.slice(1)));
    expect([R.linhas[m1! - 1]![13], R.linhas[m2! - 1]![13]]).toMatchObject([{ v: fe.resultado.despesas, f: expect.stringMatching(/^D\d+$/) }, { v: fe.resultado.lucroBruto, f: expect.stringMatching(/^MAX\(0,E\d+\)$/) }]);
  });
  it('arquivo .xlsx: um desenho com 7 gráficos (chartN.xml) e as referências às células', async () => {
    const { gerarXlsxFormatadoAbas } = await import('@/lib/xlsx-writer');
    const bytes = gerarXlsxFormatadoAbas(abasDoFechamento(f()) as any);
    const texto = new TextDecoder('latin1').decode(bytes);
    for (let i = 1; i <= 7; i++) expect(texto).toContain(`xl/charts/chart${i}.xml`);
    expect(texto).not.toContain('xl/charts/chart8.xml');
    expect(texto).toContain('xl/drawings/drawing1.xml');
  });
});

describe('agrupamento dos lançamentos marcados por "Descrição no resumo"', () => {
  const L = (id: string, x: Record<string, unknown>) => ({ id, entraResumoFechamento: true, classificacao: 'RECEITAS', planoContas: 'Outras Receitas', valor: 10, competencia: '2026-11', dataPagamento: '2026-11-10', empresaNome: 'RA', banco: 'BRADESCO RA', ...x });
  it('sugestão: RENTAB/RENDIMENTO/APLIC, CONSORCIO, POUPANÇA/RESGATE; sem regra, o plano em maiúsculas', () => {
    expect(sugerirDescricaoResumo({ item: 'RENTAB.INVEST FACILCRED' })).toBe('RECEITA RENTABILIDADE');
    expect(sugerirDescricaoResumo({ item: 'Rendimento aplicação' })).toBe('RECEITA RENTABILIDADE');
    expect(sugerirDescricaoResumo({ item: 'APLIC.INVEST FACIL' })).toBe('RECEITA RENTABILIDADE');
    expect(sugerirDescricaoResumo({ item: 'BRAD CONSORCIOS 0026' })).toBe('RECEITA CONSÓRCIOS');
    expect(sugerirDescricaoResumo({ item: 'RESGATE AUTOMATICO' })).toBe('RESGATE AUTOMÁTICO POUPANÇA');
    expect(sugerirDescricaoResumo({ item: 'Transf. poupança' })).toBe('RESGATE AUTOMÁTICO POUPANÇA');
    expect(sugerirDescricaoResumo({ item: 'TED recebida', planoContas: 'Repasse Coelho' })).toBe('REPASSE COELHO');
  });
  it('agrupa por competência + lado + descrição (N lançamentos, soma); itens por empresa; sem descrição usa a sugestão e é listado; totais iguais', () => {
    const lancamentos = [
      L('a', { item: 'RENTAB.INVEST FACILCRED', valor: 10.5 }),
      L('b', { item: 'RENDIMENTO POUPANCA', valor: 4.5, empresaNome: 'IBL NET', descricaoResumoFechamento: 'receita rentabilidade' }),
      L('c', { item: 'APLIC AUTOMATICA', valor: 5, competencia: '2026-12', dataPagamento: '2026-12-05' }),
      L('d', { item: 'BRAD CONSORCIOS', valor: 7, empresaNome: 'IBL NET', descricaoResumoFechamento: 'RECEITA CONSÓRCIOS' }),
    ];
    const r = montarResumoSaldos({ mes: '2026-12', manuais: [], saldosFinais: {}, lancamentos, cortes: {} });
    expect(r.entradas.map(l => [l.competencia, l.descricao, l.valor, l.itens?.length])).toEqual([
      ['2026-11', 'RECEITA CONSÓRCIOS', 7, 1], ['2026-11', 'RECEITA RENTABILIDADE', 15, 2], ['2026-12', 'RECEITA RENTABILIDADE', 5, 1],
    ]);
    const rent = r.entradas[1]!;
    expect(rent.itens!.map(x => [x.empresa, x.id, x.banco, x.data])).toEqual([['IBL NET', 'b', 'BRADESCO RA', '2026-11-10'], ['RA', 'a', 'BRADESCO RA', '2026-11-10']]);
    expect(r.semDescricao.map(x => x.id)).toEqual(['a', 'c']);
    expect(r.totalEntradas).toBe(27);                                         // 10,5 + 4,5 + 5 + 7: total não muda
  });
  it('campo a gravar: só com a flag marcada e quando muda (maiúsculas)', () => {
    expect(campoDescricaoResumo({}, 'receita rentabilidade', true)).toEqual({ descricaoResumoFechamento: 'RECEITA RENTABILIDADE' });
    expect(campoDescricaoResumo({ descricaoResumoFechamento: 'RECEITA RENTABILIDADE' }, 'RECEITA RENTABILIDADE', true)).toEqual({});
    expect(campoDescricaoResumo({}, 'X', false)).toEqual({});
    expect(campoDescricaoResumo({}, '  ', true)).toEqual({});
    expect(nomesDeDescricaoResumo([{ descricaoResumoFechamento: 'repasse coelho' }])).toEqual(['RECEITA CONSÓRCIOS', 'RECEITA RENTABILIDADE', 'REPASSE COELHO', 'RESGATE AUTOMÁTICO POUPANÇA']);
  });
  it('Excel: só as linhas agrupadas (Mês | Plano de contas | Valor), sem o detalhe', () => {
    const periodo = periodoFechamento('2026-11', 'mes', '2026-12-10');
    const f = montarFechamento({ periodo, hoje: '2026-12-10', base: [], tipos: TIPOS_PADRAO, orcamento: [], resumoManual: [],
      movimentos: [L('a', { item: 'RENTAB.INVEST', valor: 10 }), L('b', { item: 'RENTAB.INVEST', valor: 20, empresaNome: 'IBL NET' })],
      fichas: { fichas: [], lancamentos: [], ajustes: [], movimentos: [], fechamentos: [], saldosIniciais: [] } } as any);
    const aba = abasDoFechamento(f).find(a => a.nome === 'RESUMO SALDOS')!;
    expect(aba.linhas[1]![1]).toMatchObject({ v: 'PLANO DE CONTAS' });
    const textos = aba.linhas.map(l => l[1]?.v);
    expect(textos.filter(t => t === 'RECEITA RENTABILIDADE')).toHaveLength(1);
    expect(aba.linhas.find(l => l[1]?.v === 'RECEITA RENTABILIDADE')![2]).toMatchObject({ v: 30 });
    expect(textos).not.toContain('RENTAB.INVEST');
  });
});

// ---------- Tela: expandir por empresa e por lançamento ----------
import { cleanup, fireEvent, render } from '@testing-library/react';
import { ResumoSaldosFechamento } from '@/components/fechamento-resumo-saldos';

describe('guia Resumo saldos: linha agrupada expande por empresa e lançamentos', () => {
  it('clique na linha → empresas (N lançamentos · total); clique na empresa → lançamentos; clique de novo recolhe; sem descrição listados ao admin', () => {
    cleanup();
    const L = (id: string, x: Record<string, unknown>) => ({ id, entraResumoFechamento: true, classificacao: 'RECEITAS', planoContas: 'Outras Receitas', valor: 10, competencia: '2026-11', dataPagamento: '2026-11-10', empresaNome: 'RA', banco: 'BRADESCO RA', ...x });
    const f = montarFechamento({ periodo: periodoFechamento('2026-11', 'mes', '2026-12-10'), hoje: '2026-12-10', base: [], tipos: TIPOS_PADRAO, orcamento: [], resumoManual: [],
      movimentos: [L('a', { item: 'RENTAB.INVEST', valor: 10 }), L('b', { item: 'RENTAB.INVEST X', valor: 20, empresaNome: 'IBL NET', descricaoResumoFechamento: 'RECEITA RENTABILIDADE' }), L('c', { item: 'RENTAB.INVEST Y', valor: 5 })],
      fichas: { fichas: [], lancamentos: [], ajustes: [], movimentos: [], fechamentos: [], saldosIniciais: [] } } as any);
    render(<ResumoSaldosFechamento f={f} manual={{ linhas: [], disponivel: true }} isAdmin onGravado={() => {}} />);
    const linha = document.querySelector('[data-linha-agrupada="RECEITA RENTABILIDADE"]') as HTMLElement;
    expect(linha.textContent).toMatch(/RECEITA RENTABILIDADE\(3 lançamentos\)R\$\s?35,00/);
    expect(document.querySelector('[data-empresa-resumo]')).toBeNull();
    fireEvent.click(linha);
    const empresas = [...document.querySelectorAll('[data-empresa-resumo]')].map(e => e.textContent);
    expect(empresas).toEqual([expect.stringMatching(/IBL NET · 1 lançamento.*20,00/), expect.stringMatching(/RA · 2 lançamentos.*15,00/)]);
    fireEvent.click(document.querySelector('[data-empresa-resumo="RA"]')!);
    expect([...document.querySelectorAll('[data-lancamento-resumo]')].map(e => e.getAttribute('data-lancamento-resumo'))).toEqual(['a', 'c']);
    expect(document.querySelector('[data-lancamento-resumo="a"]')!.textContent).toMatch(/10\/11\/2026.*RENTAB\.INVEST.*BRADESCO RA.*10,00/);
    fireEvent.click(document.querySelector('[data-empresa-resumo="RA"]')!);
    expect(document.querySelector('[data-lancamento-resumo]')).toBeNull();
    fireEvent.click(linha);
    expect(document.querySelector('[data-empresa-resumo]')).toBeNull();
    expect(document.querySelector('[data-sem-descricao-resumo]')!.textContent).toMatch(/^2 lançamento\(s\) marcado\(s\) sem "Descrição no resumo" definida/);
    expect(document.querySelector('[data-total="TOTAL RECEITA"]')!.textContent).toMatch(/35,00/);
  });
});

