// Conciliação extrato × planilha sem duplicar lançamentos.
// - Conciliar 1:1 VINCULA os dois lados: o lançamento interno (planilha) passa a ser o único lançamento — status
//   "conciliado", com o próprio histórico (descrição, classificação, plano…) e, do extrato, só a data de pagamento
//   validada, o documento do banco e o histórico bancário (historicoBanco). O item do extrato NÃO é apagado: fica guardado como vínculo (vinculadoA = id do interno), com o
//   valor original em valorOriginal e valor 0, para não ser somado de novo (os totais do servidor somam dados.valor).
// - Pares só são sugeridos; nada é mesclado sem aprovação.
// - Importação de extrato: linha com par na planilha não é criada ("já existe na planilha").
import type { Movimento, PlanoContas } from './types';
import { camposMesclaExtrato } from './conciliacao-mescla';
import { empresaDoContexto, erroSentidoClassificacao, mesmaConta, mesmaEmpresa, sentidoDoLancamento, sentidoInformado, valorLancamento } from './utils';
import { valorADefinirSisgp } from './sisgp-valor';

export type DocumentoBanco = { idTransacao?: string; codPg?: string; nf?: string; documento?: string };
export type MovimentoExtrato = Movimento & {
  vinculadoA?: string; valorOriginal?: number; mescladoEm?: string;
  documentoBanco?: DocumentoBanco; historicoBanco?: string;
};

const norm = (s?: string | null) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const cent = (v: number) => Math.round(v * 100) / 100;
const dia = (d?: string | null) => String(d ?? '').slice(0, 10);

/** Item do extrato já vinculado a um lançamento interno (não é um lançamento à parte). */
export const ehVinculoDeExtrato = (m: Partial<MovimentoExtrato> | null | undefined) => !!m && m.origem === 'extrato' && !!m.vinculadoA;

/** Documento do banco a partir do histórico (ou de colunas do extrato): ID da transação, COD PG, NF, número do documento. */
export function documentoDoHistorico(historico?: string | null, colunas: Record<string, unknown> = {}): DocumentoBanco {
  const t = norm(historico);
  const col = (...k: string[]) => k.map(c => String(colunas[c] ?? '').trim()).find(Boolean);
  const doc: DocumentoBanco = {};
  const nf = t.match(/\bNF\b\s*[-:#Nº°.]*\s*(\d{2,})/);
  if (nf) doc.nf = nf[1];
  const cod = t.match(/COD\.?\s*PG\s*[:#]?\s*(\d{3,})/);
  if (cod) doc.codPg = cod[1];
  // Número da operação logo após o tipo (PIX ENVIADO 1718569, PAGTO ELETRON COBRANCA 4100, PIX QR CODE DINAMICO 1718544…)
  const id = t.match(/^(?:PIX(?: [A-Z]+){1,3}|PAGTO ELETRON(?: COBRANCA)?|TARIFA(?: [A-Z]+){1,4}|TRANSF(?: [A-Z]+){1,4}|LIQUIDACAO DE COBRANCA|RENTAB\.INVEST [A-Z*]+)\s+(\d{3,})/);
  const idColuna = col('ID', 'ID TRANSACAO', 'ID DA TRANSACAO', 'idTransacao');
  if (idColuna || id) doc.idTransacao = idColuna || id![1];
  const documento = col('DOCUMENTO', 'Documento', 'NR DOC', 'NUMERO DOCUMENTO', 'documento');
  if (documento) doc.documento = documento;
  return doc;
}

/** Sentido do lançamento: extrato pela coluna de fluxo (ENTRADA/SAÍDA), interno pela classificação. */
export function sentido(m: Partial<Movimento>): 'entrada' | 'saida' {
  return sentidoDoLancamento(m);
}

const PALAVRAS_GENERICAS = new Set(['PIX', 'QR', 'CODE', 'DINAMIC', 'DINAMICO', 'REM', 'DES', 'RECEBIDO', 'ENVIADO', 'PAGTO', 'ELETRON', 'COBRANCA', 'TARIFA', 'NA', 'POR', 'DE', 'DA', 'DO', 'DOS', 'DAS', 'E', 'S', 'A', 'SA', 'LTDA', 'NF', 'COD', 'PG', 'R', 'SAIDA', 'ENTRADA', 'RETIRADA']);
const palavras = (s?: string | null) => new Set(norm(s).replace(/[^A-Z ]/g, ' ').split(' ').filter(w => w.length >= 3 && !PALAVRAS_GENERICAS.has(w)));
/** Palavras em comum entre os históricos (nome do fornecedor, do sócio, do remetente). */
export function semelhanca(a?: string | null, b?: string | null): number {
  const x = palavras(a); let n = 0;
  for (const w of palavras(b)) if (x.has(w)) n++;
  return n;
}

const docsConflitam = (a: DocumentoBanco, b: DocumentoBanco) => !!(a.nf && b.nf && a.nf !== b.nf);

// ---------- Dcto. diferente entre formatos (PDF × CSV do Bradesco) ----------
// O mesmo lançamento pode vir com Dcto. diferente no PDF e no CSV, e com o histórico curto num e completo no outro
// (ex.: PDF "PARCELA OPER CREDITO", Dcto 6338957; CSV "PARCELA OPER CREDITO CONTR 006338957 PARC 017/036", outro Dcto).
export const MOTIVO_DCTO_FORMATOS = 'Dcto diferente entre formatos (PDF/CSV)';
const semZeros = (d: string) => d.replace(/^0+(?=\d)/, '');
/** Histórico do banco da linha: historicoBanco; senão o item (linha do extrato sem o sufixo " - <plano/fluxo>"). */
export function historicoParaComparar(m: Partial<MovimentoExtrato>): string {
  if (m.historicoBanco) return norm(m.historicoBanco);
  const item = norm(m.item);
  if (m.origem !== 'extrato') return item;
  const i = item.lastIndexOf(' - ');
  return i > 0 ? item.slice(0, i) : item;
}
/** (a) O Dcto. `doc` aparece dentro do histórico da outra linha (ignorando zeros à esquerda; 5 dígitos ou mais). */
export function documentoNoHistorico(doc: string, m: Partial<MovimentoExtrato>): boolean {
  const d = semZeros(String(doc ?? '').replace(/\D/g, ''));
  if (d.length < 5) return false;
  return (historicoParaComparar(m).match(/\d{5,}/g) ?? []).some(n => semZeros(n) === d);
}
/** Mesmo documento: Dcto. igual, ou o Dcto. de um lado dentro do histórico do outro (regra a). */
export function mesmoDocumento(a: Partial<MovimentoExtrato>, b: Partial<MovimentoExtrato>): boolean {
  const da = numeroDocumento(a); const db = numeroDocumento(b);
  if (da && db && da === db) return true;
  return (!!da && documentoNoHistorico(da, b)) || (!!db && documentoNoHistorico(db, a));
}
/** (b) Históricos parecidos: diferentes, e um contém o outro (o curto do PDF dentro do completo do CSV). Históricos
 *  idênticos não contam: duas tarifas iguais no mesmo dia com Dcto. diferente são duas operações. */
export function historicosParecidos(a: Partial<MovimentoExtrato>, b: Partial<MovimentoExtrato>): boolean {
  const ha = historicoParaComparar(a); const hb = historicoParaComparar(b);
  if (!ha || !hb || ha === hb) return false;
  const [curto, longo] = ha.length <= hb.length ? [ha, hb] : [hb, ha];
  return curto.length >= 6 && longo.includes(curto);
}

export type TipoPar = 'exato' | 'sem_pagamento';
export type ParSugerido = {
  extratoId: string; internoId: string; tipo: TipoPar; motivo: string; valor: number; data: string; banco: string; historicoBanco: string; historicoApp: string;
  /** Um só candidato de cada lado (pode ir no lote). Falso = "possível par": o usuário escolhe entre as alternativas. */
  unico: boolean; alternativas: { id: string; historico: string; plano: string }[];
  /** Possível par em OUTRA conta da mesma empresa (mesmo valor, sentido e data): nunca em lote. */
  contaDiferente?: boolean;
};

/** Interno que pode receber um item do extrato: não é extrato, não está vinculado a outro item do extrato, e ainda está
 *  pendente ou "conciliado" sem data de pagamento (ex.: retirada marcada "conciliado sem banco" na planilha, sem a data). */
const internoDisponivel = (m: Partial<MovimentoExtrato>, usados: Set<string>) =>
  m.origem !== 'extrato' && !usados.has(String(m.id))
  // "conciliado sem banco" (MANUAL-…) não é vínculo com o extrato: ainda pode receber o item do banco
  && (!m.conciliadoCom || String(m.conciliadoCom).startsWith('MANUAL-'))
  && (m.status !== 'conciliado' || !dia(m.dataPagamento));

/** Lançamento manual do app (Novo lançamento): origem manual com lote "MANUAL-…" (ou sem lote). Planilha e extrato não.
 *  (Mesma regra de ehLancamentoManual, em exclusao-lancamento.ts, sem depender do cliente do banco.) */
export function ehLancamentoManualDoApp(m: Partial<Movimento> | null | undefined): boolean {
  if (!m || m.origem === 'extrato') return false;
  const lote = String((m as any).lote ?? '');
  return !lote || lote.startsWith('MANUAL-');
}

/** Extrato da mesma conta com o mesmo valor e sentido, com data no mês do vencimento do lançamento manual (só leitura).
 *  Ignora itens do extrato já vinculados a outro lançamento. Devolve o primeiro encontrado (ou undefined). */
export function procurarNoExtrato(manual: Partial<Movimento>, extratos: Partial<MovimentoExtrato>[]): Partial<MovimentoExtrato> | undefined {
  const mes = dia(manual.dataVencimento || manual.dataLancamento || manual.dataPagamento).slice(0, 7);
  if (!manual.banco || !mes) return undefined;
  const v = cent(Math.abs(valorLancamento(manual as Movimento)));
  return (extratos ?? []).find(e => e.origem === 'extrato' && !e.vinculadoA && mesmaConta(e.banco, manual.banco)
    && cent(Math.abs(Number(e.valorOriginal ?? valorLancamento(e as Movimento)))) === v && sentido(e) === sentido(manual)
    && dia((e as any).dataReferencia || e.dataPagamento || e.dataLancamento).slice(0, 7) === mes);
}

/** Retirada de sócio (classificação/plano "Retirada…"): o casamento exige também o nome do sócio no extrato. */
const ehRetiradaInterna = (m: Partial<Movimento>) => /RETIRAD/.test(norm(m.classificacao)) || /^RETIRADA/.test(norm(m.planoContas));
const nomeConfere = (i: Partial<Movimento>, e: Partial<Movimento>) => semelhanca(`${i.planoContas ?? ''} ${i.item ?? ''}`, e.item) >= 1;

/** Pares extrato × lançamento existente (planilha, manual ou retirada). Casamento: valor exato, mesma conta, mesmo sentido
 *  e mesma data de pagamento; retirada de sócio também pelo nome do sócio na descrição do extrato.
 *  - unico = um só candidato de cada lado → pode ser aprovado em lote;
 *  - com mais de um candidato (ou só o "sem data de pagamento" da retirada) → "possíveis pares": o usuário escolhe.
 *  Sem candidato → não há par (a linha é "só do extrato"). Nada é mesclado aqui. */
export function paresSugeridos(movimentos: Partial<MovimentoExtrato>[]): ParSugerido[] {
  const extratos = movimentos.filter(m => m.origem === 'extrato' && !m.vinculadoA && m.status !== 'conciliado');
  // Título com valor a definir (SISGP, valor 0,00 sem referência) nunca entra em sugestão automática.
  const internos = movimentos.filter(m => m.origem !== 'extrato' && !valorADefinirSisgp(m));
  const livres = new Set<string>();
  const base = (e: Partial<MovimentoExtrato>) => {
    const v = cent(Math.abs(valorLancamento(e as Movimento)));
    const de = documentoDoHistorico(e.item);
    return internos.filter(i => internoDisponivel(i, livres) && mesmaConta(i.banco, e.banco) && cent(Math.abs(valorLancamento(i as Movimento))) === v
      && sentido(i) === sentido(e) && !docsConflitam(de, documentoDoHistorico(i.item)) && (!ehRetiradaInterna(i) || nomeConfere(i, e)));
  };
  // Candidatos exatos (mesma data de pagamento) de cada item do extrato, e quantos itens disputam cada lançamento.
  // Data do extrato para casar: a de referência (liquidação de cobrança → vendas de D-1) ou a do lançamento.
  const dataDoExtrato = (e: Partial<MovimentoExtrato>) => dia((e as any).dataReferencia) || dia(e.dataPagamento);
  const exatos = new Map(extratos.map(e => [String(e.id), base(e).filter(i => dia(i.dataPagamento) && dia(i.dataPagamento) === dataDoExtrato(e))]));
  const disputa = new Map<string, number>();
  for (const lista of exatos.values()) for (const i of lista) disputa.set(String(i.id), (disputa.get(String(i.id)) ?? 0) + 1);
  const usados = new Set<string>();
  const pares: ParSugerido[] = [];
  const ordenar = (lista: Partial<MovimentoExtrato>[], e: Partial<MovimentoExtrato>) =>
    [...lista].sort((a, b) => semelhanca(`${b.planoContas ?? ''} ${b.item ?? ''}`, e.item) - semelhanca(`${a.planoContas ?? ''} ${a.item ?? ''}`, e.item));
  // 1) únicos primeiro (um candidato de cada lado)
  for (const e of extratos) {
    const lista = exatos.get(String(e.id))!;
    if (lista.length === 1 && disputa.get(String(lista[0].id)) === 1) {
      usados.add(String(lista[0].id));
      pares.push(montar(e, lista[0], 'exato', 'Mesmo valor, data de pagamento e conta (um só candidato)', true, lista));
    }
  }
  // 2) exatos com mais de um candidato: possível par (sugere o de histórico mais parecido; o usuário confirma)
  const feitos = new Set(pares.map(p => p.extratoId));
  for (const e of extratos.filter(x => !feitos.has(String(x.id)))) {
    const lista = exatos.get(String(e.id))!.filter(i => !usados.has(String(i.id)));
    if (!lista.length) continue;
    const ord = ordenar(lista, e);
    usados.add(String(ord[0].id)); feitos.add(String(e.id));
    pares.push(montar(e, ord[0], 'exato', `Mais de um candidato com o mesmo valor, data e conta (${exatos.get(String(e.id))!.length}): escolha o lançamento`, false, ord));
  }
  // 3) sem data de pagamento: mesmo valor, conta e sentido, vencimento no mês do extrato e
  //    - o nome em comum (ex.: retirada "a executar"), ou
  //    - lançamento manual do app (Novo lançamento), mesmo sem o nome do histórico do extrato.
  //    Nunca em lote (unico = false): o usuário confirma. Ao aprovar, o item do extrato fica vinculado ao lançamento
  //    (vincularExtrato) e não gera segunda entrada.
  for (const e of extratos.filter(x => !feitos.has(String(x.id)))) {
    const mes = dataDoExtrato(e).slice(0, 7);
    const lista = base(e).filter(i => !usados.has(String(i.id)) && !dia(i.dataPagamento) && dia(i.dataVencimento || i.dataLancamento).slice(0, 7) === mes
      && (nomeConfere(i, e) || ehLancamentoManualDoApp(i)));
    if (!lista.length) continue;
    const ord = ordenar(lista, e);
    usados.add(String(ord[0].id));
    const motivo = nomeConfere(ord[0], e)
      ? 'Mesmo valor e conta; lançamento sem data de pagamento com o mesmo nome — recebe a data do extrato'
      : 'Mesmo valor, conta e sentido; lançamento manual sem data de pagamento (descrição diferente do extrato) — confira; recebe a data do extrato';
    pares.push(montar(e, ord[0], 'sem_pagamento', motivo, false, ord));
  }
  // 4) possível par em OUTRA conta da mesma empresa: mesmo valor, sentido e data de pagamento. Nunca em lote (unico =
  //    false); ao aprovar, o lançamento passa a ser da conta do extrato (vincularExtrato). A empresa da conta do extrato
  //    precisa ser identificável; sem ela, não sugere.
  for (const e of extratos.filter(x => !feitos.has(String(x.id)))) {
    const dataE = dataDoExtrato(e);
    const empresaE = empresaDoContexto(undefined, String(e.banco ?? ''));
    if (!dataE || !empresaE) continue;
    const v = cent(Math.abs(valorLancamento(e as Movimento)));
    const lista = internos.filter(i => internoDisponivel(i, livres) && !usados.has(String(i.id)) && !mesmaConta(i.banco, e.banco)
      && mesmaEmpresa(String(i.empresaNome ?? ''), empresaE) && cent(Math.abs(valorLancamento(i as Movimento))) === v && sentido(i) === sentido(e)
      && dia(i.dataPagamento) === dataE && !docsConflitam(documentoDoHistorico(e.item), documentoDoHistorico(i.item)) && (!ehRetiradaInterna(i) || nomeConfere(i, e)));
    if (!lista.length) continue;
    const ord = ordenar(lista, e);
    usados.add(String(ord[0].id)); feitos.add(String(e.id));
    pares.push({ ...montar(e, ord[0], 'exato', `Possível par — conta diferente: mesmo valor, data e sentido, mas o lançamento está na conta ${String(ord[0].banco ?? '(sem conta)')}; ao aprovar, a conta passa a ser a do extrato`, false, ord), contaDiferente: true });
  }
  return pares;
}

function montar(e: Partial<Movimento>, i: Partial<Movimento>, tipo: TipoPar, motivo: string, unico: boolean, candidatos: Partial<Movimento>[]): ParSugerido {
  return {
    extratoId: String(e.id), internoId: String(i.id), tipo, motivo: /^DEBITO EM CONTA$/.test(norm(i.formaPagamento)) ? `Débito em conta · ${motivo}` : motivo, unico, valor: cent(Math.abs(valorLancamento(e as Movimento))), data: dia(e.dataPagamento),
    banco: String(e.banco ?? ''), historicoBanco: String(e.item ?? ''), historicoApp: String(i.item ?? ''),
    alternativas: candidatos.map(c => ({ id: String(c.id), historico: String(c.item ?? ''), plano: String(c.planoContas ?? '') })),
  };
}

/** Histórico do banco sem o sufixo que a importação acrescenta (" - Tarifas Bancárias", " - SAÍDA"). */
const historicoDoBanco = (e: Partial<MovimentoExtrato>) => e.historicoBanco ?? String(e.item ?? '').replace(/\s+-\s+[^-]+$/, '');

/** Origem gravada na despesa conciliada sem aprovação no app (dados.origemAprovacao). Não é status: aparece só na coluna
 *  "Origem da aprovação" (Contas a Pagar, Relatórios, CSV) e no histórico de auditoria do lançamento. */
export const ORIGEM_PELA_CONCILIACAO = 'Aprovação pela conciliação';
/** Despesa sem aprovação no app: não foi enviada ao banco (sem envio, não há decisão em aprovacoes_pagamento). */
const despesaSemAprovacaoNoApp = (m: Partial<MovimentoExtrato>) =>
  sentidoDoLancamento(m) === 'saida' && !(m as any).marcadoPagamento && !(m as any).origemAprovacao;

/** Vincula o item do extrato ao lançamento interno (aprovado pelo usuário): um lançamento só. Devolve as alterações
 *  dos dois lados; nada é apagado. Despesa sem aprovação no app recebe a origem "Aprovação pela conciliação" (com a
 *  data), gravada nos dados do lançamento: entra no histórico de auditoria (trigger do banco) e nos relatórios. */
export function vincularExtrato(interno: Partial<MovimentoExtrato>, extrato: Partial<MovimentoExtrato>, agora = new Date()) {
  const hBanco = historicoDoBanco(extrato);
  const documentoBanco = { ...documentoDoHistorico(hBanco), ...(extrato.documentoBanco ?? {}) };
  // O lançamento existente é o registro: mantém id, descrição, classificação, plano, filial, competência, forma de
  // pagamento e observações. Do extrato só entram a data de pagamento validada, o documento do banco, o histórico
  // bancário (campo separado historicoBanco) e o status conciliado.
  // Conta: o lançamento passa a ser da conta do extrato quando era de outra (não vale para Dinheiro nem ficha de sócio).
  const troca = contaDaConciliacao(interno, String(extrato.banco ?? ''));
  const alteracoesInterno: Partial<MovimentoExtrato> = {
    status: 'conciliado', conciliadoCom: String(extrato.id), documentoBanco, historicoBanco: hBanco,
    ...(troca ? { banco: troca.banco, contaAnterior: troca.contaAnterior } as any : {}),
    // A data de pagamento passa a ser a validada pelo extrato (mesmo que já houvesse uma informada à mão).
    ...(dia(extrato.dataPagamento) ? { dataPagamento: dia(extrato.dataPagamento) } : {}),
    ...(despesaSemAprovacaoNoApp(interno) ? { origemAprovacao: ORIGEM_PELA_CONCILIACAO, origemAprovacaoEm: agora.toISOString() } as any : {}),
  };
  const alteracoesExtrato: Partial<MovimentoExtrato> = {
    status: 'conciliado', conciliadoCom: String(interno.id), ...camposMesclaExtrato(extrato, String(interno.id), agora.toISOString()),
    // Linha do extrato sem plano: fica com o plano (e a classificação) do lançamento vinculado — o mesmo nas duas pontas.
    ...planoHerdado(extrato, interno),
  };
  return { alteracoesInterno, alteracoesExtrato, contaAlterada: troca ? { de: troca.contaAnterior, para: troca.banco } : null };
}

// ---------- Conta do lançamento na conciliação ----------
/** Conta sem banco (Dinheiro e ficha de sócio): o lançamento não muda de conta ao ser conciliado. */
export const ehContaSemBanco = (banco?: string | null) => {
  const n = String(banco ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
  return n === 'DINHEIRO' || n.startsWith('FICHA SOCIO');
};
export const AVISO_CONTA_ALTERADA = (de: string, para: string) => `Conta alterada de ${de} para ${para} pela conciliação`;
/** Conta que o lançamento interno assume ao ser conciliado com um item do extrato de OUTRA conta: a do extrato. Só quando
 *  as duas contas são diferentes e a do lançamento tem banco (não vale para Dinheiro nem ficha). Senão, null. */
export function contaDaConciliacao(interno: Partial<Movimento>, contaExtrato: string): { banco: string; contaAnterior: string } | null {
  const para = String(contaExtrato ?? '').trim();
  const de = String(interno.banco ?? '').trim();
  if (!para || !de || mesmaConta(de, para) || ehContaSemBanco(de)) return null;
  return { banco: para, contaAnterior: de };
}
/** Conta do extrato de cada lançamento interno de um lote: a única conta do lado do banco, ou, com mais de uma, a conta
 *  do extrato que casa em valor e sentido (se só uma casar). Sem casamento: fica de fora (sem troca). */
export function contaAlvoPorInterno(banco: Partial<Movimento>[], internos: Partial<Movimento>[]): Map<string, string> {
  const alvo = new Map<string, string>();
  const contas = [...new Set(banco.map(b => String(b.banco ?? '').trim()).filter(Boolean))];
  if (contas.length === 1) { for (const i of internos) alvo.set(String(i.id), contas[0]!); return alvo; }
  for (const i of internos) {
    const v = cent(Math.abs(valorLancamento(i as Movimento)));
    const cs = [...new Set(banco.filter(b => cent(Math.abs(valorLancamento(b as Movimento))) === v && sentido(b) === sentido(i)).map(b => String(b.banco ?? '').trim()).filter(Boolean))];
    if (cs.length === 1) alvo.set(String(i.id), cs[0]!);
  }
  return alvo;
}

/** Número do documento do banco: coluna Dcto. do extrato (documentoBanco.documento), senão o número da operação no
 *  histórico (ID da transação). Só dígitos, sem zeros à esquerda; '' = sem documento. NF (nota fiscal) e COD PG (código
 *  de pagamento do sistema) não são documento do banco e não entram. */
export function numeroDocumento(m: Partial<MovimentoExtrato>): string {
  const salvo = m.documentoBanco ?? {};
  const doHistorico = documentoDoHistorico(m.historicoBanco ?? m.item);
  const bruto = salvo.documento || doHistorico.documento || salvo.idTransacao || doHistorico.idTransacao || '';
  return String(bruto).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
}

/** "exato": mesma conta, valor, sentido, dia, tipo de operação e o mesmo documento (que não se repete no arquivo).
 *  "conferir": mesma conta, valor, sentido e dia, mas falta o documento de um lado, o documento se repete no arquivo ou
 *  o tipo de operação não bate — o usuário confere.
 *  "conciliado": a linha já está no app como item do extrato conciliado (vínculo 1:1 ou grupo: valor 0 e o valor do
 *  banco em valorOriginal). Não é par para mesclar: só bloqueia a linha nova (não é criada de novo). */
export type TipoParImportacao = 'exato' | 'conferir' | 'conciliado';

/** Tipo de operação: o início do histórico do banco (PIX, TARIFA, TRANSF, PGTO QRCODE, PAGTO ELETRON…). '' = sem tipo. */
export function tipoDeOperacao(historico?: string | null): string {
  const palavras = norm(historico).replace(/\bQR\s*CODE\b/g, 'QRCODE').replace(/[^A-Z ]/g, ' ').split(' ').filter(Boolean);
  const [a = '', b = ''] = palavras;
  if (a.startsWith('TRANSF')) return 'TRANSF';
  if (['PGTO', 'PAGTO', 'PAGAMENTO', 'PAG'].includes(a)) return `PAGTO ${b}`.trim();
  return a;
}
const tipoDoLancamento = (m: Partial<MovimentoExtrato>) => tipoDeOperacao(m.historicoBanco || m.item);

/** Dcto. do BANCO de um lançamento existente: a linha do extrato ou o lançamento que recebeu o documento no vínculo
 *  com o extrato (tem historicoBanco). Documento digitado na planilha não é do banco: '' (não entra na comparação). */
export const documentoDoBanco = (x: Partial<MovimentoExtrato>) => (x.origem === 'extrato' || !!x.historicoBanco ? numeroDocumento(x) : '');
/** Aviso (sem bloqueio): o Dcto. da linha nova difere do documento do lançamento existente que casou. */
export const dctoDiferente = (novo: Partial<MovimentoExtrato>, existente: Partial<MovimentoExtrato>) => {
  const a = numeroDocumento(novo); const b = numeroDocumento(existente);
  return !!a && !!b && a !== b;
};
export const AVISO_DCTO_DIFERENTE = 'Dcto diferente do lançamento existente; confira';

/** Item do extrato já conciliado e guardado como vínculo (1:1 ou grupo): valor 0 e o valor do banco em valorOriginal. */
export const ehExtratoConciliadoComValorOriginal = (x: Partial<MovimentoExtrato>) => x.origem === 'extrato' && x.status === 'conciliado'
  && cent(Math.abs(valorLancamento(x as Movimento))) === 0 && Number.isFinite(Number(x.valorOriginal)) && cent(Math.abs(Number(x.valorOriginal))) > 0;

/** A linha nova é o item do extrato que já foi conciliado (vínculo 1:1 ou grupo)? Mesma conta, sentido e dia; o
 *  valorOriginal da linha conciliada igual ao valor da linha nova; tipo de operação e documento não podem divergir
 *  (quando os dois lados têm). O valorOriginal serve só para isto: reconhecer a linha conciliada — nunca forma par
 *  "exato"/"conferir" com a linha nova. */
export function extratoJaConciliado(novo: Partial<MovimentoExtrato>, existentes: Partial<MovimentoExtrato>[], jaUsados = new Set<string>()): Partial<MovimentoExtrato> | undefined {
  const v = cent(Math.abs(valorLancamento(novo as Movimento)));
  if (!v || !dia(novo.dataPagamento)) return undefined;
  const docNovo = numeroDocumento(novo);
  const tipoNovo = tipoDoLancamento(novo);
  return existentes.filter(x => !jaUsados.has(String(x.id)) && ehExtratoConciliadoComValorOriginal(x) && mesmaConta(x.banco, novo.banco)
    && cent(Math.abs(Number(x.valorOriginal))) === v && sentido(x) === sentido(novo) && dia(x.dataPagamento) === dia(novo.dataPagamento)
    && (() => { const t = tipoDoLancamento(x); return !t || !tipoNovo || t === tipoNovo; })()
    && (() => { const d = documentoDoBanco(x); return !d || !docNovo || d === docNovo || mesmoDocumento(novo, x); })())
    .sort((a, b) => semelhanca(b.item, novo.item) - semelhanca(a.item, novo.item))[0];
}

/** Na importação do extrato: par já existente (planilha ou extrato importado antes) para a linha nova. Conta, valor
 *  atual (dados.valor; nunca o valorOriginal: item do extrato vinculado/conciliado em grupo tem valor 0), sentido e dia
 *  (data de pagamento) têm de bater. Dcto. do banco diferente: são duas operações (não é duplicata); o documento
 *  digitado na planilha não entra na comparação (só aviso na tela). "exato" exige ainda o mesmo documento,
 *  que a linha não se repita no arquivo (`docsRepetidos`: mesmo Dcto., valor, dia e sentido — ver chaveDocumentoNoArquivo)
 *  e o mesmo tipo de operação; senão é "conferir".
 *  Cada existente é usado uma vez (`jaUsados`). */
export function parNaImportacaoComTipo(novo: Partial<MovimentoExtrato>, existentes: Partial<MovimentoExtrato>[], jaUsados = new Set<string>(), so?: TipoParImportacao, docsRepetidos: ReadonlySet<string> = new Set()): ParDaImportacao | undefined {
  const v = cent(Math.abs(valorLancamento(novo as Movimento)));
  if (!v) return undefined;
  const docNovo = numeroDocumento(novo);
  const nfNovo = documentoDoHistorico(novo.item);
  const tipoNovo = tipoDoLancamento(novo);
  const iguais = existentes.filter(x => !jaUsados.has(String(x.id)) && mesmaConta(x.banco, novo.banco)
    && cent(Math.abs(valorLancamento(x as Movimento))) === v && sentido(x) === sentido(novo)
    && !!dia(novo.dataPagamento) && dia(x.dataPagamento) === dia(novo.dataPagamento)
    && !docsConflitam(nfNovo, documentoDoHistorico(x.item)));
  const comTipo = iguais.map(x => {
    // Só o Dcto. do banco distingue duas linhas do extrato; o digitado na planilha não entra (vira só aviso na tela).
    const docX = documentoDoBanco(x);
    let tipo: TipoParImportacao | null = 'conferir' as TipoParImportacao | null;
    let motivo: string | undefined;
    if (docNovo && docX) {
      const mesmoTipo = !!tipoNovo && tipoNovo === tipoDoLancamento(x);
      // (a) Dcto. igual, ou o de um lado dentro do histórico do outro: mesmo documento.
      if (docNovo === docX || mesmoDocumento(novo, x)) { if (!docsRepetidos.has(chaveDocumentoNoArquivo(novo)) && mesmoTipo) tipo = 'exato'; }
      // (b) Dcto. diferente, mesmo tipo e históricos parecidos (PDF × CSV): conferir. Senão: outra operação.
      else if (mesmoTipo && historicosParecidos(novo, x)) motivo = MOTIVO_DCTO_FORMATOS;
      else tipo = null;
    }
    return { par: x, tipo, ...(motivo ? { motivo } : {}) };
  }).filter((o): o is ParDaImportacao => !!o.tipo && (!so || o.tipo === so));
  // Primeiro o mesmo documento; depois o histórico mais parecido.
  return comTipo.sort((a, b) => (a.tipo === b.tipo ? 0 : a.tipo === 'exato' ? -1 : 1) || semelhanca(b.par.item, novo.item) - semelhanca(a.par.item, novo.item))[0];
}

/** Par da linha nova (ver parNaImportacaoComTipo). */
export function parNaImportacao(novo: Partial<MovimentoExtrato>, existentes: Partial<MovimentoExtrato>[], jaUsados = new Set<string>()): Partial<MovimentoExtrato> | undefined {
  return parNaImportacaoComTipo(novo, existentes, jaUsados)?.par;
}

/** Chave de uma linha do arquivo para achar repetições: Dcto. + valor (centavos) + dia (data de pagamento) + sentido.
 *  Sem Dcto.: '' (linha sem documento nunca é "exato" de qualquer jeito). */
export function chaveDocumentoNoArquivo(m: Partial<MovimentoExtrato>): string {
  const d = numeroDocumento(m);
  if (!d) return '';
  return [d, Math.round(cent(Math.abs(valorLancamento(m as Movimento))) * 100), dia(m.dataPagamento), sentido(m)].join('|');
}

/** Linhas que se repetem no arquivo: mesmo Dcto., mesmo valor (centavos), mesmo dia e mesmo sentido em mais de uma linha.
 *  Só aí o Dcto. não identifica a operação sozinho. O mesmo Dcto. em linhas de valor ou dia diferentes (ex.: um número
 *  de convênio em todas as liquidações e tarifas) não conta como repetido. Devolve as chaves (chaveDocumentoNoArquivo). */
export function documentosRepetidos(novos: Partial<MovimentoExtrato>[]): Set<string> {
  const vistos = new Set<string>(); const repetidos = new Set<string>();
  for (const m of novos) { const k = chaveDocumentoNoArquivo(m); if (!k) continue; if (vistos.has(k)) repetidos.add(k); else vistos.add(k); }
  return repetidos;
}

export type ParDaImportacao = { par: Partial<MovimentoExtrato>; tipo: TipoParImportacao; motivo?: string };

/** Pares de todas as linhas da importação: primeiro os "exato", depois as linhas já conciliadas ("conciliado"), por
 *  fim os "conferir". Cada existente é usado uma vez só; os pares são sempre com lançamentos já gravados, nunca entre
 *  linhas do mesmo arquivo. */
export function paresNaImportacao(novos: Partial<MovimentoExtrato>[], existentes: Partial<MovimentoExtrato>[]): Map<string, ParDaImportacao> {
  const usados = new Set<string>();
  const repetidos = documentosRepetidos(novos);
  const achados = new Map<string, ParDaImportacao>();
  for (const so of ['exato', 'conferir'] as const) {
    for (const m of novos) {
      if (achados.has(String(m.id))) continue;
      const r = parNaImportacaoComTipo(m, existentes, usados, so, repetidos);
      if (r) { usados.add(String(r.par.id)); achados.set(String(m.id), r); }
    }
    // Depois dos exatos: linhas que já estão conciliadas no app (item do extrato com valor 0 e valorOriginal).
    if (so === 'exato') for (const m of novos) {
      if (achados.has(String(m.id))) continue;
      const c = extratoJaConciliado(m, existentes, usados);
      if (c) { usados.add(String(c.id)); achados.set(String(m.id), { par: c, tipo: 'conciliado' }); }
    }
  }
  return achados;
}

// ---------- Possível duplicidade entre arquivos (lotes) ----------
// O mesmo movimento pode vir em dois arquivos com Dcto. diferente (PDF × CSV, ou o banco renumera). Além do documento,
// a linha nova é comparada pela chave: mesma conta + dia + valor ao centavo + sentido + histórico normalizado (sem
// acento, espaços e pontuação). Cada linha gravada de um lote anterior da mesma conta responde por uma linha nova (n-ésima
// ocorrência): duas tarifas iguais no arquivo novo e uma no lote anterior → uma "Possível duplicidade" e uma nova.
// Só linhas do extrato (origem "extrato") entram: lançamentos manuais e linhas de outra conta, não.
export const MOTIVO_POSSIVEL_DUPLICIDADE = 'Possível duplicidade';
/** Valor do banco em centavos: o item do extrato conciliado em vínculo/grupo fica com valor 0 e o valor em valorOriginal. */
const centavosDoBanco = (m: Partial<MovimentoExtrato>) => {
  const v = Math.abs(Number(valorLancamento(m as Movimento)) || 0);
  return Math.round((v || Math.abs(Number(m.valorOriginal) || 0)) * 100);
};
/** Chave da linha do extrato (sem a conta, que é comparada com mesmaConta): dia|centavos|sentido|histórico. '' = sem chave. */
export function chaveDoExtrato(m: Partial<MovimentoExtrato>): string {
  const d = dia(m.dataPagamento);
  const c = centavosDoBanco(m);
  const h = historicoParaComparar({ ...m, origem: 'extrato' }).replace(/[^A-Z0-9]/g, '');
  return d && c && h ? [d, c, sentido(m), h].join('|') : '';
}
export const loteDe = (m: Partial<Movimento>) => String((m as any)?.lote ?? '').trim();
/** "LOTE-<milissegundos>" → "LOTE-… (importado em dd/mm/aaaa hh:mm)". Sem lote: "lote sem identificação". */
export function rotuloDoLote(lote: string): string {
  if (!lote) return 'lote sem identificação';
  const ms = /^LOTE-(\d{12,})/.exec(lote)?.[1];
  const quando = ms ? dataHoraLocal(new Date(Number(ms)).toISOString()) : '';
  return quando ? `${lote} (importado em ${quando})` : lote;
}

export type DuplicidadeDaImportacao = { par: Partial<MovimentoExtrato>; lote: string };
/** Linhas novas cuja chave já existe em um lote anterior da mesma conta. As linhas com par "exato"/"conciliado"
 *  (paresNaImportacao) já estão resolvidas e consomem o seu existente; "Conferir" e "Novo" são verificadas aqui. */
export function duplicidadesNaImportacao(novos: Partial<MovimentoExtrato>[], existentes: Partial<MovimentoExtrato>[], pares: Map<string, ParDaImportacao> = new Map()): Map<string, DuplicidadeDaImportacao> {
  const usados = new Set<string>();
  for (const p of pares.values()) if (p.tipo !== 'conferir') usados.add(String(p.par.id));
  const porChave = new Map<string, Partial<MovimentoExtrato>[]>();
  for (const x of [...existentes].sort((a, b) => String(a.id).localeCompare(String(b.id)))) {
    if (x.origem !== 'extrato') continue;
    const k = chaveDoExtrato(x);
    if (k) porChave.set(k, [...(porChave.get(k) ?? []), x]);
  }
  const achados = new Map<string, DuplicidadeDaImportacao>();
  for (const m of novos) {
    const p = pares.get(String(m.id));
    if (p && p.tipo !== 'conferir') continue;
    const k = chaveDoExtrato(m);
    const x = k ? porChave.get(k)?.find(e => !usados.has(String(e.id)) && String(e.id) !== String(m.id) && mesmaConta(e.banco, m.banco) && loteDe(e) !== loteDe(m)) : undefined;
    if (!x) continue;
    usados.add(String(x.id));
    achados.set(String(m.id), { par: x, lote: loteDe(x) });
  }
  return achados;
}

export type LoteSobreposto = { lote: string; rotulo: string; de: string; ate: string; linhas: number; repetidas: number };
/** Outros lotes da mesma conta com datas dentro do período do arquivo, com quantas linhas do arquivo se repetem neles
 *  (par "exato"/"conciliado" ou possível duplicidade). */
export function lotesSobrepostos(novos: Partial<MovimentoExtrato>[], existentes: Partial<MovimentoExtrato>[], pares: Map<string, ParDaImportacao> = new Map(), duplicidades: Map<string, DuplicidadeDaImportacao> = new Map()): LoteSobreposto[] {
  const datas = novos.map(m => dia(m.dataPagamento)).filter(Boolean).sort();
  if (!datas.length) return [];
  const [de, ate] = [datas[0]!, datas[datas.length - 1]!];
  const lotesNovos = new Set(novos.map(loteDe));
  const grupos = new Map<string, { datas: string[]; ids: Set<string> }>();
  for (const x of existentes) {
    const d = dia(x.dataPagamento);
    if (x.origem !== 'extrato' || !d || d < de || d > ate || lotesNovos.has(loteDe(x)) || !novos.some(m => mesmaConta(x.banco, m.banco))) continue;
    const g = grupos.get(loteDe(x)) ?? { datas: [], ids: new Set<string>() };
    g.datas.push(d); g.ids.add(String(x.id)); grupos.set(loteDe(x), g);
  }
  const loteDoRepetido = (id: string) => {
    const p = pares.get(id);
    const par = p && p.tipo !== 'conferir' ? p.par : duplicidades.get(id)?.par;
    return par ? [...grupos.entries()].find(([, g]) => g.ids.has(String(par.id)))?.[0] : undefined;
  };
  const repetidas = new Map<string, number>();
  for (const m of novos) { const l = loteDoRepetido(String(m.id)); if (l !== undefined) repetidas.set(l, (repetidas.get(l) ?? 0) + 1); }
  return [...grupos.entries()].map(([lote, g]) => {
    const ds = g.datas.sort();
    return { lote, rotulo: rotuloDoLote(lote), de: ds[0]!, ate: ds[ds.length - 1]!, linhas: g.datas.length, repetidas: repetidas.get(lote) ?? 0 };
  }).sort((a, b) => a.de.localeCompare(b.de) || a.lote.localeCompare(b.lote));
}

/** Aviso do lote sobreposto (tela de um arquivo e lote). */
export const avisoLoteSobreposto = (l: LoteSobreposto) =>
  `A conta já tem outro lote no mesmo período: ${l.rotulo}, de ${dataBr(l.de)} a ${dataBr(l.ate)} (${l.linhas} linha(s)). Linhas deste arquivo repetidas nele: ${l.repetidas}.`;

const dataHoraLocal = (iso?: string | null) => {
  const d = new Date(String(iso ?? ''));
  if (!iso || Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Belem', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d).replace(',', '');
};
const dataBr = (d?: string | null) => { const [a, m, x] = dia(d).split('-'); return a && m && x ? `${x}/${m}/${a}` : ''; };

/** Rótulo do par na tela de importação. Só o texto muda (a regra de quem casou é a de paresNaImportacao):
 *  "Conferir"; "Já conciliado por <nome> em <data/hora>" quando o par é item do extrato conciliado; senão "Já existe no app".
 *  O tooltip descreve a linha que casou: id, data, valor, origem, status, quem conciliou e quando. */
export function rotuloDoParImportacao(par: Partial<MovimentoExtrato>, tipo: TipoParImportacao, motivo?: string): { texto: string; tooltip: string } {
  const quando = dataHoraLocal(par.conciliadoEm);
  const quem = String(par.conciliadoPor ?? '').trim();
  const texto = tipo === 'conferir' ? 'Conferir'
    : tipo === 'conciliado' || (par.origem === 'extrato' && par.status === 'conciliado') ? ['Já conciliado', quem && `por ${quem}`, quando && `em ${quando}`].filter(Boolean).join(' ')
    : 'Já existe no app';
  const valor = Number(par.valor);
  const original = Number(par.valorOriginal);
  const tooltip = [
    tipo === 'conferir' ? (motivo ?? 'Mesma conta, valor, sentido e dia; falta o documento, ele se repete no arquivo ou o tipo de operação é outro') : '',
    `Lançamento ${String(par.id ?? '')}`,
    String(par.item ?? ''),
    `Data: ${dataBr(par.dataPagamento) || '—'}`,
    `Valor: ${Number.isFinite(valor) ? valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'}`
      + (par.valorOriginal != null && Number.isFinite(original) ? ` (original ${original.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})` : ''),
    (par as any).conciliadoCom ? `Conciliação: ${(par as any).conciliadoCom}` : '',
    `Origem: ${par.origem || '—'}`,
    `Status: ${par.status || '—'}`,
    `Conciliado por: ${quem || '—'}${quando ? ` em ${quando}` : ''}`,
  ].filter(Boolean).join('\n');
  return { texto, tooltip };
}

export type Duplicata = ParSugerido & { documentoBanco: DocumentoBanco; classificacaoApp: string; classificacaoBanco: string };

/** Duplicatas atuais: item do extrato ainda não vinculado com par exato na planilha (mesmo valor, data, conta e
 *  documento compatível). Só lista; nada é alterado. */
export function duplicatasAtuais(movimentos: Partial<MovimentoExtrato>[]): Duplicata[] {
  const porId = new Map(movimentos.map(m => [String(m.id), m]));
  return paresSugeridos(movimentos).filter(p => p.tipo === 'exato').map(p => ({
    ...p, documentoBanco: documentoDoHistorico(p.historicoBanco),
    classificacaoApp: String(porId.get(p.internoId)?.classificacao ?? ''), classificacaoBanco: String(porId.get(p.extratoId)?.classificacao ?? ''),
  }));
}

/** Linha só do extrato (sem lançamento planejado, ex.: tarifa ou receita avulsa): ao aprovar, ela mesma vira o único
 *  lançamento — classificação e plano de contas são obrigatórios. Aparece em Contas a Pagar como "Pago/conciliado". */
export function aprovarSoExtrato(extrato: Partial<MovimentoExtrato>, classificacao: string, planoContas: string, catalogo: PlanoContas[]): Partial<MovimentoExtrato> {
  if (extrato.origem !== 'extrato') throw new Error('Só linhas do extrato são aprovadas assim.');
  // Sem vínculo com um lançamento, o plano é obrigatório (plano em branco só ao conciliar com um lançamento existente).
  if (!String(classificacao ?? '').trim() || !String(planoContas ?? '').trim()) throw new Error('Escolha a classificação e o plano de contas antes de aprovar.');
  // Classificação com sentido contrário à linha (coluna ENTRADA/SAÍDA): não aprova; nada é corrigido.
  const erroSentido = erroSentidoClassificacao(classificacao, sentidoInformado(extrato));
  if (erroSentido) throw new Error(erroSentido);
  // Plano fora do catálogo ou de sentido contrário ao da linha: não aprova.
  // Sentido pela forma ENTRADA/SAÍDA da linha (sem ela, como em erroSentidoClassificacao, só confere o catálogo).
  if (!planoDaLista(planoContas, sentidoInformado(extrato), catalogo)) throw new Error(MSG_PLANO_DA_LISTA);
  return {
    classificacao: classificacao.trim(), planoContas: planoContas.trim(), status: 'conciliado',
    historicoBanco: extrato.historicoBanco ?? historicoDoBanco(extrato), documentoBanco: { ...documentoDoHistorico(extrato.item), ...(extrato.documentoBanco ?? {}) },
  };
}

// ---------- Plano de contas: só o do catálogo ----------

export const MSG_PLANO_DA_LISTA = 'Escolha um plano da lista';

/** O plano existe no catálogo (mesmo nome, sem diferença de acento/maiúsculas/espaços) com uma classificação do mesmo
 *  sentido da linha (erroSentidoClassificacao). Plano vazio: false (quem chama decide se o vazio é permitido). */
export function planoDaLista(plano: string | null | undefined, sentidoLinha: 'entrada' | 'saida' | null | undefined, catalogo: PlanoContas[]): boolean {
  const n = norm(plano);
  if (!n) return false;
  return (catalogo ?? []).some(p => norm(p?.nome) === n && !erroSentidoClassificacao(p.categoria, sentidoLinha ?? null));
}

/** O que a linha do extrato herda ao ser vinculada a um lançamento: o plano, quando ela está sem plano e o lançamento
 *  tem um; a classificação, quando ela está sem classificação e o lançamento tem uma (independente do plano). */
export function planoHerdado(extrato: Partial<MovimentoExtrato>, interno: Partial<MovimentoExtrato> | undefined): Partial<MovimentoExtrato> {
  if (!interno) return {};
  const herda: Partial<MovimentoExtrato> = {};
  if (!String(extrato.planoContas ?? '').trim() && String(interno.planoContas ?? '').trim()) herda.planoContas = String(interno.planoContas).trim();
  if (!String(extrato.classificacao ?? '').trim() && String(interno.classificacao ?? '').trim()) herda.classificacao = String(interno.classificacao).trim();
  return herda;
}

/** Edição em Contas a Pagar e Receitas: o plano só é conferido com o catálogo quando foi ALTERADO (lançamento antigo com
 *  plano fora da lista continua editável nos outros campos). Plano novo fora do catálogo ou de sentido contrário ao da
 *  linha → "Escolha um plano da lista". Plano apagado (vazio) não é conferido aqui. */
export function erroPlanoNaEdicao(original: Partial<Movimento> | null | undefined, campos: Partial<Movimento>, catalogo: PlanoContas[]): string | null {
  if (!('planoContas' in (campos ?? {}))) return null;
  const novo = String(campos.planoContas ?? '');
  if (!norm(novo) || norm(novo) === norm(original?.planoContas)) return null;
  const linha = { ...(original ?? {}), ...campos } as Partial<Movimento>;
  return planoDaLista(novo, sentidoInformado(linha) ?? sentidoDoLancamento(linha), catalogo) ? null : MSG_PLANO_DA_LISTA;
}
