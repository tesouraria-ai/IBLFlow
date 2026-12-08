// Orçamento mensal: executado por plano de contas (despesas pagas), orçado (digitado pelo admin), saldo por plano e
// receita (orçada × real do Resumo por tipo, mais outras receitas manuais). Tabelas public.orcamento_mensal (leitura com
// tem_acesso; gravação admin OU aprovador) e public.receitas_outras_mensal (gravação só admin). Sem as tabelas: tudo
// vazio, edição desligada.

import { supabase } from '@/integrations/supabase/client';
import { ehVinculoDeExtrato, sentido } from './conciliacao-extrato';
import { ehRetirada } from './retiradas';
import { ehTransferenciaDoGrupo } from './transferencias-grupo';
import { competenciaDe, ehReceita, formatCurrency, empresaLiberadaNoApp, mesmaEmpresa, movimentoPertenceEmpresa, valorLancamento } from './utils';
import { casaComRegra, empresaDoLancamento, resumoDasReceitas, TIPOS_PADRAO, type ModoResumo, type TipoReceita } from './tipos-receita';

export const LINHA_RECEITA_ORCADA = 'Receita orçada';
export const TODAS = 'Todas';
export type TipoOrcamento = 'despesa' | 'receita';
export type LinhaOrcamento = { id?: number; competencia: string; tipo: TipoOrcamento; linha: string; grupo?: string | null; empresa: string; valor: number };
export type OutraReceita = { id?: number; competencia: string; empresa: string; descricao: string; valor: number };

const cent = (v: number) => Math.round(v * 100) / 100;
const norm = (s?: string | null) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const dataValida = (d?: string | null) => (/^\d{4}-\d{2}-\d{2}/.test(String(d ?? '')) ? String(d).slice(0, 10) : '');
/** Grupos que não entram no orçamento: transferências entre contas do grupo e retiradas dos sócios. */
export const grupoForaDoOrcamento = (grupo?: string | null) => { const g = norm(grupo); return g.includes('REPASSES') || g.includes('RETIRADA'); };
const mesmaLinha = (a?: string | null, b?: string | null) => norm(a) === norm(b);

// ---------- Executado ----------

/** Planos que nunca entram no Executado: transferências entre contas do grupo e receitas. */
export const PLANOS_FORA_DO_EXECUTADO = ['Transferencias bancarias entre filiais', 'Repasse', 'Pix', 'Vendas Online', 'PagBank', 'Outras Receitas', 'Rendimento'] as const;
const FORA = new Set(PLANOS_FORA_DO_EXECUTADO.map(p => norm(p)));

/** Plano de receita pelos tipos de receita (regra "plano"), desde que não seja um plano de despesa da estrutura
 *  (ex.: "Cartões de Credito" é despesa financeira no orçamento). */
function planoDeReceita(plano: string, tipos: TipoReceita[]): boolean {
  if (!plano || naEstrutura(plano)) return false;
  return (tipos ?? []).some(t => t.regra_tipo === 'plano' && casaComRegra({ planoContas: plano }, t));
}

/** Despesa que entra no Executado: não é receita (classificação, tipos de receita ou planos Pix/Vendas Online/PagBank/
 *  Outras Receitas/Rendimento), não é transferência entre contas do grupo (plano "Transferencias bancarias entre filiais"
 *  ou "Repasse", ou classificação REPASSES), não é retirada de sócio (plano "Retirada…" ou classificação de retirada) nem
 *  linha do extrato já vinculada a um lançamento. Sem classificação: só saídas. */
export function ehDespesaDoOrcamento(m: any, tipos: TipoReceita[] = TIPOS_PADRAO): boolean {
  if (!m || ehVinculoDeExtrato(m) || ehReceita(m) || ehRetirada(m) || ehTransferenciaDoGrupo(m)) return false;
  const plano = String(m?.planoContas ?? '').trim();
  const p = norm(plano);
  if (FORA.has(p) || /^RETIRADAS?\b/.test(p) || planoDeReceita(plano, tipos)) return false;
  const cl = String(m?.classificacao ?? '').trim();
  if (cl) return !grupoForaDoOrcamento(cl);
  return sentido(m) === 'saida';
}

/** Despesa paga no período: Caixa = data de pagamento no mês; Competência = competência do mês e já paga. */
export function pagaNoPeriodo(m: any, mes: string, modo: ModoResumo): boolean {
  const pag = dataValida(m?.dataPagamento);
  if (!pag) return false;
  return modo === 'caixa' ? pag.slice(0, 7) === mes : competenciaDe(m) === mes;
}

export const passaEmpresa = (m: any, empresa: string) => !empresa || empresa === TODAS || mesmaEmpresa(empresaDoLancamento(m), empresa);

export type Executado = Map<string, { plano: string; grupo: string; valor: number }>;
export const chavePlano = (plano: string) => norm(plano) || '(SEM PLANO)';

export const PLANO_VAZIO = '(sem plano)';

/** Lançamentos que compõem o Executado do mês: despesa do orçamento paga no período, sem cancelada/rejeitada e sem
 *  duplicado. Fonte única: o Executado por plano e o Comparativo dia a dia (Saídas) somam esta mesma lista. */
export function despesasDoExecutado(movimentos: any[], mes: string, modo: ModoResumo, empresa = TODAS, tipos: TipoReceita[] = TIPOS_PADRAO): any[] {
  const lista: any[] = [];
  const vistos = new Set<string>();
  for (const m of movimentos ?? []) {
    if (!ehDespesaDoOrcamento(m, tipos) || !pagaNoPeriodo(m, mes, modo) || !passaEmpresa(m, empresa)) continue;
    if (String(m?.situacaoPagamento ?? '').trim().toLowerCase() === 'cancelada' || m?.status === 'rejeitado') continue; // cancelada ou rejeitada (mesmo paga): fora do executado
    if (m?.id != null) { const k = String(m.id); if (vistos.has(k)) continue; vistos.add(k); }
    lista.push(m);
  }
  return lista;
}

/** Executado do mês por plano (soma das despesas pagas no período). Sem plano → "(sem plano)". */
export function executadoDoMes(movimentos: any[], mes: string, modo: ModoResumo, empresa = TODAS, tipos: TipoReceita[] = TIPOS_PADRAO): Executado {
  const r: Executado = new Map();
  for (const m of despesasDoExecutado(movimentos, mes, modo, empresa, tipos)) {
    const plano = String(m?.planoContas ?? '').trim() || PLANO_VAZIO;
    const k = chavePlano(plano);
    const atual = r.get(k) ?? { plano, grupo: String(m.classificacao).trim(), valor: 0 };
    atual.valor = cent(atual.valor + valorLancamento(m));
    r.set(k, atual);
  }
  return r;
}

// ---------- Orçado ----------

/** Valor orçado da linha no mês e empresa. Empresa escolhida: a linha dela. Todas: a linha "Todas"; sem ela, a soma das
 *  empresas. Nada gravado → undefined (sem orçamento). */
export function valorOrcado(linhas: LinhaOrcamento[], competencia: string, tipo: TipoOrcamento, linha: string, empresa = TODAS): number | undefined {
  const doMes = (linhas ?? []).filter(l => l.competencia === competencia && l.tipo === tipo && mesmaLinha(l.linha, linha));
  if (empresa && empresa !== TODAS) { const l = doMes.find(x => mesmaEmpresa(x.empresa, empresa)); return l ? Number(l.valor) : undefined; }
  const todas = doMes.find(x => x.empresa === TODAS);
  if (todas) return Number(todas.valor);
  const outras = doMes.filter(x => x.empresa !== TODAS);
  return outras.length ? cent(outras.reduce((s, x) => s + Number(x.valor || 0), 0)) : undefined;
}

// ---------- Linhas (grupos × planos) ----------

export type PlanoDoCatalogo = { nome: string; categoria: string; codigo?: string };
export type LinhaPlano = { plano: string; grupo: string; orcado?: number; executado: number };
export type GrupoOrcamento = { grupo: string; planos: LinhaPlano[]; orcado: number; executado: number };

// ---------- Estrutura do orçamento (ordem e nomes fixos) ----------

/** Grupos e planos do orçamento, nesta ordem. A comparação com o planoContas ignora acento e maiúsculas. */
export const ESTRUTURA_ORCAMENTO: readonly { grupo: string; planos: readonly string[] }[] = [
  { grupo: 'CUSTO COM MATERIAS E INSUMOS', planos: ['Material de Instalação e Manutenção', 'Material Rota / Backbone', 'Maquinas e Equipamentos', 'Material Suporte Tecnico', 'Uniformes', 'EPI', 'Outras Despesas Supply'] },
  { grupo: 'CUSTOS TRABALHISTAS', planos: ['Salarios a Pagar', 'Rescisões a Pagar', 'Férias a Pagar', '13º à Pagar', 'Exames', 'Vale (ADTO Salarial)', 'Horas Extras', 'Gratificação', 'Plano de Saude', 'Plano Odontologico', 'Processo Judicial Trabalhista', 'Sindicatos', 'Comissão', 'Cursos e Treinamentos', 'Seguro de Vida', 'Convênio Farmácia', 'Vale Transporte', 'Vale Alimentação', 'Indenizações Trabalhistas', 'Endomarketing', 'Outras Despesas Departamento Pessoal'] },
  { grupo: 'CUSTOS C/ ENCARGOS TRABALHISTAS', planos: ['FGTS Folha', 'FGTS Férias', 'FGTS Rescisão', 'IRRF-PF', 'INSS (GPS)'] },
  { grupo: 'DESPESAS FINANCEIRAS', planos: ['Tarifas Bancárias', 'Juros e Multas', 'Ajuste de Caixa', 'Estornos', 'Empréstimos Bancários', 'Empréstimos de Terceiros', 'Financiamentos', 'Consórcios', 'Investimentos Expansão de Filiais (Obra)', 'Cartões de Credito', 'Outras Despesas Financeiras'] },
  { grupo: 'DESPESAS TRIBUTÁRIAS', planos: ['DAS - Simples Nacional', 'DARF', 'ICMS Normal', 'ICMS Difal', 'IRPJ', 'DARE', 'TAXAS Municipais/ Estaduais/ Federais'] },
  { grupo: 'PARCELAMENTOS', planos: ['Parcelamento Municipal', 'Parcelamento Estadual', 'Parcelamento Federal', 'Acordo Judicial', 'Parcelamento Link', 'Parcelamento Poste', 'Parcelamento Fornecedores'] },
  { grupo: 'CUSTOS OPERACIONAIS', planos: ['Link', 'Aluguel Posteamento', 'Transporte de Rede', 'SVA - Serviço de Valor Agregado'] },
  { grupo: 'DESPESAS COM VEICULOS', planos: ['Combustiveis e Lubrificantes', 'Licenciamento Veículos', 'Manut. E Conservação de Veículos', 'Monitoramento de Veículos', 'Multas Veículos', 'Seguro de Veículo', 'Aquisição de Veiculos'] },
  // "Manutenção" (corrigido, 05/11/2026): lançamentos gravados com a grafia antiga (sem o "n") ficam em "Sem grupo
  // definido" até serem reclassificados.
  { grupo: 'OUTRAS DESPESAS OPERACIONAIS', planos: ['Manutenção Maquinas e Equip.', 'Publicidade e Propaganda (Marketing)', 'Despesas Comerciais', 'Honorários', 'Limpeza e Conservação', 'Despesas Cartorarias', 'Despesas com Sistemas', 'Despesas com Viagem', 'Lanches e Refeições', 'Processo Judicial', 'Fretes e Carretos', 'Materiais de Escritório', 'Vigilancia e Segurança', 'Serviços de Terceiros', 'Uso e Consumo', 'Outras Despesas Operacionais', 'Aluguel - Maquinas e Equipamentos'] },
  { grupo: 'DESPESAS C/ IMÓVEIS', planos: ['Aluguel', 'Energia', 'Água', 'Telefone', 'Material de Construção', 'Moveis e Utensílios', 'Benfeitoria em Imoveis'] },
  { grupo: 'DESPESAS FILIAIS', planos: ['Aquisição de Terreno'] },
];
export const GRUPO_FORA_DA_ESTRUTURA = 'Sem grupo definido';
const NA_ESTRUTURA = new Map(ESTRUTURA_ORCAMENTO.flatMap(g => g.planos.map(p => [chavePlano(p), { plano: p, grupo: g.grupo }] as const)));
/** Plano e grupo da estrutura para um nome de plano (sem acento/maiúsculas); fora da estrutura → undefined. */
export const naEstrutura = (plano?: string | null) => NA_ESTRUTURA.get(chavePlano(String(plano ?? '')));

/** Linhas da tela na ordem da estrutura (todos os planos dela, com ou sem valor). Planos com executado ou orçado que
 *  não estão na estrutura vão para o fim, em "Sem grupo definido". */
export function montarLinhas(_catalogo: PlanoDoCatalogo[], executado: Executado, orcamento: LinhaOrcamento[], mes: string, empresa = TODAS): GrupoOrcamento[] {
  const linha = (plano: string, grupo: string): LinhaPlano => ({
    plano, grupo, executado: executado.get(chavePlano(plano))?.valor ?? 0, orcado: valorOrcado(orcamento, mes, 'despesa', plano, empresa),
  });
  const grupos = ESTRUTURA_ORCAMENTO.map(g => ({ grupo: g.grupo, planos: g.planos.map(p => linha(p, g.grupo)) }));
  const fora = new Map<string, string>();
  for (const [k, e] of executado) if (!NA_ESTRUTURA.has(k) && !fora.has(k)) fora.set(k, e.plano);
  for (const l of orcamento ?? []) {
    const k = chavePlano(l.linha);
    if (l.tipo === 'despesa' && l.competencia === mes && !NA_ESTRUTURA.has(k) && !fora.has(k)) fora.set(k, l.linha);
  }
  if (fora.size) grupos.push({ grupo: GRUPO_FORA_DA_ESTRUTURA, planos: [...fora.values()].sort((a, b) => a.localeCompare(b, 'pt-BR')).map(p => linha(p, GRUPO_FORA_DA_ESTRUTURA)) });
  return grupos.map(g => ({ ...g, orcado: cent(g.planos.reduce((s, p) => s + (p.orcado ?? 0), 0)), executado: cent(g.planos.reduce((s, p) => s + p.executado, 0)) }));
}

/** Planos fora da estrutura (com lançamento ou orçado no mês). */
export const planosForaDaEstrutura = (grupos: GrupoOrcamento[]) => grupos.find(g => g.grupo === GRUPO_FORA_DA_ESTRUTURA)?.planos ?? [];
export const avisoForaDaEstrutura = (n: number) => `Existem ${n} planos fora da estrutura do orçamento.`;

export const totaisGerais = (grupos: GrupoOrcamento[]) => ({
  orcado: cent(grupos.reduce((s, g) => s + g.orcado, 0)),
  executado: cent(grupos.reduce((s, g) => s + g.executado, 0)),
});

// ---------- Saldo ----------

export type SituacaoSaldo = 'extrapolado' | 'dentro' | 'sem_orcamento';
export const ROTULO_SITUACAO: Record<SituacaoSaldo, string> = { extrapolado: 'Extrapolado', dentro: 'Dentro do orçado', sem_orcamento: 'Sem orçamento' };
export type Saldo = { orcado?: number; executado: number; saldo?: number; pct?: number; situacao: SituacaoSaldo };

/** Saldo = orçado − executado. Sem orçado (nada gravado ou zero): "Sem orçamento", nunca "Extrapolado". */
export function saldoDoPlano(orcado: number | undefined, executado: number): Saldo {
  if (orcado === undefined || !Number.isFinite(orcado) || orcado === 0) return { executado, situacao: 'sem_orcamento' };
  const saldo = cent(orcado - executado);
  return { orcado, executado, saldo, pct: Math.round((executado / orcado) * 1000) / 10, situacao: saldo < 0 ? 'extrapolado' : 'dentro' };
}

/** Sem orçado (nada gravado ou zero) mas com executado no mês: destaque laranja. Sem orçado e sem executado: sem destaque. */
export const semOrcamentoComDespesa = (s: Saldo): boolean => s.situacao === 'sem_orcamento' && s.executado > 0;
export const ROTULO_SEM_ORCAMENTO_COM_DESPESA = 'Sem orçamento — com despesa';
export const ROTULO_FILTRO_SEM_ORCAMENTO_COM_DESPESA = 'Sem orçamento com despesa';
/** Linha laranja clara (legível no tema claro e no escuro), igual ao vermelho de "Extrapolado". Vazio caso contrário. */
export const classeLinhaSemOrcamento = (s: Saldo): string => (semOrcamentoComDespesa(s) ? 'bg-orange-50 text-orange-900 dark:bg-orange-950/40 dark:text-orange-200' : '');
export const classeNomeSemOrcamento = (s: Saldo): string => (semOrcamentoComDespesa(s) ? 'text-orange-700 dark:text-orange-400 font-medium' : '');
/** Quantos planos do grupo estão sem orçamento com despesa (para o "x sem orçamento" do subtotal). */
export const semOrcamentoComDespesaDoGrupo = (g: GrupoOrcamento): number => g.planos.filter(p => semOrcamentoComDespesa(saldoDoPlano(p.orcado, p.executado))).length;
/** Filtro de Situação da tela: "todas" ou uma das situações (inclusive "sem orçamento com despesa"). */
export type FiltroSituacao = 'todas' | 'extrapolado' | 'dentro' | 'sem_orcamento' | 'sem_orcamento_com_despesa';
export const casaFiltroSituacao = (s: Saldo, filtro: FiltroSituacao): boolean =>
  filtro === 'todas' ? true : filtro === 'sem_orcamento_com_despesa' ? semOrcamentoComDespesa(s) : s.situacao === filtro;

export type Extrapolado = { plano: string; grupo: string; orcado: number; executado: number; passou: number };
/** Planos que extrapolaram (maior excesso primeiro); `itens` até o limite, `total` = quantos são. */
export function planosExtrapolados(grupos: GrupoOrcamento[], limite = 5): { itens: Extrapolado[]; total: number } {
  const todos: Extrapolado[] = [];
  for (const g of grupos) for (const p of g.planos) {
    const s = saldoDoPlano(p.orcado, p.executado);
    if (s.situacao === 'extrapolado') todos.push({ plano: p.plano, grupo: g.grupo, orcado: p.orcado!, executado: p.executado, passou: cent(-s.saldo!) });
  }
  todos.sort((a, b) => b.passou - a.passou || a.plano.localeCompare(b.plano, 'pt-BR'));
  return { itens: todos.slice(0, limite), total: todos.length };
}

// ---------- Receita ----------

/** Receita real: total da aba Receitas ("Receitas por dia e tipo") no mês, mesma empresa e Caixa/Competência — a mesma
 *  função da aba (resumoDasReceitas): sem Depósitos, Sem tipo e Outras Receitas, com o Retorno abatido dos depósitos via
 *  boleto. Nunca é digitada. */
export function receitaReal(movimentos: any[], tipos: TipoReceita[], mes: string, modo: ModoResumo, empresa = TODAS, baseAbatimento?: any[]): number {
  return resumoDasReceitas(movimentos, tipos, mes, modo, empresa, null, baseAbatimento).total;
}

/** Outras receitas do mês. Todas = consolidado das empresas liberadas para o usuário (e as lançadas para "Todas");
 *  com `todasAsEmpresas` (tela Orçamento), de todas as empresas, para qualquer papel. */
export const outrasDoMes = (outras: OutraReceita[], mes: string, empresa = TODAS, todasAsEmpresas = false) =>
  (outras ?? []).filter(o => o.competencia === mes && (!empresa || empresa === TODAS ? (todasAsEmpresas || o.empresa === TODAS || empresaLiberadaNoApp(o.empresa)) : mesmaEmpresa(o.empresa, empresa)));

export type SituacaoReceita = 'abaixo' | 'acima' | 'igual' | 'sem_orcamento';
export const ROTULO_RECEITA: Record<SituacaoReceita, string> = { abaixo: 'Abaixo do orçado', acima: 'Acima do orçado', igual: 'No orçado', sem_orcamento: 'Sem orçamento de receita' };
export type ResumoReceita = { orcada?: number; real: number; outras: number; total: number; diferenca?: number; situacao: SituacaoReceita };

/** Diferença = real − orçada. Outras receitas NÃO entram na receita: Total = real (as outras só aparecem à parte). */
export function resumoReceita(real: number, orcada: number | undefined, outras: number): ResumoReceita {
  const total = cent(real);
  if (orcada === undefined || !Number.isFinite(orcada) || orcada === 0) return { real: cent(real), outras: cent(outras), total, situacao: 'sem_orcamento' };
  const diferenca = cent(real - orcada);
  return { orcada, real: cent(real), outras: cent(outras), total, diferenca, situacao: diferenca < 0 ? 'abaixo' : diferenca > 0 ? 'acima' : 'igual' };
}

// ---------- Consolidado (guia Orçamento) ----------

/** Só os lançamentos das empresas liberadas para o usuário. */
export const daEmpresasLiberadas = (movimentos: any[]) => (movimentos ?? []).filter(m => movimentoPertenceEmpresa(m, TODAS));
/** Escopo de leitura: a tela Orçamento lê todas as empresas (qualquer papel); o card da Visão Geral, só as liberadas. */
const doEscopo = (movimentos: any[], todasAsEmpresas?: boolean) => (todasAsEmpresas ? (movimentos ?? []) : daEmpresasLiberadas(movimentos));

export type Consolidado = { grupos: GrupoOrcamento[]; totais: { orcado: number; executado: number }; receita: ResumoReceita; semPlano: { qtd: number; valor: number } };

/** Lançamentos do Executado sem plano no mês (quantidade e valor). */
export function semPlanoDoMes(movimentos: any[], mes: string, modo: ModoResumo, tipos: TipoReceita[] = TIPOS_PADRAO, empresa = TODAS) {
  const l = (movimentos ?? []).filter(m => !String(m?.planoContas ?? '').trim() && ehDespesaDoOrcamento(m, tipos) && pagaNoPeriodo(m, mes, modo) && passaEmpresa(m, empresa));
  return { qtd: new Set(l.map(m => String(m.id))).size, valor: cent(l.reduce((s, m) => s + valorLancamento(m), 0)) };
}
export const avisoSemPlano = (qtd: number, valor: number) => `Existem ${qtd} lançamentos sem plano no mês (${formatCurrency(valor)})`;

/** Totais do analítico (conferência do rodapé). */
export const TOTAL_ANALITICO: Record<string, number> = { '2026-09': 8917554.26 };
/** Orçamento do mês consolidado: orçado único (empresa "Todas"), executado e receita somando as empresas. Com
 *  `todasAsEmpresas` (tela Orçamento): todas as empresas, para qualquer papel; sem (card da Visão Geral): só as
 *  empresas liberadas para o usuário. Com `empresa` (filtro do topo na tela Orçamento): Executado, lançamentos sem
 *  plano, Receita real e Outras receitas só dessa empresa (as lançadas para "Todas" ficam de fora); o orçado (despesas
 *  e receita) continua o do grupo inteiro. */
export function orcamentoConsolidado(p: {
  movimentos: any[]; tipos: TipoReceita[]; linhas: LinhaOrcamento[]; outras: OutraReceita[]; catalogo: PlanoDoCatalogo[]; mes: string; modo: ModoResumo;
  /** Receita real no filtro da aba Receitas (Caixa/Competência e os lançamentos desse modo). Sem isto: os do Executado. */
  /** `baseAbatimento`: Retorno e depósitos via boleto das bordas do mês (useBaseAbatimento), o mesmo da aba Receitas. */
  receita?: { movimentos: any[]; modo: ModoResumo; baseAbatimento?: any[] };
  todasAsEmpresas?: boolean;
  /** Empresa do Executado e da Receita real (padrão: Todas). O orçado é sempre o do grupo. */
  empresa?: string;
}): Consolidado {
  const movs = doEscopo(p.movimentos, p.todasAsEmpresas);
  const empresa = p.empresa || TODAS;
  const grupos = montarLinhas(p.catalogo, executadoDoMes(movs, p.mes, p.modo, empresa, p.tipos), p.linhas, p.mes, TODAS);
  const receita = resumoReceita(
    receitaReal(p.receita ? doEscopo(p.receita.movimentos, p.todasAsEmpresas) : movs, p.tipos, p.mes, p.receita?.modo ?? p.modo, empresa, p.receita?.baseAbatimento ? doEscopo(p.receita.baseAbatimento, p.todasAsEmpresas) : undefined),
    valorOrcado(p.linhas, p.mes, 'receita', LINHA_RECEITA_ORCADA, TODAS),
    outrasDoMes(p.outras, p.mes, empresa, p.todasAsEmpresas).reduce((s, o) => s + o.valor, 0),
  );
  return { grupos, totais: totaisGerais(grupos), receita, semPlano: semPlanoDoMes(movs, p.mes, p.modo, p.tipos, empresa) };
}

// ---------- Banco ----------

const tabelaAusente = (e: any) => !!e && (e.code === '42P01' || e.code === 'PGRST205' || /does not exist|could not find the table/i.test(String(e.message ?? '')));
const SO_ADMIN = 'Somente o administrador pode alterar o orçamento.';
const SO_QUEM_APROVA = 'Somente o administrador ou o aprovador pode alterar o orçamento.';

/** Orçamento e outras receitas do mês. `disponivel = false` quando as tabelas ainda não existem (edição desligada). */
export async function carregarOrcamento(mes: string): Promise<{ linhas: LinhaOrcamento[]; outras: OutraReceita[]; disponivel: boolean }> {
  try {
    const [o, r] = await Promise.all([
      (supabase.from('orcamento_mensal' as any) as any).select('id, competencia, tipo, linha, grupo, empresa, valor').eq('competencia', mes),
      (supabase.from('receitas_outras_mensal' as any) as any).select('id, competencia, empresa, descricao, valor').eq('competencia', mes).order('id'),
    ]);
    if (o.error || r.error) {
      const ausente = tabelaAusente(o.error) || tabelaAusente(r.error);
      if (!ausente) console.warn('[orcamento]', o.error ?? r.error);
      return { linhas: [], outras: [], disponivel: false };
    }
    return {
      linhas: (o.data ?? []).map((l: any) => ({ ...l, valor: Number(l.valor) || 0 })),
      outras: (r.data ?? []).map((l: any) => ({ ...l, valor: Number(l.valor) || 0 })),
      disponivel: true,
    };
  } catch { return { linhas: [], outras: [], disponivel: false }; }
}

/** Grava o orçado (despesa por plano ou a receita orçada). Valor vazio/zero apaga a linha. Admin OU aprovador
 *  (`podeGravar`: useIsAdmin/useCanAprovar); a regra real é a política "Admin e aprovador gravam orcamento" do banco. */
export async function salvarOrcado(podeGravar: boolean, l: Omit<LinhaOrcamento, 'id'>): Promise<void> {
  if (!podeGravar) throw new Error(SO_QUEM_APROVA);
  if (!/^\d{4}-\d{2}$/.test(l.competencia) || !l.linha.trim() || !l.empresa) throw new Error('Mês, linha e empresa são obrigatórios.');
  const q = supabase.from('orcamento_mensal' as any) as any;
  if (!l.valor) {
    const { error } = await q.delete().eq('competencia', l.competencia).eq('tipo', l.tipo).eq('linha', l.linha).eq('empresa', l.empresa);
    if (error) throw new Error(error.message);
    return;
  }
  if (!Number.isFinite(l.valor) || l.valor < 0) throw new Error('Informe um valor válido (positivo).');
  const { error } = await q.upsert({ competencia: l.competencia, tipo: l.tipo, linha: l.linha, grupo: l.grupo ?? null, empresa: l.empresa, valor: cent(l.valor), alterado_em: new Date().toISOString() }, { onConflict: 'competencia,tipo,linha,empresa' });
  if (error) throw new Error(error.message);
}

/** Grava várias linhas do orçado, uma de cada vez e esperando cada gravação. Só valores positivos: zero ou vazio não
 *  são gravados (e não apagam o que já está no banco). Devolve as gravadas e as que falharam, com o motivo. */
export async function salvarOrcadoEmLote(podeGravar: boolean, linhas: Omit<LinhaOrcamento, 'id'>[]): Promise<{ gravadas: string[]; falhas: { linha: string; erro: string }[] }> {
  if (!podeGravar) throw new Error(SO_QUEM_APROVA);
  const gravadas: string[] = []; const falhas: { linha: string; erro: string }[] = [];
  for (const l of linhas) {
    if (!Number.isFinite(l.valor) || l.valor <= 0) continue;
    try { await salvarOrcado(true, l); gravadas.push(l.linha); }
    catch (e) { falhas.push({ linha: l.linha, erro: e instanceof Error ? e.message : String(e) }); }
  }
  return { gravadas, falhas };
}

/** Inclui ou altera uma "outra receita" do mês. Só admin. */
export async function salvarOutraReceita(isAdmin: boolean, o: OutraReceita): Promise<void> {
  if (!isAdmin) throw new Error(SO_ADMIN);
  if (!o.descricao.trim()) throw new Error('Informe a descrição.');
  if (!o.empresa) throw new Error('Escolha a empresa.');
  if (!Number.isFinite(o.valor) || o.valor === 0) throw new Error('Informe o valor.');
  const linha = { competencia: o.competencia, empresa: o.empresa, descricao: o.descricao.trim(), valor: cent(o.valor), alterado_em: new Date().toISOString() };
  const q = supabase.from('receitas_outras_mensal' as any) as any;
  const { error } = o.id ? await q.update(linha).eq('id', o.id) : await q.insert(linha);
  if (error) throw new Error(error.message);
}

export async function excluirOutraReceita(isAdmin: boolean, id: number): Promise<void> {
  if (!isAdmin) throw new Error(SO_ADMIN);
  const { error } = await (supabase.from('receitas_outras_mensal' as any) as any).delete().eq('id', id);
  if (error) throw new Error(error.message);
}

// Aba pedida ao abrir a tela (o card da Visão Geral leva direto ao Saldo).
export type AbaOrcamento = 'resumo' | 'ajustar' | 'montar';
let abaPedida: AbaOrcamento | null = null;
export const pedirAbaOrcamento = (aba: AbaOrcamento) => { abaPedida = aba; };
export const consumirAbaOrcamento = () => { const a = abaPedida; abaPedida = null; return a; };

// ---------- Analítico do Executado (clique no valor) ----------

/** Grupo do orçamento de um plano (o da estrutura; fora dela, "Sem grupo definido"). */
export const grupoDoPlano = (plano?: string | null) => naEstrutura(String(plano ?? '').trim() || PLANO_VAZIO)?.grupo ?? GRUPO_FORA_DA_ESTRUTURA;

export type EscopoAnalitico = { tipo: 'plano'; plano: string } | { tipo: 'grupo'; grupo: string } | { tipo: 'todos' };
export const tituloEscopo = (e: EscopoAnalitico) => (e.tipo === 'plano' ? `Plano ${e.plano}` : e.tipo === 'grupo' ? `Grupo ${e.grupo}` : 'Todos os planos');

/** Lançamentos do Executado do mês (competência, pagos, mesmas exclusões) no escopo clicado. Empresas liberadas, ou
 *  todas com `todasAsEmpresas` (tela Orçamento). */
export function analiticoDoExecutado(movimentos: any[], tipos: TipoReceita[], mes: string, escopo: EscopoAnalitico, todasAsEmpresas = false): any[] {
  const vistos = new Set<string>();
  return doEscopo(movimentos, todasAsEmpresas).filter(m => {
    if (!ehDespesaDoOrcamento(m, tipos) || !pagaNoPeriodo(m, mes, 'competencia')) return false;
    if (m?.id != null) { const k = String(m.id); if (vistos.has(k)) return false; vistos.add(k); }
    const plano = String(m?.planoContas ?? '').trim() || PLANO_VAZIO;
    if (escopo.tipo === 'plano') return chavePlano(plano) === chavePlano(escopo.plano);
    if (escopo.tipo === 'grupo') return grupoDoPlano(plano) === escopo.grupo;
    return true;
  });
}

export type ColunaAnalitico = 'vencimento' | 'pagamento' | 'competencia' | 'empresa' | 'filial' | 'banco' | 'plano' | 'descricao' | 'forma' | 'valor' | 'status' | 'origem';
export const COLUNAS_ANALITICO: { id: ColunaAnalitico; rotulo: string; tipo: 'data' | 'texto' | 'valor'; valor: (m: any) => string | number }[] = [
  { id: 'vencimento', rotulo: 'Data de vencimento', tipo: 'data', valor: m => dataValida(m?.dataVencimento) },
  { id: 'pagamento', rotulo: 'Data de pagamento', tipo: 'data', valor: m => dataValida(m?.dataPagamento) },
  { id: 'competencia', rotulo: 'Competência', tipo: 'texto', valor: m => competenciaDe(m) },
  { id: 'empresa', rotulo: 'Empresa', tipo: 'texto', valor: m => empresaDoLancamento(m) },
  { id: 'filial', rotulo: 'Filial', tipo: 'texto', valor: m => String(m?.filial ?? '') },
  { id: 'banco', rotulo: 'Banco', tipo: 'texto', valor: m => String(m?.banco ?? '') },
  { id: 'plano', rotulo: 'Plano', tipo: 'texto', valor: m => String(m?.planoContas ?? '').trim() || PLANO_VAZIO },
  { id: 'descricao', rotulo: 'Descrição', tipo: 'texto', valor: m => String(m?.item ?? '') },
  { id: 'forma', rotulo: 'Forma de pagamento', tipo: 'texto', valor: m => String(m?.formaPagamento ?? '') },
  { id: 'valor', rotulo: 'Valor', tipo: 'valor', valor: m => valorLancamento(m) },
  { id: 'status', rotulo: 'Status', tipo: 'texto', valor: m => String(m?.status ?? '') },
  { id: 'origem', rotulo: 'Origem', tipo: 'texto', valor: m => (m?.origem === 'extrato' ? 'Extrato' : 'Lançamento') },
];

export type FiltroAnalitico = { empresa?: string; pagDe?: string; pagAte?: string };
export function filtrarAnalitico(linhas: any[], f: FiltroAnalitico): any[] {
  return linhas.filter(m => {
    if (f.empresa && f.empresa !== TODAS && !mesmaEmpresa(empresaDoLancamento(m), f.empresa)) return false;
    const p = dataValida(m?.dataPagamento);
    if (f.pagDe && p < f.pagDe) return false;
    if (f.pagAte && p > f.pagAte) return false;
    return true;
  });
}

/** Ordena por qualquer coluna: valor numérico, datas cronológicas (vazias no fim), texto alfabético. */
export function ordenarAnalitico(linhas: any[], coluna: ColunaAnalitico | null, direcao: 'asc' | 'desc'): any[] {
  if (!coluna) return linhas;
  const col = COLUNAS_ANALITICO.find(c => c.id === coluna)!;
  const s = direcao === 'asc' ? 1 : -1;
  return linhas.map((m, i) => ({ m, i })).sort((a, b) => {
    const va = col.valor(a.m); const vb = col.valor(b.m);
    if (col.tipo === 'valor') return s * (Number(va) - Number(vb)) || a.i - b.i;
    if (col.tipo === 'data') { if (!va && !vb) return a.i - b.i; if (!va) return 1; if (!vb) return -1; }
    return s * String(va).localeCompare(String(vb), 'pt-BR', { numeric: true }) || a.i - b.i;
  }).map(x => x.m);
}

/** Linhas para o Excel: cabeçalho + uma linha por lançamento, na ordem exibida. */
export function exportacaoAnalitico(linhas: any[]): (string | number)[][] {
  const br = (d: string) => (d ? d.split('-').reverse().join('/') : '');
  return [COLUNAS_ANALITICO.map(c => c.rotulo), ...linhas.map(m => COLUNAS_ANALITICO.map(c => {
    const v = c.valor(m);
    return c.tipo === 'data' ? br(String(v)) : c.id === 'competencia' ? formatarComp(String(v)) : v;
  }))];
}
const formatarComp = (c: string) => (/^\d{4}-\d{2}$/.test(c) ? `${c.slice(5, 7)}/${c.slice(0, 4)}` : c);
export const totalExibidoAnalitico = (linhas: any[]) => cent(linhas.reduce((s, m) => s + valorLancamento(m), 0));
