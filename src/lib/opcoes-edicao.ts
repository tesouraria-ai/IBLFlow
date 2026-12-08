// Opções das listas usadas na edição de lançamentos (Contas a Pagar e Receitas).
// Todas as funções aceitam listas ainda não carregadas (undefined/null) e itens incompletos.
import type { ContaBancaria, PlanoContas } from './types';
import { empresaCanonica, contaPertenceEmpresa, filiaisDoGrupo, grupoCanonico, ordenarContasBancarias } from './utils';
import { textoNormalizado } from './xlsx-parser';

export type Opcao = { value: string; label: string };

export const CLASSIFICACOES_RECEITA = ['RECEITAS', 'REPASSES ( C )'];

// Classificações de despesa da planilha (ordem 2.1 … 2.10). Sempre aparecem, mesmo se o catálogo vier incompleto.
export const CLASSIFICACOES_DESPESA_PLANILHA = [
  'CUSTOS COM VEICULOS', 'CUSTOS DOS PRODUTOS E INSU.', 'CUSTOS TRABALHISTAS', 'DESPESAS FINANCEIRAS', 'DESPESAS TRIBUTÁRIAS',
  'OUTRAS DESPESAS C/ IMÓVEIS', 'OUTRAS DESPESAS OPERACIONAIS', 'RETIRADAS DOS SÓCIOS', 'PARCELAMENTOS', 'REPASSES ( D )',
];

// Código do grupo das classificações de receita (o catálogo pode ter a classificação vazia no grupo 1.1).
export const CODIGO_CLASSIFICACAO_RECEITA: Record<string, string> = { 'RECEITAS': '1.1', 'REPASSES ( C )': '1.3' };

function texto(v: unknown): string {
  return typeof v === 'string' ? v.trim() : v === null || v === undefined ? '' : String(v).trim();
}

/** Classificações de despesa: lista fixa da planilha + categorias extras do catálogo (sem repetir). */
export function classificacoesDespesa(planos: PlanoContas[] | null | undefined): string[] {
  const chave = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ');
  const vistas = new Set(CLASSIFICACOES_DESPESA_PLANILHA.map(chave));
  const extras = new Map<string, string>();
  for (const p of planos ?? []) {
    const nome = texto(p?.categoria);
    if (!nome || vistas.has(chave(nome))) continue;
    vistas.add(chave(nome));
    extras.set(nome, texto(p?.codigoCategoria));
  }
  const extrasOrdenadas = [...extras.entries()].sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true })).map(([nome]) => nome);
  return [...CLASSIFICACOES_DESPESA_PLANILHA, ...extrasOrdenadas];
}

/** Planos da classificação escolhida (sem classificação: todos), sem repetir nomes. Casa pelo nome ou pelo código do grupo. */
export function planosDaClassificacao(planos: PlanoContas[] | null | undefined, classificacao?: string | null): PlanoContas[] {
  const lista = (planos ?? []).filter(p => texto(p?.nome));
  const c = texto(classificacao);
  const codigos = new Set(lista.filter(p => c && texto(p.categoria) === c).map(p => texto(p.codigoCategoria)));
  if (c && CODIGO_CLASSIFICACAO_RECEITA[c]) codigos.add(CODIGO_CLASSIFICACAO_RECEITA[c]);
  const vistos = new Set<string>();
  return lista
    .filter(p => !c || texto(p.categoria) === c || codigos.has(texto(p.codigoCategoria)))
    .filter(p => { const n = texto(p.nome); if (vistos.has(n)) return false; vistos.add(n); return true; })
    .sort((a, b) => texto(a.codigo).localeCompare(texto(b.codigo), undefined, { numeric: true }));
}

/** Empresa usada para filtrar bancos e filiais: a do lançamento, senão a selecionada no topo, senão 'Todas'. */
export function empresaDaEdicao(m: { empresaNome?: string | null } | null | undefined, empresaSelecionada?: string | null): string {
  // Sempre o nome usado nos lançamentos (empresaCanonica): "RA TELECOM" do cadastro abre como "RA".
  const doLancamento = texto(m?.empresaNome);
  if (doLancamento) return empresaCanonica(doLancamento);
  const selecionada = texto(empresaSelecionada);
  return selecionada && selecionada !== 'Todas' ? empresaCanonica(selecionada) : 'Todas';
}

/** Contas ativas da empresa (contas sem nome são ignoradas). */
export function bancosDaEmpresa(bancos: ContaBancaria[] | null | undefined, empresa?: string | null): ContaBancaria[] {
  const alvo = texto(empresa) || 'Todas';
  return ordenarContasBancarias((bancos ?? []).filter(b => b && texto(b.nome) && b.ativa !== false && contaPertenceEmpresa(b, alvo)));
}

/** Opções do select de banco; com 'Todas' mostra a empresa ao lado (há contas com o mesmo nome em várias empresas). */
export function opcoesBancos(bancos: ContaBancaria[] | null | undefined, empresa?: string | null): Opcao[] {
  const alvo = texto(empresa) || 'Todas';
  const vistas = new Set<string>();
  const opcoes: Opcao[] = [];
  for (const b of bancosDaEmpresa(bancos, alvo)) {
    const nome = texto(b.nome);
    if (vistas.has(nome)) continue;
    vistas.add(nome);
    opcoes.push({ value: nome, label: alvo === 'Todas' && b.empresaNome ? `${nome} · ${b.empresaNome}` : nome });
  }
  return opcoes;
}

/** Filiais cadastradas do grupo mais as filiais das contas da empresa. */
export function filiaisDaEmpresa(bancos: ContaBancaria[] | null | undefined, empresa?: string | null): string[] {
  const alvo = texto(empresa) || 'Todas';
  const doGrupo = alvo === 'Todas' ? [] : filiaisDoGrupo(grupoCanonico(alvo) ?? alvo) ?? [];
  const dasContas = bancosDaEmpresa(bancos, alvo).map(b => texto(b.filial)).filter(Boolean);
  return [...new Set([...doGrupo.map(texto).filter(Boolean), ...dasContas])].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/** Filial comparável: sem acento/maiúsculas e sem o prefixo "Filial -" ("Filial - Novo Repartimento" = "NOVO REPARTIMENTO"). */
export const chaveFilial = (f?: string | null) => textoNormalizado(String(f ?? '')).replace(/^FILIAL\s*[-–—:]?\s*/, '').replace(/\s+/g, ' ').trim();

/** Empresa comparável, como na importação (mesmaEmpresa): o grupo ("RA", "Ra", "RA TELECOM" → RA); fora dos grupos
 *  conhecidos, o nome sem acento/maiúsculas/espaços extras. */
export const chaveEmpresa = (e?: string | null) => grupoCanonico(e) ?? textoNormalizado(String(e ?? ''));

/** Valor do cadastro equivalente ao atual pela chave (ex.: textoNormalizado, chaveFilial): "AÇAILÂNDIA" → "Filial -
 *  Açailândia". Sem chave, ou sem UMA correspondência, devolve o valor atual. */
export function valorDoCadastro(opcoes: Opcao[] | null | undefined, atual?: string | null, chave?: (s: string) => string): string {
  const valor = texto(atual);
  if (!valor || !chave) return valor;
  const lista = (opcoes ?? []).filter(o => o && texto(o.value));
  if (lista.some(o => o.value === valor)) return valor;
  const k = chave(valor);
  const iguais = [...new Set(lista.filter(o => chave(o.value) === k).map(o => o.value))];
  return k && iguais.length === 1 ? iguais[0]! : valor;
}

/** Garante que o valor atual apareça na lista, mesmo fora do cadastro, para não ser perdido ao editar. Aceita vazio/nulo. */
export function comValorAtual(opcoes: Opcao[] | null | undefined, atual?: string | null): Opcao[] {
  const lista = (opcoes ?? []).filter(o => o && texto(o.value));
  const valor = texto(atual);
  if (!valor || lista.some(o => o.value === valor)) return lista;
  return [{ value: valor, label: `${valor} (fora do cadastro)` }, ...lista];
}
