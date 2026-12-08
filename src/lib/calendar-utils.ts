import type { Movimento, DiaCalendario, StatusConciliacao } from './types';
import { valorLancamento } from './utils';
import { mesmaConta, movimentoPertenceEmpresa, sentidoDoLancamento, temSentidoDoExtrato } from './utils';

// Data usada para colocar o lançamento em um dia (calendário, conciliação por dia e relatório por conta).
// "pagamento" (padrão, igual à planilha): data do pagamento; sem pagamento, a do vencimento.
// "lancamento": data de lançamento.
export type DataReferencia = 'pagamento' | 'lancamento';

export function dataDeReferencia(m: Partial<Movimento> | null | undefined, referencia: DataReferencia = 'pagamento'): string {
  const valida = (d?: string) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : '');
  if (referencia === 'lancamento') return valida(m?.dataLancamento) || valida(m?.dataPagamento) || valida(m?.dataVencimento);
  return valida(m?.dataPagamento) || valida(m?.dataVencimento) || valida(m?.dataLancamento);
}

const centavos = (v: number) => Math.round(v * 100) / 100;

/** Entrada: receita ou repasse de crédito. Saída: qualquer outra classificação. Sem classificação não conta. */
export function tipoDoMovimento(m: Partial<Movimento>): 'entrada' | 'saida' | null {
  // Linha do extrato: sentido pela coluna de fluxo, mesmo sem classificação (C1/C3). Demais: sem classificação não conta.
  if (!m?.classificacao && !temSentidoDoExtrato(m)) return null;
  return sentidoDoLancamento(m) === 'entrada' ? 'entrada' : 'saida';
}

// ---------- Transferências entre contas ----------
// REPASSES ( D ) sai de uma conta e REPASSES ( C ) entra em outra. Na visão de UMA conta, ambas alteram o saldo e
// entram normalmente. Na visão de várias contas (ex.: "Todas as contas da empresa"), a saída de uma conta da visão
// casada com a entrada de mesmo valor e mesma data em OUTRA conta da visão se anula: vai para "Transferências entre
// contas" e fica fora das entradas/saídas do dia. Repasses sem par na visão continuam contando.

function sentidoRepasse(m: Partial<Movimento>): 'C' | 'D' | null {
  const c = String(m?.classificacao ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z]+/g, ' ').trim();
  return c === 'REPASSES C' ? 'C' : c === 'REPASSES D' ? 'D' : null;
}

/** Ids dos lançamentos que formam pares de transferência entre contas diferentes da lista (mesma data e valor). */
export function transferenciasInternas(movimentos: Movimento[], referencia: DataReferencia = 'pagamento'): Set<string> {
  const grupos = new Map<string, { saidas: Movimento[]; entradas: Movimento[] }>();
  for (const m of movimentos ?? []) {
    const sentido = sentidoRepasse(m);
    if (!sentido) continue;
    const chave = `${dataDeReferencia(m, referencia)}|${Math.round(Math.abs(valorLancamento(m)) * 100)}`; // par: mesmo valor absoluto
    const g = grupos.get(chave) ?? { saidas: [], entradas: [] };
    (sentido === 'D' ? g.saidas : g.entradas).push(m);
    grupos.set(chave, g);
  }
  const ids = new Set<string>();
  for (const { saidas, entradas } of grupos.values()) {
    const livres = [...entradas].sort((a, b) => String(a.id).localeCompare(String(b.id)));
    for (const s of [...saidas].sort((a, b) => String(a.id).localeCompare(String(b.id)))) {
      const i = livres.findIndex(e => !mesmaConta(e.banco, s.banco));
      if (i < 0) continue;
      ids.add(s.id); ids.add(livres[i].id);
      livres.splice(i, 1);
    }
  }
  return ids;
}

export type ResumoDia = {
  data: string; entradas: number; saidas: number; resultado: number; acumulado: number; movimentos: Movimento[];
  transferencias: number; // valor transferido entre contas da visão (cada par contado uma vez), fora de entradas/saídas
};

/** Resumo por dia entre duas datas (inclusive). O acumulado parte do saldo inicial da conta somado a tudo
 *  que veio antes de dataInicial (mesma regra de data), e soma dia a dia entradas − saídas. */
export function resumoDiario(
  movimentos: Movimento[],
  opcoes: {
    dataInicial: string; dataFinal: string; saldoInicial: number; referencia?: DataReferencia; filtro?: (m: Movimento) => boolean;
    separarTransferencias?: boolean; // true na visão de várias contas
  },
): { saldoAbertura: number; dias: ResumoDia[] } {
  const referencia = opcoes.referencia ?? 'pagamento';
  const porDia = new Map<string, Movimento[]>();
  let antes = 0;
  const naVisao: Movimento[] = [];
  for (const m of movimentos ?? []) {
    if (!m || (opcoes.filtro && !opcoes.filtro(m))) continue;
    if (m.status === 'rejeitado') continue; // rejeitado não soma no dia nem no saldo
    // Linha do extrato já vinculada a um lançamento: o par é uma operação só (conta pelo lançamento existente).
    if ((m as any).vinculadoA && m.origem === 'extrato') continue;
    naVisao.push(m);
    const tipo = tipoDoMovimento(m);
    const data = dataDeReferencia(m, referencia);
    if (!data) continue;
    if (data < opcoes.dataInicial) {
      if (tipo) antes += (tipo === 'entrada' ? 1 : -1) * valorLancamento(m);
    } else if (data <= opcoes.dataFinal) {
      const lista = porDia.get(data) ?? [];
      lista.push(m);
      porDia.set(data, lista);
    }
  }
  // Pares se anulam (+v −v): tirá-los das entradas/saídas não muda resultado nem acumulado.
  const internas = opcoes.separarTransferencias ? transferenciasInternas(naVisao, referencia) : new Set<string>();
  const saldoAbertura = centavos((opcoes.saldoInicial ?? 0) + antes);
  let acumulado = saldoAbertura;
  const dias: ResumoDia[] = [];
  for (let d = new Date(`${opcoes.dataInicial}T12:00:00Z`); ; d.setUTCDate(d.getUTCDate() + 1)) {
    const data = d.toISOString().slice(0, 10);
    if (data > opcoes.dataFinal) break;
    const movs = porDia.get(data) ?? [];
    let entradas = 0;
    let saidas = 0;
    let transferencias = 0;
    for (const m of movs) {
      if (internas.has(m.id)) {
        if (sentidoRepasse(m) === 'D') transferencias += valorLancamento(m);
        continue;
      }
      const tipo = tipoDoMovimento(m);
      if (tipo === 'entrada') entradas += valorLancamento(m);
      else if (tipo === 'saida') saidas += valorLancamento(m);
    }
    entradas = centavos(entradas);
    saidas = centavos(saidas);
    const resultado = centavos(entradas - saidas);
    acumulado = centavos(acumulado + resultado);
    dias.push({ data, entradas, saidas, resultado, acumulado, movimentos: movs, transferencias: centavos(transferencias) });
  }
  return { saldoAbertura, dias };
}

/** Filtro comum de conta/filial/empresa usado no calendário e no relatório por conta. */
export function filtroConta(banco?: string, filial?: string, empresa?: string) {
  return (m: Movimento) => {
    if (banco && banco !== 'Todos' && !mesmaConta(m.banco, banco)) return false;
    if (filial && filial !== 'Todas' && m.filial !== filial) return false;
    return movimentoPertenceEmpresa(m, empresa);
  };
}

export function limitesDoMes(ano: number, mes: number): { dataInicial: string; dataFinal: string } {
  const mm = String(mes).padStart(2, '0');
  return { dataInicial: `${ano}-${mm}-01`, dataFinal: `${ano}-${mm}-${String(new Date(ano, mes, 0).getDate()).padStart(2, '0')}` };
}

export function calcularCalendario(
  movimentos: Movimento[],
  ano: number,
  mes: number,
  saldoInicial: number,
  banco?: string,
  filial?: string,
  empresa?: string,
  referencia: DataReferencia = 'pagamento',
  separarTransferencias = false,
): DiaCalendario[] {
  const hoje = new Date();
  const hojeStr = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-${String(hoje.getDate()).padStart(2, '0')}`;
  const { dias } = resumoDiario(movimentos, { ...limitesDoMes(ano, mes), saldoInicial, referencia, filtro: filtroConta(banco, filial, empresa), separarTransferencias });

  return dias.map((r, i) => {
    const movsDia = r.movimentos;
    let status: StatusConciliacao = 'sem_movimento';
    if (r.data > hojeStr) {
      status = movsDia.length > 0 ? 'futuro' : 'sem_movimento';
    } else {
      // Só os PAGOS (com data de pagamento) definem o status; em aberto não muda cor nem rótulo.
      const pagos = movsDia.filter(m => /^\d{4}-\d{2}-\d{2}/.test(String(m.dataPagamento ?? '')));
      const conciliados = pagos.filter(m => m.status === 'conciliado').length;
      if (!pagos.length) status = 'sem_movimento';
      else if (conciliados === pagos.length) status = 'conciliado';
      else if (conciliados > 0) status = 'parcial';
      else if (pagos.some(m => m.status === 'divergente')) status = 'divergente';
      else status = 'pendente';
    }
    return {
      dia: i + 1,
      data: r.data,
      entradas: r.entradas,
      saidas: r.saidas,
      saldoDia: r.resultado,
      saldoAcumulado: r.acumulado,
      transferencias: r.transferencias,
      saldoBancario: null,
      diferenca: null,
      movimentos: movsDia.length,
      status,
    };
  });
}

export function ultimoDiaConciliado(dias: DiaCalendario[]): number {
  let ultimo = 0;
  for (const d of dias) {
    if (d.status === 'conciliado') ultimo = d.dia;
    else if (d.status !== 'sem_movimento' && d.status !== 'futuro') break;
  }
  return ultimo;
}

// ---------- Conferência com planilha de referência ----------

export type LinhaReferencia = { data: string; entradas?: number; saidas?: number; resultado?: number; acumulado?: number };
export type DiferencaDia = {
  data: string;
  app: { entradas: number; saidas: number; resultado: number; acumulado: number };
  planilha: LinhaReferencia | null;
  diferencas: { entradas: number | null; saidas: number | null; resultado: number | null; acumulado: number | null };
  ok: boolean;
};

/** Compara dia a dia o resumo do app com a planilha. Campos ausentes na planilha não são comparados.
 *  O dia é marcado com diferença quando entradas, saídas ou resultado diferem, ou quando a diferença do acumulado
 *  aparece/muda naquele dia (uma diferença antiga que só se arrasta no acumulado não marca os dias seguintes). */
export function conferirComPlanilha(dias: ResumoDia[], referencia: LinhaReferencia[], tolerancia = 0.005): DiferencaDia[] {
  const porData = new Map(referencia.map(r => [r.data, r]));
  const dif = (app: number, ref?: number) => (ref === undefined || ref === null || !Number.isFinite(ref) ? null : centavos(app - ref));
  let difAcumuladoAnterior = 0;
  return dias.map(d => {
    const ref = porData.get(d.data) ?? null;
    const app = { entradas: d.entradas, saidas: d.saidas, resultado: d.resultado, acumulado: d.acumulado };
    // Dia ausente na planilha: compara com zero o que é do dia (o acumulado não é comparado).
    const base: LinhaReferencia = ref ?? { data: d.data, entradas: 0, saidas: 0, resultado: 0 };
    const diferencas = {
      entradas: dif(app.entradas, base.entradas),
      saidas: dif(app.saidas, base.saidas),
      resultado: dif(app.resultado, base.resultado),
      acumulado: dif(app.acumulado, base.acumulado),
    };
    const doDia = [diferencas.entradas, diferencas.saidas, diferencas.resultado].every(v => v === null || Math.abs(v) < tolerancia);
    const acumuladoMudou = diferencas.acumulado !== null && Math.abs(diferencas.acumulado - difAcumuladoAnterior) >= tolerancia;
    if (diferencas.acumulado !== null) difAcumuladoAnterior = diferencas.acumulado;
    return { data: d.data, app, planilha: ref, diferencas, ok: doDia && !acumuladoMudou };
  });
}
