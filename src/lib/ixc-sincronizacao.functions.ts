import { createServerFn } from '@tanstack/react-start';
import { CONTEXTO_TIPO_VAZIO, camposHerdadosNovo, contextoParaCriacao } from './tipo-despesa';
import { lerPorChave } from './leitura-por-chave';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { ehContaFicha, SOCIOS as SOCIOS_VALIDOS } from './socios';
import { ACESSOS_IXC, credenciaisDoAcesso, erroSeguro, ErroIxc, listar, listarTudo, mensagemDoErro, secretsDoAcesso, type Buscar, type BuscarIp, type Env } from './ixc';
import { CAMPOS_APAGAR, CAMPOS_ARECEBER, CAMPOS_BAIXA, CAMPOS_CONTA, CAMPOS_FORNECEDOR, CAMPOS_PLANO_ANALITICO, RECURSO, STATUS_APAGAR, STATUS_ARECEBER_RECEBIDO, TIPO_RECEBIMENTO_DINHEIRO, TIPO_TITULO_DINHEIRO } from './ixc-campos';
import {
  CORTE_IXC, periodoLeitura, campoDataDaBaixa, dataDaBaixa, ehTarifaOuTransferencia, type DecisaoDuplicidade, MOTIVO_EXTRATO_PREVALECE, type ModoLeitura, type PeriodoLeitura, dadosDoVinculo, dataIxc, parManualValido, linhaPendente, chaveParIxc, dadosDespesaComExtrato, camposLinhaVinculada, idDeterministico, GRUPOS_DO_ACESSO, GRAVACAO_IXC, MENSAGEM_MODO_TESTE, MENSAGEM_RECEITAS_TESTE, planejarSincronizacao, podeGravar,
  classificacaoDeDespesa, planoDoDePara, TIPO_DE_PARA_PLANO, TIPO_DE_PARA_CONTA, TIPO_ESCOLHA_TITULO, TIPO_ESCOLHA_FORNECEDOR, opcoesContaApp,
  baseDaDescricao, type DecisaoFicha, TIPO_HORIZONTE, horizonteValido, MESES_HORIZONTE_MAX, MESES_HORIZONTE_MIN,
  type AcessoChave, type ContaIxcCadastro, type DeParaPlano, type EntradaPlano, type Leitura, type Operacao, type PlanoSincronizacao, type RegistroApp, type TravasGravacao,
  camposDosRegistros, inicioLeituraReceitas, predicadoReducaoReceitas, mesmoResultadoReduzido, type RegraReceita, REGRAS_RECEITA, TIPO_EXCLUSAO_RECEITA, TIPO_REGRA_RECEITA, termosReceitaValidos,
} from './ixc-sincronizacao';
import { TIPO_INICIO_RECEITA, EMPRESAS_RECEITAS_IXC } from './ixc-receitas-inicio';
import { corrigirPlanos } from './planos-oficiais';
import { previaDeParaPlanos, type ItemPreviaPlano, type LinhaImportada } from './ixc-planos-planilha';
import { previaDeParaContas, type ItemPreviaConta, type LinhaContaImportada } from './ixc-contas-planilha';
import { definirFiliaisExtras, definirFiliaisRemovidas, ehReceita, mesmaEmpresa, sentidoDoLancamento } from './utils';
import { aplicarConciliacaoAutomatica, contasDoCadastroDb } from './conciliacao-automatica';
import { foraDaConciliacao } from './conta-conciliacao';

/** Host do secret da URL (só para mascarar mensagens; nunca vai para o resultado). */
const hostDoSecret = (url: string) => { const m = /^\s*[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(url); const h = m ? m[1]! : url.trim().split('/')[0]!; return h.slice(h.lastIndexOf('@') + 1); };
const dataFiltroBr = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

// Sincronização IXC: simulação (só lê) e gravação (depois da confirmação), só para admin, um acesso por vez e nunca
// duas do mesmo acesso ao mesmo tempo (trava em catalogos). Sem SQL novo: usa movimentos e catalogos como já existem.
// Nunca registra URL, cabeçalhos, usuário ou token do IXC.

const MAX_PAGINAS_SINC = 200;
const TRAVA_VALIDADE_MS = 15 * 60_000;
const acessoValido = z.enum(['ibl', 'mlnet']);
// catalogos.id é uuid: a trava e o vínculo de cada acesso usam um uuid fixo (a chave primária impede a segunda trava).
const UUID_TRAVA: Record<AcessoChave, string> = { ibl: '00000000-0000-4000-8000-00000000a001', mlnet: '00000000-0000-4000-8000-00000000a002' };
const UUID_VINCULO: Record<AcessoChave, string> = { ibl: '00000000-0000-4000-8000-00000000b001', mlnet: '00000000-0000-4000-8000-00000000b002' };
export const idTrava = (a: AcessoChave) => UUID_TRAVA[a];
export const idVinculo = (a: AcessoChave) => UUID_VINCULO[a];

type Db = any;

async function exigirAdmin(context: { supabase: Db; userId: string }) {
  const { data, error } = await context.supabase.rpc('has_role', { _user_id: context.userId, _role: 'admin' });
  if (error || !data) throw new Error('Apenas o administrador pode sincronizar com o IXC.');
}

/** Trava do acesso (linha de id fixo em catalogos): a segunda sincronização simultânea é recusada. Trava esquecida
 *  há mais de 15 min é descartada. */
export const MENSAGEM_TRAVA_OCUPADA = 'Já existe uma sincronização deste acesso em andamento. Aguarde e tente de novo.';

/** Início (ISO) da trava do acesso, se houver uma trava gravada. Mostra desde quando a sincronização está em andamento. */
export async function lerInicioTrava(db: Db, acesso: AcessoChave): Promise<string | null> {
  const { data } = await db.from('catalogos').select('dados').eq('id', idTrava(acesso)).maybeSingle();
  const inicio = String(data?.dados?.inicio ?? '');
  return Number.isFinite(Date.parse(inicio)) ? inicio : null;
}

/** Adquire a trava do acesso e devolve a função que a libera. Trava ocupada e válida: lança MENSAGEM_TRAVA_OCUPADA.
 *  Trava esquecida há mais de 15 min é descartada. `extra` vai junto no registro da trava (ex.: quem iniciou). */
export async function adquirirTrava(db: Db, acesso: AcessoChave, agora = () => Date.now(), extra: Record<string, unknown> = {}): Promise<() => Promise<void>> {
  const criar = () => db.from('catalogos').insert({ id: idTrava(acesso), tipo: 'ixc_trava', posicao: 0, dados: { acesso, ...extra, inicio: new Date(agora()).toISOString() } });
  let { error } = await criar();
  if (error) {
    const { data } = await db.from('catalogos').select('dados').eq('id', idTrava(acesso)).maybeSingle();
    const inicio = Date.parse(String(data?.dados?.inicio ?? ''));
    if (!Number.isFinite(inicio) || agora() - inicio < TRAVA_VALIDADE_MS) throw new Error(MENSAGEM_TRAVA_OCUPADA);
    await db.from('catalogos').delete().eq('id', idTrava(acesso));
    ({ error } = await criar());
    if (error) throw new Error(MENSAGEM_TRAVA_OCUPADA);
  }
  return async () => { await db.from('catalogos').delete().eq('id', idTrava(acesso)); };
}

/** Trava do acesso (linha de id fixo em catalogos): a segunda sincronização simultânea é recusada. Trava esquecida
 *  há mais de 15 min é descartada. */
export async function comTrava<T>(db: Db, acesso: AcessoChave, fn: () => Promise<T>, agora = () => Date.now()): Promise<T> {
  const liberar = await adquirirTrava(db, acesso, agora);
  try { return await fn(); }
  finally { await liberar(); }
}

/** Todas as páginas de uma consulta de movimentos. */
async function lerMovimentos(montar: () => any): Promise<RegistroApp[]> {
  return lerPorChave(montar, () => new Error('Não foi possível ler os lançamentos do app.')) as Promise<RegistroApp[]>;
}

/** Lê o IXC do acesso (só leitura). Cada leitura registra o resultado (e o erro, mascarado como no teste de conexão).
 *  Principais: fn_apagar (decide se dá para cancelar ausentes) e baixas (receitas); a data do filtro tenta DD/MM/AAAA e,
 *  se falhar ou vier vazia, AAAA-MM-DD. Apoio (fornecedor, plano analítico, cadastro de contas): falha não bloqueia; segue sem eles. */
export async function lerIxc(acesso: AcessoChave, env: Env, buscar: Buscar, buscarIp?: BuscarIp, modo: ModoLeitura = 'completa', agora = new Date().toISOString(), comRecebimentos = true, opcoes: { prazoRecebimentosMs?: number } = {}): Promise<Pick<EntradaPlano, 'titulos' | 'titulosCompletos' | 'baixas' | 'baixasCompletas' | 'errosLeitura' | 'leituras' | 'fornecedores' | 'planosIxc' | 'fonteReceitas' | 'contasIxc' | 'modoLeitura' | 'periodo' | 'lidos' | 'lidosPorVencimento' | 'lidosPorPagamento' | 'noPeriodo' | 'filtroDataIxc' | 'corteBaixas' | 'receitasLidas'>> {
  const per: PeriodoLeitura = periodoLeitura(modo, agora);
  const def = ACESSOS_IXC.find(a => a.chave === acesso)!;
  const cred = credenciaisDoAcesso(def, env);
  if (!cred) throw new ErroIxc('Secrets do IXC ausentes para este acesso.');
  const sec = secretsDoAcesso(def, env);
  const token = String(sec.token ?? '').trim();
  const mascarar = { host: hostDoSecret(String(sec.url ?? '')), segredos: [token, token.includes(':') ? token.split(':').slice(1).join(':') : '', String(sec.usuario ?? '').trim()] };
  const corteBaixas = inicioLeituraReceitas(modo, agora);
  const r = { titulos: [] as Record<string, unknown>[], titulosCompletos: false, baixas: [] as Record<string, unknown>[], baixasCompletas: false, errosLeitura: [] as string[], leituras: [] as Leitura[], fornecedores: new Map<string, string>(), planosIxc: new Map<string, string>(), fonteReceitas: null as string | null, contasIxc: new Map<string, ContaIxcCadastro>(), modoLeitura: modo, periodo: per, lidos: 0 as number, lidosPorVencimento: 0, lidosPorPagamento: 0, noPeriodo: 0, filtroDataIxc: false };
  const ler = (recurso: string, p: Parameters<typeof listarTudo>[4]) => listarTudo(buscar, cred.base, cred.autorizacao, recurso, p, MAX_PAGINAS_SINC, undefined, mascarar);
  // Erro mascarado; IP recusado: com o texto original do IXC e o IP de saída do servidor no momento desta leitura.
  const falha = async (e: unknown) => ({ resultado: 'erro' as const, erro: await mensagemDoErro(e, buscarIp), ...(e instanceof ErroIxc && e.semPermissao ? { semPermissao: true } : {}) });

  /** Leitura com filtro de data a partir do corte: DD/MM/AAAA; se falhar ou vier vazia, AAAA-MM-DD. */
  const lerPorData = async (recurso: string, campo: string, inicio: string) => {
    let melhor: { registros: Record<string, unknown>[]; completo: boolean } | null = null; let erroFinal: string | null = null;
    for (const [formato, valor] of [['DD/MM/AAAA', dataFiltroBr(inicio)], ['AAAA-MM-DD', inicio]] as const) {
      try {
        const x = await ler(recurso, { qtype: `${recurso}.${campo}`, query: valor, oper: '>=', sortname: `${recurso}.id`, sortorder: 'asc' });
        r.leituras.push({ recurso, papel: 'principal', resultado: 'ok', quantidade: x.registros.length, completo: x.completo, formato });
        melhor = x; erroFinal = null;
        if (x.registros.length) break;
      } catch (e) {
        const f = await falha(e);
        r.leituras.push({ recurso, papel: 'principal', formato, ...f });
        if (!melhor) erroFinal = f.erro;
      }
    }
    return { melhor, erroFinal };
  };
  const t = await lerPorData(RECURSO.apagar, 'data_vencimento', per.inicio);
  // Modo mês: também a leitura por data de pagamento (título vencido antes e pago dentro do período entra). Sem ela,
  // o título pago com atraso só seria pego pela completa das 6h.
  let pagosNoPeriodo: Record<string, unknown>[] = []; let completoPagos = true; let erroPagos: string | null = null;
  if (modo === 'mes' && t.melhor) {
    const p = await lerPorData(RECURSO.apagar, CAMPOS_APAGAR.pagamento, per.inicio);
    if (p.melhor) { pagosNoPeriodo = p.melhor.registros; completoPagos = p.melhor.completo; } else { completoPagos = false; erroPagos = p.erroFinal ?? 'Leitura por data de pagamento sem resposta do IXC'; }
  }
  if (t.melhor) {
    // Modo mês: a leitura vem a partir do início do período; ficam os títulos com vencimento OU pagamento dentro do período.
    // Os de fora são ignorados (não criados, não alterados, não cancelados).
    const dentro = (d: string) => d >= per.inicio && (per.fim === null || d <= per.fim);
    const naJanela = (x: Record<string, unknown>) => dentro(dataIxc(x[CAMPOS_APAGAR.vencimento])) || dentro(dataIxc(x[CAMPOS_APAGAR.pagamento]));
    const lidos = new Map([...t.melhor.registros, ...pagosNoPeriodo].map(x => [String(x[CAMPOS_APAGAR.id]), x]));
    r.lidos = lidos.size; r.modoLeitura = modo; r.periodo = per;
    r.titulos = modo === 'mes' ? [...lidos.values()].filter(naJanela) : t.melhor.registros;
    r.titulosCompletos = t.melhor.completo && completoPagos;
    r.lidosPorVencimento = t.melhor.registros.length; r.lidosPorPagamento = pagosNoPeriodo.length; r.noPeriodo = r.titulos.length;
    if (erroPagos) r.errosLeitura.push(erroPagos);
    // Diagnóstico das despesas pagas: os campos que o fn_apagar devolve nos títulos pagos (F), com os valores dos campos
    // de código (conta_pagamento, id_contas, tipo_pagamento…), na leitura usada.
    const usada = [...r.leituras].reverse().find(l => l.recurso === RECURSO.apagar && l.resultado === 'ok');
    const pagos = t.melhor.registros.filter(x => String(x[CAMPOS_APAGAR.status] ?? '').trim().toUpperCase() === STATUS_APAGAR.pago);
    if (usada) { usada.campos = camposDosRegistros(pagos); usada.camposDe = `títulos pagos (F): ${pagos.length}`; }
  } else if (t.erroFinal) r.errosLeitura.push(t.erroFinal);
  const nome = (reg: Record<string, unknown>, campos: readonly string[]) => campos.map(c => String(reg[c] ?? '').trim()).find(Boolean) ?? '';
  const apoio = async (recurso: string, guardar: (reg: Record<string, unknown>) => void) => {
    try {
      const x = await ler(recurso, { qtype: `${recurso}.id`, query: '0', oper: '>' });
      for (const reg of x.registros) guardar(reg);
      r.leituras.push({ recurso, papel: 'apoio', resultado: 'ok', quantidade: x.registros.length, completo: x.completo });
    } catch (e) { r.leituras.push({ recurso, papel: 'apoio', ...(await falha(e)) }); }
  };
  // Cadastro de contas (caixa × banco), para a conta do pagamento das despesas e a redução por conta caixa: id, nome e tipo.
  await apoio(RECURSO.contas, c => r.contasIxc.set(String(c[CAMPOS_CONTA.id]), { nome: String(c[CAMPOS_CONTA.nome] ?? '').trim(), tipo: String(c[CAMPOS_CONTA.tipo] ?? '').trim().toUpperCase() }));
  // Recebimentos (o filtro de data nas baixas devolve erro no IXC): tenta, nesta ordem, e usa a primeira que funcionar.
  // Recebimentos: só na simulação e na gravação manuais. A sincronização automática não lê recebimentos (comRecebimentos = false):
  // assim um erro na rota de baixas nunca interrompe as despesas.
  if (comRecebimentos) {
    const contasCaixa = [...r.contasIxc].filter(([, c]) => c.tipo === 'C').map(([id]) => id);
    const rec = await lerRecebimentos(buscar, cred, mascarar, falha, r.leituras, { corte: corteBaixas, contasCaixa, prazoMs: opcoes.prazoRecebimentosMs });
    if (rec) { r.baixas = rec.registros; r.baixasCompletas = rec.completo; r.fonteReceitas = rec.fonte; r.filtroDataIxc = rec.filtroNoIxc; }
  } else { r.fonteReceitas = null; r.baixasCompletas = false; }

  await apoio(RECURSO.fornecedor, f => r.fornecedores.set(String(f[CAMPOS_FORNECEDOR.id]), nome(f, CAMPOS_FORNECEDOR.nome)));
  await apoio(RECURSO.planoAnalitico, p => r.planosIxc.set(String(p[CAMPOS_PLANO_ANALITICO.id]), nome(p, CAMPOS_PLANO_ANALITICO.nome)));
  return { ...r, corteBaixas, receitasLidas: comRecebimentos };
}

/** Mensagem da simulação quando o usuário da API não tem a rota de recebimentos (sem credenciais). */
export const MENSAGEM_SEM_ACESSO_BAIXAS = 'o usuário da API não tem acesso a fn_areceber_baixas — pedir liberação no IXC';
export const FONTE_BAIXAS_DINHEIRO = 'fn_areceber_baixas (GET; fn_movim_finan.tipo_recebimento = D, id decrescente)';
export const FONTE_TITULOS_RECEBIDOS = 'fn_areceber status R e pagamento_data no período';
/** Mantida para os testes antigos; a leitura com filtro de data na rota de baixas foi retirada (o nome do campo de data não está confirmado). */
export const FONTE_BAIXAS_COM_FILTRO = 'fn_areceber_baixas com filtro de data (data a partir de 01/11/2026)';
const POR_PAGINA_BAIXAS = 50;
const RP_BAIXAS_GRANDE = 200;
const PAGINAS_EM_PARALELO = 3;
const MAX_CONTAS_CAIXA_REDUCAO = 10;
/** Tempo limite e tentativas por página da leitura de recebimentos. */
const TEMPO_POR_PAGINA_BAIXAS_MS = 30_000;
const TENTATIVAS_POR_PAGINA = 2;
const MAX_PAGINAS_BAIXAS = 400;
type Falha = (e: unknown) => Promise<{ resultado: 'erro'; erro: string; semPermissao?: boolean }>;

/** Recebimentos em dinheiro (a): fn_areceber_baixas por POST com corpo JSON (como fn_apagar), "ixcsoft: listar".
 *  Filtro tipo_recebimento = D; id decrescente; 50 por página, com tempo limite de 30 s e uma nova tentativa por página.
 *  Testa-se também o filtro de data no próprio IXC (grid_param tipo D + campo de data >= 01/11/2026) e usa-se só se a
 *  resposta vier toda no período; senão o corte é feito no app. Para quando a última baixa da página ficar antes do corte.
 *  Se nenhum campo de data for reconhecido, a leitura fica com erro (com os campos lidos) e segue para b).
 *  Se uma página falhar depois das tentativas, o erro vai para a linha de fn_areceber_baixas (com a página alcançada).
 *  b) fn_areceber com status R e pagamento_data no período (DD/MM/AAAA; se falhar, AAAA-MM-DD), convertido para o formato de
 *  baixa. Cada tentativa vai para a tabela de leituras; usa a primeira que funcionar. */
/** Recebimentos em dinheiro (fn_areceber_baixas, POST com corpo JSON, como o fn_apagar). Lê o tipo D desde o corte.
 *  Redução no próprio IXC, nesta ordem, só com a prova de "mesmo resultado" (a primeira página reduzida tem de ser a mesma
 *  da leitura sem redução): (i) histórico LIKE "Rec."; (ii) uma consulta por conta caixa. Sem prova, segue sem redução.
 *  Página de 200 (se a primeira der tempo esgotado, 50); páginas em lotes de 3 em paralelo, sem perder nem repetir página.
 *  Se nenhum campo de data for reconhecido, a leitura fica com erro (com os campos lidos) e segue para b). */
/** Compara ids de chave: numéricos pelo valor (o IXC devolve números); se algum não for numérico, pelo texto (mesma
 *  ordem da chave no IXC para ids de mesmo tamanho). Negativo: a < b. */
export function comparaChave(a: string, b: string): number {
  const na = Number(a), nb = Number(b);
  if (a !== '' && b !== '' && Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
}

export async function lerRecebimentos(buscar: Buscar, cred: { base: string; autorizacao: string }, mascarar: { host: string; segredos: string[] }, falha: Falha, leituras: Leitura[],
  opcoes: { corte: string; contasCaixa: string[]; prazoMs?: number } = { corte: CORTE_IXC, contasCaixa: [] }):
  Promise<{ registros: Record<string, unknown>[]; completo: boolean; fonte: string; campoData: string | null; filtroNoIxc: boolean; reducao: string | null; tempoMs: number } | null> {
  const inicioLeitura = Date.now();
  const corte = opcoes.corte;
  const campoTipo = `${RECURSO.movimFinan}.${CAMPOS_BAIXA.tipo}`;
  const base = { qtype: campoTipo, query: TIPO_RECEBIMENTO_DINHEIRO, oper: '=', sortname: `${RECURSO.movimFinan}.id`, sortorder: 'desc' as const };
  type Grid = { TB: string; OP: string; P: string }[];
  type Resposta = { total?: number; registros: Record<string, unknown>[] };
  // Uma página com nova tentativa (sem permissão ou IP recusado, nova tentativa não resolve).
  const pagina = async (page: number, rp: number, grid?: Grid): Promise<Resposta> => {
    let ultimo: unknown = null;
    for (let tentativa = 1; tentativa <= TENTATIVAS_POR_PAGINA; tentativa++) {
      try {
        return await listar(buscar, cred.base, cred.autorizacao, RECURSO.baixas,
          { ...base, page, rp, tempoLimiteMs: TEMPO_POR_PAGINA_BAIXAS_MS, ...(grid ? { grid_param: grid } : {}) }, undefined, mascarar);
      } catch (e) {
        ultimo = e;
        if (e instanceof ErroIxc && (e.semPermissao || e.ipRecusado)) break;
      }
    }
    throw ultimo;
  };
  // Tamanho de página decidido na primeira chamada: 200; se der erro ou tempo esgotado, 50 para a leitura inteira.
  let rp = RP_BAIXAS_GRANDE;
  const primeiraPagina = async (grid?: Grid) => {
    try { return await pagina(1, rp, grid); }
    catch (e) {
      if (e instanceof ErroIxc && (e.semPermissao || e.ipRecusado)) throw e;
      rp = POR_PAGINA_BAIXAS;
      return await pagina(1, rp, grid);
    }
  };
  const dentro = (b: Record<string, unknown>) => (dataDaBaixa(b) || '') >= corte;
  const registros: Record<string, unknown>[] = [];
  let completo = false; let paginas = 0; let totalPaginas: number | undefined;
  let filtroNoIxc = false; let reducao: string | null = null; let campoData: string | null = null;
  const formato = (extra = '') => `tipo_recebimento = D (fn_movim_finan, ${rp} por página, POST)${extra}`;
  // Leitura por CHAVE (não por página): ordena por id ASC e pede "id > último id lido", uma página por vez, até vir
  // página vazia ou menor que o tamanho. Sem paralelo: registro novo entrando no IXC não empurra os outros de página.
  const paginaPorChave = async (ultimoId: string, tamanho: number, grid?: Grid): Promise<Resposta> => {
    let ultimo: unknown = null;
    for (let tentativa = 1; tentativa <= TENTATIVAS_POR_PAGINA; tentativa++) {
      try {
        return await listar(buscar, cred.base, cred.autorizacao, RECURSO.baixas,
          { qtype: `${RECURSO.movimFinan}.${CAMPOS_BAIXA.id}`, query: ultimoId, oper: '>', sortname: `${RECURSO.movimFinan}.${CAMPOS_BAIXA.id}`, sortorder: 'asc',
            page: 1, rp: tamanho, tempoLimiteMs: TEMPO_POR_PAGINA_BAIXAS_MS, grid_param: grid ?? [{ TB: campoTipo, OP: '=', P: TIPO_RECEBIMENTO_DINHEIRO }] }, undefined, mascarar);
      } catch (e) {
        ultimo = e;
        if (e instanceof ErroIxc && (e.semPermissao || e.ipRecusado)) break;
      }
    }
    throw ultimo;
  };
  try {
    const p1 = await primeiraPagina();
    campoData = campoDataDaBaixa(p1.registros);
    if (p1.registros.length && !campoData) {
      leituras.push({ recurso: RECURSO.baixas, papel: 'principal', formato: formato(), resultado: 'erro', erro: 'nenhum campo de data reconhecido nas baixas (veja os campos lidos)', quantidade: p1.registros.length, completo: false, campos: camposDosRegistros(p1.registros), tempoMs: Date.now() - inicioLeitura });
    } else {
      // Filtro de data no próprio IXC, só se a primeira página bater com a leitura sem filtro (prova de mesmo resultado).
      let grid: Grid | undefined;
      if (campoData) {
        const campo = `${RECURSO.movimFinan}.${campoData}`;
        const gData: Grid = [{ TB: campoTipo, OP: '=', P: TIPO_RECEBIMENTO_DINHEIRO }, { TB: campo, OP: '>=', P: dataFiltroBr(corte) }];
        try {
          const x0 = await pagina(1, rp, gData);
          const ok = mesmoResultadoReduzido(x0.registros, p1.registros, predicadoReducaoReceitas(corte, 'tipo'), rp);
          leituras.push({ recurso: RECURSO.baixas, papel: 'apoio', formato: `teste: tipo D + ${campoData} >= ${dataFiltroBr(corte)} · ${ok ? 'mesmo resultado: usado' : 'não usado (resultado diferente)'}`, resultado: 'ok', quantidade: x0.registros.length, completo: ok, campos: camposDosRegistros(x0.registros) });
          if (ok) { filtroNoIxc = true; grid = gData; }
        } catch (e) { leituras.push({ recurso: RECURSO.baixas, papel: 'apoio', formato: `teste: tipo D + ${campoData} >= ${dataFiltroBr(corte)}`, ...(await falha(e)) }); }
      }
      const gradeLeitura: Grid = grid ?? [{ TB: campoTipo, OP: '=', P: TIPO_RECEBIMENTO_DINHEIRO }];
      // Laço por chave, sequencial: lê até página vazia ou menor que o tamanho (limite de segurança: MAX_PAGINAS_BAIXAS).
      let ultimoId = '0'; let lidos = 0; let fim = false; let tempoEsgotado = false;
      while (!fim && paginas < MAX_PAGINAS_BAIXAS) {
        // Prazo (execução automática): confere antes de cada página; não corta no meio de uma página.
        if (opcoes.prazoMs !== undefined && Date.now() > opcoes.prazoMs) { tempoEsgotado = true; break; }
        const pg = await paginaPorChave(ultimoId, rp, gradeLeitura);
        paginas++;
        if (!pg.registros.length) { fim = true; break; }
        for (const r of pg.registros) {
          const id = String(r[CAMPOS_BAIXA.id] ?? '').trim();
          if (!id) throw new Error('registro de recebimento sem id: leitura por chave impossível');
          if (comparaChave(id, ultimoId) > 0) ultimoId = id;
          lidos++;
          if (dentro(r)) registros.push(r);
        }
        if (pg.registros.length < rp) fim = true;
      }
      completo = fim && !tempoEsgotado;
      // Conferência: quantos o IXC diz que existem para o mesmo filtro (lido agora, com 1 registro por página).
      const conferencia = await pagina(1, 1, gradeLeitura);
      totalPaginas = conferencia.total;
      if (completo && totalPaginas !== undefined && totalPaginas !== lidos) {
        completo = false;
      }
      const tempoMs = Date.now() - inicioLeitura;
      const prazo = tempoEsgotado ? ' · prazo da execução atingido: recebimentos ficam para a próxima' : '';
      const divergencia = prazo + (totalPaginas !== undefined && totalPaginas !== lidos ? ` · IXC informa ${totalPaginas} para o filtro e foram lidos ${lidos}: leitura incompleta, nada de estorno é gravado` : '');
      leituras.push({ recurso: RECURSO.baixas, papel: 'principal', formato: formato(`${filtroNoIxc ? ` + ${campoData} >= ${dataFiltroBr(corte)}` : ''}${divergencia}`), resultado: 'ok', quantidade: registros.length, completo, campos: camposDosRegistros(registros), progresso: { paginas, ...(totalPaginas !== undefined ? { de: Math.max(paginas, Math.ceil(totalPaginas / rp)) } : {}) }, tempoMs });
      return { registros, completo, fonte: FONTE_BAIXAS_DINHEIRO, campoData, filtroNoIxc, reducao, tempoMs };
    }
  } catch (e) {
    // Falha depois das tentativas: o erro fica na linha de fn_areceber_baixas (com a página alcançada), sem credenciais.
    const f = await falha(e);
    const semAcesso = !!f.semPermissao || /não está disponível|permiss/i.test(f.erro);
    leituras.push({ recurso: RECURSO.baixas, papel: 'principal', formato: formato(), ...f, ...(semAcesso ? { erro: MENSAGEM_SEM_ACESSO_BAIXAS } : {}), progresso: { paginas, ...(totalPaginas !== undefined ? { de: Math.max(paginas, Math.ceil(totalPaginas / RP_BAIXAS_GRANDE)) } : {}) }, tempoMs: Date.now() - inicioLeitura });
  }
  const br = `${corte.slice(8, 10)}/${corte.slice(5, 7)}/${corte.slice(0, 4)}`;
  // b) títulos recebidos (fn_areceber status R)
  for (const [formato, valor] of [['DD/MM/AAAA', br], ['AAAA-MM-DD', corte]] as const) {
    try {
      const x = await listarTudo(buscar, cred.base, cred.autorizacao, RECURSO.areceber, {
        qtype: `${RECURSO.areceber}.${CAMPOS_ARECEBER.pagamentoData}`, query: valor, oper: '>=', sortname: `${RECURSO.areceber}.id`,
        grid_param: [{ TB: `${RECURSO.areceber}.${CAMPOS_ARECEBER.status}`, OP: '=', P: STATUS_ARECEBER_RECEBIDO }],
      }, MAX_PAGINAS_SINC, undefined, mascarar);
      const registros = x.registros
        .filter(t => String(t[CAMPOS_ARECEBER.status] ?? '').toUpperCase() === STATUS_ARECEBER_RECEBIDO && (dataIxc(t[CAMPOS_ARECEBER.pagamentoData]) || '') >= corte)
        .map(baixaDoTitulo);
      // Campos do título (diagnóstico): mostra se ele traz a conta/caixa onde foi recebido.
      leituras.push({ recurso: RECURSO.areceber, papel: 'principal', formato: `status R, pagamento_data ${formato}`, resultado: 'ok', quantidade: registros.length, completo: x.completo, campos: camposDosRegistros(x.registros) });
      return { registros, completo: x.completo, fonte: FONTE_TITULOS_RECEBIDOS, campoData: CAMPOS_BAIXA.data, filtroNoIxc: false, reducao: null, tempoMs: Date.now() - inicioLeitura };
    } catch (e) { leituras.push({ recurso: RECURSO.areceber, papel: 'principal', formato: `status R, pagamento_data ${formato}`, ...(await falha(e)) }); }
  }
  return null;
}

/** Título recebido (fn_areceber) no formato de baixa, para o mesmo plano das receitas: id "titulo-<id>", data e valor
 *  do recebimento e tipo de recebimento do título ("Dinheiro" → D). */
export function baixaDoTitulo(t: Record<string, unknown>): Record<string, unknown> {
  const valor = CAMPOS_ARECEBER.valorRecebido.map(c => String(t[c] ?? '').trim()).find(v => v && Number(v.replace(',', '.')) > 0) ?? '';
  const tipo = String(t[CAMPOS_ARECEBER.tipo] ?? '').trim();
  return {
    [CAMPOS_BAIXA.id]: `titulo-${String(t[CAMPOS_ARECEBER.id] ?? '')}`, [CAMPOS_BAIXA.titulo]: String(t[CAMPOS_ARECEBER.id] ?? ''),
    [CAMPOS_BAIXA.data]: t[CAMPOS_ARECEBER.pagamentoData], [CAMPOS_BAIXA.valor]: valor,
    [CAMPOS_BAIXA.tipo]: tipo.toLowerCase() === TIPO_TITULO_DINHEIRO.toLowerCase() ? TIPO_RECEBIMENTO_DINHEIRO : tipo,
    [CAMPOS_BAIXA.filial]: t[CAMPOS_ARECEBER.filial], [CAMPOS_BAIXA.historico]: t[CAMPOS_ARECEBER.obs] ?? '', [CAMPOS_BAIXA.documento]: t[CAMPOS_ARECEBER.documento] ?? '',
  };
}

/** Lê do app o que a sincronização do acesso precisa (catálogos, lançamentos ligados ao acesso e candidatos do vínculo). */
/** Linha do de-para de planos como o planejador usa: fixa (classificação · plano) ou "classificar pela descrição". */
const linhaDePara = (d: Record<string, any>): DeParaPlano => (d.pelaDescricao
  ? { classificacao: '', planoContas: '', pelaDescricao: true }
  : { classificacao: String(d.classificacao ?? ''), planoContas: String(d.planoContas ?? '') });

export const TIPO_DUPLICIDADE = 'ixc_duplicidade';
export const TIPO_IGNORADO = 'ixc_ignorado';
export const TIPO_MANTER = 'ixc_manter';
export async function lerApp(db: Db, acesso: AcessoChave): Promise<Pick<EntradaPlano, 'empresasApp' | 'planosApp' | 'existentes' | 'candidatosVinculo' | 'vinculoConcluido' | 'bancosApp' | 'deParaPlanos' | 'deParaContas' | 'escolhasTitulos' | 'escolhasFornecedores' | 'decisoesFicha' | 'horizonteMeses' | 'regraReceita' | 'exclusoesReceita' | 'inicioReceitas' | 'mesesFechados' | 'duplicidades' | 'candidatosExtrato' | 'ignorados' | 'mantidos' | 'ignoradosAuto' | 'saidasExtrato' | 'relacionadosDaLinha'>> {
  const { data: cats, error } = await db.from('catalogos').select('id, tipo, dados').in('tipo', ['empresas', 'plano_despesas', 'plano_personalizado', 'ixc_vinculo', 'filiais_extras', 'filiais_removidas', TIPO_DE_PARA_PLANO, TIPO_DE_PARA_CONTA, TIPO_ESCOLHA_TITULO, TIPO_ESCOLHA_FORNECEDOR, TIPO_FICHA_DECISAO, TIPO_HORIZONTE, TIPO_DUPLICIDADE, TIPO_IGNORADO, TIPO_MANTER]);
  if (error) throw new Error('Não foi possível ler os catálogos do app.');
  // Filiais cadastradas (as mesmas que a importação de planilha usa): extras e removidas do catálogo + contas bancárias.
  const juntar = (tipo: string) => (cats ?? []).filter((c: any) => c.tipo === tipo).reduce((acc: Record<string, string[]>, c: any) => {
    for (const [g, fs] of Object.entries(c.dados ?? {})) acc[g] = [...new Set([...(acc[g] ?? []), ...((fs as string[]) ?? [])])];
    return acc;
  }, {});
  definirFiliaisExtras(juntar('filiais_extras')); definirFiliaisRemovidas(juntar('filiais_removidas'));
  // Contas bancárias (filiais das contas). Sem conseguir ler: segue sem elas (as filiais podem ficar vazias, com aviso).
  let bancosApp: any[] = [];
  try { const { data: bancosRows } = await db.from('bancos').select('id, dados'); bancosApp = (bancosRows ?? []).map((b: any) => ({ ...(b.dados ?? {}), id: b.id })); }
  catch { bancosApp = []; }
  const empresasApp = (cats ?? []).filter((c: any) => c.tipo === 'empresas').map((c: any) => String(c.dados?.nome ?? '')).filter(Boolean);
  const planosApp = corrigirPlanos((cats ?? []).filter((c: any) => c.tipo === 'plano_despesas' || c.tipo === 'plano_personalizado').map((c: any) => c.dados))
    .map((p: any) => ({ nome: String(p.nome ?? ''), categoria: String(p.categoria ?? '') })).filter(p => p.nome && p.categoria);
  const vinculoConcluido = (cats ?? []).some((c: any) => c.tipo === 'ixc_vinculo' && (c.id === idVinculo(acesso) || c.dados?.acesso === acesso));
  const deParaPlanos = new Map<string, DeParaPlano>();
  const deParaContas = new Map<string, string>();
  const escolhasTitulos = new Map<string, DeParaPlano>();
  const escolhasFornecedores = new Map<string, DeParaPlano>();
  const decisoesFicha = new Map<string, DecisaoFicha>();
  const duplicidades = new Map<string, { appId: string; decisao: DecisaoDuplicidade }[]>();
  const ignorados = new Set<string>();
  const mantidos = new Set<string>();
  const ignoradosAuto = new Set<string>();
  let horizonteMeses: number | undefined;
  let regraReceita: RegraReceita | undefined; let exclusoesReceita: string[] | undefined;
  const inicioReceitas: Record<string, string> = {};
  for (const c of cats ?? []) {
    if (c.tipo === TIPO_HORIZONTE) horizonteMeses = horizonteValido(c.dados?.meses);
    if (c.tipo === TIPO_INICIO_RECEITA && c.dados?.empresa && c.dados?.inicio) inicioReceitas[String(c.dados.empresa)] = String(c.dados.inicio);
    if (c.dados?.acesso !== acesso) continue;
    if (c.tipo === TIPO_REGRA_RECEITA && REGRAS_RECEITA.includes(c.dados?.regra)) regraReceita = c.dados.regra as RegraReceita;
    if (c.tipo === TIPO_EXCLUSAO_RECEITA && Array.isArray(c.dados?.termos)) exclusoesReceita = termosReceitaValidos(c.dados.termos.map((t: unknown) => String(t)));
    if (c.tipo === TIPO_DE_PARA_PLANO && c.dados?.planoIxc) deParaPlanos.set(String(c.dados.planoIxc), linhaDePara(c.dados));
    if (c.tipo === TIPO_DE_PARA_CONTA && c.dados?.contaIxc) deParaContas.set(String(c.dados.contaIxc), String(c.dados.contaApp ?? ''));
    if (c.tipo === TIPO_ESCOLHA_FORNECEDOR && c.dados?.favorecido && c.dados?.acesso === acesso) escolhasFornecedores.set(String(c.dados.favorecido), { classificacao: String(c.dados.classificacao ?? ''), planoContas: String(c.dados.planoContas ?? '') });
    if (c.tipo === TIPO_ESCOLHA_TITULO && c.dados?.ixcId) escolhasTitulos.set(String(c.dados.ixcId), { classificacao: String(c.dados.classificacao ?? ''), planoContas: String(c.dados.planoContas ?? '') });
    if (c.tipo === TIPO_IGNORADO && c.dados?.ixcId) { ignorados.add(String(c.dados.ixcId)); if (c.dados.automatico === true) ignoradosAuto.add(String(c.dados.ixcId)); }
    if (c.tipo === TIPO_MANTER && c.dados?.ixcId) mantidos.add(String(c.dados.ixcId));
    if (c.tipo === TIPO_DUPLICIDADE && c.dados?.ixcId && c.dados?.appId) duplicidades.set(String(c.dados.ixcId), [...(duplicidades.get(String(c.dados.ixcId)) ?? []), { appId: String(c.dados.appId), decisao: c.dados.decisao === 'mesmo' ? 'mesmo' : 'diferente' }]);
    if (c.tipo === TIPO_FICHA_DECISAO && c.dados?.chave) decisoesFicha.set(String(c.dados.chave), { decisao: c.dados.decisao === 'ficha' ? 'ficha' : 'normal', ...(c.dados.socio ? { socio: String(c.dados.socio) } : {}) });
  }
  // Competências fechadas (meses_fechados): nada é gravado nelas. Sem a tabela, nenhuma competência aparece como fechada.
  let mesesFechados = new Set<string>();
  try { const { data: mf } = await (db.from as any)('meses_fechados').select('competencia'); mesesFechados = new Set((mf ?? []).map((m: any) => String(m.competencia ?? '').slice(0, 7))); } catch { mesesFechados = new Set<string>(); }
  const [ligados, deterministicos, recentes] = await Promise.all([
    lerMovimentos(() => db.from('movimentos').select('id, dados, updated_at').eq('dados->ixc->>acesso', acesso)),
    lerMovimentos(() => db.from('movimentos').select('id, dados, updated_at').like('id', `ixc-${acesso}-%`)),
    lerMovimentos(() => db.from('movimentos').select('id, dados, updated_at').gte('dados->>dataVencimento', CORTE_IXC)),
  ]);
  const existentes = [...new Map([...ligados, ...deterministicos].map(r => [r.id, r])).values()];
  const grupos = GRUPOS_DO_ACESSO[acesso];
  const candidatosVinculo = recentes.filter(r => !r.dados?.ixc && r.dados?.origem !== 'extrato' && !ehReceita(r.dados)
    && String(r.dados?.situacaoPagamento ?? '').toLowerCase() !== 'cancelada' && grupos.some(g => mesmaEmpresa(String(r.dados?.empresaNome ?? ''), g)));
  // Lançamentos de extrato (saídas) desta empresa, ainda sem ixc: podem ser o pagamento de um título do IXC.
  const extratos = await lerMovimentos(() => db.from('movimentos').select('id, dados, updated_at').eq('dados->>origem', 'extrato').gte('dados->>dataPagamento', CORTE_IXC));
  // Tarifas bancárias e transferências entre filiais/REPASSES nunca são pagamento de título: ficam fora dos candidatos.
  const candidatosExtrato = extratos.filter(r => !r.dados?.ixc && !ehTarifaOuTransferencia(r.dados) && grupos.some(g => mesmaEmpresa(String(r.dados?.empresaNome ?? ''), g)) && sentidoDoLancamento(r.dados ?? {}) === 'saida');
  // Saídas do extrato desta empresa, conciliadas ou não (para casar pagamentos; a lista de candidatos é só das pendentes).
  const saidasExtrato = extratos.filter(r => !ehTarifaOuTransferencia(r.dados) && grupos.some(g => mesmaEmpresa(String(r.dados?.empresaNome ?? ''), g)) && sentidoDoLancamento(r.dados ?? {}) === 'saida');
  // Lançamentos ligados a cada saída já conciliada: pela chave comum (conciliadoCom) e pelo vínculo (vinculadoA).
  const ligadas = saidasExtrato.filter(r => r.dados?.vinculadoA || r.dados?.conciliadoCom);
  const chaves = [...new Set(ligadas.map(r => String(r.dados.conciliadoCom ?? '')).filter(Boolean))];
  const ids = [...new Set(ligadas.map(r => String(r.dados.vinculadoA ?? '')).filter(Boolean))];
  const porChave = new Map<string, RegistroApp[]>(); const porId = new Map<string, RegistroApp>();
  for (let i = 0; i < chaves.length; i += 150) {
    const bloco = chaves.slice(i, i + 150);
    for (const x of await lerMovimentos(() => db.from('movimentos').select('id, dados, updated_at').in('dados->>conciliadoCom', bloco))) {
      if (x.dados?.origem === 'extrato') continue;
      const k = String(x.dados?.conciliadoCom ?? ''); porChave.set(k, [...(porChave.get(k) ?? []), x]);
    }
  }
  for (let i = 0; i < ids.length; i += 150) {
    for (const x of await lerMovimentos(() => db.from('movimentos').select('id, dados, updated_at').in('id', ids.slice(i, i + 150)))) porId.set(x.id, x);
  }
  const relacionadosDaLinha = new Map<string, RegistroApp[]>();
  for (const l of ligadas) {
    const doVinculo = porId.get(String(l.dados.vinculadoA ?? ''));
    const rel = [...(porChave.get(String(l.dados.conciliadoCom ?? '')) ?? []), ...(doVinculo ? [doVinculo] : [])];
    relacionadosDaLinha.set(l.id, [...new Map(rel.map(x => [x.id, x])).values()]);
  }
  return { ignoradosAuto, saidasExtrato, relacionadosDaLinha, empresasApp, planosApp, existentes, candidatosVinculo, vinculoConcluido, bancosApp, deParaPlanos, deParaContas, escolhasTitulos, escolhasFornecedores, decisoesFicha, horizonteMeses, regraReceita, exclusoesReceita, inicioReceitas, mesesFechados, duplicidades, candidatosExtrato, ignorados, mantidos };
}

/** Status (A = aberto, R = recebido, ...) dos títulos a receber no IXC, um a um (fn_areceber). Sem resposta: "X". */
const LIMITE_CONSULTAS_TITULOS = 40;
export async function conferirTitulosReceitas(acesso: AcessoChave, env: Env, buscar: Buscar, buscarIp: BuscarIp | undefined, ids: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const def = ACESSOS_IXC.find(a => a.chave === acesso)!;
  const cred = credenciaisDoAcesso(def, env);
  const unicos = [...new Set(ids)];
  if (!cred) { for (const id of unicos) out[id] = 'X'; return out; }
  const sec = secretsDoAcesso(def, env);
  const token = String(sec.token ?? '').trim();
  const mascarar = { host: hostDoSecret(String(sec.url ?? '')), segredos: [token, token.includes(':') ? token.split(':').slice(1).join(':') : '', String(sec.usuario ?? '').trim()] };
  for (const id of unicos.slice(0, LIMITE_CONSULTAS_TITULOS)) {
    try {
      const x = await listar(buscar, cred.base, cred.autorizacao, RECURSO.areceber,
        { qtype: `${RECURSO.areceber}.${CAMPOS_ARECEBER.id}`, query: id, oper: '=', page: 1, rp: 5, sortname: `${RECURSO.areceber}.id`, sortorder: 'asc' }, undefined, mascarar);
      const t = x.registros[0];
      out[id] = t ? String(t[CAMPOS_ARECEBER.status] ?? '').trim().toUpperCase() || 'X' : 'X';
    } catch { out[id] = 'X'; }
  }
  for (const id of unicos) if (!(id in out)) out[id] = 'X';
  return out;
}

export async function planoDoAcesso(db: Db, acesso: AcessoChave, env: Env, buscar: Buscar, agora = new Date().toISOString(), buscarIp?: BuscarIp, modo: ModoLeitura = 'completa', comRecebimentos = true, periodoComparacao?: { de: string; ate: string | null }, opcoes: { prazoRecebimentosMs?: number } = {}): Promise<PlanoSincronizacao> {
  const [ixc, app] = await Promise.all([lerIxc(acesso, env, buscar, buscarIp, modo, agora, comRecebimentos, opcoes), lerApp(db, acesso)]);
  const base: EntradaPlano = { acesso, agora, ...ixc, ...app, periodoComparacao };
  const primeira = planejarSincronizacao(base);
  // Grupo gravado que sumiu do IXC: confere o título (A = estorno; R = pendência). Só esses títulos são consultados.
  const aConferir = primeira.recebimentos.titulosAConferir;
  if (!aConferir.length) return primeira;
  return planejarSincronizacao({ ...base, statusTitulos: await conferirTitulosReceitas(acesso, env, buscar, buscarIp, aConferir) });
}

export type ResultadoGravacao = { gravadas: number; falhas: { id: string; descricao: string; motivo: string }[] };

/** Grava as operações, uma por vez, esperando cada uma; atualização só se a versão (updated_at) não mudou. */
export async function gravarOperacoes(db: Db, ops: Operacao[], agora = new Date().toISOString(), travas: TravasGravacao = GRAVACAO_IXC): Promise<ResultadoGravacao> {
  const r: ResultadoGravacao = { gravadas: 0, falhas: [] };
  // Conciliação automática (contas fora da conciliação): contas do cadastro lidas uma vez por gravação.
  let contasCache: { nome: string; entraConciliacao?: boolean }[] | undefined;
  const regraIxc = async (dados: Record<string, any>, id: string) => {
    contasCache ??= await contasDoCadastroDb(db as any);
    return aplicarConciliacaoAutomatica(dados, id, foraDaConciliacao(contasCache), 'IXC');
  };
  // Despesas criadas nesta rodada (para desfazer a criação se a linha do extrato, que depende dela, falhar).
  const criadas = new Set<string>();
  // Tipo de despesa herdado só nos lançamentos criados (lembrança do fornecedor + plano, senão o padrão do plano).
  const tiposNovos = ops.some(o => o.tipo === 'criar') ? await contextoParaCriacao(db) : CONTEXTO_TIPO_VAZIO;
  for (const o of ops) {
    // Trava por recurso: receitas (recebimentos) desligadas nunca são gravadas, mesmo que cheguem aqui.
    if (!podeGravar(o.recurso, travas)) { r.falhas.push({ id: o.id, descricao: o.descricao, motivo: MENSAGEM_RECEITAS_TESTE }); continue; }
    // Par: a linha do extrato só é gravada depois da despesa. Se a despesa falhou, a linha fica como estava (continua no total).
    if (o.dependeDe?.some(id => r.falhas.some(f => f.id === id))) { r.falhas.push({ id: o.id, descricao: o.descricao, motivo: 'despesa não gravada: a linha do extrato continua como estava' }); continue; }
    if (o.tipo === 'ignorar') {
      // Título pago em dia já conciliado: gravado como ignorado (sem criar); se já estiver ignorado, nada a fazer.
      const acesso = String(o.dados?.acesso ?? '');
      const { data: ja, error: e1 } = await db.from('catalogos').select('id').eq('tipo', TIPO_IGNORADO).eq('dados->>acesso', acesso).eq('dados->>ixcId', o.ixcId);
      if (e1) { r.falhas.push({ id: o.id, descricao: o.descricao, motivo: 'Não foi possível ler os títulos ignorados' }); continue; }
      if (!(ja ?? []).length) {
        const { error: e2 } = await db.from('catalogos').insert({ tipo: TIPO_IGNORADO, posicao: 0, dados: o.dados });
        if (e2) { r.falhas.push({ id: o.id, descricao: o.descricao, motivo: 'Não foi possível gravar como ignorado' }); continue; }
      }
      r.gravadas++;
      continue;
    }
    if (o.tipo === 'designorar') {
      // Título que a regra antiga ignorou (marca automática) e que agora volta a ser criado: a marca sai antes da criação.
      const { error } = await db.from('catalogos').delete().eq('tipo', TIPO_IGNORADO).eq('dados->>acesso', String(o.dados?.acesso ?? '')).eq('dados->>ixcId', o.ixcId).eq('dados->>automatico', 'true');
      if (error) r.falhas.push({ id: o.id, descricao: o.descricao, motivo: 'Não foi possível desfazer o ignorado automático' });
      else r.gravadas++;
      continue;
    }
    if (o.tipo === 'situacao') {
      // Só a situação de origem: grava com a versão conferida. Não é ação do analista: sem falha visível; a próxima sincronização grava de novo se ainda faltar.
      // Dado auxiliar: nunca interrompe a sincronização (uma falha aqui só adia a gravação para a próxima rodada).
      try { await db.from('movimentos').update({ dados: o.dados, updated_at: agora }).eq('id', o.id).eq('updated_at', o.versao).select('id'); } catch { /* próxima rodada */ }
      continue;
    }
    if (o.tipo === 'criar') {
      const dadosIxc = await regraIxc(o.dados, o.id);
      const { error } = await db.from('movimentos').insert({ id: o.id, dados: { ...dadosIxc, ...camposHerdadosNovo(dadosIxc, tiposNovos) }, updated_at: agora });
      if (error) r.falhas.push({ id: o.id, descricao: o.descricao, motivo: /fechad|bloque/i.test(error.message ?? '') ? 'Mês fechado: não gravado (pendência)' : 'Já existe um lançamento com este número do IXC ou o banco recusou a gravação' });
      else { r.gravadas++; criadas.add(o.id); }
      continue;
    }
    const { data, error } = await db.from('movimentos').update({ dados: await regraIxc(o.dados, o.id), updated_at: agora }).eq('id', o.id).eq('updated_at', o.versao).select('id');
    if (error || !data?.length) {
      // A linha falhou depois da despesa criada nesta rodada: a despesa sai de novo, e a linha volta a contar no total.
      for (const id of o.dependeDe ?? []) if (criadas.has(id)) await db.from('movimentos').delete().eq('id', id);
      r.falhas.push({ id: o.id, descricao: o.descricao, motivo: /fechad|bloque/i.test(error?.message ?? '') ? 'Mês fechado: não alterado (pendência)' : 'O lançamento mudou durante a sincronização; nada foi sobrescrito' });
    }
    else r.gravadas++;
  }
  return r;
}

/** Plano para a tela: sem os dados completos das operações. */
const paraTela = (p: PlanoSincronizacao) => ({ ...p, operacoes: p.operacoes.map(({ dados: _d, ...o }) => o), simuladas: p.simuladas.map(({ dados: _d, ...o }) => o), situacoes: p.situacoes.map(({ dados: _d, ...o }) => o) });

/** Fase 1: simulação (só lê). */
const dataIso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const periodoComparacaoValido = z.object({ de: dataIso, ate: dataIso.nullable() }).refine(p => !p.ate || p.ate >= p.de, 'A data final é anterior à inicial.');

export const simularSincronizacaoIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ acesso: acessoValido, periodo: periodoComparacaoValido.optional() }).parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    try { return paraTela(await planoDoAcesso(context.supabase, data.acesso, process.env, fetch as unknown as Buscar, new Date().toISOString(), fetch as unknown as BuscarIp, undefined, undefined, data.periodo)); }
    catch (e) { throw new Error(e instanceof ErroIxc || (e instanceof Error && /app|catálogos/.test(e.message)) ? e.message : 'Não foi possível ler o IXC.'); }
  });

/** Fase 2: gravação. Refaz a simulação no servidor e só grava se a assinatura for a mesma da conferida na tela. */
export const gravarSincronizacaoIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ acesso: acessoValido, assinatura: z.string().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    exigirGravacaoLiberada(!GRAVACAO_IXC.despesas);
    return gravarSincronizacao(context.supabase, data.acesso, data.assinatura, process.env, fetch as unknown as Buscar, (id) => creditoDaFichaNoServidor(context as any, id));
  });

/** Trava desligada (constante no código): a função que grava não é executada. Gravação e vínculo são das despesas
 *  (GRAVACAO_IXC.despesas); as receitas são barradas operação a operação (podeGravar). */
export function exigirGravacaoLiberada(modoSomenteSimulacao = !GRAVACAO_IXC.despesas) {
  if (modoSomenteSimulacao) throw new Error(MENSAGEM_MODO_TESTE);
}

/** Gravação (com trava): refaz a simulação e só grava se a assinatura for a mesma da conferida na tela. */
/** Grava a sincronização. `creditoFicha(id)`: depois de cada lançamento "Ficha Sócio" gravado, acerta o crédito na ficha
 *  (mesma rotina do app, com a referência do lançamento: não duplica). Falhas do crédito voltam como avisos. */
export async function gravarSincronizacao(db: Db, acesso: AcessoChave, assinatura: string, env: Env, buscar: Buscar, creditoFicha?: (id: string) => Promise<unknown>) {
  return comTrava(db, acesso, async () => {
    const plano = await planoDoAcesso(db, acesso, env, buscar);
    if (plano.assinatura !== assinatura) throw new Error('O IXC ou o app mudou desde a simulação. Simule de novo e confira antes de gravar.');
    if (plano.bloqueios?.length) throw new Error(`Gravação recusada: ${plano.bloqueios.length} pagamento(s) cuja saída do extrato já está conciliada (criar duplicaria o total do mês): ${plano.bloqueios.map(b => `${b.descricao} (${b.valor.toFixed(2)} em ${b.pagamento})`).join('; ')}. Nada foi gravado.`);
    const r = await gravarOperacoes(db, [...plano.operacoes, ...plano.situacoes]);
    const avisosCredito: string[] = [];
    if (creditoFicha) {
      const falhas = new Set(r.falhas.map(f => f.id));
      for (const o of plano.operacoes) {
        if (falhas.has(o.id) || !ehContaFicha(String(o.dados?.banco ?? ''))) continue;
        try { await creditoFicha(o.id); }
        catch (e) { avisosCredito.push(`Crédito da ficha não ajustado (${o.descricao}): ${e instanceof Error ? e.message : 'erro'}`); }
      }
    }
    return avisosCredito.length ? { ...r, avisosCredito } : r;
  });
}

/** Crédito de um lançamento "Ficha Sócio": a rotina do app, com a chave de serviço (só administrador grava a ficha). */
export async function creditoDaFichaNoServidor(context: { supabase: any; userId: string }, id: string, opcoes: { sistema?: boolean } = {}) {
  const { executarSincronizarCreditoFicha } = await import('./ficha-credito.functions');
  const admin = (await import('@/integrations/supabase/client.server')).supabaseAdmin as any;
  return executarSincronizarCreditoFicha(context, { id }, admin, opcoes);
}

/** Vínculo: grava só o bloco ixc nos pares confirmados (versão conferida) e, sem falhas, marca o vínculo do acesso
 *  como concluído. Cada par precisa estar entre os propostos (par único ou candidato da revisão). */
export async function confirmarPares(db: Db, acesso: AcessoChave, plano: PlanoSincronizacao, pares: { ixcId: string; appId: string; versao: string; manual?: boolean }[], agora = new Date().toISOString()) {
  if (plano.vinculoConcluido || !plano.vinculo) throw new Error('O vínculo deste acesso já foi concluído.');
  const v = plano.vinculo;
  const r: ResultadoGravacao = { gravadas: 0, falhas: [] };
  const usadosApp = new Set<string>(); const usadosIxc = new Set<string>();
  for (const p of pares) {
    // Par proposto (único ou da revisão) ou, marcado como manual, "Só no IXC" × "Só no app" da mesma empresa.
    const item = p.manual ? parManualValido(v, p.ixcId, p.appId)
      : v.pares.find(x => x.ixcId === p.ixcId && x.appId === p.appId) ?? v.revisao.find(x => x.ixcId === p.ixcId && x.candidatos.some(c => c.appId === p.appId));
    if (!item || usadosApp.has(p.appId) || usadosIxc.has(p.ixcId)) { r.falhas.push({ id: p.appId, descricao: p.ixcId, motivo: 'Par não proposto pela simulação ou repetido' }); continue; }
    usadosApp.add(p.appId); usadosIxc.add(p.ixcId);
    const { data: atual, error: e1 } = await db.from('movimentos').select('id, dados, updated_at').eq('id', p.appId).maybeSingle();
    if (e1 || !atual || atual.updated_at !== p.versao || atual.dados?.ixc) { r.falhas.push({ id: p.appId, descricao: String(atual?.dados?.item ?? p.appId), motivo: 'O lançamento mudou desde a simulação; nada foi gravado' }); continue; }
    const { data: salvo, error } = await db.from('movimentos').update({ dados: dadosDoVinculo(atual.dados, acesso, { ixcId: p.ixcId, documento: item.documento, plano: item.plano }, agora), updated_at: agora }).eq('id', p.appId).eq('updated_at', p.versao).select('id');
    if (error || !salvo?.length) r.falhas.push({ id: p.appId, descricao: String(atual.dados?.item ?? p.appId), motivo: 'O lançamento mudou durante a gravação; nada foi sobrescrito' });
    else r.gravadas++;
  }
  let concluido = false;
  if (!r.falhas.length) {
    const { error } = await db.from('catalogos').insert({ id: idVinculo(acesso), tipo: 'ixc_vinculo', posicao: 0, dados: { acesso, concluidoEm: agora, pares: r.gravadas } });
    concluido = !error;
  }
  return { ...r, concluido };
}

export const confirmarVinculoIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ acesso: acessoValido, pares: z.array(z.object({ ixcId: z.string(), appId: z.string(), versao: z.string(), manual: z.boolean().optional() })) }).parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    exigirGravacaoLiberada(!GRAVACAO_IXC.despesas);
    return comTrava(context.supabase, data.acesso, async () => {
      const plano = await planoDoAcesso(context.supabase, data.acesso, process.env, fetch as unknown as Buscar);
      return confirmarPares(context.supabase, data.acesso, plano, data.pares);
    });
  });

// ---------- De-para dos planos do IXC (admin) ----------
const mesmoDePara = (a: DeParaPlano | null | undefined, b: DeParaPlano | null | undefined) =>
  (a?.classificacao ?? '') === (b?.classificacao ?? '') && (a?.planoContas ?? '') === (b?.planoContas ?? '') && !!a?.pelaDescricao === !!b?.pelaDescricao;

/** Grava (ou limpa, com `valor` null) o de-para "plano IXC → Classificação · Plano" de um acesso em catalogos (tipo
 *  de_para_plano_ixc, uma linha por acesso e id). Só planos de despesa que existem no catálogo do app (grava a grafia do
 *  catálogo). Confere a versão: se o de-para atual não for o `antes` que a tela mostrava, recusa sem gravar. */
export async function salvarDeParaPlano(db: Db, acesso: AcessoChave, planoIxc: string, valor: DeParaPlano | null, antes: DeParaPlano | null, nomeIxc = ''): Promise<DeParaPlano | null> {
  const { data: linhas, error } = await db.from('catalogos').select('id, dados').eq('tipo', TIPO_DE_PARA_PLANO).eq('dados->>acesso', acesso).eq('dados->>planoIxc', planoIxc);
  if (error) throw new Error('Não foi possível ler o de-para dos planos.');
  const atual = (linhas ?? [])[0] as { id: string; dados: any } | undefined;
  const atualDp: DeParaPlano | null = atual ? linhaDePara(atual.dados ?? {}) : null;
  if (!mesmoDePara(atualDp, antes)) throw new Error('O de-para deste plano foi alterado por outra pessoa. Simule de novo antes de alterar.');
  if (!valor) {
    for (const l of linhas ?? []) {
      const { error: e } = await db.from('catalogos').delete().eq('id', l.id);
      if (e) throw new Error('Não foi possível limpar o de-para.');
    }
    return null;
  }
  // "Classificar pela descrição": sem plano fixo (o plano de cada título sai da escolha, do fornecedor ou do classificador).
  let dados: Record<string, unknown>; let resultado: DeParaPlano;
  if (valor.pelaDescricao) {
    dados = { acesso, planoIxc, pelaDescricao: true, classificacao: '', planoContas: '', ...(nomeIxc ? { nomeIxc } : {}) };
    resultado = { classificacao: '', planoContas: '', pelaDescricao: true };
  } else {
    if (!classificacaoDeDespesa(valor.classificacao)) throw new Error('Escolha um plano de despesa.');
    const { data: cats, error: e2 } = await db.from('catalogos').select('dados').in('tipo', ['plano_despesas', 'plano_personalizado']);
    if (e2) throw new Error('Não foi possível ler o plano de contas.');
    const planosApp = corrigirPlanos((cats ?? []).map((c: any) => c.dados)).map((p: any) => ({ nome: String(p.nome ?? ''), categoria: String(p.categoria ?? '') })).filter(p => p.nome && p.categoria);
    const plano = planoDoDePara(valor, planosApp);
    if (!plano) throw new Error('Plano fora do plano de despesas do app.');
    dados = { acesso, planoIxc, classificacao: plano.categoria, planoContas: plano.nome, ...(nomeIxc ? { nomeIxc } : {}) };
    resultado = { classificacao: plano.categoria, planoContas: plano.nome };
  }
  const { error: e3 } = atual
    ? await db.from('catalogos').update({ dados }).eq('id', atual.id)
    : await db.from('catalogos').insert({ tipo: TIPO_DE_PARA_PLANO, posicao: 0, dados });
  if (e3) throw new Error('Não foi possível gravar o de-para.');
  return resultado;
}

/** De-para de planos: plano de despesa (classificação e plano) ou "classificar pela descrição". */
const deParaValido = z.object({ classificacao: z.string().max(200), planoContas: z.string().max(200), pelaDescricao: z.boolean().optional() })
  .refine(v => !!v.pelaDescricao || (!!v.classificacao && !!v.planoContas), 'Escolha um plano de despesa ou "classificar pela descrição".');
export const salvarDeParaPlanoIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ acesso: acessoValido, planoIxc: z.string().regex(/^\d{1,11}$/), valor: deParaValido.nullable(), antes: deParaValido.nullable(), nomeIxc: z.string().max(200).optional() }).parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    return { dePara: await salvarDeParaPlano(context.supabase, data.acesso, data.planoIxc, data.valor, data.antes, data.nomeIxc ?? '') };
  });

// ---------- Importar a planilha de de-para dos planos (admin) ----------
export const TIPO_BACKUP_DE_PARA = 'de_para_plano_ixc_backup';
/** De-para atual dos dois acessos e os planos de despesa do catálogo (para a prévia e a gravação). */
async function deParaECatalogo(db: Db): Promise<{ atual: Record<AcessoChave, Map<string, DeParaPlano>>; catalogo: { nome: string; categoria: string }[] }> {
  const { data: cats, error } = await db.from('catalogos').select('id, tipo, dados').in('tipo', [TIPO_DE_PARA_PLANO, 'plano_despesas', 'plano_personalizado']);
  if (error) throw new Error('Não foi possível ler o de-para e o plano de contas.');
  const atual: Record<AcessoChave, Map<string, DeParaPlano>> = { ibl: new Map(), mlnet: new Map() };
  for (const c of cats ?? []) {
    if (c.tipo !== TIPO_DE_PARA_PLANO || !(c.dados?.acesso in atual) || !c.dados?.planoIxc) continue;
    atual[c.dados.acesso as AcessoChave].set(String(c.dados.planoIxc), linhaDePara(c.dados));
  }
  const catalogo = corrigirPlanos((cats ?? []).filter((c: any) => c.tipo !== TIPO_DE_PARA_PLANO).map((c: any) => c.dados))
    .map((p: any) => ({ nome: String(p.nome ?? ''), categoria: String(p.categoria ?? '') })).filter(p => p.nome && p.categoria);
  return { atual, catalogo };
}

export async function previaImportacaoPlanos(db: Db, linhas: LinhaImportada[]): Promise<ItemPreviaPlano[]> {
  const { atual, catalogo } = await deParaECatalogo(db);
  return previaDeParaPlanos(linhas, atual, catalogo);
}

/** Grava os itens "novo" e "altera" da prévia conferida na tela: refaz a prévia no servidor, recusa o item cujo de-para
 *  atual mudou desde a prévia, guarda antes um backup (catalogos, tipo de_para_plano_ixc_backup, com o valor anterior
 *  de cada item) e grava um por um, esperando cada gravação. */
export async function gravarImportacaoPlanos(db: Db, linhas: LinhaImportada[], conferidos: { acesso: AcessoChave; planoIxc: string; antes: DeParaPlano | null; depois: DeParaPlano }[], por: string, agora = new Date().toISOString()) {
  const previa = await previaImportacaoPlanos(db, linhas);
  const r: { gravadas: number; falhas: { acesso: string; planoIxc: string; motivo: string }[]; backupId?: string } = { gravadas: 0, falhas: [] };
  const aGravar: { acesso: AcessoChave; planoIxc: string; antes: DeParaPlano | null; depois: DeParaPlano }[] = [];
  for (const c of conferidos) {
    const p = previa.find(x => x.acesso === c.acesso && x.planoIxc === c.planoIxc);
    const igual = mesmoDePara;
    if (!p || (p.acao !== 'novo' && p.acao !== 'alterar') || !igual(p.depois, c.depois)) { r.falhas.push({ acesso: c.acesso, planoIxc: c.planoIxc, motivo: 'A linha não está na prévia como novo/altera; refaça a prévia' }); continue; }
    if (!igual(p.antes, c.antes)) { r.falhas.push({ acesso: c.acesso, planoIxc: c.planoIxc, motivo: 'O de-para atual mudou desde a prévia; nada foi gravado' }); continue; }
    aGravar.push({ acesso: c.acesso, planoIxc: c.planoIxc, antes: p.antes, depois: p.depois! });
  }
  if (!aGravar.length) return r;
  const { data: bk, error: eb } = await db.from('catalogos').insert({ tipo: TIPO_BACKUP_DE_PARA, posicao: 0, dados: { em: agora, por, itens: aGravar.map(({ acesso, planoIxc, antes }) => ({ acesso, planoIxc, antes })) } }).select('id');
  if (eb) throw new Error('Não foi possível guardar o backup do de-para; nada foi gravado.');
  r.backupId = String(bk?.[0]?.id ?? '');
  for (const g of aGravar) {
    try { await salvarDeParaPlano(db, g.acesso, g.planoIxc, g.depois, g.antes); r.gravadas++; }
    catch (e) { r.falhas.push({ acesso: g.acesso, planoIxc: g.planoIxc, motivo: e instanceof Error ? e.message : 'Não foi possível gravar' }); }
  }
  return r;
}

const linhaImportada = z.object({ linha: z.number(), acessoTexto: z.string().max(100), acesso: acessoValido.nullable(), planoIxc: z.string().max(40), classificacao: z.string().max(200), planoContas: z.string().max(200) });
export const previaDeParaPlanosIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ linhas: z.array(linhaImportada).max(5000) }).parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    return { itens: await previaImportacaoPlanos(context.supabase, data.linhas) };
  });
export const gravarDeParaPlanosIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ linhas: z.array(linhaImportada).max(5000), conferidos: z.array(z.object({ acesso: acessoValido, planoIxc: z.string().regex(/^\d{1,11}$/), antes: deParaValido.nullable(), depois: deParaValido })).max(5000) }).parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    return gravarImportacaoPlanos(context.supabase, data.linhas, data.conferidos, context.userId);
  });

// ---------- Escolha do analista por título (DESPESA PADRÃO) ----------
/** Grava (ou limpa, com `valor` null) o plano escolhido na tela para um título de plano "classificar pela descrição". */
export async function salvarEscolhaTitulo(db: Db, acesso: AcessoChave, ixcId: string, valor: DeParaPlano | null): Promise<DeParaPlano | null> {
  const { data: linhas, error } = await db.from('catalogos').select('id').eq('tipo', TIPO_ESCOLHA_TITULO).eq('dados->>acesso', acesso).eq('dados->>ixcId', ixcId);
  if (error) throw new Error('Não foi possível ler a escolha do título.');
  const atual = (linhas ?? [])[0] as { id: string } | undefined;
  if (!valor) {
    for (const l of linhas ?? []) { const { error: e } = await db.from('catalogos').delete().eq('id', l.id); if (e) throw new Error('Não foi possível limpar a escolha.'); }
    return null;
  }
  const { data: cats, error: e2 } = await db.from('catalogos').select('dados').in('tipo', ['plano_despesas', 'plano_personalizado']);
  if (e2) throw new Error('Não foi possível ler o plano de contas.');
  const planosApp = corrigirPlanos((cats ?? []).map((c: any) => c.dados)).map((p: any) => ({ nome: String(p.nome ?? ''), categoria: String(p.categoria ?? '') })).filter(p => p.nome && p.categoria);
  const plano = planoDoDePara(valor, planosApp);
  if (!plano) throw new Error('Escolha um plano de despesa do app.');
  const dados = { acesso, ixcId, classificacao: plano.categoria, planoContas: plano.nome };
  const { error: e3 } = atual
    ? await db.from('catalogos').update({ dados }).eq('id', atual.id)
    : await db.from('catalogos').insert({ tipo: TIPO_ESCOLHA_TITULO, posicao: 0, dados });
  if (e3) throw new Error('Não foi possível gravar a escolha do título.');
  return { classificacao: plano.categoria, planoContas: plano.nome };
}

const escolhaValida = z.object({ classificacao: z.string().min(1).max(200), planoContas: z.string().min(1).max(200) });
export const salvarEscolhaTituloIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ acesso: acessoValido, ixcId: z.string().regex(/^\d{1,11}$/), valor: escolhaValida.nullable() }).parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    return { escolha: await salvarEscolhaTitulo(context.supabase, data.acesso, data.ixcId, data.valor) };
  });

// ---------- De-para das contas de pagamento do IXC (admin) ----------
export const TIPO_BACKUP_DE_PARA_CONTA = 'de_para_conta_ixc_backup';
/** De-para atual dos dois acessos (conta do IXC → "Conta do app") e as opções válidas (contas bancárias ativas do app). */
async function deParaContasEOpcoes(db: Db): Promise<{ atual: Record<AcessoChave, Map<string, string>>; opcoes: string[] }> {
  const { data: cats, error } = await db.from('catalogos').select('id, tipo, dados').eq('tipo', TIPO_DE_PARA_CONTA);
  if (error) throw new Error('Não foi possível ler o de-para das contas.');
  const atual: Record<AcessoChave, Map<string, string>> = { ibl: new Map(), mlnet: new Map() };
  for (const c of cats ?? []) {
    if (!(c.dados?.acesso in atual) || !c.dados?.contaIxc) continue;
    atual[c.dados.acesso as AcessoChave].set(String(c.dados.contaIxc), String(c.dados.contaApp ?? ''));
  }
  const { data: bancos, error: e2 } = await db.from('bancos').select('id, dados');
  if (e2) throw new Error('Não foi possível ler as contas do app.');
  const nomes = (bancos ?? []).map((b: any) => b.dados ?? {}).filter((d: any) => d.nome && d.ativa !== false && (d.tipo ?? 'banco') === 'banco').map((d: any) => String(d.nome));
  return { atual, opcoes: opcoesContaApp(nomes) };
}

export async function previaImportacaoContas(db: Db, linhas: LinhaContaImportada[]): Promise<ItemPreviaConta[]> {
  const { atual, opcoes } = await deParaContasEOpcoes(db);
  return previaDeParaContas(linhas, atual, opcoes);
}

/** Grava os itens "novo" e "altera" da prévia conferida na tela: refaz a prévia, recusa o item cujo de-para atual mudou
 *  desde a prévia, guarda o backup (catalogos, tipo de_para_conta_ixc_backup, com o valor anterior de cada item) e grava um
 *  por um, esperando cada gravação. Só admin (o chamador confere). */
export async function gravarImportacaoContas(db: Db, linhas: LinhaContaImportada[], conferidos: { acesso: AcessoChave; contaIxc: string; antes: string | null; depois: string }[], por: string, agora = new Date().toISOString()) {
  const previa = await previaImportacaoContas(db, linhas);
  const r: { gravadas: number; falhas: { acesso: string; contaIxc: string; motivo: string }[]; backupId?: string } = { gravadas: 0, falhas: [] };
  const aGravar: { acesso: AcessoChave; contaIxc: string; antes: string | null; depois: string }[] = [];
  for (const c of conferidos) {
    const p = previa.find(x => x.acesso === c.acesso && x.contaIxc === c.contaIxc);
    if (!p || (p.acao !== 'novo' && p.acao !== 'alterar') || p.depois !== c.depois) { r.falhas.push({ acesso: c.acesso, contaIxc: c.contaIxc, motivo: 'A linha não está na prévia como novo/altera; refaça a prévia' }); continue; }
    if ((p.antes ?? null) !== (c.antes ?? null)) { r.falhas.push({ acesso: c.acesso, contaIxc: c.contaIxc, motivo: 'O de-para atual mudou desde a prévia; nada foi gravado' }); continue; }
    aGravar.push({ acesso: c.acesso, contaIxc: c.contaIxc, antes: p.antes, depois: p.depois! });
  }
  if (!aGravar.length) return r;
  const { data: bk, error: eb } = await db.from('catalogos').insert({ tipo: TIPO_BACKUP_DE_PARA_CONTA, posicao: 0, dados: { em: agora, por, itens: aGravar.map(({ acesso, contaIxc, antes }) => ({ acesso, contaIxc, antes })) } }).select('id');
  if (eb) throw new Error('Não foi possível guardar o backup do de-para das contas; nada foi gravado.');
  r.backupId = String(bk?.[0]?.id ?? '');
  for (const g of aGravar) {
    try { await salvarDeParaConta(db, g.acesso, g.contaIxc, g.depois, g.antes); r.gravadas++; }
    catch (e) { r.falhas.push({ acesso: g.acesso, contaIxc: g.contaIxc, motivo: e instanceof Error ? e.message : 'Não foi possível gravar' }); }
  }
  return r;
}

/** Grava (ou limpa, com `valor` null) o de-para de uma conta do IXC de um acesso (uma linha por acesso e conta). Recusa
 *  se o valor atual não for o `antes` que a tela mostrava. Só aceita opções válidas (contas do app, Dinheiro, especiais). */
export async function salvarDeParaConta(db: Db, acesso: AcessoChave, contaIxc: string, valor: string | null, antes: string | null, nomeIxc = ''): Promise<string | null> {
  const { data: linhas, error } = await db.from('catalogos').select('id, dados').eq('tipo', TIPO_DE_PARA_CONTA).eq('dados->>acesso', acesso).eq('dados->>contaIxc', contaIxc);
  if (error) throw new Error('Não foi possível ler o de-para da conta.');
  const atual = (linhas ?? [])[0] as { id: string; dados: any } | undefined;
  const atualValor = atual ? String(atual.dados?.contaApp ?? '') : null;
  if ((atualValor ?? null) !== (antes ?? null)) throw new Error('O de-para desta conta foi alterado por outra pessoa. Confira a prévia de novo.');
  if (!valor) {
    for (const l of linhas ?? []) { const { error: e } = await db.from('catalogos').delete().eq('id', l.id); if (e) throw new Error('Não foi possível limpar o de-para da conta.'); }
    return null;
  }
  const { opcoes } = await deParaContasEOpcoes(db);
  const opcao = opcoes.find(o => o.toUpperCase() === valor.toUpperCase());
  if (!opcao) throw new Error(`"${valor}" não é conta do app, Dinheiro nem valor especial.`);
  const dados = { acesso, contaIxc, contaApp: opcao, ...(nomeIxc ? { nomeIxc } : {}) };
  const { error: e3 } = atual
    ? await db.from('catalogos').update({ dados }).eq('id', atual.id)
    : await db.from('catalogos').insert({ tipo: TIPO_DE_PARA_CONTA, posicao: 0, dados });
  if (e3) throw new Error('Não foi possível gravar o de-para da conta.');
  return opcao;
}

const linhaConta = z.object({ linha: z.number(), acessoTexto: z.string().max(100), acesso: acessoValido.nullable(), contaIxc: z.string().max(40), nomeIxc: z.string().max(200), contaApp: z.string().max(200) });
export const previaDeParaContasIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ linhas: z.array(linhaConta).max(5000) }).parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    return { itens: await previaImportacaoContas(context.supabase, data.linhas) };
  });
export const gravarDeParaContasIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    linhas: z.array(linhaConta).max(5000),
    conferidos: z.array(z.object({ acesso: acessoValido, contaIxc: z.string().regex(/^\d{1,11}$/), antes: z.string().max(200).nullable(), depois: z.string().min(1).max(200) })).max(5000),
  }).parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    return gravarImportacaoContas(context.supabase, data.linhas, data.conferidos, context.userId);
  });

// ---------- Possível Ficha Sócio: decisão do analista (admin) ----------
export const TIPO_FICHA_DECISAO = 'ixc_ficha_decisao';
/** Grava a decisão do título (chave `t:<id>`) e, se pedido, a das parcelas da mesma descrição base (`b:<base>`). Sem
 *  decisão: apaga. Só "ficha" aceita sócio da lista (socios.ts). */
export async function salvarDecisaoFicha(db: Db, acesso: AcessoChave, ixcId: string, descricao: string, decisao: DecisaoFicha | null, aplicarParcelas: boolean): Promise<void> {
  if (decisao?.decisao === 'ficha' && !(SOCIOS_VALIDOS as readonly string[]).includes(decisao.socio ?? '')) throw new Error('Escolha o sócio da Ficha Sócio.');
  const chaves = [`t:${ixcId}`];
  if (aplicarParcelas) {
    const base = baseDaDescricao(descricao);
    if (!base) throw new Error('Descrição sem texto para aplicar às parcelas.');
    chaves.push(`b:${base}`);
  }
  for (const chave of chaves) {
    const { data: linhas, error } = await db.from('catalogos').select('id').eq('tipo', TIPO_FICHA_DECISAO).eq('dados->>acesso', acesso).eq('dados->>chave', chave);
    if (error) throw new Error('Não foi possível ler a decisão da Ficha Sócio.');
    const atual = (linhas ?? [])[0] as { id: string } | undefined;
    if (!decisao) {
      for (const l of linhas ?? []) { const { error: e } = await db.from('catalogos').delete().eq('id', l.id); if (e) throw new Error('Não foi possível apagar a decisão.'); }
      continue;
    }
    const dados = { acesso, chave, decisao: decisao.decisao, ...(decisao.decisao === 'ficha' ? { socio: decisao.socio } : {}) };
    const { error: e2 } = atual
      ? await db.from('catalogos').update({ dados }).eq('id', atual.id)
      : await db.from('catalogos').insert({ tipo: TIPO_FICHA_DECISAO, posicao: 0, dados });
    if (e2) throw new Error('Não foi possível gravar a decisão da Ficha Sócio.');
  }
}

const decisaoValida = z.object({ decisao: z.enum(['ficha', 'normal']), socio: z.string().max(200).optional() });
export const salvarDecisaoFichaIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ acesso: acessoValido, ixcId: z.string().regex(/^\d{1,11}$/), descricao: z.string().max(500), decisao: decisaoValida.nullable(), aplicarParcelas: z.boolean() }).parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    await salvarDecisaoFicha(context.supabase, data.acesso, data.ixcId, data.descricao, data.decisao, data.aplicarParcelas);
    return { ok: true };
  });

// ---------- Possível duplicidade (admin) ----------
/** Decisão de um título do IXC sobre os lançamentos do app parecidos (tipo ixc_duplicidade). "mesmo" guarda um só
 *  lançamento e substitui as decisões anteriores do título; "diferente" guarda os informados. Vale nas próximas simulações. */
export async function salvarDuplicidade(db: Db, acesso: AcessoChave, ixcId: string, appIds: string[], decisao: DecisaoDuplicidade): Promise<void> {
  const { data: linhas, error } = await db.from('catalogos').select('id, dados').eq('tipo', TIPO_DUPLICIDADE).eq('dados->>acesso', acesso).eq('dados->>ixcId', ixcId);
  if (error) throw new Error('Não foi possível ler a decisão de duplicidade.');
  const alvo = decisao === 'mesmo' ? appIds.slice(0, 1) : appIds;
  for (const l of linhas ?? []) {
    const appAtual = String((l.dados as any)?.appId ?? '');
    if (decisao === 'mesmo' || alvo.includes(appAtual)) {
      const { error: e } = await db.from('catalogos').delete().eq('id', l.id);
      if (e) throw new Error('Não foi possível atualizar a decisão de duplicidade.');
    }
  }
  for (const appId of alvo) {
    const { error: e2 } = await db.from('catalogos').insert({ tipo: TIPO_DUPLICIDADE, posicao: 0, dados: { acesso, ixcId, appId, decisao } });
    if (e2) throw new Error('Não foi possível gravar a decisão de duplicidade.');
  }
}
const duplicidadeValida = z.object({ acesso: acessoValido, ixcId: z.string().regex(/^\d{1,11}$/), appIds: z.array(z.string().min(1).max(64)).min(1).max(50), decisao: z.enum(['mesmo', 'diferente']) });
export const salvarDuplicidadeIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => duplicidadeValida.parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    await salvarDuplicidade(context.supabase, data.acesso, data.ixcId, data.appIds, data.decisao);
    return { ok: true };
  });

/** Cópia criada pelo IXC: confere a versão e se nada aponta para ela (vinculadoA). Erro se não bater. */
async function copiaConferida(db: Db, acesso: AcessoChave, ixcId: string, copiaId: string, copiaVersao: string) {
  const { data: copia, error } = await db.from('movimentos').select('id, dados, updated_at').eq('id', copiaId).maybeSingle();
  if (error || !copia || copia.updated_at !== copiaVersao || String(copia.dados?.ixc?.id ?? '') !== ixcId || copia.dados?.ixc?.acesso !== acesso)
    throw new Error('O lançamento criado pelo IXC mudou desde a simulação; nada foi gravado.');
  const { data: presos, error: e2 } = await db.from('movimentos').select('id').eq('dados->>vinculadoA', copiaId);
  if (e2) throw new Error('Não foi possível conferir o lançamento criado pelo IXC.');
  if ((presos ?? []).length) throw new Error('O lançamento criado pelo IXC está ligado a outro lançamento; não foi excluído.');
  return copia;
}
/** "É o mesmo": liga o lançamento do extrato ao título (bloco ixc, versão conferida) e exclui a cópia criada pelo IXC.
 *  A exclusão fica na auditoria do banco. A decisão "mesmo" é gravada. */
export async function vincularCopiaIxc(db: Db, acesso: AcessoChave, a: { ixcId: string; copiaId: string; copiaVersao: string; appId: string; appVersao: string }, agora = new Date().toISOString()): Promise<void> {
  const copia = await copiaConferida(db, acesso, a.ixcId, a.copiaId, a.copiaVersao);
  const { data: app, error: e1 } = await db.from('movimentos').select('id, dados, updated_at').eq('id', a.appId).maybeSingle();
  if (e1 || !app || app.updated_at !== a.appVersao || app.dados?.ixc) throw new Error('O lançamento do extrato mudou desde a simulação; nada foi gravado.');
  const { data: salvo, error: e2 } = await db.from('movimentos')
    .update({ dados: dadosDoVinculo(app.dados, acesso, { ixcId: a.ixcId, documento: String(copia.dados?.ixc?.documento ?? ''), plano: copia.dados?.ixc?.plano }, agora), updated_at: agora })
    .eq('id', a.appId).eq('updated_at', a.appVersao).select('id');
  if (e2 || !salvo?.length) throw new Error('O lançamento do extrato mudou durante a gravação; nada foi sobrescrito.');
  const { data: excluida, error: e3 } = await db.from('movimentos').delete().eq('id', a.copiaId).eq('updated_at', a.copiaVersao).select('id');
  if (e3 || !excluida?.length) throw new Error('O vínculo foi gravado, mas a cópia do IXC não pôde ser excluída (ela mudou). Simule de novo.');
  await salvarDuplicidade(db, acesso, a.ixcId, [a.appId], 'mesmo');
}
/** "Ignorar": exclui a cópia criada pelo IXC e grava o título como ignorado (lido, nunca criado nem atualizado). */
export async function ignorarTituloCopia(db: Db, acesso: AcessoChave, a: { ixcId: string; copiaId: string; copiaVersao: string }, extra: Record<string, unknown> = {}): Promise<void> {
  await copiaConferida(db, acesso, a.ixcId, a.copiaId, a.copiaVersao);
  const { data: excluida, error: e1 } = await db.from('movimentos').delete().eq('id', a.copiaId).eq('updated_at', a.copiaVersao).select('id');
  if (e1 || !excluida?.length) throw new Error('A cópia do IXC mudou durante a exclusão; nada foi ignorado.');
  const { data: ja, error: e2 } = await db.from('catalogos').select('id').eq('tipo', TIPO_IGNORADO).eq('dados->>acesso', acesso).eq('dados->>ixcId', a.ixcId);
  if (e2) throw new Error('Não foi possível ler os títulos ignorados.');
  if (!(ja ?? []).length) {
    const { error: e3 } = await db.from('catalogos').insert({ tipo: TIPO_IGNORADO, posicao: 0, dados: { acesso, ixcId: a.ixcId, ...extra } });
    if (e3) throw new Error('Não foi possível gravar o título como ignorado.');
  }
}
const copiaValida = z.object({ acesso: acessoValido, ixcId: z.string().regex(/^\d{1,11}$/), copiaId: z.string().min(1).max(64), copiaVersao: z.string().min(1) });
/** Conferência da cópia contra a simulação atual (lista de revisão) antes de gravar. */
async function revisaoAtual(db: Db, acesso: AcessoChave, ixcId: string, copiaId: string, copiaVersao: string) {
  const plano = await planoDoAcesso(db, acesso, process.env, fetch as unknown as Buscar);
  const item = plano.revisaoCopias.find(r => r.ixcId === ixcId && r.copia.id === copiaId && r.copia.versao === copiaVersao)
    ?? plano.pagasSemPar.find(r => r.ixcId === ixcId && r.copia.id === copiaId && r.copia.versao === copiaVersao);
  if (!item) throw new Error('Este lançamento não está mais na revisão. Simule de novo.');
  return item;
}
/** "Manter (é despesa nova)": a cópia fica como está e o título não volta a aparecer na conferência. */
export async function manterTituloCopia(db: Db, acesso: AcessoChave, a: { ixcId: string; copiaId: string; copiaVersao: string }): Promise<void> {
  await copiaConferida(db, acesso, a.ixcId, a.copiaId, a.copiaVersao);
  const { data: ja, error } = await db.from('catalogos').select('id').eq('tipo', TIPO_MANTER).eq('dados->>acesso', acesso).eq('dados->>ixcId', a.ixcId);
  if (error) throw new Error('Não foi possível ler a decisão de manter.');
  if (!(ja ?? []).length) {
    const { error: e2 } = await db.from('catalogos').insert({ tipo: TIPO_MANTER, posicao: 0, dados: { acesso, ixcId: a.ixcId } });
    if (e2) throw new Error('Não foi possível gravar a decisão de manter.');
  }
}
export const manterCopiaIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => copiaValida.parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    exigirGravacaoLiberada(!GRAVACAO_IXC.despesas);
    return comTrava(context.supabase, data.acesso, async () => {
      await revisaoAtual(context.supabase, data.acesso, data.ixcId, data.copiaId, data.copiaVersao);
      await manterTituloCopia(context.supabase, data.acesso, data);
      return { ok: true };
    });
  });
export const resolverCopiaIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => copiaValida.extend({ appId: z.string().min(1).max(64), appVersao: z.string().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    exigirGravacaoLiberada(!GRAVACAO_IXC.despesas);
    return comTrava(context.supabase, data.acesso, async () => {
      const item = await revisaoAtual(context.supabase, data.acesso, data.ixcId, data.copiaId, data.copiaVersao);
      const extrato = ('extratos' in item ? item.extratos : []).find((x: { appId: string; versao: string }) => x.appId === data.appId && x.versao === data.appVersao);
      if (!extrato) throw new Error('O lançamento do extrato não é mais candidato. Simule de novo.');
      await vincularCopiaIxc(context.supabase, data.acesso, data);
      return { ok: true };
    });
  });
export const ignorarCopiaIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => copiaValida.parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    exigirGravacaoLiberada(!GRAVACAO_IXC.despesas);
    return comTrava(context.supabase, data.acesso, async () => {
      await revisaoAtual(context.supabase, data.acesso, data.ixcId, data.copiaId, data.copiaVersao);
      await ignorarTituloCopia(context.supabase, data.acesso, data);
      return { ok: true };
    });
  });

/** Simulação do modo mês (só leitura, nada é gravado): período lido e quantos títulos vieram por vencimento e por data de
 *  pagamento, para conferir o filtro por data_pagamento no IXC antes de ligar a sincronização automática. */
export const simularLeituraMesIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ acesso: acessoValido }).parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    try {
      const p = await planoDoAcesso(context.supabase, data.acesso, process.env, fetch as unknown as Buscar, new Date().toISOString(), fetch as unknown as BuscarIp, 'mes');
      return { acesso: data.acesso, leitura: p.leitura, completo: p.completo };
    } catch (e) {
      throw new Error(e instanceof ErroIxc || (e instanceof Error && /app|catálogos/.test(e.message)) ? e.message : 'Não foi possível ler o IXC.');
    }
  });

/** Liga um lançamento do extrato ao título do IXC (bloco ixc, versão conferida). Conciliação, conta, valor e plano ficam. */
/** Escolha de uma das saídas (duas ou mais): concilia o par, despesa (criada na simulação ou já no app) e a linha escolhida.
 *  Linha primeiro: se a despesa falhar, ela segue aguardando e aparece de novo como possível duplicidade (nada some). */
export async function conciliarEscolhaIxc(db: Db, acesso: AcessoChave, plano: PlanoSincronizacao, a: { ixcId: string; appId: string; appVersao: string }, agora = new Date().toISOString()): Promise<void> {
  const { data: linha, error: e1 } = await db.from('movimentos').select('id, dados, updated_at').eq('id', a.appId).maybeSingle();
  if (e1 || !linha || linha.updated_at !== a.appVersao || !linhaPendente(linha.dados)) throw new Error('O lançamento do extrato mudou desde a simulação; nada foi gravado.');
  const chave = chaveParIxc(acesso, a.ixcId);
  const pagamento = (d: Record<string, any>) => String(d.dataPagamento ?? '').slice(0, 10);
  const criar = plano.operacoes.find(o => o.tipo === 'criar' && o.ixcId === a.ixcId && o.recurso === RECURSO.apagar);
  let despesa: Operacao;
  if (criar) {
    despesa = { ...criar, dados: dadosDespesaComExtrato(criar.dados, linha.dados, chave, agora, pagamento(criar.dados), true) };
  } else {
    const id = idDeterministico(acesso, RECURSO.apagar, a.ixcId);
    const { data: atual, error: e2 } = await db.from('movimentos').select('id, dados, updated_at').eq('id', id).maybeSingle();
    if (e2 || !atual || (atual.dados as any)?.status === 'conciliado') throw new Error('A despesa do IXC não está mais pendente de extrato. Simule de novo.');
    despesa = { tipo: 'atualizar', id, recurso: RECURSO.apagar, ixcId: a.ixcId, descricao: String(atual.dados.item ?? ''), valor: Number(atual.dados.valor) || 0, versao: atual.updated_at,
      dados: dadosDespesaComExtrato(atual.dados as Record<string, any>, linha.dados, chave, agora, pagamento(atual.dados as Record<string, any>), true) };
  }
  // Despesa antes da linha do extrato: a linha só sai do total depois que a despesa está gravada.
  const ops: Operacao[] = [
    despesa,
    { tipo: 'atualizar', id: linha.id, recurso: RECURSO.apagar, ixcId: a.ixcId, descricao: String(linha.dados.item ?? ''), valor: Number(linha.dados.valor) || 0, versao: linha.updated_at, dados: { ...linha.dados, ...camposLinhaVinculada(linha.dados, chave, agora, despesa.id) }, dependeDe: [despesa.id] },
  ];
  const r = await gravarOperacoes(db, ops, agora);
  if (r.falhas.length) throw new Error(r.falhas[0]!.motivo);
}

/** "É o mesmo" depois do vínculo: grava o número do IXC no lançamento do app (mesma regra do vínculo: versão conferida,
 *  nada sobrescrito) e guarda a decisão. Só para possível duplicidade da simulação atual. */
export const vincularDuplicidadeIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ acesso: acessoValido, ixcId: z.string().regex(/^\d{1,11}$/), appId: z.string().min(1).max(64), versao: z.string().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    exigirGravacaoLiberada(!GRAVACAO_IXC.despesas);
    return comTrava(context.supabase, data.acesso, async () => {
      const plano = await planoDoAcesso(context.supabase, data.acesso, process.env, fetch as unknown as Buscar);
      const item = plano.possiveisDuplicidades.find(p => p.ixcId === data.ixcId && p.candidatos.some(c => c.appId === data.appId && c.versao === data.versao));
      if (!item) throw new Error('Esta possível duplicidade mudou ou não está mais na simulação. Simule de novo.');
      const { data: atual, error: e1 } = await context.supabase.from('movimentos').select('id, dados, updated_at').eq('id', data.appId).maybeSingle();
      const dadosAtuais = (atual?.dados ?? {}) as Record<string, any>;
      if (e1 || !atual || atual.updated_at !== data.versao || dadosAtuais.ixc) throw new Error('O lançamento do app mudou desde a simulação; nada foi gravado.');
      const agora = new Date().toISOString();
      const { data: salvo, error: e2 } = await context.supabase.from('movimentos')
        .update({ dados: dadosDoVinculo(dadosAtuais, data.acesso, { ixcId: data.ixcId, documento: item.documento, plano: item.plano }, agora), updated_at: agora })
        .eq('id', data.appId).eq('updated_at', data.versao).select('id');
      if (e2 || !salvo?.length) throw new Error('O lançamento mudou durante a gravação; nada foi sobrescrito.');
      await salvarDuplicidade(context.supabase, data.acesso, data.ixcId, [data.appId], 'mesmo');
      return { gravadas: 1 };
    });
  });

// ---------- Pago no IXC por conta bancária com duas ou mais saídas no extrato: a escolha da linha (admin) ----------
const linhaSeguranca = z.object({ acesso: acessoValido, ixcId: z.string().regex(/^\d{1,11}$/) });
export const ligarExtratoIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => linhaSeguranca.extend({ appId: z.string().min(1).max(64), appVersao: z.string().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    exigirGravacaoLiberada(!GRAVACAO_IXC.despesas);
    return comTrava(context.supabase, data.acesso, async () => {
      const plano = await planoDoAcesso(context.supabase, data.acesso, process.env, fetch as unknown as Buscar);
      const item = plano.escolhaExtrato.find(x => x.ixcId === data.ixcId);
      if (!item || !item.candidatos.some(c => c.appId === data.appId && c.versao === data.appVersao)) throw new Error('Esta escolha não está mais na simulação. Simule de novo.');
      await conciliarEscolhaIxc(context.supabase, data.acesso, plano, { ixcId: data.ixcId, appId: data.appId, appVersao: data.appVersao });
      return { ok: true };
    });
  });

// ---------- Regra dos recebimentos em dinheiro e termos de exclusão (admin, por acesso) ----------
async function gravarConfigAcesso(db: Db, tipo: string, acesso: string, dados: Record<string, unknown>): Promise<void> {
  const { data: linhas, error } = await db.from('catalogos').select('id').eq('tipo', tipo).eq('dados->>acesso', acesso);
  if (error) throw new Error('Não foi possível ler a configuração.');
  const atual = (linhas ?? [])[0] as { id: string } | undefined;
  const { error: e2 } = atual
    ? await db.from('catalogos').update({ dados }).eq('id', atual.id)
    : await db.from('catalogos').insert({ tipo, posicao: 0, dados });
  if (e2) throw new Error('Não foi possível gravar a configuração.');
}
/** Termos de exclusão da regra A para um acesso (ML e IBL podem ter listas diferentes). Lista vazia = sem exclusões. */
export async function salvarExclusoesReceita(db: Db, acesso: AcessoChave, termos: string[]): Promise<string[]> {
  const limpos = termosReceitaValidos(termos);
  await gravarConfigAcesso(db, TIPO_EXCLUSAO_RECEITA, acesso, { acesso, termos: limpos });
  return limpos;
}
export async function salvarRegraReceita(db: Db, acesso: AcessoChave, regra: RegraReceita): Promise<RegraReceita> {
  if (!REGRAS_RECEITA.includes(regra)) throw new Error('Regra inválida.');
  await gravarConfigAcesso(db, TIPO_REGRA_RECEITA, acesso, { acesso, regra });
  return regra;
}
export const salvarExclusoesReceitaIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ acesso: acessoValido, termos: z.array(z.string().max(120)).max(100) }).parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    return { termos: await salvarExclusoesReceita(context.supabase, data.acesso, data.termos) };
  });
/** Início dos recebimentos de uma empresa (catalogos, uma linha por empresa). Só admin (o chamador confere). */
export async function salvarInicioReceitas(db: Db, empresa: string, inicio: string): Promise<{ empresa: string; inicio: string }> {
  if (!(EMPRESAS_RECEITAS_IXC as readonly string[]).includes(empresa)) throw new Error('Empresa sem recebimentos do IXC.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inicio)) throw new Error('Data inválida.');
  const { data: linhas, error } = await db.from('catalogos').select('id').eq('tipo', TIPO_INICIO_RECEITA).eq('dados->>empresa', empresa);
  if (error) throw new Error('Não foi possível ler o início dos recebimentos.');
  const atual = (linhas ?? [])[0] as { id: string } | undefined;
  const dados = { empresa, inicio };
  const { error: e2 } = atual
    ? await db.from('catalogos').update({ dados }).eq('id', atual.id)
    : await db.from('catalogos').insert({ tipo: TIPO_INICIO_RECEITA, posicao: 0, dados });
  if (e2) throw new Error('Não foi possível gravar o início dos recebimentos.');
  return { empresa, inicio };
}
export const salvarInicioReceitasIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ empresa: z.string().max(40), inicio: z.string().max(10) }).parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    return salvarInicioReceitas(context.supabase, data.empresa, data.inicio);
  });
export const salvarRegraReceitaIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ acesso: acessoValido, regra: z.enum(['A', 'B', 'AB']) }).parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    return { regra: await salvarRegraReceita(context.supabase, data.acesso, data.regra) };
  });

// ---------- Horizonte da sincronização (admin) ----------
/** Grava os meses do horizonte (1 a 12) numa linha de catalogos (tipo ixc_horizonte). Valor fora da faixa: recusa. */
export async function salvarHorizonte(db: Db, meses: number): Promise<number> {
  if (!Number.isInteger(meses) || meses < MESES_HORIZONTE_MIN || meses > MESES_HORIZONTE_MAX) throw new Error(`O horizonte vai de ${MESES_HORIZONTE_MIN} a ${MESES_HORIZONTE_MAX} meses.`);
  const { data: linhas, error } = await db.from('catalogos').select('id').eq('tipo', TIPO_HORIZONTE);
  if (error) throw new Error('Não foi possível ler o horizonte.');
  const atual = (linhas ?? [])[0] as { id: string } | undefined;
  const { error: e2 } = atual
    ? await db.from('catalogos').update({ dados: { meses } }).eq('id', atual.id)
    : await db.from('catalogos').insert({ tipo: TIPO_HORIZONTE, posicao: 0, dados: { meses } });
  if (e2) throw new Error('Não foi possível gravar o horizonte.');
  return meses;
}
export const salvarHorizonteIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ meses: z.number().int().min(MESES_HORIZONTE_MIN).max(MESES_HORIZONTE_MAX) }).parse(d))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context);
    return { meses: await salvarHorizonte(context.supabase, data.meses) };
  });

// ---------- Escolha salva do fornecedor (correção de plano feita num lançamento IXC) ----------
/** Grava (ou limpa, com `valor` null) a escolha do plano de um fornecedor do IXC (acesso + código do favorecido). Não mexe
 *  no de-para dos planos: o de-para só muda pela tela de de-para. Só planos de despesa que existem no catálogo do app. */
export async function salvarEscolhaFornecedor(db: Db, acesso: AcessoChave, favorecido: string, valor: DeParaPlano | null): Promise<DeParaPlano | null> {
  const { data: linhas, error } = await db.from('catalogos').select('id').eq('tipo', TIPO_ESCOLHA_FORNECEDOR).eq('dados->>acesso', acesso).eq('dados->>favorecido', favorecido);
  if (error) throw new Error('Não foi possível ler a escolha do fornecedor.');
  let plano: { nome: string; categoria: string } | null = null;
  if (valor) {
    const { data: cats, error: e2 } = await db.from('catalogos').select('dados').in('tipo', ['plano_despesas', 'plano_personalizado']);
    if (e2) throw new Error('Não foi possível ler o plano de contas.');
    const planosApp = corrigirPlanos((cats ?? []).map((c: any) => c.dados)).map((p: any) => ({ nome: String(p.nome ?? ''), categoria: String(p.categoria ?? '') })).filter(p => p.nome && p.categoria);
    plano = planoDoDePara(valor, planosApp);
    if (!plano) throw new Error('Plano fora do plano de despesas do app.');
  }
  for (const l of linhas ?? []) {
    const { error: e } = await db.from('catalogos').delete().eq('id', l.id);
    if (e) throw new Error('Não foi possível limpar a escolha anterior do fornecedor.');
  }
  if (!plano) return null;
  const { error: e3 } = await db.from('catalogos').insert({ tipo: TIPO_ESCOLHA_FORNECEDOR, posicao: 0, dados: { acesso, favorecido, classificacao: plano.categoria, planoContas: plano.nome } });
  if (e3) throw new Error('Não foi possível gravar a escolha do fornecedor.');
  return { classificacao: plano.categoria, planoContas: plano.nome };
}

/** Correção de plano num lançamento IXC: vira escolha salva do fornecedor (o de-para não muda). Usuário logado. */
export const salvarEscolhaFornecedorIxc = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    acesso: acessoValido,
    favorecido: z.string().regex(/^\d{1,11}$/),
    plano: z.object({ classificacao: z.string().max(200), planoContas: z.string().max(200) }),
  }).parse(d ?? {}))
  .handler(async ({ context, data }) => ({ escolha: await salvarEscolhaFornecedor(context.supabase, data.acesso, data.favorecido, data.plano) }));
