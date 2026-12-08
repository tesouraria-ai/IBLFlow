// Endpoint da Programação SISGP automática: POST /api/sheets/programacao-sisgp-agendado, com o mesmo segredo de agenda
// das receitas (x-sheets-export-token). Roda só com a exportação LIGADA, dentro da janela e com o modo não desligado.
// Uma chamada processa uma empresa (?empresa=RA) ou a aba toda, e responde só contagens e tempos (nunca credenciais).
import { tokenDaAgendaConfere } from './agendamento-token';
import { HEADER_TOKEN_EXPORTACAO, SEGREDO_EXPORTACAO } from './exportacao-sheets-endpoint';
import { carregarConfigExportacao } from './exportacao-sheets-run';
import { dentroDaJanela, mesDeReferencia } from './exportacao-sheets';
import { carregarConfigProgramacao, executarProgramacaoSisgp, ESCOPOS_PROGRAMACAO, ESCOPO_PADRAO_PROGRAMACAO, type EscopoProgramacao } from './programacao-sisgp-run';

export type DepsEndpointProgramacao = {
  env: Record<string, string | undefined>;
  fetchFn: typeof fetch;
  db?: any;
  agora?: () => Date;
};

export async function tratarProgramacaoSisgpAgendada(request: Request, deps: DepsEndpointProgramacao): Promise<Response> {
  if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
  const db = deps.db ?? (await import('@/integrations/supabase/client.server')).supabaseAdmin;
  if (!(await tokenDaAgendaConfere(request.headers.get(HEADER_TOKEN_EXPORTACAO), deps.env, db))) return new Response('Unauthorized', { status: 401 });
  const agora = deps.agora ? deps.agora() : new Date();
  try {
    const config = await carregarConfigExportacao(db);
    if (!config.ativo) return Response.json({ status: 'desligada' });
    if (!dentroDaJanela(agora, config.janela)) return Response.json({ status: 'fora_da_janela' });
    const cfg = await carregarConfigProgramacao(db);
    if (cfg.modo === 'desligada') return Response.json({ status: 'desligada', modo: 'desligada' });
    const empresa = new URL(request.url).searchParams.get('empresa')?.trim().toUpperCase() || null;
    // Escopo: ?escopo=diario (padrão) ou ?escopo=completa. Outro valor é recusado (não roda nada).
    const escopoBruto = (new URL(request.url).searchParams.get('escopo') ?? ESCOPO_PADRAO_PROGRAMACAO).trim().toLowerCase();
    if (!(ESCOPOS_PROGRAMACAO as readonly string[]).includes(escopoBruto)) {
      return Response.json({ status: 'erro', erro: 'Escopo inválido: use diario ou completa.' }, { status: 400 });
    }
    const escopo = escopoBruto as EscopoProgramacao;
    const r = await executarProgramacaoSisgp({ db, env: deps.env, fetchFn: deps.fetchFn, agora, mes: mesDeReferencia(agora), config, modo: cfg.modo, empresa, escopo });
    console.info(`[programacao-sisgp] ${r.mes}: ${r.status} (${r.modo}, ${r.escopo}${r.empresa ? `, ${r.empresa}` : ''}, ${r.gravacoes ?? 0} gravações, ${r.adiadas ?? 0} adiadas)`);
    // Só contagens e tempos: nada de títulos, nomes ou credenciais.
    return Response.json({
      status: r.status, modo: r.modo, empresa: r.empresa, execucaoId: r.execucaoId, lidas: r.lidas, lidasEmpresa: r.lidasEmpresa,
      criar: r.criar, atualizar: r.atualizar, cancelar: r.cancelar, vincular: r.vincular, pagar: r.pagar, corrigirBaixa: r.corrigirBaixa, desfazerPagamento: r.desfazerPagamento,
      restaurar: r.restaurar, duplicados: r.duplicados, totalPendencias: r.totalPendencias, tempos: r.tempos, aviso: r.aviso, erro: r.erro,
      escopo: r.escopo, lidasDaAba: r.lidasDaAba, gravacoes: r.gravacoes, adiadas: r.adiadas,
    });
  } catch {
    return Response.json({ status: 'erro', erro: 'Falha inesperada na programação SISGP.' }, { status: 500 });
  }
}
