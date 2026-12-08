// Contas a Pagar: intervalos dos filtros de Vencimento e Data de pagamento, a chave de busca no servidor e os textos
// do Excel. Puro (sem tela nem banco). Vencimento e pagamento não dependem do mês do topo.
import { periodoRapido, diaAnterior, ROTULO_PERIODO, type OpcaoPeriodo } from './filtro-pagamento';
import { competenciaDe } from './utils';

export type Intervalo = { de?: string; ate?: string };
export type IntervaloFiltro = { ativo: boolean; tudo: boolean; de?: string; ate?: string };
export type ChaveBusca = { campo: 'dataVencimento' | 'dataPagamento'; tudo: boolean; de?: string; ate?: string; naoPagos?: true };

/** Filtro "Pagamento" (status) que libera Vencimento = Tudo. Os demais valores não liberam (ver podeVencimentoTudo). */
export const STATUS_QUE_LIBERAM_TUDO = ['Vencidos', 'Em aberto'] as const;
export const DICA_TUDO_INDISPONIVEL = 'Escolha Vencido ou Em aberto para ver todos os meses';
/** Tudo no Vencimento só com Vencidos ou Em aberto: a consulta vai ao servidor já só com os não pagos. */
export const podeVencimentoTudo = (statusPagamento: string): boolean => (STATUS_QUE_LIBERAM_TUDO as readonly string[]).includes(statusPagamento);

/** Vencimento: sempre ativo. Tudo = sem limite. Personalizado = as datas escolhidas. */
export function intervaloVencimento(opcao: OpcaoPeriodo, personalizado: Intervalo, hoje: string): IntervaloFiltro {
  if (opcao === 'tudo') return { ativo: true, tudo: true };
  if (opcao === 'personalizado') return { ativo: true, tudo: false, de: personalizado.de || undefined, ate: personalizado.ate || undefined };
  const p = periodoRapido(opcao, hoje);
  return { ativo: true, tudo: false, de: p?.de, ate: p?.ate };
}

/** Data de pagamento: '' = Sem filtro (não filtra). Não tem "Tudo": só períodos. */
export function intervaloPagamento(opcao: Exclude<OpcaoPeriodo, 'tudo'> | '', personalizado: Intervalo, hoje: string): IntervaloFiltro {
  if (!opcao) return { ativo: false, tudo: false };
  return intervaloVencimento(opcao, personalizado, hoje);
}

/** Chave de busca no servidor: quando há filtro de pagamento, a base é por data de pagamento (ele cobre todos os meses
 *  dos pagamentos); senão, por vencimento. Vencimento = Tudo com Vencidos/Em aberto leva "só não pagos" ao servidor.
 *  O resto dos filtros é aplicado depois, na lista. */
export function chaveDeBusca(venc: IntervaloFiltro, pag: IntervaloFiltro, statusPagamento = ''): ChaveBusca {
  if (pag.ativo) return { campo: 'dataPagamento', tudo: false, de: pag.de, ate: pag.ate };
  if (venc.tudo && podeVencimentoTudo(statusPagamento)) return { campo: 'dataVencimento', tudo: true, naoPagos: true };
  return { campo: 'dataVencimento', tudo: venc.tudo, de: venc.de, ate: venc.ate };
}

/** Competência: 'todas' ou AAAA-MM. */
export function filtrarCompetencia<T>(lista: T[], competencia: string): T[] {
  if (!competencia || competencia === 'todas') return lista;
  return lista.filter(m => competenciaDe(m as any) === competencia);
}

/** Competências presentes na lista, mais recente primeiro (opções do seletor). */
export function competenciasDaLista<T>(lista: T[]): string[] {
  return [...new Set(lista.map(m => competenciaDe(m as any)).filter(c => /^\d{4}-\d{2}$/.test(c)))].sort().reverse();
}

const br = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
/** Texto do período para a aba Filtros do Excel e para os avisos. */
export function textoPeriodo(opcao: OpcaoPeriodo | '', intervalo: IntervaloFiltro): string {
  if (!opcao) return 'Sem filtro';
  if (opcao === 'tudo') return 'Tudo';
  const rotulo = ROTULO_PERIODO[opcao];
  if (intervalo.de || intervalo.ate) {
    const de = intervalo.de ? br(intervalo.de) : '—';
    const ate = intervalo.ate ? br(intervalo.ate) : '—';
    return `${rotulo} (${de} a ${ate})`;
  }
  return rotulo;
}

/** Dia anterior a `hoje` (re-exportado para a tela). */
export { diaAnterior };
