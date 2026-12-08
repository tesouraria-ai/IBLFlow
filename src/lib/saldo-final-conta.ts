// Saldo calculado da Apuração de Saldos = o último saldo acumulado do último dia do mês, o MESMO número da coluna "Acum." do
// Calendário com a conta escolhida e a data de pagamento como referência. Mesma base e mesma conta:
//   abertura = saldo inicial cadastrado em Contas Bancárias + tudo o que foi pago antes do mês
//              (função do banco saldo_diario_conta; sem ela, os agregados do histórico: saldoAntesDe)
//   + dias do mês contando só lançamentos pagos, pela data de pagamento (calendarioDoResumo com soPagos).
// Não há "saldo inicial do mês" digitado.
import type { ContaBancaria } from './types';
import type { Agregado } from './periodo';
import { saldoAntesDe } from './periodo';
import { calendarioDoResumo, type ResumoMes } from './resumo-mes';
import { filtroConta } from './calendar-utils';
import { saldoInicialNoContexto } from './utils';
import type { SaldoConta } from './saldo-conta';

const cent = (v: number) => Math.round((Number(v) || 0) * 100) / 100;

/** Abertura do mês (saldo antes do dia 1), como o Calendário: a da função saldo_diario_conta quando existe; senão saldo
 *  inicial cadastrado + saldoAntesDe(agregados) da conta, pela data de pagamento. */
export function aberturaDaConta(conta: Pick<ContaBancaria, 'nome' | 'empresaNome' | 'saldoInicial'>, mes: string, empresa: string,
  saldoDiario: SaldoConta | null | undefined, agregados: Agregado[] | null | undefined): number {
  if (saldoDiario) return cent(saldoDiario.saldoAbertura);
  return cent(saldoInicialNoContexto(conta, empresa) + saldoAntesDe(agregados, `${mes}-01`, 'pagamento', filtroConta(conta.nome, 'Todas', empresa)));
}

/** "Acum." do último dia do mês da conta (Calendário: conta escolhida, referência = data de pagamento, só pagos). */
export function saldoFinalDaConta(conta: Pick<ContaBancaria, 'nome'>, mes: string, empresa: string, resumo: ResumoMes | null | undefined, abertura: number, corte?: string): number {
  const [ano, m] = mes.split('-').map(Number);
  const dias = calendarioDoResumo(resumo, ano, m, { filtro: filtroConta(conta.nome, 'Todas', empresa), saldoAbertura: abertura, soPagos: true, corte });
  return cent(dias.at(-1)?.saldoAcumulado ?? abertura);
}
