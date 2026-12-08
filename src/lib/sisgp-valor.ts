// Módulo folha (sem imports): a conciliação importa daqui, para não puxar a cadeia do SISGP.
/** Título com valor a definir (valor 0,00 sem referência): fica fora das sugestões de conciliação automática e das somas
 *  "a pagar" do dia. */
export function valorADefinirSisgp(m: { valor?: unknown; sisgp?: any; dados?: any } | null | undefined): boolean {
  const sg = m?.sisgp ?? m?.dados?.sisgp;
  return !!sg?.valorAdefinir;
}
