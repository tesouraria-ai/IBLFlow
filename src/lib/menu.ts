// Ordem e grupos do menu lateral. A configuração fica no banco (tabela configuracao_menu, linha id = 'principal', com
// ordem = lista de ids e grupos = { id: grupo }) e vale para todos; só administrador grava (RLS). Configuração vazia,
// inválida ou que falhou ao carregar → ordem padrão.
import { supabase } from '@/integrations/supabase/client';

export const GRUPOS_MENU = ['Acompanhar', 'Operar', 'Analisar', 'Cadastros', 'Sistema'] as const;
/** Nomes de grupo gravados antes do novo agrupamento (linha `principal` da configuração no banco). Traduzidos para os
 *  grupos atuais; sem isso, os itens desses grupos voltariam ao grupo padrão. */
const GRUPOS_ANTIGOS: Record<string, string> = { 'Operação': 'Operar', 'Relatórios': 'Analisar' };
const grupoValido = (g: unknown): string | null => {
  const n = typeof g === 'string' ? (GRUPOS_ANTIGOS[g] ?? g) : null;
  return n && (GRUPOS_MENU as readonly string[]).includes(n) ? n : null;
};
export type ItemMenu = { id: string; rotulo: string; grupo: string };

/** Ordem padrão (a mesma sequência de antes, agora em grupos). */
export const MENU_PADRAO: readonly ItemMenu[] = [
  { id: 'visao-geral', rotulo: 'Visão Geral', grupo: 'Acompanhar' },
  { id: 'calendario', rotulo: 'Calendário', grupo: 'Acompanhar' },
  { id: 'atividades', rotulo: 'Atividades', grupo: 'Acompanhar' },
  { id: 'contas-pagar', rotulo: 'Contas a Pagar', grupo: 'Operar' },
  { id: 'receitas', rotulo: 'Receitas', grupo: 'Operar' },
  { id: 'conciliacao', rotulo: 'Conciliação', grupo: 'Operar' },
  { id: 'importar', rotulo: 'Importar Extratos', grupo: 'Operar' },
  { id: 'importar-contas-pagar', rotulo: 'Importar Contas a Pagar', grupo: 'Operar' },
  { id: 'aprovacao-pagamentos', rotulo: 'Aprovação de pagamentos', grupo: 'Operar' },
  { id: 'cobranca-baixas', rotulo: 'Cobrança de baixas', grupo: 'Operar' },
  { id: 'retiradas', rotulo: 'Retiradas', grupo: 'Operar' },
  { id: 'orcamento', rotulo: 'Orçamento', grupo: 'Analisar' },
  { id: 'fichas', rotulo: 'Fichas', grupo: 'Analisar' },
  { id: 'comparativo', rotulo: 'Comparativo', grupo: 'Analisar' },
  { id: 'apuracao-saldos', rotulo: 'Apuração de Saldos', grupo: 'Analisar' },
  { id: 'fechamento', rotulo: 'Fechamento', grupo: 'Analisar' },
  { id: 'relatorios', rotulo: 'Relatórios', grupo: 'Analisar' },
  { id: 'contas-bancarias', rotulo: 'Contas Bancárias', grupo: 'Cadastros' },
  { id: 'plano-contas', rotulo: 'Plano de Contas', grupo: 'Cadastros' },
  { id: 'configuracoes', rotulo: 'Configurações', grupo: 'Sistema' },
];

export type ConfigMenu = { id: string; grupo: string }[];

/** Aplica a configuração salva (ordem + grupo de cada item) sobre o padrão. Ignora ids desconhecidos e grupos
 *  inválidos; itens novos que não estão na configuração entram no fim do grupo padrão deles. */
export function aplicarConfigMenu(config: unknown): ItemMenu[] {
  if (!Array.isArray(config) || !config.length) return [...MENU_PADRAO];
  const porId = new Map(MENU_PADRAO.map(i => [i.id, i]));
  const vistos = new Set<string>();
  const lista: ItemMenu[] = [];
  for (const c of config as any[]) {
    const base = porId.get(String(c?.id ?? ''));
    if (!base || vistos.has(base.id)) continue;
    vistos.add(base.id);
    lista.push({ ...base, grupo: grupoValido(c?.grupo) ?? base.grupo });
  }
  for (const i of MENU_PADRAO) if (!vistos.has(i.id)) lista.push({ ...i });
  return lista;
}

/** Itens agrupados, na ordem dos grupos e, dentro de cada grupo, na ordem da lista. Grupos vazios saem. */
export function menuEmGrupos(itens: ItemMenu[]): { grupo: string; itens: ItemMenu[] }[] {
  return GRUPOS_MENU.map(grupo => ({ grupo, itens: itens.filter(i => i.grupo === grupo) })).filter(g => g.itens.length);
}

/** Sobe (−1) ou desce (+1) o item dentro do grupo dele. */
export function moverItem(itens: ItemMenu[], id: string, delta: -1 | 1): ItemMenu[] {
  const item = itens.find(i => i.id === id);
  if (!item) return itens;
  const doGrupo = itens.filter(i => i.grupo === item.grupo);
  const pos = doGrupo.findIndex(i => i.id === id);
  const alvo = doGrupo[pos + delta];
  if (!alvo) return itens;
  const a = itens.indexOf(item); const b = itens.indexOf(alvo);
  const novo = [...itens];
  [novo[a], novo[b]] = [novo[b], novo[a]];
  return novo;
}

/** Move o item para outro grupo (entra no fim do grupo). */
export function mudarGrupo(itens: ItemMenu[], id: string, grupo: string): ItemMenu[] {
  if (!grupoValido(grupo)) return itens;
  const item = itens.find(i => i.id === id);
  if (!item || item.grupo === grupo) return itens;
  return [...itens.filter(i => i.id !== id), { ...item, grupo: grupoValido(grupo)! }];
}

export const paraConfig = (itens: ItemMenu[]): ConfigMenu => itens.map(i => ({ id: i.id, grupo: i.grupo }));

/** Linha da tabela (ordem + grupos) → configuração. Só grupos, sem ordem → ordem padrão com os grupos trocados. */
export function daTabela(linha: { ordem?: unknown; grupos?: unknown } | null | undefined): ConfigMenu {
  const ordem = Array.isArray(linha?.ordem) ? (linha!.ordem as unknown[]).map(String) : [];
  const grupos = linha?.grupos && typeof linha.grupos === 'object' && !Array.isArray(linha.grupos) ? (linha.grupos as Record<string, string>) : {};
  if (!ordem.length && !Object.keys(grupos).length) return [];
  const ids = ordem.length ? ordem : MENU_PADRAO.map(i => i.id);
  return ids.map(id => ({ id, grupo: grupos[id] ?? MENU_PADRAO.find(i => i.id === id)?.grupo ?? '' }));
}

/** Configuração → colunas da tabela. */
export function paraTabela(itens: ItemMenu[]): { ordem: string[]; grupos: Record<string, string> } {
  return { ordem: itens.map(i => i.id), grupos: Object.fromEntries(itens.map(i => [i.id, i.grupo])) };
}

// ---------- Banco ----------
const tabela = () => (supabase.from('configuracao_menu' as any) as any);
export const EVENTO_MENU = 'cf-menu-atualizado';
/** Linha única da configuração (a que já existe no banco). */
export const ID_CONFIG = 'principal';

/** Lê a configuração. Qualquer falha (tabela ainda não criada, rede, linha vazia) → ordem padrão. */
export async function carregarMenu(): Promise<{ itens: ItemMenu[]; origem: 'banco' | 'padrao'; erro?: string }> {
  try {
    const { data, error } = await tabela().select('ordem, grupos').eq('id', ID_CONFIG).maybeSingle();
    if (error) return { itens: [...MENU_PADRAO], origem: 'padrao', erro: error.message };
    const config = daTabela(data as any);
    return config.length ? { itens: aplicarConfigMenu(config), origem: 'banco' } : { itens: [...MENU_PADRAO], origem: 'padrao' };
  } catch (e: any) {
    return { itens: [...MENU_PADRAO], origem: 'padrao', erro: e?.message ?? String(e) };
  }
}

/** Grava (só administrador; o RLS da tabela também exige admin). */
export async function salvarMenu(itens: ItemMenu[], isAdmin: boolean): Promise<void> {
  if (!isAdmin) throw new Error('Somente o administrador pode alterar o menu.');
  const { data: { user } } = await supabase.auth.getUser();
  const { error } = await tabela().upsert({ id: ID_CONFIG, ...paraTabela(itens), atualizado_por: user?.id ?? null, atualizado_em: new Date().toISOString() }, { onConflict: 'id' });
  if (error) throw new Error(`Não foi possível salvar o menu: ${[error.code, error.message].filter(Boolean).join(': ')}`);
  try { window.dispatchEvent(new Event(EVENTO_MENU)); } catch { /* fora do navegador */ }
}
