// Cartões por analista (tela de Configurações → Cobrança de baixas). Função pura, sem banco.
// O formato gravado é o de sempre: lista de analistas e lista plana de atribuições (empresas, filial?, sistema?).
// Na tela, cada analista tem um ESCOPO PRINCIPAL (chips de empresa + um sistema para todas elas) e as EXCEÇÕES
// (linhas com filial ou sistema diferente do principal). Ao carregar, as atribuições sem filial com o sistema principal
// viram chips; as demais viram exceções. Ao salvar, o escopo principal vira uma atribuição e cada exceção vira uma.
import { mesmaEmpresa } from './utils';
import type { CadastroCobranca } from './cobranca-cadastro';
import type { Analista, AtribuicaoAnalista } from './cobranca-baixas';

export type Sistema = 'SISGP' | 'IXC';
/** Linha de exceção: empresas, filial opcional e sistema opcional (vazio = todos). `id` só existe na tela. */
export type Responsabilidade = { id?: number; empresas: string[]; filial?: string; sistema?: Sistema };
/** Um analista na tela. `empresas` e `sistema` são o escopo principal; `excecoes`, as linhas com filial ou sistema diferente. */
export type CartaoAnalista = {
  id?: number; usuario: string; nome?: string; nomes: string[];
  empresas: string[]; sistema?: Sistema; excecoes: Responsabilidade[];
};

const semSistema = (s?: string) => s ?? '';

/** Sistema do escopo principal: o mais usado entre as atribuições sem filial (empate: "Todos" vence). */
function sistemaPrincipal(linhas: AtribuicaoAnalista[]): Sistema | undefined {
  const sem = linhas.filter(r => !r.filial);
  if (!sem.length) return undefined;
  const contagem = new Map<string, number>();
  for (const r of sem) contagem.set(semSistema(r.sistema), (contagem.get(semSistema(r.sistema)) ?? 0) + 1);
  const [escolhido] = [...contagem.entries()].sort((a, b) =>
    b[1] - a[1] || (a[0] === '' ? -1 : b[0] === '' ? 1 : a[0].localeCompare(b[0])));
  return escolhido[0] === '' ? undefined : (escolhido[0] as Sistema);
}

/** Cartões a partir do cadastro gravado. Atribuição de quem não é analista não entra (o servidor já a descarta). */
export function paraCartoes(c: Pick<CadastroCobranca, 'analistas' | 'atribuicoes'>): CartaoAnalista[] {
  return c.analistas.map(a => {
    const linhas = (c.atribuicoes ?? []).filter(x => x.usuario === a.usuario);
    const sistema = sistemaPrincipal(linhas);
    const noPrincipal = (r: AtribuicaoAnalista) => !r.filial && semSistema(r.sistema) === semSistema(sistema);
    const empresas = [...new Set(linhas.filter(noPrincipal).flatMap(r => r.empresas ?? []))];
    const excecoes: Responsabilidade[] = linhas.filter(r => !noPrincipal(r)).map(r => ({
      empresas: [...(r.empresas ?? [])], ...(r.filial ? { filial: r.filial } : {}), ...(r.sistema ? { sistema: r.sistema } : {}),
    }));
    return {
      usuario: a.usuario,
      ...(a.nome ? { nome: a.nome } : {}),
      nomes: [...(a.nomes ?? [])],
      empresas, ...(sistema ? { sistema } : {}), excecoes,
    };
  });
}

/** Cadastro no formato gravado: uma entrada de analista por cartão; por cartão, uma atribuição com o escopo principal
 *  (se houver empresas) e uma por exceção. Campos `id` da tela não vão para o banco. */
export function dosCartoes(cartoes: CartaoAnalista[]): { analistas: Analista[]; atribuicoes: AtribuicaoAnalista[] } {
  const analistas: Analista[] = cartoes.map(c => ({ usuario: c.usuario, ...(c.nome ? { nome: c.nome } : {}), nomes: [...c.nomes] }));
  const atribuicoes: AtribuicaoAnalista[] = cartoes.flatMap(c => [
    ...(c.empresas.length ? [{ usuario: c.usuario, empresas: [...c.empresas], ...(c.sistema ? { sistema: c.sistema } : {}) }] : []),
    ...c.excecoes.map(e => ({ usuario: c.usuario, empresas: [...e.empresas], ...(e.filial ? { filial: e.filial } : {}), ...(e.sistema ? { sistema: e.sistema } : {}) })),
  ]);
  return { analistas, atribuicoes };
}

/** Todas as empresas de um cartão (principal e exceções). */
export const empresasDoCartao = (c: Pick<CartaoAnalista, 'empresas' | 'excecoes'>) => [...c.empresas, ...c.excecoes.flatMap(e => e.empresas)];

/** Empresas do catálogo que nenhum cartão cobre (aviso, não bloqueia). Mesmo critério de grupo (aliases contam igual). */
export function empresasSemAnalista(cartoes: CartaoAnalista[], empresasCadastradas: readonly string[]): string[] {
  const cobertas = cartoes.flatMap(empresasDoCartao);
  return [...empresasCadastradas]
    .filter(e => !cobertas.some(x => mesmaEmpresa(x, e)))
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/** Liga/desliga uma empresa numa lista (chip). Mantém a ordem de quem já estava marcado. */
export const alternarEmpresa = (marcadas: readonly string[], nome: string): string[] =>
  marcadas.includes(nome) ? marcadas.filter(x => x !== nome) : [...marcadas, nome];

/** Remove o cartão e, com ele, todas as suas exceções (elas só existem dentro do cartão). */
export const removerCartao = (cartoes: CartaoAnalista[], indice: number): CartaoAnalista[] => cartoes.filter((_, k) => k !== indice);
