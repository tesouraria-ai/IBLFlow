// Leitura da consulta de conciliações: blocos de 1000 linhas, contagem exata (para avisar corte), e a completagem dos
// vínculos que a lista não trouxe (ex.: extrato apontado por um lançamento, ou o grupo CONC-… inteiro). Só leitura.
import { buscarCompletos } from './contas-pagar-lancamentos';
import { AVISO_CORTE, idsReferenciadosFaltando } from './consulta-conciliacao';

type Mov = { id: string; [k: string]: any };

const LOTE = 1000;
const MAX_BLOCOS = 30;
const PASSOS_VINCULOS = 3;
const CODIGO = /^(CONC|LOTE|AUTO|MANUAL|IXC-CAIXA|SISGP-CAIXA)-/;

/** Lê todas as linhas que casam com o filtro, em blocos ordenados por id. `cortado` = há mais do que o lido. */
async function lerMovimentos(db: any, filtrar: (q: any) => any): Promise<{ linhas: Mov[]; total: number; cortado: boolean }> {
  const linhas: Mov[] = [];
  let total = 0;
  for (let p = 0; p < MAX_BLOCOS; p++) {
    const q = db.from('movimentos').select('id, dados', p === 0 ? { count: 'exact' } : undefined);
    const r = await filtrar(q).order('id').range(p * LOTE, p * LOTE + LOTE - 1);
    if (r.error) throw new Error('Não foi possível ler as conciliações. Tente de novo.');
    if (p === 0) total = typeof r.count === 'number' ? r.count : 0;
    const bloco = (r.data ?? []) as any[];
    linhas.push(...bloco.map(l => ({ ...l.dados, id: String(l.id) })));
    if (bloco.length < LOTE) break;
  }
  return { linhas, total, cortado: linhas.length < total };
}

/** Completa o conjunto: ids referenciados que faltam (vinculoA, conciliadoCom) e, para cada código de grupo, todas as
 *  linhas dele. Até PASSOS_VINCULOS rodadas (um vínculo pode apontar para outro). */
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

/** Todas as conciliações do sistema (linhas conciliadas e lançamentos com vínculo), já com os vínculos completos. */
export async function carregarConciliacoes(db: any): Promise<{ movs: Mov[]; aviso?: string }> {
  const [status, comVinculo] = await Promise.all([
    lerMovimentos(db, (q: any) => q.eq('dados->>status', 'conciliado')),
    lerMovimentos(db, (q: any) => q.not('dados->>conciliadoCom', 'is', null)),
  ]);
  const porId = new Map<string, Mov>();
  for (const m of [...status.linhas, ...comVinculo.linhas]) porId.set(String(m.id), m);
  const movs = await expandirVinculos(db, [...porId.values()]);
  const corte = status.cortado ? status : comVinculo.cortado ? comVinculo : null;
  return { movs, aviso: corte ? AVISO_CORTE(corte.total, corte.linhas.length) : undefined };
}

/** Os lançamentos (ou linhas) com os ids informados, com tudo que se liga a eles: quem aponta para eles e o que eles
 *  apontam (com grupos inteiros). Usado no painel "Ver conciliação" e na busca reversa. */
export async function carregarVinculosDoId(db: any, ids: string[]): Promise<Mov[]> {
  const unicos = [...new Set(ids.map(String).filter(Boolean))];
  if (!unicos.length) return [];
  const base = await buscarCompletos(db, unicos);
  const refs = await Promise.all(unicos.flatMap(id => [
    lerMovimentos(db, (q: any) => q.eq('dados->>vinculadoA', id)),
    lerMovimentos(db, (q: any) => q.eq('dados->>conciliadoCom', id)),
  ]));
  const porId = new Map<string, Mov>();
  for (const m of [...base.values(), ...refs.flatMap(r => r.linhas)] as Mov[]) porId.set(String(m.id), m);
  return expandirVinculos(db, [...porId.values()]);
}

/** Busca reversa: ids de lançamentos cujo id ou nº de título SISGP é o informado (no banco, não só no conjunto lido). */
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

const somarDias = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Linhas do extrato ainda pendentes, em janela de ±3 dias em torno dos lançamentos informados (para sugerir o par). */
export async function buscarExtratosPendentes(db: any, lancamentos: Mov[]): Promise<Mov[]> {
  const datas = lancamentos
    .map(m => String(m.dataPagamento ?? m.dataVencimento ?? m.dataLancamento ?? '').slice(0, 10))
    .filter(Boolean).sort();
  if (!datas.length) return [];
  const ini = somarDias(datas[0]!, -3);
  const fim = somarDias(datas[datas.length - 1]!, 3);
  const r = await lerMovimentos(db, (q: any) => q.eq('dados->>origem', 'extrato').neq('dados->>status', 'conciliado')
    .gte('dados->>dataPagamento', ini).lte('dados->>dataPagamento', fim));
  return r.linhas;
}
