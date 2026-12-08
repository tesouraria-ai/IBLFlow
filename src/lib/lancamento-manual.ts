// Lançamento manual (Novo lançamento): depois de salvar, procura no extrato da mesma conta um lançamento com o mesmo
// valor e sentido, com data no mês do vencimento (procurarNoExtrato). Só avisa: nunca bloqueia a gravação.
import { lerPorChave } from './leitura-por-chave';
import { supabase } from '@/integrations/supabase/client';
import { procurarNoExtrato } from './conciliacao-extrato';
import type { Movimento } from './types';

export const AVISO_NAO_ENCONTRADO = 'Lançado manualmente e não encontrado no app';
export const AVISO_SEM_CONTA = 'não verificado, sem conta';

export type ResultadoVerificacao = 'encontrado' | 'nao_encontrado' | 'sem_conta';

/** Itens do extrato da conta com data no mês (só leitura). */
export async function carregarExtratoDoMes(banco: string, mes: string): Promise<Partial<Movimento>[]> {
  const [a, m] = mes.split('-').map(Number);
  if (!banco || !a || !m) return [];
  const de = `${mes}-01`; const ate = `${mes}-${String(new Date(a, m, 0).getDate()).padStart(2, '0')}`;
  const dados = await lerPorChave(() => (supabase.from('movimentos') as any).select('id, dados').eq('dados->>origem', 'extrato').ilike('dados->>banco', banco)
    .gte('dados->>dataPagamento', de).lte('dados->>dataPagamento', `${ate}~`), e => e);
  return dados.map(r => ({ ...(r.dados ?? {}), id: String(r.id) }) as Partial<Movimento>);
}

/** Verifica o lançamento manual recém-salvo. Sem conta: "sem_conta" (não procura). */
export async function verificarManualNoExtrato(manual: Partial<Movimento>, carregar = carregarExtratoDoMes): Promise<ResultadoVerificacao> {
  if (!String(manual.banco ?? '').trim()) return 'sem_conta';
  const mes = String(manual.dataVencimento || manual.dataLancamento || '').slice(0, 7);
  const extratos = await carregar(String(manual.banco), mes);
  return procurarNoExtrato(manual, extratos as any) ? 'encontrado' : 'nao_encontrado';
}
