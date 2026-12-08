// Endpoint da sincronização automática: POST /api/ixc/sincronizar-agendado com o cabeçalho x-ixc-agenda-token. Sem o
// segredo configurado (IXC_AGENDA_TOKEN) ou com token errado: 401, sem dizer o motivo. Roda a execução de cada acesso e
// responde só com status e contagens. Credenciais e URLs do IXC nunca entram na resposta nem no log.
import type { Buscar, Env } from './ixc';
import { ACESSOS_AGENDA, HEADER_TOKEN_AGENDA, SEGREDO_AGENDA, tokenConfere, type StatusAgenda } from './ixc-agenda';
import type { AcessoChave, ModoLeitura } from './ixc-sincronizacao';
import { MODOS_LEITURA } from './ixc-sincronizacao';
import { executarSincronizacaoAutomatica, type ResultadoAgenda } from './ixc-agenda.functions';
import { creditoDaFichaNoServidor } from './ixc-sincronizacao.functions';

export type DepsEndpoint = {
  env: Env;
  buscar: Buscar;
  /** Injetáveis (testes). Em produção: cliente de serviço do Supabase e a execução real. */
  db?: any;
  executar?: typeof executarSincronizacaoAutomatica;
  creditoFicha?: (id: string) => Promise<unknown>;
};

export async function tratarSincronizacaoAgendada(request: Request, deps: DepsEndpoint): Promise<Response> {
  if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
  if (!tokenConfere(request.headers.get(HEADER_TOKEN_AGENDA), deps.env[SEGREDO_AGENDA])) return new Response('Unauthorized', { status: 401 });
  const db = deps.db ?? (await import('@/integrations/supabase/client.server')).supabaseAdmin;
  // Sem usuário logado: o crédito da ficha roda como sistema (mesma rotina, sem a checagem de acesso do usuário).
  const creditoFicha = deps.creditoFicha ?? ((id: string) => creditoDaFichaNoServidor({ supabase: db, userId: null as any }, id, { sistema: true }));
  // Um acesso e um modo por chamada: {"acesso":"ibl","modo":"mes"} ou {"acesso":"mlnet","modo":"completa"}. Sem isso, nada roda.
  const pedido = await lerPedido(request);
  if (!pedido) return Response.json({ erro: 'Informe o acesso e o modo: {"acesso":"ibl","modo":"mes"|"completa"}' }, { status: 400 });
  const { acesso, modo } = pedido;
  const executar = deps.executar ?? executarSincronizacaoAutomatica;
  let r: ResultadoAgenda;
  try { r = await executar(db, acesso, deps.env, deps.buscar, { creditoFicha, modo }); }
  catch { r = { acesso, status: 'erro_gravacao' as StatusAgenda, criados: 0, atualizados: 0, pagos: 0, cancelados: 0, pendencias: 0, conflitos: 0, informativas: 0, erro: 'Falha inesperada' }; }
  console.info(`[ixc-agenda] ${acesso}: ${r.status}`); // só acesso e status
  return Response.json({ resultados: [r] });
}

/** Lê {"acesso": "ibl" | "mlnet", "modo": "mes" | "completa"} do corpo. Corpo ausente ou inválido: null. */
async function lerPedido(request: Request): Promise<{ acesso: AcessoChave; modo: ModoLeitura } | null> {
  try {
    const corpo = await request.json() as { acesso?: unknown; modo?: unknown };
    const acesso = ACESSOS_AGENDA.find(a => a === corpo?.acesso);
    const modo = MODOS_LEITURA.find(m => m === corpo?.modo);
    return acesso && modo ? { acesso, modo } : null;
  } catch { return null; }
}
