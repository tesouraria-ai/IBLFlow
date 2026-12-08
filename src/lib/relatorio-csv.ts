import { competenciaDe, sentidoDoLancamento, temSentidoDoExtrato } from './utils';
import { valorLancamento } from './utils';
import { pagoEmOutroMes } from './comparativo';
import { SEM_APROVACAO } from './aprovacoes';
import { classificacaoExibida } from './a-classificar';
import { competenciaDoRelatorio } from './relatorio-ordem';
import { formatCompetencia } from './utils';

const csvCell = (value: unknown) => `"${String(value ?? '').replace(/[\r\n]+/g, ' ').replace(/"/g, '""')}"`;
const csvNumber = (value: unknown) => Number(value ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** CSV do relatório. Na visão Competência, ordenado por competência e com os totais de receitas e despesas de cada
 *  competência no fim (mesma regra do Comparativo: coluna Competencia; vazia → mês do pagamento). */
/** Cabeçalho do relatório (CSV e Excel): mesma ordem e mesmos nomes em todas as exportações de lançamentos. */
export const CABECALHO_RELATORIO = ['Data', 'Competência', 'Vencimento', 'Classificação', 'Plano de Contas', 'Descrição', 'Forma de Pagamento', 'Banco', 'Filial', 'Valor', 'Data de Pagamento', 'Mês do pagamento', 'Pago em outro mês', 'Status', 'Origem da aprovação'] as const;
/** Índice da coluna Valor em CABECALHO_RELATORIO. */
export const COLUNA_VALOR_RELATORIO = 9;

/** Linhas do relatório com os valores brutos (valor como número; datas como texto AAAA-MM-DD ou "-").
 *  Mesma ordem do CSV: na visão Competência, ordenado por competência. `origem`: "Origem da aprovação" de cada lançamento. */
export function linhasDoRelatorio(movimentos: any[], porCompetencia: boolean, origem: (m: any) => string = () => SEM_APROVACAO): (string | number)[][] {
  const lista = porCompetencia ? [...movimentos].sort((a, b) => competenciaDoRelatorio(a).localeCompare(competenciaDoRelatorio(b))) : movimentos;
  return lista.map((m: any) => [m.dataLancamento, formatCompetencia(competenciaDoRelatorio(m)), m.dataVencimento, classificacaoExibida(m), m.planoContas || '-', m.item || '-', m.formaPagamento || '-', m.banco || '-', m.filial || '-', valorLancamento(m), m.dataPagamento || '-', m.dataPagamento ? String(m.dataPagamento).slice(0, 7) : '-', pagoEmOutroMes(m) ? 'sim' : '', m.origem === 'extrato' ? 'Executado' : m.status, origem(m)]);
}

/** CSV do relatório. Na visão Competência, ordenado por competência e com os totais de receitas e despesas de cada
 *  competência no fim (mesma regra do Comparativo: coluna Competencia; vazia → mês do pagamento). */
/** `origem`: "Origem da aprovação" de cada lançamento (última coluna, sempre presente). Sem a função: "Sem aprovação". */
export function csvRelatorio(movimentos: any[], porCompetencia: boolean, origem: (m: any) => string = () => SEM_APROVACAO): string {
  const header = CABECALHO_RELATORIO.join(';');
  const linhas = linhasDoRelatorio(movimentos, porCompetencia, origem).map(l => l.map((v, c) => csvCell(c === COLUNA_VALOR_RELATORIO ? csvNumber(v) : v)).join(';'));
  if (porCompetencia) {
    const totais = new Map<string, { r: number; d: number; outro: number }>();
    for (const m of movimentos) {
      if (!m?.classificacao && !temSentidoDoExtrato(m)) continue; // extrato sem classificação entra pelo sentido (C3)
      const c = competenciaDoRelatorio(m) || '-';
      const t = totais.get(c) ?? { r: 0, d: 0, outro: 0 };
      if (sentidoDoLancamento(m) === 'entrada') t.r += valorLancamento(m); else t.d += valorLancamento(m);
      if (pagoEmOutroMes(m)) t.outro++;
      totais.set(c, t);
    }
    linhas.push('', ['Totais por competência', 'Receitas', 'Despesas', 'Resultado', 'Pagos em outro mês'].map(csvCell).join(';'));
    for (const [c, t] of [...totais.entries()].sort()) linhas.push([c, csvNumber(t.r), csvNumber(t.d), csvNumber(t.r - t.d), t.outro].map(csvCell).join(';'));
  }
  return '\ufeff' + [header, ...linhas].join('\n');
}
