// Abatimento do Retorno por depósitos via boleto — só na apuração e na visualização (nada é gravado).
//
// Regra: depósito com BOLETO = lançamento com plano "Depósitos", classificação RECEITAS e "BOLETO" na descrição
// (sem diferenciar maiúsculas/minúsculas), com data de pagamento. O valor dele é subtraído do Retorno da mesma empresa
// no dia do depósito; se não houver Retorno nesse dia (ou ele for menor), o que falta passa para o próximo dia com
// Retorno da mesma empresa, até ABATIMENTO_DIAS_MAX dias corridos depois (sábado, domingo e feriado pulam sozinhos: não
// têm Retorno). Abate em parte quando precisa; o Retorno nunca fica negativo. O que não acha Retorno fica para
// conferência. O depósito continua fora das receitas (não volta a somar em lugar nenhum).
//
// Uma única função distribui o abatimento (distribuirAbatimentos); Receitas (por dia e por empresa), Orçamento e Visão
// Geral (cards, gráficos e Resumo por dia) usam essa mesma função.

import { competenciaDe, empresaDoContexto, grupoCanonico, valorLancamento } from './utils';
import { ehVinculoDeExtrato } from './conciliacao-extrato';

export const OBS_RETORNO_ABATIDO = 'Retorno já abatido de depósitos via boleto';

const norm = (s?: string | null) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
/** "1.1.10 – Retorno" → "RETORNO" (vale o nome; o código é opcional). */
export const nomeDoPlano = (plano?: string | null) => norm(String(plano ?? '').replace(/^\s*[\d.]+\s*[–—-]?\s*/, ''));

/** Plano de receita "Depósitos" (com ou sem código: "Depósitos", "1.1.4 – Depósitos"). */
export const ehPlanoDepositos = (plano?: string | null) => nomeDoPlano(plano) === 'DEPOSITOS';
/** Plano / tipo "Outras Receitas" (com ou sem código). */
export const ehOutrasReceitas = (nome?: string | null) => nomeDoPlano(nome) === 'OUTRAS RECEITAS';
/** Planos que ficam fora dos totais de receitas da Visão Geral (e colunas ocultas na aba Receitas). */
export const ehPlanoForaDasReceitas = (plano?: string | null) => ehPlanoDepositos(plano) || ehOutrasReceitas(plano);
/** Plano / tipo "Retorno" (com ou sem código). */
export const ehRetorno = (nome?: string | null) => nomeDoPlano(nome) === 'RETORNO';

const dataValida = (d?: string | null) => (/^\d{4}-\d{2}-\d{2}/.test(String(d ?? '')) ? String(d).slice(0, 10) : '');

/** Depósito via boleto: plano Depósitos, classificação RECEITAS (não REPASSES), "BOLETO" na descrição, com pagamento.
 *  Linha do extrato já vinculada a um lançamento não conta (o lançamento é que conta; não abate duas vezes). */
export function ehDepositoBoleto(m: any): boolean {
  if (!m || ehVinculoDeExtrato(m) || !ehPlanoDepositos(m.planoContas)) return false;
  const cl = norm(m.classificacao);
  if (!cl.includes('RECEITA') || cl.startsWith('REPASSES')) return false;
  if (!norm(m.item ?? m.descricao).includes('BOLETO')) return false;
  return !!dataValida(m.dataPagamento);
}

const empresaDe = (m: any): string => {
  const e = m?.empresaNome || m?.empresa || empresaDoContexto(m?.filial, m?.banco);
  return (e && (grupoCanonico(e) ?? e)) || 'Sem empresa';
};

export type AbatimentoRetorno = {
  /** Data de pagamento do depósito (AAAA-MM-DD). */
  dia: string;
  /** Empresa (grupo canônico), a mesma regra de empresa do Resumo por tipo. */
  empresa: string;
  /** Conta do depósito (para os filtros por conta/empresa da Visão Geral). */
  banco: string; empresaNome: string; filial: string;
  /** Valor a subtrair do Retorno (soma dos depósitos com BOLETO do dia/empresa/conta). */
  valor: number;
  /** Competência do depósito (AAAA-MM): o desconto só vale num Retorno desta mesma competência. */
  competencia: string;
};

const cent = (v: number) => Math.round(v * 100) / 100;

/** Abatimento do Retorno por dia e empresa (e conta), a partir dos lançamentos. Mês: Caixa = mês da data de pagamento;
 *  Competência = competência do lançamento. Sem `mes`, todos. Sem duplicar lançamentos (mesmo id). */
export function abatimentosRetornoBoleto(movimentos: any[], opcoes: { mes?: string; modo?: 'caixa' | 'competencia' } = {}): AbatimentoRetorno[] {
  const porChave = new Map<string, AbatimentoRetorno>();
  const vistos = new Set<string>();
  for (const m of movimentos ?? []) {
    if (!ehDepositoBoleto(m)) continue;
    if (m.id != null) { const k = String(m.id); if (vistos.has(k)) continue; vistos.add(k); }
    const dia = dataValida(m.dataPagamento);
    if (opcoes.mes && (opcoes.modo === 'competencia' ? competenciaDe(m) : dia.slice(0, 7)) !== opcoes.mes) continue;
    const conta = { banco: m.banco ?? '', empresaNome: m.empresaNome || m.empresa || '', filial: m.filial ?? '' };
    const empresa = empresaDe(m);
    const competencia = competenciaDe(m);
    const chave = [dia, empresa, conta.banco, conta.empresaNome, conta.filial, competencia].join('\u0001');
    const a = porChave.get(chave) ?? { dia, empresa, ...conta, valor: 0, competencia };
    a.valor = cent(a.valor + valorLancamento(m));
    porChave.set(chave, a);
  }
  return [...porChave.values()].filter(a => Math.abs(a.valor) >= 0.005).sort((a, b) => a.dia.localeCompare(b.dia) || a.empresa.localeCompare(b.empresa, 'pt-BR'));
}

/** Total abatido (soma de todos os dias/empresas). */
export const totalAbatido = (abatimentos: AbatimentoRetorno[]) => cent((abatimentos ?? []).reduce((s, a) => s + a.valor, 0));

// ---------- Distribuição pelos dias com Retorno ----------

/** Até quantos dias corridos depois do depósito o abatimento procura Retorno. */
export const ABATIMENTO_DIAS_MAX = 5;

export type ContaRetorno = { banco: string; empresaNome: string; filial: string };
/** Retorno de um dia, empresa e conta (data de pagamento). */
export type RetornoDoDia = ContaRetorno & { dia: string; empresa: string; valor: number; /** Competência do Retorno (AAAA-MM). */ competencia: string };
/** Parte de um depósito descontada do Retorno de um dia (o dia do desconto, a conta do Retorno e o depósito de origem). */
export type AbatimentoAplicado = ContaRetorno & { dia: string; empresa: string; valor: number; deposito: AbatimentoRetorno };
/** Depósito (ou o que sobrou dele) que não foi descontado no período: sem Retorno em ABATIMENTO_DIAS_MAX dias, ou com
 *  desconto num dia depois do período (`seraAbatidoEm`). */
export type DepositoSemRetorno = AbatimentoRetorno & { restante: number; seraAbatidoEm?: string };

/** Retorno pago (receita, plano Retorno, com data de pagamento), fora as linhas do extrato já vinculadas. */
export function ehRetornoPago(m: any): boolean {
  if (!m || ehVinculoDeExtrato(m) || !ehRetorno(m.planoContas)) return false;
  const cl = norm(m.classificacao);
  return cl.includes('RECEITA') && !cl.startsWith('REPASSES') && !!dataValida(m.dataPagamento) && m.situacaoPagamento !== 'cancelada' && m.status !== 'rejeitado';
}

/** Retorno por dia, empresa e conta (sem duplicar lançamentos). */
export function retornosDoDia(movimentos: any[]): RetornoDoDia[] {
  const porChave = new Map<string, RetornoDoDia>();
  const vistos = new Set<string>();
  for (const m of movimentos ?? []) {
    if (!ehRetornoPago(m)) continue;
    if (m.id != null) { const k = String(m.id); if (vistos.has(k)) continue; vistos.add(k); }
    const dia = dataValida(m.dataPagamento);
    const conta = { banco: m.banco ?? '', empresaNome: m.empresaNome || m.empresa || '', filial: m.filial ?? '' };
    const empresa = empresaDe(m);
    const competencia = competenciaDe(m);
    const chave = [dia, empresa, conta.banco, conta.empresaNome, conta.filial, competencia].join('\u0001');
    const r = porChave.get(chave) ?? { dia, empresa, ...conta, valor: 0, competencia };
    r.valor = cent(r.valor + valorLancamento(m));
    porChave.set(chave, r);
  }
  return [...porChave.values()].filter(r => r.valor > 0.005);
}

const somarDias = (dia: string, n: number) => { const [a, m, d] = dia.split('-').map(Number); const x = new Date(a!, m! - 1, d! + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };

/** Distribui os depósitos (do mais antigo ao mais novo) pelo Retorno da mesma empresa e da MESMA COMPETÊNCIA do
 *  depósito: no dia do depósito e nos próximos ABATIMENTO_DIAS_MAX dias corridos (Retorno de outra competência no dia
 *  é pulado: vale o próximo da competência do depósito), parcial quando precisa, nunca deixando o Retorno negativo. */
export function distribuirAbatimentos(depositos: AbatimentoRetorno[], retornos: RetornoDoDia[], diasMax = ABATIMENTO_DIAS_MAX): { aplicados: AbatimentoAplicado[]; pendentes: { deposito: AbatimentoRetorno; restante: number }[] } {
  const disponivel = new Map<string, RetornoDoDia[]>(); // dia|empresa → Retorno de cada conta (o que ainda resta)
  for (const r of retornos) { const k = `${r.dia}|${r.empresa}`; const l = disponivel.get(k) ?? []; l.push({ ...r }); disponivel.set(k, l); }
  for (const l of disponivel.values()) l.sort((a, b) => b.valor - a.valor || a.banco.localeCompare(b.banco));
  const aplicados: AbatimentoAplicado[] = [];
  const pendentes: { deposito: AbatimentoRetorno; restante: number }[] = [];
  const ordem = [...depositos].sort((a, b) => a.dia.localeCompare(b.dia) || a.empresa.localeCompare(b.empresa, 'pt-BR') || a.banco.localeCompare(b.banco));
  for (const dep of ordem) {
    let resta = cent(dep.valor);
    for (let i = 0; i <= diasMax && resta > 0.005; i++) {
      const dia = somarDias(dep.dia, i);
      for (const r of disponivel.get(`${dia}|${dep.empresa}`) ?? []) {
        if (resta <= 0.005) break;
        if (r.valor <= 0.005) continue;
        if (r.competencia && dep.competencia && r.competencia !== dep.competencia) continue;
        const parte = cent(Math.min(r.valor, resta));
        r.valor = cent(r.valor - parte); resta = cent(resta - parte);
        aplicados.push({ dia, empresa: dep.empresa, banco: r.banco, empresaNome: r.empresaNome, filial: r.filial, valor: parte, deposito: dep });
      }
    }
    if (resta > 0.005) pendentes.push({ deposito: dep, restante: resta });
  }
  return { aplicados, pendentes };
}

/** Abatimento visto de um mês: todos os descontos (para cada tela pegar os dias que mostra) e os depósitos do mês que
 *  ficam para conferência. `extras`: Retorno e depósitos das bordas do mês (dias antes e depois), para que depósitos do
 *  fim do mês anterior descontem neste mês e para saber quando um depósito do fim deste mês será descontado. */
export function abatimentosDoMes(movimentos: any[], opcoes: { mes: string; modo?: 'caixa' | 'competencia'; extras?: any[] }): { aplicados: AbatimentoAplicado[]; semRetorno: DepositoSemRetorno[] } {
  const vistos = new Set<string>();
  const todos = [...(movimentos ?? []), ...(opcoes.extras ?? [])].filter(m => { if (m?.id == null) return true; const k = String(m.id); if (vistos.has(k)) return false; vistos.add(k); return true; });
  const { aplicados, pendentes } = distribuirAbatimentos(abatimentosRetornoBoleto(todos), retornosDoDia(todos));
  const chave = (a: AbatimentoRetorno) => [a.dia, a.empresa, a.banco, a.empresaNome, a.filial, a.competencia].join('\u0001');
  const doMes = new Set(abatimentosRetornoBoleto(movimentos ?? [], { mes: opcoes.mes, modo: opcoes.modo }).map(chave));
  const semRetorno: DepositoSemRetorno[] = [];
  for (const p of pendentes) if (doMes.has(chave(p.deposito))) semRetorno.push({ ...p.deposito, restante: p.restante });
  // Descontado num dia depois do mês: fica na conferência deste mês com "será abatido em".
  for (const a of aplicados) if (doMes.has(chave(a.deposito)) && a.dia.slice(0, 7) > opcoes.mes) semRetorno.push({ ...a.deposito, restante: a.valor, seraAbatidoEm: a.dia });
  semRetorno.sort((x, y) => x.dia.localeCompare(y.dia) || x.empresa.localeCompare(y.empresa, 'pt-BR'));
  return { aplicados, semRetorno };
}
