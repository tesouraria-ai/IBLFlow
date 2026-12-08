// Resumo saldos do Fechamento: ENTRADAS e SAÍDAS acumuladas desde o início até a competência escolhida.
// Três origens de linha:
//  (a) histórico manual (tabela public.fechamento_resumo_linhas, migração 20261114090100; só o administrador edita);
//      enquanto a tabela não existe, vale o histórico da planilha FECHAMENTO GERAL GRUPO IBL (o mesmo da carga inicial);
//  (b) automática: saldo final geral de cada competência a partir de 11/2026: positivo → ENTRADAS "SALDO GRUPO MM/AAAA";
//      negativo → SAÍDAS "RET.SÓCIO MÊS MM/AAAA" (valor em módulo); competência em andamento: " (parcial)";
//  (c) lançamentos com a flag "Entra no resumo do fechamento?" (dados.entraResumoFechamento = true), pela competência,
//      a partir de 11/2026: entrada se crédito, saída se débito. A flag só ACRESCENTA ao resumo: nada muda em receitas,
//      despesas, Execução, Analítico ou em outras telas.

import { supabase } from '@/integrations/supabase/client';
import { competenciaDe, empresaCanonica, sentidoDoLancamento, valorLancamento } from './utils';
import { entraNoResumo, ehColunaOcultaNoResumoEmpresa, tipoDaReceita, TIPOS_PADRAO, type TipoReceita } from './tipos-receita';
import { ehDespesaDoOrcamento } from './orcamento';

export type LadoResumo = 'entrada' | 'saida';
export type OrigemResumo = 'manual' | 'automatica' | 'lancamento';
/** Lançamento dentro de uma linha agrupada (detalhe da tela; o Excel mostra só a linha agrupada). */
export type ItemResumo = { id: string; empresa: string; data: string; descricao: string; banco: string; valor: number; semDescricao: boolean };
export type LinhaResumo = { id?: number; competencia: string; lado: LadoResumo; descricao: string; valor: number; ordem?: number; origem?: OrigemResumo; lancamentoId?: string;
  /** Linha de lançamentos marcados: os lançamentos agrupados (competência + lado + descrição no resumo). */
  itens?: ItemResumo[] };

/** Primeira competência com a linha RET.SÓCIO automática e com os lançamentos marcados (antes disso: histórico manual). */
export const INICIO_AUTOMATICO = '2026-11';

const cent = (v: number) => Math.round(v * 100) / 100;
const dataValida = (d?: string | null) => (/^\d{4}-\d{2}-\d{2}/.test(String(d ?? '')) ? String(d).slice(0, 10) : '');
const mmaaaa = (mes: string) => `${mes.slice(5, 7)}/${mes.slice(0, 4)}`;

// ---------- Flag nos lançamentos ----------

/** O lançamento está marcado para entrar no Resumo saldos do fechamento. */
export const entraResumoFechamento = (m: any) => m?.entraResumoFechamento === true;

/** O lançamento já soma nas receitas (tipos visíveis da tela Receitas) ou nas despesas (Executado do Orçamento) do
 *  Fechamento: marcá-lo para o resumo o contaria duas vezes. */
export function somaNosTotaisDoFechamento(m: any, tipos: TipoReceita[] = TIPOS_PADRAO): 'receita' | 'despesa' | null {
  if (!m) return null;
  if (entraNoResumo(m) && !ehColunaOcultaNoResumoEmpresa(tipoDaReceita(m, tipos))) return 'receita';
  if (ehDespesaDoOrcamento(m, tipos)) return 'despesa';
  return null;
}
export const avisoContadoDuasVezes = (onde: 'receita' | 'despesa') =>
  `Este lançamento já entra nas ${onde === 'receita' ? 'receitas' : 'despesas'} e seria contado duas vezes: não marque "Entra no resumo do fechamento".`;

/** Erro ao salvar com a flag ligada num lançamento que já soma nas receitas/despesas (null = pode salvar). */
export function erroFlagResumo(m: any, marcado: boolean, tipos: TipoReceita[] = TIPOS_PADRAO): string | null {
  if (!marcado) return null;
  const onde = somaNosTotaisDoFechamento(m, tipos);
  return onde ? avisoContadoDuasVezes(onde) : null;
}

/** Filtro "Resumo do fechamento" de Contas a Pagar e Receitas. */
export type FiltroResumo = 'Todos' | 'Sim' | 'Não';
export const passaFiltroResumo = (m: any, filtro: FiltroResumo) => filtro === 'Todos' || (filtro === 'Sim') === entraResumoFechamento(m);

/** Campo a gravar: só quando liga (true) ou quando desliga uma flag gravada (false); sem mudança, nada. */
export function campoResumoFechamento(original: any, marcado: boolean): { entraResumoFechamento?: boolean } {
  if (marcado) return entraResumoFechamento(original) ? {} : { entraResumoFechamento: true };
  return entraResumoFechamento(original) ? { entraResumoFechamento: false } : {};
}

// ---------- Descrição no resumo (agrupamento dos lançamentos marcados) ----------

const semAcento = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
/** Nomes padrão das linhas (como na planilha), oferecidos no autocomplete. */
export const DESCRICOES_RESUMO_PADRAO = ['RECEITA RENTABILIDADE', 'RECEITA CONSÓRCIOS', 'RESGATE AUTOMÁTICO POUPANÇA'] as const;
/** Sugestão pela descrição do lançamento: RENTAB/RENDIMENTO/APLIC → RECEITA RENTABILIDADE; CONSORCIO → RECEITA
 *  CONSÓRCIOS; POUPANÇA/RESGATE → RESGATE AUTOMÁTICO POUPANÇA; sem regra, o plano de contas (maiúsculas). */
export function sugerirDescricaoResumo(m: any): string {
  const t = semAcento(`${m?.item ?? ''} ${m?.descricao ?? ''}`);
  if (/RENTAB|RENDIMENTO|APLIC/.test(t)) return 'RECEITA RENTABILIDADE';
  if (/CONSORCIO/.test(t)) return 'RECEITA CONSÓRCIOS';
  if (/POUPANCA|RESGATE/.test(t)) return 'RESGATE AUTOMÁTICO POUPANÇA';
  return String(m?.planoContas ?? '').trim().toUpperCase() || String(m?.item ?? '').trim().toUpperCase() || 'SEM DESCRIÇÃO';
}
export const normalizarDescricaoResumo = (t?: string | null) => String(t ?? '').replace(/\s+/g, ' ').trim().toUpperCase();
/** Descrição gravada do lançamento; sem ela, a sugestão (só exibição: nada é gravado). */
export const descricaoNoResumo = (m: any) => normalizarDescricaoResumo(m?.descricaoResumoFechamento) || sugerirDescricaoResumo(m);
export const temDescricaoResumo = (m: any) => !!normalizarDescricaoResumo(m?.descricaoResumoFechamento);
/** Campo a gravar na edição: só com a flag marcada e quando muda. */
export function campoDescricaoResumo(original: any, texto: string | undefined, marcado: boolean): { descricaoResumoFechamento?: string } {
  const novo = normalizarDescricaoResumo(texto);
  if (!marcado || !novo || novo === normalizarDescricaoResumo(original?.descricaoResumoFechamento)) return {};
  return { descricaoResumoFechamento: novo };
}
/** Nomes já usados (lançamentos carregados) + os padrão, em ordem alfabética, para o autocomplete. */
export function nomesDeDescricaoResumo(movimentos: any[] = []): string[] {
  const nomes = new Set<string>(DESCRICOES_RESUMO_PADRAO);
  for (const m of movimentos ?? []) { const n = normalizarDescricaoResumo(m?.descricaoResumoFechamento); if (n) nomes.add(n); }
  return [...nomes].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

// ---------- Histórico (planilha) ----------

const H = (competencia: string, lado: LadoResumo, descricao: string, valor: number): LinhaResumo => ({ competencia, lado, descricao, valor, origem: 'manual' });
/** Histórico da planilha FECHAMENTO GERAL GRUPO IBL (carga inicial da tabela; usado enquanto a tabela não existe). */
export const HISTORICO_PLANILHA: LinhaResumo[] = [
  H('2026-04', 'entrada', 'SALDO INICIAL CAIXA ABRIL/2026', 2760928.32),
  H('2026-05', 'entrada', 'RECEITA ULTRANET (CLIENTES AÇAILANDIA)', 33295.00),
  H('2026-05', 'entrada', 'OUTRAS RECEITAS PORTO SEGURO (VEICULO RA)', 11690.90),
  H('2026-05', 'entrada', 'RECEITAS CONTAS PAGSEGURO MESES ANTERIORES', 101514.61),
  H('2026-05', 'entrada', 'REPASSE COELHO (ALUGUEL)', 5500.00),
  H('2026-05', 'entrada', 'RECEBIMENTO BRADESCO SAUDE/ODONTOPREV (ML NET)', 5663.43),
  H('2026-05', 'entrada', 'OPERAÇÃO CAPITAL DE GIRO PRONAMPE', 178604.70),
  H('2026-06', 'entrada', 'OPERAÇÃO CAPITAL DE GIRO PRONAMPE', 67579.77),
  H('2026-06', 'entrada', 'REPASSE COELHO (POSTEAMENTO MÊS 05 e 06)', 13108.50),
  H('2026-06', 'entrada', 'BRAD CONSORCIOS 002601012000 CNPJ 08854699000169', 1784.95),
  H('2026-06', 'entrada', 'RECEBIMENTO FORNECEDOR BRADESCO VIDA E PREVIDENCIA AS', 4843.95),
  H('2026-07', 'entrada', 'REPASSE COELHO (POSTEAMENTO MÊS 07)', 5664.25),
  H('2026-07', 'entrada', 'RECEITA RENTABILIDADE', 254.27),
  H('2026-07', 'entrada', 'RECEITA BRADESCO CONSORCIO', 52.29),
  H('2026-07', 'entrada', 'TED-TRANSF ELET DISPON 00006870920195080116 (IBL)', 7317.81),
  H('2026-08', 'entrada', 'PRONAMPE ER DE ABREU', 383444.08),
  H('2026-08', 'entrada', 'PRONAMPE LA', 482714.80),
  H('2026-08', 'entrada', 'REPASSE COELHO', 5664.25),
  H('2026-08', 'entrada', 'ESTORNO PAG. JUROS MARCIA', 799.39),
  H('2026-08', 'entrada', 'RECEITA RENTABILIDADE', 225.35),
  H('2026-08', 'entrada', 'RECEITA CONSORCIOS', 325.79),
  H('2026-08', 'entrada', 'RECEITA MESES ANTERIORES (DEPOSITO POUPANÇA)', 4434.76),
  H('2026-08', 'entrada', 'DEVOLUÇÃO BLUEDICE', 5250.00),
  H('2026-09', 'entrada', 'RECEITA BANCO ASAS (VENDA DE EQUIPAMENTOS)', 8158.66),
  H('2026-09', 'entrada', 'RESGATE AUTOMÁTICO POUPANÇA (RA, VE, M2)', 693.41),
  H('2026-09', 'entrada', 'RECEITA CONSÓRCIOS', 110.45),
  H('2026-09', 'entrada', 'RECEITA RENTABILIDADE', 67.23),
  H('2026-09', 'entrada', 'RECEITA VENDA DE VEICULO (MOBI)', 48000.00),
  H('2026-09', 'entrada', 'PIX-WATCHTV ENTRETENIMENTOS S/A', 1372.25),
  H('2026-10', 'entrada', 'RECEITA CONSÓRCIOS', 85.03),
  H('2026-10', 'entrada', 'RECEITA RENTABILIDADE', 30.35),
  H('2026-10', 'entrada', 'REPASSE COELHO MÊS 09 E 10', 11328.50),
  H('2026-05', 'saida', 'NEGOCIAÇÃO CONNECTWAY IBL', 239463.54),
  H('2026-05', 'saida', 'POSTEAMENTO PA IBL', 159300.95),
  H('2026-05', 'saida', 'FONNET', 122090.67),
  H('2026-05', 'saida', 'RET. SOCIOS MÊS 05/2026', 90111.01),
  H('2026-05', 'saida', 'ALUGUEL E POSTEAMENTO ALTAMIRA', 11408.75),
  H('2026-05', 'saida', 'BX.ANT.FINANC/EMP AMORTIZ.SALDO-CONTR 017412458', 179335.11),
  H('2026-05', 'saida', 'RET. VICTOR (JUROS REPASSE RA)', 40000.00),
  H('2026-05', 'saida', 'DEBITOS BANCO FISCAL IBL', 14443.47),
  H('2026-06', 'saida', 'RET. SOCIOS MÊS 06/2026', 467413.13),
  H('2026-06', 'saida', 'BX.ANT.FINANC/EMP AMORTIZ.SALDO-CONTR 006337882', 65821.87),
  H('2026-07', 'saida', 'RET. SÓCIO MÊS 07/2026', 585672.18),
  H('2026-08', 'saida', 'RET. SÓCIO MÊS 08/2026', 674960.65),
  H('2026-08', 'saida', 'AMORTIZAÇÃO CONTRATO RA', 815277.75),
  H('2026-08', 'saida', 'RESCISÕES RED. DE QUADRO', 434733.93),
  H('2026-08', 'saida', 'BOLETO DEPOSITO SALINAS', 39300.00),
  H('2026-09', 'saida', 'SALDO NEGATIVO MÊS 09/2026 (lucro bruto − ret. sócios)', 126446.41),
  H('2026-10', 'saida', 'RET. SÓCIO MÊS 10/2026', 46024.81),
].map((l, i) => ({ ...l, ordem: i + 1 }));

// ---------- Banco (histórico manual) ----------

const tabela = () => (supabase.from('fechamento_resumo_linhas' as any) as any);
const tabelaAusente = (e: any) => !!e && (e.code === '42P01' || e.code === 'PGRST205' || /does not exist|could not find the table|schema cache/i.test(String(e?.message ?? '')));
export const MSG_RESUMO_SEM_TABELA = 'Histórico do Resumo saldos ainda não editável: a tabela fechamento_resumo_linhas não existe no banco (migração 20261114090100 pendente de aprovação). Mostrando o histórico da planilha.';
const SO_ADMIN = 'Somente o administrador pode alterar o histórico do Resumo saldos.';

/** Última leitura bem-sucedida da tabela: usada quando uma leitura posterior falha, para o histórico não sumir. */
let ultimaLeituraBanco: LinhaResumo[] | null = null;
/** Mensagem segura para erro de leitura (sem detalhes técnicos). */
export const MSG_RESUMO_ERRO_LEITURA = 'Não foi possível carregar o histórico do Resumo saldos agora. Mostrando a última versão carregada; tente atualizar a tela.';

/** Linhas manuais gravadas. Tabela ausente: histórico da planilha, `disponivel = false`. Erro de leitura: aviso (`erro`)
 *  e a última versão carregada (ou a planilha), nunca lista vazia. */
export async function carregarLinhasResumo(): Promise<{ linhas: LinhaResumo[]; disponivel: boolean; erro?: string }> {
  const comoLinhas = (data: any[]): LinhaResumo[] => data.map((l: any) => ({ id: Number(l.id), competencia: String(l.competencia), lado: l.lado === 'saida' ? 'saida' : 'entrada', descricao: String(l.descricao ?? ''), valor: Number(l.valor) || 0, ordem: Number(l.ordem) || 0, origem: 'manual' as const }));
  const falha = (e: any) => {
    if (e && !tabelaAusente(e)) console.warn('[fechamento_resumo_linhas]', e?.code ?? '');
    if (e && tabelaAusente(e)) return { linhas: HISTORICO_PLANILHA, disponivel: false };
    return { linhas: ultimaLeituraBanco ?? HISTORICO_PLANILHA, disponivel: false, erro: MSG_RESUMO_ERRO_LEITURA };
  };
  try {
    const { data, error } = await tabela().select('id, competencia, lado, descricao, valor, ordem').order('competencia').order('ordem').order('id');
    if (error) return falha(error);
    if (!Array.isArray(data)) return falha(new Error('resposta sem lista'));
    const linhas = comoLinhas(data);
    ultimaLeituraBanco = linhas;
    return { linhas, disponivel: true };
  } catch (e) {
    return falha(e ?? new Error('falha de rede'));
  }
}
/** Texto do aviso do histórico (null = sem aviso: a tabela existe e foi lida). */
export function textoAvisoHistorico(manual: { disponivel: boolean; erro?: string }): string | null {
  if (manual.erro) return manual.erro;
  return manual.disponivel ? null : MSG_RESUMO_SEM_TABELA;
}
/** Só para testes: esquece a última leitura guardada. */
export function esquecerUltimaLeituraResumo(): void { ultimaLeituraBanco = null; }
export function validarLinhaResumo(l: LinhaResumo): string | null {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(l.competencia)) return 'Informe a competência (mês/ano).';
  if (l.lado !== 'entrada' && l.lado !== 'saida') return 'Escolha entrada ou saída.';
  if (!l.descricao.trim()) return 'Informe a descrição.';
  if (!Number.isFinite(l.valor) || l.valor <= 0) return 'Informe um valor maior que zero.';
  return null;
}
export async function salvarLinhaResumo(isAdmin: boolean, l: LinhaResumo): Promise<void> {
  if (!isAdmin) throw new Error(SO_ADMIN);
  const erro = validarLinhaResumo(l); if (erro) throw new Error(erro);
  const linha = { competencia: l.competencia, lado: l.lado, descricao: l.descricao.trim(), valor: cent(l.valor), ordem: l.ordem ?? 0, alterado_em: new Date().toISOString() };
  const { error } = l.id ? await tabela().update(linha).eq('id', l.id) : await tabela().insert(linha);
  if (error) throw new Error(tabelaAusente(error) ? MSG_RESUMO_SEM_TABELA : error.message);
}
export async function excluirLinhaResumo(isAdmin: boolean, id: number): Promise<void> {
  if (!isAdmin) throw new Error(SO_ADMIN);
  const { error } = await tabela().delete().eq('id', id);
  if (error) throw new Error(tabelaAusente(error) ? MSG_RESUMO_SEM_TABELA : error.message);
}

// ---------- Montagem ----------

export type ResumoSaldos = { entradas: LinhaResumo[]; saidas: LinhaResumo[]; totalEntradas: number; totalSaidas: number; saldo: number;
  /** Lançamentos marcados sem "Descrição no resumo" gravada (aparecem pela sugestão; para o admin revisar). */
  semDescricao: ItemResumo[] };

/** Resumo saldos até a competência `mes`: histórico manual (competência ≤ mes), RET.SÓCIO automático das competências
 *  a partir de 11/2026 (saldo final geral de cada uma; `saldosFinais`) e os lançamentos marcados (competência de 11/2026
 *  até `mes`, pagos até o corte do mês; meses anteriores, pagos até `cortes[mes]`). */
/** Descrição da linha automática: positivo = "SALDO GRUPO MM/AAAA"; negativo = "RET.SÓCIO MÊS MM/AAAA"; em andamento: " (parcial)". */
export const descricaoSaldoFinal = (mes: string, saldo: number, parcial = false) =>
  `${saldo >= 0 ? 'SALDO GRUPO' : 'RET.SÓCIO MÊS'} ${mmaaaa(mes)}${parcial ? ' (parcial)' : ''}`;

export function montarResumoSaldos(p: { mes: string; manuais: LinhaResumo[]; saldosFinais: Record<string, number>; lancamentos: any[]; cortes: Record<string, string>; parciais?: string[] }): ResumoSaldos {
  const parciais = new Set(p.parciais ?? []);
  const linhas: LinhaResumo[] = [];
  for (const l of p.manuais ?? []) if (l.competencia <= p.mes) linhas.push({ ...l, origem: 'manual' });
  for (const [mes, saldo] of Object.entries(p.saldosFinais ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
    if (mes < INICIO_AUTOMATICO || mes > p.mes || Math.abs(saldo) < 0.005) continue;
    linhas.push({ competencia: mes, lado: saldo >= 0 ? 'entrada' : 'saida', descricao: descricaoSaldoFinal(mes, saldo, parciais.has(mes)), valor: cent(Math.abs(saldo)), origem: 'automatica' });
  }
  // Lançamentos marcados: agrupados por competência + lado + descrição no resumo (N lançamentos, soma).
  const grupos = new Map<string, LinhaResumo>();
  const semDescricao: ItemResumo[] = [];
  const vistos = new Set<string>();
  for (const m of p.lancamentos ?? []) {
    if (!entraResumoFechamento(m) || m.status === 'rejeitado') continue; // rejeitado não entra
    const comp = competenciaDe(m);
    if (comp < INICIO_AUTOMATICO || comp > p.mes) continue;
    const pag = dataValida(m.dataPagamento);
    if (!pag || pag > (p.cortes[comp] ?? '9999-12-31')) continue;
    if (m.id != null) { const k = String(m.id); if (vistos.has(k)) continue; vistos.add(k); }
    const lado: LadoResumo = sentidoDoLancamento(m) === 'entrada' ? 'entrada' : 'saida';
    const descricao = descricaoNoResumo(m);
    const item: ItemResumo = { id: String(m.id ?? ''), empresa: empresaCanonica(m.empresaNome || m.empresa) || 'Sem empresa', data: pag, descricao: String(m.item ?? '').trim(), banco: String(m.banco ?? ''), valor: cent(Math.abs(valorLancamento(m))), semDescricao: !temDescricaoResumo(m) };
    if (item.semDescricao) semDescricao.push(item);
    const chave = `${comp}|${lado}|${descricao}`;
    const g = grupos.get(chave) ?? { competencia: comp, lado, descricao, valor: 0, origem: 'lancamento' as const, itens: [] };
    g.valor = cent(g.valor + item.valor); g.itens!.push(item);
    grupos.set(chave, g);
  }
  for (const g of grupos.values()) { g.itens!.sort((a, b) => a.empresa.localeCompare(b.empresa, 'pt-BR') || a.data.localeCompare(b.data)); linhas.push(g); }
  const ordem = (a: LinhaResumo, b: LinhaResumo) => a.competencia.localeCompare(b.competencia) || (a.origem === b.origem ? (a.ordem ?? 0) - (b.ordem ?? 0) || (a.origem === 'lancamento' ? a.descricao.localeCompare(b.descricao, 'pt-BR') : 0) : ['manual', 'lancamento', 'automatica'].indexOf(a.origem ?? 'manual') - ['manual', 'lancamento', 'automatica'].indexOf(b.origem ?? 'manual'));
  const entradas = linhas.filter(l => l.lado === 'entrada').sort(ordem);
  const saidas = linhas.filter(l => l.lado === 'saida').sort(ordem);
  const totalEntradas = cent(entradas.reduce((s, l) => s + l.valor, 0));
  const totalSaidas = cent(saidas.reduce((s, l) => s + l.valor, 0));
  return { entradas, saidas, totalEntradas, totalSaidas, saldo: cent(totalEntradas - totalSaidas), semDescricao };
}
