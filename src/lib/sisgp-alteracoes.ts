// Alteração que a importação da Programação SISGP faz num lançamento já validado ou selecionado para pagamento
// (situacaoPagamento "valida" ou "selecionada"). O SISGP é a fonte: valor, vencimento e descrição sobem sozinhos, e a
// situação do lançamento não muda. Cada alteração fica em dados.historicoAlteracoes (origem "programacao-sisgp"), com o
// antes e o depois, para quem aprova ver. Módulo puro: a tela de aprovação importa daqui sem carregar a lib do SISGP.
import { formatCurrency, formatDate } from './utils';

export const ORIGEM_HISTORICO_SISGP = 'programacao-sisgp';
export const AVISO_ALTERADO_SISGP_APOS_VALIDACAO = 'Alterado pelo SISGP após validação';

export type CampoMudadoSisgp = 'valor' | 'dataVencimento' | 'item';
/** Campos que mudaram (só os que mudaram): antes (`de`) e depois (`para`). */
export type MudancaSisgpAposValidacao = {
  situacao: 'valida' | 'selecionada';
  campos: { valor?: { de: number; para: number }; dataVencimento?: { de: string; para: string }; item?: { de: string; para: string } };
};

/** Um registro de `dados.historicoAlteracoes` feito pela importação SISGP. */
export type RegistroHistoricoSisgp = MudancaSisgpAposValidacao & { em: string; origem: typeof ORIGEM_HISTORICO_SISGP };

/** Registros da importação SISGP em dados.historicoAlteracoes (ignora os de outras origens e formatos antigos). */
export function historicoSisgpDoLancamento(dados: Record<string, any> | null | undefined): RegistroHistoricoSisgp[] {
  const lista = Array.isArray(dados?.historicoAlteracoes) ? dados!.historicoAlteracoes : [];
  return lista.filter((h: any) => h && h.origem === ORIGEM_HISTORICO_SISGP && h.campos && typeof h.campos === 'object');
}

/** Texto de um registro: "valor R$ 100,00 → R$ 120,00; vencimento 10/01/2027 → 15/01/2027; descrição …". */
export function textoMudancaSisgp(campos: MudancaSisgpAposValidacao['campos']): string {
  const partes: string[] = [];
  if (campos.valor) partes.push(`valor ${formatCurrency(campos.valor.de)} → ${formatCurrency(campos.valor.para)}`);
  if (campos.dataVencimento) partes.push(`vencimento ${formatDate(campos.dataVencimento.de)} → ${formatDate(campos.dataVencimento.para)}`);
  if (campos.item) partes.push(`descrição «${campos.item.de}» → «${campos.item.para}»`);
  return partes.join('; ');
}

/** Título do aviso visível (quem aprova): só quando há alteração da importação SISGP no histórico do lançamento. */
export function avisoSisgpAposValidacao(dados: Record<string, any> | null | undefined): { titulo: string; detalhes: string[] } | null {
  const registros = historicoSisgpDoLancamento(dados);
  if (!registros.length) return null;
  return { titulo: AVISO_ALTERADO_SISGP_APOS_VALIDACAO, detalhes: registros.map(r => `${formatDate(r.em.slice(0, 10))}: ${textoMudancaSisgp(r.campos)}`) };
}
