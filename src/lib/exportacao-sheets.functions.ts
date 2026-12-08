// Funções de servidor da exportação para o Google Sheets (tela de Configurações, só administrador). A credencial do Google
// é lida do ambiente do servidor; a tela só recebe se ela está configurada (sim/não), nunca o conteúdo.
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { ABAS_DADOS, ESQUEMA_MES_OPCIONAL, EMAIL_VALIDO, mesDaOperacao, mesDeReferencia, type AbaDados, type MesRef } from './exportacao-sheets';
import { SEGREDO_GOOGLE } from './google-auth';
import { carregarConfigExportacao, exportarAbaRegistrada, iniciarExportacao, salvarConfigExportacao } from './exportacao-sheets-run';
import { executarReceitasSisgp } from './receitas-sisgp-run';
import { executarDespesasSisgp, carregarUsuariosBloqueados, salvarUsuariosBloqueados, carregarPlanos, trocarPlanoDespesaSisgp } from './despesas-sisgp-run';
import { carregarConfigProgramacao, executarProgramacaoSisgp, MODOS_PROGRAMACAO_SISGP, salvarConfigProgramacao } from './programacao-sisgp-run';
import { lerPaginaHistorico } from './exportacao-historico';
import { TAMANHO_PAGINA_MAIS, TAMANHO_PRIMEIRA_PAGINA, TIPOS_HISTORICO, type TipoHistorico } from './historico-paginas';

async function exigirAdmin(context: { supabase: any; userId: string }) {
  const { data, error } = await context.supabase.rpc('has_role', { _user_id: context.userId, _role: 'admin' });
  if (error || !data) throw new Error('Apenas o administrador pode exportar para o Google Sheets.');
}

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

export const lerExportacaoSheets = createServerFn({ method: 'GET' })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await exigirAdmin(context);
    const config = await carregarConfigExportacao(context.supabase);
    // Históricos: só a primeira página (3 de cada). O restante vem por "Ver mais" (lerHistoricoExportacaoSheets).
    const paginas = await Promise.all(TIPOS_HISTORICO.map(t => lerPaginaHistorico(context.supabase, t, 0, TAMANHO_PRIMEIRA_PAGINA)));
    const [execucoes, receitasHistorico, programacaoHistorico, despesasHistorico] = [paginas[3], paginas[0], paginas[1], paginas[2]].map(p => p!.itens);
    const historicoMais = { receitas: paginas[0]!.temMais, programacao: paginas[1]!.temMais, despesas: paginas[2]!.temMais, execucoes: paginas[3]!.temMais };
    const usuariosBloqueados = await carregarUsuariosBloqueados(context.supabase);
    const planosDespesas = await carregarPlanos(context.supabase);
    const configProgramacao = await carregarConfigProgramacao(context.supabase);
    const modoProgramacao = configProgramacao.modo;
    return { config, execucoes, receitasHistorico, despesasHistorico, usuariosBloqueados, planosDespesas, modoProgramacao, configProgramacao, programacaoHistorico, historicoMais, credencialConfigurada: !!process.env[SEGREDO_GOOGLE]?.trim() };
  });

/** "Ver mais" de um histórico: próxima página (mais recente primeiro, por created_at). Só administrador. */
export const lerHistoricoExportacaoSheets = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    tipo: z.enum(TIPOS_HISTORICO as unknown as [TipoHistorico, ...TipoHistorico[]]),
    offset: z.number().int().min(0).max(100000),
    limite: z.number().int().min(1).max(TAMANHO_PAGINA_MAIS),
  }).parse(d ?? {}))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    return lerPaginaHistorico(context.supabase, data.tipo, data.offset, data.limite);
  });

export const salvarExportacaoSheets = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    ativo: z.boolean(),
    nomeBase: z.string().trim().min(3).max(120),
    sufixo: z.string().max(40),
    emails: z.array(z.string().trim().max(254)).max(20).refine(l => l.every(e => e === '' || EMAIL_VALIDO.test(e)), 'E-mail inválido'),
    janela: z.object({ inicio: z.string().regex(HORA), fim: z.string().regex(HORA) }),
    planilhaId: z.string().trim().max(200),
  }).parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    const emails = data.emails.map(e => e.trim()).filter(Boolean);
    await salvarConfigExportacao(context.supabase, { ...data, emails });
    return { ok: true };
  });

const MES_VALIDO = z.object({
  ano: z.number().int().min(2020).max(2100).optional(),
  mes: z.number().int().min(1).max(12).optional(),
}).refine(v => (v.ano === undefined) === (v.mes === undefined), 'Informe ano e mês juntos');

/** Atualiza agora (ignora ligado/janela) em etapas: 1) inicia (registro "em andamento") e devolve as abas; 2) a tela chama
 *  exportarAbaSheets uma aba por vez. Assim cada chamada fica dentro do limite de tempo do servidor. */
export const iniciarExportacaoSheets = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => MES_VALIDO.parse(d ?? {}))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    const agora = new Date();
    const mes: MesRef = data.ano !== undefined && data.mes !== undefined ? { ano: data.ano, mes: data.mes } : mesDeReferencia(agora);
    const config = await carregarConfigExportacao(context.supabase);
    const r = await iniciarExportacao({ db: context.supabase, agora, mes, config });
    if (!r.ok) return { ok: false as const, resultado: r.resultado };
    return { ok: true as const, execucaoId: r.chave, ano: mes.ano, mes: mes.mes, planilha: r.planilha, abas: [...ABAS_DADOS] as AbaDados[] };
  });

/** Grava uma aba da execução iniciada (uma por chamada). Devolve a aba e o andamento; `concluida` quando a última terminou. */
export const exportarAbaSheets = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    execucaoId: z.string().min(1).max(100),
    ano: z.number().int().min(2020).max(2100),
    mes: z.number().int().min(1).max(12),
    aba: z.enum([...ABAS_DADOS] as [AbaDados, ...AbaDados[]]),
  }).parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    const agora = new Date();
    const config = await carregarConfigExportacao(context.supabase);
    return exportarAbaRegistrada({ db: context.supabase, env: process.env, fetchFn: fetch, agora, mes: { ano: data.ano, mes: data.mes }, config, chave: data.execucaoId, aba: data.aba });
  });

/** Importa as receitas SISGP do mês agora (ignora ligado/janela), como a agenda faria. */
/** Importa as receitas SISGP de um mês (ano e mês juntos) ou, sem eles, do mês atual. Só a planilha daquele mês; quem já
 *  existe não é duplicado (a checagem é a mesma da importação automática). */
export const importarReceitasSisgpAgora = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => ESQUEMA_MES_OPCIONAL.parse(d ?? {}))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    const agora = new Date();
    const config = await carregarConfigExportacao(context.supabase);
    return executarReceitasSisgp({ db: context.supabase, env: process.env, fetchFn: fetch, agora, mes: mesDaOperacao(data, agora), config });
  });

/** Importa as despesas SISGP (LOJA) de um mês (ano e mês juntos) ou, sem eles, do mês atual. `simular`: não grava. */
export const importarDespesasSisgpAgora = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => ({ ...ESQUEMA_MES_OPCIONAL.parse(d ?? {}), simular: (d as { simular?: unknown } | undefined)?.simular === true }))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    const agora = new Date();
    const config = await carregarConfigExportacao(context.supabase);
    return executarDespesasSisgp({ db: context.supabase, env: process.env, fetchFn: fetch, agora, mes: mesDaOperacao(data, agora), config, simular: data.simular });
  });

export const salvarUsuariosBloqueadosDespesas = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ usuarios: z.array(z.string().trim().min(1).max(60)).max(50) }).parse(d ?? {}))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    return { usuarios: await salvarUsuariosBloqueados(context.supabase, data.usuarios) };
  });

/** Troca de plano na revisão das despesas SISGP: grava o lançamento e a escolha salva do fornecedor (só administrador). */
export const trocarPlanoDespesaSisgpAgora = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    id: z.string().min(1).max(200), versao: z.string().min(1).max(100), plano: z.string().trim().min(1).max(200),
  }).parse(d ?? {}))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    return { status: await trocarPlanoDespesaSisgp(context.supabase, { ...data, agora: new Date() }) };
  });

/** Configuração da Programação SISGP (modo e bloqueio para analistas): só administrador. */
export const salvarModoProgramacaoSisgpAgora = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    modo: z.enum(MODOS_PROGRAMACAO_SISGP as unknown as [string, ...string[]]),
    bloquearManualAnalistas: z.boolean().optional(),
  }).parse(d ?? {}))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    const atual = await carregarConfigProgramacao(context.supabase);
    return salvarConfigProgramacao(context.supabase, { modo: data.modo as any, bloquearManualAnalistas: data.bloquearManualAnalistas ?? atual.bloquearManualAnalistas });
  });

/** "Rodar agora" da Programação SISGP (só administrador): mesmo processamento do endpoint agendado, uma empresa por chamada. */
export const rodarProgramacaoSisgpAgora = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ empresa: z.string().trim().min(1).max(20).optional(), escopo: z.enum(['diario', 'completa']).optional() }).parse(d ?? {}))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    const cfg = await carregarConfigProgramacao(context.supabase);
    if (cfg.modo === 'desligada') return { status: 'desligada', modo: 'desligada' };
    const agora = new Date();
    const config = await carregarConfigExportacao(context.supabase);
    return executarProgramacaoSisgp({ db: context.supabase, env: process.env, fetchFn: fetch, agora, mes: mesDeReferencia(agora), config, modo: cfg.modo, empresa: data.empresa?.toUpperCase() ?? null, escopo: data.escopo ?? 'diario' });
  });

/** Bloqueio da importação manual da Programação para analistas: qualquer usuário logado lê (só o valor, sem segredos). */
export const lerBloqueioProgramacaoSisgp = createServerFn({ method: 'GET' })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const c = await carregarConfigProgramacao(context.supabase);
    return { bloquearManualAnalistas: c.bloquearManualAnalistas };
  });
