// Gravação dos recebimentos em dinheiro do IXC: início por empresa (catalogos, tipo ixc_receitas_inicio) e aviso para a
// importação de planilha. Funções puras (sem banco nem rede).

export const TIPO_INICIO_RECEITA = 'ixc_receitas_inicio';
export const EMPRESAS_RECEITAS_IXC = ['IBL NET', 'NET PARA', 'ML NET'] as const;
/** O IXC lança a partir de 15/11/2026; o que veio por planilha até 14/11 fica como está. */
export const INICIO_RECEITAS_PADRAO: Record<string, string> = { 'IBL NET': '2026-11-15', 'NET PARA': '2026-11-15', 'ML NET': '2026-11-15' };
export const AVISO_DINHEIRO_IXC = 'dinheiro desta empresa nesta data já vem do IXC — estas linhas vão duplicar';
/** Estornos por execução: no máximo 20 e 2% dos recebimentos gravados (o que for menor, com mínimo de 1). */
export const LIMITE_ESTORNOS_RECEITAS = 20;
export const PERCENTUAL_ESTORNOS_RECEITAS = 0.02;

/** Início de uma empresa: o configurado (catalogos) ou o padrão. Empresa fora da lista: nenhum (null). */
export function inicioDaEmpresa(inicios: Record<string, string>, empresa: string): string | null {
  const v = inicios[empresa] ?? INICIO_RECEITAS_PADRAO[empresa];
  return v ?? null;
}

/** Recebimento em dinheiro vindo da planilha: planoContas "Dinheiro" ou banco "Dinheiro". */
export function ehDinheiroDePlanilha(dados: { planoContas?: unknown; banco?: unknown }): boolean {
  return String(dados.planoContas ?? '').trim().toLowerCase() === 'dinheiro' || String(dados.banco ?? '').trim().toLowerCase() === 'dinheiro';
}

/** Ids das linhas de planilha em dinheiro de uma empresa do IXC com data a partir do início dela: estas duplicam o IXC. */
export function linhasDinheiroJaDoIxc(linhas: { id: string; dados: { planoContas?: unknown; banco?: unknown; empresaNome?: unknown; dataPagamento?: unknown; dataLancamento?: unknown } }[], inicios: Record<string, string>): Set<string> {
  const out = new Set<string>();
  for (const l of linhas) {
    const empresa = String(l.dados.empresaNome ?? '');
    const inicio = (EMPRESAS_RECEITAS_IXC as readonly string[]).includes(empresa) ? inicioDaEmpresa(inicios, empresa) : null;
    if (!inicio || !ehDinheiroDePlanilha(l.dados)) continue;
    const data = String(l.dados.dataPagamento || l.dados.dataLancamento || '').slice(0, 10);
    if (data && data >= inicio) out.add(l.id);
  }
  return out;
}
