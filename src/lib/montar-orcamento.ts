// Montar orçamento: prepara o orçado do mês seguinte (M+1) a partir do mês do topo (M). Tudo por competência, com as
// mesmas exclusões do Executado (ehDespesaDoOrcamento: receitas, transferências do grupo, retiradas, vínculos do
// extrato) e sem as canceladas. Sempre o grupo inteiro (o filtro de empresa da aba Orçamento não se aplica).
// Primeira etapa: Sugestão = Projeção do mês (pago + a pagar). Avisos de parcela e tipo de plano ficam para depois.

import { somarMeses } from './comparativo';
import {
  chavePlano, ehDespesaDoOrcamento, executadoDoMes, ESTRUTURA_ORCAMENTO, GRUPO_FORA_DA_ESTRUTURA, naEstrutura, PLANO_VAZIO,
  TODAS, valorOrcado, type LinhaOrcamento,
} from './orcamento';
import { TIPOS_PADRAO, type TipoReceita } from './tipos-receita';
import { competenciaDe, valorLancamento } from './utils';

const cent = (v: number) => Math.round(v * 100) / 100;
const temPagamento = (m: any) => /^\d{4}-\d{2}-\d{2}/.test(String(m?.dataPagamento ?? ''));
/** Cancelada ou rejeitada: fora do orçamento executado. */
const cancelada = (m: any) => String(m?.situacaoPagamento ?? '').trim().toLowerCase() === 'cancelada' || m?.status === 'rejeitado';
const planoDe = (m: any) => String(m?.planoContas ?? '').trim() || PLANO_VAZIO;

export const mesSeguinte = (mes: string) => somarMeses(mes, 1);
/** M-1, M-2 e M-3 (do mais recente ao mais antigo). */
export const tresMesesAnteriores = (mes: string) => [somarMeses(mes, -1), somarMeses(mes, -2), somarMeses(mes, -3)];

export type OrigemInicial = 'gravado' | 'sugestao';
export type LinhaMontar = {
  plano: string; grupo: string;
  pago: number; aPagar: number; projecao: number; media: number; lancadoSeguinte: number; sugestao: number;
  /** Orçado já gravado em M+1 (o que a aba Orçamento lê para o grupo); undefined = nada gravado. */
  gravado?: number;
  /** Valor inicial do campo Orçamento: o gravado em M+1, quando houver; senão a sugestão. */
  inicial: number; origemInicial: OrigemInicial;
  /** "(sem plano)" não pode ser orçado: aparece só para conferência. */
  editavel: boolean;
};
export type GrupoMontar = { grupo: string; planos: LinhaMontar[] };

/** Soma por plano dos lançamentos que passam no filtro (despesa do orçamento, não cancelada, sem repetir id). */
function somaPorPlano(movimentos: any[], tipos: TipoReceita[], filtro: (m: any) => boolean): Map<string, { plano: string; valor: number }> {
  const r = new Map<string, { plano: string; valor: number }>();
  const vistos = new Set<string>();
  for (const m of movimentos ?? []) {
    if (!ehDespesaDoOrcamento(m, tipos) || cancelada(m) || !filtro(m)) continue;
    if (m?.id != null) { const k = String(m.id); if (vistos.has(k)) continue; vistos.add(k); }
    const plano = planoDe(m); const k = chavePlano(plano);
    const atual = r.get(k) ?? { plano, valor: 0 };
    atual.valor = cent(atual.valor + valorLancamento(m));
    r.set(k, atual);
  }
  return r;
}

/** Linhas da aba, na ordem da estrutura do orçamento; planos fora dela (com valor ou orçado em M+1) no fim, em
 *  "Sem grupo definido". */
export function linhasMontarOrcamento(p: {
  mes: string;
  /** Lançamentos da competência M (pagos e em aberto). */
  movimentosMes: any[];
  /** Lançamentos das competências M-1, M-2 e M-3. */
  movimentosAnteriores: any[];
  /** Lançamentos da competência M+1. */
  movimentosSeguinte: any[];
  /** Orçado gravado (orcamento_mensal) de M+1. */
  orcadoSeguinte: LinhaOrcamento[];
  tipos?: TipoReceita[];
}): GrupoMontar[] {
  const tipos = p.tipos ?? TIPOS_PADRAO;
  const seguinte = mesSeguinte(p.mes);
  const pago = executadoDoMes(p.movimentosMes, p.mes, 'competencia', TODAS, tipos);
  const aPagar = somaPorPlano(p.movimentosMes, tipos, m => competenciaDe(m) === p.mes && !temPagamento(m));
  // Média: SOMENTE o que foi pago (Executado) em cada um dos 3 meses anteriores, dividido por 3.
  const pagosAnteriores = tresMesesAnteriores(p.mes).map(mes => executadoDoMes(p.movimentosAnteriores, mes, 'competencia', TODAS, tipos));
  const lancado = somaPorPlano(p.movimentosSeguinte, tipos, m => competenciaDe(m) === seguinte);

  const linha = (plano: string, grupo: string): LinhaMontar => {
    const k = chavePlano(plano);
    const vPago = pago.get(k)?.valor ?? 0;
    const vAPagar = aPagar.get(k)?.valor ?? 0;
    const projecao = cent(vPago + vAPagar);
    const media = cent(pagosAnteriores.reduce((s, e) => s + (e.get(k)?.valor ?? 0), 0) / 3);
    const editavel = plano !== PLANO_VAZIO;
    const gravado = editavel ? valorOrcado(p.orcadoSeguinte, seguinte, 'despesa', plano, TODAS) : undefined;
    const temGravado = gravado !== undefined && gravado > 0;
    return {
      plano, grupo, pago: vPago, aPagar: vAPagar, projecao, media, lancadoSeguinte: lancado.get(k)?.valor ?? 0, sugestao: projecao,
      gravado: temGravado ? gravado : undefined, inicial: temGravado ? gravado! : projecao, origemInicial: temGravado ? 'gravado' : 'sugestao', editavel,
    };
  };

  const grupos: GrupoMontar[] = ESTRUTURA_ORCAMENTO.map(g => ({ grupo: g.grupo, planos: g.planos.map(pl => linha(pl, g.grupo)) }));
  const fora = new Map<string, string>();
  const anotar = (plano: string) => { const k = chavePlano(plano); if (!naEstrutura(plano) && !fora.has(k)) fora.set(k, plano); };
  for (const mapa of [pago, aPagar, lancado, ...pagosAnteriores]) for (const v of mapa.values()) anotar(v.plano);
  for (const l of p.orcadoSeguinte ?? []) if (l.tipo === 'despesa' && l.competencia === seguinte) anotar(l.linha);
  if (fora.size) grupos.push({ grupo: GRUPO_FORA_DA_ESTRUTURA, planos: [...fora.values()].sort((a, b) => a.localeCompare(b, 'pt-BR')).map(pl => linha(pl, GRUPO_FORA_DA_ESTRUTURA)) });
  return grupos;
}

/** Plano com algum valor (para esconder os vazios). */
export const linhaComValor = (l: LinhaMontar) => [l.pago, l.aPagar, l.media, l.lancadoSeguinte, l.gravado ?? 0].some(v => Math.abs(v) >= 0.005);

export const totaisMontar = (planos: LinhaMontar[]) => ({
  pago: cent(planos.reduce((s, l) => s + l.pago, 0)),
  aPagar: cent(planos.reduce((s, l) => s + l.aPagar, 0)),
  projecao: cent(planos.reduce((s, l) => s + l.projecao, 0)),
  media: cent(planos.reduce((s, l) => s + l.media, 0)),
  lancadoSeguinte: cent(planos.reduce((s, l) => s + l.lancadoSeguinte, 0)),
  sugestao: cent(planos.reduce((s, l) => s + l.sugestao, 0)),
});

/** Existe orçado gravado em M+1 para algum plano? (aviso na confirmação) */
export const temOrcadoGravado = (grupos: GrupoMontar[]) => grupos.some(g => g.planos.some(l => l.gravado !== undefined));

/** Linhas a gravar em M+1 (empresa "Todas"): só planos editáveis com Orçamento positivo. Zero ou vazio não entra (e o
 *  orçado já gravado desse plano fica como está). `valores` = Orçamento digitado por plano; sem entrada = inicial. */
export function linhasParaSalvar(grupos: GrupoMontar[], mes: string, valores: Record<string, number | '' | undefined>): Omit<LinhaOrcamento, 'id'>[] {
  const competencia = mesSeguinte(mes);
  const r: Omit<LinhaOrcamento, 'id'>[] = [];
  for (const g of grupos) for (const l of g.planos) {
    if (!l.editavel) continue;
    const v = l.plano in valores ? valores[l.plano] : l.inicial;
    const n = v === '' || v === undefined ? 0 : Number(v);
    if (!Number.isFinite(n) || n <= 0) continue;
    r.push({ competencia, tipo: 'despesa', linha: l.plano, grupo: l.grupo, empresa: TODAS, valor: cent(n) });
  }
  return r;
}
