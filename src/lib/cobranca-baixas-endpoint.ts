// Endpoint da Cobrança de baixas: POST /api/sheets/cobranca-baixas-agendado, com o mesmo segredo de agenda das outras
// rotinas (x-sheets-export-token). Roda só com a exportação LIGADA e dentro da janela. Uma chamada faz um recálculo.
// Responde só status, contagens e tempos (nunca títulos, nomes ou credenciais).
import { tokenDaAgendaConfere } from './agendamento-token';
import { HEADER_TOKEN_EXPORTACAO, SEGREDO_EXPORTACAO } from './exportacao-sheets-endpoint';
import { carregarConfigExportacao } from './exportacao-sheets-run';
import { dentroDaJanela } from './exportacao-sheets';
import { executarAtualizacaoCobranca } from './cobranca-baixas-run';

export type DepsEndpointCobranca = {
  env: Record<string, string | undefined>;
  db?: any;
  agora?: () => Date;
};

export async function tratarCobrancaBaixasAgendada(request: Request, deps: DepsEndpointCobranca): Promise<Response> {
  if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
  const db = deps.db ?? (await import('@/integrations/supabase/client.server')).supabaseAdmin;
  if (!(await tokenDaAgendaConfere(request.headers.get(HEADER_TOKEN_EXPORTACAO), deps.env, db))) return new Response('Unauthorized', { status: 401 });
  const agora = deps.agora ? deps.agora() : new Date();
  try {
    const config = await carregarConfigExportacao(db);
    if (!config.ativo) return Response.json({ status: 'desligada' });
    if (!dentroDaJanela(agora, config.janela)) return Response.json({ status: 'fora_da_janela' });
    const r = await executarAtualizacaoCobranca({ db, agora });
    // Falha: etapa e mensagem segura (já gravadas no histórico); nunca o texto cru do banco.
    if (r.status === 'erro') {
      console.info(`[cobranca-baixas] erro na etapa ${String(r.etapa)}`);
      return Response.json({ status: 'erro', etapa: r.etapa, erro: r.erroSeguro, codigo: r.codigo, tempos: r.tempos }, { status: 500 });
    }
    console.info(`[cobranca-baixas] ok: ${r.abertas ?? 0} abertas, ${r.avisosTotal ?? 0} avisos`);
    return Response.json({
      status: r.status, abertas: r.abertas, novas: r.novas, fechadas: r.fechadas, mantidasPorSuspensao: r.mantidasPorSuspensao,
      lidos: r.lidos, leituras: r.leituras, tempos: r.tempos, avisosTotal: r.avisosTotal,
    });
  } catch {
    return Response.json({ status: 'erro', etapa: null, erro: 'Falha inesperada na cobrança de baixas.' }, { status: 500 });
  }
}
