// Autorização no servidor da Programação SISGP. Lê o papel pela sessão (has_role) e a configuração do banco a cada
// chamada, sem cache. Usada pelas funções de servidor (sisgp-manual.functions.ts) antes de qualquer gravação.
import { carregarConfigProgramacao } from './programacao-sisgp-run';
import { bloqueadoParaSessao, MSG_BLOQUEIO_SISGP, type ConfigBloqueioSisgp } from './bloqueio-sisgp-manual';

/** Cliente do banco usado no servidor (com a sessão do usuário). */
export type DbSessao = { rpc: (fn: string, args: Record<string, unknown>) => any; from: (t: string) => any };

export const MSG_CONFIG_ILEGIVEL = 'Não foi possível confirmar a configuração da importação do SISGP; nada foi gravado.';
export const MSG_PAPEL_ILEGIVEL = 'Não foi possível confirmar o seu papel; nada foi gravado.';

/** Papel (administrador ou não) e configuração, lidos agora do banco. Configuração ilegível: null (fail-closed). */
export async function lerSessaoBloqueio(db: DbSessao, userId: string): Promise<{ isAdmin: boolean; config: ConfigBloqueioSisgp }> {
  const { data: admin, error: erroPapel } = await db.rpc('has_role', { _user_id: userId, _role: 'admin' });
  if (erroPapel) throw new Error(MSG_PAPEL_ILEGIVEL);
  const isAdmin = admin === true;
  let config: ConfigBloqueioSisgp = null;
  try {
    const c = await carregarConfigProgramacao(db);
    config = { bloquearManualAnalistas: c.bloquearManualAnalistas };
  } catch {
    config = null;
  }
  return { isAdmin, config };
}

/** Operações da Programação SISGP (gravar, confirmar, desfazer lote, trocar plano): recusa para não-administrador com a
 *  opção ligada, e recusa quando não dá para ler a configuração. Lança erro com a mensagem para o usuário. */
export async function autorizarOperacaoSisgpManual(db: DbSessao, userId: string): Promise<{ isAdmin: boolean }> {
  const { isAdmin, config } = await lerSessaoBloqueio(db, userId);
  if (!isAdmin && config === null) throw new Error(MSG_CONFIG_ILEGIVEL);
  if (bloqueadoParaSessao(config, isAdmin)) throw new Error(MSG_BLOQUEIO_SISGP);
  return { isAdmin };
}

/** Executa `operacao` só depois da autorização; se recusada, `operacao` nunca roda (nada é gravado). */
export async function executarOperacaoSisgpManual<T>(db: DbSessao, userId: string, operacao: () => Promise<T>): Promise<T> {
  await autorizarOperacaoSisgpManual(db, userId);
  return operacao();
}
