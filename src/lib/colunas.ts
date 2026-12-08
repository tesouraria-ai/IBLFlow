// Colunas responsivas das tabelas grandes (Contas a Pagar, Receitas): cada coluna tem uma largura (px) e uma
// prioridade. Sem escolha do usuário, entram só as que cabem na largura útil da tela (recalculado quando a tela muda).
// O usuário escolhe no botão "Colunas" quais mostrar, a ordem e a largura (salvo no navegador, por usuário e tabela):
// as escolhidas aparecem sempre, mesmo sem caber — a tabela rola na horizontal dentro do próprio quadro (a página não),
// com as colunas de referência fixas (fixarEsquerda / Ações à direita).

export type Coluna = {
  id: string; rotulo: string; largura: number; prioridade: number;
  /** Sempre visível (não aparece no seletor para ocultar). */
  fixa?: boolean;
  /** Ocupa o espaço que sobra (largura = mínimo). Só uma por tabela (a Descrição). */
  flexivel?: boolean;
  /** Fica na tela estreita (as demais vão para o painel de detalhes). */
  essencial?: boolean;
  /** Fica parada à esquerda durante a rolagem horizontal (Data / Vencimento, Descrição). Só colunas fixas do início. */
  fixarEsquerda?: boolean;
  /** Fora do padrão (mesmo com espaço): só aparece quando o usuário a escolhe no seletor de Colunas. */
  ocultaPorPadrao?: boolean;
};

/** Largura útil do conteúdo: janela − menu lateral (256 px a partir de 768 px) − margens da página e da borda. */
export function larguraDisponivel(larguraJanela: number): number {
  const menu = larguraJanela >= 768 ? 256 : 0;
  const margens = larguraJanela >= 768 ? 48 : 32;
  return Math.max(0, larguraJanela - menu - margens - 2);
}

/** Abaixo desta largura útil a tabela mostra só as colunas essenciais. */
export const LARGURA_ESTREITA = 760;

/** Colunas visíveis por padrão: as fixas sempre; as demais por prioridade (1 = mais importante) enquanto couberem.
 *  As marcadas ocultaPorPadrao ficam de fora (só pelo seletor). */
export function colunasPadrao(colunas: Coluna[], largura: number): Set<string> {
  const visiveis = new Set(colunas.filter(c => c.fixa).map(c => c.id));
  let soma = colunas.filter(c => c.fixa).reduce((s, c) => s + c.largura, 0);
  for (const c of [...colunas].filter(c => !c.fixa && !c.ocultaPorPadrao).sort((a, b) => a.prioridade - b.prioridade)) {
    if (soma + c.largura <= largura) { visiveis.add(c.id); soma += c.largura; }
  }
  return visiveis;
}

/** Colunas escolhidas pelo usuário (as fixas sempre). Nenhuma escolhida some por falta de espaço: se não couberem,
 *  a tabela rola na horizontal dentro do quadro. */
export function colunasEscolhidas(colunas: Coluna[], escolhidas: string[]): Set<string> {
  const visiveis = new Set(colunas.filter(c => c.fixa).map(c => c.id));
  for (const id of escolhidas) { const c = colunas.find(x => x.id === id); if (c) visiveis.add(c.id); }
  return visiveis;
}

/** Deslocamento (px) de cada coluna parada à esquerda, na ordem das visíveis: a primeira em 0, a seguinte depois dela.
 *  As fixas à esquerda não passam de `limite` (px; ex.: metade da largura útil): na tela pequena fica só a primeira
 *  com data (as últimas saem da fixação primeiro), para sobrar espaço para rolar. */
export function deslocamentosEsquerda(colunas: Coluna[], visiveis: Set<string>, limite = Infinity): Map<string, number> {
  const lista: Coluna[] = [];
  for (const c of colunas) {
    if (!visiveis.has(c.id)) continue;
    if (!c.fixarEsquerda) break; // só as do início da tabela
    lista.push(c);
  }
  const ehData = (c: Coluna) => /data|vencimento/i.test(c.id);
  while (lista.length > 1 && lista.reduce((s, c) => s + c.largura, 0) > limite && !ehData(lista[lista.length - 1])) lista.pop();
  const mapa = new Map<string, number>();
  let soma = 0;
  for (const c of lista) { mapa.set(c.id, soma); soma += c.largura; }
  return mapa;
}

export const larguraMinima = (colunas: Coluna[], visiveis: Set<string>) =>
  colunas.filter(c => visiveis.has(c.id)).reduce((s, c) => s + c.largura, 0);

/** Preferência salva: colunas visíveis, ordem e larguras (px) escolhidas. */
export type PreferenciaColunas = { visiveis?: string[]; ordem?: string[]; larguras?: Record<string, number> };

/** Ordem final: as fixas nas posições padrão; as demais na ordem do usuário (as novas, no fim). Larguras do usuário
 *  aplicadas só às colunas não fixas e nunca abaixo do mínimo padrão. */
export function aplicarPreferencia(colunas: Coluna[], pref: PreferenciaColunas | null): Coluna[] {
  const larguras = pref?.larguras ?? {};
  const comLargura = colunas.map(c => (!c.fixa && Number(larguras[c.id]) > c.largura ? { ...c, largura: Math.round(Number(larguras[c.id])) } : c));
  const ordem = pref?.ordem ?? [];
  const moveis = comLargura.filter(c => !c.fixa);
  const ordenadas = [...ordem.map(id => moveis.find(c => c.id === id)).filter((c): c is Coluna => !!c), ...moveis.filter(c => !ordem.includes(c.id))];
  let i = 0;
  return comLargura.map(c => (c.fixa ? c : ordenadas[i++]));
}

const chave = (tabela: string, usuario?: string | null) => `cf-colunas:${tabela}${usuario ? `:${usuario}` : ''}`;
/** Lê a preferência (do usuário; senão a antiga do navegador). Erro ou formato inválido → null (padrão). */
export function lerPreferencia(tabela: string, usuario?: string | null): PreferenciaColunas | null {
  try {
    const v = localStorage.getItem(chave(tabela, usuario)) ?? (usuario ? localStorage.getItem(chave(tabela)) : null);
    if (!v) return null;
    const p = JSON.parse(v);
    if (Array.isArray(p)) return { visiveis: p.map(String) }; // formato antigo: só as visíveis
    if (!p || typeof p !== 'object') return null;
    return {
      visiveis: Array.isArray(p.visiveis) ? p.visiveis.map(String) : undefined,
      ordem: Array.isArray(p.ordem) ? p.ordem.map(String) : undefined,
      larguras: p.larguras && typeof p.larguras === 'object' ? p.larguras : undefined,
    };
  } catch { return null; }
}
export function gravarPreferencia(tabela: string, pref: PreferenciaColunas | string[] | null, usuario?: string | null) {
  try {
    const valor = Array.isArray(pref) ? { visiveis: pref } : pref;
    if (valor) localStorage.setItem(chave(tabela, usuario), JSON.stringify(valor)); else localStorage.removeItem(chave(tabela, usuario));
  } catch { /* sem armazenamento: fica o padrão */ }
}
