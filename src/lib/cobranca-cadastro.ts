// Cadastro da Cobrança de baixas (função pura): analistas (usuário do app ↔ nomes usados no conciliadoPor, SISGP e IXC),
// atribuição analista × empresas (uma ou várias) × filial × sistema e feriados (tolerância de 1 dia útil).
// Erros de cadastro bloqueiam o SALVAMENTO (nada é gravado se houver algum). No recálculo, o que estiver errado no banco
// é ignorado com aviso (ver cobranca-baixas-run.ts).
import { chaveNome } from './sisgp';
import { mesmaEmpresa } from './utils';
import type { Analista, AtribuicaoAnalista } from './cobranca-baixas';

export type CadastroCobranca = {
  analistas: Analista[];
  atribuicoes: AtribuicaoAnalista[];
  /** Datas AAAA-MM-DD de feriado (não contam como dia útil). */
  feriados: string[];
};

const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;
const SISTEMAS = ['SISGP', 'IXC'] as const;

export const CADASTRO_VAZIO: CadastroCobranca = { analistas: [], atribuicoes: [], feriados: [] };

/** Lista de empresas digitada ou gravada: "A, B; C" ou ["A", "B"] → ["A", "B", "C"] (sem vazios nem repetidos). */
export function dividirEmpresas(valor: unknown): string[] {
  const partes = Array.isArray(valor) ? valor.flatMap(v => String(v ?? '').split(/[,;\n]/)) : String(valor ?? '').split(/[,;\n]/);
  const vistos = new Map<string, string>();
  for (const p of partes) {
    const limpo = p.trim();
    if (limpo && !vistos.has(chaveNome(limpo))) vistos.set(chaveNome(limpo), limpo);
  }
  return [...vistos.values()];
}

/** Limpa espaços e remove vazios (sem mudar o sentido do cadastro). */
export function normalizarCadastroCobranca(c: CadastroCobranca): CadastroCobranca {
  const limpo = (s: unknown) => String(s ?? '').trim();
  return {
    analistas: c.analistas
      .map(a => ({ usuario: limpo(a.usuario), ...(limpo(a.nome) ? { nome: limpo(a.nome) } : {}), nomes: [...new Set(a.nomes.map(limpo).filter(Boolean))] })),
    atribuicoes: c.atribuicoes.map(a => ({
      usuario: limpo(a.usuario), empresas: dividirEmpresas(a.empresas),
      ...(limpo(a.filial) ? { filial: limpo(a.filial) } : {}),
      ...(a.sistema ? { sistema: a.sistema } : {}),
    })),
    feriados: [...new Set(c.feriados.map(limpo))].sort(),
  };
}

/** Chave de escopo da empresa: o mesmo grupo (aliases como LA / LA TELECOM) conta como a mesma empresa. */
const chaveEmpresa = (e: string) => chaveNome(e);

/** Erros que impedem gravar. Lista vazia = cadastro válido. `empresasCadastradas`: nomes do catálogo de empresas; se a
 *  lista vier vazia, não há como conferir e a empresa não é bloqueada (o recálculo ainda avisa). */
export function validarCadastroCobranca(bruto: CadastroCobranca, empresasCadastradas: readonly string[] = []): string[] {
  const c = normalizarCadastroCobranca(bruto);
  const erros: string[] = [];
  const usuarios = new Set<string>();
  const nomes = new Map<string, string>();
  for (const a of c.analistas) {
    if (!a.usuario) erros.push('Analista sem usuário do app.');
    if (a.usuario && usuarios.has(a.usuario)) erros.push('Um usuário aparece mais de uma vez como analista.');
    usuarios.add(a.usuario);
    if (!a.nomes.length) erros.push('Analista sem nomes de conciliação (SISGP/IXC).');
    for (const n of a.nomes) {
      const k = chaveNome(n);
      // Um mesmo nome em dois analistas seria ambíguo: a atribuição poderia cair no analista errado.
      if (nomes.has(k) && nomes.get(k) !== a.usuario) erros.push(`O nome "${n}" está em mais de um analista.`);
      nomes.set(k, a.usuario);
    }
  }
  const escopos = new Map<string, string>();
  for (const a of c.atribuicoes) {
    if (!usuarios.has(a.usuario)) erros.push('Atribuição para um usuário que não é analista.');
    if (!a.empresas.length) erros.push('Atribuição sem empresa.');
    if (a.sistema && !(SISTEMAS as readonly string[]).includes(a.sistema)) erros.push('Sistema da atribuição inválido.');
    for (const e of a.empresas) {
      if (empresasCadastradas.length && !empresasCadastradas.some(n => mesmaEmpresa(n, e))) erros.push(`A empresa "${e}" não está cadastrada.`);
      // Mesma empresa/filial/sistema com dois analistas: a regra de tabela não saberia qual escolher.
      const k = `${chaveEmpresa(e)}|${chaveNome(a.filial ?? '')}|${a.sistema ?? ''}`;
      const dono = escopos.get(k);
      if (dono !== undefined && dono !== a.usuario) erros.push(`A empresa "${e}"${a.filial ? ` / ${a.filial}` : ''} tem mais de um analista para o mesmo escopo.`);
      escopos.set(k, a.usuario);
    }
  }
  for (const d of c.feriados) if (!DATA_ISO.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))) erros.push(`Feriado inválido: ${d}.`);
  return [...new Set(erros)];
}
