// Regras da Conciliação (puras, sem tela):
// - lado interno: só lançamentos pagos (com data de pagamento), enviados ao banco ou aprovados; em aberto não entram;
// - bloqueios: sem data de pagamento, ou data de pagamento posterior ao movimento do extrato;
// - seleção com totais e diferença (Banco − Interno); diferença exige motivo e quem leva a diferença (um lançamento
//   marcado ou uma operação de ajuste nova); acima de R$ 100,00 só administrador confirma;
// - valor do extrato prevalece (o valor original fica em valorOriginal);
// - alterar a data de pagamento de um conciliado desfaz a conciliação;
// - linha do extrato sem lançamento: classificação automática pelas regras, senão pede o plano.
// Nenhuma coluna nova: os campos ficam no próprio lançamento (conciliadoPor, conciliadoEm, valorOriginal) e o motivo vai
// para o registro de atividades.

import { ehConciliacaoAuto } from './conciliacao-automatica';
import type { Movimento, PlanoContas } from './types';
import { classificarMovimento } from './classificador';
import { AVISO_CONTA_ALTERADA, aprovarSoExtrato, contaAlvoPorInterno, contaDaConciliacao, MSG_PLANO_DA_LISTA, planoDaLista, sentido, vincularExtrato, type MovimentoExtrato } from './conciliacao-extrato';
import { competenciaDe, ehReceita, erroSentidoClassificacao, formatCurrency, generateId, sentidoInformado, valorLancamento } from './utils';
import { enviadoAoBanco } from './aprovacoes';
import { ancorasDoLote, checarLimite, parearLote, planosHerdadosNoLote } from './conciliacao-limite';
import { camposMesclaExtrato } from './conciliacao-mescla';

type M = Partial<MovimentoExtrato>;
const norm = (s?: string | null) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const cent = (v: number) => Math.round(v * 100) / 100;
const dia = (d?: string | null) => (/^\d{4}-\d{2}-\d{2}/.test(String(d ?? '')) ? String(d).slice(0, 10) : '');
const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

export { LIMITE_DIFERENCA_ANALISTA } from './conciliacao-limite';

/** "Debito em Conta" (forma de pagamento): entra pela data do débito, sem precisar ser enviado ao banco. */
export const ehDebitoEmConta = (m: M | null | undefined) => /^DEBITO EM CONTA$/.test(norm(m?.formaPagamento));

/** Valor com sinal: entrada +, saída −. */
export const valorComSinal = (m: M) => (sentido(m as Movimento) === 'entrada' ? 1 : -1) * Math.abs(valorLancamento(m as Movimento));

/** Data do movimento do extrato (a de referência, se houver, senão a do pagamento/lançamento). */
export const dataDoMovimentoBancario = (e: M) => dia((e as any).dataReferencia) || dia(e.dataPagamento) || dia(e.dataLancamento);

// ---------- 1) Lado interno ----------

/** Lançamento interno que aparece na conciliação: pendente, não é do extrato e está pago (data de pagamento — inclui o
 *  débito em conta, pela data do débito), enviado ao banco ou aprovado. Em aberto (sem data e sem envio/aprovação) fica
 *  só em Contas a Pagar e no Calendário. */
export function noLadoInterno(m: M, aprovados: ReadonlySet<string> = new Set()): boolean {
  if (!m || m.origem === 'extrato') return false;
  if (m.status !== 'pendente' && m.status !== 'parcial') return false;
  // Pago no IXC sem conta identificável: fora da conciliação até alguém escolher a conta.
  if ((m as any).ixcPagoSemConta && !String(m.banco ?? '').trim()) return false;
  return !!dia(m.dataPagamento) || enviadoAoBanco(m) || aprovados.has(String(m.id));
}

// ---------- 2) Bloqueios por data ----------

export const MSG_SEM_DATA = 'Informe a data de pagamento antes de conciliar.';
export const msgDataPosterior = (pagamento: string, extrato: string) =>
  `Data de pagamento (${ddmm(pagamento)}) é posterior ao movimento bancário (${ddmm(extrato)}). Ajuste a data de pagamento antes de conciliar.`;

export type Bloqueio = { mensagem: string; internoId: string; dataExtrato?: string; tipo: 'sem_data' | 'posterior' };

/** Primeiro bloqueio da seleção (null = pode conciliar). A data do extrato é a mais recente entre as linhas do banco. */
export function bloqueioDeData(internos: M[], extratos: M[]): Bloqueio | null {
  const dataExtrato = extratos.map(dataDoMovimentoBancario).filter(Boolean).sort().at(-1);
  for (const i of internos) {
    const pag = dia(i.dataPagamento);
    if (!pag) return { mensagem: MSG_SEM_DATA, internoId: String(i.id), dataExtrato, tipo: 'sem_data' };
    if (dataExtrato && pag > dataExtrato) return { mensagem: msgDataPosterior(pag, dataExtrato), internoId: String(i.id), dataExtrato, tipo: 'posterior' };
  }
  return null;
}

// ---------- 3) Seleção, totais e diferença ----------

export type TotaisSelecao = { qtdBanco: number; totalBanco: number; qtdInterno: number; totalInterno: number; diferenca: number };
export function totaisSelecao(banco: M[], interno: M[]): TotaisSelecao {
  const totalBanco = cent(banco.reduce((s, m) => s + valorComSinal(m), 0));
  const totalInterno = cent(interno.reduce((s, m) => s + valorComSinal(m), 0));
  return { qtdBanco: banco.length, totalBanco, qtdInterno: interno.length, totalInterno, diferenca: cent(totalBanco - totalInterno) };
}

export type MotivoDiferenca = 'tarifa' | 'juros' | 'desconto' | 'valor_a_mais' | 'outro';
export const ROTULO_MOTIVO: Record<MotivoDiferenca, string> = { tarifa: 'Tarifa', juros: 'Juros', desconto: 'Desconto', valor_a_mais: 'Valor a mais', outro: 'Outro' };
/** Plano sugerido para a operação de ajuste (saída), conforme o motivo. */
export const PLANO_AJUSTE_SUGERIDO: Partial<Record<MotivoDiferenca, { classificacao: string; plano: string }>> = {
  tarifa: { classificacao: 'DESPESAS FINANCEIRAS', plano: 'Tarifas Bancárias' },
  juros: { classificacao: 'DESPESAS FINANCEIRAS', plano: 'Juros e Multas' },
};

export type DestinoDiferenca =
  | { tipo: 'lancamento'; internoId: string }
  | { tipo: 'ajuste'; classificacao: string; plano: string }
  /** Lote: cada lançamento interno é casado com uma linha do banco e fica com o valor dela (extrato prevalece). */
  | { tipo: 'por_lancamento' };
export type AjusteDiferenca = { motivo?: MotivoDiferenca | ''; destino?: DestinoDiferenca };
export type Usuario = { nome: string | null };

export type PlanoConciliacao = {
  erros: string[];
  avisos: string[];
  alteracoes: { id: string; campos: Partial<MovimentoExtrato> }[];
  novos: Movimento[];
  registro?: string;
  totais: TotaisSelecao;
  /** Diferença levada por cada lançamento ajustado (para o limite do analista). */
  porLancamento: { descricao: string; diferenca: number }[];
};

/** Aviso do valor diferente (par 1:1). */
export const avisoValorDiferente = (extrato: number, lancamento: number) =>
  `Valor do extrato ${formatCurrency(extrato)} difere do lançamento ${formatCurrency(lancamento)} (diferença ${formatCurrency(Math.abs(cent(extrato - lancamento)))})`;

const nomeDe = (m: M) => String(m.item ?? m.id ?? '').trim() || String(m.id);

/** Classificação com sentido contrário ao extrato: cada lançamento interno é conferido com o sentido das linhas do banco
 *  marcadas (coluna ENTRADA/SAÍDA); se elas tiverem sentidos diferentes, vale o sentido do total do banco. Linha interna
 *  que também é do extrato usa a própria coluna. Sem sentido conhecido, não bloqueia. Nada é corrigido automaticamente. */
export function errosDeSentido(banco: M[], internos: M[]): string[] {
  const conhecidos = banco.map(e => ({ e, s: sentidoInformado(e) })).filter(x => x.s);
  const sentidos = [...new Set(conhecidos.map(x => x.s))];
  const total = conhecidos.reduce((t, x) => t + (x.s === 'entrada' ? 1 : -1) * Math.abs(valorLancamento(x.e as Movimento)), 0);
  const sentidoBanco = sentidos.length === 1 ? sentidos[0] : conhecidos.length ? (total >= 0 ? 'entrada' : 'saida') : null;
  const erros = new Set<string>();
  for (const i of internos) {
    const s = i.origem === 'extrato' ? sentidoInformado(i) : sentidoBanco;
    const erro = erroSentidoClassificacao(i.classificacao, s);
    if (erro) erros.add(`${nomeDe(i)}: ${erro}`);
  }
  return [...erros];
}
/** Nome anterior (só repasses); hoje vale para todas as classificações. */
export const errosDeRepasse = errosDeSentido;

/** Monta a conciliação da seleção (sem gravar). Diferença ≠ 0 exige motivo e destino; a diferença de cada lançamento
 *  ajustado não pode passar de R$ 500,00 para o analista (acima disso, só o administrador). */
export function planejarConciliacao(p: {
  banco: M[]; internos: M[]; ajuste?: AjusteDiferenca; isAdmin: boolean; usuario: Usuario; agora?: Date; lote?: string;
}): PlanoConciliacao {
  const agora = p.agora ?? new Date();
  const lote = p.lote ?? `CONC-${agora.getTime()}`;
  const totais = totaisSelecao(p.banco, p.internos);
  const plano: PlanoConciliacao = { erros: [], avisos: [], alteracoes: [], novos: [], totais, porLancamento: [] };
  if (!p.banco.length) plano.erros.push('Marque ao menos uma linha do banco.');
  if (!p.internos.length && !(p.ajuste?.destino?.tipo === 'ajuste')) plano.erros.push('Marque ao menos um lançamento interno (ou use "Criar lançamento e conciliar").');
  const bloqueio = bloqueioDeData(p.internos, p.banco);
  if (bloqueio) plano.erros.push(bloqueio.mensagem);
  plano.erros.push(...errosDeSentido(p.banco, p.internos));
  const umParaUm = p.banco.length === 1 && p.internos.length === 1;
  if (umParaUm && totais.diferenca !== 0) plano.avisos.push(avisoValorDiferente(Math.abs(totais.totalBanco), Math.abs(totais.totalInterno)));
  const dif = totais.diferenca;
  if (dif !== 0) {
    if (!p.ajuste?.motivo) plano.erros.push('Informe o motivo da diferença.');
    if (!p.ajuste?.destino) plano.erros.push('Escolha a operação que leva a diferença.');
  }
  if (plano.erros.length) return plano;

  const em = agora.toISOString();
  const quem = { conciliadoPor: p.usuario.nome ?? undefined, conciliadoEm: em };
  const ref = p.banco[0];
  // Grupo da conciliação: no 1:1, o id da linha do extrato (como no vínculo); senão, o lote. O ajuste fica no mesmo grupo.
  const grupo = umParaUm ? String(ref.id) : lote;
  const dataExtrato = p.banco.map(dataDoMovimentoBancario).filter(Boolean).sort().at(-1) ?? dia(ref.dataPagamento);
  const valoresAntes = p.internos.map(i => `${nomeDe(i)}: ${formatCurrency(valorLancamento(i as Movimento))}`);
  const ajustado = new Map<string, Partial<MovimentoExtrato>>();
  const destino = p.ajuste?.destino;

  if (dif !== 0 && destino?.tipo === 'lancamento') {
    const alvo = p.internos.find(i => String(i.id) === destino.internoId);
    if (!alvo) { plano.erros.push('O lançamento escolhido para a diferença não está marcado.'); return plano; }
    const novoComSinal = cent(valorComSinal(alvo) + dif);
    if (novoComSinal === 0 || Math.sign(novoComSinal) !== Math.sign(valorComSinal(alvo))) { plano.erros.push('A diferença inverte ou zera o lançamento escolhido: use uma operação de ajuste.'); return plano; }
    ajustado.set(String(alvo.id), { valor: Math.abs(novoComSinal), valorOriginal: (alvo as any).valorOriginal ?? Number(alvo.valor) });
    plano.porLancamento.push({ descricao: nomeDe(alvo), diferenca: dif });
  }
  if (dif !== 0 && destino?.tipo === 'por_lancamento') {
    const { pares, sobrasBanco, sobrasInterno } = parearLote(p.banco, p.internos);
    if (sobrasBanco.length || sobrasInterno.length) {
      plano.erros.push(`${sobrasBanco.length + sobrasInterno.length} linha(s) sem par no lote (cada lançamento precisa de uma linha do banco): use uma operação de ajuste.`);
      return plano;
    }
    for (const par of pares) {
      if (par.diferenca === 0) continue;
      const i = p.internos.find(x => String(x.id) === par.internoId)!;
      ajustado.set(par.internoId, { valor: Math.abs(par.valorExtrato), valorOriginal: (i as any).valorOriginal ?? Number(i.valor) });
      plano.porLancamento.push({ descricao: nomeDe(i), diferenca: par.diferenca });
    }
  }
  if (dif !== 0 && destino?.tipo === 'ajuste') {
    if (!destino.plano.trim() || !destino.classificacao.trim()) { plano.erros.push('Escolha o plano da operação de ajuste.'); return plano; }
    const erroAjuste = erroSentidoClassificacao(destino.classificacao, dif < 0 ? 'saida' : 'entrada');
    if (erroAjuste) { plano.erros.push(`Operação de ajuste: ${erroAjuste}`); return plano; }
    const base = (p.internos[0] ?? ref) as M;
    const item = `Ajuste de conciliação (${ROTULO_MOTIVO[p.ajuste!.motivo as MotivoDiferenca]}) · ${String(ref.historicoBanco ?? ref.item ?? '').slice(0, 120)}`;
    plano.novos.push({
      id: `AJ-${generateId()}`, origem: 'manual', banco: String(ref.banco ?? ''), empresaNome: (base.empresaNome || ref.empresaNome) as any,
      filial: String(base.filial ?? ref.filial ?? ''), centroCusto: String(base.centroCusto ?? ''),
      classificacao: destino.classificacao, planoContas: destino.plano, item,
      formaPagamento: dif < 0 ? 'Debito em Conta' : 'Entrada',
      dataLancamento: dataExtrato, dataVencimento: dataExtrato, dataPagamento: dataExtrato, competencia: competenciaDe(base),
      valor: Math.abs(dif), status: 'conciliado', conciliadoCom: grupo, ...quem,
    } as Movimento);
    plano.porLancamento.push({ descricao: item, diferenca: dif });
  }
  plano.erros.push(...checarLimite(plano.porLancamento, p.isAdmin));
  if (plano.erros.length) { plano.novos = []; return plano; }

  // Conta: o lançamento interno passa a ser da conta do extrato (conta diferente; não vale para Dinheiro nem ficha).
  // No 1:1 isso sai do vincularExtrato; no lote, da conta do extrato que casa com cada lançamento.
  const alvosConta = contaAlvoPorInterno(p.banco, p.internos);
  const trocasConta = new Map<string, { banco: string; contaAnterior: string }>();
  for (const i of p.internos) { const t = alvosConta.get(String(i.id)); const troca = t ? contaDaConciliacao(i, t) : null; if (troca) trocasConta.set(String(i.id), troca); }
  const trocasTexto = [...trocasConta.values()].map(t => AVISO_CONTA_ALTERADA(t.contaAnterior, t.banco));
  if (umParaUm) {
    const i = p.internos[0]; const e = p.banco[0];
    const { alteracoesInterno, alteracoesExtrato, contaAlterada } = vincularExtrato(i, e, agora);
    plano.alteracoes.push({ id: String(i.id), campos: { ...alteracoesInterno, ...(ajustado.get(String(i.id)) ?? {}), ...quem } });
    plano.alteracoes.push({ id: String(e.id), campos: { ...alteracoesExtrato, ...quem } });
    if (contaAlterada) plano.avisos.push(AVISO_CONTA_ALTERADA(contaAlterada.de, contaAlterada.para));
  } else {
    for (const i of p.internos) {
      const troca = trocasConta.get(String(i.id));
      plano.alteracoes.push({ id: String(i.id), campos: { status: 'conciliado', conciliadoCom: lote, ...(ajustado.get(String(i.id)) ?? {}), ...(troca ? { banco: troca.banco, contaAnterior: troca.contaAnterior } as any : {}), ...quem } });
    }
    plano.avisos.push(...trocasTexto);
    // Âncora de cada linha do banco: o interno pareado (sem par, o primeiro do lote). Mesma mescla do servidor.
    const ancoras = ancorasDoLote(p.banco, p.internos, String(p.internos[0]?.id ?? plano.novos[0]?.id ?? lote));
    // Linha do extrato sem plano: herda o do lançamento pareado (ou o plano comum do lote) — o mesmo nas duas pontas.
    const herdados = planosHerdadosNoLote(p.banco, p.internos);
    for (const e of p.banco) plano.alteracoes.push({ id: String(e.id), campos: {
      status: 'conciliado', conciliadoCom: lote, ...camposMesclaExtrato(e, ancoras.get(String(e.id)) ?? lote, em),
      ...(herdados.get(String(e.id)) ?? {}), ...quem,
    } });
  }
  const depois = p.internos.map(i => `${nomeDe(i)}: ${formatCurrency(Number(ajustado.get(String(i.id))?.valor ?? valorLancamento(i as Movimento)))}`);
  const comoDif = destino?.tipo === 'ajuste' ? `ajuste criado (${destino.plano})` : destino?.tipo === 'por_lancamento' ? 'valor do extrato em cada lançamento' : 'no lançamento marcado';
  plano.registro = [
    `Conciliação ${lote} por ${p.usuario.nome ?? 'usuário'} em ${em.slice(0, 16).replace('T', ' ')}`,
    `banco ${formatCurrency(totais.totalBanco)} · interno ${formatCurrency(totais.totalInterno)}`,
    dif !== 0 ? `diferença ${formatCurrency(dif)} · motivo ${ROTULO_MOTIVO[p.ajuste!.motivo as MotivoDiferenca]} · ${comoDif}` : 'sem diferença',
    `antes: ${valoresAntes.join('; ')}`, `depois: ${depois.join('; ')}${plano.novos.length ? `; ajuste ${formatCurrency(Math.abs(dif))}` : ''}`,
    ...trocasTexto,
  ].join(' · ');
  return plano;
}

// ---------- Desfazer ao mudar a data de pagamento ----------

const loteDoServidor = (k: string) => /^(MANUAL|LOTE)-/.test(k);

/** Itens da mesma conciliação: linhas do extrato vinculadas, o ajuste gerado e os demais lançamentos do grupo. */
export function membrosDaConciliacao(anterior: M, todos: M[]): M[] {
  const id = String(anterior.id); const k = String(anterior.conciliadoCom ?? '');
  return todos.filter(m => {
    if (String(m.id) === id || m.status !== 'conciliado') return false;
    if (m.origem === 'extrato') return String(m.vinculadoA ?? '') === id || (!!k && String(m.id) === k) || (!!k && !loteDoServidor(k) && String(m.conciliadoCom ?? '') === k);
    return !!k && !loteDoServidor(k) && String(m.conciliadoCom ?? '') === k;
  });
}

const reverterInterno = (m: M): Partial<MovimentoExtrato> => {
  // Troca de conta feita pela conciliação: volta a conta anterior e a marca sai.
  const contaAnterior = (m as any).contaAnterior;
  return {
    status: 'pendente', conciliadoCom: undefined, conciliadoPor: undefined, conciliadoEm: undefined, conciliacaoManual: undefined,
    ...(m.valorOriginal !== undefined ? { valor: Number(m.valorOriginal), valorOriginal: undefined } : {}),
    ...(contaAnterior ? { banco: String(contaAnterior), contaAnterior: undefined } : {}),
  } as Partial<MovimentoExtrato>;
};
const reverterExtrato = (e: M): Partial<MovimentoExtrato> => ({
  status: 'pendente', vinculadoA: undefined, conciliadoCom: undefined, conciliadoPor: undefined, conciliadoEm: undefined, mescladoEm: undefined,
  valor: Number(e.valorOriginal ?? e.valor), valorOriginal: undefined,
});
export type ItemDesfeito = { id: string; campos: Partial<MovimentoExtrato>; tipo: 'lancamento' | 'ajuste' | 'extrato'; descricao: string };
const ROTULO_DESFEITO: Record<ItemDesfeito['tipo'], string> = { lancamento: 'lançamento', ajuste: 'ajuste', extrato: 'linha do extrato' };

/** Alterar a data de pagamento de um lançamento conciliado desfaz a conciliação: ele, o ajuste gerado (se houver) e a
 *  linha do extrato voltam a pendente (valores originais restaurados). Null = nada a desfazer. */
export function desfazerPorNovaData(anterior: M | undefined, updates: Partial<MovimentoExtrato>, todos: M[] = []):
  { interno: Partial<MovimentoExtrato>; outros: ItemDesfeito[]; aviso: string } | null {
  if (!anterior || anterior.status !== 'conciliado' || anterior.origem === 'extrato') return null;
  // Conciliação automática (conta fora da conciliação) não é conciliação com extrato: a regra própria trata a data.
  if (ehConciliacaoAuto(anterior as any)) return null;
  if (!('dataPagamento' in updates) || 'status' in updates) return null; // a própria conciliação grava status junto
  if (dia(updates.dataPagamento) === dia(anterior.dataPagamento)) return null;
  const tipoDe = (m: M): ItemDesfeito['tipo'] => (m.origem === 'extrato' ? 'extrato' : String(m.id).startsWith('AJ-') ? 'ajuste' : 'lancamento');
  const outros: ItemDesfeito[] = membrosDaConciliacao(anterior, todos).map(m => ({
    id: String(m.id), tipo: tipoDe(m), descricao: nomeDe(m), campos: m.origem === 'extrato' ? reverterExtrato(m) : reverterInterno(m),
  }));
  const lista = [{ tipo: tipoDe(anterior), descricao: nomeDe(anterior) }, ...outros].map(o => `${ROTULO_DESFEITO[o.tipo]} «${o.descricao}»`);
  return { interno: reverterInterno(anterior), outros, aviso: `${AVISO_DESFEITA} Voltaram a pendente: ${lista.join('; ')}.` };
}
export const AVISO_DESFEITA = 'A data de pagamento de um lançamento conciliado foi alterada e a conciliação foi desfeita.';

// ---------- Desfazer conciliação (botão do administrador; sem mexer na data de pagamento) ----------

export const MSG_SOMENTE_ADMIN_DESFAZER = 'Somente o administrador pode desfazer conciliação.';
export const MSG_DESFAZER_AUTOMATICA = 'Conciliação automática: ajuste a data de pagamento';
export const MSG_DESFAZER_LOTE = 'Conciliação em lote do servidor (LOTE-…): não é possível desfazer por esta tela.';

export type PlanoDesfazerConciliacao =
  | {
      ok: true; codigo: string;
      /** Lançamentos e linhas do extrato do grupo: voltam a pendente com estes campos. */
      alteracoes: { id: string; campos: Partial<MovimentoExtrato>; descricao: string; tipo: 'lancamento' | 'extrato' }[];
      /** Ajustes AJ-… gerados pela conciliação: saem do cadastro (não voltam a pendente). */
      remover: { id: string; descricao: string }[];
      /** Texto para a confirmação: lançamento, linhas do extrato e ajuste. */
      lista: string;
    }
  | { ok: false; motivo: string };

/** Linha do extrato conciliada direto ("Criar lançamento e conciliar" ou o lote do extrato): sem vínculo com um lançamento
 *  (vinculadoA) e sem grupo (conciliadoCom). Não há lançamento a apontar; desfazer só a volta a pendente. */
export const ehLinhaDiretaConciliada = (m: M | null | undefined) =>
  !!m && m.origem === 'extrato' && m.status === 'conciliado' && !String(m.vinculadoA ?? '').trim() && !String(m.conciliadoCom ?? '').trim();

export const MSG_LINHA_EXTRATO_LIGADA = 'Linha do extrato: desfaça a conciliação pelo lançamento ligado a ela.';

/** Linha direta: volta a pendente com os campos da conciliação limpos. O valor original volta, se houver. Plano,
 *  classificação, data de pagamento e os demais campos ficam. Nada sai do cadastro. */
function desfazerLinhaDireta(e: M): PlanoDesfazerConciliacao {
  const descricao = nomeDe(e);
  const campos = {
    status: 'pendente', conciliadoCom: undefined, conciliadoPor: undefined, conciliadoEm: undefined, conciliacaoManual: undefined, mescladoEm: undefined,
    ...(e.valorOriginal != null ? { valor: Number(e.valorOriginal), valorOriginal: undefined } : {}),
  } as Partial<MovimentoExtrato>;
  return { ok: true, codigo: `EXTRATO-${String(e.id)}`, alteracoes: [{ id: String(e.id), campos, descricao, tipo: 'extrato' }], remover: [], lista: `linha do extrato «${descricao}»` };
}

/** Desfaz a conciliação inteira a partir de um lançamento conciliado: ele e as linhas do extrato do grupo voltam a
 *  pendente (valores originais restaurados, conta anterior de volta, conciliadoPor/Em/Com limpos) e o ajuste AJ-…
 *  gerado pela conciliação é removido. A data de pagamento não muda. Não grava nada: o servidor relê o grupo, confere
 *  a regra de conta e grava. Linha do extrato: só a direta (ver ehLinhaDiretaConciliada); com vínculo, desfaz-se pelo
 *  lançamento ligado. Fora: conciliação automática (AUTO-…) e lote do servidor (LOTE-…), cujos membros não se
 *  identificam com segurança. */
export function desfazerConciliacao(anterior: M | undefined, todos: M[] = []): PlanoDesfazerConciliacao {
  if (anterior && ehLinhaDiretaConciliada(anterior)) return desfazerLinhaDireta(anterior);
  if (!anterior || anterior.status !== 'conciliado') return { ok: false, motivo: 'Este lançamento não está conciliado.' };
  if (anterior.origem === 'extrato') return { ok: false, motivo: MSG_LINHA_EXTRATO_LIGADA };
  if (!String(anterior.conciliadoCom ?? '').trim()) return { ok: false, motivo: 'Este lançamento não está conciliado.' };
  if (ehConciliacaoAuto(anterior as any)) return { ok: false, motivo: MSG_DESFAZER_AUTOMATICA };
  const codigo = String(anterior.conciliadoCom);
  if (/^LOTE-/.test(codigo)) return { ok: false, motivo: MSG_DESFAZER_LOTE };
  const vistos = new Set<string>();
  const itens = [anterior, ...membrosDaConciliacao(anterior, todos)].filter(m => {
    const id = String(m.id);
    if (vistos.has(id)) return false;
    vistos.add(id);
    return true;
  });
  const alteracoes: Extract<PlanoDesfazerConciliacao, { ok: true }>['alteracoes'] = [];
  const remover: Extract<PlanoDesfazerConciliacao, { ok: true }>['remover'] = [];
  for (const m of itens) {
    const id = String(m.id);
    const descricao = nomeDe(m);
    if (id.startsWith('AJ-')) remover.push({ id, descricao });
    else if (m.origem === 'extrato') alteracoes.push({ id, campos: reverterExtrato(m), descricao, tipo: 'extrato' });
    else alteracoes.push({ id, campos: reverterInterno(m), descricao, tipo: 'lancamento' });
  }
  const partes = [
    ...alteracoes.map(a => `${a.tipo === 'extrato' ? 'linha do extrato' : 'lançamento'} «${a.descricao}»`),
    ...remover.map(r => `ajuste «${r.descricao}» (será removido)`),
  ];
  return { ok: true, codigo, alteracoes, remover, lista: partes.join('; ') };
}

/** Confirmação antes de desfazer: "Voltam a pendente: …" com o lançamento, o ajuste e as linhas do extrato. */
export const confirmacaoDesfazerConciliacao = (lista: string) => `Desfazer a conciliação? Voltam a pendente: ${lista}.`;

/** Quem pode ver o botão "Desfazer conciliação" na linha: lançamento conciliado com grupo, ou linha do extrato conciliada
 *  direto (sem vínculo). A regra de quem pode e o que muda ficam em desfazerConciliacao (e no servidor). */
export const temConciliacaoParaDesfazer = (m: M | null | undefined) =>
  !!m && (ehLinhaDiretaConciliada(m) || (m.status === 'conciliado' && m.origem !== 'extrato' && !!String(m.conciliadoCom ?? '').trim()));

// ---------- 5) Criar lançamento a partir do extrato ----------

/** Regras extras do extrato (além do classificador da importação). A primeira que casar vale. */
const REGRAS_EXTRATO: { teste: (texto: string, e: M) => boolean; classificacao: string; plano: string }[] = [
  { teste: t => /MENSALIDADE SEGURO CONTA|SEGURO CONTA/.test(t), classificacao: 'DESPESAS FINANCEIRAS', plano: 'Tarifas Bancárias' },
  { teste: (t, e) => sentido(e as Movimento) === 'entrada' && (/PAGSEGURO|PAGBANK/.test(t) || /^(PAGSEGURO|PAGBANK)/.test(norm(e.banco))), classificacao: 'RECEITAS', plano: 'PagBank' },
];

/** Classificação automática da linha do extrato: a que já veio da importação; senão as regras do extrato; senão o
 *  classificador. Sem regra → null (a tela pede o plano). */
export function classificacaoAutomatica(e: M): { classificacao: string; planoContas: string } | null {
  if (String(e.classificacao ?? '').trim() && String(e.planoContas ?? '').trim()) return { classificacao: String(e.classificacao).trim(), planoContas: String(e.planoContas).trim() };
  const texto = norm(e.historicoBanco ?? e.item);
  const regra = REGRAS_EXTRATO.find(r => r.teste(texto, e));
  if (regra) return { classificacao: regra.classificacao, planoContas: regra.plano };
  const c = classificarMovimento(String(e.historicoBanco ?? e.item ?? ''), sentido(e as Movimento) === 'entrada' ? 'ENTRADA' : 'SAÍDA', '');
  return c.classificacao && c.planoContas ? { classificacao: c.classificacao, planoContas: c.planoContas } : null;
}

export type ItemPrevia = { id: string; data: string; valor: number; entrada: boolean; conta: string; historico: string; classificacao: string; plano: string; automatico: boolean };

/** Prévia dos lançamentos que serão criados (um por linha do extrato marcada). Plano vazio = falta escolher. */
export function previaCriacao(extratos: M[]): ItemPrevia[] {
  return extratos.map(e => {
    const auto = classificacaoAutomatica(e);
    return {
      id: String(e.id), data: dataDoMovimentoBancario(e), valor: Math.abs(valorLancamento(e as Movimento)), entrada: sentido(e as Movimento) === 'entrada',
      conta: String(e.banco ?? ''), historico: String(e.historicoBanco ?? e.item ?? ''),
      classificacao: auto?.classificacao ?? '', plano: auto?.planoContas ?? '', automatico: !!auto,
    };
  });
}

/** Planos que faltam escolher (lista única antes de confirmar). */
export const faltamPlanos = (itens: ItemPrevia[]) => itens.filter(i => !i.plano.trim() || !i.classificacao.trim());

/** Sentido da classificação, mesma regra do app: RECEITA… e REPASSES ( C ) são entrada; o resto (inclusive
 *  REPASSES ( D )) é saída. */
export const classificacaoDeEntrada = (classificacao?: string | null) => ehReceita({ classificacao: classificacao ?? '' } as Movimento);

const compararPtBr = (a: string, b: string) => String(a ?? '').localeCompare(String(b ?? ''), 'pt-BR', { sensitivity: 'base' });

/** Planos do sentido da linha do extrato (entrada → classificações de receita; saída → as de despesa), dos dois
 *  catálogos, sem repetir, em ordem alfabética pela classificação e, dentro dela, pelo nome do plano (pt-BR, sem
 *  diferenciar maiúsculas e acentos). */
export function planosDoSentido(entrada: boolean, receitas: PlanoContas[], despesas: PlanoContas[]): PlanoContas[] {
  const vistos = new Set<string>();
  return [...(receitas ?? []), ...(despesas ?? [])]
    .filter(p => p && String(p.nome ?? '').trim() && classificacaoDeEntrada(p.categoria) === entrada)
    .filter(p => { const k = `${norm(p.categoria)}\u0000${norm(p.nome)}`; if (vistos.has(k)) return false; vistos.add(k); return true; })
    .sort((a, b) => compararPtBr(a.categoria, b.categoria) || compararPtBr(a.nome, b.nome));
}

/** Plano escolhido com classificação de sentido diferente da linha do extrato (fica, mas é avisado). */
export const foraDoSentido = (i: Pick<ItemPrevia, 'classificacao' | 'entrada'>) => !!String(i.classificacao ?? '').trim() && classificacaoDeEntrada(i.classificacao) !== i.entrada;

/** Classificação do plano escolhido (pela categoria do catálogo do lado certo). */
export function classificacaoDoPlano(plano: string, entrada: boolean, receitas: PlanoContas[], despesas: PlanoContas[]): string {
  const lista = entrada ? receitas : despesas;
  return lista.find(p => norm(p.nome) === norm(plano))?.categoria ?? (entrada ? 'RECEITAS' : '');
}

/** Alterações para a linha do extrato virar o lançamento (pago e conciliado). Exige plano em todas (sem vínculo, o plano
 *  é obrigatório) e, com o catálogo, plano cadastrado e do mesmo sentido da linha ("Escolha um plano da lista"). */
export function criarDoExtrato(extratos: M[], itens: ItemPrevia[], usuario: Usuario, catalogo: PlanoContas[], agora = new Date()): { id: string; campos: Partial<MovimentoExtrato> }[] {
  const falta = faltamPlanos(itens);
  if (falta.length) throw new Error(`Escolha o plano de ${falta.length} linha(s) antes de criar.`);
  const porId = new Map(itens.map(i => [i.id, i]));
  // Classificação com sentido contrário à linha do extrato: nada é criado; lista as linhas com problema.
  const erros = extratos.map(e => { const i = porId.get(String(e.id)); const erro = i ? erroSentidoClassificacao(i.classificacao, sentidoInformado(e)) : null; return erro ? `${String(e.historicoBanco ?? e.item ?? e.id).slice(0, 60)}: ${erro}` : null; }).filter(Boolean);
  if (erros.length) throw new Error(erros.join(' · '));
  // Plano fora do catálogo ou de sentido contrário: nada é criado; lista as linhas.
  const fora = extratos.filter(e => { const i = porId.get(String(e.id)); return !!i && !planoDaLista(i.plano, sentidoInformado(e), catalogo); });
  if (fora.length) throw new Error(`${MSG_PLANO_DA_LISTA}: ${fora.map(e => `${String(e.historicoBanco ?? e.item ?? e.id).slice(0, 60)} (${porId.get(String(e.id))!.plano})`).join(' · ')}`);
  return extratos.map(e => {
    const i = porId.get(String(e.id))!;
    return { id: String(e.id), campos: {
      ...aprovarSoExtrato(e, i.classificacao, i.plano, catalogo),
      dataPagamento: dia(e.dataPagamento) || i.data, conciliadoPor: usuario.nome ?? undefined, conciliadoEm: agora.toISOString(),
    } };
  });
}

/** Receita (sentido entrada pela classificação) — usado para a cor e o sinal na tela. */
export const ehEntrada = (m: M) => sentido(m as Movimento) === 'entrada'; // sentido (extrato: coluna de fluxo; demais: receita)

// ---------- Grupos conciliados (painel "Conciliados") ----------

/** Grupo de uma conciliação feita na tela (código CONC-…): linhas do extrato (valor do banco = valor original, porque
 *  a linha fica com valor 0) e lançamentos do sistema (inclusive a operação de ajuste AJ-…, pelo valor atual). */
export type GrupoConciliado = {
  codigo: string;
  extratos: M[];
  lancamentos: M[];
  /** Valor do banco com sinal (entrada +, saída −), pelo valor original das linhas do extrato. */
  valorExtrato: number;
  /** Soma dos lançamentos com sinal, pelo valor atual. */
  somaLancamentos: number;
  /** Extrato − lançamentos (0 = fechado). */
  diferenca: number;
  /** Algum membro do grupo não veio na carga deste mês (sem linha do extrato, sem lançamento ou o lançamento-âncora
   *  do vínculo ausente). */
  incompleto: boolean;
  data: string;
  conciliadoPor?: string;
  conciliadoEm?: string;
};

/** Valor do banco de uma linha do extrato do grupo: o valor original (a linha conciliada fica com valor 0), com o
 *  sentido da coluna do extrato. */
export const valorDoBancoNoGrupo = (e: M) => (sentido(e as Movimento) === 'entrada' ? 1 : -1) * Math.abs(Number(e.valorOriginal ?? valorLancamento(e as Movimento)) || 0);

/** Agrupa os lançamentos conciliados na tela pelo código CONC-… (conciliadoCom). Usa só os lançamentos recebidos
 *  (sem consulta ao banco); um grupo com membro fora da lista fica marcado como incompleto. */
export function gruposConciliados(movimentos: M[] | null | undefined): GrupoConciliado[] {
  const porCodigo = new Map<string, M[]>();
  for (const m of movimentos ?? []) {
    const codigo = String(m?.conciliadoCom ?? '');
    if (!m || m.status !== 'conciliado' || !codigo.startsWith('CONC-')) continue;
    porCodigo.set(codigo, [...(porCodigo.get(codigo) ?? []), m]);
  }
  const ids = new Set((movimentos ?? []).map(m => String(m?.id)));
  const porData = (a: M, b: M) => String(dia(a.dataPagamento) || dia(a.dataLancamento)).localeCompare(String(dia(b.dataPagamento) || dia(b.dataLancamento))) || String(a.item ?? '').localeCompare(String(b.item ?? ''), 'pt-BR');
  return [...porCodigo.entries()].map(([codigo, membros]) => {
    const extratos = membros.filter(m => m.origem === 'extrato').sort(porData);
    const lancamentos = membros.filter(m => m.origem !== 'extrato').sort(porData);
    const valorExtrato = cent(extratos.reduce((s, e) => s + valorDoBancoNoGrupo(e), 0));
    const somaLancamentos = cent(lancamentos.reduce((s, m) => s + valorComSinal(m), 0));
    const incompleto = !extratos.length || !lancamentos.length || extratos.some(e => !!e.vinculadoA && !ids.has(String(e.vinculadoA)));
    const ref = extratos[0] ?? lancamentos[0];
    return {
      codigo, extratos, lancamentos, valorExtrato, somaLancamentos, diferenca: cent(valorExtrato - somaLancamentos), incompleto,
      data: (ref && dataDoMovimentoBancario(ref)) || '', conciliadoPor: ref?.conciliadoPor, conciliadoEm: ref?.conciliadoEm,
    };
  }).sort((a, b) => a.data.localeCompare(b.data) || a.codigo.localeCompare(b.codigo));
}
