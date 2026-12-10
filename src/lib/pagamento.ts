// Marcar como pago com data de pagamento. A regra de "pago" do app continua a mesma: tem data de pagamento
// (dados.dataPagamento) → aparece como "Pago/conciliado". O status NÃO muda (fica pendente até conciliar com o
// extrato) e a competência NÃO muda (é a do lançamento, não a do pagamento). Qualquer data é aceita, inclusive
// retroativa (ex.: pagamento de agosto registrado em novembro); data futura só gera aviso.
// Caixa Dinheiro ou ficha de sócio (ehSemBanco: conta sem banco) não passam pela Aprovação de pagamentos: no "Pagar"
// entram pagos e conciliados na data (pagarNoCaixa).
import type { Movimento } from './types';
import { aplicarConciliacaoDoCadastro } from './conciliacao-automatica';
import { supabase } from '@/integrations/supabase/client';

export const dataHoje = (agora: Date = new Date()) => `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}-${String(agora.getDate()).padStart(2, '0')}`;
export const dataValida = (d?: string | null) => /^\d{4}-\d{2}-\d{2}$/.test(String(d ?? '')) && !Number.isNaN(new Date(`${d}T12:00:00`).getTime());
export const dataFutura = (d: string, agora: Date = new Date()) => dataValida(d) && d > dataHoje(agora);
export const exibirData = (d?: string | null) => (dataValida(d) ? `${d!.slice(8, 10)}/${d!.slice(5, 7)}/${d!.slice(0, 4)}` : '');

/** Lançamentos que recebem a data (os do extrato já são o próprio pagamento e ficam de fora). "Marcar como pago" também
 *  envia o lançamento para a Aprovação de pagamentos, igual ao "Pagar" (alteracaoDeEnvio: marcadoPagamento,
 *  historicoEnvio, marcadoPagamentoPor/Em) — só quando ele ainda não tinha data nem estava enviado (alterar a data de um
 *  pago não reenvia) e não é do caixa Dinheiro ou ficha de sócio (que, como no "Pagar", não passam pela aprovação). */
export function alteracoesDePagamento(lancamentos: Movimento[], data: string, opcoes: { por?: string | null; bancos?: ContaBancaria[]; agora?: Date } = {}): { atualizar: { id: string; alteracoes: Partial<Movimento> }[]; ignorados: Movimento[] } {
  if (!dataValida(data)) throw new Error('Informe uma data de pagamento válida.');
  const atualizar: { id: string; alteracoes: Partial<Movimento> }[] = [];
  const ignorados: Movimento[] = [];
  for (const m of lancamentos ?? []) {
    if (m.origem === 'extrato') { ignorados.push(m); continue; }
    const caixa = !!opcoes.bancos && ehSemBanco(contaAtual(m, opcoes.bancos));
    const enviar = !(m as any).marcadoPagamento && !dataValida(String(m.dataPagamento ?? '').slice(0, 10)) && !caixa;
    atualizar.push({ id: String(m.id), alteracoes: { dataPagamento: data, ...(enviar ? alteracaoDeEnvio(m, true, opcoes.por ?? null, opcoes.agora) as any : {}) } });
  }
  return { atualizar, ignorados };
}

// ---------- Desfazer pagamento ----------
export const MOTIVO_DESFAZER_APROVADO = 'Já aprovado na Aprovação de pagamentos: o pagamento não pode ser desfeito.';
export const MOTIVO_DESFAZER_CONCILIADO = 'Já conciliado com o extrato: desfaça a conciliação antes.';
export const MOTIVO_DESFAZER_EXTRATO = 'Linha do extrato: o pagamento é o próprio extrato.';
export const MOTIVO_DESFAZER_SEM_DATA = 'Sem data de pagamento.';

/** "Desfazer pagamento": limpa a data de pagamento e retira o envio (alteracaoDeEnvio com enviado = false), se ainda não
 *  foi aprovado nem conciliado. Devolve o motivo quando não pode. */
export function desfazerPagamento(m: Movimento, eventos: EventoAprovacao[], por: string | null, agora = new Date()):
  { ok: true; alteracoes: Partial<Movimento> } | { ok: false; motivo: string } {
  if (m.origem === 'extrato') return { ok: false, motivo: MOTIVO_DESFAZER_EXTRATO };
  if (!String(m.dataPagamento ?? '').trim()) return { ok: false, motivo: MOTIVO_DESFAZER_SEM_DATA };
  if (m.status === 'conciliado' || lancamentoConciliado(m)) return { ok: false, motivo: MOTIVO_DESFAZER_CONCILIADO };
  if (enviadoAoBanco(m) && statusEfetivo(m, eventos ?? []).status === 'aprovado') return { ok: false, motivo: MOTIVO_DESFAZER_APROVADO };
  return { ok: true, alteracoes: { dataPagamento: '', ...(enviadoAoBanco(m) ? alteracaoDeEnvio(m, false, por, agora) as any : {}) } };
}

// ---------- "Pagar" (Contas a Pagar) ----------
import type { ContaBancaria } from './types';
import { ehContaFicha } from './socios';
import { alteracaoDeEnvio, enviadoAoBanco, lancamentoConciliado, statusEfetivo, type EventoAprovacao } from './aprovacoes';
import { contaDoLancamento, mesmaEmpresa } from './utils';

const normTxt = (s?: string | null) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/^FILIAL\s*-\s*/, '').replace(/\s+/g, ' ').trim();
export const MSG_CONTA_OBRIGATORIA = 'Informe a conta bancária: despesa com data de pagamento exige conta.';

/** Caixa Dinheiro (conta tipo "caixa" chamada Dinheiro): pago direto, sem aprovação. */
export const ehCaixaDinheiro = (c?: Pick<ContaBancaria, 'tipo' | 'nome'> | null) => !!c && c.tipo === 'caixa' && /DINHEIRO/.test(normTxt(c.nome));
/** Conta sem banco: caixa Dinheiro, ficha de sócio (tipo "ficha") ou a conta "Ficha Sócio" pelo nome, mesmo cadastrada como
 *  tipo "banco" (ehContaFicha, o mesmo reconhecimento do crédito automático na ficha). Pago direto, sem aprovação nem
 *  envio ao banco. */
export const ehSemBanco = (c?: Pick<ContaBancaria, 'tipo' | 'nome'> | null) => ehCaixaDinheiro(c) || ehContaFicha(c);

/** Conta do lançamento no cadastro (se houver). */
export const contaAtual = (m: Partial<Movimento>, bancos: ContaBancaria[]) => (m?.banco ? contaDoLancamento(m as any, (bancos ?? []).filter(b => b.ativa !== false)) : undefined);

/** Contas bancárias (tipo banco) da empresa do lançamento, ativas. */
export const contasBancoDaEmpresa = (m: Partial<Movimento>, bancos: ContaBancaria[]) =>
  (bancos ?? []).filter(b => b.ativa !== false && (b.tipo ?? 'banco') === 'banco' && !!m?.empresaNome && mesmaEmpresa(b.empresaNome, m.empresaNome));

/** Conta pré-selecionada para "Pagar": a do lançamento, se for banco; senão a única conta bancária da empresa; com mais
 *  de uma, a da filial do lançamento; sem correspondência → undefined (o usuário escolhe). */
export function contaSugerida(m: Partial<Movimento>, bancos: ContaBancaria[]): ContaBancaria | undefined {
  const atual = contaAtual(m, bancos);
  if (atual && !ehSemBanco(atual)) return atual; // conta já definida (banco, PagSeguro…) fica
  const daEmpresa = contasBancoDaEmpresa(m, bancos);
  if (daEmpresa.length === 1) return daEmpresa[0];
  const filial = normTxt(m?.filial);
  if (!filial) return undefined;
  const daFilial = daEmpresa.filter(b => normTxt(b.filial) === filial || normTxt(b.nome).startsWith(`${filial} `) || normTxt(b.nome).startsWith(`${filial}/`));
  return daFilial.length === 1 ? daFilial[0] : undefined;
}

/** "Pagar" em operação do banco: grava a conta e marca "Enviado ao banco" (vai para a Aprovação de pagamentos). Com
 *  `data`, grava também a data de pagamento informada no diálogo (qualquer data válida, inclusive anterior). */
export function pagarNoBanco(m: Partial<Movimento>, conta: ContaBancaria | undefined, por: string | null, agora = new Date(), data?: string): Partial<Movimento> {
  if (!conta) throw new Error('Selecione a conta bancária para pagar.');
  if (ehSemBanco(conta)) throw new Error('Ficha e caixa Dinheiro não vão ao banco.');
  if (data !== undefined && !dataValida(data)) throw new Error('Informe uma data de pagamento válida.');
  return { banco: conta.nome, ...(data !== undefined ? { dataPagamento: data } : {}), ...(alteracaoDeEnvio(m, true, por, agora) as any) };
}

/** "Pagar" em operação do caixa Dinheiro ou ficha de sócio: pago e conciliado na data informada, sem aprovação nem envio ao banco. */
export function pagarNoCaixa(data: string, por: string | null, agora = new Date()): Partial<Movimento> {
  if (!dataValida(data)) throw new Error('Informe uma data de pagamento válida.');
  return { dataPagamento: data, status: 'conciliado', conciliadoCom: `MANUAL-CAIXA-${agora.getTime()}`, conciliacaoManual: true, conciliadoPor: por ?? undefined, conciliadoEm: agora.toISOString() };
}

/** Data de pagamento exige conta: lançamentos sem conta (não extrato) não recebem a data. */
export const semContaParaPagamento = (lancamentos: Partial<Movimento>[]) => (lancamentos ?? []).filter(m => m.origem !== 'extrato' && !String(m.banco ?? '').trim());

/** Erro de gravação em lote: `gravados` são os lançamentos que já foram salvos antes da falha (ficam salvos). */
export class GravacaoLoteErro extends Error {
  gravados: Movimento[];
  constructor(mensagem: string, gravados: Movimento[]) {
    super(mensagem);
    this.name = 'GravacaoLoteErro';
    this.gravados = gravados;
  }
}

/** Relê cada lançamento e confirma a gravação antes de mostrar sucesso ou limpar a seleção. */
export async function gravarPagamentoDoLote(alteracoes: { id: string; campos: Partial<Movimento> }[]): Promise<Movimento[]> {
  const atualizados: Movimento[] = [];
  for (const a of alteracoes) {
    const { data: linha, error } = await supabase.from('movimentos').select('id, dados, updated_at').eq('id', a.id).single();
    if (error || !linha) throw new GravacaoLoteErro(`Não foi possível ler ${a.id}. ${atualizados.length} lançamento(s) já salvo(s).`, [...atualizados]);
    const novo = await aplicarConciliacaoDoCadastro({ ...(linha.dados as any), ...a.campos, id: String(linha.id) }, String(linha.id)) as Movimento;
    const { data: salvo, error: erro } = await supabase.from('movimentos').update({ dados: novo as any, updated_at: new Date().toISOString() }).eq('id', a.id).eq('updated_at', linha.updated_at).select('id');
    if (erro || !salvo?.length) throw new GravacaoLoteErro(`Não foi possível salvar ${a.id}, ou ele foi alterado por outra pessoa. ${atualizados.length} lançamento(s) já salvo(s); atualize a tela antes de repetir.`, [...atualizados]);
    atualizados.push(novo);
  }
  return atualizados;
}
