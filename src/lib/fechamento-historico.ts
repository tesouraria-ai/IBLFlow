// Totais históricos do comparativo mensal do Fechamento (tabela public.fechamento_historico, migração 20261114090000).
// Só para meses ANTERIORES ao início dos dados no app: o comparativo usa os lançamentos do app quando o mês tem dados e
// esta tabela quando não tem. Empresa vazia = total do grupo. Leitura: quem tem acesso; gravação: só administrador.

import { supabase } from '@/integrations/supabase/client';

export type LinhaHistorico = { id?: number; competencia: string; empresa: string | null; receita: number; despesa: number };
export type TotaisHistoricoMes = { total: number; porEmpresa: { empresa: string; total: number }[] };

const cent = (v: number) => Math.round(v * 100) / 100;
const tabela = () => (supabase.from('fechamento_historico' as any) as any);
const tabelaAusente = (e: any) => !!e && (e.code === '42P01' || e.code === 'PGRST205' || /does not exist|could not find the table|schema cache/i.test(String(e?.message ?? '')));
export const MSG_HISTORICO_SEM_TABELA = 'Os totais históricos ainda não podem ser usados: a tabela fechamento_historico não existe no banco (migração 20261114090000 pendente de aprovação).';
const SO_ADMIN = 'Somente o administrador pode alterar os totais históricos.';

/** Totais por mês de um tipo (receita ou despesa): o total do grupo (linha sem empresa) ou, sem ela, a soma das
 *  empresas; e as empresas lançadas. */
export function historicoPorMes(linhas: LinhaHistorico[], tipo: 'receita' | 'despesa'): Record<string, TotaisHistoricoMes> {
  const r: Record<string, TotaisHistoricoMes> = {};
  for (const l of linhas ?? []) {
    const x = (r[l.competencia] ??= { total: 0, porEmpresa: [] });
    if (l.empresa) x.porEmpresa.push({ empresa: l.empresa, total: cent(Number(l[tipo]) || 0) });
  }
  for (const [mes, x] of Object.entries(r)) {
    const grupo = (linhas ?? []).find(l => l.competencia === mes && !l.empresa);
    x.total = grupo ? cent(Number(grupo[tipo]) || 0) : cent(x.porEmpresa.reduce((s, e) => s + e.total, 0));
  }
  return r;
}

/** Linhas gravadas. `disponivel = false` quando a tabela ainda não existe (migração pendente). */
export async function carregarHistorico(): Promise<{ linhas: LinhaHistorico[]; disponivel: boolean }> {
  try {
    const { data, error } = await tabela().select('id, competencia, empresa, receita, despesa').order('competencia').order('empresa', { nullsFirst: true });
    if (error) { if (!tabelaAusente(error)) console.warn('[fechamento_historico]', error); return { linhas: [], disponivel: !tabelaAusente(error) }; }
    return { linhas: (data ?? []).map((l: any) => ({ id: Number(l.id), competencia: String(l.competencia), empresa: l.empresa ? String(l.empresa) : null, receita: Number(l.receita) || 0, despesa: Number(l.despesa) || 0 })), disponivel: true };
  } catch { return { linhas: [], disponivel: false }; }
}

/** Valida e grava (inclui ou altera) uma linha. Só administrador. */
export function validarHistorico(l: LinhaHistorico): string | null {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(l.competencia)) return 'Informe a competência (mês/ano).';
  if (!Number.isFinite(l.receita) || !Number.isFinite(l.despesa)) return 'Informe valores válidos.';
  if (l.receita < 0 || l.despesa < 0) return 'Receita e despesa não podem ser negativas.';
  return null;
}
export async function salvarHistorico(isAdmin: boolean, l: LinhaHistorico): Promise<void> {
  if (!isAdmin) throw new Error(SO_ADMIN);
  const erro = validarHistorico(l); if (erro) throw new Error(erro);
  const linha = { competencia: l.competencia, empresa: l.empresa?.trim() || null, receita: cent(l.receita), despesa: cent(l.despesa), alterado_em: new Date().toISOString() };
  const { error } = l.id ? await tabela().update(linha).eq('id', l.id) : await tabela().insert(linha);
  if (error) throw new Error(tabelaAusente(error) ? MSG_HISTORICO_SEM_TABELA : error.code === '23505' ? 'Já existe um total para essa competência e empresa: edite a linha existente.' : error.message);
}
export async function excluirHistorico(isAdmin: boolean, id: number): Promise<void> {
  if (!isAdmin) throw new Error(SO_ADMIN);
  const { error } = await tabela().delete().eq('id', id);
  if (error) throw new Error(tabelaAusente(error) ? MSG_HISTORICO_SEM_TABELA : error.message);
}

/** A competência tem lançamentos no app? (contagem só da competência; então o comparativo usa o app, não o histórico.) */
export async function competenciaTemDados(mes: string): Promise<boolean> {
  const { count, error } = await (supabase.from('movimentos') as any).select('id', { count: 'exact', head: true }).eq('dados->>competencia', mes);
  return !error && (count ?? 0) > 0;
}
