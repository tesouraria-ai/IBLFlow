// Linha de extrato já gravada: mesma conta, data, valor, Dcto. e histórico (e o mesmo sentido). Usado na gravação
// (servidor, src/lib/extrato-gravacao.functions.ts) para recusar a linha, e pelas telas de importação para buscar no
// banco — sem cache — o que já existe na conta e no período do arquivo antes de gravar.
import { lerPorChave } from './leitura-por-chave';
import { historicosParecidos, mesmoDocumento, numeroDocumento, sentido } from './conciliacao-extrato';
import { mesmaConta, numeroDaConta, valorLancamento } from './utils';
import type { Movimento } from './types';

export const MOTIVO_DUPLICADA = 'duplicada — não gravada';

const norm = (s?: string | null) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const dia = (d?: string | null) => String(d ?? '').slice(0, 10);
/** Valor do banco em centavos: o item do extrato conciliado em vínculo/grupo fica com valor 0 e o valor em valorOriginal. */
const centavos = (m: Partial<Movimento>) => {
  const v = Math.abs(Number(valorLancamento(m as Movimento)) || 0);
  const original = Math.abs(Number((m as any).valorOriginal) || 0);
  return Math.round((v || original) * 100);
};
/** Histórico do banco: o item da linha do extrato sem o sufixo " - <plano/fluxo>" que a importação acrescenta. */
export function historicoDaLinha(m: Partial<Movimento>): string {
  const item = norm(m.item);
  const i = item.lastIndexOf(' - ');
  return i > 0 ? item.slice(0, i) : item;
}

/** Mesma linha do banco? Conta, dia, valor (centavos) e sentido iguais e o mesmo documento:
 *  - Dcto. e histórico iguais; ou
 *  - Dcto. igual e históricos parecidos (o curto do PDF dentro do completo do CSV); ou
 *  - Dcto. diferente, mas o de um lado aparece no histórico do outro (PDF × CSV do Bradesco, ex.: "CONTR 006338957").
 *  Mesma regra (a) da importação (conciliacao-extrato.ts). Dcto. diferente sem essa ligação: outra operação. */
export function mesmaLinhaDoExtrato(a: Partial<Movimento>, b: Partial<Movimento>): boolean {
  const base = mesmaConta(a.banco, b.banco) && !!dia(a.dataPagamento) && dia(a.dataPagamento) === dia(b.dataPagamento)
    && centavos(a) > 0 && centavos(a) === centavos(b) && sentido(a) === sentido(b);
  if (!base) return false;
  const da = numeroDocumento(a as any); const db = numeroDocumento(b as any);
  if (da === db) return historicoDaLinha(a) === historicoDaLinha(b) || (!!da && historicosParecidos(a as any, b as any));
  return mesmoDocumento(a as any, b as any);
}

export type LinhaDuplicada = { id: string; data: string; valor: number; historico: string; documento: string; existente: string; motivo: string };

/** Separa as linhas novas das já gravadas. Cada lançamento gravado conta uma vez: um arquivo com duas linhas iguais e
 *  uma só gravada grava a outra. */
export function separarDuplicadas<T extends Partial<Movimento>>(linhas: T[], existentes: Partial<Movimento>[]): { novas: T[]; duplicadas: LinhaDuplicada[] } {
  const usados = new Set<string>();
  const novas: T[] = []; const duplicadas: LinhaDuplicada[] = [];
  for (const l of linhas) {
    const igual = existentes.find(x => !usados.has(String(x.id)) && String(x.id) !== String(l.id) && mesmaLinhaDoExtrato(l, x));
    if (!igual) { novas.push(l); continue; }
    usados.add(String(igual.id));
    duplicadas.push({ id: String(l.id), data: dia(l.dataPagamento), valor: centavos(l) / 100, historico: historicoDaLinha(l), documento: numeroDocumento(l as any), existente: String(igual.id), motivo: MOTIVO_DUPLICADA });
  }
  return { novas, duplicadas };
}

type Cliente = { from: (t: string) => any };
const escaparLike = (s: string) => s.replace(/[\\%_]/g, c => `\\${c}`);

/** Lançamentos gravados nas contas e no período (data de pagamento), lidos direto do banco — nunca do cache da tela.
 *  Conta com número (ex.: "DOM ELISEU / 29270-2") busca pelo número, para achar a mesma conta escrita de outro jeito. */
export async function buscarExistentesNoBanco(cliente: Cliente, contas: string[], de?: string, ate?: string): Promise<Partial<Movimento>[]> {
  const out = new Map<string, Partial<Movimento>>();
  if (!de || !ate) return [];
  for (const conta of [...new Set(contas.filter(Boolean))]) {
    const numero = numeroDaConta(conta);
    const padrao = numero ? `%${escaparLike(numero)}%` : escaparLike(conta);
    const dados = await lerPorChave(() => cliente.from('movimentos').select('id, dados').ilike('dados->>banco', padrao)
      .gte('dados->>dataPagamento', de).lte('dados->>dataPagamento', `${ate}~`),
      (e: any) => new Error(`Não foi possível procurar os lançamentos já gravados: ${e?.message ?? e?.code ?? 'erro'}`));
    for (const r of dados) {
      const m = { ...(r.dados as any), id: String(r.id) } as Partial<Movimento>;
      if (mesmaConta(m.banco, conta)) out.set(String(r.id), m);
    }
  }
  return [...out.values()];
}

/** Período (primeira e última data de pagamento) de um conjunto de linhas. */
export function periodoDasLinhas(linhas: Partial<Movimento>[]): { de?: string; ate?: string } {
  const datas = linhas.map(m => dia(m.dataPagamento)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  return { de: datas[0], ate: datas[datas.length - 1] };
}
