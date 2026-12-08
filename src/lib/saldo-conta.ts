// Saldo dia a dia de UMA conta no mês, pela função saldo_diario_conta (migração 20261104090100): o banco devolve
// ~30 linhas (receitas, despesas, resultado e acumulado a partir do saldo inicial). Cache dos 3 últimos pedidos.
import { supabase } from '@/integrations/supabase/client';
import type { DataReferencia } from './calendar-utils';

export type SaldoDia = { dia: string; receitas: number; despesas: number; resultado: number; acumulado: number; quantidade: number };
export type SaldoConta = { dias: SaldoDia[]; saldoAbertura: number };

const LIMITE = 3;
const cache = new Map<string, Promise<SaldoConta | null>>();
let funcaoAusente = false;

export function limparCacheSaldoConta() { cache.clear(); funcaoAusente = false; }

/** null quando a função ainda não existe no banco (o app usa o cálculo anterior). */
export function buscarSaldoDiarioConta(mes: string, contaId: number, referencia: DataReferencia): Promise<SaldoConta | null> {
  if (funcaoAusente) return Promise.resolve(null);
  const chave = `${mes}|${contaId}|${referencia}`;
  const salvo = cache.get(chave);
  if (salvo) { cache.delete(chave); cache.set(chave, salvo); return salvo; } // mais recente no fim
  const inicio = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const tarefa = (async () => {
    const { data, error } = await (supabase as any).rpc('saldo_diario_conta', { _mes: mes, _conta_id: contaId, _referencia: referencia });
    if (error || !Array.isArray(data)) {
      if (error && (error.code === 'PGRST202' || /function .* does not exist|Could not find the function/i.test(error.message ?? ''))) funcaoAusente = true;
      cache.delete(chave);
      return null;
    }
    const dias: SaldoDia[] = data.map((r: any) => ({
      dia: String(r.dia).slice(0, 10), receitas: Number(r.receitas) || 0, despesas: Number(r.despesas) || 0,
      resultado: Number(r.resultado) || 0, acumulado: Number(r.acumulado) || 0, quantidade: Number(r.quantidade) || 0,
    }));
    try {
      if (typeof localStorage === 'undefined' || localStorage.getItem('cf-medir') !== '0') {
        console.info(`[ConciliaFlow] saldo da conta ${contaId} ${mes} (função do banco): ${Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - inicio)} ms · ${dias.length} linha(s)`);
      }
    } catch { /* */ }
    const primeiro = dias[0];
    return { dias, saldoAbertura: primeiro ? Math.round((primeiro.acumulado - primeiro.resultado) * 100) / 100 : 0 };
  })();
  cache.set(chave, tarefa);
  while (cache.size > LIMITE) cache.delete(cache.keys().next().value as string);
  return tarefa;
}
