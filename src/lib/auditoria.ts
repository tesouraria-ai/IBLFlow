// Histórico de um lançamento (tabela auditoria, preenchida pelo trigger do banco — migração 20261104090200).
// Lançamentos de importação em lote não têm linha própria de inclusão: a importação inteira tem uma linha só.
import { mesmoDado } from './igualdade-dados';
import { supabase } from '@/integrations/supabase/client';

export type RegistroAuditoria = { id: number; acao: 'INSERT' | 'UPDATE' | 'DELETE' | 'IMPORT'; usuario_id: string | null; antes: any; depois: any; criado_em: string };
export type Diferenca = { campo: string; rotulo: string; de: unknown; para: unknown };

const ROTULOS: Record<string, string> = {
  valor: 'Valor', classificacao: 'Classificação', planoContas: 'Plano de contas', item: 'Descrição', banco: 'Banco',
  filial: 'Filial', competencia: 'Competência', dataPagamento: 'Pagamento', dataVencimento: 'Vencimento',
  dataLancamento: 'Lançamento', status: 'Situação', formaPagamento: 'Forma de pagamento', empresaNome: 'Empresa',
  conciliadoCom: 'Conciliado com', conciliadoPor: 'Conciliado por', conciliadoEm: 'Conciliado em',
  origemAprovacao: 'Origem da aprovação', origemAprovacaoEm: 'Origem da aprovação em',
};
const IGNORAR = new Set(['id', 'lote']);

/** Campos que mudaram entre duas versões do lançamento (na ordem dos rótulos conhecidos, depois os demais). */
export function diferencas(antes: Record<string, unknown> | null | undefined, depois: Record<string, unknown> | null | undefined): Diferenca[] {
  const a = antes ?? {}; const d = depois ?? {};
  const campos = [...new Set([...Object.keys(a), ...Object.keys(d)])].filter(c => !IGNORAR.has(c));
  const ordem = Object.keys(ROTULOS);
  campos.sort((x, y) => (ordem.indexOf(x) === -1 ? 99 : ordem.indexOf(x)) - (ordem.indexOf(y) === -1 ? 99 : ordem.indexOf(y)) || x.localeCompare(y));
  return campos
    .filter(c => !mesmoDado(a[c], d[c]))
    .map(c => ({ campo: c, rotulo: ROTULOS[c] ?? c, de: a[c] ?? null, para: d[c] ?? null }));
}

/** Histórico do lançamento, mais recente primeiro. `disponivel: false` se a auditoria ainda não foi criada no banco. */
export async function buscarHistorico(registroId: string): Promise<{ disponivel: boolean; registros: RegistroAuditoria[]; erro?: string }> {
  const { data, error } = await (supabase.from as any)('auditoria')
    .select('id, acao, usuario_id, antes, depois, criado_em')
    .eq('tabela', 'movimentos').eq('registro_id', registroId)
    .order('criado_em', { ascending: false }).limit(200);
  if (error) {
    const ausente = ['42P01', 'PGRST205', 'PGRST200'].includes(error.code) || /does not exist|not find the table|schema cache/i.test(error.message ?? '');
    return { disponivel: !ausente, registros: [], erro: ausente ? undefined : 'Não foi possível ler o histórico.' };
  }
  return { disponivel: true, registros: (data ?? []) as RegistroAuditoria[] };
}

// ---------- Importações (uma linha de auditoria por importação, não por lançamento) ----------
export type ResumoImportacao = { arquivo: string; mes: string; meses: string[]; total_linhas: number; lote: string; tipo: string };

/** Lote de importação em lote (planilha "IMPORT-..." ou extrato "LOTE-..."): o banco não registra cada lançamento. */
export function ehLoteDeImportacao(lote?: string | null): boolean { return /^(IMPORT-|LOTE-)/.test(lote ?? ''); }

/** Mês(es) da importação a partir das competências gravadas: "2026-01" ou "2026-01, 2026-02". */
export function mesesDaImportacao(competencias: (string | undefined)[]): { mes: string; meses: string[] } {
  const meses = [...new Set(competencias.filter((c): c is string => !!c && /^\d{4}-\d{2}$/.test(c)))].sort();
  return { mes: meses.join(', '), meses };
}

/** Grava a linha única da importação (arquivo, mês, total de linhas, usuário). Falha silenciosa se a auditoria
 *  ainda não existir no banco: nunca atrapalha a importação. */
export async function registrarImportacao(dados: { arquivo: string; lote: string; tipo: string; total: number; competencias: (string | undefined)[] }): Promise<boolean> {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return false;
    const { mes, meses } = mesesDaImportacao(dados.competencias);
    const depois: ResumoImportacao = { arquivo: dados.arquivo || '(sem nome)', mes, meses, total_linhas: dados.total, lote: dados.lote, tipo: dados.tipo };
    const { error } = await (supabase.from as any)('auditoria').insert({ tabela: 'importacoes', registro_id: dados.lote, acao: 'IMPORT', usuario_id: user.id, antes: null, depois });
    if (error) { console.warn('Auditoria da importação não gravada:', error.message); return false; }
    return true;
  } catch (e) { console.warn('Auditoria da importação não gravada:', e); return false; }
}

/** A importação de onde veio um lançamento (pelo lote), se houver. */
export async function buscarImportacao(lote: string): Promise<RegistroAuditoria | null> {
  if (!ehLoteDeImportacao(lote)) return null;
  const { data, error } = await (supabase.from as any)('auditoria')
    .select('id, acao, usuario_id, antes, depois, criado_em')
    .eq('tabela', 'importacoes').eq('registro_id', lote).limit(1);
  if (error || !data?.length) return null;
  return data[0] as RegistroAuditoria;
}
