import { describe, expect, it } from 'vitest';
import { montarAbasExportacao, nomeArquivoExportacao, abaLancamentos, abaSituacaoPagamento, ROTULO_SEM_SITUACAO } from '@/lib/exportacao-lancamentos';
import { CABECALHO_RELATORIO, linhasDoRelatorio } from '@/lib/relatorio-csv';
import { gerarXlsxFormatadoAbas } from '@/lib/xlsx-writer';

const base = (x: Record<string, unknown>) => ({
  dataLancamento: '2026-08-10', dataVencimento: '2026-08-15', classificacao: 'DESPESAS', planoContas: 'Energia', item: 'Conta', formaPagamento: 'Boleto',
  banco: 'BB ML', filial: 'Matriz', valor: 100, dataPagamento: '', status: 'pendente', origem: 'manual', empresaNome: 'IBL NET', competencia: '2026-08', ...x,
});
const LISTA = [
  base({ id: 'p1', item: 'Energia jan', valor: 1000 }),                                        // pendente
  base({ id: 'v1', item: 'Energia fev', valor: 250.5, situacaoPagamento: 'valida' }),           // válida
  base({ id: 's1', item: 'Energia mar', valor: 80, situacaoPagamento: 'selecionada' }),         // selecionada
  base({ id: 'c1', item: 'Energia abr', valor: 40, situacaoPagamento: 'cancelada' }),           // cancelada
  base({ id: 'x1', item: 'Energia mai', valor: 60, dataPagamento: '2026-08-12', status: 'pago' }), // pago: sem situação de filtro
];
const NOW = new Date('2026-08-20T12:00:00Z');
const ref = (movimentos = LISTA) => ({ tela: 'contas-pagar' as const, movimentos, porCompetencia: false, origem: () => 'Sem aprovação', incluiNoTotal: (m: any) => m.situacaoPagamento !== 'cancelada', eventos: [], hoje: '2026-08-20', filtros: [['Empresa', 'IBL NET']] as [string, string][], usuario: 'ana@x', agora: NOW });

const texto = (c: any) => (c !== null && typeof c === 'object' ? c.v : c);
const abaDe = (abas: any[], nome: string) => abas.find(a => a.nome === nome)!;

describe('nomes das abas e do arquivo', () => {
  it('Contas a Pagar: Lançamentos, Situação de pagamento e Filtros; Receitas: sem a aba de situação', () => {
    expect(montarAbasExportacao(ref()).map(a => a.nome)).toEqual(['Lançamentos', 'Situação de pagamento', 'Filtros']);
    expect(montarAbasExportacao({ ...ref(), tela: 'receitas' }).map(a => a.nome)).toEqual(['Lançamentos', 'Filtros']);
  });
  it('nome do arquivo: prefixo, empresa (ou Todas), AAAA-MM e critério, sem acentos nem espaços', () => {
    expect(nomeArquivoExportacao('ContasAPagar', 'IBL NET', '2026-11', 'Caixa')).toBe('ContasAPagar_IBL_NET_2026-11_Caixa.xlsx');
    expect(nomeArquivoExportacao('Receitas', 'Todas', '2026-11', 'Competencia')).toBe('Receitas_Todas_2026-11_Competencia.xlsx');
    expect(nomeArquivoExportacao('Receitas', 'Açaílândia Ltda.', '2026-08', 'Caixa')).toBe('Receitas_Acailandia_Ltda_2026-08_Caixa.xlsx');
  });
});

describe('aba Lançamentos (mesmas colunas do CSV do Relatórios)', () => {
  it('cabeçalho igual ao do Relatórios, congelado, com filtro automático só nos lançamentos', () => {
    const a = abaLancamentos({ movimentos: LISTA, porCompetencia: false, origem: () => 'x', incluiNoTotal: () => true });
    expect(a.linhas[0]!.map(texto)).toEqual([...CABECALHO_RELATORIO]);
    expect(a.congelar).toBe(1);
    expect(a.filtro).toBe(`A1:O${LISTA.length + 1}`);
  });
  it('mesmas linhas e valores do CSV (valor como número; datas reais)', () => {
    const a = abaLancamentos({ movimentos: LISTA, porCompetencia: false, origem: () => 'x', incluiNoTotal: () => true });
    const brutas = linhasDoRelatorio(LISTA, false, () => 'x');
    brutas.forEach((l, i) => {
      const linha = a.linhas[i + 1]!;
      expect(texto(linha[9])).toBe(l[9]);                       // valor
      expect(texto(linha[5])).toBe(l[5]);                       // descrição
      expect(linha[0]).toMatchObject({ v: l[0], e: 'data' });   // data de lançamento como data
      expect(linha[9]).toMatchObject({ e: 'moeda' });
    });
  });
  it('linha de total no fim: soma só do que entra no total da tela', () => {
    const a = abaLancamentos({ movimentos: LISTA, porCompetencia: false, origem: () => 'x', incluiNoTotal: m => m.situacaoPagamento !== 'cancelada' });
    const total = a.linhas[a.linhas.length - 1]!;
    expect(texto(total[0])).toBe('Total');
    expect(texto(total[9])).toBe(1000 + 250.5 + 80 + 60);     // sem a cancelada (40)
    expect(a.filtro).toBe(`A1:O${LISTA.length + 1}`);          // o total não entra no filtro
  });
});

describe('aba Situação de pagamento', () => {
  const dentroDoTotal = (m: any) => m.situacaoPagamento !== 'cancelada';
  const a = abaSituacaoPagamento({ movimentos: LISTA, eventos: [], hoje: '2026-08-20', incluiNoTotal: dentroDoTotal });
  const resumoFim = a.linhas.findIndex(l => texto(l[0]) === 'Total geral');
  const resumo = a.linhas.slice(1, resumoFim).map(l => [texto(l[0]), texto(l[1]), texto(l[2])]);

  it('resumo na ordem Pendente, Válida, Selecionada, Cancelada e Sem situação (se houver)', () => {
    expect(resumo.map(r => r[0])).toEqual(['Pendente', 'Válida', 'Selecionada', 'Cancelada', ROTULO_SEM_SITUACAO]);
  });
  it('quantidade e valor de cada situação (a cancelada aparece no resumo)', () => {
    const porNome = Object.fromEntries(resumo.map(r => [r[0], [r[1], r[2]]]));
    expect(porNome['Pendente']).toEqual([1, 1000]);
    expect(porNome['Válida']).toEqual([1, 250.5]);
    expect(porNome['Cancelada']).toEqual([1, 40]);
    expect(porNome[ROTULO_SEM_SITUACAO]).toEqual([1, 60]);
  });
  it('Total geral fica fora das canceladas; a linha "Canceladas (fora do total)" traz quantidade e valor', () => {
    const totalGeral = a.linhas[resumoFim]!;
    expect(texto(totalGeral[1])).toBe(4);                      // sem a cancelada
    expect(texto(totalGeral[2])).toBe(1000 + 250.5 + 80 + 60); // 1390,50
    const fora = a.linhas[resumoFim + 1]!;
    expect(texto(fora[0])).toBe('Canceladas (fora do total)');
    expect(texto(fora[1])).toBe(1);
    expect(texto(fora[2])).toBe(40);
  });
  it('subtotais por situação somam o total (com a cancelada fora do total geral)', () => {
    const subtotais = a.linhas.filter(l => /^Subtotal /.test(String(texto(l[0])))).map(l => texto(l[6]) as number);
    expect(subtotais.reduce((s, v) => s + v, 0)).toBeCloseTo(1000 + 250.5 + 80 + 40 + 60, 2);
    const fimGeral = a.linhas.filter(l => texto(l[0]) === 'Total geral').pop()!;
    expect(texto(fimGeral[6])).toBe(1000 + 250.5 + 80 + 60);
  });
  it('detalhe agrupado: cada grupo tem título com a quantidade', () => {
    const titulos = a.linhas.filter(l => /\(\d+\)$/.test(String(texto(l[0])))).map(l => texto(l[0]));
    expect(titulos).toEqual(['Pendente (1)', 'Válida (1)', 'Selecionada (1)', 'Cancelada (1)', `${ROTULO_SEM_SITUACAO} (1)`]);
  });
  it('o Total geral da aba de situação é igual ao total da aba Lançamentos (mesmo critério)', () => {
    const abas = montarAbasExportacao({ ...ref(), incluiNoTotal: dentroDoTotal });
    const lan = abas.find(x => x.nome === 'Lançamentos')!;
    const totalLancamentos = texto(lan.linhas[lan.linhas.length - 1]![9]);
    const sit = abas.find(x => x.nome === 'Situação de pagamento')!;
    const totalSituacao = texto(sit.linhas.find(l => texto(l[0]) === 'Total geral')![2]);   // total do resumo
    expect(totalSituacao).toBe(totalLancamentos);
  });
});

describe('exportação completa (abas geradas pelo gerador de Excel)', () => {
  it('o arquivo traz o filtro automático e o nome definido do filtro, nas abas que têm filtro', () => {
    const bytes = gerarXlsxFormatadoAbas(montarAbasExportacao(ref()));
    const txt = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    // Contas a Pagar: 15 colunas do CSV + "Tipo de despesa" (P).
    expect(txt).toContain('<autoFilter ref="A1:P6"/>');
    expect(txt).toContain('_xlnm._FilterDatabase');
    expect(txt).toContain("'Lançamentos'!$A$1:$P$6");
  });
  it('abas sem filtro saem como antes (sem autoFilter)', () => {
    const bytes = gerarXlsxFormatadoAbas([{ nome: 'Filtros', linhas: [['Campo', 'Valor']], larguras: [10, 10] }]);
    const txt = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    expect(txt).not.toContain('autoFilter');
    expect(txt).not.toContain('_FilterDatabase');
  });
  it('aba Filtros: filtros aplicados, quantidade, total e usuário', () => {
    const f = abaDe(montarAbasExportacao(ref()), 'Filtros');
    const campos = f.linhas.slice(1).map((l: any[]) => texto(l[0]));
    expect(campos).toEqual(['Empresa', 'Linhas exportadas', 'Total (como na tela)', 'Gerado em (Brasília)', 'Usuário']);
    expect(texto(f.linhas[2]![1])).toBe(LISTA.length);
    expect(texto(f.linhas[5]![1])).toBe('ana@x');
  });
});
