// Par da transferência Modobank → ML NET no banco: busca os candidatos do período e reclassifica os já gravados (só com
// confirmação da pessoa, feita na tela). A regra do par está em extrato-modobank.ts (planejarParesModobank).
import { supabase } from '@/integrations/supabase/client';
import { CONTA_MODOBANK, planejarParesModobank, type MovimentoPar, type PlanoParesModobank } from './extrato-modobank';
import type { Movimento } from './types';

export const CLASSIFICACAO_TRANSFERENCIA_C = { classificacao: 'REPASSES ( C )', planoContas: 'Transferencias bancarias entre filiais' };

const diaAntes = (iso: string) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };
const diaDepois = (iso: string) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };

/** Conta do cadastro é o Modobank? (pelo nome, sem diferença de caixa) */
export const ehContaModobank = (nome: string) => String(nome ?? '').trim().toUpperCase() === CONTA_MODOBANK;

export type PreparoParesModobank = {
  plano: PlanoParesModobank;
  /** Lançamentos da importação, já com a reclassificação dos pares que são novos (REPASSES ( C )). */
  novos: Movimento[];
  /** Versão e dados atuais dos lançamentos já no app que o plano reclassifica (para gravar com verificação). */
  brutos: Map<string, { updated_at: string; dados: Record<string, any> }>;
};

/** Planeja os pares da importação atual com o que já está no app no período (uma busca, só o período e só essas contas). */
export async function prepararParesModobank(p: { novos: Movimento[]; conta: string; contaEhMLNet: boolean; contasMLNet: string[] }): Promise<PreparoParesModobank> {
  const vazio: PlanoParesModobank = { novosReclassificar: [], existentesReclassificar: [], pares: [] };
  const contaEhModobank = ehContaModobank(p.conta);
  const brutos = new Map<string, { updated_at: string; dados: Record<string, any> }>();
  if (!contaEhModobank && !p.contaEhMLNet) return { plano: vazio, novos: p.novos, brutos };
  const datas = p.novos.map(m => String(m.dataPagamento ?? m.dataLancamento ?? '').slice(0, 10)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  if (!datas.length) return { plano: vazio, novos: p.novos, brutos };
  const de = diaAntes(datas[0]!);
  const ate = diaDepois(datas[datas.length - 1]!);

  let consulta = (supabase.from('movimentos') as any).select('id, updated_at, dados')
    .gte('dados->>dataPagamento', de).lte('dados->>dataPagamento', `${ate}~`);
  if (contaEhModobank) consulta = consulta.in('dados->>banco', p.contasMLNet.filter(n => !ehContaModobank(n)));
  else consulta = consulta.eq('dados->>banco', CONTA_MODOBANK).eq('dados->>classificacao', 'REPASSES ( D )');
  const { data, error } = await consulta;
  if (error) throw new Error('Não foi possível ler os lançamentos para conferir a transferência entre o Modobank e a ML NET.');

  const existentes: MovimentoPar[] = [];
  for (const r of (data ?? []) as { id: string; updated_at: string; dados: Record<string, any> }[]) {
    const d = r.dados ?? {};
    const valor = Number(d.valor ?? 0);
    const item = String(d.item ?? '');
    // Versão e dados guardados para a reclassificação (gravada só com confirmação, com a versão conferida).
    brutos.set(String(r.id), { updated_at: r.updated_at, dados: d });
    existentes.push({ id: String(r.id), item, valor, data: String(d.dataPagamento ?? '').slice(0, 10), classificacao: d.classificacao, status: d.status, conciliadoCom: d.conciliadoCom, banco: d.banco });
  }
  const novosPar: MovimentoPar[] = p.novos.map(m => ({
    id: String(m.id), item: String(m.item ?? ''), valor: Math.abs(Number(m.valor ?? 0)), data: String(m.dataPagamento ?? m.dataLancamento ?? '').slice(0, 10),
    classificacao: m.classificacao, banco: m.banco,
  }));
  const plano = planejarParesModobank(novosPar, existentes, { contaEhModobank, contaEhMLNet: p.contaEhMLNet });
  const reclassificar = new Set(plano.novosReclassificar);
  const novos = p.novos.map(m => (reclassificar.has(String(m.id)) ? { ...m, ...CLASSIFICACAO_TRANSFERENCIA_C } : m));
  return { plano, novos, brutos };
}

/** Grava a reclassificação dos lançamentos já no app (uma linha por vez, com a versão conferida). Devolve as falhas. */
export async function reclassificarExistentesModobank(
  itens: { id: string }[], brutos: Map<string, { updated_at: string; dados: Record<string, any> }>, agora: string,
): Promise<{ ok: number; falhas: { id: string; motivo: string }[] }> {
  const r = { ok: 0, falhas: [] as { id: string; motivo: string }[] };
  for (const it of itens) {
    const atual = brutos.get(it.id);
    if (!atual) { r.falhas.push({ id: it.id, motivo: 'não foi lido para reclassificar' }); continue; }
    const dados = { ...atual.dados, ...CLASSIFICACAO_TRANSFERENCIA_C };
    const { data, error } = await (supabase.from('movimentos') as any).update({ dados, updated_at: agora }).eq('id', it.id).eq('updated_at', atual.updated_at).select('id');
    if (error) r.falhas.push({ id: it.id, motivo: 'não foi possível reclassificar' });
    else if (!(data ?? []).length) r.falhas.push({ id: it.id, motivo: 'alterado no meio: não reclassificado' });
    else r.ok++;
  }
  return r;
}
