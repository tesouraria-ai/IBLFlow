// Cobrança de baixas: pendências que os analistas precisam resolver no SISGP e no IXC. Núcleo PURO (sem banco e sem rede):
// recebe os lançamentos já lidos e devolve as pendências, o responsável, o fechamento automático e a mensagem de cobrança.
// O app nunca grava no SISGP nem no IXC: a tela só lê.
//
// Tipos (ver pendenciasDeLancamento):
//   falta_baixar      pago/conciliado no app, título ainda em aberto na origem (SISGP PENDENTE, IXC A/P)
//   falta_lancar      débito do extrato conciliado como despesa, sem título SISGP/IXC (sem vínculo sisgp-*/ixc-*)
//   falta_corrigir    baixado nos dois lados, com valor, data ou plano diferentes (um motivo por diferença)
//   falta_cancelar    cancelado/rejeitado no app, com o título ainda em aberto na origem
// "Vencido sem baixa" foi REMOVIDO da cobrança: título vencido em aberto no app e no sistema é só vencido, não é pendência
// do analista. As pendências desse tipo que já existiam são fechadas com o motivo "regra removida" (histórico mantido).
//
// Fora da lista: despesas de loja pagas no caixa Dinheiro (baixa pela LOJA, banco Dinheiro), EXCETO permutas; e frota (DENISE).
// Tolerância: a pendência só aparece depois de 1 dia útil após o fato (sábado conta; domingo e feriados do cadastro não).
import { chaveNome } from './sisgp';
import { mesmaEmpresa } from './utils';

export type SistemaCobranca = 'SISGP' | 'IXC' | 'SEM_TITULO';
/** Tipo "vencido_sem_baixa" só existe nos registros antigos (removido da regra). */
export type TipoPendenciaCobranca = 'falta_baixar' | 'falta_lancar' | 'vencido_sem_baixa' | 'falta_corrigir' | 'falta_cancelar';
export const TIPO_REMOVIDO_COBRANCA: TipoPendenciaCobranca = 'vencido_sem_baixa';
/** Tipos ativos, na ordem da tela. "Falta lançar" fica atrás de um filtro próprio (desligado por padrão). */
export const TIPOS_COBRANCA: readonly TipoPendenciaCobranca[] = ['falta_baixar', 'falta_corrigir', 'falta_cancelar', 'falta_lancar'];
export const TIPOS_COM_FILTRO_PROPRIO: readonly TipoPendenciaCobranca[] = ['falta_lancar'];
export const ROTULO_TIPO_COBRANCA: Record<TipoPendenciaCobranca, string> = {
  falta_baixar: 'Falta baixar', falta_lancar: 'Falta lançar', vencido_sem_baixa: 'Vencido sem baixa (regra removida)', falta_corrigir: 'Falta corrigir', falta_cancelar: 'Falta cancelar',
};
/** Motivo da regra de cobrança gravado na pendência (um por diferença). Os textos já vêm prontos: a tela só mostra. */
export type MotivoCorrecao = { campo: 'plano' | 'valor' | 'data'; texto: string; planoSistema?: string; planoApp?: string };
/** Valor em reais no padrão brasileiro: 1234.5 → "R$ 1.234,50". */
export const reais = (n: number): string => {
  const [int, dec] = Math.abs(Number(n) || 0).toFixed(2).split('.');
  return `${(Number(n) || 0) < 0 ? '-' : ''}R$ ${int!.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${dec}`;
};
/** Data AAAA-MM-DD → dd/mm (o motivo de data mostra dia e mês). */
export const diaMes = (iso: string): string => `${String(iso).slice(8, 10)}/${String(iso).slice(5, 7)}`;

/** Lançamento como o núcleo o lê. `situacaoOrigem` é a situação do título na origem na última leitura (SISGP: OBS
 *  PENDENTE/PAGO/CANCELADO; IXC: A/F/C/P). Sem ela, o tipo que depende da origem não é gerado. */
export type LancamentoCobranca = {
  id: string; empresa: string; filial: string; titulo: string; fornecedor: string; descricao: string;
  valor: number; classificacao: string; plano: string; banco: string; origem?: string; status: string; situacaoPagamento?: string;
  dataVencimento: string; dataPagamento: string; valorPago?: number;
  conciliadoPor?: string; conciliadoCom?: string; vinculadoA?: string;
  canceladoEm?: string; rejeitadoEm?: string;
  /** Usuário que deu a baixa na origem (SISGP: LOJA, TESOURARIA, DENISE…). */
  usuarioSistema?: string;
  /** Situação do título na origem e a baixa que a origem registrou (valor, data e quem baixou). */
  situacaoOrigem?: string; baixaOrigem?: { valor: number; data: string; usuario?: string };
  /** Plano da origem JÁ CONVERTIDO pelo de-para para o plano do app. Sem de-para ou sem plano de origem: undefined. */
  planoSistema?: string;
  /** Plano marcado "a conferir" no app: não entra na comparação de plano. */
  planoConferir?: boolean;
  /** Identificador do plano no IXC (id_conta) e natureza original no SISGP, para o texto do motivo. */
  planoOrigemId?: string; naturezaOrigem?: string;
};

export type Analista = { usuario: string; nome?: string; nomes: string[] };
/** Atribuição: um analista cobre uma ou mais empresas (nomes do cadastro; aliases contam como a mesma empresa). */
export type AtribuicaoAnalista = { usuario: string; empresas: string[]; filial?: string; sistema?: 'SISGP' | 'IXC' };

export type Responsavel = { usuario?: string; nome?: string; fonte: 'manual' | 'conciliadoPor' | 'tabela' | 'sem' };

export type PendenciaCobranca = {
  chave: string; tipo: TipoPendenciaCobranca; sistema: SistemaCobranca;
  empresa: string; filial: string; titulo: string; fornecedor: string; valor: number;
  dataFato: string; diasAtraso: number; responsavel: Responsavel;
  /** Evidência: id do lançamento do app (o link leva a ele). */
  evidenciaId: string;
  /** "Falta corrigir": um motivo por diferença (valor, data, plano), com os dois lados. */
  motivos?: MotivoCorrecao[];
  /** Decisão de gestão sobre o plano: "O app está certo" (a pendência segue até o sistema ser corrigido). */
  decisaoPlano?: { decisao: 'app_certo'; usuario: string; em: string };
};

const DIA_MS = 86400000;
const diaUtc = (iso: string) => Date.parse(`${iso.slice(0, 10)}T12:00:00Z`);
const isoDeDia = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const diasEntre = (a: string, b: string): number => Math.round((diaUtc(b) - diaUtc(a)) / DIA_MS);

/** Sistema de origem pelo id do lançamento (sisgp-* / ixc-*). Sem vínculo: SEM_TITULO. */
export function sistemaDe(l: Pick<LancamentoCobranca, 'id'>): SistemaCobranca | null {
  if (String(l.id).startsWith('sisgp-')) return 'SISGP';
  if (String(l.id).startsWith('ixc-')) return 'IXC';
  return null;
}

/** Título em aberto na origem: SISGP PENDENTE; IXC A (aberto) ou P (parcial). */
export const abertoNaOrigem = (sistema: SistemaCobranca | null, situacao?: string): boolean => {
  const s = String(situacao ?? '').toUpperCase();
  if (sistema === 'SISGP') return s === 'PENDENTE';
  if (sistema === 'IXC') return s === 'A' || s === 'P';
  return false;
};
/** Baixado na origem: SISGP PAGO; IXC F (baixado). */
export const baixadoNaOrigem = (sistema: SistemaCobranca | null, situacao?: string): boolean => {
  const s = String(situacao ?? '').toUpperCase();
  if (sistema === 'SISGP') return s === 'PAGO';
  if (sistema === 'IXC') return s === 'F';
  return false;
};

const ehPermuta = (l: Pick<LancamentoCobranca, 'descricao'>) => /PERMUTA|PERMULTA/.test(chaveNome(l.descricao));
/** Fora da cobrança: frota (DENISE, sempre) e loja paga no caixa Dinheiro (LOJA ou banco Dinheiro), salvo permuta. */
export function foraDaCobranca(l: LancamentoCobranca): boolean {
  if (chaveNome(l.usuarioSistema) === 'DENISE') return true;
  const lojaNoCaixa = chaveNome(l.usuarioSistema) === 'LOJA' || chaveNome(l.banco) === 'DINHEIRO';
  return lojaNoCaixa && !ehPermuta(l);
}

/** Pago no app: tem data de pagamento (extrato, conciliação ou baixa). */
const pago = (l: LancamentoCobranca) => Boolean(l.dataPagamento);
const cancelado = (l: LancamentoCobranca) => String(l.situacaoPagamento ?? '').toLowerCase() === 'cancelada' || l.status === 'rejeitado';
const ehDespesa = (l: LancamentoCobranca) => !String(l.classificacao ?? '').toUpperCase().includes('RECEITA');

/** Dias úteis estritamente depois do fato, até hoje (sábado conta; domingo e feriados do cadastro não). */
export function diasUteisDepois(fato: string, hoje: string, feriados: readonly string[] = []): number {
  const f = new Set(feriados.map(x => x.slice(0, 10)));
  let n = 0;
  for (let ms = diaUtc(fato) + DIA_MS; ms <= diaUtc(hoje); ms += DIA_MS) {
    const dia = isoDeDia(ms);
    const domingo = new Date(ms).getUTCDay() === 0;
    if (!domingo && !f.has(dia)) n++;
  }
  return n;
}
/** A pendência aparece a partir do dia seguinte, contando 1 dia útil. */
export const visivelEm = (fato: string, hoje: string, feriados: readonly string[] = []): boolean =>
  Boolean(fato) && fato.slice(0, 10) < hoje.slice(0, 10) && diasUteisDepois(fato, hoje, feriados) >= 1;

/** Tipos de pendência de UM lançamento (sem a regra de visibilidade, que é aplicada depois). */
export function pendenciasDeLancamento(l: LancamentoCobranca, hoje: string, feriados: readonly string[] = []): { tipo: TipoPendenciaCobranca; sistema: SistemaCobranca; fato: string; motivos?: MotivoCorrecao[] }[] {
  if (foraDaCobranca(l)) return [];
  const sistema = sistemaDe(l);
  const out: { tipo: TipoPendenciaCobranca; sistema: SistemaCobranca; fato: string; motivos?: MotivoCorrecao[] }[] = [];
  const origemAberta = sistema !== null && abertoNaOrigem(sistema, l.situacaoOrigem);

  // a) falta baixar: pago no app com o título ainda em aberto na origem. Fato = pagamento.
  if (origemAberta && pago(l) && !cancelado(l)) out.push({ tipo: 'falta_baixar', sistema: sistema!, fato: l.dataPagamento });
  // e) falta cancelar: cancelado/rejeitado no app com o título ainda em aberto na origem. Fato = cancelamento.
  if (origemAberta && cancelado(l)) out.push({ tipo: 'falta_cancelar', sistema: sistema!, fato: l.canceladoEm || l.rejeitadoEm || l.dataVencimento });
  // "Vencido sem baixa" foi removido: aberto no app e no sistema não gera pendência.
  // d) falta corrigir: baixado nos dois lados, com valor, data ou plano diferentes. Um motivo por diferença, com os dois lados.
  if (sistema && baixadoNaOrigem(sistema, l.situacaoOrigem) && pago(l)) {
    const motivos: MotivoCorrecao[] = [];
    const valorApp = Number(l.valorPago ?? l.valor);
    if (l.baixaOrigem !== undefined && Math.abs(Number(l.baixaOrigem.valor) - valorApp) > 0.01) {
      motivos.push({ campo: 'valor', texto: `Baixado no sistema: ${reais(Number(l.baixaOrigem.valor))} · Pago no app: ${reais(valorApp)}` });
    }
    // Data: só conta diferença de mais de 1 dia.
    if (l.baixaOrigem !== undefined && Math.abs(diasEntre(String(l.baixaOrigem.data).slice(0, 10), String(l.dataPagamento).slice(0, 10))) > 1) {
      motivos.push({ campo: 'data', texto: `Baixa no sistema: ${diaMes(String(l.baixaOrigem.data))} · Pagamento no app: ${diaMes(String(l.dataPagamento))}` });
    }
    // Plano: comparado depois do de-para (nunca o nome cru da natureza) e nunca com "a conferir".
    if (l.planoSistema !== undefined && !l.planoConferir && chaveNome(l.planoSistema) !== chaveNome(l.plano)) {
      const lado = sistema === 'IXC'
        ? `No IXC: ${l.planoSistema} (plano ${l.planoOrigemId ?? '—'})`
        : `No SISGP: ${l.naturezaOrigem ?? '—'} (plano ${l.planoSistema})`;
      motivos.push({ campo: 'plano', texto: `${lado} · No app: ${l.plano}`, planoSistema: l.planoSistema, planoApp: l.plano });
    }
    if (motivos.length) out.push({ tipo: 'falta_corrigir', sistema, fato: l.dataPagamento, motivos });
  }
  // b) falta lançar: débito do extrato conciliado como despesa, sem título SISGP/IXC. Fato = data do pagamento.
  if (l.origem === 'extrato' && pago(l) && ehDespesa(l) && l.valor < 0 && !sistema && !(l.conciliadoCom ?? l.vinculadoA)?.startsWith('sisgp-') && !(l.conciliadoCom ?? l.vinculadoA)?.startsWith('ixc-')) {
    out.push({ tipo: 'falta_lancar', sistema: 'SEM_TITULO', fato: l.dataPagamento });
  }
  return out.filter(p => visivelEm(p.fato, hoje, feriados));
}

/** Responsável: manual (atribuição do item) > conciliadoPor (falta baixar e falta corrigir) > tabela por empresa/filial/sistema > sem. */
export function responsavelDe(p: { tipo: TipoPendenciaCobranca; sistema: SistemaCobranca; empresa: string; filial: string; conciliadoPor?: string },
  analistas: readonly Analista[], atribuicoes: readonly AtribuicaoAnalista[], manual?: string): Responsavel {
  if (manual) return { usuario: manual, fonte: 'manual' };
  const porNome = (nome: string) => analistas.find(a => a.nomes.some(n => chaveNome(n) === chaveNome(nome)))?.usuario;
  if ((p.tipo === 'falta_baixar' || p.tipo === 'falta_corrigir') && p.conciliadoPor) {
    return { usuario: porNome(p.conciliadoPor), nome: p.conciliadoPor, fonte: 'conciliadoPor' };
  }
  const escolhida = atribuicoes
    .filter(a => (a.empresas ?? []).some(e => mesmaEmpresa(e, p.empresa)) && (!a.filial || chaveNome(a.filial) === chaveNome(p.filial))
      && (!a.sistema || a.sistema === p.sistema))
    .sort((x, y) => (y.filial ? 1 : 0) + (y.sistema ? 1 : 0) - ((x.filial ? 1 : 0) + (x.sistema ? 1 : 0)))[0];
  if (escolhida) return { usuario: escolhida.usuario, fonte: 'tabela' };
  return { fonte: 'sem' };
}

/** Pendências da lista (visíveis), com responsável e idade. `manuais`: atribuições feitas na tela (chave → usuário). */
export function calcularPendencias(p: {
  lancamentos: readonly LancamentoCobranca[]; hoje: string; feriados?: readonly string[];
  analistas: readonly Analista[]; atribuicoes: readonly AtribuicaoAnalista[]; manuais?: Readonly<Record<string, string>>;
  /** Recebe um aviso por lançamento que não pôde ser lido (o lançamento é pulado, a rodada segue). */
  avisos?: string[];
  /** Decisões de gestão sobre o plano, por id do lançamento. Só vale se os dois planos ainda são os mesmos da decisão. */
  decisoesPlano?: Readonly<Record<string, { planoApp: string; planoSistema: string; usuario: string; em: string }>>;
}): PendenciaCobranca[] {
  const out: PendenciaCobranca[] = [];
  for (const l of p.lancamentos) {
    let pendencias: ReturnType<typeof pendenciasDeLancamento>;
    try {
      pendencias = pendenciasDeLancamento(l, p.hoje, p.feriados ?? []);
    } catch {
      p.avisos?.push(`Lançamento ${String(l?.id ?? '?')} ignorado: dados incompletos.`);
      continue;
    }
    for (const x of pendencias) {
      const chave = `${x.tipo}|${x.sistema}|${l.id}`;
      const resp = responsavelDe({ tipo: x.tipo, sistema: x.sistema, empresa: l.empresa, filial: l.filial, conciliadoPor: l.conciliadoPor }, p.analistas, p.atribuicoes, p.manuais?.[chave]);
      const d = p.decisoesPlano?.[l.id];
      const decidido = d && x.motivos?.some(m => m.campo === 'plano') && chaveNome(d.planoApp) === chaveNome(l.plano) && chaveNome(d.planoSistema) === chaveNome(l.planoSistema ?? '')
        ? { decisaoPlano: { decisao: 'app_certo' as const, usuario: d.usuario, em: d.em } } : {};
      out.push({
        chave, tipo: x.tipo, sistema: x.sistema, empresa: l.empresa, filial: l.filial, titulo: l.titulo, fornecedor: l.fornecedor,
        valor: l.valor, dataFato: x.fato.slice(0, 10), diasAtraso: diasEntre(x.fato, p.hoje), responsavel: resp, evidenciaId: l.id,
        ...(x.motivos ? { motivos: x.motivos } : {}), ...decidido,
      });
    }
  }
  return out.sort((a, b) => b.diasAtraso - a.diasAtraso || a.chave.localeCompare(b.chave));
}

/** Faixa de idade da cor: até 2 dias, 3–7, mais de 7. */
export const faixaIdade = (dias: number): 'ate2' | 'de3a7' | 'mais7' => (dias <= 2 ? 'ate2' : dias <= 7 ? 'de3a7' : 'mais7');

/** Fechamento automático: a pendência que deixou de existir vira "resolvida" com a data de resolução. Nada é apagado. */
export type RegistroCobranca = { chave: string; abertaEm: string; fechadaEm?: string; motivoFechamento?: string; pendencia: PendenciaCobranca };
export function fecharResolvidas(anteriores: readonly RegistroCobranca[], atuais: readonly PendenciaCobranca[], agora: string): RegistroCobranca[] {
  const atuaisPorChave = new Map(atuais.map(p => [p.chave, p] as const));
  const anteriorPorChave = new Map(anteriores.filter(r => !r.fechadaEm).map(r => [r.chave, r] as const));
  const historico: RegistroCobranca[] = anteriores.filter(r => Boolean(r.fechadaEm));
  for (const p of atuais) historico.push({ chave: p.chave, abertaEm: anteriorPorChave.get(p.chave)?.abertaEm ?? agora, pendencia: p });
  for (const r of anteriorPorChave.values()) {
    if (atuaisPorChave.has(r.chave)) continue;
    // Pendência de um tipo removido: fecha com o motivo (o histórico fica).
    historico.push({ ...r, fechadaEm: agora, ...(r.pendencia.tipo === TIPO_REMOVIDO_COBRANCA ? { motivoFechamento: 'regra removida' } : {}) });
  }
  return historico;
}

/** Indicadores da gestão: tempo médio de resolução por responsável (dias), resolvidas na semana, abertas por idade. */
export function indicadores(historico: readonly RegistroCobranca[], agora: string) {
  const resolvidas = historico.filter(r => r.fechadaEm);
  const porAnalista = new Map<string, number[]>();
  for (const r of resolvidas) {
    const quem = r.pendencia.responsavel.usuario ?? 'sem';
    porAnalista.set(quem, [...(porAnalista.get(quem) ?? []), diasEntre(r.abertaEm, r.fechadaEm!)]);
  }
  const tempoMedioPorAnalista = Object.fromEntries([...porAnalista].map(([k, v]) => [k, Math.round((v.reduce((s, x) => s + x, 0) / v.length) * 10) / 10]));
  const resolvidasNaSemana = resolvidas.filter(r => diasEntre(r.fechadaEm!, agora) < 7 && diasEntre(r.fechadaEm!, agora) >= 0).length;
  const abertas = historico.filter(r => !r.fechadaEm);
  const porIdade = { ate2: 0, de3a7: 0, mais7: 0 } as Record<'ate2' | 'de3a7' | 'mais7', number>;
  for (const r of abertas) porIdade[faixaIdade(diasEntre(r.pendencia.dataFato, agora))]++;
  const ranking = abertas.map(r => ({ chave: r.chave, diasAtraso: diasEntre(r.pendencia.dataFato, agora) })).sort((a, b) => b.diasAtraso - a.diasAtraso).slice(0, 10);
  return { tempoMedioPorAnalista, resolvidasNaSemana, abertasPorIdade: porIdade, ranking };
}

/** Escopo de quem vê a tela. Desligada: só admin. Ligada: gestão (admin e aprovador) vê tudo; analista vê as dele. */
export type PapelCobranca = 'admin' | 'aprovador' | 'analista' | 'outro';
export type EscopoCobranca = 'nenhum' | 'proprias' | 'todas';
export const escopoCobranca = (papel: PapelCobranca, liberadaParaAnalistas: boolean): EscopoCobranca => {
  if (papel === 'admin') return 'todas';
  if (!liberadaParaAnalistas) return 'nenhum';
  if (papel === 'aprovador') return 'todas';
  if (papel === 'analista') return 'proprias';
  return 'nenhum';
};
export const filtrarPorEscopo = (pendencias: readonly PendenciaCobranca[], escopo: EscopoCobranca, usuario: string): PendenciaCobranca[] => {
  if (escopo === 'todas') return [...pendencias];
  if (escopo === 'proprias') return pendencias.filter(p => p.responsavel.usuario === usuario);
  return [];
};

/** Texto pronto para WhatsApp/e-mail: a lista do analista agrupada por tipo. */
export function mensagemCobranca(nome: string, pendencias: readonly PendenciaCobranca[]): string {
  const linhas = [`Olá, ${nome}. Pendências de baixa para resolver no SISGP/IXC:`];
  for (const tipo of TIPOS_COBRANCA) {
    const grupo = pendencias.filter(p => p.tipo === tipo);
    if (!grupo.length) continue;
    linhas.push('', `${ROTULO_TIPO_COBRANCA[tipo]} (${grupo.length}):`);
    for (const p of grupo) {
      linhas.push(`- ${p.empresa}${p.filial ? ` / ${p.filial}` : ''} · ${p.titulo || p.evidenciaId} · ${p.fornecedor} · ${p.dataFato.split('-').reverse().join('/')} · ${p.diasAtraso} dia(s)`);
      // "O que corrigir": um motivo por linha, com os dois lados.
      for (const m of p.motivos ?? []) linhas.push(`    O que corrigir: ${m.texto}`);
    }
  }
  return linhas.join('\n');
}
