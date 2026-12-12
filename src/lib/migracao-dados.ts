// Migração temporária de dados do ConciliaFlow para este banco. Só administrador, só com MIGRACAO_ATIVA="sim".
// Lê a origem por lotes (GET .../api/public/migracao-export) e grava por UPSERT pela chave primária, preservando as
// colunas como vieram. Nunca apaga nada e nunca executa DDL. Não registra token nem conteúdo das linhas em log.
// Sem import de código de servidor: a tela importa este módulo sem arrastar o middleware para o navegador.

export const LIMITE_LOTE = 500;
/** Máximo que a origem aceita por página (a rota de exportação reduz qualquer valor acima disso). */
export const LIMITE_MAXIMO_ORIGEM = 1000;
export const CABECALHO_TOKEN = 'x-migracao-token';
export const CAMINHO_EXPORT = '/api/public/migracao-export';
const TIMEOUT_ORIGEM_MS = 60_000;

/** Tabela copiada. `chave`: colunas da chave primária (uma ou mais) usadas no UPSERT. `filtroCatalogos`: a origem
 *  exporta só os tipos do app (sem 'empresas', '*_execucao', '*_backup'); a contagem local usa o mesmo critério. */
export type TabelaMigracao = { nome: string; chave: string[]; filtroCatalogos?: boolean };

/** Ordem de carga: tabelas referenciadas antes das que apontam para elas (FKs conhecidas: fichas_socios → fichas_*;
 *  movimentos → aprovacoes_pagamento). Demais sem FK no repositório; ficam perto de seus pares. auditoria por último.
 *  Chaves confirmadas no banco: feriados (data, nome); meses_fechados (competencia); fichas_ajustes_mes (ficha_id, competencia);
 *  saldos_grupos (8 colunas); as demais, id. */
export const TABELAS_MIGRACAO: readonly TabelaMigracao[] = [
  { nome: 'bancos', chave: ['id'] },
  { nome: 'catalogos', chave: ['id'], filtroCatalogos: true },
  { nome: 'configuracao_menu', chave: ['id'] },
  { nome: 'feriados', chave: ['data', 'nome'] },
  { nome: 'grupos_acesso', chave: ['id'] },
  { nome: 'meses_fechados', chave: ['competencia'] },
  { nome: 'tipos_receita', chave: ['id'] },
  { nome: 'fichas_socios', chave: ['id'] },
  { nome: 'fichas_ajustes_mes', chave: ['ficha_id', 'competencia'] },
  { nome: 'fichas_fechamentos', chave: ['id'] },
  { nome: 'fichas_lancamentos', chave: ['id'] },
  { nome: 'fichas_saldo_inicial', chave: ['id'] },
  { nome: 'apuracao_saldos_contas', chave: ['id'] },
  { nome: 'apuracao_saldos_fechamentos', chave: ['id'] },
  { nome: 'apuracao_saldos_manuais', chave: ['id'] },
  { nome: 'fechamento_resumo_linhas', chave: ['id'] },
  { nome: 'orcamento_mensal', chave: ['id'] },
  { nome: 'receitas_outras_mensal', chave: ['id'] },
  { nome: 'movimentos', chave: ['id'] },
  { nome: 'saldos_grupos', chave: ['banco', 'empresa_nome', 'filial', 'data_pagamento', 'data_lancamento', 'conciliado', 'conta_no_saldo', 'pago'] },
  { nome: 'aprovacoes_pagamento', chave: ['id'] },
  { nome: 'atividades', chave: ['id'] },
  { nome: 'atividades_perfis', chave: ['perfil'] },
  { nome: 'demandas', chave: ['id'] },
  { nome: 'demandas_atribuicoes', chave: ['id'] },
  { nome: 'auditoria', chave: ['id'] },
];

/** Mesmo critério de catalogos da origem: sem o cadastro de empresas nem os históricos de execução e de backup. */
export function aplicarFiltroCatalogos(q: any): any {
  return q.neq('tipo', 'empresas').not('tipo', 'match', '(_execucao|_backup)$');
}

export type ConfigMigracao = { ativa: boolean; token: string; origemUrl: string };
export type ContextoMigracao = { supabase: any; userId: string };
export type ClienteMigracao = { from: (tabela: string) => any };
export type DepsMigracao = { config: ConfigMigracao; fetchFn: typeof fetch; cliente: ClienteMigracao };
export type PaginaOrigem = { total: number; linhas: Record<string, unknown>[]; proximoCursor: string | null };

export function lerConfigMigracao(env: Record<string, string | undefined>): ConfigMigracao {
  return { ativa: env.MIGRACAO_ATIVA === 'sim', token: env.MIGRACAO_TOKEN ?? '', origemUrl: env.MIGRACAO_ORIGEM_URL ?? '' };
}

export async function exigirAdminMigracao(context: ContextoMigracao): Promise<void> {
  const { data, error } = await context.supabase.rpc('has_role', { _user_id: context.userId, _role: 'admin' });
  if (error || !data) throw new Error('Apenas o administrador pode fazer isso.');
}

export function exigirMigracaoAtiva(config: ConfigMigracao): void {
  if (!config.ativa) throw new Error('A migração está desligada (MIGRACAO_ATIVA não é "sim").');
  if (!config.token || !config.origemUrl) throw new Error('Migração sem configuração: faltam MIGRACAO_TOKEN ou MIGRACAO_ORIGEM_URL.');
}

export function tabelaPermitida(nome: string): TabelaMigracao {
  const tab = TABELAS_MIGRACAO.find(t => t.nome === nome);
  if (!tab) throw new Error('Tabela fora da lista de migração.');
  return tab;
}

/** URL da página. O cursor segue exatamente como veio da origem (não é interpretado). Limite acima de 1000 é reduzido. */
export function urlExport(origemUrl: string, tabela: string, limite: number, cursor?: string | null): string {
  if (!/^https:\/\//i.test(origemUrl)) throw new Error('MIGRACAO_ORIGEM_URL precisa ser um endereço https.');
  const url = new URL(CAMINHO_EXPORT, origemUrl);
  url.searchParams.set('tabela', tabela);
  url.searchParams.set('limite', String(Math.min(limite, LIMITE_MAXIMO_ORIGEM)));
  if (cursor) url.searchParams.set('cursor', cursor);
  return url.toString();
}

/** Uma página da origem. Mensagens de erro não incluem o token nem o corpo da resposta. */
export async function buscarPaginaOrigem(config: ConfigMigracao, fetchFn: typeof fetch, tabela: string, limite: number, cursor?: string | null): Promise<PaginaOrigem> {
  let resp: Response;
  try {
    resp = await fetchFn(urlExport(config.origemUrl, tabela, limite, cursor), {
      method: 'GET', headers: { [CABECALHO_TOKEN]: config.token }, signal: AbortSignal.timeout(TIMEOUT_ORIGEM_MS),
    });
  } catch {
    throw new Error(`Não foi possível falar com a origem do ConciliaFlow (${tabela}).`);
  }
  if (!resp.ok) throw new Error(`A origem respondeu HTTP ${resp.status} para ${tabela}.`);
  const corpo = await resp.json().catch(() => null) as Partial<PaginaOrigem> | null;
  const valida = !!corpo && typeof corpo.total === 'number' && Array.isArray(corpo.linhas)
    && (corpo.proximoCursor === null || typeof corpo.proximoCursor === 'string');
  if (!valida) throw new Error(`Resposta da origem inválida para ${tabela}.`);
  if ((corpo as PaginaOrigem).linhas.length > limite) throw new Error(`A origem enviou mais linhas que o limite (${tabela}).`);
  return corpo as PaginaOrigem;
}

/** Confere cada linha antes do UPSERT: objeto, com todas as colunas da chave preenchidas (false e 0 são valores válidos). */
export function validarLote(tab: TabelaMigracao, linhas: Record<string, unknown>[]): void {
  for (const l of linhas) {
    if (!l || typeof l !== 'object' || Array.isArray(l)) throw new Error(`Linha inválida em "${tab.nome}".`);
    for (const c of tab.chave) {
      // Em saldos_grupos, banco e filial podem ser texto vazio de verdade (a origem tem essas linhas).
      const vazioPermitido = tab.nome === 'saldos_grupos' && (c === 'banco' || c === 'filial');
      if (l[c] === undefined || l[c] === null || (l[c] === '' && !vazioPermitido)) throw new Error(`Linha sem a chave (${tab.chave.join(', ')}) em "${tab.nome}".`);
    }
  }
}

/** Contagem local. Em catalogos, conta só o que a origem exporta (mesmo filtro). */
export async function contarLocal(cliente: ClienteMigracao, tabela: string): Promise<number> {
  let q = cliente.from(tabela).select('*', { count: 'exact', head: true });
  if (TABELAS_MIGRACAO.find(t => t.nome === tabela)?.filtroCatalogos) q = aplicarFiltroCatalogos(q);
  const { count, error } = await q;
  if (error) throw new Error(`Não foi possível contar ${tabela} no banco local.`);
  return count ?? 0;
}

export type LinhaResumo = { tabela: string; copiavel: boolean; origem: number | null; local: number | null; diferenca: number | null; erro?: string };

/** Totais de cada tabela: origem (limite 1, pega o total) e local. Erro de uma tabela não interrompe as outras. */
export async function executarResumo(contexto: ContextoMigracao, deps: DepsMigracao): Promise<{ tabelas: LinhaResumo[] }> {
  await exigirAdminMigracao(contexto);
  exigirMigracaoAtiva(deps.config);
  const tabelas: LinhaResumo[] = [];
  for (const tab of TABELAS_MIGRACAO) {
    const linha: LinhaResumo = { tabela: tab.nome, copiavel: true, origem: null, local: null, diferenca: null };
    try {
      linha.origem = (await buscarPaginaOrigem(deps.config, deps.fetchFn, tab.nome, 1)).total;
      linha.local = await contarLocal(deps.cliente, tab.nome);
      linha.diferenca = linha.origem - linha.local;
    } catch (e) {
      linha.erro = e instanceof Error ? e.message : 'Erro ao consultar.';
    }
    tabelas.push(linha);
  }
  return { tabelas };
}

export type ResultadoLote = { gravadas: number; proximoCursor: string | null; totalLocal: number };

/** Um lote: busca na origem a partir do cursor e faz UPSERT pela chave. Nunca apaga. */
export async function executarCopiarLote(contexto: ContextoMigracao, pedido: { tabela: string; cursor?: string | null }, deps: DepsMigracao): Promise<ResultadoLote> {
  await exigirAdminMigracao(contexto);
  exigirMigracaoAtiva(deps.config);
  const tab = tabelaPermitida(pedido.tabela);
  const pagina = await buscarPaginaOrigem(deps.config, deps.fetchFn, tab.nome, LIMITE_LOTE, pedido.cursor ?? null);
  validarLote(tab, pagina.linhas);
  if (pagina.linhas.length > 0) {
    const { error } = await deps.cliente.from(tab.nome).upsert(pagina.linhas, { onConflict: tab.chave.join(',') });
    if (error) throw new Error(`Falha ao gravar o lote de ${tab.nome}: ${error.message}`);
  }
  return { gravadas: pagina.linhas.length, proximoCursor: pagina.proximoCursor, totalLocal: await contarLocal(deps.cliente, tab.nome) };
}
