// Autenticação dos endpoints agendados (exportação e importações SISGP). O token vem no cabeçalho x-sheets-export-token.
// Com SHEETS_EXPORT_TOKEN no ambiente, compara com ele (como sempre foi). Sem ele, pergunta ao cofre do banco pela função
// sheets_export_token_confere (segredo 'sheets_export_token' no Vault, só service_role). Não confere, ou erro → false.
// Nunca registra o token em log nem na resposta.
import { tokenConfere } from './ixc-agenda';

export const SEGREDO_AGENDA_AMBIENTE = 'SHEETS_EXPORT_TOKEN';
export const FUNCAO_CONFERE_TOKEN_AGENDA = 'sheets_export_token_confere';

export async function tokenDaAgendaConfere(
  recebido: string | null | undefined,
  env: Record<string, string | undefined>,
  db: { rpc: (nome: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }> } | null | undefined,
): Promise<boolean> {
  if (!recebido) return false;
  const esperado = env[SEGREDO_AGENDA_AMBIENTE];
  if (esperado) return tokenConfere(recebido, esperado);
  try {
    const { data, error } = await db!.rpc(FUNCAO_CONFERE_TOKEN_AGENDA, { p_token: recebido });
    return !error && data === true;
  } catch {
    return false;
  }
}
