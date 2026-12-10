// Leitura da consulta de conciliações. A lista é sempre por período e filtrada no servidor: a página busca só as linhas
// de extrato conciliadas (paginadas, 50 por página, com contagem), e depois, em lotes de 200, os lançamentos vinculados.
// Nunca carrega a tabela inteira para filtrar no navegador. A busca reversa (título/id) é pontual e não usa período.
import { buscarCompletos } from './contas-pagar-lancamentos';
import { idsReferenciadosFaltando } from './consulta-conciliacao';

type Mov = { id: string; [k: string]: any };

export const PAGINA_CONSULTA = 50;
export const LIMITE_RESULTADOS = 5000;
export const TEMPO_LIMITE_MS = 30_000;
const TAMANHO_LOTE_IN = 200;
const LOTE = 1000;
const MAX_BLOCOS = 30;
const PASSOS_VINCULOS = 3;
const CODIGO = /^(CONC|LOTE|AUTO|MANUAL|IXC-CAIXA|SISGP-CAIXA)-/;

export class ErroConsulta extends Error {}

// ---------- Período (America/Sao_Paulo, UTC−3 sem horário de verão desde 2019) ----------
export type Periodo = { de: string; ate: string };
const dataSP = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
export const somarDiasIso = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** Últimos 7 dias: hoje − 6 até hoje, pelo calendário de São Paulo. */
export function periodoPadrao(agora = new Date()): Periodo {
  const hoje = dataSP(agora);
  return { de: somarDiasIso(hoje, -6), ate: hoje };
}
/** Intervalo [ini, fimExcl) em UTC para o campo ISO de conciliadoEm. */
export function limitesDoPeriodo(p: Periodo) {
  return { ini: `${p.de}T03:00:00.000Z`, fimExcl: `${somarDiasIso(p.ate, 1)}T03:00:00.000Z` };
}

export type FiltrosServidor = { periodo: Periodo | null; empresa?: string; banco?: string; texto?: string };

/** Tempo limite da consulta: passou disso, para de girar e mostra o erro (com "Tentar de novo"). */
export function comTempoLimite<T>(p: Promise<T>, ms = TEMPO_LIMITE_MS): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  const limite = new Promise<never>((_, rej) => { t = setTimeout(() => rej(new ErroConsulta('A consulta demorou mais de 30 segundos. Tente de novo ou estreite o período.')), ms); });
  return Promise.race([p, limite]).finally(() => clearTimeout(t));
}

const limpa = (t: string) => t.replace(/[,()*%"\\]/g, ' ').trim();
const COLUNAS_CONSULTA = [
  'id', 'origem:dados->>origem', 'status:dados->>status', 'valor:dados->>valor', 'valorOriginal:dados->>valorOriginal',
  'vinculadoA:dados->>vinculadoA', 'conciliadoCom:dados->>conciliadoCom', 'conciliadoPor:dados->>conciliadoPor',
  'conciliadoEm:dados->>conciliadoEm', 'dataPagamento:dados->>dataPagamento', 'dataReferencia:dados->>dataReferencia',
  'dataVencimento:dados->>dataVencimento', 'dataLancamento:dados->>dataLancamento', 'banco:dados->>banco',
  'empresaNome:dados->>empresaNome', 'empresa:dados->>empresa', 'filial:dados->>filial', 'item:dados->>item',
  'historicoBanco:dados->>historicoBanco', 'planoContas:dados->>planoContas', 'classificacao:dados->>classificacao',
  'fornecedor:dados->>fornecedor', 'lote:dados->>lote', 'formaPagamento:dados->>formaPagamento',
  'numeroTitulo:dados->>numeroTitulo', 'sisgp:dados->sisgp',
].join(',');

/** Linha enxuta (só as colunas da consulta) → objeto de movimento, com valores numéricos. */
export function linhaDe(r: any): Mov {
  const m: Mov = { id: String(r.id) };
  for (const [k, v] of Object.entries(r)) if (k !== 'id' && v !== null && v !== undefined && v !== '') m[k] = v;
  if (m.valor !== undefined) m.valor = Number(m.valor);
  if (m.valorOriginal !== undefined) m.valorOriginal = Number(m.valorOriginal);
  return m;
}

/** Filtros de período, empresa, banco e descrição aplicados NO SERVIDOR à consulta de linhas de extrato conciliadas. */
function aplicarServidor(q: any, f: FiltrosServidor) {
  let r = q.eq('dados->>origem', 'extrato').eq('dados->>status', 'conciliado');
  if (f.periodo) {
    const { ini, fimExcl } = limitesDoPeriodo(f.periodo);
    r = r.gte('dados->>conciliadoEm', ini).lt('dados->>conciliadoEm', fimExcl);
  }
  if (f.empresa && limpa(f.empresa)) r = r.ilike('dados->>empresaNome', `%${limpa(f.empresa)}%`);
  if (f.banco && limpa(f.banco)) r = r.ilike('dados->>banco', `%${limpa(f.banco)}%`);
  if (f.texto && limpa(f.texto)) { const t = limpa(f.texto); r = r.or(`dados->>item.ilike.*${t}*,dados->>historicoBanco.ilike.*${t}*`); }
  return r;
}

const emLotes = <T,>(xs: T[], n = TAMANHO_LOTE_IN) => { const out: T[][] = []; for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n)); return out; };
const unicos = (xs: (string | undefined | null)[]) => [...new Set(xs.filter((x): x is string => !!x))];
const erroDe = () => new ErroConsulta('Não foi possível ler as conciliações. Tente de novo.');

/** Lançamentos e linhas de extrato apontados pelas linhas da página, em lotes de 200 (uma consulta por lote, nunca por linha). */
async function completarVinculos(db: any, extratos: Mov[]): Promise<Mov[]> {
  const porId = new Map(extratos.map(m => [m.id, m] as const));
  const ids = unicos(extratos.flatMap(e => [txt(e.conciliadoCom), txt(e.vinculadoA)])).filter(a => !CODIGO.test(a) && !porId.has(a));
  const codigos = unicos(extratos.map(e => txt(e.conciliadoCom))).filter(c => CODIGO.test(c));
  for (const lote of emLotes(ids)) {
    const r = await db.from('movimentos').select(COLUNAS_CONSULTA).in('id', lote);
    if (r.error) throw erroDe();
    for (const x of r.data ?? []) porId.set(String(x.id), linhaDe(x));
  }
  for (const lote of emLotes(codigos)) {
    const r = await db.from('movimentos').select(COLUNAS_CONSULTA).in('dados->>conciliadoCom', lote);
    if (r.error) throw erroDe();
    for (const x of r.data ?? []) porId.set(String(x.id), linhaDe(x));
  }
  // Ids que os lançamentos apontam e que ainda não vieram (linha do extrato em outra página).
  const faltam = idsReferenciadosFaltando([...porId.values()]).filter(i => !porId.has(i));
  for (const lote of emLotes(faltam)) {
    const r = await db.from('movimentos').select(COLUNAS_CONSULTA).in('id', lote);
    if (r.error) throw erroDe();
    for (const x of r.data ?? []) porId.set(String(x.id), linhaDe(x));
  }
  return [...porId.values()];
}
const txt = (v: unknown) => String(v ?? '').trim();

/** Uma página da consulta: linhas de extrato conciliadas no período (ordem: conciliadoEm mais recente), com o total,
 *  e os lançamentos vinculados. Acima de LIMITE_RESULTADOS, não busca: pede para estreitar o período. */
export async function carregarPaginaConsulta(db: any, f: FiltrosServidor, pagina: number): Promise<{ movs: Mov[]; total: number }> {
  const c = await aplicarServidor(db.from('movimentos').select('id', { count: 'exact', head: true }), f);
  if (c.error) throw erroDe();
  const total = c.count ?? 0;
  if (total > LIMITE_RESULTADOS) throw new ErroConsulta(`Muitos resultados (${total}). Estreite o período para até ${LIMITE_RESULTADOS} conciliações.`);
  if (!total) return { movs: [], total: 0 };
  const de = (Math.max(1, pagina) - 1) * PAGINA_CONSULTA;
  const r = await aplicarServidor(db.from('movimentos').select(COLUNAS_CONSULTA), f)
    .order('dados->>conciliadoEm', { ascending: false, nullsFirst: false })
    .order('id')
    .range(de, de + PAGINA_CONSULTA - 1);
  if (r.error) throw erroDe();
  const extratos = (r.data ?? []).map(linhaDe);
  return { movs: await completarVinculos(db, extratos), total };
}

/** Leitura paginada genérica (blocos de 1000), usada só em consultas pontuais (busca reversa e painel). */
async function lerMovimentos(db: any, filtrar: (q: any) => any): Promise<{ linhas: Mov[]; total: number; cortado: boolean }> {
  const linhas: Mov[] = [];
  let total = 0;
  for (let p = 0; p < MAX_BLOCOS; p++) {
    const q = db.from('movimentos').select('id, dados', p === 0 ? { count: 'exact' } : undefined);
    const r = await filtrar(q).order('id').range(p * LOTE, p * LOTE + LOTE - 1);
    if (r.error) throw new ErroConsulta('Não foi possível ler as conciliações. Tente de novo.');
    if (p === 0) total = typeof r.count === 'number' ? r.count : 0;
    const bloco = (r.data ?? []) as any[];
    linhas.push(...bloco.map(l => ({ ...l.dados, id: String(l.id) })));
    if (bloco.length < LOTE) break;
  }
  return { linhas, total, cortado: linhas.length < total };
}

/** Completa o conjunto com os ids que faltam e com todas as linhas de cada grupo CONC-… (até PASSOS_VINCULOS rodadas). */
async function expandirVinculos(db: any, movs: Mov[]): Promise<Mov[]> {
  const porId = new Map(movs.map(m => [String(m.id), m] as const));
  const codigosLidos = new Set<string>();
  for (let passo = 0; passo < PASSOS_VINCULOS; passo++) {
    const faltam = idsReferenciadosFaltando([...porId.values()]);
    const codigos = [...new Set([...porId.values()].map(m => String(m.conciliadoCom ?? '')))]
      .filter(c => CODIGO.test(c) && !codigosLidos.has(c));
    if (!faltam.length && !codigos.length) break;
    if (faltam.length) {
      const mapa = await buscarCompletos(db, faltam);
      for (const [id, m] of mapa) porId.set(id, m as Mov);
    }
    for (const c of codigos) {
      codigosLidos.add(c);
      const r = await lerMovimentos(db, (q: any) => q.eq('dados->>conciliadoCom', c));
      for (const m of r.linhas) porId.set(String(m.id), m);
    }
  }
  return [...porId.values()];
}

/** Conciliações de um lançamento (ou de uma lista deles): o que aponta para eles e o que eles apontam, com grupos inteiros. */
export async function carregarVinculosDoId(db: any, ids: string[]): Promise<Mov[]> {
  const lista = [...new Set(ids.map(String).filter(Boolean))];
  if (!lista.length) return [];
  const base = await buscarCompletos(db, lista);
  const refs = await Promise.all(lista.flatMap(id => [
    lerMovimentos(db, (q: any) => q.eq('dados->>vinculadoA', id)),
    lerMovimentos(db, (q: any) => q.eq('dados->>conciliadoCom', id)),
  ]));
  const porId = new Map<string, Mov>();
  for (const m of [...base.values(), ...refs.flatMap(r => r.linhas)] as Mov[]) porId.set(String(m.id), m);
  return expandirVinculos(db, [...porId.values()]);
}

/** Busca reversa: ids de lançamentos cujo id ou nº de título SISGP é o informado. Consulta pontual, sem período. */
export async function buscarIdsPorTitulo(db: any, termo: string): Promise<string[]> {
  const t = String(termo ?? '').replace(/\s+/g, '');
  if (!t) return [];
  const [porId, porNumero, porSisgp] = await Promise.all([
    lerMovimentos(db, (q: any) => q.eq('id', t)),
    lerMovimentos(db, (q: any) => q.eq('dados->>numeroTitulo', t)),
    lerMovimentos(db, (q: any) => q.eq('dados->sisgp->>numeroTitulo', t)),
  ]);
  return [...new Set([...porId.linhas, ...porNumero.linhas, ...porSisgp.linhas]
    .filter(m => m.origem !== 'extrato').map(m => String(m.id)))];
}

/** Linhas do extrato ainda pendentes, em janela de ±3 dias em torno dos lançamentos informados (para sugerir o par). */
export async function buscarExtratosPendentes(db: any, lancamentos: Mov[]): Promise<Mov[]> {
  const datas = lancamentos
    .map(m => String(m.dataPagamento ?? m.dataVencimento ?? m.dataLancamento ?? '').slice(0, 10))
    .filter(Boolean).sort();
  if (!datas.length) return [];
  const r = await lerMovimentos(db, (q: any) => q.eq('dados->>origem', 'extrato').neq('dados->>status', 'conciliado')
    .gte('dados->>dataPagamento', somarDiasIso(datas[0]!, -3)).lte('dados->>dataPagamento', somarDiasIso(datas[datas.length - 1]!, 3)));
  return r.linhas;
}
