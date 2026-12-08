// Situação de pagamento do lançamento (dados.situacaoPagamento), antes de ser pago:
//   Pendente (padrão, sem o campo) → Válida (analista) → Selecionada (gestão: Gerente/Coordenador/Supervisor/Admin)
//   Em aberto (gestão, motivo obrigatório em dados.motivoEmAberto) · Cancelada (analista)
// Pago continua sendo a data de pagamento preenchida (situacaoExecucao); a coluna Pagamento mostra a execução quando
// pago e, senão, esta situação. Cancelada sai dos totais de vencidos.
import type { Movimento } from './types';
import { aplicarConciliacaoDoCadastro } from './conciliacao-automatica';
import { supabase } from '@/integrations/supabase/client';
import { alteracaoDeEnvio, baixadaNoIxcFaltaConciliar, enviadoAoBanco, lancamentoCancelado, ROTULO_BAIXADA_IXC, lancamentoExecutado, ROTULO_STATUS_PRINCIPAL, situacaoExecucao, statusEfetivo, statusPrincipal, type EventoAprovacao } from './aprovacoes';
import type { PerfilAcoes } from './cargos';

export const SITUACOES = ['pendente', 'valida', 'selecionada', 'em_aberto', 'cancelada'] as const;
export type SituacaoPagamentoLanc = (typeof SITUACOES)[number];
export const ROTULO_SITUACAO_LANC: Record<SituacaoPagamentoLanc, string> = {
  pendente: 'Pendente', valida: 'Válida', selecionada: 'Selecionada', em_aberto: 'Em aberto', cancelada: 'Cancelada',
};

/** Situação gravada no lançamento (sem o campo ou valor desconhecido: Pendente). */
export function situacaoDe(m: Partial<Movimento> | null | undefined): SituacaoPagamentoLanc {
  const v = String((m as any)?.situacaoPagamento ?? '').trim().toLowerCase();
  return (SITUACOES as readonly string[]).includes(v) ? (v as SituacaoPagamentoLanc) : 'pendente';
}
export const ehCancelada = (m: Partial<Movimento> | null | undefined) => situacaoDe(m) === 'cancelada';

/** Aviso da sincronização IXC (mesmo texto de ixc-sincronizacao.ts, que roda no servidor). */
export const AVISO_PAGO_SEM_CONTA = 'pago no IXC — escolher a conta';
/** Pago no IXC sem conta identificável e ainda sem conta no app: fora da conciliação até escolher a conta. */
export const pagoNoIxcSemConta = (m: Partial<Movimento> | null | undefined) => !!(m as any)?.ixcPagoSemConta && !String(m?.banco ?? '').trim();

/** Coluna Pagamento: pago (data de pagamento / conciliado / extrato) mostra a execução; senão, a situação. */
export function colunaPagamento(m: Partial<Movimento>): { chave: string; rotulo: string; motivo?: string } {
  const exec = situacaoExecucao(m);
  // Pago no IXC sem conta identificável (sincronização): pago, com o aviso até alguém escolher a conta.
  if (exec && pagoNoIxcSemConta(m)) return { chave: exec, rotulo: `${ROTULO_STATUS_PRINCIPAL[exec]} · ${AVISO_PAGO_SEM_CONTA}`, motivo: `Pago no IXC sem conta identificável: ${AVISO_PAGO_SEM_CONTA}.` };
  // Baixado no IXC em banco e ainda sem conciliar com o extrato.
  if (exec && baixadaNoIxcFaltaConciliar(m)) return { chave: 'baixada_ixc', rotulo: ROTULO_BAIXADA_IXC, motivo: `${ROTULO_BAIXADA_IXC}: pago no IXC em ${String((m as any).dataPagamento ?? '').split('-').reverse().join('/')} na conta ${m.banco}.` };
  if (exec) return { chave: exec, rotulo: ROTULO_STATUS_PRINCIPAL[exec] };
  const s = situacaoDe(m);
  if (s === 'cancelada' && (m as any)?.motivoCancelamento) return { chave: s, rotulo: ROTULO_SITUACAO_LANC[s], motivo: String((m as any).motivoCancelamento) };
  // Pagamento parcial no IXC (sincronização): continua pendente, com o aviso e o valor já pago.
  const parcial = (m as any)?.ixcParcial;
  if (parcial && s !== 'cancelada') {
    const pago = Number(parcial.valorPago) || 0;
    return { chave: s, rotulo: `${ROTULO_SITUACAO_LANC[s]} · parcial no IXC`, motivo: `Pagamento parcial no IXC: ${pago.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} já pago` };
  }
  return { chave: s, rotulo: ROTULO_SITUACAO_LANC[s], ...(s === 'em_aberto' ? { motivo: String((m as any)?.motivoEmAberto ?? '') } : {}) };
}

// ---------- Filtro "Situação" (Contas a Pagar) ----------
/** Situações do filtro, na ordem do select (depois de "Todas"). */
export const SITUACOES_FILTRO = ['pendente', 'valida', 'selecionada', 'enviado', 'recusada', 'cancelada'] as const;
export type SituacaoFiltro = (typeof SITUACOES_FILTRO)[number];
export const ROTULO_SITUACAO_FILTRO: Record<SituacaoFiltro, string> = {
  pendente: 'Pendente', valida: 'Válida', selecionada: 'Selecionada', enviado: 'Enviado ao banco', recusada: 'Recusada', cancelada: 'Cancelada',
};
export const FILTROS_SITUACAO: { valor: 'todas' | SituacaoFiltro; rotulo: string }[] = [
  { valor: 'todas', rotulo: 'Todas' }, ...SITUACOES_FILTRO.map(s => ({ valor: s, rotulo: ROTULO_SITUACAO_FILTRO[s] })),
];
/** Situação única de um lançamento NÃO pago, nesta prioridade: Cancelada > Recusada > Enviado ao banco > Selecionada >
 *  Válida > Pendente. Recusada = recusado na Aprovação de pagamentos ainda enviado (statusPrincipal) ou que voltou da
 *  recusa (situação "em_aberto", com o motivo). Enviado ao banco = pendente de aprovação ou aprovado, ainda não pago.
 *  Pago ou conciliado (executado): null — só aparece em "Todas" (é achado pelo filtro Pagamento). */
export function situacaoDoFiltro(m: Partial<Movimento>, eventos: EventoAprovacao[] = [], hoje = ''): SituacaoFiltro | null {
  if (situacaoExecucao(m) !== null) return null;
  if (lancamentoCancelado(m)) return 'cancelada';
  const principal = statusPrincipal(m, eventos, hoje).status;
  const s = situacaoDe(m);
  if (principal === 'recusado' || s === 'em_aberto') return 'recusada';
  if (principal === 'enviado' || principal === 'aprovado') return 'enviado';
  if (s === 'selecionada' || s === 'valida') return s;
  return 'pendente';
}
/** "Todas" (ou vazio) deixa passar tudo; senão, só os não pagos com aquela situação. */
export const passaFiltroSituacao = (m: Partial<Movimento>, filtro: string, eventos: EventoAprovacao[] = [], hoje = '') =>
  !filtro || filtro === 'todas' || situacaoDoFiltro(m, eventos, hoje) === filtro;

// ---------- Ações da barra de seleção ----------
/** "voltar_valida": desfaz a seleção para pagamento (Selecionada → Válida). */
export type AcaoSituacao = 'valida' | 'cancelada' | 'selecionada' | 'voltar_valida' | 'voltar_pendente';
export const ROTULO_ACAO: Record<AcaoSituacao, string> = {
  valida: 'Marcar válida', cancelada: 'Marcar cancelada', selecionada: 'Selecionar para pagamento', voltar_valida: 'Voltar para válida',
  voltar_pendente: 'Voltar para pendente',
};
/** Situação gravada por cada ação. */
const SITUACAO_DA_ACAO: Record<AcaoSituacao, SituacaoPagamentoLanc> = {
  valida: 'valida', cancelada: 'cancelada', selecionada: 'selecionada', voltar_valida: 'valida',
  voltar_pendente: 'pendente',
};
/** Quem vê cada ação: analista (válida, cancelada), gestão (Gerente/Coordenador/Supervisor: selecionar para
 *  pagamento, nas Válidas, e voltar para válida, nas Selecionadas); administrador, todas. Ninguém marca "Em aberto"
 *  pela barra: o que não é selecionado continua Válida, e a volta para Em aberto acontece só pela recusa na Aprovação
 *  de pagamentos (com motivo; alteracoesDaRecusa). */
export const ACOES_DO_PERFIL: Record<PerfilAcoes, AcaoSituacao[]> = {
  analista: ['valida', 'cancelada', 'voltar_pendente'],
  gestao: ['selecionada', 'voltar_valida'],
  admin: ['valida', 'cancelada', 'selecionada', 'voltar_valida'],
};
/** Ações que só aparecem na barra quando a seleção tem um lançamento na situação de origem. */
export const SITUACAO_DE_ORIGEM: Partial<Record<AcaoSituacao, SituacaoPagamentoLanc>> = { voltar_valida: 'selecionada' };

// ---------- Histórico da situação de pagamento (dados.historicoSituacao; só acrescenta) ----------
export type EventoSituacao = { tipo: 'voltou_valida' | 'voltou_pendente'; de: SituacaoPagamentoLanc; para: SituacaoPagamentoLanc; em: string; por: string | null };
export const ROTULO_EVENTO_SITUACAO: Record<EventoSituacao['tipo'], string> = { voltou_valida: 'Voltou para válida', voltou_pendente: 'Voltou para pendente' };
export function eventosSituacao(m: Partial<Movimento> | null | undefined): EventoSituacao[] {
  const h = (m as any)?.historicoSituacao;
  return Array.isArray(h) ? h.filter((e: any) => e && e.tipo in ROTULO_EVENTO_SITUACAO).map((e: any) => ({ tipo: e.tipo, de: e.de, para: e.para, em: String(e.em ?? ''), por: e.por ?? null })) : [];
}
/** "Pagar" e "Marcar como pago" (envio ao banco/aprovação): analista e administrador. */
export const podePagar = (perfil: PerfilAcoes) => perfil === 'analista' || perfil === 'admin';

/** Por que a ação não vale para o lançamento (null = vale). `eventos`: decisões da Aprovação de pagamentos (para
 *  dizer "já aprovado" em vez de só "já enviado ao banco"). */
export function bloqueioDaAcao(m: Partial<Movimento>, acao: AcaoSituacao, eventos: EventoAprovacao[] = []): string | null {
  if (acao === 'voltar_pendente') {
    if (m.status === 'conciliado' || (m as any).conciliadoCom || (m as any).vinculadoA) return 'já conciliado';
    if (eventos.some(e => e.movimentoId === String(m.id) && e.status === 'aprovado')) return 'já aprovado';
    if (situacaoDe(m) === 'pendente') return 'já está Pendente';
  }
  if (m.origem === 'extrato') return 'linha do extrato';
  if (lancamentoExecutado(m)) return 'já pago';
  if (enviadoAoBanco(m)) return statusEfetivo(m, eventos).status === 'aprovado' ? 'já aprovado' : 'já enviado ao banco';
  const s = situacaoDe(m);
  if (acao === 'selecionada' && s !== 'valida') return 'só lançamentos Válida';
  if (acao === 'voltar_valida') return s === 'selecionada' ? null : 'só lançamentos Selecionada';
  if (acao === s) return `já está ${ROTULO_SITUACAO_LANC[s]}`;
  return null;
}

/** Alterações para levar o lançamento à situação (com quem/quando). O motivo de "Em aberto" (de uma recusa anterior)
 *  é limpo. */
export function alteracaoDeSituacao(acao: AcaoSituacao, por: string | null, agora = new Date()): Partial<Movimento> {
  return {
    situacaoPagamento: SITUACAO_DA_ACAO[acao], motivoEmAberto: '',
    situacaoPagamentoPor: por, situacaoPagamentoEm: agora.toISOString(),
  } as any;
}

/** Aplica a ação aos selecionados que podem recebê-la; os demais voltam com o motivo. "Voltar para válida" só mexe na
 *  situação (nada de data de pagamento nem envio) e registra no histórico quem voltou e quando. */
export function aplicarSituacao(lista: Movimento[], acao: AcaoSituacao, por: string | null, agora = new Date(), eventos: EventoAprovacao[] = []) {
  const alteracoes = alteracaoDeSituacao(acao, por, agora);
  const atualizar: { id: string; alteracoes: Partial<Movimento> }[] = [];
  const ignorados: { m: Movimento; motivo: string }[] = [];
  for (const m of lista ?? []) {
    const b = bloqueioDaAcao(m, acao, eventos);
    if (b) { ignorados.push({ m, motivo: b }); continue; }
    if (acao === 'voltar_valida' || acao === 'voltar_pendente') {
      const evento: EventoSituacao = { tipo: acao === 'voltar_valida' ? 'voltou_valida' : 'voltou_pendente', de: situacaoDe(m), para: SITUACAO_DA_ACAO[acao], em: agora.toISOString(), por };
      atualizar.push({ id: String(m.id), alteracoes: { ...alteracoes, historicoSituacao: [...eventosSituacao(m), evento] } as any });
    } else atualizar.push({ id: String(m.id), alteracoes });
  }
  return { atualizar, ignorados };
}

/** "Pagar": só lançamentos Válida ou Selecionada (e ainda não pagos, não enviados, fora o extrato). */
export const podeIrParaPagar = (m: Partial<Movimento>) =>
  m.origem !== 'extrato' && !lancamentoExecutado(m) && !enviadoAoBanco(m) && ['valida', 'selecionada'].includes(situacaoDe(m));

/** Lista do mês: primeiro as despesas em aberto (não pagas, qualquer situação), mantendo a ordem dentro de cada grupo. */
export function primeiroEmAberto<T>(lista: T[]): T[] {
  const abertas: T[] = []; const pagas: T[] = [];
  for (const m of lista ?? []) (lancamentoExecutado(m) ? pagas : abertas).push(m);
  return [...abertas, ...pagas];
}

// ---------- Recusa na Aprovação de pagamentos ----------
const dataBr = (d: Date) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
/** Texto gravado em motivoEmAberto: "Recusada por <nome> em <dd/mm/aaaa>: <motivo>". */
export const motivoDaRecusa = (nome: string | null, motivo: string, agora = new Date()) => `Recusada por ${nome || '—'} em ${dataBr(agora)}: ${String(motivo).trim()}`;

/** Recusado na aprovação: a despesa não foi paga. Volta para "Em aberto" com o motivo da recusa, sem data de pagamento e
 *  fora do envio ao banco (alteracaoDeEnvio com enviado = false, que registra "retirado" no histórico). A decisão continua
 *  em aprovacoes_pagamento. */
export function alteracoesDaRecusa(m: Partial<Movimento>, por: string | null, motivo: string, agora = new Date()): Partial<Movimento> {
  if (!String(motivo ?? '').trim()) throw new Error('Para recusar, escreva o motivo.');
  return {
    situacaoPagamento: 'em_aberto', motivoEmAberto: motivoDaRecusa(por, motivo, agora), situacaoPagamentoPor: por, situacaoPagamentoEm: agora.toISOString(),
    dataPagamento: '', ...(alteracaoDeEnvio(m, false, por, agora) as any),
  } as any;
}

/** Grava a volta para "Em aberto" dos recusados: relê os dados atuais de cada lançamento e mescla as alterações.
 *  Devolve os lançamentos atualizados (para atualizar a tela). */
export async function devolverRecusados(ids: string[], por: string | null, motivo: string, agora = new Date()): Promise<Movimento[]> {
  if (!ids.length) return [];
  const { data, error } = await (supabase.from('movimentos') as any).select('id, dados').in('id', ids);
  if (error) throw new Error(`Recusa gravada, mas não foi possível ler os lançamentos para voltar a Em aberto: ${error.message}`);
  const atualizados: Movimento[] = [];
  for (const r of data ?? []) {
    const atual = { ...(r.dados ?? {}), id: String(r.id) } as Movimento;
    const novo = await aplicarConciliacaoDoCadastro({ ...atual, ...alteracoesDaRecusa(atual, por, motivo, agora) }, String(r.id)) as Movimento;
    const { error: e2 } = await (supabase.from('movimentos') as any).update({ dados: novo, updated_at: agora.toISOString() }).eq('id', String(r.id));
    if (e2) throw new Error(`Recusa gravada, mas não foi possível voltar o lançamento ${r.id} para Em aberto: ${e2.message}`);
    atualizados.push(novo);
  }
  return atualizados;
}

