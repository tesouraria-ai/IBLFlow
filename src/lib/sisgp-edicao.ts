// Ajustes de campos SISGP feitos pela Contas a Pagar (sem acesso ao banco; a gravação fica em sisgp-gravacao.ts).
/** Plano trocado na tela de Contas a Pagar num lançamento do SISGP: vira escolha do analista (a linha deixa de ser "a
 *  conferir"), a escolha é salva por fornecedor + NF/título e o plano vale para as parcelas do mesmo título. */
export function marcaEscolhaSisgp(sisgp: Record<string, any> | undefined): Record<string, any> {
  return { ...(sisgp ?? {}), planoConferir: false, confianca: 'alta', motivoConfianca: 'escolhido pelo analista', planoOrigem: 'escolhido pelo analista' };
}

/** Campos SISGP depois de a Contas a Pagar mudar o plano e/ou o valor do lançamento: o plano vira escolha do analista
 *  (sai "Plano a conferir"); o valor alterado tira o selo de valor estimado. O valor do SISGP (valorGravado) não muda,
 *  para a reimportação saber que o analista alterou. */
export function sisgpAposEdicao(sisgp: Record<string, any> | undefined, mudou: { plano?: boolean; valor?: boolean }): Record<string, any> {
  let s: Record<string, any> = { ...(sisgp ?? {}) };
  if (mudou.plano) s = marcaEscolhaSisgp(s);
  if (mudou.valor) s = { ...s, valorEstimado: false, valorAdefinir: false };
  return s;
}
