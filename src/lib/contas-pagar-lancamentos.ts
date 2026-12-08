// Contas a Pagar: lê os lançamentos do filtro pela própria chave (vencimento ou data de pagamento), paginado no servidor
// (leitura por intervalo, ordenada por id), com cache enquanto os dados não mudarem. A lista é leve (só os campos da
// tela); o lançamento completo é lido na hora de editar, exportar, pagar, excluir ou gravar. Só leitura.
import type { ChaveBusca } from './contas-pagar-periodos';

export const TAMANHO_PAGINA_LANCAMENTOS = 1000;

/** Só os não pagos, no servidor (mesmo critério de "Em aberto" em aprovacoes-regras.ts: sem data de pagamento, fora do
 *  extrato, sem conciliação, sem rejeição e sem cancelamento). Cada condição é um filtro próprio (AND no servidor). É
 *  um recorte mais largo que o da tela: a lista ainda aplica Vencidos/Em aberto depois. */
export const FILTROS_NAO_PAGOS: string[] = [
  'dados->>dataPagamento.is.null,dados->>dataPagamento.eq.',
  'dados->>status.is.null,dados->>status.neq.conciliado',
  'dados->>status.is.null,dados->>status.neq.rejeitado',
  'dados->>origem.is.null,dados->>origem.neq.extrato',
  'dados->>situacaoPagamento.is.null,dados->>situacaoPagamento.neq.cancelada',
];

/** Pré-filtro de despesa no servidor: tira receitas e repasses de crédito (a tela já os descarta: classificação vazia,
 *  com "RECEITA" ou "REPASSES ( C )"). Classificação nula também sai (NOT ILIKE em nulo não passa), como na tela. É mais
 *  largo que o filtro da tela, que continua aplicado depois. */
export const FILTROS_SO_DESPESA: [string, string][] = [
  ['dados->>classificacao', '*RECEITA*'],
  ['dados->>classificacao', '*REPASSES ( C )*'],
];
/** Páginas pedidas ao mesmo tempo depois da primeira (que traz a contagem). */
export const PARALELO_LANCAMENTOS = 4;

/** Fora da lista (a tela os descarta): item do extrato já vinculado a um lançamento (origem extrato com vinculadoA).
 *  Cada condição é um filtro "OU"; a tela continua aplicando ehVinculoDeExtrato depois. */
export const FILTRO_SEM_VINCULO_EXTRATO = 'dados->>origem.is.null,dados->>origem.neq.extrato,dados->>vinculadoA.is.null,dados->>vinculadoA.eq.';

/** Lista leve: só os campos que a tabela, os cards, os filtros, a ordenação e a seleção leem. Os demais (conciliadoEm/Por,
 *  historicoBanco, documentoBanco, ixc, centroCusto, conciliacaoManual, mescladoEm, valorOriginal, alteradoPor/Em, sisgp
 *  completo…) vêm só quando preciso: editar, exportar, pagar, excluir, histórico (buscarCompletos).
 *  Comuns: presentes em quase todo lançamento (uma consulta). */
export const CAMPOS_COMUNS = ['item', 'classificacao', 'planoContas', 'filial', 'banco', 'empresaNome', 'dataLancamento', 'dataVencimento',
  'dataPagamento', 'competencia', 'valor', 'status', 'origem', 'formaPagamento', 'lote', 'conciliadoCom'] as const;
/** Raros: presentes em poucos lançamentos. Vêm numa segunda consulta, só das linhas que têm algum deles (pedir um campo
 *  pelo nome traz `null` em toda linha que não o tem, o que deixaria a lista mais pesada que o JSON inteiro). */
export const CAMPOS_RAROS = ['empresa', 'competenciaManual', 'vinculadoA', 'situacaoPagamento', 'situacaoPagamentoEm', 'situacaoPagamentoPor',
  'motivoEmAberto', 'motivoCancelamento', 'historicoSituacao', 'marcadoPagamento', 'marcadoPagamentoEm', 'marcadoPagamentoPor', 'historicoEnvio',
  'ixcBaixa', 'ixcPagoSemConta', 'entraResumoFechamento', 'descricaoResumoFechamento', 'origemAprovacao', 'aClassificar', 'planoAConferir',
  'origemPlano', 'socio', 'observacao', 'canceladoEm', 'canceladoSisgp', 'recebidoEm', 'recebidoPor', 'contaAnterior', 'tipoDespesa'] as const;
/** Do SISGP, só os selos da tabela (plano a conferir, valor estimado/a definir) e o "quem lançou" (title da linha). */
export const CAMPOS_SISGP: [string, string[]][] = [
  ['planoConferir', ['planoConferir']], ['valorEstimado', ['valorEstimado']], ['valorAdefinir', ['valorAdefinir']],
  ['lancadoPor', ['extras', 'lancadoPor']], ['ultimoMovimentoPor', ['extras', 'ultimoMovimentoPor']], ['ultimoMovimentoEm', ['extras', 'ultimoMovimentoEm']],
];

const SELECT_COMUNS = ['id', ...CAMPOS_COMUNS.map(c => `${c}:dados->${c}`)].join(', ');
// Apelidos curtos (r0, r1…, s0…): o nome do campo não se repete em cada linha.
const SELECT_RAROS = ['id', ...CAMPOS_RAROS.map((c, i) => `r${i}:dados->${c}`), ...CAMPOS_SISGP.map(([, p], i) => `s${i}:dados->sisgp->${p.join('->')}`)].join(', ');
const FILTRO_TEM_RARO = [...CAMPOS_RAROS.map(c => `dados->${c}.not.is.null`), 'dados->sisgp.not.is.null'].join(',');

type Forma = 'completo' | 'comuns' | 'raros';

function montarConsulta(db: any, chave: ChaveBusca, contar: boolean, forma: Forma = 'completo') {
  const coluna = `dados->>${chave.campo}`;
  const campos = forma === 'comuns' ? SELECT_COMUNS : forma === 'raros' ? SELECT_RAROS : 'id, dados';
  let q = db.from('movimentos').select(campos, contar ? { count: 'exact' } : undefined);
  if (chave.tudo || (!chave.de && !chave.ate)) q = q.not(coluna, 'is', null);
  if (chave.de) q = q.gte(coluna, chave.de);
  if (chave.ate) q = q.lte(coluna, chave.ate);
  for (const [c, padrao] of FILTROS_SO_DESPESA) q = q.not(c, 'ilike', padrao);
  if (chave.naoPagos) for (const f of FILTROS_NAO_PAGOS) q = q.or(f);
  if (forma !== 'completo') q = q.or(FILTRO_SEM_VINCULO_EXTRATO);
  if (forma === 'raros') q = q.or(FILTRO_TEM_RARO);
  return q.order('id', { ascending: true });
}

/** Lê todas as páginas de uma consulta. A primeira traz a contagem; as demais vão em paralelo (sem a contagem, volta à
 *  leitura uma depois da outra até a página curta). Ordem por id: páginas sem sobreposição; um id repetido (linha que
 *  mudou de página entre as leituras) não entra duas vezes. */
async function lerPaginas(montar: (contar: boolean) => any): Promise<any[]> {
  const saida: any[] = [];
  const juntar = (r: { data: unknown; error: unknown }) => {
    if (r.error) throw new Error('Não foi possível carregar os lançamentos deste filtro.');
    const linhas = (r.data ?? []) as any[];
    saida.push(...linhas);
    return linhas.length;
  };
  const T = TAMANHO_PAGINA_LANCAMENTOS;
  const primeira = await montar(true).range(0, T - 1);
  const n = juntar(primeira);
  if (n >= T) {
    const total = typeof (primeira as any).count === 'number' ? (primeira as any).count : null;
    if (total === null) {
      for (let inicio = T; ; inicio += T) if (juntar(await montar(false).range(inicio, inicio + T - 1)) < T) break;
    } else {
      const inicios: number[] = [];
      for (let de = T; de < total; de += T) inicios.push(de);
      for (let i = 0; i < inicios.length; i += PARALELO_LANCAMENTOS) {
        const lote = await Promise.all(inicios.slice(i, i + PARALELO_LANCAMENTOS).map(de => montar(false).range(de, de + T - 1)));
        for (const r of lote) juntar(r);
      }
    }
  }
  const vistos = new Set<string>();
  return saida.filter(l => { const id = String(l.id); return vistos.has(id) ? false : (vistos.add(id), true); });
}

const semNulos = (o: Record<string, unknown>) => { for (const k of Object.keys(o)) if (o[k] === null || o[k] === undefined) delete o[k]; return o; };

/** Todas as páginas da chave, com o lançamento completo (id + dados). */
export async function buscarLancamentosDoFiltro(db: any, chave: ChaveBusca): Promise<any[]> {
  return (await lerPaginas(contar => montarConsulta(db, chave, contar))).map((l: any) => ({ ...l.dados, id: String(l.id) }));
}

/** Lista leve da chave (ver CAMPOS_COMUNS/CAMPOS_RAROS): duas consultas ao mesmo tempo, juntadas pelo id. Campo ausente no
 *  lançamento fica ausente no objeto (como no JSON completo). */
export async function buscarLancamentosLeves(db: any, chave: ChaveBusca): Promise<any[]> {
  const [comuns, raros] = await Promise.all([
    lerPaginas(contar => montarConsulta(db, chave, contar, 'comuns')),
    lerPaginas(contar => montarConsulta(db, chave, contar, 'raros')),
  ]);
  const porId = new Map<string, any>();
  const saida = comuns.map((l: any) => { const m = semNulos({ ...l, id: String(l.id) }); porId.set(m.id as string, m); return m; });
  for (const r of raros) {
    const m = porId.get(String(r.id));
    if (!m) continue; // mudou entre as duas leituras: a próxima releitura acerta
    CAMPOS_RAROS.forEach((c, i) => { if (r[`r${i}`] !== null && r[`r${i}`] !== undefined) m[c] = r[`r${i}`]; });
    juntarSisgp(m, CAMPOS_SISGP.map((_, i) => r[`s${i}`]));
  }
  return saida;
}

function juntarSisgp(m: any, valores: unknown[]) {
  if (valores.every(v => v === null || v === undefined)) return;
  const sisgp: any = {};
  CAMPOS_SISGP.forEach(([, caminho], i) => {
    const v = valores[i];
    if (v === null || v === undefined) return;
    if (caminho.length === 1) sisgp[caminho[0]] = v;
    else (sisgp[caminho[0]] ??= {})[caminho[1]] = v;
  });
  m.sisgp = sisgp;
}

/** Recorte leve de um lançamento completo (o mesmo formato da lista leve): usado ao atualizar a lista depois de uma
 *  gravação desta aba, sem reler o filtro inteiro. */
export function lancamentoLeve(m: any): any {
  const leve: any = { id: String(m.id) };
  for (const c of [...CAMPOS_COMUNS, ...CAMPOS_RAROS]) if (m[c] !== null && m[c] !== undefined) leve[c] = m[c];
  const s = m.sisgp;
  if (s && typeof s === 'object') juntarSisgp(leve, CAMPOS_SISGP.map(([, p]) => (p.length === 1 ? s[p[0]] : s[p[0]]?.[p[1]])));
  return leve;
}

/** O lançamento entra na leitura da chave? Mesmo critério das consultas (comparação de texto, como no banco). Usado para
 *  atualizar a lista depois de uma gravação desta aba. */
export function entraNaChave(m: any, chave: ChaveBusca): boolean {
  if (!m) return false;
  const txt = (v: unknown) => (v === null || v === undefined ? null : String(v));
  const v = txt(m[chave.campo]);
  if (v === null) return false;
  if (chave.de && v < chave.de) return false;
  if (chave.ate && v > chave.ate) return false;
  const cl = txt(m.classificacao);
  if (cl === null) return false;
  const CL = cl.toUpperCase();
  if (CL.includes('RECEITA') || CL.includes('REPASSES ( C )')) return false;
  if (chave.naoPagos) {
    const pg = txt(m.dataPagamento);
    if (pg !== null && pg !== '') return false;
    if (['conciliado', 'rejeitado'].includes(txt(m.status) ?? '')) return false;
    if (txt(m.origem) === 'extrato') return false;
    if (txt(m.situacaoPagamento) === 'cancelada') return false;
  }
  const vinc = txt(m.vinculadoA);
  if (txt(m.origem) === 'extrato' && vinc !== null && vinc !== '') return false;
  return true;
}

/** Lançamentos completos (id + todos os campos) dos ids, lidos na hora: para editar, exportar, pagar, excluir e
 *  gravar (a lista da tela é leve). Id que não volta foi excluído. */
export const TAMANHO_LOTE_COMPLETOS = 200;
export async function buscarCompletos(db: any, ids: string[]): Promise<Map<string, any>> {
  const unicos = [...new Set(ids.map(String))];
  const lotes: string[][] = [];
  for (let i = 0; i < unicos.length; i += TAMANHO_LOTE_COMPLETOS) lotes.push(unicos.slice(i, i + TAMANHO_LOTE_COMPLETOS));
  const saida = new Map<string, any>();
  for (let i = 0; i < lotes.length; i += PARALELO_LANCAMENTOS) {
    const rs = await Promise.all(lotes.slice(i, i + PARALELO_LANCAMENTOS).map(l => db.from('movimentos').select('id, dados').in('id', l)));
    for (const r of rs) {
      if (r.error) throw new Error('Não foi possível ler os lançamentos completos. Tente de novo.');
      for (const l of (r.data ?? []) as any[]) saida.set(String(l.id), { ...l.dados, id: String(l.id) });
    }
  }
  return saida;
}

type Entrada = { versao: unknown; p: Promise<any[]> };
const cache = new Map<string, Entrada>();
const LIMITE_CACHE = 8;

/** Mesmo filtro com os dados na mesma versão (a mesma referência de cache do store) não refaz a leitura. */
export function buscarComCache(db: any, chave: ChaveBusca, versao: unknown): Promise<any[]> {
  const k = JSON.stringify(chave);
  const atual = cache.get(k);
  if (atual && atual.versao === versao) return atual.p;
  const p = buscarLancamentosLeves(db, chave);
  cache.delete(k);
  cache.set(k, { versao, p });
  if (cache.size > LIMITE_CACHE) cache.delete(cache.keys().next().value as string);
  p.catch(() => { if (cache.get(k)?.p === p) cache.delete(k); });
  return p;
}

/** Lista atualizada aqui mesmo (gravação desta aba): o cache da mesma versão passa a devolvê-la. */
export function atualizarCache(chave: ChaveBusca, versao: unknown, lista: any[]) {
  const atual = cache.get(JSON.stringify(chave));
  if (atual && atual.versao === versao) atual.p = Promise.resolve(lista);
}

export function limparCacheLancamentos() { cache.clear(); }
