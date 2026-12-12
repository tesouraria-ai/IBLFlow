// Sincronização automática do IXC (despesas): regras puras, sem banco e sem rede. A execução real fica em
// ixc-agenda.functions.ts (roda a mesma lógica dos botões), e o endpoint em ixc-agenda-endpoint.ts.
import type { AcessoChave, ModoLeitura, Operacao, PeriodoLeitura } from './ixc-sincronizacao';

/** Cabeçalho do endpoint agendado e o nome do segredo (variável de ambiente IXC_AGENDA_TOKEN). */
export const HEADER_TOKEN_AGENDA = 'x-ixc-agenda-token';
export const SEGREDO_AGENDA = 'IXC_AGENDA_TOKEN';
/** Catálogos: configuração por acesso (automatica, pausada) e o registro de cada execução. */
export const TIPO_AGENDA = 'ixc_agenda';
export const TIPO_EXECUCAO = 'ixc_sync_execucao';
/** Interruptor dos recebimentos em dinheiro (por acesso), separado do das despesas. Padrão: desligado. */
export const TIPO_AGENDA_RECEITAS = 'ixc_agenda_receitas';
/** Prazo da execução automática (o endpoint tem 300 s). Despesas + recebimentos até aqui; o que não cabe fica para a próxima. */
export const PRAZO_EXECUCAO_MS = 240_000;
/** Quantas execuções aparecem no histórico da tela. */
export const HISTORICO_AGENDA = 20;
/** Autor gravado nos lançamentos alterados pela execução automática (campo alteradoPor). */
export const POR_AGENDA = 'IXC (automático)';
/** Acessos que a agenda considera. */
export const ACESSOS_AGENDA: AcessoChave[] = ['ibl', 'mlnet'];
/** Origem de cada execução: a agendada (registros antigos não trazem o campo) e o botão "Atualizar agora" (admin). */
export const ORIGEM_MANUAL = 'manual (atualizar agora)';

/** Status possíveis de uma execução (ou de uma tentativa que não executou nada). */
export type StatusAgenda = 'ok' | 'desligada' | 'pausada' | 'sem_vinculo' | 'ja_rodando' | 'leitura_incompleta' | 'erro_ixc' | 'erro_gravacao' | 'erro';

/** Compara o token em tempo constante (sem vazar o tamanho nem o conteúdo pelo tempo de resposta). Sem segredo
 *  configurado, nada confere. */
export function tokenConfere(recebido: string | null | undefined, esperado: string | null | undefined): boolean {
  if (!esperado || !recebido) return false;
  const a = new TextEncoder().encode(recebido);
  const b = new TextEncoder().encode(esperado);
  const n = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < n; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

/** Contagem das operações gravadas (sem as que falharam). */
export function contarGravadas(ops: Operacao[], falhas: Set<string>): { criados: number; atualizados: number; pagos: number; cancelados: number } {
  const c = { criados: 0, atualizados: 0, pagos: 0, cancelados: 0 };
  for (const o of ops) {
    if (falhas.has(o.id)) continue;
    if (o.tipo === 'criar') c.criados++;
    else if (o.tipo === 'atualizar') c.atualizados++;
    else if (o.tipo === 'pagar') c.pagos++;
    else if (o.tipo === 'cancelar') c.cancelados++;
  }
  return c;
}

/** Registro de uma execução (sem dados sensíveis: só contagens, datas, acesso e um código de erro). */
/** Parte de recebimentos de uma execução (só quando o interruptor dos recebimentos está ligado ou houve tentativa). */
export type ReceitasExecucao = {
  status: 'ok' | 'desligada' | 'pausada' | 'leitura_incompleta' | 'prazo' | 'erro_leitura' | 'erro_gravacao';
  criados: number; atualizados: number; estornados: number; pendencias: number; erro: string | null;
};
/** Tempo, em ms, de cada parte da execução (para ajustar o prazo). */
export type TemposExecucao = { totalMs: number; receitasMs: number | null };

export type RegistroExecucao = {
  acesso: AcessoChave; inicio: string; fim: string;
  /** Horário de Brasília do fim (ISO -03:00). Ausente nos registros anteriores a esta gravação. */
  em?: string; status: StatusAgenda;
  /** Modo da leitura (mês ou completa), período lido e títulos que o IXC devolveu. Nulos quando não houve leitura. */
  modo: ModoLeitura | null; periodo: PeriodoLeitura | null; lidos: number;
  criados: number; atualizados: number; pagos: number; cancelados: number;
  pendencias: number; conflitos: number; informativas: number; erro: string | null;
  /** Recebimentos e tempos (ausentes nos registros anteriores à gravação automática de recebimentos). */
  receitas?: ReceitasExecucao | null; tempos?: TemposExecucao | null;
  /** Origem (só nas execuções manuais: ORIGEM_MANUAL) e o usuário administrador que clicou (id). Ausentes na agendada. */
  origem?: string; iniciadoPor?: string | null;
};

/** Data e hora de Brasília (UTC-3) no formato dd/mm hh:mm. */
export const dataHora = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  // horário de Brasília (UTC-3), sem depender do fuso do servidor
  const b = new Date(d.getTime() - 3 * 3600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(b.getUTCDate())}/${p(b.getUTCMonth() + 1)} ${p(b.getUTCHours())}:${p(b.getUTCMinutes())}`;
};

/** "Última sincronização automática: 22/11 15:00 · 4 criados · 2 pagos · 1 pendência" (ou o motivo de não ter gravado). */
export function resumoExecucao(r: RegistroExecucao | null | undefined): string {
  if (!r) return 'Nenhuma sincronização automática ainda.';
  const quando = dataHora(r.inicio);
  const rotulo = r.origem === ORIGEM_MANUAL ? 'Última sincronização (atualizar agora)' : 'Última sincronização automática';
  if (r.status !== 'ok') return `${rotulo}: ${quando} · ${TEXTO_STATUS[r.status]}`;
  // só o que aconteceu (contagens zeradas não aparecem)
  const partes = [[r.criados, 'criado', 'criados'], [r.atualizados, 'atualizado', 'atualizados'], [r.pagos, 'pago', 'pagos'], [r.cancelados, 'cancelado', 'cancelados'], [r.pendencias, 'pendência', 'pendências']]
    .filter(([n]) => Number(n) > 0).map(([n, um, varios]) => `${n} ${Number(n) === 1 ? um : varios}`);
  const rec = r.receitas && r.receitas.status !== 'desligada' ? ` · recebimentos: ${r.receitas.status === 'ok' ? `${r.receitas.criados} criados, ${r.receitas.atualizados} atualizados, ${r.receitas.estornados} estornados, ${r.receitas.pendencias} pendências` : TEXTO_RECEITAS[r.receitas.status]}` : '';
  return `${rotulo}: ${quando}${partes.length ?` · ${partes.join(' · ')}` : ' · nada a gravar'}${rec}`;
}

/** O que o botão "Atualizar agora" recebe de volta: o resultado da execução que ele esperou. */
export type ResumoAtualizacao = Pick<RegistroExecucao, 'inicio' | 'status' | 'erro' | 'criados' | 'atualizados' | 'pagos' | 'cancelados' | 'pendencias' | 'conflitos' | 'receitas'>;

/** Resumo de uma execução "Atualizar agora" (o que foi gravado, ou o motivo de não ter gravado). */
export function resumoAtualizacaoAgora(r: ResumoAtualizacao): string {
  const quando = dataHora(r.inicio);
  if (r.status !== 'ok') return `Atualização agora (${quando}): ${TEXTO_STATUS[r.status]}${r.erro ? ` · ${r.erro}` : ''}`;
  const rec = r.receitas && r.receitas.status !== 'desligada'
    ? ` · recebimentos: ${r.receitas.status === 'ok' ? `${r.receitas.criados} criados, ${r.receitas.atualizados} atualizados, ${r.receitas.estornados} estornados, ${r.receitas.pendencias} pendências` : TEXTO_RECEITAS[r.receitas.status]}`
    : '';
  return `Atualização agora (${quando}) gravada: ${r.criados} criados · ${r.atualizados} atualizados · ${r.pagos} pagos · ${r.cancelados} cancelados · ${r.pendencias} pendências · ${r.conflitos} conflitos${rec}`;
}

/** Rótulos dos estados dos recebimentos no histórico e no resumo. */
export const TEXTO_RECEITAS: Record<ReceitasExecucao['status'], string> = {
  ok: 'gravados', desligada: 'interruptor desligado', pausada: 'pausados', leitura_incompleta: 'leitura incompleta: nada gravado',
  prazo: 'prazo da execução: ficam para a próxima', erro_leitura: 'erro na leitura', erro_gravacao: 'erro ao gravar',
};

export const TEXTO_STATUS: Record<StatusAgenda, string> = {
  ok: 'gravada',
  desligada: 'sincronização automática desligada',
  pausada: 'pausada: nada foi gravado',
  sem_vinculo: 'vínculo ainda não concluído: nada foi gravado',
  ja_rodando: 'já havia uma execução em andamento: esta saiu sem fazer nada',
  leitura_incompleta: 'leitura do IXC incompleta: nada foi gravado (nem cancelamentos)',
  erro_ixc: 'falha na leitura do IXC: nada foi gravado',
  erro_gravacao: 'falha ao gravar: alguns lançamentos podem não ter sido gravados',
  erro: 'erro inesperado: a execução parou antes de terminar',
};

/** Pendências desde a última execução: as da última execução gravada (o contador da tela). */
export const pendenciasDaUltima = (historico: RegistroExecucao[]): number => historico[0]?.pendencias ?? 0;
