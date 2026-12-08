// Aprovação de pagamentos. Entram os lançamentos marcados "Enviado ao banco" em Contas a Pagar (o mesmo campo:
// dados.marcadoPagamento). A aprovação NÃO fica dentro de dados do lançamento: cada aprovação/recusa é uma linha em
// aprovacoes_pagamento (histórico, só inclusão), com uma fotografia do que foi aprovado. Se depois o analista mudar
// valor, vencimento, conta ou dados para pagamento, a aprovação deixa de valer (status efetivo volta a "pendente") e a
// diferença aparece no histórico. Só administrador aprova ou recusa (RLS e tela).
// Regras puras (sem cliente do navegador): o painel do servidor importa daqui.
import type { Movimento } from './types';
import { mesmaConta, mesmaEmpresa, valorLancamento } from './utils';
import { ORIGEM_PELA_CONCILIACAO } from './conciliacao-extrato';
export { ORIGEM_PELA_CONCILIACAO };

export type StatusAprovacao = 'pendente' | 'aprovado' | 'recusado';
export type Fotografia = { valor: number; dataVencimento: string; banco: string; dadosPagamento: string };
export type EventoAprovacao = {
  id?: number; movimentoId: string; empresaNome?: string; status: 'aprovado' | 'recusado'; motivo?: string | null;
  fotografia: Fotografia; usuarioId?: string | null; usuarioNome?: string | null; criadoEm: string;
};
export type LinhaAprovacao = Movimento & {
  statusAprovacao: StatusAprovacao; ultimoEvento?: EventoAprovacao; alteradoAposDecisao: string[]; eventos: EventoAprovacao[];
  linhaDoTempo: ItemLinhaDoTempo[]; dados: DadosPagamento;
};

// ---------- Eventos de envio ao banco ----------
// Cada marcação/desmarcação de "Enviado ao banco" acrescenta um evento em dados.historicoEnvio (nunca apaga os
// anteriores). Lançamento marcado antes desta regra, sem histórico, vale como um "enviado" (marcadoPagamentoPor/Em).
export type EventoEnvio = { tipo: 'enviado' | 'retirado' | 'alterado'; em: string; por: string | null; campos?: string[] };
export function eventosEnvio(m: Partial<Movimento> | null | undefined): EventoEnvio[] {
  const h = (m as any)?.historicoEnvio;
  const lista: EventoEnvio[] = Array.isArray(h) ? h.filter((e: any) => e && ['enviado', 'retirado', 'alterado'].includes(e.tipo)).map((e: any) => ({ tipo: e.tipo, em: String(e.em ?? ''), por: e.por ?? null, ...(Array.isArray(e.campos) ? { campos: e.campos.map(String) } : {}) })) : [];
  if (lista.length) return lista;
  if ((m as any)?.marcadoPagamento) return [{ tipo: 'enviado', em: String((m as any)?.marcadoPagamentoEm ?? ''), por: (m as any)?.marcadoPagamentoPor ?? null }];
  return [];
}
/** Alterações do lançamento ao marcar/desmarcar "Enviado ao banco": o campo de sempre + o evento novo no histórico. */
export function alteracaoDeEnvio(m: Partial<Movimento>, enviado: boolean, por: string | null, agora = new Date()) {
  const em = agora.toISOString();
  return {
    marcadoPagamento: enviado, marcadoPagamentoPor: enviado ? por : null, marcadoPagamentoEm: enviado ? em : null,
    historicoEnvio: [...eventosEnvio(m), { tipo: enviado ? 'enviado' : 'retirado', em, por }] as EventoEnvio[],
  };
}

/** Edição de lançamento enviado ao banco que muda valor, vencimento, conta ou dados para pagamento: registra o evento
 *  "alterado" (volta para aprovação). Outras mudanças (descrição, observação, classificação…) não geram evento. */
export function alteracaoDeEdicao(antes: Partial<Movimento>, depois: Partial<Movimento>, por: string | null, agora = new Date()): { historicoEnvio?: EventoEnvio[] } {
  if (!(antes as any)?.marcadoPagamento) return {};
  const campos = camposDeAprovacaoAlterados(antes, depois);
  if (!campos.length) return {};
  return { historicoEnvio: [...eventosEnvio(antes), { tipo: 'alterado', em: agora.toISOString(), por, campos }] };
}

// ---------- Linha do tempo (envio + decisões) ----------
export type TipoEvento = 'enviado' | 'reenviado' | 'retirado' | 'alterado' | 'aprovado' | 'recusado';
export type ItemLinhaDoTempo = { tipo: TipoEvento; em: string; por: string | null; motivo?: string | null; campos?: string[]; decisao?: EventoAprovacao };
export const ROTULO_EVENTO: Record<TipoEvento, string> = { enviado: 'Enviado ao banco', reenviado: 'Reenviado ao banco', retirado: 'Retirado do envio', alterado: 'Alterado (volta para aprovação)', aprovado: 'Aprovado', recusado: 'Recusado' };
const instante = (s?: string | null) => { const n = Date.parse(String(s ?? '')); return Number.isFinite(n) ? n : -Infinity; };
/** Eventos em ordem cronológica. Envio depois de outro evento aparece como "reenviado". */
export function linhaDoTempo(m: Partial<Movimento>, eventos: EventoAprovacao[]): ItemLinhaDoTempo[] {
  const envio: ItemLinhaDoTempo[] = eventosEnvio(m).map(e => ({ tipo: e.tipo, em: e.em, por: e.por, ...(e.campos ? { campos: e.campos } : {}) }));
  const dec: ItemLinhaDoTempo[] = eventos.filter(e => e.movimentoId === String(m.id))
    .sort((a, b) => instante(a.criadoEm) - instante(b.criadoEm) || (a.id ?? 0) - (b.id ?? 0))
    .map(e => ({ tipo: e.status, em: e.criadoEm, por: e.usuarioNome || e.usuarioId || null, motivo: e.motivo ?? null, decisao: e }));
  const todos = [...envio, ...dec].sort((a, b) => instante(a.em) - instante(b.em)); // estável: empate mantém envio antes
  return todos.map((e, i) => (e.tipo === 'enviado' && i > 0 ? { ...e, tipo: 'reenviado' as const } : e));
}

const cent = (v: number) => Math.round((Number(v) || 0) * 100) / 100;
const norm = (s?: string | null) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Enviado ao banco = o mesmo campo do checkbox de Contas a Pagar. */
export const enviadoAoBanco = (m: Partial<Movimento> | null | undefined) => Boolean((m as any)?.marcadoPagamento);

// ---------- Dados para pagamento (do texto do lançamento) ----------
export type DadosPagamento = { codigoBarras?: string; pix?: string; instrucoes: string; favorecido: string };
/** Código de barras (44–48 dígitos, com ou sem pontos/espaços), Pix copia-e-cola (000201…), favorecido (antes do
 *  primeiro " - ") e o restante como instruções. */
export function dadosParaPagamento(item?: string | null): DadosPagamento {
  const texto = String(item ?? '');
  const pix = texto.match(/0002010\S{20,}/)?.[0];
  const semPix = pix ? texto.replace(pix, ' ') : texto;
  const barras = semPix.match(/(?:\d[\d.\s]{42,60}\d)/g)?.map(b => b.replace(/\D/g, '')).find(b => b.length >= 44 && b.length <= 48);
  const partes = texto.split(' - ').map(p => p.trim()).filter(Boolean);
  const favorecido = (partes.length > 1 && /^\d+$/.test(partes[0]) ? partes[1] : partes[0]) ?? '';
  return { codigoBarras: barras, pix, instrucoes: texto, favorecido };
}

/** Fotografia do que é aprovado: valor, vencimento, conta e dados para pagamento. */
export function fotografia(m: Partial<Movimento>): Fotografia {
  return { valor: cent(valorLancamento(m as Movimento)), dataVencimento: String(m.dataVencimento ?? '').slice(0, 10), banco: String(m.banco ?? ''), dadosPagamento: String(m.item ?? '') };
}
const ROTULOS: Record<keyof Fotografia, string> = { valor: 'valor', dataVencimento: 'vencimento', banco: 'conta', dadosPagamento: 'dados para pagamento' };
/** Campos alterados desde a decisão (vazio = o lançamento é o mesmo que foi aprovado/recusado). */
/** "Dados para pagamento" comparáveis: código de barras e Pix extraídos do texto. Mudar só a descrição (sem mexer
 *  no código de barras/Pix) não conta como alteração. */
export function chaveDadosPagamento(texto?: string | null): string {
  const d = dadosParaPagamento(texto);
  return `${d.codigoBarras ?? ''}|${d.pix ?? ''}`;
}
export function alteracoesDesde(m: Partial<Movimento>, f: Fotografia): string[] {
  const atual = fotografia(m);
  return (Object.keys(ROTULOS) as (keyof Fotografia)[]).filter(k => (k === 'dadosPagamento'
    ? chaveDadosPagamento(atual[k]) !== chaveDadosPagamento(f[k])
    : String(atual[k]) !== String(f[k]))).map(k => ROTULOS[k]);
}
/** Edição: quais dos 4 campos de aprovação mudaram (valor, vencimento, conta, dados para pagamento). */
export const camposDeAprovacaoAlterados = (antes: Partial<Movimento>, depois: Partial<Movimento>) => alteracoesDesde(depois, fotografia(antes));

/** Status efetivo: a última decisão vale enquanto o lançamento não mudar; mudou → volta para pendente. */
export const ROTULO_STATUS_APROVACAO: Record<StatusAprovacao, string> = { pendente: 'Pendente de aprovação', aprovado: 'Aprovado', recusado: 'Recusado' };

/** Nome gravado em registros (decisões, envio ao banco): nome do perfil; sem nome, o e-mail. Nunca o telefone. */
export function nomeParaRegistro(user: { user_metadata?: Record<string, unknown> | null; email?: string | null } | null | undefined): string | null {
  const nome = String(user?.user_metadata?.nome ?? '').trim();
  return nome || String(user?.email ?? '').trim() || null;
}

/** Status pelo evento mais recente: enviado/reenviado → pendente; aprovado/recusado → a decisão, enquanto valor,
 *  vencimento, conta e dados para pagamento não mudarem (mudou → pendente); retirado → fora da aprovação. */
export function statusEfetivo(m: Partial<Movimento>, eventos: EventoAprovacao[]): { status: StatusAprovacao; ultimo?: EventoAprovacao; alterado: string[]; retirado: boolean } {
  const tempo = linhaDoTempo(m, eventos);
  const ultimo = tempo[tempo.length - 1];
  if (!ultimo || !ultimo.decisao) return { status: 'pendente', alterado: ultimo?.tipo === 'alterado' ? (ultimo.campos ?? []) : [], retirado: ultimo?.tipo === 'retirado' };
  const alterado = alteracoesDesde(m, ultimo.decisao.fotografia);
  return { status: alterado.length ? 'pendente' : ultimo.decisao.status, ultimo: ultimo.decisao, alterado, retirado: false };
}

// ---------- Status principal (coluna "Status" de Contas a Pagar) ----------
export type StatusPrincipal = 'conciliado' | 'pago' | 'extrato_pendente' | 'recusado' | 'aprovado' | 'enviado' | 'vencido' | 'a_vencer' | 'cancelado' | 'rejeitado';
export const ROTULO_STATUS_PRINCIPAL: Record<StatusPrincipal, string> = {
  conciliado: 'Conciliado', pago: 'Pago (não conciliado)', extrato_pendente: 'Extrato pendente de conciliação',
  recusado: 'Recusado', aprovado: 'Aprovado', enviado: 'Enviado ao banco', vencido: 'Vencido', a_vencer: 'A vencer', cancelado: 'Cancelado', rejeitado: 'Rejeitado',
};
/** Situação de pagamento "Cancelada" (dados.situacaoPagamento; ver situacao-pagamento.ts): sai dos vencidos. */
export const lancamentoCancelado = (m: any) => String(m?.situacaoPagamento ?? '').trim().toLowerCase() === 'cancelada';
/** Rejeitado (Conciliação ou Receitas: status "rejeitado"): não é pago/recebido nem soma, mesmo com data de pagamento
 *  (a data fica só para o histórico). Desfazer a rejeição volta a "pendente". */
export const lancamentoRejeitado = (m: any) => m?.status === 'rejeitado';
/** Fora de todos os totais (somas, saldos, recebidas/pagas, previstas/em aberto): cancelado ou rejeitado. */
export const foraDosTotais = (m: any) => lancamentoCancelado(m) || lancamentoRejeitado(m);
/** Executado (sai de "Em aberto"): veio do extrato, tem data de pagamento ou está marcado como conciliado. */
export const lancamentoExecutado = (m: any) => !lancamentoRejeitado(m) && (m?.origem === 'extrato' || Boolean(m?.dataPagamento) || m?.status === 'conciliado');
/** Conciliado de verdade: status conciliado E vínculo gravado (conciliadoCom: linha do extrato, lote da conciliação ou
 *  MANUAL-CAIXA- do caixa Dinheiro). A linha do próprio extrato aprovada sozinha (classificação + plano) também conta:
 *  ela é o registro do banco. Só data de pagamento não basta. */
export const lancamentoConciliado = (m: any) => m?.status === 'conciliado' && (Boolean(String(m?.conciliadoCom ?? '').trim()) || m?.origem === 'extrato');
/** Situação de um lançamento executado: conciliado, extrato ainda sem vínculo ou pago sem conciliação. null = não executado. */
export function situacaoExecucao(m: any): 'conciliado' | 'extrato_pendente' | 'pago' | null {
  if (lancamentoConciliado(m)) return 'conciliado';
  if (m?.origem === 'extrato') return 'extrato_pendente';
  return lancamentoExecutado(m) ? 'pago' : null;
}
/** Baixado no IXC em conta bancária (sincronização: dados.ixcBaixa), com conta e ainda sem conciliar com o extrato. */
export const ROTULO_BAIXADA_IXC = 'Baixada no IXC — falta conciliar';
export const baixadaNoIxcFaltaConciliar = (m: any) => !!m?.ixcBaixa && m?.origem !== 'extrato' && !!String(m?.banco ?? '').trim()
  && !/^DINHEIRO$/i.test(String(m?.banco ?? '').trim()) && situacaoExecucao(m) === 'pago';
/** Situação de pagamento (coluna "Pagamento" de Contas a Pagar): situacaoExecucao, com "Em aberto" quando não executado. */
export type SituacaoPagamento = 'conciliado' | 'pago' | 'extrato_pendente' | 'aberto';
export const ROTULO_SITUACAO_PAGAMENTO: Record<SituacaoPagamento, string> = {
  conciliado: 'Conciliado', pago: 'Pago (não conciliado)', extrato_pendente: 'Extrato pendente de conciliação', aberto: 'Em aberto',
};
export const situacaoPagamento = (m: any): SituacaoPagamento => situacaoExecucao(m) ?? 'aberto';
/** Um status por lançamento, nesta prioridade: Conciliado → Extrato pendente de conciliação → Pago (não conciliado) →
 *  Recusado → Aprovado → Enviado ao banco (pendente de aprovação) → Vencido → A vencer. Recusado/Aprovado/Enviado só
 *  valem enquanto "Enviado ao banco" está marcado. */
export function statusPrincipal(m: Partial<Movimento>, eventos: EventoAprovacao[], hoje: string): { status: StatusPrincipal; titulo: string } {
  if (lancamentoRejeitado(m)) return { status: 'rejeitado', titulo: `Rejeitado${(m as any).motivoRejeicao ? `: ${(m as any).motivoRejeicao}` : ''} (fora dos totais)` };
  const exec = situacaoExecucao(m);
  if (exec === 'conciliado') return { status: 'conciliado', titulo: `Conciliado com o banco${(m as any).conciliadoCom ? ` (${(m as any).conciliadoCom})` : ''}` };
  if (exec === 'extrato_pendente') return { status: 'extrato_pendente', titulo: 'Linha do extrato ainda sem vínculo com um lançamento' };
  if (exec === 'pago') return { status: 'pago', titulo: 'Com data de pagamento, sem vínculo com o extrato do banco' };
  if (enviadoAoBanco(m)) {
    const s = statusEfetivo(m, eventos);
    const por = s.ultimo?.usuarioNome ? ` por ${s.ultimo.usuarioNome}` : '';
    if (s.status === 'recusado') return { status: 'recusado', titulo: `Recusado${por}: ${String(s.ultimo?.motivo ?? '').trim() || 'sem motivo'}` };
    if (s.status === 'aprovado') return { status: 'aprovado', titulo: `Aprovado${por}` };
    const tempo = linhaDoTempo(m, eventos);
    const ult = tempo[tempo.length - 1];
    return { status: 'enviado', titulo: s.alterado.length ? `Pendente de aprovação: alterado depois da decisão (${s.alterado.join(', ')})` : ult?.tipo === 'reenviado' ? 'Pendente de aprovação: reenviado ao banco' : 'Pendente de aprovação' };
  }
  if (lancamentoCancelado(m)) return { status: 'cancelado', titulo: 'Cancelado: fora dos vencidos' };
  return String(m.dataVencimento ?? '') < hoje ? { status: 'vencido', titulo: 'Vencido sem pagamento' } : { status: 'a_vencer', titulo: 'A vencer' };
}

// ---------- Origem da aprovação (Relatórios) ----------
export const SEM_APROVACAO = 'Sem aprovação';
/** Último evento de decisão (aprovado/recusado) do lançamento em aprovacoes_pagamento: "Aprovado por Fulano em
 *  dd/mm/aaaa hh:mm". Sem decisão: a origem gravada na conciliação ("Aprovação pela conciliação", ver
 *  vincularExtrato), se houver; senão "Sem aprovação". */
export function origemDaAprovacao(movimentoId: string, eventos: EventoAprovacao[], m?: Partial<Movimento> | null): string {
  const id = String(movimentoId);
  let ultimo: EventoAprovacao | undefined;
  for (const e of eventos ?? []) if (String(e.movimentoId) === id && (!ultimo || String(e.criadoEm) >= String(ultimo.criadoEm))) ultimo = e;
  if (!ultimo) return (m as any)?.origemAprovacao === ORIGEM_PELA_CONCILIACAO ? ORIGEM_PELA_CONCILIACAO : SEM_APROVACAO;
  const quando = Number.isFinite(Date.parse(ultimo.criadoEm)) ? new Date(ultimo.criadoEm).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  return `${ultimo.status === 'aprovado' ? 'Aprovado' : 'Recusado'} por ${ultimo.usuarioNome || '—'}${quando ? ` em ${quando}` : ''}`;
}

/** Opções do filtro "Pagamento" de Contas a Pagar (antes "Status"), na ordem do select. "Enviado ao banco" e
 *  "Cancelada" passaram para o filtro "Situação" (situacao-pagamento.ts). */
export const FILTROS_STATUS_CONTAS_PAGAR = ['Todos', 'Em aberto', 'Vencidos', 'A vencer', 'Conciliado', 'Pagos não conciliados', ROTULO_BAIXADA_IXC] as const;
/** Filtro "Pagamento" de Contas a Pagar. Executado = situacaoExecucao (extrato, data de pagamento ou conciliado).
 *  Em aberto = Vencidos + A vencer (não executados, pelo vencimento, com ou sem envio ao banco). Canceladas não entram
 *  em Em aberto, Vencidos nem A vencer. Conciliado = statusPrincipal conciliado (com vínculo); Pagos não conciliados =
 *  executado sem conciliação (pago com data ou linha do extrato ainda sem vínculo). Valor desconhecido: passa tudo. */
export function passaFiltroStatus(m: Partial<Movimento>, filtro: string, eventos: EventoAprovacao[], hoje: string): boolean {
  if (filtro === 'Conciliado') return statusPrincipal(m, eventos, hoje).status === 'conciliado';
  const exec = situacaoExecucao(m);
  if (filtro === 'Pagos não conciliados') return exec === 'pago' || exec === 'extrato_pendente';
  if (filtro === ROTULO_BAIXADA_IXC) return baixadaNoIxcFaltaConciliar(m);
  const aberto = exec === null && !foraDosTotais(m);
  const vencimento = String(m.dataVencimento ?? '');
  if (filtro === 'Em aberto') return aberto;
  if (filtro === 'Vencidos') return aberto && vencimento < hoje;
  if (filtro === 'A vencer') return aberto && vencimento >= hoje;
  return true;
}

export function montarLinhas(movimentos: Movimento[], eventos: EventoAprovacao[]): LinhaAprovacao[] {
  return (movimentos ?? []).filter(enviadoAoBanco).map(m => {
    const s = statusEfetivo(m, eventos);
    return { ...m, statusAprovacao: s.status, ultimoEvento: s.ultimo, alteradoAposDecisao: s.alterado, eventos: eventos.filter(e => e.movimentoId === String(m.id)), linhaDoTempo: linhaDoTempo(m, eventos), dados: dadosParaPagamento(m.item) };
  }).filter(l => !statusEfetivo(l, eventos).retirado && !(l.statusAprovacao === 'pendente' && l.status === 'conciliado' && !l.eventos.some(e => e.status === 'aprovado')));
}

// ---------- Filtros e totais ----------
export type FiltrosAprovacao = { empresa: string; conta: string; vencDe: string; vencAte: string; pagDe: string; pagAte: string; status: StatusAprovacao | 'todos'; busca: string };
export function filtrarAprovacoes(linhas: LinhaAprovacao[], f: FiltrosAprovacao): LinhaAprovacao[] {
  const termo = norm(f.busca);
  return linhas.filter(l => {
    if (f.empresa && f.empresa !== 'Todas' && !mesmaEmpresa(l.empresaNome, f.empresa)) return false;
    if (f.conta && f.conta !== 'Todas' && !mesmaConta(l.banco, f.conta)) return false;
    const venc = String(l.dataVencimento ?? '').slice(0, 10); const pag = String(l.dataPagamento ?? '').slice(0, 10);
    if (f.vencDe && venc < f.vencDe) return false;
    if (f.vencAte && venc > f.vencAte) return false;
    if (f.pagDe && (!pag || pag < f.pagDe)) return false;
    if (f.pagAte && (!pag || pag > f.pagAte)) return false;
    if (f.status !== 'todos' && l.statusAprovacao !== f.status) return false;
    if (termo) {
      const v = valorLancamento(l);
      const alvos = [l.item, l.dados.favorecido, String(l.id), v.toFixed(2), v.toFixed(2).replace('.', ','), v.toLocaleString('pt-BR', { minimumFractionDigits: 2 })];
      if (!alvos.some(a => norm(a).includes(termo))) return false;
    }
    return true;
  });
}

export type Soma = { qtd: number; valor: number };
const somar = (ls: LinhaAprovacao[]): Soma => ({ qtd: ls.length, valor: cent(ls.reduce((t, l) => t + valorLancamento(l), 0)) });
export function totaisAprovacao(linhas: LinhaAprovacao[]) {
  const por = (chave: (l: LinhaAprovacao) => string) => {
    const m = new Map<string, LinhaAprovacao[]>();
    for (const l of linhas) { const k = chave(l) || '(sem)'; m.set(k, [...(m.get(k) ?? []), l]); }
    return [...m.entries()].map(([nome, ls]) => ({ nome, total: somar(ls), pendente: somar(ls.filter(l => l.statusAprovacao === 'pendente')), aprovado: somar(ls.filter(l => l.statusAprovacao === 'aprovado')) }))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  };
  return {
    total: somar(linhas), pendente: somar(linhas.filter(l => l.statusAprovacao === 'pendente')),
    aprovado: somar(linhas.filter(l => l.statusAprovacao === 'aprovado')), recusado: somar(linhas.filter(l => l.statusAprovacao === 'recusado')),
    porEmpresa: por(l => String(l.empresaNome ?? '')), porConta: por(l => String(l.banco ?? '')),
  };
}

// ---------- Decisões (só admin) ----------
export class SemPermissaoAprovacao extends Error { constructor() { super('Somente o administrador ou o aprovador pode aprovar ou recusar pagamentos.'); } }

/** Linhas a gravar em aprovacoes_pagamento (uma por lançamento). Recusar exige motivo escrito. */
export function decisoes(linhas: LinhaAprovacao[], status: 'aprovado' | 'recusado', motivo: string | undefined, podeAprovar: boolean, usuario: { id: string | null; nome: string | null }, agora = new Date()) {
  if (!podeAprovar) throw new SemPermissaoAprovacao();
  if (status === 'recusado' && !String(motivo ?? '').trim()) throw new Error('Para recusar, escreva o motivo.');
  if (!linhas.length) throw new Error('Selecione ao menos um lançamento.');
  return linhas.map(l => ({
    // A tabela no banco não tem coluna empresa_nome: a empresa vai junto na fotografia (só informativo).
    movimento_id: String(l.id), status, motivo: status === 'recusado' ? String(motivo).trim() : (motivo?.trim() || null),
    fotografia: { ...fotografia(l), empresaNome: String(l.empresaNome ?? '') }, usuario_id: usuario.id, usuario_nome: usuario.nome, criado_em: agora.toISOString(),
  }));
}

