// Gravação das linhas do extrato no servidor: relê no banco (com o cliente do próprio usuário, sob a RLS) o que já está
// gravado nas contas e no período das linhas e recusa a linha já gravada (mesma conta, data, valor, Dcto., histórico
// e sentido). Não depende do que a tela conferiu: duas abas, uma tela aberta há tempo ou uma busca que falhou na tela
// não gravam a mesma linha duas vezes.
import { createServerFn } from '@tanstack/react-start';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { buscarExistentesNoBanco, periodoDasLinhas, separarDuplicadas, type LinhaDuplicada } from './extrato-duplicadas';
import type { Movimento } from './types';
import { aplicarConciliacaoAutomatica, contasDoCadastroDb } from './conciliacao-automatica';
import { foraDaConciliacao } from './conta-conciliacao';
import { marcarSemClassificacao } from './a-classificar';

export const LIMITE_LINHAS_EXTRATO = 2000;

export type ResultadoGravacaoExtrato = { gravadas: string[]; duplicadas: LinhaDuplicada[] };

function validar(input: unknown): Movimento[] {
  const linhas = (input as { linhas?: unknown })?.linhas;
  if (!Array.isArray(linhas)) throw new Error('Nenhuma linha para gravar.');
  if (linhas.length > LIMITE_LINHAS_EXTRATO) throw new Error(`No máximo ${LIMITE_LINHAS_EXTRATO} linhas por vez.`);
  const ids = new Set<string>();
  for (const l of linhas as any[]) {
    if (!l || typeof l !== 'object') throw new Error('Linha inválida.');
    if (typeof l.id !== 'string' || !l.id || l.id.length > 200) throw new Error('Linha sem identificador.');
    if (ids.has(l.id)) throw new Error('Linha repetida no envio.');
    ids.add(l.id);
    if (l.origem !== 'extrato') throw new Error('Só linhas de extrato passam por esta gravação.');
    if (typeof l.banco !== 'string' || !l.banco.trim()) throw new Error('Linha sem conta.');
    if (!/^\d{4}-\d{2}-\d{2}/.test(String(l.dataPagamento ?? ''))) throw new Error('Linha sem data.');
    if (!Number.isFinite(Number(l.valor)) || Number(l.valor) === 0) throw new Error('Linha sem valor.');
  }
  return linhas as Movimento[];
}

/** Núcleo da gravação (testável sem o servidor). `cliente` é o Supabase do usuário (RLS de leitura e de gravação). */
export async function executarGravarLinhasExtrato(cliente: { from: (t: string) => any }, input: unknown): Promise<ResultadoGravacaoExtrato> {
  const linhas = validar(input);
  if (!linhas.length) return { gravadas: [], duplicadas: [] };
  const { de, ate } = periodoDasLinhas(linhas);
  const existentes = await buscarExistentesNoBanco(cliente, linhas.map(l => String(l.banco)), de, ate);
  const { novas, duplicadas } = separarDuplicadas(linhas, existentes);
  if (novas.length) {
    // Id repetido é ignorado: repetir o envio (ex.: depois de uma falha de rede) não duplica.
    let origem = 'USUARIO';
    try { const { data } = await (cliente as any).auth.getUser(); origem = data?.user?.email || origem; } catch { /* sem usuário: fica o padrão */ }
    const fora = foraDaConciliacao(await contasDoCadastroDb(cliente));
    // Sem classificação (nem pela regra automática): grava com a marca "classificar"; a linha não é recusada.
    const comRegra = novas.map(m => marcarSemClassificacao(aplicarConciliacaoAutomatica(m as any, String(m.id), fora, origem)));
    const { error } = await cliente.from('movimentos').upsert(comRegra.map(m => ({ id: String(m.id), dados: m as any })), { onConflict: 'id', ignoreDuplicates: true });
    if (error) throw new Error(`Não foi possível gravar o extrato: ${error.message ?? error.code ?? 'erro'}`);
  }
  return { gravadas: novas.map(m => String(m.id)), duplicadas };
}

export const gravarLinhasExtrato = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { linhas: Movimento[] }) => input)
  .handler(async ({ data, context }) => executarGravarLinhasExtrato((context as { supabase: any }).supabase, data));
