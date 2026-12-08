// Endpoint do agendamento da exportação: POST /api/sheets/exportar-agendado com o cabeçalho x-sheets-export-token (segredo
// SHEETS_EXPORT_TOKEN). Mesmo modelo da sincronização IXC: sem segredo configurado ou token errado, 401 sem motivo. Roda só
// se a exportação estiver ligada e dentro da janela (padrão 07h–19h de São Paulo). Responde status e contagens, nunca
// credenciais.
import { tokenDaAgendaConfere } from './agendamento-token';
import { competenciaDoMes, dentroDaJanela, mesDeReferencia } from './exportacao-sheets';
import { executarExportacao, carregarConfigExportacao } from './exportacao-sheets-run';

export const HEADER_TOKEN_EXPORTACAO = 'x-sheets-export-token';
export const SEGREDO_EXPORTACAO = 'SHEETS_EXPORT_TOKEN';

export type DepsEndpointExportacao = {
  env: Record<string, string | undefined>;
  fetchFn: typeof fetch;
  /** Injetável (testes). Em produção: cliente de serviço do Supabase. */
  db?: any;
  agora?: () => Date;
};

export async function tratarExportacaoAgendada(request: Request, deps: DepsEndpointExportacao): Promise<Response> {
  if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
  const db = deps.db ?? (await import('@/integrations/supabase/client.server')).supabaseAdmin;
  if (!(await tokenDaAgendaConfere(request.headers.get(HEADER_TOKEN_EXPORTACAO), deps.env, db))) return new Response('Unauthorized', { status: 401 });
  const agora = deps.agora ? deps.agora() : new Date();
  try {
    const config = await carregarConfigExportacao(db);
    if (!config.ativo) return Response.json({ status: 'desligada' });
    if (!dentroDaJanela(agora, config.janela)) return Response.json({ status: 'fora_da_janela' });
    const r = await executarExportacao({ db, env: deps.env, fetchFn: deps.fetchFn, agora, mes: mesDeReferencia(agora), config });
    console.info(`[exportacao-sheets] ${competenciaDoMes(mesDeReferencia(agora))}: ${r.status}`); // só o mês e o status
    return Response.json({ status: r.status, mes: r.mes, abas: r.abas.map(a => ({ aba: a.aba, status: a.status, quantidade: a.quantidade, erro: a.erro })), erro: r.erro });
  } catch {
    return Response.json({ status: 'erro', erro: 'Falha inesperada na exportação.' }, { status: 500 });
  }
}
