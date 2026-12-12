'use client';
import { mesAtual } from './mes-atual';
import { corrigirPlanos } from './planos-oficiais';
import { AVISO_DESFEITA, desfazerPorNovaData } from './conciliacao-regras';
import { aplicarConciliacaoAutomatica, definirEmailDaGravacao, emailDoUsuarioGravacao } from './conciliacao-automatica';
import { foraDaConciliacao } from './conta-conciliacao';
import { definirAplicador } from './tempo-real';
import { create } from 'zustand';
import type { Empresa, ContaBancaria, PlanoContas, CentroCusto, FormaPagamento, Movimento, Atividade } from './types';
import { empresaDaConta, empresaDoContexto, filialDaConta, generateId, definirFiliaisExtras, obterFiliaisExtras, definirFiliaisRemovidas, obterFiliaisRemovidas, corrigirCodificacao, NOME_GRUPO_RECEITA } from './utils';
import { supabase } from '@/integrations/supabase/client';
import { limparCacheSaldoConta } from './saldo-conta';
import { acompanharFichaSocio, tocaFichaSocio } from './ficha-credito-cliente';
import { importarDadosIniciais } from './admin.functions';
import { definirCadastroEmpresas } from './empresas-cadastro';
import { toast } from 'sonner';
import { detectarFilial } from './classificador';
import { dataDeReferencia, type DataReferencia } from './calendar-utils';
import { COLUNAS_RESUMO, resumirMes, resumoDoSql, type CargasDoMes, type ResumoMes } from './resumo-mes';
import { mensagemMesFechado } from './meses-fechados';
import { foraDosTotais, lancamentoExecutado } from './aprovacoes';
import { comTentativas, erroDaResposta, funcaoAusente, mensagemDeCarga, classificarErro } from './consulta';
import { atualizacaoComClassificacao } from './a-classificar';
import { chaveTipoDespesa, escolhasDoCatalogo, fornecedorDoTipo, TIPO_CATALOGO_TIPO_DESPESA, type TipoDespesa } from './tipo-despesa';
import {
  CAMPO_DO_CRITERIO, LIMITE_MESES_EM_CACHE, TAMANHO_PAGINA, agregadoDaLinhaSql, agregar, chavePeriodo, juntarAgregados, medirFim, medirInicio,
  mesDoMovimento, proximoMes, type Agregado, type CriterioPeriodo,
} from './periodo';

/** Conciliação automática das contas fora da conciliação: a regra é uma só (conciliacao-automatica.ts); aqui só se
 *  aplica a todos os movimentos de uma gravação. `origem` padrão: o e-mail de quem grava. */
function comConciliacaoAutomatica<T extends { id: unknown }>(movs: T[], bancos: { nome: string; entraConciliacao?: boolean }[], origem?: string): T[] {
  const fora = foraDaConciliacao(bancos);
  return movs.map(m => aplicarConciliacaoAutomatica(m as any, String(m.id), fora, origem ?? emailDoUsuarioGravacao()) as T);
}

export type Periodo = { status: 'carregando' | 'ok' | 'erro'; movimentos: Movimento[]; erro?: string; motivo?: string };
export type EntradaResumo = { status: 'carregando' | 'ok' | 'erro'; resumo?: ResumoMes; erro?: string; motivo?: string };
export function chaveResumo(criterio: CriterioPeriodo, referencia: DataReferencia, mes: string) { return `resumo:${criterio}:${referencia}:${mes}`; }
/** Cargas extras dos totais do mês (transferências, em aberto, depósitos/outras receitas, base do abatimento,
 *  retiradas): uma entrada por mês, no mesmo cache e com o mesmo descarte/invalidação do resumo do mês. */
export type EntradaCargas = { status: 'carregando' | 'ok'; cargas?: CargasDoMes; /** alguma carga falhou (vale lista vazia); a próxima tela que abrir o mês tenta de novo */ falhou?: boolean };
export const chaveCargas = (mes: string) => `cargas:${mes}`;

interface AppState {
  empresas: Empresa[];
  bancos: ContaBancaria[];
  planoDespesas: PlanoContas[];
  /** Tipo de despesa lembrado por fornecedor + plano (chave → Fixa | Variável). Ver tipo-despesa.ts. */
  tiposDespesaLembrados: Record<string, TipoDespesa>;
  planoReceitas: PlanoContas[];
  centrosCusto: CentroCusto[];
  formasPagamento: FormaPagamento[];
  movimentos: Movimento[]; // lançamentos do período selecionado no topo (mês + visão), não o histórico inteiro
  periodos: Record<string, Periodo>; // cache por "critério:mês" (no máximo 3, além dos que uma tela aberta usa)
  escritasProprias: number; // conta as gravações desta aba (a tela relê na hora); o tempo real não entra
  resumos: Record<string, EntradaResumo>; // resumo do mês (totais por dia/conta), mesmo limite de 3 em cache
  ultimaCargaEm: number | null; // hora (ms) em que o último resumo de mês chegou: mostrada como "Atualizado às"
  carregarResumo: (criterio: CriterioPeriodo, referencia: DataReferencia, mes: string) => Promise<void>;
  cargas: Record<string, EntradaCargas>;
  carregarCargas: (mes: string) => Promise<void>;
  agregados: Agregado[] | null; // resumo por conta e dia de TODO o histórico (saldo de abertura e saldo conciliado)
  agregadosErro: string | null;
  /** Falha ao carregar os cadastros (empresas, contas, planos): mensagem com o motivo; null = ok. */
  cargaErro: string | null;
  /** Chaves (mês/resumo) que alguma tela aberta está usando: o aviso de erro mostra só as dessas telas. */
  emUso: string[];
  carregarPeriodo: (criterio: CriterioPeriodo, mes: string) => Promise<void>;
  fixarPeriodos: (chaves: string[]) => () => void;
  carregarAgregados: (forcar?: boolean) => Promise<void>;
  aguardarSaldosAnteriores: () => Promise<void>;
  limparCachePeriodos: () => void;
  recarregarMovimentos: () => Promise<void>;
  /** Conexão restabelecida: busca de novo o mês do topo e o resumo de saldos, mantendo os dados na tela enquanto isso. */
  atualizarSemApagar: () => Promise<void>;
  atividades: Atividade[];
  loaded: boolean;
  empresaSelecionada: string;
  filialSelecionada: string;
  bancoSelecionado: string;
  mesAno: string; // YYYY-MM
  modoCompetencia: boolean; // false = caixa (data de pagamento); true = competência (fechamento)
  setModoCompetencia: (v: boolean) => void;
  dataReferencia: DataReferencia; // dia do lançamento no calendário, conciliação e relatório por conta
  setDataReferencia: (v: DataReferencia) => void;
  modoLocal: boolean;
  setEmpresa: (e: string) => void;
  setFilial: (f: string) => void;
  setBanco: (b: string) => void;
  setMesAno: (m: string) => void;
  loadSeedData: () => Promise<void>;
  clearData: () => void;
  addMovimentos: (movs: Movimento[], origem?: string) => void;
  gravarMovimentosLote: (movs: Movimento[], origem?: string) => Promise<void>;
  /** Linhas do extrato: grava pelo servidor, que recusa a linha já gravada (mesma conta, data, valor, Dcto. e
   *  histórico). Depois atualiza o cache dos meses e das contas tocados. */
  gravarExtrato: (movs: Movimento[]) => Promise<{ gravados: Movimento[]; duplicadas: import('./extrato-duplicadas').LinhaDuplicada[] }>;
  /** `base`: o lançamento completo, para quem tem a linha fora do cache dos meses (Contas a Pagar lê a própria lista).
   *  Sem ele e fora do cache, nada é gravado. */
  updateMovimento: (id: string, updates: Partial<Movimento>, base?: Movimento) => void;
  updateBanco: (id: number, updates: Partial<ContaBancaria>) => void;
  aplicarConta: (conta: ContaBancaria) => void;
  removerContaLocal: (id: number) => void;
  aplicarMovimentos: (movs: Movimento[]) => void;
  /** Tempo real: inclui/atualiza e remove só esses lançamentos no cache (sem recarregar o histórico). */
  aplicarTempoReal: (salvar: Movimento[], remover: string[]) => void;
  removerMovimentosLocal: (ids: string[]) => void;
  addAtividade: (a: Omit<Atividade, 'id'>) => void;
  adicionarPlano: (p: PlanoContas) => Promise<void>;
  /** Lembra o tipo (Fixa | Variável) de fornecedor + plano para os próximos lançamentos novos. */
  lembrarTipoDespesa: (item: string, plano: string, tipo: TipoDespesa) => void;
  adicionarFilial: (grupo: string, filial: string) => Promise<void>;
  removerFilialLocal: (grupo: string, filial: string) => void;
  editarPlano: (codigo: string, updates: Partial<PlanoContas>) => Promise<void>;
}

// Os dados ficam no banco (Lovable Cloud), acessíveis só para usuários logados.
// O navegador não guarda mais dados financeiros.
let planosExtras: PlanoContas[] = [];
function planosPersonalizados(): PlanoContas[] { return planosExtras; }

// Lê a tabela inteira em páginas de 1000. A ordem PRECISA terminar em uma chave única (id): ordenar só por
// created_at/posicao, que se repetem (uma importação grava milhares de linhas com o mesmo created_at), faz o
// banco devolver páginas sobrepostas — linhas repetidas e outras nunca lidas.
async function lerTudo(tabela: 'atividades' | 'bancos' | 'catalogos', ordem: string): Promise<any[]> {
  const linhas: any[] = [];
  const vistos = new Set<string>();
  for (let de = 0; ; de += 1000) {
    let consulta = (supabase.from(tabela) as any).select('*').order(ordem);
    if (ordem !== 'id') consulta = consulta.order('id');
    const r = await consulta.range(de, de + 999);
    const { data, error } = r;
    if (error) throw erroDaResposta(r);
    for (const linha of data ?? []) {
      const chave = String(linha.id);
      if (vistos.has(chave)) continue; // proteção extra: nunca carregar o mesmo id duas vezes
      vistos.add(chave);
      linhas.push(linha);
    }
    if (!data || data.length < 1000) break;
  }
  return linhas;
}

// ---------- Lançamentos por período ----------
// Busca no servidor (filtro no banco) só os lançamentos do mês, em lotes grandes e EM PARALELO: a primeira página
// traz a contagem total; as demais são pedidas juntas (nunca uma depois da outra). Se o servidor limitar o tamanho da
// página (ex.: máximo de 1.000 linhas), o tamanho real vem da primeira resposta.
// Lê também os que não têm o campo do critério (nulo ou vazio): eles caem no mês pela data seguinte da regra.
export const LOTE_LEITURA = 5000;
const PARALELO = 6;

/** Registro de cada consulta (sempre no console; desligar com localStorage cf-medir = '0'). */
export type RegistroConsulta = { rotulo: string; inicio: number; ms: number; paginas: number; linhas: number };
export const registrosDeConsulta: RegistroConsulta[] = [];
function registrar(r: RegistroConsulta) {
  registrosDeConsulta.push(r);
  if (registrosDeConsulta.length > 200) registrosDeConsulta.shift();
  try {
    if (typeof localStorage !== 'undefined' && localStorage.getItem('cf-medir') === '0') return;
    console.info(`[ConciliaFlow] ${r.rotulo}: ${Math.round(r.ms)} ms · ${r.paginas} página(s) · ${r.linhas.toLocaleString('pt-BR')} linha(s)`);
    if (typeof window !== 'undefined') (window as any).__cfConsultas = registrosDeConsulta;
  } catch { /* */ }
}
const agora = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

async function lerPaginas(montar: (comContagem: boolean) => any, rotulo: string): Promise<any[]> {
  const inicio = agora();
  const primeira = await montar(true).order('id').range(0, LOTE_LEITURA - 1);
  if (primeira.error) throw erroDaResposta(primeira);
  const linhas: any[] = [...(primeira.data ?? [])];
  const total = typeof primeira.count === 'number' ? primeira.count : linhas.length;
  const tamanho = Math.max(1, linhas.length);
  const inicios: number[] = [];
  for (let de = linhas.length; de < total && linhas.length > 0; de += tamanho) inicios.push(de);
  let paginas = 1;
  for (let i = 0; i < inicios.length; i += PARALELO) {
    const lote = await Promise.all(inicios.slice(i, i + PARALELO).map(async de => {
      const r = await montar(false).order('id').range(de, de + tamanho - 1);
      if (r.error) throw erroDaResposta(r);
      return r.data ?? [];
    }));
    paginas += lote.length;
    for (const l of lote) linhas.push(...l);
  }
  registrar({ rotulo, inicio, ms: agora() - inicio, paginas, linhas: linhas.length });
  return linhas;
}

function consultasDoMes(criterio: CriterioPeriodo, mes: string, colunas: string) {
  const campo = `dados->>${CAMPO_DO_CRITERIO[criterio]}`;
  const base = (contar: boolean) => (supabase.from('movimentos') as any).select(colunas, contar ? { count: 'exact' } : undefined);
  return [
    [`${criterio} ${mes}`, (c: boolean) => criterio === 'competencia' ? base(c).eq(campo, mes) : base(c).gte(campo, `${mes}-01`).lt(campo, `${proximoMes(mes)}-01`)],
    [`${criterio} ${mes} (campo nulo)`, (c: boolean) => base(c).is(campo, null)],
    [`${criterio} ${mes} (campo vazio)`, (c: boolean) => base(c).eq(campo, '')],
  ] as [string, (c: boolean) => any][];
}

/** Em aberto (sem data de pagamento) com VENCIMENTO no mês: entra na carga do mês, em qualquer critério, para o Relatórios
 *  "Em aberto" (a data do relatório é o vencimento). A consulta já vem restrita ao vencimento do mês. */
function consultasEmAbertoDoMes(mes: string, colunas: string): [string, (c: boolean) => any][] {
  const base = (contar: boolean) => (supabase.from('movimentos') as any).select(colunas, contar ? { count: 'exact' } : undefined);
  const venc = 'dados->>dataVencimento';
  const noMes = (q: any) => q.gte(venc, `${mes}-01`).lt(venc, `${proximoMes(mes)}-01`);
  return [
    [`em aberto ${mes} (vencimento)`, (c: boolean) => noMes(base(c).eq('dados->>dataPagamento', ''))],
    [`em aberto ${mes} (vencimento, campo nulo)`, (c: boolean) => noMes(base(c).is('dados->>dataPagamento', null))],
  ];
}
const emAbertoComVencimentoNoMes = (m: any, mes: string) => !lancamentoExecutado(m) && !foraDosTotais(m) && String(m?.dataVencimento ?? '').slice(0, 7) === mes;

async function buscarMovimentosDoMes(criterio: CriterioPeriodo, mes: string): Promise<Movimento[]> {
  // Competência não traz em aberto por vencimento: só pagamento e lançamento fazem a consulta extra.
  const consultas = [...consultasDoMes(criterio, mes, 'id, dados'), ...(criterio !== 'competencia' ? consultasEmAbertoDoMes(mes, 'id, dados') : [])];
  const partes = await Promise.all(consultas.map(([rotulo, montar]) => lerPaginas(montar, `lançamentos ${rotulo}`)));
  const porId = new Map<string, Movimento>();
  for (const linha of partes.flat()) porId.set(String(linha.id), { ...linha.dados, id: String(linha.id) });
  return [...porId.values()].filter(m => mesDoMovimento(m, criterio) === mes || (criterio !== 'competencia' && emAbertoComVencimentoNoMes(m, mes)));
}

/** Colunas do Fechamento: as do resumo mais descrição, forma de pagamento e vínculo do extrato. */
// entraResumoFechamento (JSON, não texto): flag "Entra no resumo do fechamento?" (guia Resumo saldos).
const COLUNAS_FECHAMENTO = `${COLUNAS_RESUMO}, item:dados->>item, descricao:dados->>descricao, vinculadoA:dados->>vinculadoA, formaPagamento:dados->>formaPagamento, entraResumoFechamento:dados->entraResumoFechamento, descricaoResumoFechamento:dados->>descricaoResumoFechamento`;
const cacheCompetenciaLeve = new Map<string, Promise<any[]>>();
/** Lançamentos de uma competência só com as colunas do Fechamento (leitura leve, lotes em paralelo), em cache na
 *  sessão. Só leitura. */
export function buscarCompetenciaLeve(mes: string, recarregar = false): Promise<any[]> {
  if (recarregar) cacheCompetenciaLeve.delete(mes);
  let p = cacheCompetenciaLeve.get(mes);
  if (!p) {
    p = comTentativas(async () => {
      const partes = await Promise.all(consultasDoMes('competencia', mes, COLUNAS_FECHAMENTO).map(([rotulo, montar]) => lerPaginas(montar, `fechamento ${rotulo}`)));
      const porId = new Map<string, any>();
      for (const linha of partes.flat()) porId.set(String(linha.id), { ...linha, id: String(linha.id) });
      return [...porId.values()].filter(m => mesDoMovimento(m, 'competencia') === mes);
    });
    cacheCompetenciaLeve.set(mes, p);
    p.catch(() => cacheCompetenciaLeve.delete(mes));
  }
  return p;
}

/** Mesmo valor de INICIO_AUTOMATICO (src/lib/fechamento-resumo.ts). */
const INICIO_RESUMO_SALDOS = '2026-11';
const cacheAnteriores = new Map<string, Promise<Record<string, any[]>>>();
/** Competências de janeiro até o mês anterior ao `mes` (mesmo ano) — e, se for antes, desde 11/2026 (início da linha
 *  automática RET.SÓCIO do Resumo saldos) —, só com as colunas do Fechamento, agrupadas por competência (comparativo
 *  mensal e Resumo saldos). Em cache na sessão. Só leitura. */
export function buscarCompetenciasAnteriores(mes: string, recarregar = false): Promise<Record<string, any[]>> {
  if (recarregar) cacheAnteriores.delete(mes);
  let p = cacheAnteriores.get(mes);
  if (!p) {
    const inicioAno = `${mes.slice(0, 4)}-01`;
    const inicio = INICIO_RESUMO_SALDOS < inicioAno ? INICIO_RESUMO_SALDOS : inicioAno;
    p = mes <= inicio ? Promise.resolve({}) : comTentativas(async () => {
      const campo = 'dados->>competencia';
      const base = (c: boolean) => (supabase.from('movimentos') as any).select(COLUNAS_FECHAMENTO, c ? { count: 'exact' } : undefined);
      const partes = await Promise.all([
        lerPaginas(c => base(c).gte(campo, inicio).lt(campo, mes), `fechamento ${inicio} a ${mes} (anteriores)`),
        lerPaginas(c => base(c).is(campo, null), 'fechamento anteriores (campo nulo)'),
        lerPaginas(c => base(c).eq(campo, ''), 'fechamento anteriores (campo vazio)'),
      ]);
      const porMes: Record<string, any[]> = {};
      const vistos = new Set<string>();
      for (const linha of partes.flat()) {
        const id = String(linha.id); if (vistos.has(id)) continue; vistos.add(id);
        const m = mesDoMovimento(linha, 'competencia');
        if (m >= inicio && m < mes) (porMes[m] ??= []).push({ ...linha, id });
      }
      return porMes;
    });
    cacheAnteriores.set(mes, p);
    p.catch(() => cacheAnteriores.delete(mes));
  }
  return p;
}

/** Lançamentos de UM dia (lista do dia no Calendário/Comparativo), com filtro no servidor. */
export async function buscarMovimentosDoDia(dia: string, referencia: DataReferencia): Promise<Movimento[]> {
  const campo = referencia === 'lancamento' ? 'dados->>dataLancamento' : 'dados->>dataPagamento';
  const reserva = referencia === 'lancamento' ? 'dados->>dataPagamento' : 'dados->>dataVencimento';
  const base = (c: boolean) => (supabase.from('movimentos') as any).select('id, dados', c ? { count: 'exact' } : undefined);
  const partes = await Promise.all([
    lerPaginas(c => base(c).gte(campo, dia).lt(campo, `${dia}T99`), `dia ${dia} (${referencia})`),
    // Sem a data principal: a regra usa a data seguinte (ex.: sem pagamento → vencimento).
    lerPaginas(c => base(c).is(campo, null).gte(reserva, dia).lt(reserva, `${dia}T99`), `dia ${dia} (sem ${referencia})`),
    lerPaginas(c => base(c).eq(campo, '').gte(reserva, dia).lt(reserva, `${dia}T99`), `dia ${dia} (${referencia} vazio)`),
  ]);
  const porId = new Map<string, Movimento>();
  for (const linha of partes.flat()) porId.set(String(linha.id), { ...linha.dados, id: String(linha.id) });
  return [...porId.values()].filter(m => dataDeReferencia(m, referencia) === dia);
}

// Resumo do mês: função do banco resumo_mes_movimentos (uma chamada, poucas linhas). Sem ela, lê só as colunas
// mínimas do mês (lotes grandes em paralelo) e resume aqui, com a mesma regra.
export let resumoPeloBanco: boolean | null = null;
async function buscarResumoMes(criterio: CriterioPeriodo, referencia: DataReferencia, mes: string): Promise<ResumoMes> {
  if (resumoPeloBanco !== false) {
    const inicio = agora();
    const r = await (supabase as any).rpc('resumo_mes_movimentos', { _mes: mes, _criterio: criterio, _referencia: referencia });
    if (!r?.error && r?.data) {
      resumoPeloBanco = true;
      const resumo = resumoDoSql(r.data, mes, criterio, referencia);
      registrar({ rotulo: `resumo ${criterio}/${referencia} ${mes} (função do banco)`, inicio, ms: agora() - inicio, paginas: 1, linhas: resumo.dias.length + resumo.classes.length + resumo.candidatos.length + resumo.abertas.length });
      return resumo;
    }
    // Só cai no cálculo de reserva (pesado) se a função NÃO existir no banco. Tempo esgotado, rede ou 500: erro
    // (com novas tentativas); antes, qualquer falha passava a usar a reserva pelo resto da sessão.
    if (r?.error && !funcaoAusente(r.error, r.status)) throw erroDaResposta(r);
    resumoPeloBanco = false;
  }
  const partes = await Promise.all(consultasDoMes(criterio, mes, COLUNAS_RESUMO).map(([rotulo, montar]) => lerPaginas(montar, `resumo ${rotulo} (colunas mínimas)`)));
  const porId = new Map<string, any>();
  for (const linha of partes.flat()) porId.set(String(linha.id), linha);
  return resumirMes([...porId.values()], mes, criterio, referencia);
}

// Resumo de todo o histórico por conta e dia. Usa a função do banco resumo_saldos_movimentos (uma chamada);
// se ela ainda não existir, lê só as colunas necessárias em páginas e resume aqui (em segundo plano).
let agregadosPeloBanco = false;
async function buscarAgregados(): Promise<Agregado[]> {
  const rpc = await (supabase as any).rpc('resumo_saldos_movimentos');
  if (!rpc?.error && Array.isArray(rpc?.data)) { agregadosPeloBanco = true; return rpc.data.map(agregadoDaLinhaSql); }
  // Reserva (ler o histórico inteiro em páginas) só quando a função não existe; outras falhas são erro.
  if (rpc?.error && !funcaoAusente(rpc.error, rpc.status)) throw erroDaResposta(rpc);
  agregadosPeloBanco = false;
  const colunas = 'id, banco:dados->>banco, empresaNome:dados->>empresaNome, empresa:dados->>empresa, filial:dados->>filial, classificacao:dados->>classificacao, valor:dados->>valor, dataPagamento:dados->>dataPagamento, dataVencimento:dados->>dataVencimento, dataLancamento:dados->>dataLancamento, status:dados->>status, origem:dados->>origem';
  const { count, error } = await (supabase.from('movimentos') as any).select('id', { count: 'exact', head: true });
  if (error) throw error;
  const paginas = Math.ceil((count ?? 0) / TAMANHO_PAGINA);
  let total: Agregado[] = [];
  const PARALELO = 4;
  for (let p = 0; p < paginas; p += PARALELO) {
    const lote = await Promise.all(Array.from({ length: Math.min(PARALELO, paginas - p) }, async (_, i) => {
      const de = (p + i) * TAMANHO_PAGINA;
      const { data, error: e } = await (supabase.from('movimentos') as any).select(colunas).order('id').range(de, de + TAMANHO_PAGINA - 1);
      if (e) throw e;
      return agregar((data ?? []).map((r: any) => ({ ...r, valor: Number(r.valor) || 0 })));
    }));
    total = juntarAgregados(total, ...lote);
  }
  return total;
}

const emAndamento = new Map<string, Promise<void>>();
const fixados = new Map<string, number>();
let ordemUso: string[] = [];
let promessaAgregados: Promise<void> | null = null;
let atualizacaoAgendada: ReturnType<typeof setTimeout> | null = null;

function criterioAtual(s: { modoCompetencia: boolean; dataReferencia: DataReferencia }): CriterioPeriodo {
  return s.modoCompetencia ? 'competencia' : s.dataReferencia;
}
function chaveAtual(s: { modoCompetencia: boolean; dataReferencia: DataReferencia; mesAno: string }): string {
  return chavePeriodo(criterioAtual(s), s.mesAno);
}
function separarChave(chave: string): [CriterioPeriodo, string] {
  const i = chave.indexOf(':');
  return [chave.slice(0, i) as CriterioPeriodo, chave.slice(i + 1)];
}

// Descarta os meses mais antigos além do limite (nunca o do topo nem os fixados por uma tela aberta).
function descartarExcesso(cache: Record<string, unknown>, chaveNova: string, prefixo: string) {
  const s = useStore.getState();
  const topo = chaveAtual(s);
  const guardados = ordemUso.filter(k => cache[k] && (prefixo ? k.startsWith(prefixo) : !k.startsWith('resumo:') && !k.startsWith('cargas:')));
  let excesso = guardados.length - LIMITE_MESES_EM_CACHE;
  for (const k of guardados) {
    if (excesso <= 0) break;
    if (k === topo || k === chaveNova || (fixados.get(k) ?? 0) > 0) continue;
    delete cache[k];
    ordemUso = ordemUso.filter(x => x !== k);
    excesso--;
  }
}

function avisarErro(acao: string) {
  return ({ error }: { error: any }) => {
    if (!error) return;
    console.error(error);
    // Competência fechada (trigger do banco): mostra o motivo em vez da mensagem genérica.
    toast.error(mensagemMesFechado(error) ?? `Não foi possível salvar ${acao}.`);
  };
}

function enriquecerBancos(bancos: ContaBancaria[]): ContaBancaria[] {
  return (bancos ?? []).map((b: ContaBancaria) => {
    // Valores gravados na conta (cadastro/edição pelo admin) têm prioridade sobre os mapas do código.
    const filial = b.tipo === 'caixa' ? b.filial : (b.filial || filialDaConta(b.nome) || (() => {
      const conta = b.nome?.match(/\d{3,8}-\d/)?.[0];
      return conta ? `Filial - ${detectarFilial(conta)[0]}` : b.filial;
    })());
    return {
    ...b,
    saldoAtual: Number.isFinite(b.saldoAtual) ? b.saldoAtual : (b.saldoInicial ?? 0),
    filial,
    empresaNome: b.empresaNome || empresaDaConta(b.nome) || empresaDoContexto(filial, b.nome),
    depositos: Number.isFinite(b.depositos) ? b.depositos : 0,
    };
  });
}

function deduplicarBancos(bancos: ContaBancaria[]): ContaBancaria[] {
  const mapa = new Map<string, ContaBancaria>();
  for (const banco of bancos ?? []) {
    if (banco.tipo === 'caixa' && !banco.empresaNome) continue;
    const numero = banco.nome?.match(/\d{3,8}-\d/)?.[0];
    const empresa = banco.empresaNome ?? '';
    const chave = numero ? `conta:${numero}` : `nome:${empresa}:${String(banco.nome ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()}`;
    const anterior = mapa.get(chave);
    if (!anterior || String(banco.nome ?? '').includes('Ã') === false) mapa.set(chave, { ...anterior, ...banco });
  }
  return [...mapa.values()];
}

export const useStore = create<AppState>((set, get) => ({
  empresas: [],
  bancos: [],
  planoDespesas: [],
  tiposDespesaLembrados: {},
  planoReceitas: [],
  centrosCusto: [],
  formasPagamento: [],
  movimentos: [],
  periodos: {},
  escritasProprias: 0,
  resumos: {},
  ultimaCargaEm: null,
  cargas: {},
  agregados: null,
  agregadosErro: null,
  cargaErro: null,
  emUso: [],
  atividades: [],
  loaded: false,
  empresaSelecionada: 'Todas',
  filialSelecionada: 'Todas',
  bancoSelecionado: 'Todos',
  mesAno: mesAtual(), // sempre o mês atual ao abrir (não é guardado entre sessões)
  modoCompetencia: true, // o app abre em Competência; o único botão Caixa/Competência é o da barra do topo
  setModoCompetencia: (v) => set({ modoCompetencia: v }),
  dataReferencia: 'pagamento',
  setDataReferencia: (v) => set({ dataReferencia: v }),
  modoLocal: false,
  setEmpresa: (e) => set({ empresaSelecionada: e, bancoSelecionado: 'Todos', filialSelecionada: 'Todas' }),
  setFilial: (f) => set({ filialSelecionada: f }),
  setBanco: (b) => set({ bancoSelecionado: b }),
  // Trocar de mês não baixa lançamentos: cada tela pede o que precisa (resumo do mês ou a lista), com cache.
  setMesAno: (m) => set({ mesAno: m }),
  carregarResumo: async (criterio, referencia, mes) => {
    const chave = chaveResumo(criterio, referencia, mes);
    ordemUso = [...ordemUso.filter(k => k !== chave), chave];
    const atual = get().resumos[chave];
    if (atual?.status === 'ok') return;
    const pendente = emAndamento.get(chave);
    if (pendente) return pendente;
    const tarefa = (async () => {
      set({ resumos: { ...get().resumos, [chave]: { status: 'carregando', resumo: atual?.resumo } } });
      try {
        const resumo = await comTentativas(() => buscarResumoMes(criterio, referencia, mes));
        const resumos = { ...get().resumos, [chave]: { status: 'ok' as const, resumo } };
        descartarExcesso(resumos, chave, 'resumo:');
        set({ resumos, ultimaCargaEm: Date.now() });
      } catch (e: any) {
        console.error('Falha ao resumir o mês', chave, e);
        set({ resumos: { ...get().resumos, [chave]: { status: 'erro', erro: mensagemDeCarga(`o resumo de ${mes.split('-').reverse().join('/')}`, e), motivo: classificarErro(e).motivo } } });
      } finally { emAndamento.delete(chave); }
    })();
    emAndamento.set(chave, tarefa);
    return tarefa;
  },
  // Cargas extras dos totais do mês: as cinco em paralelo, uma vez por mês (reaproveitadas por todas as telas e
  // componentes que pedem o mesmo mês). Falha em alguma: vale lista vazia e o mês sai do cache (tenta de novo depois).
  carregarCargas: async (mes) => {
    const chave = chaveCargas(mes);
    ordemUso = [...ordemUso.filter(k => k !== chave), chave];
    const atual = get().cargas[chave];
    if (atual?.status === 'ok' && !atual.falhou) return;
    const pendente = emAndamento.get(chave);
    if (pendente) return pendente;
    const tarefa = (async () => {
      set({ cargas: { ...get().cargas, [chave]: { status: 'carregando', cargas: get().cargas[chave]?.cargas } } });
      try {
        const { carregarCargasDoMes } = await import('./cargas-mes');
        const { cargas, falhou } = await carregarCargasDoMes(mes);
        const todas = { ...get().cargas, [chave]: { status: 'ok' as const, cargas, ...(falhou ? { falhou } : {}) } };
        descartarExcesso(todas, chave, 'cargas:');
        set({ cargas: todas });
      } finally { emAndamento.delete(chave); }
    })();
    emAndamento.set(chave, tarefa);
    return tarefa;
  },
  // Carrega um mês (uma vez; trocar de aba não refaz a consulta). Guarda no máximo LIMITE_MESES_EM_CACHE meses,
  // sem descartar o mês do topo nem os que uma tela aberta estiver usando.
  carregarPeriodo: async (criterio, mes) => {
    const chave = chavePeriodo(criterio, mes);
    ordemUso = [...ordemUso.filter(k => k !== chave), chave];
    const atual = get().periodos[chave];
    if (atual?.status === 'ok') { if (chave === chaveAtual(get())) set({ movimentos: atual.movimentos }); return; }
    const pendente = emAndamento.get(chave);
    if (pendente) return pendente;
    const tarefa = (async () => {
      set({ periodos: { ...get().periodos, [chave]: { status: 'carregando', movimentos: atual?.movimentos ?? [] } } });
      medirInicio(`carregar ${chave}`);
      try {
        const movimentos = await comTentativas(() => buscarMovimentosDoMes(criterio, mes));
        const periodos = { ...get().periodos, [chave]: { status: 'ok' as const, movimentos } };
        descartarExcesso(periodos, chave, '');
        const topo = chaveAtual(get());
        set({ periodos, ...(chave === topo ? { movimentos } : {}) });
      } catch (e: any) {
        console.error('Falha ao carregar o período', chave, e);
        set({ periodos: { ...get().periodos, [chave]: { status: 'erro', movimentos: [], erro: mensagemDeCarga(`os lançamentos de ${mes.split('-').reverse().join('/')}`, e), motivo: classificarErro(e).motivo } } });
      } finally {
        emAndamento.delete(chave);
        medirFim(`carregar ${chave}`);
      }
    })();
    emAndamento.set(chave, tarefa);
    return tarefa;
  },
  fixarPeriodos: (chaves) => {
    for (const k of chaves) fixados.set(k, (fixados.get(k) ?? 0) + 1);
    const publicar = () => { const emUso = [...fixados.keys()].sort(); if (emUso.join('|') !== get().emUso.join('|')) set({ emUso }); };
    publicar();
    return () => { for (const k of chaves) { const n = (fixados.get(k) ?? 1) - 1; if (n > 0) fixados.set(k, n); else fixados.delete(k); } publicar(); };
  },
  carregarAgregados: async (forcar = false) => {
    if (promessaAgregados && !forcar) return promessaAgregados;
    const tarefa = (async () => {
      medirInicio('saldos anteriores (agregados)');
      try { set({ agregados: await comTentativas(buscarAgregados), agregadosErro: null }); }
      catch (e: any) { console.error('Falha ao resumir os saldos', e); set({ agregadosErro: mensagemDeCarga('os saldos anteriores', e) }); }
      finally { medirFim('saldos anteriores (agregados)'); }
    })();
    promessaAgregados = tarefa;
    return tarefa;
  },
  aguardarSaldosAnteriores: async () => { await (promessaAgregados ?? get().carregarAgregados()); },
  limparCachePeriodos: () => {
    emAndamento.clear(); fixados.clear(); ordemUso = []; promessaAgregados = null; resumoPeloBanco = null;
    if (atualizacaoAgendada) clearTimeout(atualizacaoAgendada);
    atualizacaoAgendada = null;
    set({ periodos: {}, resumos: {}, cargas: {}, movimentos: [], agregados: null, agregadosErro: null });
  },
  // Botão "Recarregar dados": refaz só o período do topo e o resumo de saldos (não baixa o histórico).
  recarregarMovimentos: async () => {
    const { mesAno } = get();
    const criterio = criterioAtual(get());
    get().limparCachePeriodos();
    await Promise.all([get().carregarPeriodo(criterio, mesAno), get().carregarAgregados(true)]);
  },
  atualizarSemApagar: async () => {
    const { mesAno } = get();
    const criterio = criterioAtual(get());
    const chave = chavePeriodo(criterio, mesAno);
    const p = get().periodos[chave];
    // Marca o período como "carregando" sem tirar os lançamentos: carregarPeriodo busca de novo e troca quando chegar.
    if (p?.status === 'ok') set({ periodos: { ...get().periodos, [chave]: { ...p, status: 'carregando' } } });
    await Promise.all([get().carregarPeriodo(criterio, mesAno), get().carregarAgregados(true)]);
  },
  loadSeedData: async () => {
    try {
      medirInicio('carga inicial');
      // Não baixa os lançamentos: só catálogos, contas e atividades (pequenos) e, abaixo, o mês do topo.
      // Só precisa saber se a tabela está vazia (primeira abertura): uma linha basta (antes: contagem exata da tabela
      // inteira a cada abertura do app).
      const contar = async () => {
        const { data, error } = await (supabase.from('movimentos') as any).select('id').limit(1);
        return error ? -1 : (data ?? []).length;
      };
      set({ cargaErro: null });
      // E-mail de quem grava (conciliação automática das contas fora da conciliação): sem esperar a carga.
      supabase.auth.getUser().then(({ data: { user } }) => definirEmailDaGravacao(user?.email)).catch(() => {});
      let [catalogos, bancosRows, atvRows, totalMovimentos] = await Promise.all([
        comTentativas(() => lerTudo('catalogos', 'posicao')), comTentativas(() => lerTudo('bancos', 'id')), comTentativas(() => lerTudo('atividades', 'created_at')), contar(),
      ]);
      if (totalMovimentos === 0) {
        // Primeira abertura: o administrador importa os dados iniciais para o banco.
        const { data: { user } } = await supabase.auth.getUser();
        const { data: admin } = user ? await supabase.rpc('has_role', { _user_id: user.id, _role: 'admin' }) : { data: false };
        if (admin) {
          await importarDadosIniciais();
          [catalogos, bancosRows, atvRows] = await Promise.all([
            lerTudo('catalogos', 'posicao'), lerTudo('bancos', 'id'), lerTudo('atividades', 'created_at'),
          ]);
        }
      }
      const doTipo = (t: string) => catalogos.filter(c => c.tipo === t).map(c => c.dados);
      planosExtras = doTipo('plano_personalizado');
      definirFiliaisExtras(doTipo('filiais_extras').reduce((acc: Record<string, string[]>, item: Record<string, string[]>) => {
        for (const [g, fs] of Object.entries(item ?? {})) acc[g] = [...new Set([...(acc[g] ?? []), ...(fs ?? [])])];
        return acc;
      }, {}));
      definirFiliaisRemovidas(doTipo('filiais_removidas').reduce((acc: Record<string, string[]>, item: Record<string, string[]>) => {
        for (const [g, fs] of Object.entries(item ?? {})) acc[g] = [...new Set([...(acc[g] ?? []), ...(fs ?? [])])];
        return acc;
      }, {}));
      const bancos = deduplicarBancos(enriquecerBancos(bancosRows.map(r => ({ ...r.dados, id: r.id }))));
      const atividades = atvRows.map(r => r.dados).reverse() as Atividade[];
      const empresasCadastradas = doTipo('empresas');
      definirCadastroEmpresas(empresasCadastradas); // cache de razaoSocialDaEmpresa (só lê razaoSocial; o nome não muda)
      set({
        empresas: empresasCadastradas,
        bancos,
        planoDespesas: corrigirPlanos([...doTipo('plano_despesas'), ...planosPersonalizados()]),
        tiposDespesaLembrados: escolhasDoCatalogo(catalogos.filter(c => c.tipo === TIPO_CATALOGO_TIPO_DESPESA)),
        // Corrige na tela textos ainda gravados com codificação quebrada e o grupo 1.1 sem nome.
        planoReceitas: doTipo('plano_receitas').map((p: PlanoContas) => ({
          ...p,
          nome: corrigirCodificacao(p.nome),
          categoria: NOME_GRUPO_RECEITA[p.codigoCategoria] || corrigirCodificacao(p.categoria) || '',
        })),
        centrosCusto: doTipo('centros_custo'),
        formasPagamento: doTipo('formas_pagamento'),
        atividades,
        modoLocal: false,
      });
      set({ loaded: true });
      medirFim('carga inicial');
      // Saldos anteriores (para o saldo de abertura do Calendário) em segundo plano: não atrasa a primeira tela.
      get().carregarAgregados();
    } catch (e) {
      console.error('Falha ao carregar dados:', e);
      set({ loaded: true, cargaErro: mensagemDeCarga('os cadastros (empresas, contas e planos)', e) });
    }
  },
  clearData: () => {
    get().limparCachePeriodos();
    set({ movimentos: [], atividades: [], loaded: false });
  },
  addMovimentos: (movs0, origem) => {
    const movs = comConciliacaoAutomatica(movs0, get().bancos, origem);
    aplicarNoCache(movs, [], true);
    supabase.from('movimentos').insert(movs.map(m => ({ id: String(m.id), dados: m as any }))).then(r => {
      avisarErro('os movimentos')(r);
      // Novo lançamento "Ficha Sócio": o crédito na ficha do sócio é criado depois que o banco confirma.
      if (!r.error) for (const m of movs) if (tocaFichaSocio(null, m)) void acompanharFichaSocio(String(m.id));
    });
  },
  // Grava um lote e só atualiza a tela depois que o banco confirmar. Ids repetidos são ignorados,
  // então repetir um lote (ex.: depois de uma falha de rede) não duplica lançamentos.
  gravarMovimentosLote: async (movs0, origem) => {
    if (!movs0.length) return;
    const movs = comConciliacaoAutomatica(movs0, get().bancos, origem);
    const { error } = await supabase.from('movimentos').upsert(
      movs.map(m => ({ id: String(m.id), dados: m as any })),
      { onConflict: 'id', ignoreDuplicates: true }
    );
    if (error) throw error;
    // Atualiza só os meses em memória que recebem esses lançamentos e o resumo de saldos (não recarrega o histórico).
    aplicarNoCache(movs, [], true);
  },
  gravarExtrato: async (movs) => {
    const gravados: Movimento[] = [];
    const duplicadas: import('./extrato-duplicadas').LinhaDuplicada[] = [];
    if (!movs.length) return { gravados, duplicadas };
    const { gravarLinhasExtrato, LIMITE_LINHAS_EXTRATO } = await import('./extrato-gravacao.functions');
    try {
      for (let i = 0; i < movs.length; i += LIMITE_LINHAS_EXTRATO) {
        const parte = movs.slice(i, i + LIMITE_LINHAS_EXTRATO);
        const r = await gravarLinhasExtrato({ data: { linhas: parte } });
        const ok = new Set(r.gravadas);
        gravados.push(...parte.filter(m => ok.has(String(m.id))));
        duplicadas.push(...r.duplicadas);
      }
    } finally {
      // Mesmo com falha no meio, o que já foi gravado entra na tela; o mês e a conta não ficam com cache velho.
      if (gravados.length) { aplicarNoCache(gravados, [], true); limparCacheSaldoConta(); }
    }
    return { gravados, duplicadas };
  },
  updateMovimento: (id, updates, base) => {
    // Classificação escolhida: a marca "a classificar" sai.
    updates = atualizacaoComClassificacao(updates as any) as any;
    const anterior = acharNoCache(id) ?? (base && String(base.id) === String(id) ? base : undefined);
    // Correção de plano num lançamento IXC: o plano deixa de estar a revisar (a escolha do fornecedor é gravada abaixo).
    if (anterior && (updates as any).planoContas !== undefined && (updates as any).planoContas !== (anterior as any).planoContas && (anterior as any).ixc?.acesso) {
      updates = { ...updates, planoAConferir: false, origemPlano: 'escolhido pelo analista' } as Partial<Movimento>;
    }
    // Data de pagamento alterada em lançamento conciliado: desfaz a conciliação (e devolve o extrato aos pendentes).
    const desfazer = anterior ? desfazerPorNovaData(anterior as any, updates as any, doGrupoNoCache(anterior)) : null;
    if (desfazer) {
      updates = { ...updates, ...desfazer.interno } as Partial<Movimento>;
      for (const o of desfazer.outros) get().updateMovimento(o.id, o.campos as any);
      desfazerVinculosForaDoCache(id, desfazer.outros.map(o => o.id));
      toast.warning(desfazer.aviso, { duration: 12000 });
    }
    const mov = anterior ? comConciliacaoAutomatica([{ ...anterior, ...updates }], get().bancos)[0] : undefined;
    if (mov) aplicarNoCache([mov]);
    // Correção de plano num lançamento IXC: vira escolha salva do FORNECEDOR (acesso + favorecido). O de-para dos
    // planos não muda: ele só muda pela tela de de-para.
    const ixc = (anterior as any)?.ixc;
    const planoNovo = (updates as any).planoContas;
    if (anterior && planoNovo !== undefined && planoNovo !== (anterior as any).planoContas && ixc?.acesso && ixc?.favorecido) {
      const classificacao = String((updates as any).classificacao ?? (anterior as any).classificacao ?? '');
      void import('./ixc-sincronizacao.functions')
        .then(m => m.salvarEscolhaFornecedorIxc({ data: { acesso: ixc.acesso, favorecido: String(ixc.favorecido), plano: { classificacao, planoContas: String(planoNovo) } } }))
        .catch((err: unknown) => toast.error(err instanceof Error ? err.message : 'Não foi possível salvar a escolha do fornecedor.'));
    }
    if (mov) supabase.from('movimentos').update({ dados: mov as any, updated_at: new Date().toISOString() }).eq('id', String(id)).then(r => {
      avisarErro('o movimento')(r);
      // É ou era "Ficha Sócio": o crédito na ficha acompanha (banco, valor, competência, sócio).
      if (!r.error && tocaFichaSocio(anterior, mov)) void acompanharFichaSocio(String(id));
    });
  },
  updateBanco: (id, updates) => {
    const bancos = get().bancos.map(b => b.id === id ? { ...b, ...updates } : b);
    set({ bancos });
    const banco = bancos.find(b => b.id === id);
    if (banco) supabase.from('bancos').update({ dados: banco as any, updated_at: new Date().toISOString() }).eq('id', id).then(avisarErro('a conta'));
  },
  // Atualizam só a tela, depois que uma função do servidor já gravou no banco.
  aplicarConta: (conta) => {
    const [enriquecida] = enriquecerBancos([conta]);
    const existe = get().bancos.some(b => b.id === conta.id);
    set({ bancos: existe ? get().bancos.map(b => b.id === conta.id ? enriquecida : b) : [...get().bancos, enriquecida] });
  },
  removerContaLocal: (id) => set({ bancos: get().bancos.filter(b => b.id !== id) }),
  removerMovimentosLocal: (ids) => aplicarNoCache([], ids),
  aplicarMovimentos: (movs) => aplicarNoCache(movs),
  aplicarTempoReal: (salvar, remover) => aplicarNoCache(salvar, remover, true, 'tempoReal'),
  addAtividade: (a) => {
    const nova = { ...a, id: generateId() } as Atividade;
    set({ atividades: [nova, ...get().atividades] });
    supabase.from('atividades').insert({ id: String(nova.id), dados: nova as any }).then(avisarErro('a atividade'));
  },
  // Grava pela função de servidor (o analista não escreve no catálogo). Se falhar, só a lembrança volta ao que era: o tipo
  // já salvo no lançamento não muda, e o aviso aparece na tela.
  lembrarTipoDespesa: (item, plano, tipo) => {
    const fornecedor = fornecedorDoTipo(item);
    if (!fornecedor || !plano.trim()) return;
    const chave = chaveTipoDespesa(fornecedor, plano);
    const anterior = get().tiposDespesaLembrados[chave];
    const aplicar = (valor: TipoDespesa | undefined) => {
      const { [chave]: _antigo, ...resto } = get().tiposDespesaLembrados;
      set({ tiposDespesaLembrados: valor ? { ...resto, [chave]: valor } : resto });
    };
    aplicar(tipo);
    void import('./tipo-despesa.functions')
      .then(m => m.salvarLembrancaTipoDespesa({ data: { tipo: TIPO_CATALOGO_TIPO_DESPESA, chave, valor: tipo } }))
      .catch((e: unknown) => {
        aplicar(anterior);
        toast.warning(`Tipo salvo neste lançamento, mas não foi possível lembrá-lo para o próximo lançamento deste fornecedor e plano${e instanceof Error && e.message ? ` (${e.message})` : ''}.`, { duration: 10000 });
      });
  },
  adicionarPlano: async (plano) => {
    const { error } = await supabase.from('catalogos').insert({ tipo: 'plano_personalizado', posicao: Date.now() % 2147483647, dados: plano as any });
    if (error) throw error;
    planosExtras = [...planosExtras, plano];
    set({ planoDespesas: [...get().planoDespesas, plano] });
  },
  editarPlano: async (codigo, updates) => {
    const { data, error } = await supabase.from('catalogos').select('id, dados').in('tipo', ['plano_despesas', 'plano_receitas', 'plano_personalizado']).eq('dados->>codigo', codigo);
    if (error) throw error;
    for (const row of data ?? []) {
      const { error: e2 } = await supabase.from('catalogos').update({ dados: { ...(row.dados as any), ...updates } }).eq('id', row.id);
      if (e2) throw e2;
    }
  },
  // Depois que o servidor excluiu a filial: some das listas desta sessão.
  removerFilialLocal: (grupo, filial) => {
    const extras = obterFiliaisExtras();
    definirFiliaisExtras({ ...extras, [grupo]: (extras[grupo] ?? []).filter(f => f !== filial) });
    const removidas = obterFiliaisRemovidas();
    definirFiliaisRemovidas({ ...removidas, [grupo]: [...new Set([...(removidas[grupo] ?? []), filial])] });
  },
  adicionarFilial: async (grupo, filial) => {
    const { error } = await supabase.from('catalogos').insert({ tipo: 'filiais_extras', posicao: 0, dados: { [grupo]: [filial] } as any });
    if (error) throw error;
    const atual = obterFiliaisExtras();
    definirFiliaisExtras({ ...atual, [grupo]: [...new Set([...(atual[grupo] ?? []), filial])] });
  },
}));

// ---------- Atualização local do cache (sem recarregar o histórico) ----------
/** Candidatos da mesma conciliação no cache (vinculados ao lançamento ou do mesmo grupo); a regra fina é da lib. */
function doGrupoNoCache(anterior: Movimento): Movimento[] {
  const id = String(anterior.id); const k = String(anterior.conciliadoCom ?? '');
  const r = new Map<string, Movimento>();
  for (const p of Object.values(useStore.getState().periodos)) for (const m of p.movimentos) {
    if (String((m as any).vinculadoA ?? '') === id || (k && (String(m.id) === k || String(m.conciliadoCom ?? '') === k))) r.set(m.id, m);
  }
  return [...r.values()];
}
/** Vínculos de outro mês (fora do cache): busca no banco e devolve aos pendentes. */
function desfazerVinculosForaDoCache(id: string, jaFeitos: string[]) {
  Promise.resolve((supabase.from('movimentos') as any).select('id, dados').eq('dados->>vinculadoA', String(id))).then(({ data, error }: any) => {
    if (error) return;
    for (const linha of data ?? []) {
      if (jaFeitos.includes(String(linha.id))) continue;
      const e = linha.dados ?? {};
      const dados = { ...e, status: 'pendente', valor: Number(e.valorOriginal ?? e.valor) };
      for (const k of ['vinculadoA', 'conciliadoCom', 'conciliadoPor', 'conciliadoEm', 'mescladoEm', 'valorOriginal']) delete dados[k];
      supabase.from('movimentos').update({ dados, updated_at: new Date().toISOString() }).eq('id', String(linha.id)).then(avisarErro('o movimento'));
    }
  }).catch(() => {});
}

function acharNoCache(id: string): Movimento | undefined {
  for (const p of Object.values(useStore.getState().periodos)) {
    const m = p.movimentos.find(x => x.id === id);
    if (m) return m;
  }
  return undefined;
}

function agendarAtualizacaoAgregados() {
  if (atualizacaoAgendada) clearTimeout(atualizacaoAgendada);
  atualizacaoAgendada = setTimeout(() => { atualizacaoAgendada = null; useStore.getState().carregarAgregados(true); }, 2000);
}

// Gravações desta aba (lançamentos completos alterados e ids removidos), em ordem: telas com lista própria (Contas a
// Pagar) atualizam só essas linhas, sem reler o filtro. Guarda as últimas; quem ficou para trás relê tudo.
export type EscritaPropria = { numero: number; alterados: Movimento[]; removidos: string[] };
const LIMITE_ESCRITAS = 200;
let numeroEscrita = 0;
const escritas: EscritaPropria[] = [];
function registrarEscritaPropria(alterados: Movimento[], removidos: string[]) {
  escritas.push({ numero: ++numeroEscrita, alterados, removidos });
  if (escritas.length > LIMITE_ESCRITAS) escritas.shift();
}
/** Número da última gravação desta aba. */
export const ultimaEscritaPropria = () => numeroEscrita;
/** Gravações desta aba depois de `numero`; null se alguma já saiu do registro (quem pede relê tudo). */
export function escritasPropriasDesde(numero: number): EscritaPropria[] | null {
  if (numero >= numeroEscrita) return [];
  const primeira = escritas[0]?.numero ?? numeroEscrita + 1;
  if (primeira > numero + 1) return null;
  return escritas.filter(e => e.numero > numero);
}

/** Aplica lançamentos novos/alterados e remoções em todos os meses em memória (cada um entra só no mês a que
 *  pertence pelo critério daquele cache) e ajusta o resumo de saldos pela diferença. */
function aplicarNoCache(alterados: Movimento[], removidos: string[] = [], novos = false, origem: 'propria' | 'tempoReal' = 'propria') {
  if (origem === 'propria') registrarEscritaPropria(alterados, removidos);
  const estado = useStore.getState();
  const anteriores = new Map<string, Movimento>();
  let desconhecido = false;
  for (const m of [...alterados.map(x => x.id), ...removidos]) {
    const a = acharNoCache(m);
    if (a) anteriores.set(m, a);
    else if (!novos || removidos.includes(m)) desconhecido = true;
  }
  const fora = new Set([...removidos, ...alterados.map(m => m.id)]);
  const periodos: Record<string, Periodo> = {};
  for (const [chave, p] of Object.entries(estado.periodos)) {
    const [criterio, mes] = separarChave(chave);
    const entram = alterados.filter(m => mesDoMovimento(m, criterio) === mes);
    const mexe = entram.length > 0 || p.movimentos.some(m => fora.has(m.id));
    if (!mexe) { periodos[chave] = p; continue; }
    // Mantém a posição dos que continuam no mês; acrescenta os que entraram.
    const porId = new Map(entram.map(m => [m.id, m]));
    const lista: Movimento[] = [];
    for (const m of p.movimentos) {
      if (porId.has(m.id)) { lista.push(porId.get(m.id)!); porId.delete(m.id); }
      else if (!fora.has(m.id)) lista.push(m);
    }
    periodos[chave] = { ...p, movimentos: [...lista, ...porId.values()] };
  }
  let agregados = estado.agregados;
  if (agregados) {
    const sai = [...anteriores.values()];
    const removidosSet = new Set(removidos);
    // Alteração de lançamento que não estava em memória: sem a versão antiga, não soma a nova (o resumo é refeito).
    const conhecidos = alterados.filter(m => !removidosSet.has(m.id) && (novos || anteriores.has(m.id)));
    agregados = juntarAgregados(agregados, agregar(sai, -1), agregar(conhecidos, 1));
  } else if (promessaAgregados && (alterados.length || removidos.length)) {
    agendarAtualizacaoAgregados(); // o resumo ainda estava sendo calculado: refaz para incluir esta mudança
  }
  const topo = periodos[chaveAtual(estado)];
  // Resumos dos meses tocados ficam desatualizados: saem do cache e a tela aberta pede de novo (uma chamada).
  const mesesTocados = new Set<string>();
  for (const m of [...alterados, ...anteriores.values()]) for (const c of ['pagamento', 'lancamento', 'competencia'] as CriterioPeriodo[]) mesesTocados.add(`${c}:${mesDoMovimento(m, c)}`);
  const resumos = { ...estado.resumos };
  for (const chave of Object.keys(resumos)) {
    const [, criterio, , mes] = chave.split(':');
    if (mesesTocados.has(`${criterio}:${mes}`) || (removidos.length && !anteriores.size)) delete resumos[chave];
  }
  // Cargas extras dos meses tocados (em qualquer critério): saem do cache junto com o resumo.
  const mesesDasCargas = new Set([...mesesTocados].map(x => x.split(':')[1]));
  const cargas = { ...estado.cargas };
  for (const chave of Object.keys(cargas)) if (mesesDasCargas.has(chave.slice('cargas:'.length)) || (removidos.length && !anteriores.size)) delete cargas[chave];
  useStore.setState({ periodos, agregados, resumos, cargas, escritasProprias: estado.escritasProprias + (origem === 'propria' ? 1 : 0), ...(topo ? { movimentos: topo.movimentos } : {}) });
  // Linha alterada/removida que não estava em memória: o resumo pode ter ficado defasado; refaz em segundo plano.
  if ((desconhecido || (novos && agregadosPeloBanco)) && estado.agregados) agendarAtualizacaoAgregados();
}

// Tempo real (src/lib/tempo-real.ts): as mudanças da tabela movimentos entram no cache por aqui.
definirAplicador((salvar, remover) => useStore.getState().aplicarTempoReal(salvar, remover), id => acharNoCache(id));
