// Bloqueio da importação manual de contas a pagar do SISGP para quem não é administrador (com a opção
// "Bloquear importação manual da Programação SISGP para analistas" ligada). Regra pura: sem banco e sem rede.
// Quem decide no servidor é a função de autorização (sisgp-manual.functions.ts), que lê a configuração do banco
// a cada chamada e o papel pela sessão. Esta regra é a mesma nos dois lados.

export const MSG_BLOQUEIO_SISGP = 'Importação manual do SISGP bloqueada pelo administrador; a programação é sincronizada automaticamente';

/** Configuração lida do banco (`programacao_sisgp_config`). `null` = não foi possível ler: trata como bloqueado (fail-closed). */
export type ConfigBloqueioSisgp = { bloquearManualAnalistas: boolean } | null;

/** Bloqueado para esta sessão? Só não-administradores; sem configuração lida, também (fail-closed). */
export function bloqueadoParaSessao(config: ConfigBloqueioSisgp | undefined, isAdmin: boolean): boolean {
  if (isAdmin) return false;
  if (config === null || config === undefined) return true;
  return config.bloquearManualAnalistas === true;
}

/** Visibilidade da Programação SISGP na tela de importação (fail-closed: sem configuração lida, não-admin não vê). */
export function podeVerProgramacaoSisgp(config: ConfigBloqueioSisgp | undefined, isAdmin: boolean): boolean {
  return !bloqueadoParaSessao(config, isAdmin);
}
