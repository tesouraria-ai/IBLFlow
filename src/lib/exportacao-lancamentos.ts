// Exportação Excel das telas Contas a Pagar e Receitas: monta as abas a partir da lista JÁ FILTRADA da tela (nenhum
// filtro é refeito aqui). Usa as mesmas linhas do CSV do Relatórios (linhasDoRelatorio/CABECALHO_RELATORIO), para o
// Excel e o CSV terem as mesmas colunas, ordem e valores.
import { CABECALHO_RELATORIO, COLUNA_VALOR_RELATORIO, linhasDoRelatorio } from './relatorio-csv';
import { competenciaDoRelatorio } from './relatorio-ordem';
import { statusPrincipal, ROTULO_STATUS_PRINCIPAL, type EventoAprovacao } from './aprovacoes-regras';
import { ROTULO_SITUACAO_FILTRO, SITUACOES_FILTRO, situacaoDoFiltro, type SituacaoFiltro } from './situacao-pagamento';
import { formatCompetencia, valorLancamento } from './utils';
import type { AbaFormatada, CelulaFormatada } from './xlsx-writer';
import { rotuloTipoDespesa } from './tipo-despesa';

export const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const ISO_DATA = /^\d{4}-\d{2}-\d{2}$/;
/** Data AAAA-MM-DD vira célula de data real; qualquer outro texto (ou "-") continua texto. */
const celulaData = (v: unknown): CelulaFormatada => (typeof v === 'string' && ISO_DATA.test(v) ? { v, e: 'data' } : (v as any) ?? '');
const celulaTexto = (v: unknown): CelulaFormatada => (v === null || v === undefined ? '' : (v as any));
const soma = (valores: number[]) => Math.round(valores.reduce((s, v) => s + v, 0) * 100) / 100;

/** Nome do arquivo: prefixo, empresa (ou Todas), AAAA-MM e critério; sem acentos nem espaços. */
export function nomeArquivoExportacao(prefixo: 'ContasAPagar' | 'Receitas', empresa: string, mesAno: string, criterio: string): string {
  const sem = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9-]+/g, '_').replace(/^_+|_+$/g, '');
  return `${prefixo}_${sem(empresa && empresa !== 'Todas' ? empresa : 'Todas') || 'Todas'}_${mesAno}_${criterio}.xlsx`;
}

/** Coluna extra da aba Lançamentos de Contas a Pagar (depois das colunas do CSV): tipo de despesa. */
export const CABECALHO_TIPO_DESPESA_EXCEL = 'Tipo de despesa';

/** Aba "Lançamentos": mesmas colunas e ordem do CSV do Relatórios, com linha de total no fim. `comTipoDespesa`: Contas a
 *  Pagar acrescenta a coluna "Tipo de despesa" no fim (o CSV do Relatórios não muda). */
export function abaLancamentos(p: { movimentos: any[]; porCompetencia: boolean; origem: (m: any) => string; incluiNoTotal: (m: any) => boolean; comTipoDespesa?: boolean }): AbaFormatada {
  const linhas = linhasDoRelatorio(p.movimentos, p.porCompetencia, p.origem);
  const extra = p.comTipoDespesa ? 1 : 0;
  // Mesma ordem que linhasDoRelatorio usa (na visão Competência, pela competência bruta): o tipo de cada linha vem do
  // lançamento de mesma posição.
  const ordem = p.porCompetencia ? [...p.movimentos].sort((a, b) => competenciaDoRelatorio(a).localeCompare(competenciaDoRelatorio(b))) : p.movimentos;
  const corpo: CelulaFormatada[][] = linhas.map((l, i) => {
    const celulas: CelulaFormatada[] = l.map((v, c) => {
      if (c === COLUNA_VALOR_RELATORIO) return { v: Number(v) || 0, e: 'moeda' };
      if (c === 0 || c === 2 || c === 10) return celulaData(v);
      return celulaTexto(v);
    });
    if (extra) celulas.push(rotuloTipoDespesa(ordem[i]));
    return celulas;
  });
  const total = soma(p.movimentos.filter(p.incluiNoTotal).map(m => valorLancamento(m)));
  const ultima = linhas.length + 1; // cabeçalho é a linha 1
  const totalLinha: CelulaFormatada[] = [...CABECALHO_RELATORIO, ...(extra ? [CABECALHO_TIPO_DESPESA_EXCEL] : [])].map((_, c) => (c === 0 ? { v: 'Total', e: 'totalVerde' } : c === COLUNA_VALOR_RELATORIO ? { v: total, e: 'moedaTotalVerde' } : ''));
  const cabecalho: CelulaFormatada[] = [...CABECALHO_RELATORIO, ...(extra ? [CABECALHO_TIPO_DESPESA_EXCEL] : [])].map(t => ({ v: t, e: 'cabecalho' }));
  const numColunas = CABECALHO_RELATORIO.length + extra;
  return {
    nome: 'Lançamentos',
    linhas: [cabecalho, ...corpo, totalLinha],
    larguras: [12, 12, 12, 22, 24, 40, 18, 18, 16, 14, 14, 13, 13, 22, 26, ...(extra ? [16] : [])],
    congelar: 1,
    // Filtro só no cabeçalho e nos lançamentos (sem a linha de total).
    filtro: `A1:${String.fromCharCode(64 + numColunas)}${ultima}`,
  };
}

/** Ordem das situações no resumo e no detalhe: Pendente, Válida, Selecionada, Enviado ao banco, Recusada, Cancelada;
 *  depois "Sem situação" (lançamento já pago ou conciliado, que não tem situação de filtro). */
export const ROTULO_SEM_SITUACAO = 'Sem situação';
const ORDEM_SITUACOES: (SituacaoFiltro | 'sem')[] = [...SITUACOES_FILTRO, 'sem'];
const rotuloDaSituacao = (s: SituacaoFiltro | 'sem') => (s === 'sem' ? ROTULO_SEM_SITUACAO : ROTULO_SITUACAO_FILTRO[s]);

/** Aba "Situação de pagamento": resumo por situação e detalhe agrupado com subtotais. O "Total geral" usa o mesmo
 *  critério da aba Lançamentos (`incluiNoTotal`), então bate com ela. As canceladas aparecem nas linhas de situação, mas
 *  ficam fora do total, numa linha própria "Canceladas (fora do total)". */
export function abaSituacaoPagamento(p: { movimentos: any[]; eventos: EventoAprovacao[]; hoje: string; incluiNoTotal: (m: any) => boolean }): AbaFormatada {
  const grupos = new Map<SituacaoFiltro | 'sem', any[]>();
  for (const m of p.movimentos) {
    const s = situacaoDoFiltro(m, p.eventos, p.hoje) ?? 'sem';
    grupos.set(s, [...(grupos.get(s) ?? []), m]);
  }
  const ordem = ORDEM_SITUACOES.filter(s => (grupos.get(s)?.length ?? 0) > 0);
  const dentro = p.movimentos.filter(p.incluiNoTotal);
  const fora = p.movimentos.filter(m => !p.incluiNoTotal(m));
  const totalDentro = soma(dentro.map(m => valorLancamento(m)));
  const totalFora = soma(fora.map(m => valorLancamento(m)));
  const linhas: CelulaFormatada[][] = [];
  // Resumo
  linhas.push([{ v: 'Situação de pagamento', e: 'cabecalho' }, { v: 'Quantidade', e: 'cabecalho' }, { v: 'Valor total', e: 'cabecalho' }]);
  for (const s of ordem) {
    const itens = grupos.get(s)!;
    linhas.push([rotuloDaSituacao(s), itens.length, { v: soma(itens.map(m => valorLancamento(m))), e: 'moeda' }]);
  }
  linhas.push([{ v: 'Total geral', e: 'totalVerde' }, { v: dentro.length, e: 'totalVerde' }, { v: totalDentro, e: 'moedaTotalVerde' }]);
  linhas.push([{ v: 'Canceladas (fora do total)', e: 'negrito' }, fora.length, { v: totalFora, e: 'moeda' }]);
  linhas.push([]);
  // Detalhe agrupado
  linhas.push(['Vencimento', 'Descrição', 'Plano', 'Banco', 'Competência', 'Filial', 'Valor', 'Data de pagamento', 'Situação de pagamento', 'Status', 'ID'].map(t => ({ v: t, e: 'cabecalho' })));
  for (const s of ordem) {
    const itens = grupos.get(s)!;
    linhas.push([{ v: `${rotuloDaSituacao(s)} (${itens.length})`, e: 'negrito' }]);
    for (const m of itens) {
      const status = ROTULO_STATUS_PRINCIPAL[statusPrincipal(m, p.eventos, p.hoje).status];
      linhas.push([
        celulaData(m.dataVencimento || '-'), celulaTexto(m.item || '-'), celulaTexto(m.planoContas || '-'), celulaTexto(m.banco || '-'),
        celulaTexto(formatCompetencia(competenciaDoRelatorio(m))), celulaTexto(m.filial || '-'),
        { v: valorLancamento(m), e: 'moeda' }, celulaData(m.dataPagamento || '-'), celulaTexto(rotuloDaSituacao(s)), celulaTexto(status), celulaTexto(m.id),
      ]);
    }
    linhas.push([{ v: `Subtotal ${rotuloDaSituacao(s)}`, e: 'negrito' }, '', '', '', '', '', { v: soma(itens.map(m => valorLancamento(m))), e: 'moedaNegrito' }]);
  }
  linhas.push([{ v: 'Total geral', e: 'totalVerde' }, '', '', '', '', '', { v: totalDentro, e: 'moedaTotalVerde' }]);
  linhas.push([{ v: 'Canceladas (fora do total)', e: 'negrito' }, '', '', '', '', '', { v: totalFora, e: 'moeda' }]);
  return { nome: 'Situação de pagamento', linhas, larguras: [26, 44, 26, 20, 14, 16, 16, 16, 22, 26, 22], congelar: 1 };
}

/** Aba "Filtros": filtros aplicados na tela, quantidade, total, data/hora (Brasília) e usuário. */
export function abaFiltros(p: { filtros: [string, string][]; linhas: number; total: number; usuario: string; agora: Date }): AbaFormatada {
  const dataHora = p.agora.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const itens: [string, CelulaFormatada][] = [
    ...p.filtros.map(([campo, valor]): [string, CelulaFormatada] => [campo, valor]),
    ['Linhas exportadas', p.linhas],
    ['Total (como na tela)', { v: p.total, e: 'moeda' }],
    ['Gerado em (Brasília)', dataHora],
    ['Usuário', p.usuario || '-'],
  ];
  return {
    nome: 'Filtros',
    linhas: [[{ v: 'Campo', e: 'cabecalho' }, { v: 'Valor', e: 'cabecalho' }], ...itens.map(([c, v]) => [c, v])],
    larguras: [34, 60],
  };
}

/** Abas na ordem: Lançamentos, (Situação de pagamento só em Contas a Pagar) e Filtros. */
export function montarAbasExportacao(p: {
  tela: 'contas-pagar' | 'receitas';
  movimentos: any[];
  porCompetencia: boolean;
  origem: (m: any) => string;
  incluiNoTotal: (m: any) => boolean;
  eventos: EventoAprovacao[];
  hoje: string;
  filtros: [string, string][];
  usuario: string;
  agora: Date;
}): AbaFormatada[] {
  const abas: AbaFormatada[] = [abaLancamentos({ movimentos: p.movimentos, porCompetencia: p.porCompetencia, origem: p.origem, incluiNoTotal: p.incluiNoTotal, comTipoDespesa: p.tela === 'contas-pagar' })];
  if (p.tela === 'contas-pagar') abas.push(abaSituacaoPagamento({ movimentos: p.movimentos, eventos: p.eventos, hoje: p.hoje, incluiNoTotal: p.incluiNoTotal }));
  abas.push(abaFiltros({ filtros: p.filtros, linhas: p.movimentos.length, total: soma(p.movimentos.filter(p.incluiNoTotal).map(m => valorLancamento(m))), usuario: p.usuario, agora: p.agora }));
  return abas;
}

export const NOMES_ABAS_CONTAS_A_PAGAR = ['Lançamentos', 'Situação de pagamento', 'Filtros'] as const;
export const NOMES_ABAS_RECEITAS = ['Lançamentos', 'Filtros'] as const;
