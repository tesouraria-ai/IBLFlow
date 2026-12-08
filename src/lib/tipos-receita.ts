// Tipos de receita (aba "Resumo por tipo" de Receitas): cada tipo tem uma regra de identificação; a primeira regra que
// casar (na ordem dos tipos) define o tipo da receita; nenhuma → "Sem tipo". O tipo não fica gravado no lançamento:
// é calculado pela regra. Configuração na tabela public.tipos_receita (admin edita); sem a tabela, valem os padrões.

import { supabase } from '@/integrations/supabase/client';
import { competenciaDe, empresaDoContexto, grupoCanonico, mesmaEmpresa, valorLancamento } from './utils';
import { ehVinculoDeExtrato } from './conciliacao-extrato';
import { lancamentoCancelado } from './aprovacoes';
import { ehTransferenciaDoGrupo } from './transferencias-grupo';
import { abatimentosDoMes, ehPlanoForaDasReceitas, ehRetorno, type AbatimentoAplicado, type DepositoSemRetorno } from './abatimento-retorno';
import { noPeriodo, type PeriodoMes } from './periodo-mes';

export type RegraTipo = 'plano' | 'descricao_comeca' | 'descricao_contem' | 'conta_comeca';
export type TipoReceita = { id?: number; nome: string; ordem: number; regra_tipo: RegraTipo; regra_valores: string[] };

export const SEM_TIPO = 'Sem tipo';

export const ROTULOS_REGRA: Record<RegraTipo, string> = {
  plano: 'Plano de contas é',
  descricao_comeca: 'Descrição começa com',
  descricao_contem: 'Descrição contém',
  conta_comeca: 'Conta começa com',
};

export const TIPOS_PADRAO: TipoReceita[] = [
  { nome: 'Retorno', ordem: 1, regra_tipo: 'plano', regra_valores: ['Retorno'] },
  { nome: 'Cartão', ordem: 2, regra_tipo: 'plano', regra_valores: ['Cartão', 'Cartões de Credito'] },
  { nome: 'PIX', ordem: 3, regra_tipo: 'descricao_comeca', regra_valores: ['PIX'] },
  { nome: 'Depósitos', ordem: 4, regra_tipo: 'descricao_contem', regra_valores: ['DEP DINHEIRO', 'DEP CORBAN'] },
  { nome: 'Vendas online', ordem: 5, regra_tipo: 'conta_comeca', regra_valores: ['MERCADO PAGO', 'Vendas Online'] },
  { nome: 'Indique e ganhe', ordem: 6, regra_tipo: 'conta_comeca', regra_valores: ['Indique e ganhe'] },
  { nome: 'PagSeguro', ordem: 7, regra_tipo: 'conta_comeca', regra_valores: ['PagBank', 'PagSeguro'] },
];

const norm = (s?: string | null) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
/** "1.1.10 – Retorno" → "RETORNO" (vale o nome; o código é opcional). */
const nomePlano = (s?: string | null) => norm(String(s ?? '').replace(/^\s*[\d.]+\s*[–—-]?\s*/, ''));

/** A receita casa com a regra do tipo? */
export function casaComRegra(m: any, tipo: Pick<TipoReceita, 'regra_tipo' | 'regra_valores'>): boolean {
  const valores = (tipo.regra_valores ?? []).filter(v => String(v ?? '').trim());
  if (!valores.length) return false;
  switch (tipo.regra_tipo) {
    case 'plano': {
      const plano = nomePlano(m?.planoContas);
      return !!plano && valores.some(v => nomePlano(v) === plano || norm(v) === norm(m?.planoContas));
    }
    case 'descricao_comeca': { const d = norm(m?.item ?? m?.descricao); return valores.some(v => d.startsWith(norm(v))); }
    case 'descricao_contem': { const d = norm(m?.item ?? m?.descricao); return valores.some(v => d.includes(norm(v))); }
    case 'conta_comeca': { const c = norm(m?.banco); return !!c && valores.some(v => c.startsWith(norm(v))); }
    default: return false;
  }
}

export const ordenarTipos = (tipos: TipoReceita[]) => [...tipos].sort((a, b) => a.ordem - b.ordem || a.nome.localeCompare(b.nome, 'pt-BR'));

/** Tipo da receita: o primeiro (na ordem) cuja regra casar; senão "Sem tipo". */
export function tipoDaReceita(m: any, tipos: TipoReceita[]): string {
  return ordenarTipos(tipos).find(t => casaComRegra(m, t))?.nome ?? SEM_TIPO;
}

/** Entra no resumo: receita (crédito) que não é transferência entre contas do grupo (REPASSES) nem linha do extrato
 *  já vinculada a um lançamento. */
export function entraNoResumo(m: any): boolean {
  if (!m || ehVinculoDeExtrato(m) || m.status === 'rejeitado' || lancamentoCancelado(m)) return false; // rejeitada e cancelada não somam
  const cl = String(m?.classificacao ?? '').toUpperCase();
  return cl.includes('RECEITA') && !cl.includes('REPASSES') && !ehTransferenciaDoGrupo(m);
}

export const empresaDoLancamento = (m: any): string => {
  const e = m?.empresaNome || m?.empresa || empresaDoContexto(m?.filial, m?.banco);
  return (e && (grupoCanonico(e) ?? e)) || 'Sem empresa';
};

export type ModoResumo = 'caixa' | 'competencia';
export type LinhaDia = { data: string; foraDoMes?: 'proximo' | 'anterior'; valores: Record<string, number>; total: number };
export type LinhaEmpresa = { empresa: string; valores: Record<string, number>; total: number };
export type ResumoPorTipo = {
  colunas: string[]; // tipos na ordem + "Sem tipo" (só se houver)
  dias: LinhaDia[]; // só os dias com movimento, em ordem
  totais: Record<string, number>; total: number;
  empresas: LinhaEmpresa[];
  /** Retorno de cada dia e empresa ("AAAA-MM-DD|EMPRESA"): o abatimento do boleto só desconta de um Retorno existente. */
  retornoPorDiaEmpresa?: Record<string, number>;
};

const chaveDiaEmpresa = (dia: string, empresa: string) => `${dia}|${empresa}`;

const cent = (v: number) => Math.round(v * 100) / 100;
const valida = (d?: string | null) => (/^\d{4}-\d{2}-\d{2}/.test(String(d ?? '')) ? String(d).slice(0, 10) : '');

/** Data do dia da receita no modo: Caixa = data de pagamento (sem ela, fica fora); Competência = data de pagamento,
 *  senão vencimento, senão lançamento. */
export function diaDaReceita(m: any, modo: ModoResumo): string {
  if (modo === 'caixa') return valida(m?.dataPagamento);
  return valida(m?.dataPagamento) || valida(m?.dataVencimento) || valida(m?.dataLancamento);
}

/** Resumo do mês (AAAA-MM) por dia × tipo e por empresa × tipo. Caixa: pagamento dentro do mês. Competência: a
 *  competência é o mês; o dia pode ser de outro mês (marcado como "próximo mês"/"mês anterior"). `periodo` (De/Até
 *  dentro do mês): só os dias do período; sem ele, o mês inteiro. */
export function resumoPorTipo(movimentos: any[], tipos: TipoReceita[], mes: string, modo: ModoResumo, empresa = 'Todas', periodo?: PeriodoMes | null): ResumoPorTipo {
  const ordenados = ordenarTipos(tipos);
  const nomes = ordenados.map(t => t.nome);
  const porDia = new Map<string, Record<string, number>>();
  const porEmpresa = new Map<string, Record<string, number>>();
  const retornoPorDiaEmpresa: Record<string, number> = {};
  let temSemTipo = false;
  const vistos = new Set<string>();
  for (const m of movimentos ?? []) {
    if (!entraNoResumo(m)) continue;
    if (m?.id != null) { const k = String(m.id); if (vistos.has(k)) continue; vistos.add(k); }
    const emp = empresaDoLancamento(m);
    if (empresa && empresa !== 'Todas' && !mesmaEmpresa(emp, empresa)) continue;
    const dia = diaDaReceita(m, modo);
    if (!dia) continue;
    if (modo === 'caixa' ? dia.slice(0, 7) !== mes : competenciaDe(m) !== mes) continue;
    if (!noPeriodo(dia, periodo)) continue;
    const tipo = ordenados.find(t => casaComRegra(m, t))?.nome ?? SEM_TIPO;
    if (tipo === SEM_TIPO) temSemTipo = true;
    const v = valorLancamento(m);
    if (ehRetorno(tipo)) { const k = chaveDiaEmpresa(dia, emp); retornoPorDiaEmpresa[k] = cent((retornoPorDiaEmpresa[k] ?? 0) + v); }
    const d = porDia.get(dia) ?? {}; d[tipo] = (d[tipo] ?? 0) + v; porDia.set(dia, d);
    const e = porEmpresa.get(emp) ?? {}; e[tipo] = (e[tipo] ?? 0) + v; porEmpresa.set(emp, e);
  }
  const colunas = temSemTipo ? [...nomes, SEM_TIPO] : nomes;
  const linha = (vals: Record<string, number>) => {
    const valores: Record<string, number> = {};
    for (const c of colunas) if (vals[c] !== undefined) valores[c] = cent(vals[c]);
    return { valores, total: cent(Object.values(valores).reduce((s, v) => s + v, 0)) };
  };
  const dias: LinhaDia[] = [...porDia.keys()].sort().map(data => {
    const l = linha(porDia.get(data)!);
    const m = data.slice(0, 7);
    return { data, ...l, ...(m > mes ? { foraDoMes: 'proximo' as const } : m < mes ? { foraDoMes: 'anterior' as const } : {}) };
  });
  const empresas: LinhaEmpresa[] = [...porEmpresa.keys()].sort((a, b) => a.localeCompare(b, 'pt-BR')).map(e => ({ empresa: e, ...linha(porEmpresa.get(e)!) }));
  const totais: Record<string, number> = {};
  for (const c of colunas) totais[c] = cent(dias.reduce((s, d) => s + (d.valores[c] ?? 0), 0));
  return { colunas, dias, totais, total: cent(dias.reduce((s, d) => s + d.total, 0)), empresas, retornoPorDiaEmpresa };
}

/** Colunas que não aparecem nos quadros da aba "Resumo por tipo" (por dia e por empresa): "Sem tipo", "Depósitos" e
 *  "Outras Receitas" (como na Visão Geral). */
export const ehColunaOcultaNoResumoEmpresa = (coluna: string) => norm(coluna) === norm(SEM_TIPO) || ehPlanoForaDasReceitas(coluna);

/** Resumo por tipo só com as colunas visíveis (sem "Sem tipo", "Depósitos" e "Outras Receitas"), nos dois quadros da aba: por dia e por
 *  empresa. Total de cada linha e totais gerais somam só essas colunas (a soma da linha bate com a tela). Dia ou empresa
 *  sem valor nas colunas visíveis não aparece. Só exibição: os lançamentos e a regra de tipos não mudam. */
export function resumoVisivel(resumo: ResumoPorTipo, manter: { dias?: Set<string>; empresas?: Set<string> } = {}): ResumoPorTipo {
  const colunas = resumo.colunas.filter(c => !ehColunaOcultaNoResumoEmpresa(c));
  // `manter`: dias/empresas que ficam mesmo com tudo zerado (ex.: Retorno todo abatido, para mostrar o desconto).
  const visivel = (vals: Record<string, number>, sempre = false) => {
    const valores: Record<string, number> = {};
    for (const c of colunas) if (vals[c] !== undefined && (sempre || Math.abs(vals[c]) >= 0.005)) valores[c] = vals[c];
    return Object.keys(valores).length ? { valores, total: cent(Object.values(valores).reduce((s, v) => s + v, 0)) } : null;
  };
  const dias: LinhaDia[] = [];
  for (const d of resumo.dias) { const l = visivel(d.valores, !!manter.dias?.has(d.data)); if (l) dias.push({ ...d, ...l }); }
  const empresas: LinhaEmpresa[] = [];
  for (const e of resumo.empresas) { const l = visivel(e.valores, !!manter.empresas?.has(e.empresa)); if (l) empresas.push({ empresa: e.empresa, ...l }); }
  const totais: Record<string, number> = {};
  for (const c of colunas) totais[c] = cent(dias.reduce((s, d) => s + (d.valores[c] ?? 0), 0));
  return { colunas, dias, empresas, totais, total: cent(dias.reduce((s, d) => s + d.total, 0)) };
}

/** Quadro "Resumo por empresa" só com as colunas visíveis (totais pela soma das empresas). */
export function resumoEmpresasVisivel(resumo: ResumoPorTipo, manter: { dias?: Set<string>; empresas?: Set<string> } = {}): Pick<ResumoPorTipo, 'colunas' | 'empresas' | 'totais' | 'total'> {
  const { colunas, empresas } = resumoVisivel(resumo, manter);
  const totais: Record<string, number> = {};
  for (const c of colunas) totais[c] = cent(empresas.reduce((s, e) => s + (e.valores[c] ?? 0), 0));
  return { colunas, empresas, totais, total: cent(empresas.reduce((s, e) => s + e.total, 0)) };
}

/** Desconta do Retorno os abatimentos dos depósitos via boleto (distribuídos por abatimentosDoMes: dia do depósito ou
 *  próximo dia com Retorno da mesma empresa, até 5 dias) no dia em que foram descontados, nas linhas por dia e por
 *  empresa; recalcula os totais. Com período, só os descontos de dias do período. Nunca deixa o Retorno negativo.
 *  `semRetorno`: depósitos (do período) sem Retorno em 5 dias ou descontados depois do mês. Só visualização. */
export function abaterRetorno(resumo: ResumoPorTipo, abat: { aplicados: AbatimentoAplicado[]; semRetorno: DepositoSemRetorno[] }, _mes: string, empresa = 'Todas', periodo?: PeriodoMes | null):
  ResumoPorTipo & { abatido: number; semRetorno: DepositoSemRetorno[]; abatidosPorDia: Record<string, AbatimentoAplicado[]>; abatidosPorEmpresa: Record<string, AbatimentoAplicado[]> } {
  const daEmpresa = (e: string) => !empresa || empresa === 'Todas' || mesmaEmpresa(e, empresa);
  const semRetorno = (abat.semRetorno ?? []).filter(a => daEmpresa(a.empresa) && noPeriodo(a.dia, periodo));
  const retorno = resumo.colunas.find(c => ehRetorno(c)) ?? 'Retorno';
  const colunas = resumo.colunas;
  const soma = (vals: Record<string, number>) => cent(colunas.reduce((s, c) => s + (vals[c] ?? 0), 0));
  const dias = new Map(resumo.dias.map(d => [d.data, { ...d, valores: { ...d.valores } }]));
  const empresas = new Map(resumo.empresas.map(e => [e.empresa, { ...e, valores: { ...e.valores } }]));
  // Retorno de cada dia/empresa mostrado aqui (o desconto nunca passa dele).
  const disponivel = { ...(resumo.retornoPorDiaEmpresa ?? {}) };
  const abatidosPorDia: Record<string, AbatimentoAplicado[]> = {};
  const abatidosPorEmpresa: Record<string, AbatimentoAplicado[]> = {};
  let abatido = 0;
  for (const a of abat.aplicados ?? []) {
    if (!daEmpresa(a.empresa) || !noPeriodo(a.dia, periodo)) continue;
    const d = dias.get(a.dia); const e = empresas.get(a.empresa);
    const k = chaveDiaEmpresa(a.dia, a.empresa);
    const parte = cent(Math.min(a.valor, disponivel[k] ?? 0));
    if (!d || !e || parte <= 0) continue;
    disponivel[k] = cent((disponivel[k] ?? 0) - parte);
    d.valores[retorno] = cent((d.valores[retorno] ?? 0) - parte);
    e.valores[retorno] = cent((e.valores[retorno] ?? 0) - parte);
    const aplicado = { ...a, valor: parte };
    (abatidosPorDia[a.dia] ??= []).push(aplicado);
    (abatidosPorEmpresa[a.empresa] ??= []).push(aplicado);
    abatido = cent(abatido + parte);
  }
  const listaDias = [...dias.values()].map(d => ({ ...d, total: soma(d.valores) }));
  const listaEmpresas = [...empresas.values()].map(e => ({ ...e, total: soma(e.valores) }));
  const totais: Record<string, number> = {};
  for (const c of colunas) totais[c] = cent(listaDias.reduce((s, d) => s + (d.valores[c] ?? 0), 0));
  return { ...resumo, colunas, dias: listaDias, empresas: listaEmpresas, totais, total: cent(listaDias.reduce((s, d) => s + d.total, 0)), abatido, semRetorno, abatidosPorDia, abatidosPorEmpresa };
}

/** Receitas do mês como a aba Receitas calcula: Resumo por tipo com o Retorno abatido dos depósitos via boleto (mesma
 *  empresa e modo). Use resumoDasReceitas para o quadro visível (sem "Sem tipo", "Depósitos" e "Outras Receitas"). */
export function resumoReceitasCompleto(movimentos: any[], tipos: TipoReceita[], mes: string, modo: ModoResumo, empresa = 'Todas', periodo?: PeriodoMes | null, extras?: any[]) {
  return abaterRetorno(resumoPorTipo(movimentos, tipos, mes, modo, empresa, periodo), abatimentosDoMes(movimentos, { mes, modo, extras }), mes, empresa, periodo);
}

/** Fonte única do total de receitas da aba Receitas (quadro "Receitas por dia e tipo"): o Orçamento usa o mesmo. */
export function resumoDasReceitas(movimentos: any[], tipos: TipoReceita[], mes: string, modo: ModoResumo, empresa = 'Todas', periodo?: PeriodoMes | null, extras?: any[]): ResumoPorTipo {
  return resumoVisivel(resumoReceitasCompleto(movimentos, tipos, mes, modo, empresa, periodo, extras));
}

/** Todos os dias do mês (para mostrar "—" nos dias sem movimento) mais os dias de fora do mês que tiveram movimento. */
export function diasParaTabela(resumo: ResumoPorTipo, mes: string): LinhaDia[] {
  const [a, m] = mes.split('-').map(Number);
  if (!a || !m) return resumo.dias;
  const ultimo = new Date(a, m, 0).getDate();
  const porData = new Map(resumo.dias.map(d => [d.data, d]));
  const doMes: LinhaDia[] = Array.from({ length: ultimo }, (_, i) => {
    const data = `${mes}-${String(i + 1).padStart(2, '0')}`;
    return porData.get(data) ?? { data, valores: {}, total: 0 };
  });
  const antes = resumo.dias.filter(d => d.foraDoMes === 'anterior');
  const depois = resumo.dias.filter(d => d.foraDoMes === 'proximo');
  return [...antes, ...doMes, ...depois];
}

// ---------- Banco ----------

const tabelaAusente = (e: any) => !!e && (e.code === '42P01' || e.code === 'PGRST205' || /does not exist|could not find the table/i.test(String(e.message ?? '')));

// Cache dos tipos: Contas a Pagar, Receitas e o Fechamento leem a mesma tabela pequena a cada abertura. Leitura com
// sucesso vale por 5 minutos; gravar, reordenar ou excluir um tipo (nesta aba) descarta o valor guardado.
const VALIDADE_TIPOS_MS = 5 * 60 * 1000;
let cacheTipos: { em: number; p: Promise<{ tipos: TipoReceita[]; padrao: boolean }> } | null = null;
export function limparCacheTiposReceita() { cacheTipos = null; }

/** Carrega os tipos (ordem), com cache (ver acima). Sem a tabela: os padrões, com `padrao: true` (edição desativada);
 *  esse resultado (ou um erro) não fica guardado. */
export function carregarTiposReceita(): Promise<{ tipos: TipoReceita[]; padrao: boolean }> {
  if (cacheTipos && Date.now() - cacheTipos.em < VALIDADE_TIPOS_MS) return cacheTipos.p;
  const atual = { em: Date.now(), p: lerTiposReceita() };
  cacheTipos = atual;
  atual.p.then(r => { if (r.padrao && cacheTipos === atual) cacheTipos = null; });
  return atual.p;
}

async function lerTiposReceita(): Promise<{ tipos: TipoReceita[]; padrao: boolean }> {
  try {
    const { data, error } = await (supabase.from('tipos_receita' as any) as any).select('id, nome, ordem, regra_tipo, regra_valores').order('ordem');
    if (error) { if (!tabelaAusente(error)) console.warn('[tipos_receita]', error); return { tipos: TIPOS_PADRAO, padrao: true }; }
    const tipos = (data ?? []).map((t: any) => ({ id: t.id, nome: String(t.nome), ordem: Number(t.ordem) || 0, regra_tipo: t.regra_tipo, regra_valores: Array.isArray(t.regra_valores) ? t.regra_valores.map(String) : [] }));
    return tipos.length ? { tipos: ordenarTipos(tipos), padrao: false } : { tipos: TIPOS_PADRAO, padrao: false };
  } catch { return { tipos: TIPOS_PADRAO, padrao: true }; }
}

/** Grava (inclui ou altera) um tipo. Só administrador (RLS). */
export async function salvarTipoReceita(t: TipoReceita): Promise<void> {
  const nome = t.nome.trim();
  if (!nome) throw new Error('Informe o nome do tipo.');
  const valores = t.regra_valores.map(v => v.trim()).filter(Boolean);
  if (!valores.length) throw new Error('Informe ao menos um valor na regra.');
  const linha = { nome, ordem: t.ordem, regra_tipo: t.regra_tipo, regra_valores: valores, alterado_em: new Date().toISOString() };
  limparCacheTiposReceita();
  const q = supabase.from('tipos_receita' as any) as any;
  const { error } = t.id ? await q.update(linha).eq('id', t.id) : await q.insert(linha);
  limparCacheTiposReceita();
  if (error) throw new Error(error.code === '23505' ? `Já existe um tipo chamado "${nome}".` : error.message);
}

/** Reordena: grava a nova ordem (1..n) dos tipos. */
export async function reordenarTiposReceita(tipos: TipoReceita[]): Promise<void> {
  limparCacheTiposReceita();
  for (const [i, t] of tipos.entries()) {
    if (!t.id || t.ordem === i + 1) continue;
    const { error } = await (supabase.from('tipos_receita' as any) as any).update({ ordem: i + 1, alterado_em: new Date().toISOString() }).eq('id', t.id);
    if (error) throw new Error(error.message);
  }
}

/** Quantas receitas do conjunto caem neste tipo (com a configuração atual). Tipo em uso não pode ser excluído. */
export function usoDoTipo(nome: string, tipos: TipoReceita[], movimentos: any[]): number {
  return (movimentos ?? []).filter(m => entraNoResumo(m) && tipoDaReceita(m, tipos) === nome).length;
}

export async function excluirTipoReceita(t: TipoReceita, emUso: number): Promise<void> {
  if (emUso > 0) throw new Error(`O tipo "${t.nome}" está em uso em ${emUso} receita(s) e não pode ser excluído. Altere a regra ou renomeie.`);
  if (!t.id) return;
  limparCacheTiposReceita();
  const { error } = await (supabase.from('tipos_receita' as any) as any).delete().eq('id', t.id);
  if (error) throw new Error(error.message);
}

/** Receitas no banco que casam com a regra do tipo (sem olhar a precedência entre tipos). null = não deu para verificar. */
export async function contarUsoNoBanco(t: Pick<TipoReceita, 'regra_tipo' | 'regra_valores'>): Promise<number | null> {
  const valores = (t.regra_valores ?? []).map(v => String(v).trim().replace(/[",()*%_\\]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (!valores.length) return 0;
  const campo = t.regra_tipo === 'plano' ? 'dados->>planoContas' : t.regra_tipo === 'conta_comeca' ? 'dados->>banco' : 'dados->>item';
  const padrao = (v: string) => {
    if (t.regra_tipo === 'plano') return `*${v.replace(/^[\d.]+\s*[–—-]?\s*/, '')}`; // o nome do plano (com ou sem código)
    if (t.regra_tipo === 'descricao_contem') return `*${v}*`;
    return `${v}*`;
  };
  try {
    const { count, error } = await (supabase.from('movimentos') as any).select('id', { count: 'exact', head: true })
      .ilike('dados->>classificacao', '%RECEITA%')
      .or(valores.map(v => `${campo}.ilike."${padrao(v)}"`).join(','));
    return error ? null : (count ?? 0);
  } catch { return null; }
}
