// Busca nas listas de seleção (SelectBusca e seleção múltipla): ignora acento, maiúsculas e o prefixo "Filial - ";
// procura no texto da opção, no valor (ex.: id ou número da conta) e nos termos extras (data-busca, ex.: código do
// plano). Várias palavras: todas têm de aparecer. Itens recentes do usuário ficam no navegador (localStorage).

export const normalizarBusca = (s?: string | null) =>
  String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

const semFilial = (s: string) => s.replace(/^filial\s*-\s*/, '');

export type OpcaoBusca = { value: string; label: string; busca?: string; disabled?: boolean; grupo?: string };

/** A opção casa com o texto digitado? Vazio: todas. */
export function opcaoCasa(o: OpcaoBusca, texto: string): boolean {
  const termos = normalizarBusca(texto).split(' ').filter(Boolean);
  if (!termos.length) return true;
  const alvo = [semFilial(normalizarBusca(o.label)), normalizarBusca(o.value), normalizarBusca(o.busca)].join(' | ');
  return termos.every(t => alvo.includes(t));
}

/** Opções que casam, com as que COMEÇAM pelo texto (sem "Filial - ") antes das demais; a ordem original fica. */
export function filtrarOpcoes<T extends OpcaoBusca>(opcoes: T[], texto: string): T[] {
  const casam = opcoes.filter(o => opcaoCasa(o, texto));
  const t = normalizarBusca(texto);
  if (!t) return casam;
  const comeca = (o: T) => semFilial(normalizarBusca(o.label)).startsWith(t);
  return [...casam.filter(comeca), ...casam.filter(o => !comeca(o))];
}

/** Texto visível da opção (espaços colapsados) — a comparação de "mesmo rótulo". */
export const rotuloVisivel = (label?: string | null) => String(label ?? '').replace(/\s+/g, ' ').trim();

/** Uma opção por texto visível (ex.: duas "LA TELECOM" com valores diferentes): fica a primeira. A busca e as setas só
 *  percorrem o que fica; o <select> continua com todas (o valor gravado não muda). */
export function semRotulosRepetidos<T extends OpcaoBusca>(opcoes: T[]): T[] {
  const vistos = new Set<string>();
  return opcoes.filter(o => { const r = rotuloVisivel(o.label); if (vistos.has(r)) return false; vistos.add(r); return true; });
}

// ---------- Recentes (por lista, no navegador) ----------
// Chave: a prop `recentes` do campo ou, sem ela, "<tela>:<rótulo do campo>" (ver SelectBusca), para campos de telas
// diferentes com o mesmo rótulo ("Empresa", "Filial") não dividirem os recentes.
const PREFIXO = 'cf-recentes:';
const CHAVE = (lista: string) => `${PREFIXO}${normalizarBusca(lista)}`;
export const MAX_RECENTES = 5;
/** Listas a partir deste tamanho mostram os recentes no topo. */
export const MIN_ITENS_COM_RECENTES = 12;

const distintos = (v: unknown[]) => [...new Set(v.map(String))];
let limpou = false;
/** Primeiro carregamento: regrava as listas salvas (cf-recentes:*) sem valores repetidos e apaga as inválidas, para não
 *  mostrar repetidos guardados pela versão anterior. Roda uma vez por carregamento (`forcar` só para testes). */
export function limparRecentesSalvos(forcar = false): void {
  if (limpou && !forcar) return;
  limpou = true;
  try {
    const chaves: string[] = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k?.startsWith(PREFIXO)) chaves.push(k); }
    for (const k of chaves) {
      const bruto = localStorage.getItem(k) ?? '';
      let v: unknown;
      try { v = JSON.parse(bruto); } catch { v = null; }
      if (!Array.isArray(v)) { localStorage.removeItem(k); continue; }
      const limpo = JSON.stringify(distintos(v).slice(0, MAX_RECENTES));
      if (limpo !== bruto) localStorage.setItem(k, limpo);
    }
  } catch { /* navegador sem armazenamento */ }
}

/** Recentes da lista: valores distintos e, com `opcoes`, só os que ainda existem na lista e um por texto visível. */
export function lerRecentes(lista: string, opcoes?: OpcaoBusca[]): string[] {
  limparRecentesSalvos();
  let salvos: string[];
  try { const v = JSON.parse(localStorage.getItem(CHAVE(lista)) ?? '[]'); salvos = Array.isArray(v) ? distintos(v) : []; }
  catch { return []; }
  if (!opcoes) return salvos.slice(0, MAX_RECENTES);
  const porValor = new Map(opcoes.map(o => [o.value, o]));
  const rotulos = new Set<string>();
  return salvos.filter(v => {
    const o = porValor.get(v);
    if (!o) return false;
    const r = rotuloVisivel(o.label);
    if (rotulos.has(r)) return false;
    rotulos.add(r);
    return true;
  }).slice(0, MAX_RECENTES);
}
/** Grava o escolhido (pelo value) no topo; sai o mesmo valor e, com `opcoes`, os recentes com o mesmo texto visível. */
export function registrarRecente(lista: string, valor: string, opcoes?: OpcaoBusca[]): void {
  if (!lista || valor === '') return;
  const rotuloDe = (v: string) => { const o = opcoes?.find(x => x.value === v); return o ? rotuloVisivel(o.label) : undefined; };
  const rotulo = rotuloDe(valor);
  try {
    const resto = lerRecentes(lista).filter(v => v !== valor && (rotulo === undefined || rotuloDe(v) !== rotulo));
    localStorage.setItem(CHAVE(lista), JSON.stringify([valor, ...resto].slice(0, MAX_RECENTES)));
  } catch { /* navegador sem armazenamento: só não guarda */ }
}
