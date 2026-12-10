// Gravação da programação SISGP e ligação com o banco (catálogos e lançamentos). A prévia é feita em sisgp.ts; aqui só
// se grava o que o operador confirmou. Cada alteração confere a versão (updated_at) que a prévia leu: se o lançamento
// mudou no meio, não é sobrescrito e vai para as falhas.
import { lerPorChave } from './leitura-por-chave';
import { movimentosComDadosNormalizados } from './dados-gravacao';
import { supabase } from '@/integrations/supabase/client';
import { ORIGEM_HISTORICO_SISGP } from './sisgp-alteracoes';

/** Cliente do banco: o do navegador (tela) ou o administrativo (importação agendada no servidor). */
export type ClienteBancoSisgp = { from: (t: string) => any; rpc: (...a: any[]) => any };
import { filiaisDaEmpresa } from './opcoes-edicao';
import { ehReceitaCaixaSisgp } from './sisgp-receitas';
import {
  CONTA_DINHEIRO_SISGP, CONTA_PRINCIPAL_PADRAO, DE_PARA_NATUREZA_PADRAO, EMPRESAS_SISGP_PADRAO, chaveDoTitulo, chaveEscolha, chaveNome, codigoFornecedor, dadosDoItemSisgp, descricaoMudou, descricaoSisgp, sisgpComDescricao,
  ehCaixaSisgp, idSisgp, planejarProgramacaoSisgp, type ContextoSisgp, type JaExistenteSisgp, type LinhaSisgp, type PlanoProgramacao,
} from './sisgp';
import type { BaixaOrigemSisgp } from './sisgp';
import { camposDespesaParSisgp, camposLinhaParSisgp, type ParSisgp } from './sisgp';
import { CONTEXTO_TIPO_VAZIO, camposHerdadosNovo, contextoParaCriacao } from './tipo-despesa';

/** Tipos de catálogo usados (o admin mantém). dados: sisgp_conta_principal {empresa, conta}; sisgp_de_para_plano
 *  {natureza, plano}; sisgp_escolha {chave, plano} (chave = código do fornecedor ou natureza). */
/** Bloco sisgp com a situação de origem e a baixa da origem (sem baixa: a chave sai, para não sobrar baixa antiga). */
export function sisgpComOrigem(sisgp: Record<string, any> | undefined, situacaoOrigem: string, baixaOrigem?: BaixaOrigemSisgp | null): Record<string, any> {
  const out: Record<string, any> = { ...(sisgp ?? {}), situacaoOrigem };
  if (baixaOrigem) out.baixaOrigem = baixaOrigem; else delete out.baixaOrigem;
  return out;
}
export const TIPOS_CATALOGO_SISGP =['sisgp_conta_principal', 'sisgp_de_para_plano', 'sisgp_escolha', 'sisgp_escolha_banco'] as const;

export type CatalogosSisgp = {
  contaPrincipal: Record<string, string>; deParaNatureza: Record<string, string>;
  /** chaveEscolha (fornecedor + NF ou descrição sem parcela) → plano escolhido pelo analista. */
  escolhas: Record<string, string>;
  /** chaveEscolha → banco escolhido pelo analista. */
  escolhasBanco: Record<string, string>;
};

/** Lê os catálogos (sobrepõem os padrões do código). */
export async function carregarCatalogosSisgp(cliente: { from: (t: string) => any } = supabase): Promise<CatalogosSisgp> {
  const { data, error } = await (cliente.from('catalogos') as any).select('tipo, dados').in('tipo', [...TIPOS_CATALOGO_SISGP]);
  if (error) throw new Error('Não foi possível ler os catálogos da programação SISGP.');
  const c: CatalogosSisgp = { contaPrincipal: {}, deParaNatureza: {}, escolhas: {}, escolhasBanco: {} };
  for (const r of (data ?? []) as { tipo: string; dados: any }[]) {
    const d = r.dados ?? {};
    if (r.tipo === 'sisgp_conta_principal' && d.empresa && d.conta) c.contaPrincipal[String(d.empresa).toUpperCase()] = String(d.conta);
    if (r.tipo === 'sisgp_de_para_plano' && d.natureza && d.plano) c.deParaNatureza[chaveNome(d.natureza)] = String(d.plano);
    if (r.tipo === 'sisgp_escolha' && d.chave && d.plano) c.escolhas[String(d.chave)] = String(d.plano);
    if (r.tipo === 'sisgp_escolha_banco' && d.chave && d.banco) c.escolhasBanco[String(d.chave)] = String(d.banco);
  }
  return c;
}

/** Salva as escolhas da revisão (troca de plano ou banco): uma linha por chave; a nova substitui a anterior.
 *  Só é chamada pela ação do analista ao gravar ou ao confirmar — a prévia nunca grava. */
export async function salvarEscolhasSisgp(escolhas: { tipo: 'sisgp_escolha' | 'sisgp_escolha_banco'; chave: string; valor: string }[], cliente: ClienteBancoSisgp = supabase as any): Promise<{ salvas: number; falhas: string[] }> {
  const out = { salvas: 0, falhas: [] as string[] };
  const sb = cliente.from('catalogos') as any;
  for (const e of escolhas) {
    const campo = e.tipo === 'sisgp_escolha' ? 'plano' : 'banco';
    const { error: erroApagar } = await sb.delete().eq('tipo', e.tipo).eq('dados->>chave', e.chave);
    const { error } = erroApagar ? { error: erroApagar } : await sb.insert({ tipo: e.tipo, posicao: 0, dados: { chave: e.chave, [campo]: e.valor } });
    if (error) out.falhas.push(e.chave); else out.salvas++;
  }
  return out;
}

const mesMenos = (n: number) => { const d = new Date(); d.setUTCMonth(d.getUTCMonth() - n); return d.toISOString().slice(0, 7); };

/** Tamanho da página de leitura: o banco devolve no máximo 1.000 linhas por consulta. */
const PAGINA_LEITURA = 1000;
const MSG_LEITURA = 'Não foi possível ler os lançamentos para a programação SISGP.';
type Pagina = { rows: Record<string, any>[]; erro: any };
/** Lê TODAS as linhas da consulta, em páginas de 1.000 ordenadas por id, até o fim. Nunca corta em silêncio:
 *  se uma página falha, devolve o erro (quem chama decide). */
async function paginar(montar: () => any): Promise<Pagina> {
  const rows: Record<string, any>[] = [];
  for (let de = 0; ; de += PAGINA_LEITURA) {
    const { data, error } = await montar().order('id').range(de, de + PAGINA_LEITURA - 1);
    if (error) return { rows, erro: error };
    const pagina = (data ?? []) as Record<string, any>[];
    rows.push(...pagina);
    if (pagina.length < PAGINA_LEITURA) return { rows, erro: null };
  }
}
/** Lê todas as linhas ou lança erro (sem corte). */
export async function lerPaginado(montar: () => any): Promise<Record<string, any>[]> {
  return lerPorChave(montar, () => new Error(MSG_LEITURA), PAGINA_LEITURA);
}
/** A função do histórico ainda não existe no banco (plano B: consulta direta). */
const funcaoAusente = (e: any) => e?.code === 'PGRST202' || e?.code === '42883' || /could not find the function|does not exist/i.test(String(e?.message ?? ''));
const porLinha = (row: { id: string; dados: any; updated_at: string }) => ({ ...(row.dados ?? {}), id: row.id, updated_at: row.updated_at, dados: row.dados ?? {} });
/** Linha do histórico vinda da função (campos já achatados). */
const dePlanilhaDoHistorico = (r: Record<string, any>) => ({
  id: r.id, updated_at: r.updated_at, empresaNome: r.empresa_nome, item: r.item, planoContas: r.plano_contas, banco: r.banco, competencia: r.competencia,
  dataVencimento: r.data_vencimento, dataPagamento: r.data_pagamento, valor: r.valor === null || r.valor === undefined ? null : Number(r.valor),
  filial: r.filial, status: r.status, situacaoPagamento: r.situacao_pagamento,
});

/** Lançamentos do app para a prévia, só o necessário, filtrado no servidor:
 *  (1) a programação SISGP existente (ids sisgp-%), com os campos completos (a reimportação os usa);
 *  (2) o histórico dos códigos desta planilha, na janela de 7 meses, pela função do banco (sisgp_lancamentos_do_historico)
 *      e, sem a função, por consulta direta com o mesmo resultado (mais lenta). */
export async function carregarMovimentosSisgp(codigos: string[] = [], cliente: ClienteBancoSisgp = supabase as any): Promise<Record<string, any>[]> {
  const porId = new Map<string, Record<string, any>>();
  for (const row of await lerPaginado(() => (cliente.from('movimentos') as any).select('id, updated_at, dados').like('id', 'sisgp-%'))) {
    porId.set(String(row.id), porLinha(row as any));
  }
  // Lançamentos já vinculados a um título SISGP: a reimportação casa por eles (poucos; sempre carregados).
  for (const row of await lerPaginado(() => (cliente.from('movimentos') as any).select('id, updated_at, dados').not('dados->sisgp->>numeroTitulo', 'is', null))) {
    if (!porId.has(String(row.id))) porId.set(String(row.id), porLinha(row as any));
  }
  if (!codigos.length) return [...porId.values()];
  for (const c of await carregarHistoricoDosCodigos(codigos, cliente)) if (!porId.has(String(c.id))) porId.set(String(c.id), c);
  return [...porId.values()];
}

/** Histórico dos códigos de fornecedor da planilha, na janela de 7 meses (função do banco, ou consulta direta sem ela). */
export async function carregarHistoricoDosCodigos(codigos: string[], cliente: ClienteBancoSisgp = supabase as any): Promise<Record<string, any>[]> {
  if (!codigos.length) return [];
  const comp = mesMenos(7);
  const pag = `${comp}-01`;
  const rpc = await paginar(() => (cliente as any).rpc('sisgp_lancamentos_do_historico', { p_codigos: codigos, p_competencia: comp, p_data: pag }));
  if (rpc.erro && funcaoAusente(rpc.erro)) {
    // Mesma janela (competência ou data de pagamento), filtrada pelos códigos desta planilha aqui.
    const cods = new Set(codigos);
    const a = await lerPaginado(() => (cliente.from('movimentos') as any).select('id, updated_at, dados').gte('dados->>competencia', comp));
    const b = await lerPaginado(() => (cliente.from('movimentos') as any).select('id, updated_at, dados').gte('dados->>dataPagamento', pag));
    return [...a, ...b].map(r => porLinha(r as any)).filter(c => cods.has(codigoFornecedor(String(c.item ?? ''))));
  }
  if (rpc.erro) throw new Error(MSG_LEITURA);
  return rpc.rows.map(dePlanilhaDoHistorico);
}

/** Carga da programação de UMA rodada, só o necessário (lotes no servidor): os lançamentos com id de um título da aba,
 *  os que já estão vinculados a esses títulos (pelo número) e o histórico dos códigos de fornecedor. Sem varrer tudo. */
export async function carregarLancamentosDaProgramacao(linhas: { empresa: string; numeroTitulo: string }[], codigos: string[], cliente: ClienteBancoSisgp = supabase as any): Promise<Record<string, any>[]> {
  const porId = new Map<string, Record<string, any>>();
  const ids = [...new Set(linhas.filter(l => l.numeroTitulo).map(l => idSisgp(l.empresa, l.numeroTitulo)))];
  const numeros = [...new Set(linhas.map(l => l.numeroTitulo).filter(Boolean))];
  for (const lote of lotesDe(ids, TAMANHO_LOTE_CARGA)) {
    const { data, error } = await (cliente.from('movimentos') as any).select('id, updated_at, dados').in('id', lote);
    if (error) throw new Error(MSG_LEITURA);
    for (const row of data ?? []) porId.set(String(row.id), porLinha(row as any));
  }
  for (const lote of lotesDe(numeros, TAMANHO_LOTE_CARGA)) {
    const { data, error } = await (cliente.from('movimentos') as any).select('id, updated_at, dados').in('dados->sisgp->>numeroTitulo', lote);
    if (error) throw new Error(MSG_LEITURA);
    for (const row of data ?? []) if (!porId.has(String(row.id))) porId.set(String(row.id), porLinha(row as any));
  }
  for (const c of await carregarHistoricoDosCodigos(codigos, cliente)) if (!porId.has(String(c.id))) porId.set(String(c.id), c);
  return [...porId.values()];
}

const TAMANHO_LOTE_CARGA = 200;
function lotesDe<T>(lista: T[], tamanho: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < lista.length; i += tamanho) out.push(lista.slice(i, i + tamanho));
  return out;
}

const diaAposData = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** Despesas do banco Dinheiro das empresas da planilha, com data de pagamento no período mais 1 dia de cada lado.
 *  Filtro no servidor (banco, empresa, data); só os campos usados pela busca de baixas. Lida em páginas. */
/** Janela das saídas do extrato que podem casar com pagamentos da tesouraria (a partir do corte de 01/11/2026). */
export const JANELA_EXTRATO_SISGP = '2026-11-01';
/** Saídas do extrato (origem extrato) a partir da janela: candidatas a par dos pagamentos da tesouraria. */
export async function carregarSaidasExtratoSisgp(desde: string = JANELA_EXTRATO_SISGP, cliente: ClienteBancoSisgp = supabase as any): Promise<{ id: string; updated_at: string; dados: Record<string, any> }[]> {
  const linhas = await lerPorChave(() => (cliente.from('movimentos') as any).select('id, updated_at, dados').eq('dados->>origem', 'extrato').gte('dados->>dataPagamento', desde),
    () => new Error('Não foi possível ler as saídas do extrato.'));
  return linhas as { id: string; updated_at: string; dados: Record<string, any> }[];
}

export async function carregarDinheiroSisgp(inicio: string, fim: string, empresas: string[] = [], cliente: ClienteBancoSisgp = supabase as any): Promise<Record<string, any>[]> {
  const de = diaAposData(inicio, -1);
  const ate = diaAposData(fim, 1);
  const campos = 'id, updated_at, banco:dados->>banco, empresaNome:dados->>empresaNome, dataPagamento:dados->>dataPagamento, valor:dados->>valor, item:dados->>item, classificacao:dados->>classificacao, planoContas:dados->>planoContas, situacaoPagamento:dados->>situacaoPagamento, status:dados->>status';
  const linhas = await lerPorChave(() => {
    let q = (cliente.from('movimentos') as any).select(campos).eq('dados->>banco', CONTA_DINHEIRO_SISGP).gte('dados->>dataPagamento', de).lte('dados->>dataPagamento', `${ate}~`);
    if (empresas.length) q = q.in('dados->>empresaNome', empresas);
    return q;
  }, () => new Error('Não foi possível ler as despesas do Dinheiro.'));
  // Receitas saem já aqui (o nulo da classificação não some no filtro do servidor); transferências saem no planejador.
  return linhas.filter(row => chaveNome(row.classificacao) !== 'RECEITAS');
}

/** Dinheiro do período com o lançamento inteiro (`dados`). A leitura da prévia é enxuta; a gravação precisa do registro
 *  completo, senão regrava um lançamento sem filial, competência ou origem. */
export async function carregarDinheiroCompletoSisgp(inicio: string, fim: string, empresas: string[] = [], cliente: ClienteBancoSisgp = supabase as any): Promise<Record<string, any>[]> {
  const leves = await carregarDinheiroSisgp(inicio, fim, empresas, cliente);
  const ids = leves.map(l => String(l.id));
  const out: Record<string, any>[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await (cliente.from('movimentos') as any).select('id, updated_at, dados').in('id', ids.slice(i, i + 200));
    if (error) throw new Error('Não foi possível ler as despesas do Dinheiro.');
    out.push(...((data ?? []) as Record<string, any>[]));
  }
  return out;
}

/** Campos que um lançamento da programação nunca perde numa regravação. */
export const CAMPOS_PROTEGIDOS_SISGP = ['filial', 'competencia', 'origem', 'dataVencimento', 'formaPagamento'] as const;
const vazioSisgp = (v: unknown) => v === undefined || v === null || v === '';
/** Campos protegidos que o guardado tem e a nova versão deixaria vazios. Se houver algum, a escrita é recusada. */
export function camposPerdidosSisgp(guardado: Record<string, any>, novo: Record<string, any>): string[] {
  return CAMPOS_PROTEGIDOS_SISGP.filter(c => !vazioSisgp(guardado[c]) && vazioSisgp(novo[c]));
}

/** Junta a programação com o caixa, por id. Uma linha resumida (sem `dados`) nunca substitui a completa. */
export function mesclarLancamentosProgramacao(lancamentos: Record<string, any>[], caixa: Record<string, any>[]): Record<string, any>[] {
  const porId = new Map<string, Record<string, any>>();
  for (const m of lancamentos) porId.set(String(m.id), m);
  for (const m of caixa) {
    const atual = porId.get(String(m.id));
    if (atual?.dados && !m.dados) continue;
    porId.set(String(m.id), m);
  }
  return [...porId.values()];
}

/** Monta o contexto da prévia a partir do cadastro (bancos e planos da tela), da data inicial digitada e dos catálogos
 *  e lançamentos lidos. */
export function montarContextoSisgp(p: {
  bancos: { nome: string; empresaNome?: string; filial?: string }[];
  planos: { nome: string; categoria: string }[];
  catalogos: CatalogosSisgp; movimentos: Record<string, any>[]; inicio: string; pagosDinheiro?: { inicio: string; fim: string } | null;
  candidatosExtrato?: ContextoSisgp['candidatosExtrato'];
}): ContextoSisgp {
  const contaPrincipal: Record<string, string> = { ...CONTA_PRINCIPAL_PADRAO, ...p.catalogos.contaPrincipal };
  const deParaNatureza: Record<string, string> = { ...DE_PARA_NATUREZA_PADRAO, ...p.catalogos.deParaNatureza };
  // Filiais: a mesma fonte do resto do app (filiaisDaEmpresa: grupo + filiais_extras − removidas + contas), por empresa
  // da aba e das contas, mais as filiais já usadas nos lançamentos daquela empresa.
  const empresas = new Set<string>([...EMPRESAS_SISGP_PADRAO, ...p.bancos.map(b => String(b.empresaNome ?? '').toUpperCase()).filter(Boolean)]);
  const filiais: { empresa: string; filial: string }[] = [];
  for (const e of empresas) for (const f of filiaisDaEmpresa(p.bancos as any, e)) filiais.push({ empresa: e, filial: f });
  for (const m of p.movimentos) {
    const c = { ...m, ...(m.dados ?? {}) };
    if (c.empresaNome && c.filial) filiais.push({ empresa: String(c.empresaNome).toUpperCase(), filial: String(c.filial) });
  }
  return {
    inicio: p.inicio, contaPrincipal, deParaNatureza, planos: p.planos, filiais, contas: p.bancos.map(b => b.nome),
    escolhas: p.catalogos.escolhas, escolhasBanco: p.catalogos.escolhasBanco, movimentos: p.movimentos, pagosDinheiro: p.pagosDinheiro ?? null,
    candidatosExtrato: p.candidatosExtrato ?? [],
  };
}

/** Prévia completa: linhas do arquivo + catálogos + lançamentos. Não grava nada. */
export function previaSisgp(linhas: LinhaSisgp[], ctx: ContextoSisgp): PlanoProgramacao {
  return planejarProgramacaoSisgp(linhas, ctx);
}

/** Orçamento e ritmo da gravação: limite de gravações na rodada, tamanho do lote e pausa entre lotes. */
export const TAMANHO_LOTE_GRAVACAO = 100;
export type OpcoesGravacaoSisgp = { limite?: number; tamanhoLote?: number; pausaMs?: number; esperar?: (ms: number) => Promise<void> };
export type ResultadoGravacaoSisgp = {
  /** Gravações feitas nesta rodada e as adiadas para a próxima (passaram do limite). */
  gravacoes: number; adiadas: number;
  lote: string; criadas: number; atualizadas: number; canceladas: number; vinculadas: number;
  /** Pagos pela tesouraria, pagamentos desfeitos (baixa estornada), restaurados (cancelado que voltou) e colunas extras gravadas. */
  pagas: number; baixasCorrigidas: number; desfeitas: number; restauradas: number; extras: number;
  /** Lançamentos que receberam só o item novo do SISGP (já pagos pela sincronização, ou pendentes não tratados). */
  descricoes: number;
  falhas: { id: string; motivo: string }[];
};

/** Grava a prévia confirmada: criar (com o lote), atualizar e cancelar (versão conferida). Continua mesmo com falhas. */
export async function aplicarProgramacaoSisgp(plano: PlanoProgramacao, agora: string, vincular: JaExistenteSisgp[] = [], cliente: ClienteBancoSisgp = supabase as any,
  opcoes: OpcoesGravacaoSisgp = {}): Promise<ResultadoGravacaoSisgp> {
  const lote = `lote-sisgp-${agora.replace(/[^0-9]/g, '').slice(0, 14)}`;
  const r: ResultadoGravacaoSisgp = { lote, criadas: 0, atualizadas: 0, canceladas: 0, vinculadas: 0, pagas: 0, baixasCorrigidas: 0, desfeitas: 0, restauradas: 0, extras: 0, descricoes: 0, falhas: [], gravacoes: 0, adiadas: 0 };
  const sb = movimentosComDadosNormalizados(cliente.from('movimentos') as any) as any;
  // Cada gravação vira uma tarefa. Ações (o que muda o app para o usuário) vêm antes; as gravações silenciosas
  // (colunas extras e situação de origem, sem mudança de valor) vêm por último e são as que o orçamento adia.
  const acoes: (() => Promise<void>)[] = [];
  const silenciosas: (() => Promise<void>)[] = [];

  // Par com a saída do extrato (pagamento da tesouraria): a linha é conciliada antes, com a versão conferida. Se a linha não
  // puder ser conciliada, o título segue sem o par (aguardando o extrato) e a próxima rodada tenta de novo. Se a despesa falhar
  // depois, a linha volta ao estado anterior.
  const conciliarLinha = async (par: ParSisgp): Promise<boolean> => {
    const { data, error } = await sb.update({ dados: { ...par.linhaDados, ...camposLinhaParSisgp(par, agora) }, updated_at: agora }).eq('id', par.linhaId).eq('updated_at', par.linhaVersao).select('id');
    return !error && !!(data ?? []).length;
  };
  const desfazerLinha = async (par: ParSisgp) => { await sb.update({ dados: par.linhaDados, updated_at: par.linhaVersao }).eq('id', par.linhaId).eq('updated_at', agora); };
  // Tipo de despesa herdado só na criação (lembrança do fornecedor + plano, senão o padrão do plano).
  const tiposNovos = plano.criar.length ? await contextoParaCriacao(cliente) : CONTEXTO_TIPO_VAZIO;
  for (const item of plano.criar) acoes.push(async () => {
    const parOk = item.par ? await conciliarLinha(item.par) : false;
    const novo = dadosDoItemSisgp(parOk ? item : { ...item, par: undefined }, agora, lote);
    const { error } = await sb.insert({ id: item.id, dados: { ...novo, ...camposHerdadosNovo(novo, tiposNovos) }, updated_at: agora });
    if (error && parOk) await desfazerLinha(item.par!);
    if (error) r.falhas.push({ id: item.id, motivo: 'não foi possível criar' }); else r.criadas++;
  });
  for (const a of plano.atualizar) acoes.push(async () => {
    // Válido/selecionado: a mudança do SISGP entra em historicoAlteracoes (antes e depois, quando, origem). A situação
    // (situacaoPagamento e quem validou) não vem do item, então continua como estava.
    const registro = a.aposValidacao ? [...(Array.isArray(a.dadosAtuais.historicoAlteracoes) ? a.dadosAtuais.historicoAlteracoes : []),
      { em: agora, origem: ORIGEM_HISTORICO_SISGP, situacao: a.aposValidacao.situacao, campos: a.aposValidacao.campos }] : undefined;
    const dados = { ...a.dadosAtuais, ...dadosDoItemSisgp(a.item, agora), ...(registro ? { historicoAlteracoes: registro } : {}) };
    const { data, error } = await sb.update({ dados, updated_at: agora }).eq('id', a.id).eq('updated_at', a.versao).select('id');
    if (error) r.falhas.push({ id: a.id, motivo: 'não foi possível atualizar' });
    else if (!(data ?? []).length) r.falhas.push({ id: a.id, motivo: 'alterado no meio: não sobrescrito' });
    else r.atualizadas++;
  });
  // Baixas pelo caixa que já existem no app: grava dados.sisgp no lançamento existente (não cria outro).
  // Só dados.sisgp. Relê o lançamento inteiro antes: a linha da busca do Dinheiro não traz todos os campos.
  for (const v of vincular) acoes.push(async () => {
    const { data: lidos, error: erroLer } = await (sb as any).select('id, updated_at, dados').eq('id', v.existenteId);
    if (erroLer) { r.falhas.push({ id: v.existenteId, motivo: 'não foi possível ler para vincular' }); return; }
    const atual = (lidos ?? [])[0] as { updated_at: string; dados: Record<string, any> } | undefined;
    if (!atual) { r.falhas.push({ id: v.existenteId, motivo: 'lançamento não encontrado' }); return; }
    const sisgpNovo = { ...(atual.dados?.sisgp ?? {}), numeroTitulo: v.item.numeroTitulo, naturezaOriginal: v.item.sisgp.naturezaOriginal, empresa: v.item.empresa, dataImportacao: agora };
    const dados = { ...(atual.dados ?? {}), sisgp: sisgpNovo };
    const { data, error } = await sb.update({ dados, updated_at: agora }).eq('id', v.existenteId).eq('updated_at', atual.updated_at).select('id');
    if (error) r.falhas.push({ id: v.existenteId, motivo: 'não foi possível vincular' });
    else if (!(data ?? []).length) r.falhas.push({ id: v.existenteId, motivo: 'alterado no meio: não vinculado' });
    else r.vinculadas++;
  });
  // Situação de origem por título (OBS): levada junto com cada escrita da rodada, para não ficar desatualizada.
  const origemPorId = new Map((plano.origem ?? []).map(o => [o.id, o] as const));
  const comOrigem = (dados: Record<string, any>, id: string): Record<string, any> => {
    const o = origemPorId.get(id);
    return o === undefined ? dados : { ...dados, sisgp: sisgpComOrigem(dados.sisgp, o.situacaoOrigem, o.baixaOrigem) };
  };
  // Tesouraria: PAGO no SISGP e em aberto no app → marca como pago (aguardando extrato, sem conciliar). Guarda o valor anterior.
  for (const g of plano.pagar ?? []) acoes.push(async () => {
    const parOk = g.par ? await conciliarLinha(g.par) : false;
    // Descrição nova do SISGP (histórico): o item e os campos derivados dele acompanham; o resto do sisgp fica.
    const novaDescricao = g.descricao && descricaoMudou(g.dadosAtuais, g.descricao) ? descricaoSisgp(g.descricao) : undefined;
    const sisgpBase = novaDescricao ? sisgpComDescricao(g.dadosAtuais.sisgp, novaDescricao, g.codigoFornecedor || undefined) : { ...(g.dadosAtuais.sisgp ?? {}) };
    const dados = comOrigem({ ...g.dadosAtuais, dataPagamento: g.dataPagamento, valor: g.valorBaixa,
      ...(novaDescricao ? { item: novaDescricao } : {}),
      ...(parOk && g.par ? { ...camposDespesaParSisgp(g.par, agora, g.dataPagamento), banco: g.par.bancoSaida } : {}),
      // Um só objeto sisgp: a conta da tesouraria (par em outra conta) e a marca do pagamento ficam juntas.
      sisgp: { ...sisgpBase, ...(parOk && g.par ? { contaPagamento: g.par.contaPagamento } : {}),
        pagoPelaSincronizacao: { em: agora, dataPagamento: g.dataPagamento, valorBaixa: g.valorBaixa, valorAnterior: g.dadosAtuais.valor, usuario: g.usuario } } }, g.id);
    const { data, error } = await sb.update({ dados, updated_at: agora }).eq('id', g.id).eq('updated_at', g.versao).select('id');
    if ((error || !(data ?? []).length) && parOk) await desfazerLinha(g.par!);
    if (error) r.falhas.push({ id: g.id, motivo: 'não foi possível marcar como pago' });
    else if (!(data ?? []).length) r.falhas.push({ id: g.id, motivo: 'alterado no meio: não marcado como pago' });
    else r.pagas++;
  });
  // Baixa da sincronização que o SISGP estornou e refez com outra data ou valor: o app acompanha a baixa nova. Confere a
  // versão lida. O valor anterior da programação (valorAnterior) é guardado uma vez e não é sobrescrito; a baixa anterior
  // (data e valor) fica no histórico do pagamento; quem alterou é o SISGP. Par com o extrato: a linha é conciliada junto.
  for (const g of plano.corrigirBaixa ?? []) acoes.push(async () => {
    const parOk = g.par ? await conciliarLinha(g.par) : false;
    const marca = (g.dadosAtuais.sisgp?.pagoPelaSincronizacao ?? {}) as Record<string, any>;
    const novaDescricao = g.descricao && descricaoMudou(g.dadosAtuais, g.descricao) ? descricaoSisgp(g.descricao) : undefined;
    const sisgpBase = novaDescricao ? sisgpComDescricao(g.dadosAtuais.sisgp, novaDescricao, g.codigoFornecedor || undefined) : { ...(g.dadosAtuais.sisgp ?? {}) };
    const valorAnterior = marca.valorAnterior !== undefined && marca.valorAnterior !== null ? marca.valorAnterior : g.dadosAtuais.valor;
    const dados = comOrigem({ ...g.dadosAtuais, dataPagamento: g.dataPagamento, valor: g.valorBaixa, alteradoPor: 'SISGP', alteradoEm: agora,
      ...(g.dadosAtuais.valorOriginal !== undefined && g.dadosAtuais.valorOriginal !== null ? { valorOriginal: g.valorBaixa } : {}),
      ...(novaDescricao ? { item: novaDescricao } : {}),
      ...(parOk && g.par ? { ...camposDespesaParSisgp(g.par, agora, g.dataPagamento), banco: g.par.bancoSaida } : {}),
      sisgp: { ...sisgpBase, ...(parOk && g.par ? { contaPagamento: g.par.contaPagamento } : {}),
        pagoPelaSincronizacao: { em: agora, dataPagamento: g.dataPagamento, valorBaixa: g.valorBaixa, valorAnterior, usuario: g.usuario,
          baixaAnterior: { dataPagamento: String(g.dadosAtuais.dataPagamento ?? ''), valorBaixa: Number(g.dadosAtuais.valor) || 0 } } } }, g.id);
    const { data, error } = await sb.update({ dados, updated_at: agora }).eq('id', g.id).eq('updated_at', g.versao).select('id');
    if ((error || !(data ?? []).length) && parOk) await desfazerLinha(g.par!);
    if (error) r.falhas.push({ id: g.id, motivo: 'não foi possível corrigir a baixa' });
    else if (!(data ?? []).length) r.falhas.push({ id: g.id, motivo: 'alterado no meio: baixa não corrigida' });
    else r.baixasCorrigidas++;
  });
  // Pago antes pela sincronização e não conciliado, com outra descrição no SISGP: grava só o item e os campos derivados
  // dele. Valor, data, banco e status ficam. Confere de novo antes de gravar (conciliado no meio: não muda).
  for (const x of plano.atualizarDescricao ?? []) acoes.push(async () => {
    const atual = x.dadosAtuais;
    if (atual.status === 'conciliado' || atual.conciliadoCom || !descricaoMudou(atual, x.descricao)) return;
    const descricao = descricaoSisgp(x.descricao);
    const sisgp = sisgpComDescricao(atual.sisgp, descricao, x.codigoFornecedor || undefined);
    const dados = comOrigem({ ...atual, item: descricao, sisgp: x.extras ? { ...sisgp, extras: x.extras } : sisgp }, x.id);
    const { data, error } = await sb.update({ dados, updated_at: agora }).eq('id', x.id).eq('updated_at', x.versao).select('id');
    if (error) r.falhas.push({ id: x.id, motivo: 'não foi possível atualizar a descrição' });
    else if (!(data ?? []).length) r.falhas.push({ id: x.id, motivo: 'alterado no meio: descrição não atualizada' });
    else r.descricoes++;
  });
  // Já criados aguardando o extrato que agora casam com uma saída: a linha e o título são conciliados juntos.
  for (const p of plano.pares ?? []) acoes.push(async () => {
    if (!(await conciliarLinha(p.par))) return;
    const novaDescricao = p.descricao && descricaoMudou(p.dadosAtuais, p.descricao) ? descricaoSisgp(p.descricao) : undefined;
    const dados = comOrigem({ ...p.dadosAtuais, ...camposDespesaParSisgp(p.par, agora, p.par.pagamento), banco: p.par.bancoSaida,
      ...(novaDescricao ? { item: novaDescricao, sisgp: sisgpComDescricao(p.dadosAtuais.sisgp, novaDescricao, p.codigoFornecedor || undefined) } : {}) }, p.id);
    const { data, error } = await sb.update({ dados, updated_at: agora }).eq('id', p.id).eq('updated_at', p.versao).select('id');
    if (error || !(data ?? []).length) { await desfazerLinha(p.par); r.falhas.push({ id: p.id, motivo: 'não foi possível conciliar com o extrato' }); }
    else { r.atualizadas++; if (novaDescricao) r.descricoes++; }
  });
  // Baixa estornada no SISGP (só o que a sincronização pagou): desfaz o pagamento e volta o valor anterior.
  for (const d of plano.desfazerPagamento ?? []) acoes.push(async () => {
    const dados: Record<string, any> = { ...d.dadosAtuais, dataPagamento: '' };
    const marca = d.dadosAtuais.sisgp?.pagoPelaSincronizacao;
    if (marca && marca.valorAnterior !== undefined && marca.valorAnterior !== null) dados.valor = marca.valorAnterior;
    const sg = { ...(d.dadosAtuais.sisgp ?? {}) }; delete sg.pagoPelaSincronizacao; dados.sisgp = sg;
    Object.assign(dados, { sisgp: comOrigem(dados, d.id).sisgp });
    const { data, error } = await sb.update({ dados, updated_at: agora }).eq('id', d.id).eq('updated_at', d.versao).select('id');
    if (error) r.falhas.push({ id: d.id, motivo: 'não foi possível desfazer o pagamento' });
    else if (!(data ?? []).length) r.falhas.push({ id: d.id, motivo: 'alterado no meio: pagamento não desfeito' });
    else r.desfeitas++;
  });
  // Cancelado que voltou a PENDENTE: restaura a situação anterior guardada no cancelamento.
  for (const x of plano.restaurar ?? []) acoes.push(async () => {
    const dados: Record<string, any> = { ...x.dadosAtuais };
    const anterior = x.dadosAtuais.canceladoSisgp?.situacaoAnterior;
    if (anterior) dados.situacaoPagamento = anterior; else delete dados.situacaoPagamento;
    delete dados.canceladoSisgp;
    const dadosComOrigem = comOrigem(dados, x.id);
    const { data, error } = await sb.update({ dados: dadosComOrigem, updated_at: agora }).eq('id', x.id).eq('updated_at', x.versao).select('id');
    if (error) r.falhas.push({ id: x.id, motivo: 'não foi possível restaurar' });
    else if (!(data ?? []).length) r.falhas.push({ id: x.id, motivo: 'alterado no meio: não restaurado' });
    else r.restauradas++;
  });
  for (const c of plano.cancelar) acoes.push(async () => {
    // A situação anterior fica guardada: a restauração a devolve se o título voltar a PENDENTE no SISGP.
    const dados = comOrigem({ ...c.dadosAtuais, situacaoPagamento: 'cancelada', observacao: 'cancelado no SISGP', canceladoEm: agora,
      canceladoSisgp: { em: agora, situacaoAnterior: c.dadosAtuais.situacaoPagamento ?? null } }, c.id);
    const { data, error } = await sb.update({ dados, updated_at: agora }).eq('id', c.id).eq('updated_at', c.versao).select('id');
    if (error) r.falhas.push({ id: c.id, motivo: 'não foi possível cancelar' });
    else if (!(data ?? []).length) r.falhas.push({ id: c.id, motivo: 'alterado no meio: não cancelado' });
    else r.canceladas++;
  });
  // Colunas extras (quem lançou e último movimento): só quando o valor gravado é diferente (ordem das chaves não conta).
  for (const e of plano.extras ?? []) silenciosas.push(async () => {
    const dados = comOrigem({ ...e.dadosAtuais, sisgp: { ...(e.dadosAtuais.sisgp ?? {}), extras: e.extras } }, e.id);
    const { data, error } = await sb.update({ dados, updated_at: agora }).eq('id', e.id).eq('updated_at', e.versao).select('id');
    if (error || !(data ?? []).length) return;
    r.extras++;
  });
  // Situação de origem (OBS do SISGP): sem falha visível. Títulos que já receberam uma ação nesta rodada não recebem o OBS.
  const comAcao = new Set<string>([
    ...plano.criar.map(i => i.id), ...plano.atualizar.map(x => x.id), ...plano.cancelar.map(c => c.id),
    ...(plano.pagar ?? []).map(g => g.id), ...(plano.corrigirBaixa ?? []).map(g => g.id), ...(plano.pares ?? []).map(p => p.id), ...(plano.atualizarDescricao ?? []).map(x => x.id), ...(plano.desfazerPagamento ?? []).map(d => d.id), ...(plano.restaurar ?? []).map(x => x.id),
    ...(plano.extras ?? []).map(e => e.id), ...plano.pagosJaExistentes.map(v => v.existenteId),
  ]);
  for (const o of plano.origem ?? []) {
    if (comAcao.has(o.id)) continue;
    silenciosas.push(async () => {
      const dados = { ...o.dadosAtuais, sisgp: sisgpComOrigem(o.dadosAtuais.sisgp, o.situacaoOrigem, o.baixaOrigem) };
      // Antes de regravar: confere o guardado. Se ele tem filial/competência/origem e a nova versão não, recusa (vai ao histórico).
      const { data: guardados, error: erroLer } = await (sb as any).select('id, dados').eq('id', o.id);
      if (erroLer) { r.falhas.push({ id: o.id, motivo: 'não foi possível conferir antes de gravar' }); return; }
      const perdidos = camposPerdidosSisgp(((guardados ?? [])[0] as { dados?: Record<string, any> } | undefined)?.dados ?? {}, dados);
      if (perdidos.length) { r.falhas.push({ id: o.id, motivo: `recusado: a gravação apagaria ${perdidos.join(', ')}` }); return; }
      try { await sb.update({ dados, updated_at: agora }).eq('id', o.id).eq('updated_at', o.versao).select('id'); } catch { /* próxima rodada */ }
    });
  }

  // Orçamento da rodada: no máximo `limite` gravações, em lotes de `tamanhoLote` com pausa entre eles. O que passar
  // do limite fica para a próxima rodada (o plano é refeito e o que já foi gravado não se repete).
  const todas = [...acoes, ...silenciosas];
  const limite = opcoes.limite ?? Number.POSITIVE_INFINITY;
  const tamanhoLote = Math.max(1, opcoes.tamanhoLote ?? TAMANHO_LOTE_GRAVACAO);
  const pausaMs = opcoes.pausaMs ?? 0;
  const esperar = opcoes.esperar ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  let feitas = 0;
  for (const tarefa of todas) {
    if (feitas >= limite) break;
    if (feitas > 0 && feitas % tamanhoLote === 0 && pausaMs > 0) await esperar(pausaMs);
    feitas++;
    await tarefa();
  }
  r.gravacoes = feitas;
  r.adiadas = todas.length - feitas;
  return r;
}

/** Desfaz um lote: remove só os lançamentos criados com aquele lote e ainda não pagos nem conciliados. Não toca nos
 *  demais (inclusive os atualizados). Cada remoção confere a versão lida. */
export async function desfazerLoteSisgp(lote: string, cliente: ClienteBancoSisgp = supabase as any): Promise<{ removidas: number; falhas: { id: string; motivo: string }[] }> {
  const { data, error } = await (cliente.from('movimentos') as any).select('id, dados, updated_at').eq('dados->>lote', lote);
  if (error) throw new Error('Não foi possível ler o lote para desfazer.');
  const sb = movimentosComDadosNormalizados(cliente.from('movimentos') as any) as any;
  const out = { removidas: 0, falhas: [] as { id: string; motivo: string }[] };
  for (const row of (data ?? []) as { id: string; dados: any; updated_at: string }[]) {
    const d = row.dados ?? {};
    // Baixa do caixa criada por este lote (conciliada com o próprio caixa SISGP) também sai; o resto, não.
    const caixaDoLote = ehCaixaSisgp(d) || ehReceitaCaixaSisgp(d);
    if (!caixaDoLote && (d.dataPagamento || d.status === 'conciliado' || d.status === 'rejeitado')) { out.falhas.push({ id: row.id, motivo: 'já pago ou conciliado: não removido' }); continue; }
    const { data: apagadas, error: erroApagar } = await sb.delete().eq('id', row.id).eq('updated_at', row.updated_at).select('id');
    if (erroApagar) out.falhas.push({ id: row.id, motivo: 'não foi possível remover' });
    else if (!(apagadas ?? []).length) out.falhas.push({ id: row.id, motivo: 'alterado no meio: não removido' });
    else out.removidas++;
  }
  return out;
}

/** Confirmação do analista: limpa a marca "a conferir" de plano e/ou banco, ou troca o valor escolhido. */
export async function confirmarSisgp(id: string, versao: string, dadosAtuais: Record<string, any>, troca: { plano?: string; classificacao?: string; banco?: string }, agora: string, cliente: ClienteBancoSisgp = supabase as any): Promise<'ok' | 'alterado' | 'erro'> {
  const sg = { ...(dadosAtuais.sisgp ?? {}) };
  const dados: Record<string, any> = { ...dadosAtuais, sisgp: sg, alteradoPor: 'conferência SISGP', alteradoEm: agora };
  if (troca.plano) { dados.planoContas = troca.plano; dados.classificacao = troca.classificacao ?? dados.classificacao; sg.planoConferir = false; sg.planoOrigem = 'escolhido pelo analista'; }
  else if (sg.planoConferir) sg.planoConferir = false;
  if (troca.banco) { dados.banco = troca.banco; sg.bancoConferir = false; sg.bancoOrigem = 'escolhido pelo analista'; }
  else if (sg.bancoConferir) sg.bancoConferir = false;
  const { data, error } = await (movimentosComDadosNormalizados(cliente.from('movimentos') as any) as any).update({ dados, updated_at: agora }).eq('id', id).eq('updated_at', versao).select('id');
  if (error) return 'erro';
  return (data ?? []).length ? 'ok' : 'alterado';
}

/** Plano escolhido vale para as parcelas do mesmo título (mesma empresa e fornecedor, mesmo NF ou descrição) que ainda
 *  estão sem plano ou com plano a conferir. Cada uma com a versão conferida. Devolve quantas foram gravadas. */
export async function propagarPlanoSisgp(origem: { id: string; empresa: string; descricao: string; plano: string; classificacao: string }, agora: string, cliente: ClienteBancoSisgp = supabase as any): Promise<{ atualizadas: number; falhas: string[] }> {
  const codigo = codigoFornecedor(origem.descricao);
  const chave = chaveDoTitulo(origem.descricao);
  const { data, error } = await (cliente.from('movimentos') as any).select('id, dados, updated_at').like('id', 'sisgp-%').eq('dados->>empresaNome', origem.empresa);
  if (error) throw new Error('Não foi possível ler as parcelas do título.');
  const sb = movimentosComDadosNormalizados(cliente.from('movimentos') as any) as any;
  const out = { atualizadas: 0, falhas: [] as string[] };
  for (const row of (data ?? []) as { id: string; dados: any; updated_at: string }[]) {
    const d = row.dados ?? {};
    const sg = d.sisgp ?? {};
    if (row.id === origem.id || d.dataPagamento || d.status === 'conciliado' || d.situacaoPagamento === 'cancelada') continue;
    if (codigoFornecedor(String(d.item ?? '')) !== codigo || chaveDoTitulo(String(d.item ?? '')) !== chave) continue;
    if (d.planoContas && !sg.planoConferir) continue;
    const dados = { ...d, planoContas: origem.plano, classificacao: origem.classificacao, sisgp: { ...sg, planoConferir: false, planoOrigem: 'parcela do mesmo título' }, alteradoPor: 'conferência SISGP', alteradoEm: agora };
    const { data: ok, error: erroUp } = await sb.update({ dados, updated_at: agora }).eq('id', row.id).eq('updated_at', row.updated_at).select('id');
    if (erroUp || !(ok ?? []).length) out.falhas.push(row.id); else out.atualizadas++;
  }
  return out;
}

export async function aoEscolherPlanoSisgp(original: Record<string, any>, novoPlano: string, categoria: string, agora: string, cliente: ClienteBancoSisgp = supabase as any): Promise<void> {
  const codigo = codigoFornecedor(String(original.item ?? ''));
  const descricao = String(original.item ?? '');
  if (codigo) {
    const e = await salvarEscolhasSisgp([{ tipo: 'sisgp_escolha', chave: chaveEscolha(codigo, descricao), valor: novoPlano }], cliente);
    if (e.falhas.length) throw new Error('Não foi possível salvar a escolha do plano para os próximos títulos.');
  }
  await propagarPlanoSisgp({ id: String(original.id), empresa: String(original.empresaNome ?? ''), descricao, plano: novoPlano, classificacao: categoria }, agora, cliente);
}

