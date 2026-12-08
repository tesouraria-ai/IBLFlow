import { filiaisOficiais } from '@/lib/cadastro-empresa-filial';
import { describe, it, expect } from 'vitest';
import type { ContaBancaria } from '@/lib/types';
import type { XlsxSheetData } from '@/lib/xlsx-parser';
import {
  aplicarEscolhas, CAMPOS, chaveDoArquivo, converterPlanilha, creditosDeFicha, criarCasadorDeBancos, linhasQueNaoEntram,
  resumoPorCompetenciaPagamento, totaisPorContaCompetencia,
} from '@/lib/importacao-planilha';

const BANCOS: ContaBancaria[] = [
  { id: 13, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', saldoInicial: 0 },
  { id: 15, nome: 'MARABÁ / 28463-7', empresaNome: 'RA', saldoInicial: 0 },
  { id: 143, nome: 'Ficha Sócio', tipo: 'ficha', empresaNome: 'Todas', saldoInicial: 0 },
];
const CAB = Object.values(CAMPOS); // Data De Vencimento, Classificação, Plano, Item, Forma, Banco, Competencia, Filial, Valor, Data do Pagamento
function aba(linhas: (string | number)[][], nome = 'RA'): XlsxSheetData {
  return { nome, cabecalhos: CAB, linhas: linhas.map((l, i) => ({ ...Object.fromEntries(CAB.map((c, j) => [c, l[j] ?? ''])), __LINHA: i + 2 })) };
}
const ACAI = 'AÇAILÂNDIA / 21754-9';
const L = (cls: string, item: string, banco: string, comp: string, valor: number | string, pag: string, venc = pag) =>
  [venc, cls, cls === 'RECEITAS' ? 'Cartão' : 'Energia', item, 'PIX', banco, comp, 'Filial - Açailândia', valor, pag];
const converter = (abas: XlsxSheetData[], arquivo = 'programacao_set.xlsx', lote = 'IMPORT-PLANILHA-1') =>
  converterPlanilha(abas, { lote, chave: chaveDoArquivo(arquivo), casarBanco: criarCasadorDeBancos(BANCOS) });

describe('competência como vem na planilha (não filtra pelo mês importado)', () => {
  it.each(['08/2026', 'ago/26', 'AGOSTO/2026', '2026-08', 46235 /* 01/08/2026 no Excel */])('competência %s com pagamento em setembro → 2026-08', comp => {
    const r = converter([aba([L('OUTRAS DESPESAS OPERACIONAIS', 'energia agosto', ACAI, comp as any, '1.000,00', '10/09/2026')])]);
    expect(r.descartadas).toEqual([]);
    expect(r.convertidas[0].pendencias).toEqual([]);
    expect(r.convertidas[0].movimento).toMatchObject({ competencia: '2026-08', dataPagamento: '2026-09-10', banco: ACAI });
  });

  it('competência 09 com pagamento em outubro → 2026-09', () => {
    const r = converter([aba([L('OUTRAS DESPESAS OPERACIONAIS', 'energia setembro', ACAI, '09/2026', 250, '01/10/2026')])]);
    expect(r.convertidas[0].movimento).toMatchObject({ competencia: '2026-09', dataPagamento: '2026-10-01' });
  });
});

describe('contagem: lidas = importadas + não entram (cada uma com motivo)', () => {
  const planilha = () => aba([
    L('RECEITAS', 'cartão', ACAI, '08/2026', 100, '02/09/2026'),
    L('RECEITAS', 'cartão', ACAI, '08/2026', 100, '02/09/2026'),                  // idêntica: entra também (sem deduplicação)
    L('OUTRAS DESPESAS OPERACIONAIS', 'energia', ACAI, '09/2026', 50, '15/09/2026'),
    L('OUTRAS DESPESAS OPERACIONAIS', 'energia', ACAI, '09/2026', 70, '01/10/2026'),
    L('OUTRAS DESPESAS OPERACIONAIS', 'zerada', ACAI, '09/2026', 0, '15/09/2026'), // valor zero
    L('OUTRAS DESPESAS OPERACIONAIS', 'sem data', ACAI, '09/2026', 10, '', ''),    // sem data
    L('OUTRAS DESPESAS OPERACIONAIS', 'banco desconhecido', 'BANCO X / 999-9', '09/2026', 30, '20/09/2026'), // conta não encontrada
  ]);

  it('mostra cada linha que não entra com o motivo e a soma bate com o total lido', () => {
    const r = converter([planilha()]);
    const total = r.convertidas.length + r.descartadas.length;
    expect(total).toBe(7);
    const resolvidas = aplicarEscolhas(r.convertidas, BANCOS, {}, {});
    // escopo "despesas": as 2 receitas ficam fora do escopo (com motivo); uma linha já importada antes
    const selecionadas = resolvidas.filter(l => l.tipo === 'despesa');
    const jaImportadas = new Set([selecionadas[0].movimento.id]);
    const naoEntram = linhasQueNaoEntram({ descartadas: r.descartadas, resolvidas, selecionadas, jaImportadas, escopo: 'despesas' });
    const gravar = selecionadas.filter(l => !l.pendencias.length && !jaImportadas.has(l.movimento.id));
    expect(gravar.map(l => l.movimento.valor)).toEqual([70]);
    expect(naoEntram.map(l => [l.linha, l.motivo])).toEqual([
      [2, 'fora do escopo'], [3, 'fora do escopo'], [4, 'já importada'], [6, 'descartada'], [7, 'descartada'], [8, 'pendente'],
    ]);
    expect(naoEntram.find(l => l.linha === 6)!.detalhe).toMatch(/sem valor: Valor igual a zero/);
    expect(naoEntram.find(l => l.linha === 8)!.detalhe).toMatch(/não casa com nenhuma conta/);
    expect(naoEntram.every(l => l.detalhe)).toBe(true);
    expect(gravar.length + naoEntram.length).toBe(total);
    const resumo = resumoPorCompetenciaPagamento(gravar, naoEntram);
    expect(resumo.reduce((a, x) => a + x.lidas, 0)).toBe(total);
    expect(resumo.find(x => x.competencia === '2026-08' && x.pagamento === '2026-09')).toMatchObject({ lidas: 2, importar: 0, naoEntram: 2, motivos: { 'fora do escopo': 2 } });
    expect(resumo.find(x => x.competencia === '2026-09' && x.pagamento === '2026-10')).toMatchObject({ lidas: 1, importar: 1, valorImportar: 70 });
  });

  it('escopo "tudo" sem nada importado: importa todas menos as descartadas e a pendente', () => {
    const r = converter([planilha()]);
    const resolvidas = aplicarEscolhas(r.convertidas, BANCOS, {}, {});
    const naoEntram = linhasQueNaoEntram({ descartadas: r.descartadas, resolvidas, selecionadas: resolvidas, jaImportadas: new Set() });
    const gravar = resolvidas.filter(l => !l.pendencias.length);
    expect([gravar.length, naoEntram.length]).toEqual([4, 3]);
    expect(gravar.length + naoEntram.length).toBe(7);
  });
});

describe('reimportação: chave = linha da planilha', () => {
  it('o mesmo arquivo gera os mesmos ids em outra importação; outro arquivo, ids diferentes', () => {
    const a = converter([aba([L('RECEITAS', 'x', ACAI, '09/2026', 1, '02/09/2026')], 'RA')], 'programacao_set.xlsx', 'IMPORT-PLANILHA-1');
    const b = converter([aba([L('RECEITAS', 'x', ACAI, '09/2026', 1, '02/09/2026')], 'RA')], 'programacao_set.xlsx', 'IMPORT-PLANILHA-2');
    const c = converter([aba([L('RECEITAS', 'x', ACAI, '09/2026', 1, '02/09/2026')], 'RA')], 'programacao_out.xlsx', 'IMPORT-PLANILHA-3');
    expect(a.convertidas[0].movimento.id).toMatch(/^PLAN-programacao_set-RA-L2-[0-9a-z]{6}$/); // arquivo + aba + linha + hash do conteúdo
    expect(b.convertidas[0].movimento.id).toBe(a.convertidas[0].movimento.id);
    expect(b.convertidas[0].movimento.lote).toBe('IMPORT-PLANILHA-2'); // o lote continua registrando a importação
    expect(c.convertidas[0].movimento.id).not.toBe(a.convertidas[0].movimento.id);
  });

  it('abas com nomes que viram o mesmo id não perdem linhas (sufixo)', () => {
    const r = converter([aba([L('RECEITAS', 'x', ACAI, '09/2026', 1, '02/09/2026')], 'SET.'), aba([L('RECEITAS', 'y', ACAI, '09/2026', 2, '02/09/2026')], 'SET ')]);
    expect(new Set(r.convertidas.map(l => l.movimento.id)).size).toBe(2);
    expect(r.idsRepetidos).toHaveLength(1);
  });

  it('linha Ficha Sócio válida continua gerando o crédito mesmo já importada (o crédito apagado é recriado)', () => {
    const r = converter([aba([['10/09/2026', 'DESPESAS ADMINISTRATIVAS', 'Aluguel', 'EDGAR RIBEIRO - ALUGUEL (VALOR VAI ENTRAR NA FICHA DO SÓCIO)', 'PIX', 'FICHA SÓCIO', '09/2026', 'Filial - X', 4500, '10/09/2026']], 'DEMAIS')]);
    // Aba DEMAIS sem Grupo e filial sem conta: a empresa de origem é escolhida na revisão; depois gera o crédito.
    expect(r.convertidas[0].pendencias).toEqual(['empresa']);
    expect(creditosDeFicha(r.convertidas).creditos).toEqual([]);
    // "Filial - X" não existe na RA: depois da empresa, a linha pede a filial do cadastro.
    const soEmpresa = aplicarEscolhas(r.convertidas, BANCOS, { [r.convertidas[0].movimento.id]: { empresa: 'RA' } }, {});
    expect(soEmpresa[0].pendencias).toEqual(['filial']);
    const filialRa = filiaisOficiais(BANCOS, 'RA')[0]!;
    const escolhida = aplicarEscolhas(r.convertidas, BANCOS, { [r.convertidas[0].movimento.id]: { empresa: 'RA', filial: filialRa } }, {});
    expect(escolhida[0]).toMatchObject({ pendencias: [], empresaLinha: 'RA', origemEmpresa: 'escolhida' });
    expect(escolhida[0].movimento.filial).toBe(filialRa);
    expect(creditosDeFicha(escolhida).creditos.map(c => [c.socio, c.valor, c.chave])).toEqual([['Edgar Ribeiro', 4500, '2026-09|DEMAIS|L2|450000']]);
  });
});

describe('Açailândia (RA — AÇAILÂNDIA / 21754-9), competência 08 paga em 09', () => {
  it('receita 261.122,06 e despesa 489.396,14 entram em 2026-08 (fixture com esses totais)', () => {
    const r = converter([aba([
      L('RECEITAS', 'cartão', ACAI, '08/2026', '200.000,00', '01/09/2026'),
      L('RECEITAS', 'pix', ACAI, '08/2026', '61.122,06', '02/09/2026'),
      L('OUTRAS DESPESAS OPERACIONAIS', 'fornecedor', ACAI, '08/2026', '400.000,00', '05/09/2026'),
      L('OUTRAS DESPESAS OPERACIONAIS', 'energia', ACAI, '08/2026', '89.396,14', '10/09/2026'),
      L('RECEITAS', 'cartão setembro', ACAI, '09/2026', '1.000,00', '30/09/2026'),
    ])]);
    const t = totaisPorContaCompetencia(r.convertidas);
    expect(t.find(x => x.banco === ACAI && x.competencia === '2026-08')).toMatchObject({ empresa: 'RA', receitas: 261122.06, despesas: 489396.14, qtd: 4 });
    expect(t.find(x => x.banco === ACAI && x.competencia === '2026-09')).toMatchObject({ receitas: 1000, despesas: 0 });
  });
});
