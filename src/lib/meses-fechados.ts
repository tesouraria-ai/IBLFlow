// Competências fechadas (tabela meses_fechados — migração 20261104090300). O banco impede lançar, alterar ou excluir
// lançamentos de competência fechada (exceto administradores); aqui só lemos, fechamos e reabrimos.
import { supabase } from '@/integrations/supabase/client';

export type MesFechado = { competencia: string; fechado_por: string | null; fechado_em: string };
const tabelaAusente = (e: any) => ['42P01', 'PGRST205', 'PGRST200'].includes(e?.code) || /does not exist|not find the table|schema cache/i.test(e?.message ?? '');

export async function listarMesesFechados(): Promise<{ disponivel: boolean; meses: MesFechado[] }> {
  const { data, error } = await (supabase.from as any)('meses_fechados').select('competencia, fechado_por, fechado_em').order('competencia');
  if (error) {
    if (tabelaAusente(error)) return { disponivel: false, meses: [] };
    throw new Error('Não foi possível ler os meses fechados.');
  }
  return { disponivel: true, meses: (data ?? []) as MesFechado[] };
}

export async function fecharMes(competencia: string): Promise<void> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(competencia)) throw new Error('Competência inválida.');
  const { error } = await (supabase.from as any)('meses_fechados').insert({ competencia });
  if (error) throw new Error(error.code === '23505' ? 'Esta competência já está fechada.' : error.code === '42501' ? 'Apenas o administrador pode fechar o mês.' : 'Não foi possível fechar o mês.');
}

export async function reabrirMes(competencia: string): Promise<void> {
  const { data, error } = await (supabase.from as any)('meses_fechados').delete().eq('competencia', competencia).select('competencia');
  if (error) throw new Error('Não foi possível reabrir o mês.');
  if (!data?.length) throw new Error('Apenas o administrador pode reabrir o mês.');
}

/** Mensagem do banco quando a gravação esbarra em competência fechada (trigger bloquear_mes_fechado). */
export function mensagemMesFechado(erro: { message?: string } | null | undefined): string | null {
  const m = erro?.message ?? '';
  return /Competência \d{4}-\d{2} fechada/.test(m) ? m : null;
}
