// Endpoint da importação das receitas SISGP: POST /api/sheets/receitas-sisgp-agendado, com o segredo SHEETS_EXPORT_TOKEN no
// cabeçalho x-sheets-export-token (mesmo da exportação). Roda só com a exportação LIGADA e dentro da janela (07h–19h de
// São Paulo), como a exportação. Responde status e contagens; nunca credenciais.
import { tokenDaAgendaConfere } from './agendamento-token';
import { HEADER_TOKEN_EXPORTACAO, SEGREDO_EXPORTACAO } from './exportacao-sheets-endpoint';
import { carregarConfigExportacao } from './exportacao-sheets-run';
import { dentroDaJanela, mesDeReferencia } from './exportacao-sheets';
import { executarReceitasSisgp } from './receitas-sisgp-run';
import { executarDespesasSisgp } from './despesas-sisgp-run';

export type DepsEndpointReceitas = {
  env: Record<string, string | undefined>;
  fetchFn: typeof fetch;
  db?: any;
  agora?: () => Date;
};

export async function tratarReceitasSisgpAgendada(request: Request, deps: DepsEndpointReceitas): Promise<Response> {
  if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
  const db = deps.db ?? (await import('@/integrations/supabase/client.server')).supabaseAdmin;
  if (!(await tokenDaAgendaConfere(request.headers.get(HEADER_TOKEN_EXPORTACAO), deps.env, db))) return new Response('Unauthorized', { status: 401 });
  const agora = deps.agora ? deps.agora() : new Date();
  try {
    const config = await carregarConfigExportacao(db);
    if (!config.ativo) return Response.json({ status: 'desligada' });
    if (!dentroDaJanela(agora, config.janela)) return Response.json({ status: 'fora_da_janela' });
    const r = await executarReceitasSisgp({ db, env: deps.env, fetchFn: deps.fetchFn, agora, mes: mesDeReferencia(agora), config });
    console.info(`[receitas-sisgp] ${r.mes}: ${r.status}`); // só o mês e o status
    // Despesas na mesma hora e na mesma janela: a falha de uma não impede a outra.
    const d = await executarDespesasSisgp({ db, env: deps.env, fetchFn: deps.fetchFn, agora, mes: mesDeReferencia(agora), config });
    console.info(`[despesas-sisgp] ${d.mes}: ${d.status}`);
    // A Programação SISGP NÃO roda aqui: tem endpoint próprio (programacao-sisgp-agendado), para caber no tempo da chamada.
    return Response.json({
      status: r.status, mes: r.mes, criadas: r.criadas, jaExistentes: r.jaExistentes, sumiram: r.sumiram, mudaram: r.mudaram, totalPendencias: r.totalPendencias, aviso: r.aviso, erro: r.erro,
      despesas: { status: d.status, criadas: d.criadas, pagas: d.pagas, jaExistentes: d.jaExistentes, totalPendencias: d.totalPendencias, totalARevisar: d.totalARevisar, aviso: d.aviso, erro: d.erro },
    });
  } catch {
    return Response.json({ status: 'erro', erro: 'Falha inesperada na importação.' }, { status: 500 });
  }
}
