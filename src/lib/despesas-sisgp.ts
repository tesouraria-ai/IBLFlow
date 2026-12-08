// Despesas SISGP: regras da aba "Despesas Sisgp" da planilha do mês. Puras (sem rede e sem banco): leitura das linhas,
// triagem (o que é ignorado, o que é pendência e o que segue), comparação com o que já existe, descrição, fornecedor e
// plano sugerido. A leitura da planilha e a gravação ficam em despesas-sisgp-run.ts.
//
// Ordem para não duplicar: (a) a programação: se existe sisgp-<empresa>-<título> em aberto, registra a baixa no caixa
// mantendo o plano; já paga por este movimento → já existia (ou, se foi criada por esta importação sem descrição do
// título, atualiza a descrição); já paga por outro movimento SISGP ou sem movimento registrado: OUTRO fornecedor → outra
// saída, criada como sisgp-<empresa>-<título>-<id do movimento>; mesmo fornecedor (ou sem código) e valor diferente →
// pendência "pagamento diferente"; mesmo fornecedor e valor → já existia; baixa com valor diferente do título → pendência (não grava). (b) saída SEM
// título no Dinheiro, mesma empresa, valor, filial e histórico, data ±1 dia, 1 para 1 → já existia. (c) senão cria, pago no
// Dinheiro, salvo possível duplicado (c.1): lançamento do app sem título com mesmo código, empresa, valor, data ±1 dia,
// filial e histórico. Filial ou histórico desconhecido de um dos lados não decide (casa).
// Títulos com número diferente são despesas diferentes: lançamento com título só casa pelo título/id, nunca por valor e data.
import { chaveNome, codigoFornecedor, idSisgp, chaveDoTitulo, chaveEscolha, sugerirPlano, CONTA_DINHEIRO_SISGP, casaTituloDeLancamento, indexarPorCodigo, type LinhaSisgp, type ContextoSisgp, type ItemSisgp, type Confianca } from './sisgp';
import { dataSisgp } from './sisgp';
import { converterValor } from './importacao-planilha';
import { empresaParaComparar, filialDaReceita } from './sisgp-receitas';
import { chaveDeFilial } from './cadastro-empresa-filial';
import { linhasDaAbaParaObjetos } from './receitas-sisgp-sync';

export const ABA_DESPESAS_SISGP = 'Despesas Sisgp';
/** Usuários cujas baixas não entram (lista editável nas Configurações). */
export const USUARIOS_BLOQUEADOS_PADRAO: readonly string[] = ['DENISE'];
export const FORMA_DESPESA_SISTEMA = 'DINHEIRO SISTEMA';
export const FORMA_DESPESAS_LOJAS = 'Despesas de Lojas';
/** Prefixo do lote desta importação (para reconhecer o que ela criou ao reimportar). */
export const PREFIXO_LOTE_DESPESAS = 'lote-despesas-sisgp-';
/** "Abatimento título: <n>, Fornecedor: <nome>" (acento opcional). */
export const REGEX_ABATIMENTO = /^\s*abatimento\s+t[ií]tulo\s*:\s*(\d+)\s*,\s*fornecedor\s*:\s*(.+?)\s*$/i;
export const TEXTO_ABATIMENTO = 'Abatimento título';

export type LinhaDespesaAba = {
  ordem: number; id: string; data: string; grupo: string; filial: string; sangria: string; historico: string; natureza: string;
  valor: number | null; status: string; tipoMovimento: string; usuario: string; observacoes: string; forma: string;
  /** Número do título e fornecedor (do histórico "Abatimento título", ou das colunas da aba). */
  titulo: string | null; fornecedor: string;
  /** Colunas novas da aba (podem vir vazias). */
  descricaoTitulo: string; codigoColuna: string; naturezaTitulo: string; centroCusto: string; vencimentoTitulo: string; valorTitulo: number | null;
};

const texto = (v: unknown) => String(v ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
const pick = (l: Record<string, unknown>, nome: string): unknown => {
  const k = Object.keys(l).find(c => chaveNome(c) === chaveNome(nome));
  return k ? l[k] : undefined;
};

/** Linhas da aba (com cabeçalho) como registros. Valores crus: número continua número, data de série vira data. */
export function lerDespesasDaAba(valores: unknown[][]): { linhas: LinhaDespesaAba[]; lidas: number } {
  const objetos = linhasDaAbaParaObjetos(valores);
  const linhas: LinhaDespesaAba[] = objetos.map((l, i) => {
    const historico = texto(pick(l, 'historico'));
    const m = historico.match(REGEX_ABATIMENTO);
    const fornecedorColuna = texto(pick(l, 'fornecedor'));
    const naturezaColuna = texto(pick(l, 'natureza'));
    const naturezaTitulo = texto(pick(l, 'naturezaTitulo'));
    return {
      ordem: i + 1, id: texto(pick(l, 'id')), data: dataSisgp(pick(l, 'data')), grupo: texto(pick(l, 'Grupo')),
      filial: texto(pick(l, 'filialMovimento')), sangria: texto(pick(l, 'sangria')), historico,
      // Natureza do movimento; vazia, usa a natureza do título.
      natureza: naturezaColuna || naturezaTitulo,
      valor: converterValor(pick(l, 'valor')), status: texto(pick(l, 'status')), tipoMovimento: texto(pick(l, 'tipoMovimento')),
      usuario: texto(pick(l, 'usuario')), observacoes: texto(pick(l, 'observacoes')), forma: texto(pick(l, 'Forma de Pagamento')),
      titulo: m ? m[1]! : null, fornecedor: fornecedorColuna || (m ? m[2]!.trim() : ''),
      descricaoTitulo: texto(pick(l, 'descricaoTitulo')), codigoColuna: texto(pick(l, 'codigoFornecedor')).replace(/\D/g, ''),
      naturezaTitulo, centroCusto: texto(pick(l, 'centroCusto')), vencimentoTitulo: dataSisgp(pick(l, 'vencimentoTitulo')),
      valorTitulo: converterValor(pick(l, 'valorTitulo')),
    };
  });
  return { linhas, lidas: linhas.length };
}

export type MotivoIgnorada = 'tipo_nao_debito' | 'sangria' | 'outra_forma' | 'usuario_bloqueado';
export const ROTULO_IGNORADA: Record<MotivoIgnorada, string> = {
  tipo_nao_debito: 'não é saída', sangria: 'sangria', outra_forma: 'outra forma de pagamento', usuario_bloqueado: 'usuário bloqueado',
};
const SANGRIA_COLUNA = ['TRUE', 'VERDADEIRO', 'SIM', 'S', 'X', '1'];

/** Motivo para só contar a linha (undefined = segue para a triagem de pendências). */
export function motivoIgnoradaDespesa(l: LinhaDespesaAba, bloqueados: readonly string[]): MotivoIgnorada | undefined {
  if (chaveNome(l.tipoMovimento) !== 'D') return 'tipo_nao_debito';
  const h = chaveNome(l.historico);
  if (SANGRIA_COLUNA.includes(chaveNome(l.sangria)) || h.includes('SANGRIA DO OPERADOR') || h.includes('FECHAMENTO DE CAIXA')) return 'sangria';
  if (chaveNome(l.forma) !== FORMA_DESPESA_SISTEMA) return 'outra_forma';
  if (bloqueados.map(chaveNome).includes(chaveNome(l.usuario))) return 'usuario_bloqueado';
  return undefined;
}

export type TipoPendenciaDespesa = 'cancelado_estorno' | 'valor_zero' | 'data_invalida' | 'data_fora_do_mes' | 'empresa_nao_reconhecida'
  | 'pagamento_diferente' | 'sem_titulo' | 'titulo_repetido' | 'filial_nao_reconhecida' | 'possivel_duplicado';
export type PendenciaDespesa = { tipo: TipoPendenciaDespesa; id: string; empresa: string; valor: number | null; data: string; titulo?: string; detalhe?: string };
export const ROTULO_PENDENCIA_DESPESA: Record<TipoPendenciaDespesa, string> = {
  cancelado_estorno: 'X/E (não importada)', valor_zero: 'valor zero', data_invalida: 'data não reconhecida',
  data_fora_do_mes: 'data fora do mês', empresa_nao_reconhecida: 'empresa não reconhecida',
  pagamento_diferente: 'pagamento diferente do título', sem_titulo: 'sem título e sem lançamento correspondente',
  titulo_repetido: 'título repetido na aba', filial_nao_reconhecida: 'filial não reconhecida',
  possivel_duplicado: 'possível duplicado de lançamento do app (não criado)',
};

/** Fornecedor: chave da escolha salva e do histórico. Código (coluna ou único para o nome) ou "nome:<nome normalizado>". */
export type ChaveFornecedor = { chave: string; norm: string; origem: 'codigo' | 'nome' };
export type CandidataDespesa = LinhaDespesaAba & { empresa: string; chaveFornecedor: ChaveFornecedor | null };
export type TriagemDespesas = { candidatas: CandidataDespesa[]; ignoradas: Record<MotivoIgnorada, number>; pendencias: PendenciaDespesa[] };

/** Triagem: ignora (contando o motivo), aponta pendências (X/E, valor, data, empresa) e devolve as candidatas. */
export function triarDespesasAba(linhas: LinhaDespesaAba[], mes: string, bloqueados: readonly string[] = USUARIOS_BLOQUEADOS_PADRAO): TriagemDespesas {
  const ignoradas: Record<MotivoIgnorada, number> = { tipo_nao_debito: 0, sangria: 0, outra_forma: 0, usuario_bloqueado: 0 };
  const candidatas: CandidataDespesa[] = [];
  const pendencias: PendenciaDespesa[] = [];
  for (const l of linhas) {
    const ig = motivoIgnoradaDespesa(l, bloqueados);
    if (ig) { ignoradas[ig]++; continue; }
    const base = { id: l.id, valor: l.valor, data: l.data, titulo: l.titulo ?? undefined };
    const st = chaveNome(l.status);
    if (st === 'X' || st === 'E') { pendencias.push({ ...base, tipo: 'cancelado_estorno', empresa: l.grupo }); continue; }
    if (l.valor === null || !(l.valor > 0)) { pendencias.push({ ...base, tipo: 'valor_zero', empresa: l.grupo }); continue; }
    if (!l.data) { pendencias.push({ ...base, tipo: 'data_invalida', empresa: l.grupo }); continue; }
    if (l.data.slice(0, 7) !== mes) { pendencias.push({ ...base, tipo: 'data_fora_do_mes', empresa: l.grupo }); continue; }
    const empresa = empresaParaComparar(l.grupo, l.filial);
    if (!empresa) { pendencias.push({ ...base, tipo: 'empresa_nao_reconhecida', empresa: l.grupo }); continue; }
    candidatas.push({ ...l, empresa, chaveFornecedor: null });
  }
  return { candidatas, ignoradas, pendencias };
}

const SUFIXOS_SOCIETARIOS = ['LTDA', 'ME', 'EIRELI', 'EPP', 'SA'];
/** Nome do fornecedor para comparar: sem acento, maiúsculas, sem pontuação nem espaço duplo, sem LTDA/ME/EIRELI/EPP/S.A.
 *  no fim ("L. S. SILVA COMERCIO & SERVICOS LTDA" = "L S SILVA COMERCIO SERVICOS"). */
export function nomeFornecedorNormalizado(nome: string): string {
  const t = String(nome ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
  const tokens = t ? t.split(' ') : [];
  for (;;) {
    const u = tokens[tokens.length - 1];
    if (u && SUFIXOS_SOCIETARIOS.includes(u)) { tokens.pop(); continue; }
    if (tokens.length >= 2 && tokens[tokens.length - 2] === 'S' && u === 'A') { tokens.splice(-2); continue; }
    break;
  }
  return tokens.join(' ');
}

/** Fornecedor já conhecido no app: código e nome (da programação "código - nome" ou de uma escolha salva). */
export type FornecedorConhecido = { codigo: string; nome: string };

/** Código do fornecedor pelo nome: exatamente um código para o nome normalizado → esse código. Sem código ou com mais de
 *  um → "nome:<nome normalizado>". */
export function resolverChaveFornecedor(nome: string, conhecidos: readonly FornecedorConhecido[]): ChaveFornecedor | null {
  const norm = nomeFornecedorNormalizado(nome);
  if (!norm) return null;
  const codigos = new Set(conhecidos.filter(c => c.codigo && nomeFornecedorNormalizado(c.nome) === norm).map(c => c.codigo));
  if (codigos.size === 1) return { chave: [...codigos][0]!, norm, origem: 'codigo' };
  return { chave: `nome:${norm}`, norm, origem: 'nome' };
}

/** Descrição usada na chave da escolha: fornecedor (sem o título), para a chave valer por fornecedor. */
export const descricaoDoFornecedorChave = (chave: ChaveFornecedor): string => `${chave.chave} - ${chave.norm}`;
/** Chave da escolha salva do fornecedor: a mesma forma da conferência da programação (código|CONTRATO …). */
export const chaveEscolhaDespesa = (chave: ChaveFornecedor): string => chaveEscolha(chave.chave, descricaoDoFornecedorChave(chave));

/** Chave do fornecedor da linha: a coluna codigoFornecedor quando vem; senão o código pelo nome (ver resolverChaveFornecedor). */
export function resolverFornecedoresCandidatas(candidatas: CandidataDespesa[], conhecidos: readonly FornecedorConhecido[]): CandidataDespesa[] {
  return candidatas.map(c => {
    if (c.codigoColuna) return { ...c, chaveFornecedor: { chave: c.codigoColuna, norm: nomeFornecedorNormalizado(c.fornecedor), origem: 'codigo' as const } };
    return { ...c, chaveFornecedor: c.fornecedor ? resolverChaveFornecedor(c.fornecedor, conhecidos) : null };
  });
}

/** Descrição do lançamento, no formato da programação: "<código> - <fornecedor> - <descrição do título>". Sem a descrição
 *  do título, mantém "Abatimento título: <n>, Fornecedor: <nome>". */
export function descricaoLancamentoDespesa(c: { descricaoTitulo: string; fornecedor: string; historico: string }, codigo: string): string {
  if (!c.descricaoTitulo) return c.historico;
  return [codigo, c.fornecedor, c.descricaoTitulo].filter(Boolean).join(' - ');
}

/** A programação está em aberto (sem baixa, não cancelada, não rejeitada, não conciliada). */
export const programacaoEmAberto = (d: Record<string, any>): boolean =>
  !d.dataPagamento && d.status !== 'conciliado' && d.situacaoPagamento !== 'cancelada' && d.status !== 'rejeitado';

/** Programação já existente (sisgp-<empresa>-<título>), com a versão para a gravação conferida. */
export type ProgramacaoExistente = { id: string; versao: string; dados: Record<string, any> };
/** Saída já no caixa Dinheiro (qualquer origem), com empresa canônica (OLIVEIRA/OUTROS = RA). comTitulo: lançamento do
 *  SISGP (id sisgp-…, número do título ou id do movimento SISGP), que só casa pelo título/id, nunca por valor e data. */
export type SaidaCaixa = { id: string; empresa: string; valor: number; data: string; filial?: string; comTitulo?: boolean; item?: string };

/** Texto para comparar históricos: sem acento, caixa alta, sem pontuação, espaços simples. */
const textoComparavel = (s: unknown): string => chaveNome(s).replace(/[^A-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
/** Identificações no texto, por tipo: telefone (últimos 8 dígitos), placa e outros números com 4+ dígitos. */
function identificacoes(original: string): { telefone: Set<string>; placa: Set<string>; numero: Set<string> } {
  const t = chaveNome(original);
  const telefone = new Set<string>(), placa = new Set<string>(), numero = new Set<string>();
  // Telefone: (91) 98602-1066, 91 98602 1066, 91986009143, 98602-1066. Retira do texto para não contar como número.
  const semTelefone = t.replace(/\(?\b\d{2}\)?\s?9?\d{4}[\s-]?\d{4}\b|\b9?\d{4}[\s-]\d{4}\b/g, m => {
    const d = m.replace(/\D/g, '');
    if (d.length >= 8) { telefone.add(d.slice(-8)); return ' '; }
    return m;
  });
  for (const m of semTelefone.matchAll(/\b([A-Z]{3})\s?(\d[A-Z0-9]\d{2})\b/g)) placa.add(`${m[1]}${m[2]}`);
  for (const m of semTelefone.matchAll(/\b\d{4,}\b/g)) numero.add(m[0]);
  return { telefone, placa, numero };
}
/** Conflito de identificação: no mesmo tipo, cada lado tem um valor que o outro não tem (ex.: recarga para outro telefone). */
const conflitam = (a: Set<string>, b: Set<string>) => [...a].some(x => !b.has(x)) && [...b].some(x => !a.has(x));

/** Históricos compatíveis (mesma despesa): texto igual, um contido no outro, ou palavras em comum / menor conjunto ≥ 0,7;
 *  e telefones, placas e números de identificação (4+ dígitos) presentes nos dois precisam ser iguais. Texto vazio em um
 *  dos lados não decide (compatível), como a filial desconhecida. */
export function historicoCompativel(a: string | null | undefined, b: string | null | undefined): boolean {
  const ta = textoComparavel(a), tb = textoComparavel(b);
  if (!ta || !tb) return true;
  const ia = identificacoes(String(a)), ib = identificacoes(String(b));
  if (conflitam(ia.telefone, ib.telefone) || conflitam(ia.placa, ib.placa) || conflitam(ia.numero, ib.numero)) return false;
  if (ta === tb || ta.includes(tb) || tb.includes(ta)) return true;
  const pa = new Set(ta.split(' ')), pb = new Set(tb.split(' '));
  const comuns = [...pa].filter(x => pb.has(x)).length;
  return comuns / Math.min(pa.size, pb.size) >= 0.7;
}

/** Motivo do casamento (valor, data, filial e histórico), dizendo o que não pôde ser comparado. */
function motivoCasamento(filialConhecida: boolean, historicoConhecido: boolean): string {
  const sem = [!filialConhecida && 'filial', !historicoConhecido && 'histórico'].filter(Boolean) as string[];
  const batem = ['valor', 'data', filialConhecida && 'filial', historicoConhecido && 'histórico'].filter(Boolean) as string[];
  return `${batem.slice(0, -1).join(', ')} e ${batem[batem.length - 1]} batem${sem.length ? `; ${sem.join(' e ')} sem informação` : ''}`;
}

/** Id de outra baixa (outro movimento SISGP) de um título cuja programação já foi paga por um movimento diferente. */
export const idOutraBaixaSisgp = (empresa: string, titulo: string, idMovimento: string): string => `${idSisgp(empresa, titulo)}-${idMovimento}`;
/** Lançamento do app com título ou id SISGP (casa só por título/id). */
export const temTituloSisgp = (id: string, d: Record<string, any>): boolean =>
  (id.startsWith('sisgp-') && !id.startsWith('sisgp-rec-')) || !!d.sisgp?.numeroTitulo || !!d.sisgpIdMovimento;

const diasEntre = (a: string, b: string) => Math.abs((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86400000);

export type CriarDespesa = {
  id: string; item: ItemSisgp; linhaId: string; empresa: string; titulo: string; fornecedor: string; usuario: string;
  historico: string; natureza: string; valor: number; data: string; plano: string; confianca: string; planoConferir: boolean;
  /** Descrição do lançamento, chave da escolha e descrição do título (para a lista de revisão). */
  descricao: string; chaveEscolha: string; descricaoTitulo: string;
  /** Pela regra antiga (título, valor e data sem distinguir número de título) esta saída não seria criada. */
  regraAntiga?: { motivo: 'programacao_ja_paga' | 'saida_no_caixa' | 'possivel_duplicado'; idEncontrado: string };
};
export type PagarDespesa = {
  id: string; versao: string; dadosAtuais: Record<string, any>; linhaId: string; empresa: string; titulo: string; usuario: string;
  valor: number; data: string;
};
/** Reimportação: lançamento criado pela importação com "Abatimento…" ganha a descrição do título (e, se o plano não foi
 *  alterado à mão e a confiança nova é maior, um plano novo). */
export type AtualizarDespesa = {
  id: string; versao: string; dadosAtuais: Record<string, any>; titulo: string; descricao: string; descricaoTitulo: string;
  textoAbatimento: string; codigo: string; fornecedor: string; chaveFornecedor: string; chaveEscolha: string;
  reclassificar?: { plano: string; categoria: string; confianca: Confianca; origem: string; conferir: boolean };
};
/** programacao_ja_paga: o título já foi pago por este movimento (ou sem movimento registrado); mesmo_movimento: outra baixa
 *  do título já criada antes com o id deste movimento; saida_no_caixa: saída sem título no Dinheiro (valor, data, filial). */
export type JaExisteDespesa = { linhaId: string; id: string; empresa: string; valor: number | null; data: string; titulo?: string; motivo: 'programacao_ja_paga' | 'mesmo_movimento' | 'saida_no_caixa'; detalhe?: string };
export const ROTULO_JA_NO_APP: Record<JaExisteDespesa['motivo'] | 'possivel_duplicado', string> = {
  programacao_ja_paga: 'título já pago', mesmo_movimento: 'mesmo movimento SISGP', saida_no_caixa: 'saída sem título no caixa (valor, data, filial e histórico)',
  possivel_duplicado: 'possível duplicado',
};
/** Possível duplicado: a linha da planilha casa com um lançamento SEM título que já está no app (manual ou de planilha):
 *  empresa, código, valor, data ±1 dia, filial e histórico. Não é criada. motivo: o que bateu. */
export type DuplicadoDespesa = { linhaId: string; idEncontrado: string; empresa: string; valor: number | null; data: string; titulo?: string; codigo: string; motivo: string };
export type PlanoDespesas = { criar: CriarDespesa[]; pagar: PagarDespesa[]; atualizar: AtualizarDespesa[]; jaExiste: JaExisteDespesa[]; duplicados: DuplicadoDespesa[]; pendencias: PendenciaDespesa[] };

type Ctx = { contexto: ContextoSisgp; planos: readonly { nome: string; categoria: string }[] };

/** Código que vale para o fornecedor da linha (só quando é código, não "nome:…"). */
const codigoDe = (c: CandidataDespesa): string => (c.chaveFornecedor?.origem === 'codigo' ? c.chaveFornecedor.chave : '');

/** Linha para a sugestão de plano: classificação pela descrição do título (ou o histórico), chave do fornecedor. */
function linhaParaPlano(c: CandidataDespesa): LinhaSisgp {
  const fk = c.chaveFornecedor ?? { chave: '', norm: '', origem: 'nome' as const };
  return {
    empresa: c.empresa, linha: c.ordem, numeroTitulo: c.titulo ?? '', status: 'PAGO', vencimento: c.data, valor: c.valor, natureza: c.natureza,
    descricao: c.descricaoTitulo || c.historico, codigoFornecedor: fk.chave, emitente: c.fornecedor, dataLancamento: c.data, centroCusto: c.centroCusto,
    bancoOrigem: 'baixa pela LOJA (dinheiro)', dataBaixa: c.data, usuario: c.usuario, valorBaixa: c.valor,
    chaveEscolha: fk.chave ? chaveEscolhaDespesa(fk) : undefined,
  };
}

/** Monta o item de criação (pago no Dinheiro) com o plano sugerido. Plano só por palavra, ou confiança baixa, vai para revisão. */
function montarCriacao(c: CandidataDespesa, id: string, ctx: Ctx, filial: string): CriarDespesa {
  const titulo = c.titulo!;
  const fk = c.chaveFornecedor ?? { chave: '', norm: '', origem: 'nome' as const };
  const ls = linhaParaPlano(c);
  const s = sugerirPlano(ls, ctx.contexto);
  const categoria = ctx.planos.find(p => chaveNome(p.nome) === chaveNome(s.plano))?.categoria ?? '';
  const revisar = s.conferir || s.confianca === 'baixa' || s.origem === 'palavra da descrição';
  const descricao = descricaoLancamentoDespesa(c, codigoDe(c));
  const chaveEsc = fk.chave ? chaveEscolhaDespesa(fk) : '';
  const item: ItemSisgp = {
    id, empresa: c.empresa, numeroTitulo: titulo, vencimento: c.data, competencia: c.data.slice(0, 7), valor: c.valor!,
    descricao, filial, banco: CONTA_DINHEIRO_SISGP, bancoOrigem: 'baixa pela LOJA (dinheiro)', bancoConferir: true,
    plano: s.plano, planoOrigem: s.origem, classificacao: categoria, planoConferir: revisar, planoMotivo: s.motivo,
    confianca: s.confianca, motivoConfianca: s.motivo ?? '', historicoSugeria: s.historicoSugeria, evidencia: s.evidencia,
    pagoDinheiro: { dataPagamento: c.data, valorBaixa: c.valor!, valorOriginal: c.valor!, usuario: c.usuario },
    sisgp: {
      numeroTitulo: titulo, codigoFornecedor: fk.chave, chaveTitulo: chaveDoTitulo(c.descricaoTitulo || c.historico), naturezaOriginal: c.natureza,
      emitente: c.fornecedor, dataLancamento: c.data, centroCusto: c.centroCusto || undefined, filialConferir: false, planoOrigem: s.origem,
      evidencia: s.evidencia, historicoSugeria: s.historicoSugeria, planoConferir: revisar, confianca: s.confianca,
      motivoConfianca: s.motivo ?? '', bancoOrigem: 'baixa pela LOJA (dinheiro)', bancoConferir: true, valorEstimado: false,
      valorAdefinir: false, valorGravado: c.valor!, confiancaSemValor: s.confianca,
      chaveFornecedor: fk.chave, chaveEscolha: chaveEsc,
      fornecedor: c.fornecedor, descricaoTitulo: c.descricaoTitulo, textoAbatimento: c.historico,
    },
  };
  return {
    id, item, linhaId: c.id, empresa: c.empresa, titulo, fornecedor: c.fornecedor, usuario: c.usuario, historico: c.historico,
    natureza: c.natureza, valor: c.valor!, data: c.data, plano: s.plano, confianca: s.confianca, planoConferir: revisar,
    descricao, chaveEscolha: chaveEsc, descricaoTitulo: c.descricaoTitulo,
  };
}

const RANK: Record<string, number> = { baixa: 1, media: 2, alta: 3 };
/** Plano alterado à mão (analista, conferência ou escolha): a reimportação não mexe. */
const alteradoAMao = (d: Record<string, any>): boolean => {
  const por = String(d.alteradoPor ?? '');
  const origem = String(d.sisgp?.planoOrigem ?? '');
  return (por !== '' && por !== 'SISGP') || origem === 'escolhido pelo analista';
};
/** Lançamento criado por esta importação, ainda com o texto "Abatimento…" (sem a descrição do título). */
const ehAbatimentoDaImportacao = (d: Record<string, any>): boolean =>
  String(d.lote ?? '').startsWith(PREFIXO_LOTE_DESPESAS) && String(d.item ?? '').startsWith(TEXTO_ABATIMENTO);

/** Compara as candidatas com a programação e com o caixa, na ordem (a) (b) (c). Não grava nada.
 *  Regra: títulos com número diferente são despesas diferentes. (a) casa pelo título e pelo id do movimento SISGP; (b) e
 *  (c.1), por valor e data, só com lançamentos do app SEM título (planilhas dos analistas, manuais). Natureza (Estornos
 *  inclusive) nunca descarta a linha: só X/E no status. */
export function planejarDespesasSisgp(
  candidatas: CandidataDespesa[],
  ctx: Ctx & { programacao: ReadonlyMap<string, ProgramacaoExistente>; saidas: readonly SaidaCaixa[] },
): PlanoDespesas {
  const out: PlanoDespesas = { criar: [], pagar: [], atualizar: [], jaExiste: [], duplicados: [], pendencias: [] };
  const porCodigo = ctx.contexto.porCodigo ?? indexarPorCodigo(ctx.contexto.movimentos as Record<string, any>[]);
  const usadas = new Set<string>();
  // Regra antiga (só para mostrar o que ela deixava de criar): valor e data contra qualquer saída, 1 para 1.
  const usadasAntiga = new Set<string>();
  const criadosIds = new Set<string>();
  for (const c of candidatas) {
    const base = { linhaId: c.id, empresa: c.empresa, valor: c.valor, data: c.data, titulo: c.titulo ?? undefined };
    let regraAntiga: CriarDespesa['regraAntiga'];
    let idCriar: string | undefined;
    // (a) título: primeiro o id do movimento (outra baixa já criada), depois a programação do título.
    if (c.titulo) {
      const id = idSisgp(c.empresa, c.titulo);
      const outra = ctx.programacao.get(idOutraBaixaSisgp(c.empresa, c.titulo, c.id));
      if (outra) {
        if (ehAbatimentoDaImportacao(outra.dados) && c.descricaoTitulo) out.atualizar.push(atualizarDe(c, outra, ctx));
        else out.jaExiste.push({ ...base, id: outra.id, motivo: 'mesmo_movimento' });
        continue;
      }
      const ex = ctx.programacao.get(id);
      if (ex) {
        if (!programacaoEmAberto(ex.dados)) {
          const movimentoPago = String(ex.dados.sisgpIdMovimento ?? '');
          const mesmoMovimento = movimentoPago === c.id;
          // Pago por outro movimento SISGP ou sem movimento registrado: só é outra saída se o fornecedor é outro. Mesmo
          // fornecedor (ou sem código para comparar) com valor diferente → pendência; mesmo fornecedor e valor → já existe.
          const codigoPago = String(ex.dados.sisgp?.codigoFornecedor || codigoFornecedor(String(ex.dados.item ?? '')));
          const outroFornecedor = !mesmoMovimento && !!codigoPago && !!codigoDe(c) && codigoPago !== codigoDe(c);
          const valorPago = Number(ex.dados.valor ?? 0);
          if (outroFornecedor) {
            regraAntiga = { motivo: 'programacao_ja_paga', idEncontrado: id };
            idCriar = idOutraBaixaSisgp(c.empresa, c.titulo, c.id);
          } else if (!mesmoMovimento && Math.abs(valorPago - (c.valor ?? 0)) > 0.01) {
            out.pendencias.push({ tipo: 'pagamento_diferente', id, empresa: c.empresa, valor: c.valor, data: c.data, titulo: c.titulo,
              detalhe: `título já pago com ${valorPago.toFixed(2)}${movimentoPago ? ` (movimento ${movimentoPago})` : ''}, baixa ${(c.valor ?? 0).toFixed(2)}` });
            continue;
          } else if ((mesmoMovimento || !movimentoPago) && ehAbatimentoDaImportacao(ex.dados) && c.descricaoTitulo) {
            out.atualizar.push(atualizarDe(c, ex, ctx));
            continue;
          } else {
            out.jaExiste.push({ ...base, id, motivo: 'programacao_ja_paga' });
            continue;
          }
        } else {
          const valorTitulo = Number(ex.dados.valor ?? 0);
          if (Math.abs(valorTitulo - (c.valor ?? 0)) > 0.01) {
            out.pendencias.push({ tipo: 'pagamento_diferente', id, empresa: c.empresa, valor: c.valor, data: c.data, titulo: c.titulo,
              detalhe: `título ${valorTitulo.toFixed(2)}, baixa ${(c.valor ?? 0).toFixed(2)}` });
            continue;
          }
          out.pagar.push({ id, versao: ex.versao, dadosAtuais: ex.dados, linhaId: c.id, empresa: c.empresa, titulo: c.titulo, usuario: c.usuario, valor: c.valor!, data: c.data });
          continue;
        }
      }
    }
    // (b) saída SEM título já no caixa Dinheiro: mesma empresa, mesmo valor, data ±1 dia, mesma filial e histórico
    // compatível (filial/histórico só quando os dois lados têm), 1 para 1. Lançamento com título/id SISGP não entra:
    // título diferente é outra despesa.
    const casaValorData = (x: SaidaCaixa) => x.empresa === c.empresa && Math.abs(x.valor - (c.valor ?? 0)) <= 0.01 && diasEntre(x.data, c.data) <= 1;
    const historicoLinha = descricaoLancamentoDespesa(c, codigoDe(c));
    const s = ctx.saidas.find(x => !usadas.has(x.id) && !x.comTitulo && casaValorData(x) && mesmaFilial(x.filial, c.filial) && historicoCompativel(historicoLinha, x.item));
    if (s) {
      usadas.add(s.id); usadasAntiga.add(s.id);
      out.jaExiste.push({ ...base, id: s.id, motivo: 'saida_no_caixa', detalhe: motivoCasamento(!!s.filial && !!c.filial, !!textoComparavel(s.item) && !!textoComparavel(historicoLinha)) });
      continue;
    }
    if (!regraAntiga) {
      const antiga = ctx.saidas.find(x => !usadas.has(x.id) && !usadasAntiga.has(x.id) && casaValorData(x));
      if (antiga) { usadasAntiga.add(antiga.id); regraAntiga = { motivo: 'saida_no_caixa', idEncontrado: antiga.id }; }
    }
    // (c) criar
    if (!c.titulo) { out.pendencias.push({ tipo: 'sem_titulo', id: c.id, empresa: c.empresa, valor: c.valor, data: c.data, detalhe: c.historico }); continue; }
    // (c.1) possível duplicado: lançamento do app SEM título com o mesmo código e empresa, valor, data ±1 dia, mesma filial
    // e histórico compatível. Não cria; aparece na simulação e vira pendência na importação real. Vem depois da
    // programação e do caixa (que continuam valendo).
    const dup = acharDuplicadoDoAppDespesa(c, porCodigo);
    if (dup) {
      out.duplicados.push({ linhaId: c.id, idEncontrado: dup.id, empresa: c.empresa, valor: c.valor, data: c.data, titulo: c.titulo, codigo: codigoDe(c), motivo: dup.motivo });
      out.pendencias.push({ tipo: 'possivel_duplicado', id: c.id, empresa: c.empresa, valor: c.valor, data: c.data, titulo: c.titulo, detalhe: `lançamento ${dup.id} (${dup.motivo})` });
      continue;
    }
    if (!regraAntiga) {
      const dupAntigo = duplicadoDoAppDespesa(c, porCodigo, { comTitulo: true });
      if (dupAntigo) regraAntiga = { motivo: 'possivel_duplicado', idEncontrado: dupAntigo };
    }
    const id = idCriar ?? idSisgp(c.empresa, c.titulo);
    if (criadosIds.has(id)) { out.pendencias.push({ tipo: 'titulo_repetido', id: c.id, empresa: c.empresa, valor: c.valor, data: c.data, titulo: c.titulo }); continue; }
    criadosIds.add(id);
    // Filial: catálogo de filiais (sem acento/maiúsculas); não achou → "Filial - <nome>" e pendência (cria mesmo assim).
    const f = filialDaReceita(c.empresa, c.filial, ctx.contexto.filiais);
    if (!f.casou) out.pendencias.push({ tipo: 'filial_nao_reconhecida', id: c.id, empresa: c.empresa, valor: c.valor, data: c.data, titulo: c.titulo, detalhe: c.filial });
    const criar = montarCriacao(c, id, ctx, f.filial);
    out.criar.push(regraAntiga ? { ...criar, regraAntiga } : criar);
  }
  return out;
}

/** Filial da saída × filial da linha da planilha: sem uma delas, não decide (casa). */
function mesmaFilial(filialSaida: string | undefined, filialLinha: string): boolean {
  if (!filialSaida || !filialLinha) return true;
  return chaveDeFilial(filialSaida) === chaveDeFilial(`Filial - ${filialLinha}`) || chaveDeFilial(filialSaida) === chaveDeFilial(filialLinha);
}

/** Possível duplicado de lançamento do app: empresa e código do fornecedor (como na programação), valor igual (±0,01),
 *  data ±1 dia, mesma filial e histórico compatível (filial ou histórico ausente em um dos lados não decide), sem
 *  receitas e sem o próprio título. Só lançamentos SEM título: um com outro número de título (ou outro id SISGP) é outra
 *  despesa. comTitulo: true considera também os com título (regra antiga), só para a simulação mostrar a diferença. */
export function acharDuplicadoDoAppDespesa(c: CandidataDespesa, porCodigo: ReadonlyMap<string, readonly Record<string, any>[]>, opcoes: { comTitulo?: boolean } = {}): { id: string; motivo: string } | undefined {
  const codigo = codigoDe(c);
  const valor = c.valor;
  if (!codigo || valor == null) return undefined;
  const proprio = c.titulo ? idSisgp(c.empresa, c.titulo) : c.id;
  const historicoLinha = descricaoLancamentoDespesa(c, codigo);
  const achado = (porCodigo.get(codigo) ?? []).find(m => {
    const vencimento = String(m.dataVencimento ?? '').slice(0, 10);
    return String(m.id ?? '') !== proprio
      && (opcoes.comTitulo || !temTituloSisgp(String(m.id ?? ''), m))
      && !String(m.classificacao ?? '').toUpperCase().includes('RECEITA')
      && casaTituloDeLancamento({ empresa: c.empresa, vencimento: c.data, valor, codigo },
        { empresa: String(m.empresaNome ?? '').toUpperCase(), vencimento, valor: Number(m.valor ?? 0), codigoFornecedor: codigo })
      && Math.abs(Number(m.valor ?? 0) - valor) <= 0.01
      && diasEntre(vencimento, c.data) <= 1
      && mesmaFilial(String(m.filial ?? '') || undefined, c.filial)
      && historicoCompativel(historicoLinha, String(m.item ?? ''));
  });
  if (!achado) return undefined;
  return { id: String(achado.id), motivo: motivoCasamento(!!String(achado.filial ?? '') && !!c.filial, !!textoComparavel(achado.item) && !!textoComparavel(historicoLinha)) };
}
/** Id do lançamento do app de que a linha é possível duplicado (veja acharDuplicadoDoAppDespesa). */
export function duplicadoDoAppDespesa(c: CandidataDespesa, porCodigo: ReadonlyMap<string, readonly Record<string, any>[]>, opcoes: { comTitulo?: boolean } = {}): string | undefined {
  return acharDuplicadoDoAppDespesa(c, porCodigo, opcoes)?.id;
}

/** Reimportação de um lançamento já criado: descrição do título; plano só se não foi alterado à mão e a confiança cresce. */
function atualizarDe(c: CandidataDespesa, ex: ProgramacaoExistente, ctx: Ctx): AtualizarDespesa {
  const fk = c.chaveFornecedor ?? { chave: '', norm: '', origem: 'nome' as const };
  const descricao = descricaoLancamentoDespesa(c, codigoDe(c));
  const a: AtualizarDespesa = {
    id: ex.id, versao: ex.versao, dadosAtuais: ex.dados, titulo: c.titulo!, descricao, descricaoTitulo: c.descricaoTitulo,
    textoAbatimento: c.historico, codigo: codigoDe(c), fornecedor: c.fornecedor, chaveFornecedor: fk.chave,
    chaveEscolha: fk.chave ? chaveEscolhaDespesa(fk) : '',
  };
  if (!alteradoAMao(ex.dados)) {
    const s = sugerirPlano(linhaParaPlano(c), ctx.contexto);
    const antiga = String(ex.dados.sisgp?.confianca ?? 'baixa');
    if ((RANK[s.confianca] ?? 0) > (RANK[antiga] ?? 0)) {
      const categoria = ctx.planos.find(p => chaveNome(p.nome) === chaveNome(s.plano))?.categoria ?? '';
      a.reclassificar = { plano: s.plano, categoria, confianca: s.confianca, origem: s.origem, conferir: s.conferir || s.confianca === 'baixa' || s.origem === 'palavra da descrição' };
    }
  }
  return a;
}
