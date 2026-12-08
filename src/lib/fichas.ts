// Fichas dos sócios: saldo inicial em 31/08/2026, créditos, transferências entre fichas, retiradas executadas
// (lançamentos de despesa já existentes) e um ajuste por mês. As fichas são uma conta à parte: nada aqui
// lê ou grava contas bancárias, e as retiradas só são lidas.
import { MSG_VALOR_INVALIDO } from './valor-reais';
import type { Movimento } from './types';
import { ehRetirada } from './retiradas';
import { normalizar } from './socios';
import { competenciaDoLancamento, normalizarCompetencia } from './competencia';
import type { CreditoFicha } from './importacao-planilha';
import { valorLancamento } from './utils';
import { supabase } from '@/integrations/supabase/client';

export const DATA_SALDO_INICIAL = '2026-08-31';
/** Primeiro mês das fichas (o saldo inicial é o de 31/08/2026). */
export const PRIMEIRO_MES_FICHAS = '2026-09';

export type Ficha = { id: number; nome: string; saldoInicial: number; ativa: boolean;
  /** Entra no "saldo de retirada" do Fechamento (coluna entra_saldo_fechamento; sem a coluna: undefined → padrão). */
  entraSaldoFechamento?: boolean };

/** Sócios que, por padrão, NÃO entram no saldo de retirada do Fechamento (como na planilha FECHAMENTO GERAL GRUPO IBL). */
export const FORA_DO_SALDO_FECHAMENTO_PADRAO = ['Edgar Ribeiro'] as const;
/** O sócio entra no saldo de retirada do Fechamento? A configuração gravada; sem ela, o padrão (Edgar Ribeiro: não). */
export const entraNoSaldoDoFechamento = (f: Pick<Ficha, 'nome' | 'entraSaldoFechamento'>) =>
  f.entraSaldoFechamento ?? !FORA_DO_SALDO_FECHAMENTO_PADRAO.some(n => normalizar(n) === normalizar(f.nome));
export type TipoOperacao = 'credito' | 'transferencia';
export type LancamentoFicha = {
  id: number; data: string; competencia: string; tipo: TipoOperacao;
  origemId: number | null; destinoId: number; valor: number; descricao: string;
};
export type AjusteMes = { fichaId: number; competencia: string; ajuste: number };
export type Operacao = { tipo: TipoOperacao; origemId?: number | null; destinoId?: number | null; data: string; competencia: string; valor: number; descricao: string };

const cent = (v: number) => Math.round((Number(v) || 0) * 100) / 100;

/** Último dia do mês (AAAA-MM → AAAA-MM-DD). */
export function fimDoMes(mes: string): string {
  const [a, m] = mes.split('-').map(Number);
  const dia = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return `${mes}-${String(dia).padStart(2, '0')}`;
}

/** Competências do seletor: 12 meses a partir do mês atual, do mais recente ao mais antigo (AAAA-MM, o mesmo
 *  formato de movimentos.competencia). Em nov/2026: 2026-11 … 2025-12. */
export function ultimosMeses(quantidade = 12, hoje: Date = new Date()): string[] {
  return Array.from({ length: quantidade }, (_, i) => {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
}

/** O plano "Retirada <nome>" é do sócio da ficha (nome exato, sem diferença de acento/maiúsculas/espaços). */
export function planoEhDoSocio(plano: string | null | undefined, nomeFicha: string): boolean {
  return normalizar(plano) === normalizar(`Retirada ${nomeFicha}`);
}

/** Retirada do sócio: plano de contas OU classificação "Retirada <nome>" — qualquer que seja o banco que pagou. */
export function retiradaEhDoSocio(m: Partial<Movimento>, nomeFicha: string): boolean {
  return planoEhDoSocio(m.planoContas, nomeFicha) || planoEhDoSocio(m.classificacao, nomeFicha);
}

const temPagamento = (m: Partial<Movimento>) => Boolean(String(m.dataPagamento ?? '').trim());

/** Retiradas do sócio por COMPETÊNCIA (não pela data de pagamento nem pelo campo status):
 *  - executada = com data de pagamento (mesmo paga no mês seguinte, conta na competência dela);
 *  - a executar = sem data de pagamento.
 *  ateOFim: executadas com competência de 09/2026 (primeiro mês após o saldo inicial de 31/08) até o mês;
 *  noMes: executadas com competência no mês; aExecutar: sem pagamento com competência no mês. */
export function retiradasDoSocio(movimentos: Movimento[], nomeFicha: string, mes: string) {
  const alvo = normalizarCompetencia(mes);
  let ateOFim = 0; let noMes = 0; let aExecutar = 0;
  for (const m of movimentos ?? []) {
    // Um débito por retirada: a linha do extrato vinculada ao lançamento não debita de novo.
    if (!ehRetirada(m) || (m as any).vinculadoA || m.status === 'rejeitado' || !retiradaEhDoSocio(m, nomeFicha)) continue; // rejeitada não debita
    const comp = competenciaDoLancamento(m);
    if (!comp || comp > alvo) continue;
    const v = valorLancamento(m);
    if (temPagamento(m)) {
      if (comp >= PRIMEIRO_MES_FICHAS) { ateOFim += v; if (comp === alvo) noMes += v; }
    } else if (comp === alvo) aExecutar += v;
  }
  return { ateOFim: cent(ateOFim), noMes: cent(noMes), aExecutar: cent(aExecutar) };
}

export type SaldoFicha = {
  ficha: Ficha;
  creditos: number; recebidas: number; enviadas: number; retiradas: number;
  calculado: number; ajuste: number; saldo: number;
  /** Retiradas executadas no próprio mês e a executar (provisionadas) no mês. */
  retiradoNoMes: number; aExecutar: number;
};

/** Saldo do mês por ficha (tudo por competência, AAAA-MM): saldo inicial + créditos + transferências recebidas − enviadas
 *  − retiradas executadas (competência até o mês) + o ajuste daquele mês (só dele). Pode ficar negativo (não limita a zero). */
export function saldosDoMes(fichas: Ficha[], lancamentos: LancamentoFicha[], ajustes: AjusteMes[], movimentos: Movimento[], mesInformado: string): SaldoFicha[] {
  const mes = normalizarCompetencia(mesInformado);
  return fichas.map(ficha => {
    let creditos = 0; let recebidas = 0; let enviadas = 0;
    for (const l of lancamentos) {
      const comp = normalizarCompetencia(l.competencia);
      if (!comp || comp > mes) continue;
      if (l.tipo === 'credito' && l.destinoId === ficha.id) creditos += l.valor;
      if (l.tipo === 'transferencia') {
        if (l.destinoId === ficha.id) recebidas += l.valor;
        if (l.origemId === ficha.id) enviadas += l.valor;
      }
    }
    const r = retiradasDoSocio(movimentos, ficha.nome, mes);
    const calculado = cent(ficha.saldoInicial + creditos + recebidas - enviadas - r.ateOFim);
    const ajuste = cent(ajustes.find(a => a.fichaId === ficha.id && normalizarCompetencia(a.competencia) === mes)?.ajuste ?? 0);
    return {
      ficha, creditos: cent(creditos), recebidas: cent(recebidas), enviadas: cent(enviadas), retiradas: r.ateOFim,
      calculado, ajuste, saldo: cent(calculado + ajuste), retiradoNoMes: r.noMes, aExecutar: r.aExecutar,
    };
  });
}

export type LinhaPainel = { nome: string; saldoMes: number; jaRetirado: number; disponivel: number; aExecutar: number; aposProvisao: number };

/** Painel de Retiradas. "Saldo do mês" = saldo antes das retiradas executadas no mês (calculado + ajuste + o que
 *  já foi retirado no mês), para que "Saldo disponível = saldo do mês − já retirado" não desconte a retirada duas vezes:
 *  o disponível é o mesmo saldo mostrado na página Fichas. */
export function painelFichas(saldos: SaldoFicha[]): LinhaPainel[] {
  return saldos.map(s => {
    const saldoMes = cent(s.saldo + s.retiradoNoMes);
    const disponivel = cent(saldoMes - s.retiradoNoMes);
    return { nome: s.ficha.nome, saldoMes, jaRetirado: s.retiradoNoMes, disponivel, aExecutar: s.aExecutar, aposProvisao: cent(disponivel - s.aExecutar) };
  });
}

/** Painel de Retiradas com o MESMO cálculo da tela Fichas (quadroDoMes): saldo inicial do mês (alterado à mão ou
 *  calculado), créditos do mês, retiradas executadas do mês e ajuste. Mês fechado: valores gravados do fechamento.
 *  - saldoMes = disponível do quadro (saldo inicial + créditos);
 *  - jaRetirado = retirado do quadro (executadas com competência no mês);
 *  - disponivel = saldo do mês do quadro (= saldo do mês − já retirado + ajuste);
 *  - aExecutar = retiradas sem data de pagamento com competência no mês (não fica gravada no fechamento);
 *  - aposProvisao = disponível − a executar. */
export type LinhaPainelQuadro = {
  nome: string; saldoMes: number; jaRetirado: number; disponivel: number; ajuste: number;
  saldoInicial: number; saldoInicialManual: boolean; aExecutar: number; aposProvisao: number; fechado: boolean;
};
export function painelFichasDoQuadro(fichas: Ficha[], lancamentos: LancamentoFicha[], ajustes: AjusteMes[], movimentos: Movimento[], mes: string,
  fechamentos: FechamentoFicha[] = [], saldosIniciais: SaldoInicialMes[] = []): LinhaPainelQuadro[] {
  return quadroDoMes(fichas, lancamentos, ajustes, movimentos, mes, fechamentos, saldosIniciais).map(l => {
    const aExecutar = retiradasDoSocio(movimentos, l.ficha.nome, mes).aExecutar;
    return {
      nome: l.ficha.nome, saldoMes: l.disponivel, jaRetirado: l.retirado, disponivel: l.saldoMes, ajuste: l.ajuste,
      saldoInicial: l.saldoInicial, saldoInicialManual: !!l.saldoInicialManual, aExecutar, aposProvisao: cent(l.saldoMes - aExecutar),
      fechado: !!l.fechamento,
    };
  });
}

export const situacaoDaFicha = (s: SaldoFicha) => (!s.ficha.ativa ? 'Inativa' : s.saldo < 0 ? 'Saldo negativo' : 'Ativa');

// ---------- Quadro do mês e fechamento mensal (tabela fichas_fechamentos) ----------
/** Valores de um sócio no mês, na ordem do quadro. creditos = créditos + transferências recebidas − enviadas. */
export type ValoresMes = { saldoInicial: number; creditos: number; retirado: number; disponivel: number; ajuste: number; saldoMes: number; situacao: string };
export type FechamentoFicha = ValoresMes & { socioId: number; competencia: string; fechadoEm: string; fechadoPor: string | null };
export type LinhaQuadro = ValoresMes & {
  ficha: Ficha;
  /** Cálculo atual do mês (o que seria gravado agora). */
  atual: ValoresMes;
  /** Fechamento gravado do sócio no mês (o quadro mostra estes valores). */
  fechamento?: FechamentoFicha;
  /** Saldo do mês atual − gravado; só quando há fechamento e diferença. */
  variacao?: number;
  /** Créditos atuais − gravados; só quando há fechamento e diferença. */
  variacaoCreditos?: number;
  /** O saldo inicial do mês foi alterado à mão (fichas_saldo_inicial). */
  saldoInicialManual?: boolean;
  /** Saldo inicial calculado (saldo do mês anterior), mesmo quando há valor alterado. */
  saldoInicialCalculado: number;
};

const situacaoDe = (ficha: Ficha, saldo: number) => (!ficha.ativa ? 'Inativa' : saldo < 0 ? 'Saldo negativo' : 'Ativa');

/** Saldo inicial gravado para um sócio em uma competência (tabela fichas_saldo_inicial). */
export type SaldoInicialMes = { socioId: number; competencia: string; valor: number };

const mesAnterior = (mes: string) => { const [a, m] = mes.split('-').map(Number); const d = new Date(a, m - 2, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };

/** Valores do mês a partir de um saldo inicial: disponível = saldo inicial + créditos + recebidas − enviadas; saldo do mês =
 *  disponível − retirado (retiradas executadas com competência no mês) + ajuste do mês. */
function calcularMes(ficha: Ficha, lancamentos: LancamentoFicha[], ajustes: AjusteMes[], movimentos: Movimento[], mes: string, saldoInicialInformado: number): ValoresMes {
  let creditos = 0;
  for (const l of lancamentos) {
    if (normalizarCompetencia(l.competencia) !== mes) continue;
    if (l.tipo === 'credito' && l.destinoId === ficha.id) creditos += l.valor;
    if (l.tipo === 'transferencia') {
      if (l.destinoId === ficha.id) creditos += l.valor;
      if (l.origemId === ficha.id) creditos -= l.valor;
    }
  }
  const saldoInicial = cent(saldoInicialInformado);
  const retirado = retiradasDoSocio(movimentos, ficha.nome, mes).noMes;
  const ajuste = cent(ajustes.find(a => a.fichaId === ficha.id && normalizarCompetencia(a.competencia) === mes)?.ajuste ?? 0);
  const disponivel = cent(saldoInicial + creditos);
  const saldoMes = cent(disponivel - retirado + ajuste);
  return { saldoInicial, creditos: cent(creditos), retirado, disponivel, ajuste, saldoMes, situacao: situacaoDe(ficha, saldoMes) };
}

/** Saldo inicial de um sócio no mês (por competência):
 *  1) o gravado para o mês (fichas_saldo_inicial), se houver;
 *  2) até 09/2026 (primeiro mês das fichas): o saldo de 31/08/2026 gravado na ficha (fichas_socios.saldo_inicial);
 *  3) depois: saldo inicial do mês anterior + resultado do mês anterior (créditos − retirado + ajuste), isto é, o saldo do
 *     mês anterior (o gravado no fechamento, se o mês anterior estiver fechado). Um valor alterado vale só para o seu mês;
 *     os seguintes encadeiam a partir dele. O calculado nunca é gravado. */
export function saldoInicialDoMes(ficha: Ficha, lancamentos: LancamentoFicha[], ajustes: AjusteMes[], movimentos: Movimento[], mesInformado: string,
  fechamentos: FechamentoFicha[] = [], saldosIniciais: SaldoInicialMes[] = [], opcoes: { ignorarAlteracaoDoMes?: boolean } = {}): number {
  const alvo = normalizarCompetencia(mesInformado);
  // Valor alterado à mão no mês; com ignorarAlteracaoDoMes, o do próprio mês-alvo não conta (= valor calculado).
  const gravadoNo = (mes: string) => (opcoes.ignorarAlteracaoDoMes && mes === alvo ? undefined : saldosIniciais.find(x => x.socioId === ficha.id && normalizarCompetencia(x.competencia) === mes));
  // Do primeiro mês até o alvo, encadeando (sem recursão).
  const primeiro = alvo < PRIMEIRO_MES_FICHAS ? alvo : PRIMEIRO_MES_FICHAS;
  let saldoInicial = gravadoNo(primeiro)?.valor ?? ficha.saldoInicial;
  for (let mes = primeiro; mes < alvo; ) {
    const fechamento = fechamentos.find(f => f.socioId === ficha.id && normalizarCompetencia(f.competencia) === mes);
    const saldoMes = fechamento ? fechamento.saldoMes : calcularMes(ficha, lancamentos, ajustes, movimentos, mes, saldoInicial).saldoMes;
    const [a, m] = mes.split('-').map(Number); const d = new Date(a, m, 1);
    mes = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    saldoInicial = gravadoNo(mes)?.valor ?? saldoMes;
  }
  return cent(saldoInicial);
}

/** Quadro do mês por competência:
 *  saldo inicial = o gravado para o mês; sem ele, o saldo do mês anterior (09/2026 parte do saldo de 31/08/2026 da ficha);
 *  disponível = saldo inicial + créditos + transferências recebidas − enviadas (competência do mês);
 *  saldo do mês = disponível − retirado (retiradas executadas com competência no mês) + ajuste do mês.
 *  Mês fechado: mostra os valores gravados em fichas_fechamentos; a variação é o saldo do mês atual − o gravado. */
export function quadroDoMes(fichas: Ficha[], lancamentos: LancamentoFicha[], ajustes: AjusteMes[], movimentos: Movimento[], mesInformado: string,
  fechamentos: FechamentoFicha[] = [], saldosIniciais: SaldoInicialMes[] = []): LinhaQuadro[] {
  const mes = normalizarCompetencia(mesInformado);
  return fichas.map(ficha => {
    const fechamento = fechamentos.find(f => f.socioId === ficha.id && normalizarCompetencia(f.competencia) === mes);
    const atual = calcularMes(ficha, lancamentos, ajustes, movimentos, mes, saldoInicialDoMes(ficha, lancamentos, ajustes, movimentos, mes, fechamentos, saldosIniciais));
    const saldoInicialManual = saldosIniciais.some(x => x.socioId === ficha.id && normalizarCompetencia(x.competencia) === mes);
    const saldoInicialCalculado = saldoInicialManual ? saldoInicialDoMes(ficha, lancamentos, ajustes, movimentos, mes, fechamentos, saldosIniciais, { ignorarAlteracaoDoMes: true }) : atual.saldoInicial;
    const extra = { saldoInicialCalculado, ...(saldoInicialManual ? { saldoInicialManual } : {}) };
    if (!fechamento) return { ficha, ...atual, atual, ...extra };
    const gravado: ValoresMes = { saldoInicial: fechamento.saldoInicial, creditos: fechamento.creditos, retirado: fechamento.retirado, disponivel: fechamento.disponivel,
      ajuste: fechamento.ajuste, saldoMes: fechamento.saldoMes, situacao: fechamento.situacao || situacaoDe(ficha, fechamento.saldoMes) };
    const variacao = cent(atual.saldoMes - gravado.saldoMes);
    const variacaoCreditos = cent(atual.creditos - gravado.creditos);
    return { ficha, ...gravado, atual, fechamento, ...extra, ...(Math.abs(variacao) >= 0.005 ? { variacao } : {}), ...(Math.abs(variacaoCreditos) >= 0.005 ? { variacaoCreditos } : {}) };
  });
}

// ---------- Saldo inicial por competência (tabela fichas_saldo_inicial) ----------
const tabelaAusenteFichas = (e: any) => !!e && (e.code === '42P01' || e.code === 'PGRST205' || /does not exist|could not find the table|schema cache/i.test(String(e.message ?? '')));
export const MSG_SALDO_INICIAL_SEM_TABELA = 'O saldo inicial por mês ainda não está disponível: a tabela fichas_saldo_inicial não existe no banco (migração 20261120090000 pendente).';

/** Saldos iniciais gravados por mês. Sem a tabela: nenhum (o quadro encadeia a partir de 31/08/2026). */
export async function carregarSaldosIniciais(): Promise<{ saldos: SaldoInicialMes[]; disponivel: boolean }> {
  try {
    const { data, error } = await (supabase.from('fichas_saldo_inicial' as any) as any).select('socio_id, competencia, valor');
    if (error) { if (!tabelaAusenteFichas(error)) console.warn('[fichas] saldo inicial por mês', error); return { saldos: [], disponivel: false }; }
    return { saldos: (data ?? []).map((r: any) => ({ socioId: Number(r.socio_id), competencia: normalizarCompetencia(r.competencia), valor: Number(r.valor) || 0 })), disponivel: true };
  } catch { return { saldos: [], disponivel: false }; }
}

/** "Restaurar cálculo": remove a alteração do mês (o saldo inicial volta a ser o saldo do mês anterior). Só admin. */
export async function excluirSaldoInicialMes(socioId: number, competencia: string, isAdmin: boolean) {
  exigirAdmin(isAdmin);
  competencia = normalizarCompetencia(competencia);
  if (!competencia) throw new Error('Competência inválida (use AAAA-MM ou MM/AAAA).');
  const { error } = await (supabase.from('fichas_saldo_inicial' as any) as any).delete().eq('socio_id', socioId).eq('competencia', competencia);
  if (error) throw new Error(tabelaAusenteFichas(error) ? MSG_SALDO_INICIAL_SEM_TABELA : error.message);
}

/** Grava (ou troca) o saldo inicial do sócio no mês: só valores alterados à mão (o calculado nunca é gravado). Só admin. */
export async function salvarSaldoInicialMes(socioId: number, competencia: string, valor: number, isAdmin: boolean) {
  exigirAdmin(isAdmin);
  competencia = normalizarCompetencia(competencia);
  if (!competencia) throw new Error('Competência inválida (use AAAA-MM ou MM/AAAA).');
  if (!Number.isFinite(valor)) throw new Error('Saldo inicial inválido.');
  const { error } = await (supabase.from('fichas_saldo_inicial' as any) as any).upsert(
    { socio_id: socioId, competencia, valor: cent(valor), alterado_por: await usuarioLogado(), alterado_em: new Date().toISOString() }, { onConflict: 'socio_id,competencia' });
  if (error) throw new Error(tabelaAusenteFichas(error) ? MSG_SALDO_INICIAL_SEM_TABELA : error.message);
}

export type TotaisHistorico = { exibido: number; creditos: number; debitos: number; enviadas: number; retiradas: number; quantidade: number };
/** Totais do histórico com os filtros da tela (sócio e mês): soma dos valores exibidos; créditos (créditos +
 *  transferências recebidas) e débitos (transferências enviadas + retiradas executadas do filtro). Sem sócio:
 *  todos os créditos e transferências; retiradas de todas as fichas. */
export function totaisDoHistorico(lancamentos: LancamentoFicha[], movimentos: Movimento[], fichas: Ficha[], filtro: { socioId?: number | null; mes?: string }): TotaisHistorico {
  const mes = filtro.mes ? normalizarCompetencia(filtro.mes) : '';
  const socio = filtro.socioId ?? null;
  const exibidos = lancamentos.filter(l => (!socio || l.destinoId === socio || l.origemId === socio) && (!mes || normalizarCompetencia(l.competencia) === mes));
  let creditos = 0; let enviadas = 0;
  for (const l of exibidos) {
    if (l.tipo === 'credito') { if (!socio || l.destinoId === socio) creditos += l.valor; continue; }
    if (!socio || l.destinoId === socio) creditos += l.valor;   // transferência recebida
    if (!socio || l.origemId === socio) enviadas += l.valor;    // transferência enviada
  }
  const alvo = socio ? fichas.filter(f => f.id === socio) : fichas;
  let retiradas = 0;
  for (const m of movimentos ?? []) {
    if (!ehRetirada(m) || (m as any).vinculadoA || !temPagamento(m)) continue;
    const comp = competenciaDoLancamento(m);
    if (mes ? comp !== mes : comp < PRIMEIRO_MES_FICHAS) continue;
    if (alvo.some(f => retiradaEhDoSocio(m, f.nome))) retiradas += valorLancamento(m);
  }
  return {
    exibido: cent(exibidos.reduce((t, l) => t + l.valor, 0)), creditos: cent(creditos), debitos: cent(enviadas + retiradas),
    enviadas: cent(enviadas), retiradas: cent(retiradas), quantidade: exibidos.length,
  };
}

const paraFechamento = (r: any): FechamentoFicha | null =>
  r && r.socio_id != null && typeof r.competencia === 'string' ? {
    socioId: Number(r.socio_id), competencia: normalizarCompetencia(r.competencia),
    saldoInicial: Number(r.saldo_inicial) || 0, creditos: Number(r.creditos) || 0, retirado: Number(r.retirado) || 0, disponivel: Number(r.disponivel) || 0,
    ajuste: Number(r.ajuste) || 0, saldoMes: Number(r.saldo_mes) || 0, situacao: r.situacao ?? '', fechadoEm: String(r.fechado_em ?? ''), fechadoPor: r.fechado_por ?? null,
  } : null;

/** Fechamentos gravados (todos os meses; poucos registros). Falha de leitura → nenhum (o quadro mostra o cálculo). */
export async function carregarFechamentos(): Promise<FechamentoFicha[]> {
  try {
    const { data, error } = await tabela('fichas_fechamentos').select('*');
    if (error) return [];
    return semNulos((data ?? []).map(paraFechamento));
  } catch { return []; }
}

/** Quem fechou cada mês (nome), pelo registro em atividades (a tabela de fechamento guarda só o id do usuário). */
export async function carregarAutoresFechamento(): Promise<Record<string, { nome: string; quando: string }>> {
  try {
    const { data, error } = await tabela('atividades').select('dados').eq('dados->>origem', 'fichas_fechamento');
    if (error) return {};
    const out: Record<string, { nome: string; quando: string }> = {};
    for (const r of data ?? []) {
      const d = r?.dados ?? {};
      const comp = normalizarCompetencia(d.competencia);
      if (comp && (!out[comp] || String(d.quando) > out[comp].quando)) out[comp] = { nome: String(d.usuario ?? ''), quando: String(d.quando ?? '') };
    }
    return out;
  } catch { return {}; }
}

/** Fecha (ou atualiza o fechamento de) um mês: grava uma linha por sócio com o cálculo atual do quadro e registra em
 *  atividades quem fechou (para o "Fechado em … por …"). Somente administrador (também na RLS). */
export async function fecharMesFichas(linhas: LinhaQuadro[], mesInformado: string, isAdmin: boolean, autor: { id: string | null; nome: string | null }, agora = new Date()) {
  exigirAdmin(isAdmin);
  const competencia = normalizarCompetencia(mesInformado);
  if (!competencia) throw new Error('Competência inválida.');
  if (!linhas.length) throw new Error('Nenhuma ficha para fechar.');
  const quando = agora.toISOString();
  const registros = linhas.map(l => ({
    socio_id: l.ficha.id, competencia,
    saldo_inicial: l.atual.saldoInicial, creditos: l.atual.creditos, retirado: l.atual.retirado, disponivel: l.atual.disponivel,
    ajuste: l.atual.ajuste, saldo_mes: l.atual.saldoMes, situacao: l.atual.situacao,
    fechado_em: quando, ...(autor.id ? { fechado_por: autor.id } : {}),
  }));
  const { error } = await tabela('fichas_fechamentos').upsert(registros, { onConflict: 'socio_id,competencia' });
  if (error) throw new Error(`Não foi possível gravar o fechamento: ${[error.code, error.message].filter(Boolean).join(': ')}`);
  const [ano, mm] = competencia.split('-');
  const dados = {
    id: `FICHAS-FECHAMENTO-${competencia}-${agora.getTime()}`, tipo: 'fechamento', origem: 'fichas_fechamento', competencia, quando,
    data: quando.slice(0, 10), usuarioId: autor.id, usuario: autor.nome || 'administrador',
    descricao: `Fechamento das fichas ${mm}/${ano}`, conta: 'Fichas', quantidade: registros.length, status: 'Fechado',
  };
  await tabela('atividades').insert({ id: dados.id, dados }); // registro de quem fechou; falha aqui não desfaz o fechamento
}

/** Os nomes das fichas devem ser os mesmos da lista de sócios das retiradas. */
export function conferirNomes(fichas: Pick<Ficha, 'nome'>[], socios: readonly string[]) {
  const f = new Set(fichas.map(x => normalizar(x.nome)));
  const s = new Set(socios.map(normalizar));
  return { faltamNasFichas: socios.filter(n => !f.has(normalizar(n))), foraDaLista: fichas.map(x => x.nome).filter(n => !s.has(normalizar(n))) };
}

/** Validação da operação (a mesma regra das restrições da tabela). Devolve as mensagens de erro. */
export function validarOperacao(op: Operacao): string[] {
  const erros: string[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(op.data || '')) erros.push('Informe a data.');
  if (!normalizarCompetencia(op.competencia)) erros.push('Competência inválida (use AAAA-MM ou MM/AAAA).');
  if (!(Number(op.valor) > 0)) erros.push(MSG_VALOR_INVALIDO);
  if (!op.destinoId) erros.push('Escolha a ficha de destino.');
  if (op.tipo === 'transferencia') {
    if (!op.origemId) erros.push('Escolha a ficha de origem.');
    else if (op.origemId === op.destinoId) erros.push('A origem deve ser diferente do destino.');
  }
  return erros;
}

// ---------- Banco (fichas_socios, fichas_lancamentos, fichas_ajustes_mes) ----------
// A gravação também é barrada pelo RLS (só administrador); a checagem aqui evita a chamada e dá a mensagem clara.
export class SemPermissao extends Error {
  constructor() { super('Somente o administrador pode criar ou alterar lançamentos das fichas.'); }
}
function exigirAdmin(isAdmin: boolean) { if (!isAdmin) throw new SemPermissao(); }
const tabela = (nome: string) => (supabase.from(nome as any) as any);
async function usuarioLogado(): Promise<string | null> {
  try { return (await supabase.auth.getUser()).data.user?.id ?? null; } catch { return null; }
}

const paraFicha = (r: any): Ficha | null =>
  r && Number.isFinite(Number(r.id)) && typeof r.nome === 'string'
    ? { id: Number(r.id), nome: r.nome, saldoInicial: Number(r.saldo_inicial) || 0, ativa: r.ativa !== false, ...(typeof r.entra_saldo_fechamento === 'boolean' ? { entraSaldoFechamento: r.entra_saldo_fechamento } : {}) } : null;
const paraLancamento = (r: any): LancamentoFicha | null =>
  r && (r.tipo === 'credito' || r.tipo === 'transferencia') && r.ficha_destino_id != null
    ? { id: Number(r.id), data: String(r.data ?? '').slice(0, 10), competencia: normalizarCompetencia(r.competencia), tipo: r.tipo,
        origemId: r.ficha_origem_id == null ? null : Number(r.ficha_origem_id), destinoId: Number(r.ficha_destino_id),
        valor: Number(r.valor) || 0, descricao: r.descricao ?? '' } : null;
const paraAjuste = (r: any): AjusteMes | null =>
  r && r.ficha_id != null && typeof r.competencia === 'string' ? { fichaId: Number(r.ficha_id), competencia: normalizarCompetencia(r.competencia), ajuste: Number(r.ajuste) || 0 } : null;
const semNulos = <T,>(xs: (T | null)[]) => xs.filter((x): x is T => x !== null);

export async function carregarFichas(): Promise<{ fichas: Ficha[]; lancamentos: LancamentoFicha[]; ajustes: AjusteMes[] }> {
  const [f, l, a] = await Promise.all([
    tabela('fichas_socios').select('*').order('id'),
    tabela('fichas_lancamentos').select('*').order('data', { ascending: false }).order('id', { ascending: false }),
    tabela('fichas_ajustes_mes').select('*'),
  ]);
  const erro = f.error || l.error || a.error;
  if (erro) throw erro;
  return { fichas: semNulos((f.data ?? []).map(paraFicha)), lancamentos: semNulos((l.data ?? []).map(paraLancamento)), ajustes: semNulos((a.data ?? []).map(paraAjuste)) };
}

const linhaDaOperacao = (op: Operacao) => ({
  tipo: op.tipo, data: op.data, competencia: normalizarCompetencia(op.competencia), valor: cent(op.valor), descricao: op.descricao?.trim() || null,
  ficha_destino_id: op.destinoId, ficha_origem_id: op.tipo === 'transferencia' ? op.origemId : null,
});

function conferir(op: Operacao) {
  const erros = validarOperacao(op);
  if (erros.length) throw new Error(erros.join(' '));
}

export async function criarLancamento(op: Operacao, isAdmin: boolean) {
  exigirAdmin(isAdmin); conferir(op);
  const { error } = await tabela('fichas_lancamentos').insert({ ...linhaDaOperacao(op), criado_por: await usuarioLogado() });
  if (error) throw error;
}
export async function atualizarLancamento(id: number, op: Operacao, isAdmin: boolean) {
  exigirAdmin(isAdmin); conferir(op);
  const { error } = await tabela('fichas_lancamentos').update(linhaDaOperacao(op)).eq('id', id);
  if (error) throw error;
}
export async function excluirLancamento(id: number, isAdmin: boolean) {
  exigirAdmin(isAdmin);
  const { error } = await tabela('fichas_lancamentos').delete().eq('id', id);
  if (error) throw error;
}
export async function salvarAjuste(fichaId: number, competencia: string, ajuste: number, isAdmin: boolean) {
  exigirAdmin(isAdmin);
  competencia = normalizarCompetencia(competencia);
  if (!competencia) throw new Error('Competência inválida (use AAAA-MM ou MM/AAAA).');
  if (!Number.isFinite(ajuste)) throw new Error('Ajuste inválido.');
  const { error } = await tabela('fichas_ajustes_mes').upsert({ ficha_id: fichaId, competencia, ajuste: cent(ajuste), alterado_por: await usuarioLogado(), alterado_em: new Date().toISOString() }, { onConflict: 'ficha_id,competencia' });
  if (error) throw error;
}
export async function atualizarFicha(id: number, dados: { saldoInicial: number; ativa: boolean }, isAdmin: boolean) {
  exigirAdmin(isAdmin);
  if (!Number.isFinite(dados.saldoInicial)) throw new Error('Saldo inicial inválido.');
  const { error } = await tabela('fichas_socios').update({ saldo_inicial: cent(dados.saldoInicial), ativa: dados.ativa }).eq('id', id);
  if (error) throw error;
}

/** Grava se o sócio entra no saldo de retirada do Fechamento (só administrador). Precisa da coluna
 *  entra_saldo_fechamento (migração 20261113090200, pendente): sem ela, avisa e não grava. */
export async function salvarEntraSaldoFechamento(id: number, entra: boolean, isAdmin: boolean) {
  exigirAdmin(isAdmin);
  const { error } = await tabela('fichas_socios').update({ entra_saldo_fechamento: entra }).eq('id', id);
  if (error) {
    if (/entra_saldo_fechamento|column|schema cache/i.test(String(error.message ?? ''))) throw new Error('A configuração ainda não pode ser gravada: a coluna entra_saldo_fechamento não existe no banco (migração 20261113090200 pendente).');
    throw error;
  }
}

/** Grava os créditos das linhas "Ficha Sócio" da importação (só administrador). Não repete um crédito já gravado
 *  (mesma referência [ref:...] na descrição). Devolve quantos foram gravados, os repetidos e os sem ficha. */
export async function gravarCreditosDeFicha(creditos: CreditoFicha[], fichas: Ficha[], isAdmin: boolean) {
  exigirAdmin(isAdmin);
  if (!creditos.length) return { gravados: 0, repetidos: 0, semFicha: [] as string[] };
  const porNome = new Map(fichas.map(f => [normalizar(f.nome), f.id]));
  const { data, error } = await tabela('fichas_lancamentos').select('descricao').ilike('descricao', '%[ref:%');
  if (error) throw error;
  const jaGravadas = new Set<string>((data ?? []).map((r: any) => String(r.descricao ?? '').match(/\[ref:([^\]]+)\]/)?.[1]).filter(Boolean));
  const semFicha: string[] = [];
  const usuario = await usuarioLogado();
  const novas = creditos.flatMap(c => {
    const id = porNome.get(normalizar(c.socio));
    if (!id) { semFicha.push(`${c.linha}: ${c.socio}`); return []; }
    if (jaGravadas.has(c.chave)) return [];
    jaGravadas.add(c.chave);
    return [{ tipo: 'credito', data: c.data, competencia: normalizarCompetencia(c.competencia), valor: cent(c.valor), descricao: c.descricao, ficha_origem_id: null, ficha_destino_id: id, criado_por: usuario }];
  });
  if (novas.length) {
    const { error: e2 } = await tabela('fichas_lancamentos').insert(novas);
    if (e2) throw e2;
  }
  return { gravados: novas.length, repetidos: creditos.length - novas.length - semFicha.length, semFicha };
}
