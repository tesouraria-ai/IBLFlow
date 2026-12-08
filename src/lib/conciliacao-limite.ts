// Limite de diferença por lançamento na conciliação (vale na tela e no lote do servidor). Sem dependências de tela ou
// de banco: o servidor importa este módulo.
// - Analista concilia com diferença, com motivo obrigatório, desde que a diferença de CADA lançamento ajustado não
//   passe de R$ 500,00. Acima disso, só o administrador confirma.
// - Lote (várias linhas dos dois lados): cada lançamento interno é casado com uma linha do banco (mesmo sentido, valor
//   mais próximo, depois a data mais próxima) e a diferença de cada par é checada.

import type { Movimento } from './types';
import { planoHerdado, sentido } from './conciliacao-extrato';
import { formatCurrency, valorLancamento } from './utils';

export const LIMITE_DIFERENCA_ANALISTA = 500;
export const MOTIVOS_DIFERENCA = ['tarifa', 'juros', 'desconto', 'valor_a_mais', 'outro'] as const;

type M = Partial<Movimento> & { id?: string; dataReferencia?: string };
const cent = (v: number) => Math.round(v * 100) / 100;
const dia = (d?: string | null) => (/^\d{4}-\d{2}-\d{2}/.test(String(d ?? '')) ? String(d).slice(0, 10) : '');
const comSinal = (m: M) => (sentido(m as Movimento) === 'entrada' ? 1 : -1) * Math.abs(valorLancamento(m as Movimento));
const dataDe = (m: M) => dia(m.dataReferencia) || dia(m.dataPagamento) || dia(m.dataLancamento);
const distanciaDias = (a: string, b: string) => (a && b ? Math.abs(new Date(a).getTime() - new Date(b).getTime()) / 864e5 : 9999);

export type ParLote = { internoId: string; extratoId: string; valorInterno: number; valorExtrato: number; diferenca: number };

/** Casa cada lançamento interno com uma linha do banco (um para um). Sobras = sem par. */
export function parearLote(banco: M[], internos: M[]): { pares: ParLote[]; sobrasBanco: string[]; sobrasInterno: string[] } {
  const livres = new Set(banco.map(b => String(b.id)));
  const pares: ParLote[] = [];
  const ordenados = [...internos].sort((a, b) => Math.abs(comSinal(b)) - Math.abs(comSinal(a)));
  const sobrasInterno: string[] = [];
  for (const i of ordenados) {
    const vi = comSinal(i);
    const candidatos = banco.filter(b => livres.has(String(b.id)) && Math.sign(comSinal(b)) === Math.sign(vi));
    if (!candidatos.length) { sobrasInterno.push(String(i.id)); continue; }
    candidatos.sort((a, b) => Math.abs(comSinal(a) - vi) - Math.abs(comSinal(b) - vi) || distanciaDias(dataDe(a), dataDe(i)) - distanciaDias(dataDe(b), dataDe(i)));
    const e = candidatos[0];
    livres.delete(String(e.id));
    pares.push({ internoId: String(i.id), extratoId: String(e.id), valorInterno: vi, valorExtrato: comSinal(e), diferenca: cent(comSinal(e) - vi) });
  }
  return { pares, sobrasBanco: [...livres], sobrasInterno };
}

/** Âncora (lançamento interno) de cada linha do banco de um lote: o interno pareado (valor e sinal, o mais próximo);
 *  sem par, `padrao` (o primeiro interno do lote; sem ele, o próprio lote). Usada pela tela e pelo servidor. */
export function ancorasDoLote(banco: M[], internos: M[], padrao: string): Map<string, string> {
  const ancoras = new Map<string, string>();
  const { pares } = parearLote(banco, internos);
  for (const par of pares) ancoras.set(par.extratoId, par.internoId);
  for (const e of banco) { const k = String(e.id); if (!ancoras.has(k)) ancoras.set(k, padrao); }
  return ancoras;
}

export const msgLimite = (diferenca: number, descricao: string) =>
  `Diferença de ${formatCurrency(Math.abs(diferenca))} no lançamento ${descricao} excede o limite de ${formatCurrency(LIMITE_DIFERENCA_ANALISTA)} para analista. Solicite ao administrador.`;

/** Mensagens de bloqueio (vazio = dentro do limite ou administrador). */
export function checarLimite(ajustes: { descricao: string; diferenca: number }[], isAdmin: boolean): string[] {
  if (isAdmin) return [];
  return ajustes.filter(a => Math.abs(a.diferenca) > LIMITE_DIFERENCA_ANALISTA + 1e-9).map(a => msgLimite(a.diferenca, a.descricao));
}

/** Conciliação em lote: plano (e classificação) que cada linha do extrato SEM plano herda. Só com par ÚNICO e EXATO:
 *  um único lançamento do lote com o mesmo sentido, o mesmo valor ao centavo e a mesma data, e essa linha é a única do
 *  banco que casa com ele. Sem par único e exato (nenhum, ou mais de um candidato de um dos lados): fica em branco. */
export function planosHerdadosNoLote(banco: M[], internos: M[]): Map<string, Partial<M>> {
  const out = new Map<string, Partial<M>>();
  const centavos = (m: M) => Math.round(comSinal(m) * 100);
  const casa = (e: M, i: M) => centavos(e) === centavos(i) && !!dataDe(e) && dataDe(e) === dataDe(i);
  for (const e of banco) {
    if (String(e.planoContas ?? '').trim() && String(e.classificacao ?? '').trim()) continue; // nada a herdar
    const candidatos = internos.filter(i => casa(e, i));
    if (candidatos.length !== 1) continue;
    const par = candidatos[0];
    if (banco.filter(b => casa(b, par)).length !== 1) continue;
    const herdado = planoHerdado(e as any, par as any);
    if (Object.keys(herdado).length) out.set(String(e.id), herdado as Partial<M>);
  }
  return out;
}
