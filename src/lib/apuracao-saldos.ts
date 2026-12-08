// Apuração de Saldos (planilha "SALDOS GRUPO IBL"), por empresa e mês M:
//   ENTRADAS: saldo final de cada conta bancária (informado; sem ele, o calculado = "Acum." do último dia no Calendário),
//             caixa Dinheiro (saldo manual), retornos e outras receitas de competência M pagos em M+1 ou depois (pela
//             competência gravada; cada um conta uma vez), receitas do Novo lançamento de competência M não conciliadas
//             (e não pagas depois de M, que já entram acima) e linhas manuais da própria tela. Nada que já esteja no saldo
//             final é somado de novo (pago ou conciliado dentro de M).
//   SAÍDAS:   despesas e retiradas de competência M pagas em M+1 ou depois (com a lista de data de pagamento e
//             descrição), saídas conciliadas direto no extrato (sem vínculo e sem despesa por trás: classificadas na
//             própria linha do extrato, agrupadas pela classificação junto com as despesas) e linhas manuais. Pagas dentro
//             de M ficam de fora (já estão no saldo). Linha de extrato de retirada não entra aqui (segue como antes).
//   INFORMATIVOS (fora dos totais): retiradas a executar e saldos pendentes das fichas dos sócios (bloco do grupo).
//   Saldo do mês = saldo final das contas bancárias (informado ou calculado) + caixa Dinheiro.
//   Contas Indique e Ganhe, PagBank e Vendas Online ficam fora da apuração. Só lê os lançamentos; grava apenas as
//   linhas manuais (apuracao_saldos_manuais) e o fechamento (apuracao_saldos_fechamentos).
import type { ContaBancaria, Movimento } from './types';
import { supabase } from '@/integrations/supabase/client';
import { competenciaDoLancamento, normalizarCompetencia } from './competencia';
import { ehLiquidacaoCobranca } from './extrato-corte';
import { quadroDoMes, retiradaEhDoSocio, type AjusteMes, type FechamentoFicha, type Ficha, type LancamentoFicha, type SaldoInicialMes } from './fichas';
import { ehRetirada, socioDoPlano } from './retiradas';
import { ehTransferenciaDoGrupo } from './transferencias-grupo';
import { ehCaixaDinheiro } from './pagamento';
import { contaDeTodasEmpresas, empresaDoContexto, ehReceita, grupoCanonico, mesmaConta, mesmaEmpresa, sentidoDoLancamento, valorLancamento } from './utils';
import { foraDosTotais } from './aprovacoes';
import { ehLancamentoManualDoApp } from './conciliacao-extrato';

const normalizarTexto = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const cent = (v: number) => Math.round((Number(v) || 0) * 100) / 100;
const soma = (xs: { valor: number }[]) => cent(xs.reduce((t, x) => t + x.valor, 0));
const temPagamento = (m: Partial<Movimento>) => Boolean(String(m.dataPagamento ?? '').trim());

/** Mês anterior (AAAA-MM). */
export function mesAnterior(mes: string): string {
  const [a, m] = normalizarCompetencia(mes).split('-').map(Number);
  const d = new Date(a, m - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
/** Próximo mês (AAAA-MM). */
export function mesSeguinte(mes: string): string {
  const [a, m] = normalizarCompetencia(mes).split('-').map(Number);
  const d = new Date(a, m, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export type GrupoLinha =
  | 'saldo_final' | 'caixa' | 'retorno' | 'receitas_mes_seguinte' | 'receitas_manuais' | 'entrada_manual'
  | 'pagas_mes_seguinte' | 'retiradas_pagas' | 'saida_manual'
  | 'retiradas_a_executar' | 'fichas_pendentes';
export const ROTULO_GRUPO: Record<GrupoLinha, string> = {
  saldo_final: 'Saldo final das contas', caixa: 'Caixa dinheiro', retorno: 'Retorno (competência do mês, pago no mês seguinte)',
  receitas_mes_seguinte: 'Receitas de competência do mês pagas no mês seguinte', receitas_manuais: 'Receitas lançadas manualmente (não conciliadas)',
  entrada_manual: 'Outras entradas',
  pagas_mes_seguinte: 'Saídas de competência do mês pagas no mês seguinte', retiradas_pagas: 'Retiradas pagas no mês seguinte', saida_manual: 'Outras saídas',
  retiradas_a_executar: 'Retiradas a executar (informativo)', fichas_pendentes: 'Saldos de sócios pendentes (informativo)',
};
/** Lançamento por trás de uma linha (lista ao clicar): data de pagamento e descrição. */
export type ItemApuracao = { id: string; dataPagamento: string; descricao: string; valor: number };
export type LinhaApuracao = { chave: string; grupo: GrupoLinha; descricao: string; valor: number; manual?: boolean; quantidade?: number; detalhe?: string; itens?: ItemApuracao[]; calculando?: boolean };
/** `informativos`: linhas mostradas fora dos totais (retiradas a executar, fichas dos sócios). `saldo`: saldo do mês. */
/** `calculando`: algum saldo final ainda sem valor (conta sem informado e o resumo do mês ainda não chegou): Saldo do mês e
 *  Total de entradas ficam incompletos até ele chegar (a tela mostra "calculando…"). */
export type ApuracaoEmpresa = { empresa: string; entradas: LinhaApuracao[]; saidas: LinhaApuracao[]; totalEntradas: number; totalSaidas: number; saldo: number; informativos?: LinhaApuracao[]; calculando?: boolean };
export type Apuracao = { mes: string; empresas: ApuracaoEmpresa[]; grupo: ApuracaoEmpresa; total: number };

/** Empresa do bloco "fichas dos sócios" (não pertence a uma empresa). */
export const EMPRESA_GRUPO = 'GRUPO (fichas dos sócios)';

/** Linha manual gravada (caixa Dinheiro com chave caixa:<id da conta>, ou linha livre com chave livre:<id>). */
export type LinhaManual = { empresa: string; competencia: string; tipo: 'entrada' | 'saida'; chave: string; descricao: string; valor: number };

/** Lista de empresas do app (nome do grupo quando conhecido), sem repetir, em ordem alfabética. */
export function empresasDoApp(empresas: { nome: string }[] | null | undefined): string[] {
  return [...new Set((empresas ?? []).map(e => grupoCanonico(e.nome) ?? e.nome).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

const empresaDoMovimento = (m: Partial<Movimento> & { empresa?: string }) => m.empresaNome || m.empresa || empresaDoContexto(m.filial, m.banco);
export const empresaDaConta = (c: ContaBancaria) => c.empresaNome || empresaDoContexto(c.filial, c.nome);
const daEmpresa = (empresas: string[], nome?: string) => (nome ? empresas.find(e => mesmaEmpresa(nome, e)) : undefined);

/** Contas fora da apuração (nesta etapa): contas inativas, caixas/fichas e Indique e Ganhe, PagBank e Vendas Online.
 * A opção "Entra na conciliação" não altera a apuração: o saldo manual do caixa Dinheiro e os saldos das contas
 * continuam disponíveis nesta tela. */
const FORA_DA_APURACAO = ['INDIQUE E GANHE', 'PAGBANK', 'VENDAS ONLINE'];
/** Conta bancária da apuração: tudo o que não é caixa, ficha, inativa ou uma das contas fora da apuração. */
export function contaDaApuracao(c: ContaBancaria): boolean {
  if (c.tipo === 'caixa' || c.tipo === 'ficha' || c.ativa === false) return false;
  const n = normalizarTexto(c.nome);
  return !n.includes('DINHEIRO') && !n.includes('FICHA SOCIO') && !FORA_DA_APURACAO.some(f => n.includes(f));
}


/** Retorno: linha de extrato "LIQUIDACAO DE COBRANCA VALOR DISPONIVEL" de competência do mês (com data no mês ou em
 *  outro mês: vale a competência). */
export function ehRetorno(m: Partial<Movimento>, mes: string): boolean {
  if (m.origem !== 'extrato') return false;
  const texto = normalizarTexto(m.item);
  if (!ehLiquidacaoCobranca(m.item) || !/VALOR DISPONIVEL/.test(texto)) return false;
  return competenciaDoLancamento(m) === normalizarCompetencia(mes);
}

/** Despesa de Contas a Pagar (sem receitas, transferências do grupo, retiradas e linhas de extrato). */
function ehDespesaDeContasAPagar(m: Partial<Movimento>) {
  return m.origem !== 'extrato' && !(m as any).vinculadoA && !ehReceita(m as Movimento) && !ehTransferenciaDoGrupo(m) && !ehRetirada(m);
}

/** Saída conciliada direto no extrato, sem vínculo (linha de extrato com status conciliado, não vinculada a uma despesa e
 *  com valor): é uma saída da competência que não está em Contas a Pagar. Fora: receitas, transferências do grupo,
 *  retiradas (seguem na própria lista) e liquidações de cobrança. Não checa a competência nem o pagamento (feito por quem chama). */
export function ehSaidaDeExtratoSemVinculo(m: Partial<Movimento>): boolean {
  return m.origem === 'extrato' && !(m as any).vinculadoA && m.status === 'conciliado' && Math.abs(valorLancamento(m as Movimento)) > 0.004
    && sentidoDoLancamento(m as Movimento) === 'saida' && !ehReceita(m as Movimento) && !ehTransferenciaDoGrupo(m)
    && !ehRetirada(m) && !ehLiquidacaoCobranca(m.item);
}

/** Soma por chave (descrição), mantendo a ordem alfabética. */
function agrupar(grupo: GrupoLinha, itens: { descricao: string; valor: number; item?: ItemApuracao }[], prefixo: string): LinhaApuracao[] {
  const mapa = new Map<string, { valor: number; quantidade: number; itens: ItemApuracao[] }>();
  for (const i of itens) {
    const a = mapa.get(i.descricao) ?? { valor: 0, quantidade: 0, itens: [] };
    a.valor += i.valor; a.quantidade++; if (i.item) a.itens.push(i.item);
    mapa.set(i.descricao, a);
  }
  return [...mapa.entries()].sort(([a], [b]) => a.localeCompare(b, 'pt-BR'))
    .map(([descricao, a]) => ({ chave: `${prefixo}:${descricao}`, grupo, descricao, valor: cent(a.valor), quantidade: a.quantidade,
      ...(a.itens.length ? { itens: a.itens.sort((x, y) => x.dataPagamento.localeCompare(y.dataPagamento) || x.descricao.localeCompare(y.descricao, 'pt-BR')) } : {}) }));
}
const itemDe = (m: Partial<Movimento>): ItemApuracao => ({ id: String(m.id ?? ''), dataPagamento: String(m.dataPagamento ?? '').slice(0, 10), descricao: String(m.item || m.planoContas || ''), valor: cent(valorLancamento(m as Movimento)) });

export type EntradaApuracao = {
  mes: string;
  empresas: string[];
  bancos: ContaBancaria[];
  /** Saldo do caixa Dinheiro (empresa + caixa), da tabela apuracao_saldos_contas. Com esta função, o registro antigo
   *  (apuracao_saldos_manuais, chave caixa:<id>) não é usado para o Dinheiro e a linha não é editável aqui. */
  caixaDe?: (empresa: string, conta: string) => number | null | undefined;
  /** Saldo final da conta bancária no mês: o informado (gravado) ou, sem ele, o calculado ("Acum." do último dia no
   *  Calendário). null = ainda carregando (vale 0, com o aviso na linha). */
  saldoFinalDe?: (empresa: string, conta: ContaBancaria) => { valor: number | null; informado: boolean };
  /** Lançamentos de competência M (pagos em qualquer mês e em aberto; inclui as linhas de extrato). */
  movimentosDaCompetencia: Partial<Movimento>[];
  /** Todas as retiradas (buscarRetiradas). */
  retiradas: Partial<Movimento>[];
  fichas?: { fichas: Ficha[]; lancamentos: LancamentoFicha[]; ajustes: AjusteMes[]; fechamentos: FechamentoFicha[]; saldosIniciais: SaldoInicialMes[] };
  manuais: LinhaManual[];
};

/** Calcula a apuração do mês pela competência (nada é gravado). */
export function apurarMes(e: EntradaApuracao): Apuracao {
  const mes = normalizarCompetencia(e.mes);
  const manuaisDe = (empresa: string, tipo: 'entrada' | 'saida') => e.manuais.filter(l => l.empresa === empresa && normalizarCompetencia(l.competencia) === mes && l.tipo === tipo);
  // Canceladas (pagas ou não) ficam fora de todos os totais da apuração.
  const daCompetencia = (e.movimentosDaCompetencia ?? []).filter(m => m && competenciaDoLancamento(m) === mes && !foraDosTotais(m));

  const pagoDepoisDeM = (m: Partial<Movimento>) => temPagamento(m) && String(m.dataPagamento).slice(0, 7) > mes;
  // Códigos de conciliação de lançamentos que não são do extrato, na competência: a linha do extrato com o mesmo código já
  // é contada por esse lançamento, então não entra de novo nas saídas.
  const codigosDeLancamento = new Set(daCompetencia.filter(m => m.origem !== 'extrato' && m.conciliadoCom).map(m => String(m.conciliadoCom)));

  const porEmpresa = (empresa: string): ApuracaoEmpresa => {
    const entradas: LinhaApuracao[] = [];
    const daEmp = daCompetencia.filter(m => daEmpresa([empresa], empresaDoMovimento(m)));
    // Saldo final de cada conta bancária (informado ou calculado). Base do saldo do mês.
    for (const c of e.bancos.filter(c => contaDaApuracao(c) && !contaDeTodasEmpresas(c) && daEmpresa([empresa], empresaDaConta(c)))
      .sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR', { numeric: true }))) {
      const sf = e.saldoFinalDe?.(empresa, c) ?? { valor: null, informado: false };
      entradas.push({ chave: `saldo:${c.id}`, grupo: 'saldo_final', descricao: c.nome, valor: cent(sf.valor ?? 0),
        detalhe: sf.valor === null ? 'calculando…' : sf.informado ? 'informado' : 'calculado (Acum. do Calendário)', ...(sf.valor === null ? { calculando: true } : {}) });
    }
    // Caixas Dinheiro (saldo manual; sem valor = 0).
    const manuaisEntrada = manuaisDe(empresa, 'entrada');
    for (const c of e.bancos.filter(c => ehCaixaDinheiro(c) && c.ativa !== false && (contaDeTodasEmpresas(c) || daEmpresa([empresa], c.empresaNome)))) {
      if (e.caixaDe) {
        entradas.push({ chave: `caixa:${c.id}`, grupo: 'caixa', descricao: c.nome, valor: cent(e.caixaDe(empresa, c.nome) ?? 0), detalhe: 'saldo informado no bloco de saldos' });
        continue;
      }
      const gravada = manuaisEntrada.find(l => l.chave === `caixa:${c.id}`);
      entradas.push({ chave: `caixa:${c.id}`, grupo: 'caixa', descricao: c.nome, valor: cent(gravada?.valor ?? 0), manual: true });
    }
    const saldoDoMes = soma(entradas); // contas bancárias + Dinheiro
    // Receitas de competência M pagas em M+1 ou depois (pela competência gravada): retornos à parte; cada uma uma vez.
    const receitas = daEmp.filter(m => ehReceita(m as Movimento) && !ehTransferenciaDoGrupo(m) && !(m as any).vinculadoA);
    const contadas = new Set<string>();
    const marcar = (l: Partial<Movimento>[]) => { for (const m of l) contadas.add(String(m.id)); return l; };
    entradas.push(...agrupar('retorno', marcar(receitas.filter(m => ehRetorno(m, mes) && pagoDepoisDeM(m)))
      .map(m => ({ descricao: m.banco || 'Sem conta', valor: valorLancamento(m), item: itemDe(m) })), 'retorno'));
    entradas.push(...agrupar('receitas_mes_seguinte', marcar(receitas.filter(m => !contadas.has(String(m.id)) && pagoDepoisDeM(m)))
      .map(m => ({ descricao: m.planoContas || m.classificacao || 'Sem plano', valor: valorLancamento(m), item: itemDe(m) })), 'receitas-seguinte'));
    // Receitas do Novo lançamento, competência M, não conciliadas (não estão no saldo final conciliado).
    entradas.push(...agrupar('receitas_manuais', receitas.filter(m => !contadas.has(String(m.id)) && ehLancamentoManualDoApp(m) && m.status !== 'conciliado' && !(m as any).conciliadoCom)
      .map(m => ({ descricao: m.planoContas || m.classificacao || 'Sem plano', valor: valorLancamento(m), item: itemDe(m) })), 'receitas-manuais'));
    for (const l of manuaisEntrada.filter(l => l.chave.startsWith('livre:'))) entradas.push({ chave: l.chave, grupo: 'entrada_manual', descricao: l.descricao, valor: cent(l.valor), manual: true });

    const saidas: LinhaApuracao[] = [];
    const despesas = daEmp.filter(m => ehDespesaDeContasAPagar(m));
    // Saídas conciliadas direto no extrato (sem despesa por trás). Com código de conciliação que já tem lançamento na
    // competência, não entram (a despesa já conta).
    const saidasDoExtrato = daEmp.filter(m => ehSaidaDeExtratoSemVinculo(m) && !(m.conciliadoCom && codigosDeLancamento.has(String(m.conciliadoCom))));
    // Competência M paga em M+1 ou depois: entra no mês da competência, com a lista (data de pagamento e descrição).
    // Paga dentro de M não entra (já está no saldo final).
    saidas.push(...agrupar('pagas_mes_seguinte', [...despesas, ...saidasDoExtrato].filter(pagoDepoisDeM)
      .map(m => ({ descricao: m.classificacao || 'Sem classificação', valor: valorLancamento(m), item: itemDe(m) })), 'pagas-seguinte'));
    const retiradas = e.retiradas.filter(m => ehRetirada(m) && !(m as any).vinculadoA && !foraDosTotais(m) && competenciaDoLancamento(m) === mes && daEmpresa([empresa], empresaDoMovimento(m)));
    saidas.push(...agrupar('retiradas_pagas', retiradas.filter(pagoDepoisDeM)
      .map(m => ({ descricao: socioDoPlano(m.planoContas || m.classificacao), valor: valorLancamento(m), item: itemDe(m) })), 'retiradas'));
    for (const l of manuaisDe(empresa, 'saida')) saidas.push({ chave: l.chave, grupo: 'saida_manual', descricao: l.descricao, valor: cent(l.valor), manual: true });
    // Informativo (fora dos totais): retiradas a executar.
    const informativos = agrupar('retiradas_a_executar', retiradas.filter(m => !temPagamento(m))
      .map(m => ({ descricao: socioDoPlano(m.planoContas || m.classificacao), valor: valorLancamento(m), item: itemDe(m) })), 'a-executar');

    const totalEntradas = soma(entradas); const totalSaidas = soma(saidas);
    const calculando = entradas.some(l => l.calculando);
    return { empresa, entradas, saidas, totalEntradas, totalSaidas, saldo: saldoDoMes, informativos, ...(calculando ? { calculando } : {}) };
  };

  const empresas = e.empresas.map(porEmpresa);

  // Fichas dos sócios (informativo, fora dos totais): saldo no fim de M (o gravado, se o mês foi fechado) menos as
  // retiradas a executar da competência M; só o que sobra positivo.
  const informativosGrupo: LinhaApuracao[] = [];
  if (e.fichas) {
    const quadro = quadroDoMes(e.fichas.fichas, e.fichas.lancamentos, e.fichas.ajustes, e.retiradas as Movimento[], mes, e.fichas.fechamentos, e.fichas.saldosIniciais);
    for (const l of quadro) {
      if (!l.ficha.ativa) continue;
      const aExecutar = e.retiradas.filter(m => ehRetirada(m) && !(m as any).vinculadoA && !foraDosTotais(m) && !temPagamento(m) && competenciaDoLancamento(m) === mes && retiradaEhDoSocio(m, l.ficha.nome))
        .reduce((t, m) => t + valorLancamento(m), 0);
      const pendente = cent(l.saldoMes - aExecutar);
      if (pendente > 0.004) informativosGrupo.push({ chave: `ficha:${l.ficha.id}`, grupo: 'fichas_pendentes', descricao: l.ficha.nome, valor: pendente, detalhe: `saldo da ficha em ${mes}: ${l.saldoMes}` });
    }
  }
  const saidasGrupo: LinhaApuracao[] = manuaisDe(EMPRESA_GRUPO, 'saida').map(l => ({ chave: l.chave, grupo: 'saida_manual' as const, descricao: l.descricao, valor: cent(l.valor), manual: true }));
  const entradasGrupo: LinhaApuracao[] = manuaisDe(EMPRESA_GRUPO, 'entrada').map(l => ({ chave: l.chave, grupo: 'entrada_manual' as const, descricao: l.descricao, valor: cent(l.valor), manual: true }));
  const tEG = soma(entradasGrupo); const tSG = soma(saidasGrupo);
  const grupo: ApuracaoEmpresa = { empresa: EMPRESA_GRUPO, entradas: entradasGrupo, saidas: saidasGrupo, totalEntradas: tEG, totalSaidas: tSG, saldo: cent(tEG - tSG), informativos: informativosGrupo };

  return { mes, empresas, grupo, total: cent(empresas.reduce((t, x) => t + x.saldo, 0) + grupo.saldo) };
}

// ---------- Pendência de conciliação ----------
export type PendenciaConta = { conta: string; ultimaData: string; dias: { data: string; quantidade: number }[] };
/** Dias com lançamento de extrato (origem = extrato) sem status conciliado, até a última data importada do extrato da
 *  conta. Dia sem movimento de extrato não gera aviso. Uma entrada por conta com pendência (contas em ordem). */
export function pendenciasDeConciliacao(movimentos: Partial<Movimento>[], contas: Pick<ContaBancaria, 'nome'>[]): PendenciaConta[] {
  const out: PendenciaConta[] = [];
  for (const c of contas) {
    const extrato = (movimentos ?? []).filter(m => m && m.origem === 'extrato' && mesmaConta(m.banco, c.nome));
    const datas = extrato.map(m => String(m.dataPagamento || m.dataLancamento || '').slice(0, 10)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d));
    if (!datas.length) continue;
    const ultimaData = datas.sort().at(-1)!;
    const porDia = new Map<string, number>();
    for (const m of extrato) {
      const d = String(m.dataPagamento || m.dataLancamento || '').slice(0, 10);
      if (!d || d > ultimaData || m.status === 'conciliado' || m.status === 'rejeitado' || (m as any).vinculadoA) continue; // rejeitada não fica pendente
      porDia.set(d, (porDia.get(d) ?? 0) + 1);
    }
    if (porDia.size) out.push({ conta: c.nome, ultimaData, dias: [...porDia.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([data, quantidade]) => ({ data, quantidade })) });
  }
  return out;
}

// ---------- Fechamento (apuracao_saldos_fechamentos) ----------
export type FechamentoApuracao = { empresa: string; competencia: string; entradas: LinhaApuracao[]; saidas: LinhaApuracao[]; totalEntradas: number; totalSaidas: number; total: number; fechadoEm: string; fechadoPor: string | null };

/** Mês fechado: troca o cálculo pelo que foi gravado (por empresa). Empresas sem fechamento continuam calculadas. */
export function aplicarFechamentos(a: Apuracao, fechamentos: FechamentoApuracao[]): Apuracao & { fechados: Record<string, FechamentoApuracao> } {
  const doMes = fechamentos.filter(f => normalizarCompetencia(f.competencia) === a.mes);
  const fechados: Record<string, FechamentoApuracao> = {};
  const trocar = (x: ApuracaoEmpresa): ApuracaoEmpresa => {
    const f = doMes.find(f => f.empresa === x.empresa);
    if (!f) return x;
    fechados[x.empresa] = f;
    return { empresa: x.empresa, entradas: f.entradas, saidas: f.saidas, totalEntradas: f.totalEntradas, totalSaidas: f.totalSaidas, saldo: f.total, informativos: x.informativos };
  };
  const empresas = a.empresas.map(trocar);
  const grupo = trocar(a.grupo);
  return { mes: a.mes, empresas, grupo, total: cent(empresas.reduce((t, x) => t + x.saldo, 0) + grupo.saldo), fechados };
}

/** Linhas a gravar no fechamento (uma por empresa + o bloco do grupo). */
export function registrosDoFechamento(a: Apuracao, autorId: string | null, agora = new Date()) {
  const quando = agora.toISOString();
  return [...a.empresas, a.grupo].map(x => ({
    empresa: x.empresa, competencia: a.mes, linhas: { entradas: x.entradas, saidas: x.saidas },
    total_entradas: x.totalEntradas, total_saidas: x.totalSaidas, total: x.saldo, fechado_em: quando, ...(autorId ? { fechado_por: autorId } : {}),
  }));
}

// ---------- Exportação (.xlsx) ----------
/** "Resultado do mês": Total entradas − Total saídas, como a linha SALDO da planilha de fechamento. Não muda nenhum
 *  total nem o campo `saldo` (saldo final das contas + caixa Dinheiro, que continua no fechamento gravado). */
export const resultadoDoMes = (x: Pick<ApuracaoEmpresa, 'totalEntradas' | 'totalSaidas'>) =>
  Math.round(((Number(x.totalEntradas) || 0) - (Number(x.totalSaidas) || 0)) * 100) / 100;

/** Total do grupo (linha final do Resumo e da planilha): soma das empresas (sem o bloco das fichas dos sócios). */
export function totalDoGrupo(empresas: Pick<ApuracaoEmpresa, 'totalEntradas' | 'totalSaidas' | 'calculando'>[]) {
  const c = (v: number) => Math.round(v * 100) / 100;
  const totalEntradas = c(empresas.reduce((t, x) => t + (Number(x.totalEntradas) || 0), 0));
  const totalSaidas = c(empresas.reduce((t, x) => t + (Number(x.totalSaidas) || 0), 0));
  return { totalEntradas, totalSaidas, resultado: resultadoDoMes({ totalEntradas, totalSaidas }), calculando: empresas.some(x => x.calculando) };
}

/** Layout da planilha: para cada empresa, ENTRADA (descrição | valor) ao lado de SAIDA (descrição | valor), total de
 *  cada lado e o resultado do mês; no fim, o total do grupo (entradas, saídas e resultado das empresas). */
export function linhasDaPlanilha(a: Apuracao): (string | number)[][] {
  const [ano, mm] = a.mes.split('-');
  const out: (string | number)[][] = [[`SALDOS GRUPO · ${mm}/${ano}`]];
  for (const x of [...a.empresas, a.grupo]) {
    if (x.empresa === EMPRESA_GRUPO && !x.entradas.length && !x.saidas.length) continue;
    out.push([], [x.empresa], ['ENTRADA', '', '', 'SAIDA', '']);
    const n = Math.max(x.entradas.length, x.saidas.length);
    for (let i = 0; i < n; i++) {
      const en = x.entradas[i]; const sa = x.saidas[i];
      out.push([en ? `${ROTULO_GRUPO[en.grupo]} · ${en.descricao}` : '', en ? en.valor : '', '', sa ? `${ROTULO_GRUPO[sa.grupo]} · ${sa.descricao}` : '', sa ? sa.valor : '']);
    }
    out.push(['TOTAL ENTRADA', x.totalEntradas, '', 'TOTAL SAIDA', x.totalSaidas], ['RESULTADO DO MÊS', resultadoDoMes(x)]);
    for (const l of x.informativos ?? []) out.push([`INFORMATIVO · ${ROTULO_GRUPO[l.grupo]} · ${l.descricao}`, l.valor]);
  }
  const t = totalDoGrupo(a.empresas);
  out.push([], ['TOTAL DO GRUPO · ENTRADA', t.totalEntradas, '', 'TOTAL DO GRUPO · SAIDA', t.totalSaidas], ['TOTAL DO GRUPO · RESULTADO DO MÊS', t.resultado]);
  return out;
}

// ---------- Banco ----------
const tabela = (nome: string) => (supabase.from(nome as any) as any);
export const MSG_APURACAO_SEM_TABELA = 'A Apuração de Saldos ainda não pode gravar: as tabelas apuracao_saldos_manuais / apuracao_saldos_fechamentos não existem no banco (migração 20261121090000 pendente).';
const tabelaAusente = (error: any) => error?.code === '42P01' || error?.code === 'PGRST205' || /does not exist|Could not find the table/i.test(error?.message ?? '');

export async function carregarManuais(mes: string): Promise<{ linhas: LinhaManual[]; disponivel: boolean }> {
  try {
    const { data, error } = await tabela('apuracao_saldos_manuais').select('*').eq('competencia', normalizarCompetencia(mes));
    if (error) return { linhas: [], disponivel: false };
    return { disponivel: true, linhas: (data ?? []).map((r: any) => ({ empresa: r.empresa, competencia: r.competencia, tipo: r.tipo, chave: r.chave, descricao: r.descricao ?? '', valor: Number(r.valor) || 0 })) };
  } catch { return { linhas: [], disponivel: false }; }
}

export async function salvarManual(l: LinhaManual, isAdmin: boolean) {
  if (!isAdmin) throw new Error('Somente o administrador pode alterar a apuração.');
  const competencia = normalizarCompetencia(l.competencia);
  const { error } = await tabela('apuracao_saldos_manuais').upsert({ empresa: l.empresa, competencia, tipo: l.tipo, chave: l.chave, descricao: l.descricao, valor: cent(l.valor), alterado_em: new Date().toISOString() }, { onConflict: 'empresa,competencia,chave' });
  if (error) throw new Error(tabelaAusente(error) ? MSG_APURACAO_SEM_TABELA : error.message);
}

export async function excluirManual(l: Pick<LinhaManual, 'empresa' | 'competencia' | 'chave'>, isAdmin: boolean) {
  if (!isAdmin) throw new Error('Somente o administrador pode alterar a apuração.');
  const { error } = await tabela('apuracao_saldos_manuais').delete().eq('empresa', l.empresa).eq('competencia', normalizarCompetencia(l.competencia)).eq('chave', l.chave);
  if (error) throw new Error(tabelaAusente(error) ? MSG_APURACAO_SEM_TABELA : error.message);
}

export async function carregarFechamentosApuracao(mes: string): Promise<FechamentoApuracao[]> {
  try {
    const { data, error } = await tabela('apuracao_saldos_fechamentos').select('*').eq('competencia', normalizarCompetencia(mes));
    if (error) return [];
    return (data ?? []).map((r: any) => ({
      empresa: r.empresa, competencia: r.competencia, entradas: r.linhas?.entradas ?? [], saidas: r.linhas?.saidas ?? [],
      totalEntradas: Number(r.total_entradas) || 0, totalSaidas: Number(r.total_saidas) || 0, total: Number(r.total) || 0, fechadoEm: String(r.fechado_em ?? ''), fechadoPor: r.fechado_por ?? null,
    }));
  } catch { return []; }
}

/** Fecha (ou atualiza o fechamento de) um mês com o cálculo atual. Somente administrador (também na RLS). */
export async function fecharMesApuracao(a: Apuracao, isAdmin: boolean, agora = new Date()) {
  if (!isAdmin) throw new Error('Somente o administrador pode fechar o mês.');
  let autor: string | null = null;
  try { autor = (await supabase.auth.getUser()).data.user?.id ?? null; } catch { /* sem usuário */ }
  const { error } = await tabela('apuracao_saldos_fechamentos').upsert(registrosDoFechamento(a, autor, agora), { onConflict: 'empresa,competencia' });
  if (error) throw new Error(tabelaAusente(error) ? MSG_APURACAO_SEM_TABELA : `Não foi possível gravar o fechamento: ${error.message}`);
}
