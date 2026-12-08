// Exportação do mês para o Google Sheets: lê a credencial, acha a planilha do mês, lê os lançamentos (consultas filtradas
// no servidor por mês, paginadas até o fim), grava cada aba de dados e registra o andamento.
// Não cria planilha: a cópia do mês anterior com o congelamento e o comparativo depende das funções do script Python, que
// ainda não foram portadas. Sem a planilha do mês, o resultado é um erro claro (nada é criado).
//
// Execução em etapas (reprocessar pela tela): iniciarExportacao grava o registro "em andamento"; exportarAbaRegistrada
// grava UMA aba por chamada e atualiza o registro (abas, atualizadoEm, duracaoMs). Assim nenhuma chamada passa do limite de
// tempo do servidor, e o registro nunca fica preso: sem atualização há mais de 5 min, aparece como "interrompida".
import { lerPorChave } from './leitura-por-chave';
import { ABAS_DADOS, LARGURA_ABA, BANCO_DEPOSITO, BANCO_DINHEIRO, CONFIG_PADRAO, TIPO_CONFIG_EXPORTACAO, TIPO_EXECUCAO_EXPORTACAO, blocoDaAba, competenciaDoMes, lerConfigExportacao, nomePlanilha, quantidadeDaAba, separarParaExportacao, type AbaDados, type ConfigExportacao, type LancamentoLido, type MesRef } from './exportacao-sheets';
import { ErroCredencialGoogle, SEGREDO_GOOGLE, lerCredencialGoogle, obterTokenGoogle } from './google-auth';
import { ErroGoogleApi, criarClienteGoogle } from './google-api';

export const PAGINA_CONSULTA = 1000;
export const HISTORICO_EXPORTACAO = 20;

export type ResultadoAba = { aba: AbaDados; status: 'ok' | 'erro'; quantidade: number; erro: string | null; duracaoMs?: number };
/** Estados: ok/parcial/erro (terminou); em_andamento (registrada, com abas ainda sendo gravadas); interrompida (sem atualização
 *  há mais de JANELA_INTERRUPCAO_MS); ja_em_andamento (outra execução da mesma planilha ainda roda). */
export type StatusExportacao = 'ok' | 'parcial' | 'erro' | 'em_andamento' | 'interrompida' | 'ja_em_andamento';
export type ResultadoExportacao = {
  status: StatusExportacao; mes: string; planilha: string; em: string; abas: ResultadoAba[]; erro: string | null; duracaoMs?: number;
};
export const STATUS_EM_ANDAMENTO = 'em_andamento';
export const STATUS_INTERROMPIDA = 'interrompida';
/** Sem atualização por este tempo, uma execução "em andamento" é considerada interrompida (o servidor caiu ou travou). */
export const JANELA_INTERRUPCAO_MS = 5 * 60 * 1000;
const MSG_INTERROMPIDA = 'A execução foi interrompida (sem atualização há mais de 5 minutos). Reprocesse o mês.';

/** Mensagem segura para o registro: só o que o próprio app escreve (nunca o corpo de uma resposta ou o segredo). */
export function mensagemSegura(e: unknown): string {
  if (e instanceof ErroCredencialGoogle || e instanceof ErroGoogleApi) return e.message;
  return 'Falha inesperada na exportação.';
}

/** Lê todas as linhas de uma consulta, em páginas de PAGINA_CONSULTA ordenadas por id, até o fim. Erro → lança. */
export async function paginar(montar: () => any): Promise<Record<string, any>[]> {
  return lerPorChave(montar, () => new Error('Não foi possível ler os lançamentos do mês.'), PAGINA_CONSULTA);
}

/** Lançamentos do mês: competência do mês, vencimento no mês e (para os recebimentos do caixa) pagamento no mês. */
export async function carregarLancamentosDoMes(db: any, mes: MesRef): Promise<LancamentoLido[]> {
  const comp = competenciaDoMes(mes);
  const ini = `${comp}-01`;
  const fim = `${comp}-31~`;
  const campos = 'id, dados';
  const consultas = [
    () => db.from('movimentos').select(campos).eq('dados->>competencia', comp),
    () => db.from('movimentos').select(campos).gte('dados->>dataVencimento', ini).lte('dados->>dataVencimento', fim),
    () => db.from('movimentos').select(campos).gte('dados->>dataPagamento', ini).lte('dados->>dataPagamento', fim)
      .in('dados->>banco', [BANCO_DINHEIRO, BANCO_DEPOSITO]),
  ];
  const porId = new Map<string, LancamentoLido>();
  for (const montar of consultas) {
    for (const r of await paginar(montar)) porId.set(String(r.id), { id: String(r.id), dados: (r.dados ?? {}) as Record<string, any> });
  }
  return [...porId.values()];
}

/** Configuração (catálogo google_sheets_export). Sem registro: padrões. */
export async function carregarConfigExportacao(db: any): Promise<ConfigExportacao> {
  const { data, error } = await db.from('catalogos').select('dados').eq('tipo', TIPO_CONFIG_EXPORTACAO).limit(1);
  if (error) throw new Error('Não foi possível ler a configuração da exportação.');
  return lerConfigExportacao((data ?? [])[0]?.dados ?? CONFIG_PADRAO);
}

export async function salvarConfigExportacao(db: any, cfg: ConfigExportacao): Promise<void> {
  const { data, error } = await db.from('catalogos').select('id').eq('tipo', TIPO_CONFIG_EXPORTACAO).limit(1);
  if (error) throw new Error('Não foi possível ler a configuração da exportação.');
  const id = (data ?? [])[0]?.id;
  const r = id !== undefined
    ? await db.from('catalogos').update({ dados: cfg }).eq('id', id)
    : await db.from('catalogos').insert({ tipo: TIPO_CONFIG_EXPORTACAO, posicao: 0, dados: cfg });
  if (r.error) throw new Error('Não foi possível salvar a configuração da exportação.');
}

/** Falha que encerra a exportação inteira (credencial, planilha, leitura do banco): a mensagem já é segura. */
class FalhaGeral extends Error {}

type Contexto = { g: ReturnType<typeof criarClienteGoogle>; planilhaId: string; sep: ReturnType<typeof separarParaExportacao>; existentes: string[] };
type Entrada = { db: any; env: Record<string, string | undefined>; fetchFn: typeof fetch; agora: Date; mes: MesRef; config: ConfigExportacao };

/** Credencial, planilha do mês, lançamentos e abas existentes. Qualquer falha aqui é geral (nenhuma aba é tentada). */
async function prepararExportacao(p: Entrada): Promise<Contexto> {
  const { db, env, fetchFn, agora, mes, config } = p;
  const nome = nomePlanilha(config.nomeBase, mes, config.sufixo);
  let g: ReturnType<typeof criarClienteGoogle>;
  try {
    const cred = lerCredencialGoogle(env[SEGREDO_GOOGLE]);
    g = criarClienteGoogle(await obterTokenGoogle(cred, fetchFn, agora.getTime()), fetchFn);
  } catch (e) { throw new FalhaGeral(mensagemSegura(e)); }
  let planilhaId: string | null;
  try { planilhaId = config.planilhaId || await g.acharPlanilha(nome); }
  catch (e) { throw new FalhaGeral(mensagemSegura(e)); }
  if (!planilhaId) {
    throw new FalhaGeral(`A planilha "${nome}" não existe. A criação automática (cópia do mês anterior com o congelamento e o comparativo) depende da migração do script, ainda não portada. Nada foi criado.`);
  }
  let sep;
  try { sep = separarParaExportacao(await carregarLancamentosDoMes(db, mes), mes); }
  catch (e) { throw new FalhaGeral(mensagemSegura(e)); }
  let existentes: string[];
  try { existentes = await g.abas(planilhaId); }
  catch (e) { throw new FalhaGeral(mensagemSegura(e)); }
  return { g, planilhaId, sep, existentes };
}

/** Grava uma aba. Erro numa aba não impede as outras; mede a duração. */
async function exportarUmaAba(ctx: Contexto, aba: AbaDados): Promise<ResultadoAba> {
  const t0 = Date.now();
  try {
    if (!ctx.existentes.includes(aba)) await ctx.g.criarAba(ctx.planilhaId, aba);
    await ctx.g.escreverAba(ctx.planilhaId, aba, blocoDaAba(aba, ctx.sep), LARGURA_ABA[aba]);
    return { aba, status: 'ok', quantidade: quantidadeDaAba(aba, ctx.sep), erro: null, duracaoMs: Date.now() - t0 };
  } catch (e) {
    return { aba, status: 'erro', quantidade: 0, erro: mensagemSegura(e), duracaoMs: Date.now() - t0 };
  }
}

const statusFinal = (abas: ResultadoAba[]): ResultadoExportacao['status'] => {
  const ok = abas.filter(a => a.status === 'ok').length;
  return ok === ABAS_DADOS.length ? 'ok' : ok === 0 ? 'erro' : 'parcial';
};

/** Exporta o mês de uma vez (sem registro). Cada aba é independente: erro numa não impede as outras. */
export async function exportarPlanilhasDoMes(p: Entrada): Promise<ResultadoExportacao> {
  const nome = nomePlanilha(p.config.nomeBase, p.mes, p.config.sufixo);
  const base = { mes: competenciaDoMes(p.mes), planilha: nome, em: p.agora.toISOString() };
  let ctx: Contexto;
  try { ctx = await prepararExportacao(p); }
  catch (e) { return { ...base, status: 'erro', abas: [], erro: e instanceof FalhaGeral ? e.message : mensagemSegura(e) }; }
  const abas: ResultadoAba[] = [];
  for (const aba of ABAS_DADOS) abas.push(await exportarUmaAba(ctx, aba));
  return { ...base, status: statusFinal(abas), abas, erro: null };
}

/** Histórico em ordem de data/hora real, mais recente primeiro (a ordem de gravação não serve). */
export function ordenarHistorico<T extends { em: string }>(linhas: T[], limite: number): T[] {
  const quando = (x: T) => Date.parse(x.em) || 0;
  return [...linhas].sort((a, b) => quando(b) - quando(a)).slice(0, limite);
}
/** Quantas execuções recentes (por gravação) são lidas antes de ordenar por data/hora. */
export const JANELA_HISTORICO = 200;

/** Chave da execução, gerada aqui (não depende do id devolvido pelo banco: catalogos.id é uuid). */
export function novaChaveExecucao(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return c?.randomUUID ? c.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** Interrompida: sem atualização (a última gravação do registro, ou o início) há mais de JANELA_INTERRUPCAO_MS. */
export const estaInterrompida = (d: any, agora: Date): boolean => agora.getTime() - (Date.parse(String(d?.atualizadoEm ?? d?.em)) || 0) > JANELA_INTERRUPCAO_MS;

/** Há outra execução desta planilha em andamento (não interrompida)? Com `meu`, só conta a que começou antes (início, depois
 *  chave) — o desempate entre duas execuções que começam juntas. */
async function outraAtiva(db: any, planilha: string, agora: Date, meu?: { chave: string; inicio: string }): Promise<boolean> {
  const { data, error } = await db.from('catalogos').select('id, dados').eq('tipo', TIPO_EXECUCAO_EXPORTACAO)
    .order('created_at', { ascending: false }).limit(JANELA_HISTORICO);
  if (error) throw new Error('Não foi possível verificar execuções em andamento.');
  return (data ?? []).some((r: { dados: any }) => {
    const d = r.dados ?? {};
    if (d.status !== STATUS_EM_ANDAMENTO || d.planilha !== planilha || estaInterrompida(d, agora)) return false;
    if (!meu) return true;
    if (d.execucaoId === meu.chave) return false;
    const em = String(d.em ?? '');
    return em < meu.inicio || (em === meu.inicio && String(d.execucaoId ?? '') < meu.chave);
  });
}

/** Execuções "em andamento" além da janela viram "interrompida" no banco (best effort: falha não impede nada). */
export async function marcarInterrompidasNoBanco(db: any, agora: Date): Promise<number> {
  try {
    const { data, error } = await db.from('catalogos').select('id, dados').eq('tipo', TIPO_EXECUCAO_EXPORTACAO)
      .order('created_at', { ascending: false }).limit(JANELA_HISTORICO);
    if (error) return 0;
    let n = 0;
    for (const r of (data ?? []) as { id: string; dados: any }[]) {
      const d = r.dados ?? {};
      if (d.status !== STATUS_EM_ANDAMENTO || !estaInterrompida(d, agora)) continue;
      const { error: erroUp } = await db.from('catalogos').update({ dados: { ...d, status: STATUS_INTERROMPIDA, erro: MSG_INTERROMPIDA } }).eq('id', r.id);
      if (!erroUp) n++;
    }
    return n;
  } catch {
    return 0;
  }
}

/** Marca como "interrompida" a execução sem atualização além da janela (só para exibir). */
export function marcarInterrompida(dados: any, agora: Date): any {
  if (!dados || dados.status !== STATUS_EM_ANDAMENTO) return dados;
  if (!estaInterrompida(dados, agora)) return dados;
  return { ...dados, status: STATUS_INTERROMPIDA, erro: MSG_INTERROMPIDA };
}

export type InicioExportacao =
  | { ok: true; chave: string; inicio: string; planilha: string; mes: string }
  | { ok: false; resultado: ResultadoExportacao; semRegistro?: boolean };

/** Início: confere a trava (outra execução da mesma planilha) e grava o registro "em andamento". Sem registro, não começa. */
export async function iniciarExportacao(p: { db: any; agora: Date; mes: MesRef; config: ConfigExportacao }): Promise<InicioExportacao> {
  const { db, agora, mes, config } = p;
  const inicio = agora.toISOString();
  const planilha = nomePlanilha(config.nomeBase, mes, config.sufixo);
  const base = { mes: competenciaDoMes(mes), planilha, em: inicio, abas: [] as ResultadoAba[] };
  const chave = novaChaveExecucao();
  await marcarInterrompidasNoBanco(db, agora);
  const ocupada = (): InicioExportacao => ({ ok: false, resultado: { ...base, status: 'ja_em_andamento', erro: 'Já há uma exportação em andamento para esta planilha. Confira o histórico.' } });
  try {
    if (await outraAtiva(db, planilha, agora)) return ocupada();
  } catch {
    // não conseguiu conferir o histórico: segue (o registro abaixo continua valendo)
  }
  let registrado = false;
  try {
    const { error } = await db.from('catalogos').insert({ tipo: TIPO_EXECUCAO_EXPORTACAO, posicao: 0,
      dados: { ...base, status: STATUS_EM_ANDAMENTO, erro: null, execucaoId: chave, atualizadoEm: inicio } });
    registrado = !error;
  } catch {
    registrado = false;
  }
  if (!registrado) return { ok: false, semRegistro: true, resultado: { ...base, status: 'erro', erro: 'Não foi possível registrar o início da exportação. Nada foi gravado.' } };
  // Desempate: outra execução da mesma planilha começou antes e segue → esta desiste (e apaga o seu registro).
  try {
    if (await outraAtiva(db, planilha, agora, { chave, inicio })) {
      await db.from('catalogos').delete().eq('dados->>execucaoId', chave);
      return ocupada();
    }
  } catch {
    // sem a conferência do desempate, segue
  }
  return { ok: true, chave, inicio, planilha, mes: base.mes };
}

/** Grava UMA aba da execução e atualiza o registro: abas já feitas, atualizadoEm, e o fim (status e duracaoMs) quando a
 *  última aba termina ou quando a exportação não pode começar (credencial, planilha). Uma aba já feita é refeita. */
export async function exportarAbaRegistrada(p: Entrada & { chave: string; aba: AbaDados }): Promise<{ aba: ResultadoAba; resultado: ResultadoExportacao; concluida: boolean }> {
  const { db, agora, chave, aba } = p;
  const { data, error } = await db.from('catalogos').select('id, dados').eq('dados->>execucaoId', chave).limit(1);
  if (error) throw new Error('Não foi possível ler a execução da exportação.');
  const reg = (data ?? [])[0] as { id: string; dados: any } | undefined;
  if (!reg) throw new Error('Execução não encontrada: inicie a exportação de novo.');
  const d = reg.dados ?? {};
  if (d.status === STATUS_INTERROMPIDA) throw new Error(MSG_INTERROMPIDA);
  if (d.status !== STATUS_EM_ANDAMENTO) throw new Error('Esta execução já terminou.');
  if (estaInterrompida(d, agora)) {
    await db.from('catalogos').update({ dados: { ...d, status: STATUS_INTERROMPIDA, erro: MSG_INTERROMPIDA } }).eq('id', reg.id);
    throw new Error(MSG_INTERROMPIDA);
  }
  let resultadoAba: ResultadoAba;
  let geral: string | null = null;
  try {
    resultadoAba = await exportarUmaAba(await prepararExportacao(p), aba);
  } catch (e) {
    geral = e instanceof FalhaGeral ? e.message : mensagemSegura(e);
    resultadoAba = { aba, status: 'erro', quantidade: 0, erro: geral, duracaoMs: 0 };
  }
  const abas: ResultadoAba[] = [...((d.abas ?? []) as ResultadoAba[]).filter(a => a.aba !== aba), resultadoAba];
  const todasFeitas = ABAS_DADOS.every(x => abas.some(a => a.aba === x));
  const concluida = !!geral || todasFeitas;
  const status: ResultadoExportacao['status'] = geral ? 'erro' : concluida ? statusFinal(abas) : STATUS_EM_ANDAMENTO;
  const duracaoMs = concluida ? agora.getTime() - (Date.parse(String(d.em)) || agora.getTime()) : undefined;
  const dados = { ...d, abas, atualizadoEm: agora.toISOString(), status, erro: geral, ...(duracaoMs !== undefined ? { duracaoMs } : {}) };
  const { error: eUp } = await db.from('catalogos').update({ dados }).eq('id', reg.id);
  if (eUp) throw new Error('Não foi possível gravar o andamento da exportação.');
  return { aba: resultadoAba, resultado: { mes: d.mes, planilha: d.planilha, em: d.em, status, abas, erro: geral, ...(duracaoMs !== undefined ? { duracaoMs } : {}) }, concluida };
}

/** Exportação inteira em uma chamada (o agendamento): inicia, grava as abas e registra o andamento a cada uma. */
export async function executarExportacao(p: Entrada): Promise<ResultadoExportacao> {
  const it = await iniciarExportacao({ db: p.db, agora: p.agora, mes: p.mes, config: p.config });
  if (!it.ok && it.semRegistro) {
    // O histórico não pode impedir a gravação: sem registro inicial, exporta mesmo assim e registra o resultado no fim.
    const r = await exportarPlanilhasDoMes(p);
    try { await p.db.from('catalogos').insert({ tipo: TIPO_EXECUCAO_EXPORTACAO, posicao: 0, dados: { ...r, execucaoId: novaChaveExecucao() } }); } catch { /* best effort */ }
    return r;
  }
  if (!it.ok) return it.resultado;
  let r: ResultadoExportacao | null = null;
  try {
    for (const aba of ABAS_DADOS) {
      const x = await exportarAbaRegistrada({ ...p, chave: it.chave, aba });
      r = x.resultado;
      if (x.concluida) break;
    }
  } catch (e) {
    const erro = e instanceof Error && e.message === MSG_INTERROMPIDA ? MSG_INTERROMPIDA : mensagemSegura(e);
    r = { mes: it.mes, planilha: it.planilha, em: it.inicio, status: 'erro', abas: [], erro };
  }
  return r ?? { mes: it.mes, planilha: it.planilha, em: it.inicio, status: 'erro', abas: [], erro: 'Falha inesperada na exportação.' };
}

export async function listarExecucoesExportacao(db: any, limite = HISTORICO_EXPORTACAO, agora: Date = new Date()): Promise<ResultadoExportacao[]> {
  await marcarInterrompidasNoBanco(db, agora);
  const { data, error } = await db.from('catalogos').select('dados').eq('tipo', TIPO_EXECUCAO_EXPORTACAO)
    .order('created_at', { ascending: false }).limit(Math.max(limite, JANELA_HISTORICO));
  if (error) throw new Error('Não foi possível ler o histórico da exportação.');
  return ordenarHistorico((data ?? []).map((r: { dados: ResultadoExportacao }) => marcarInterrompida(r.dados, agora)), limite);
}
