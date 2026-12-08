// Nomes oficiais dos planos de contas. Correções de grafia conhecidas: o nome antigo (comparado sem acento e sem
// maiúsculas) passa a ser o oficial na lista dos planos (dropdowns) e na importação. Lançamentos já gravados não mudam.

const chave = (s?: string | null) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

/** Nome antigo (normalizado: sem acento, maiúsculo) → nome oficial. */
export const CORRECOES_DE_PLANO: Readonly<Record<string, string>> = {
  'MANUTECAO MAQUINAS E EQUIP.': 'Manutenção Maquinas e Equip.', // faltava o "n" (05/11/2026)
};

/** Nome oficial do plano (aplica a correção de grafia, se houver; senão devolve o nome como veio). */
export function nomeOficialDoPlano(nome?: string | null): string {
  return CORRECOES_DE_PLANO[chave(nome)] ?? String(nome ?? '').trim();
}

/** Lista de planos com os nomes oficiais e sem repetir (o primeiro com o mesmo código e nome fica). */
export function corrigirPlanos<T extends { nome: string; codigo?: string }>(planos: T[]): T[] {
  const vistos = new Set<string>();
  return (planos ?? []).map(p => ({ ...p, nome: nomeOficialDoPlano(p.nome) })).filter(p => {
    const k = `${p.codigo ?? ''}|${chave(p.nome)}`;
    if (vistos.has(k)) return false;
    vistos.add(k);
    return true;
  });
}

export const MOTIVO_PLANO_NAO_CADASTRADO = 'Plano de contas não cadastrado';
