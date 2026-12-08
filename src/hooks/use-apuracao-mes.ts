'use client';
// Carga e cálculo da Apuração de Saldos de uma competência (o mesmo da tela Apuração de Saldos). Usado pela própria tela
// e pela conferência do Fechamento (guia Resumo saldos), para que os dois mostrem exatamente o mesmo resultado.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useStore } from '@/lib/store';
import { useMovimentosDoPeriodo, useResumoMes } from '@/hooks/use-periodo';
import { useFichas } from '@/components/pages/fichas';
import {
  aplicarFechamentos, apurarMes, carregarFechamentosApuracao, carregarManuais, contaDaApuracao, empresaDaConta, empresasDoApp,
  pendenciasDeConciliacao, type FechamentoApuracao, type LinhaManual, type PendenciaConta,
} from '@/lib/apuracao-saldos';
import type { ContaBancaria } from '@/lib/types';
import { carregarSaldosInformados, gravadoDe, type SaldoInformado } from '@/lib/saldos-contas';
import { aberturaDaConta, saldoFinalDaConta } from '@/lib/saldo-final-conta';
import { contaDeTodasEmpresas, mesmaConta, mesmaEmpresa } from '@/lib/utils';

/** Contas bancárias da empresa na apuração (sem caixa, ficha e contas de todas as empresas), em ordem. */
export const contasDaEmpresa = (bancos: ContaBancaria[], empresa: string) => bancos
  .filter(c => contaDaApuracao(c) && !contaDeTodasEmpresas(c) && mesmaEmpresa(empresaDaConta(c), empresa))
  .sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR', { numeric: true }));

/** Apuração de Saldos da competência `mes`: lançamentos, fichas, linhas manuais, fechamentos e saldos informados. */
export function useApuracaoDoMes(mes: string, corte?: string) {
  const empresasStore = useStore(s => s.empresas);
  const bancos = useStore(s => s.bancos);
  const agregados = useStore(s => s.agregados);
  const carregarAgregados = useStore(s => s.carregarAgregados);
  // Lançamentos pagos no mês (pendências de conciliação: linhas do extrato) e lançamentos de competência do mês.
  const { movimentos, carregando: carregandoMes, erro: erroMes } = useMovimentosDoPeriodo('pagamento', [mes]);
  const { movimentos: movimentosCompetencia, carregando: carregandoCompetencia, erro: erroCompetencia } = useMovimentosDoPeriodo('competencia', [mes]);
  const { dados: fichas, recarregar: recarregarFichas } = useFichas();
  const [versao, setVersao] = useState(0);
  const [extra, setExtra] = useState<{ chave: string; manuais: LinhaManual[]; manuaisDisponivel: boolean; fechamentos: FechamentoApuracao[];
    informados: SaldoInformado[]; erroSaldos?: string; erro?: string }>({ chave: '', manuais: [], manuaisDisponivel: true, fechamentos: [], informados: [] });
  const chave = `${mes}|${corte ?? ''}|${versao}`;
  useEffect(() => {
    let ativo = true;
    Promise.all([carregarManuais(mes), carregarFechamentosApuracao(mes), carregarSaldosInformados(mes)])
      .then(([m, fechamentos, inf]) => { if (ativo) setExtra({ chave, manuais: m.linhas, manuaisDisponivel: m.disponivel, fechamentos, informados: inf.linhas, erroSaldos: inf.erro }); })
      .catch(e => { if (ativo) setExtra({ chave, manuais: [], manuaisDisponivel: false, fechamentos: [], informados: [], erro: e?.message ?? 'Não foi possível ler a apuração.' }); });
    return () => { ativo = false; };
  }, [chave]); // eslint-disable-line react-hooks/exhaustive-deps
  const recarregar = useCallback(() => { recarregarFichas(); setVersao(v => v + 1); }, [recarregarFichas]);

  const empresas = useMemo(() => empresasDoApp(empresasStore), [empresasStore]);
  // Saldo calculado de cada conta = "Acum." do último dia do mês, pelo caminho do Calendário: abertura (saldo inicial
  // cadastrado + tudo pago antes do mês, pelos agregados do histórico, já carregados) + o resumo do mês pela data de
  // pagamento (uma consulta só para todas as contas, a mesma do Calendário, com cache). Nada de consulta por conta.
  // Calculado uma vez por mês para todas as contas: os agregados são agrupados por conta antes (uma passada só).
  useEffect(() => { if (!agregados) void carregarAgregados(); }, [agregados, carregarAgregados]);
  const { resumo: resumoPagamento } = useResumoMes('pagamento', 'pagamento', mes);
  const calculados = useMemo(() => {
    const mapa = new Map<string, number>();
    if (!resumoPagamento || !agregados) return null;
    const porBanco = new Map<string, typeof agregados>();
    for (const a of agregados) { const l = porBanco.get(a.banco); if (l) l.push(a); else porBanco.set(a.banco, [a]); }
    for (const c of bancos ?? []) {
      if (!contaDaApuracao(c) || contaDeTodasEmpresas(c)) continue;
      const empresa = empresaDaConta(c) ?? '';
      const daConta = [...porBanco.entries()].filter(([banco]) => mesmaConta(banco, c.nome)).flatMap(([, l]) => l);
      mapa.set(`${c.id}|${empresa}`, saldoFinalDaConta(c, mes, empresa, resumoPagamento, aberturaDaConta(c, mes, empresa, null, daConta), corte));
    }
    return mapa;
  }, [resumoPagamento, agregados, bancos, mes, corte]);
  const calculadoDe = useCallback((conta: ContaBancaria, empresa: string): number | null => {
    if (!calculados) return null;
    const pronto = calculados.get(`${conta.id}|${empresaDaConta(conta) ?? ''}`);
    if (pronto !== undefined) return pronto;
    return resumoPagamento && agregados ? saldoFinalDaConta(conta, mes, empresa, resumoPagamento, aberturaDaConta(conta, mes, empresa, null, agregados), corte) : null;
  }, [calculados, resumoPagamento, agregados, mes, corte]);
  const calculado = useMemo(() => apurarMes({
    mes, empresas, bancos: bancos ?? [], movimentosDaCompetencia: movimentosCompetencia ?? [], retiradas: fichas.movimentos,
    fichas: fichas.carregando ? undefined : fichas, manuais: extra.manuais,
    // Dinheiro: o saldo informado na tabela de saldos (campo manual da aba da empresa).
    caixaDe: (empresa, conta) => gravadoDe(extra.informados, empresa, conta, mes)?.saldoInformado ?? null,
    // Saldo final de cada conta: o informado gravado; sem ele, o calculado (conciliado).
    saldoFinalDe: (empresa, conta) => {
      const inf = gravadoDe(extra.informados, empresa, conta.nome, mes)?.saldoInformado ?? null;
      return inf !== null ? { valor: inf, informado: true } : { valor: calculadoDe(conta, empresa), informado: false };
    },
  }), [mes, empresas, bancos, movimentosCompetencia, extra, fichas, calculadoDe]);
  const apuracao = useMemo(() => aplicarFechamentos(calculado, extra.fechamentos), [calculado, extra.fechamentos]);
  // Pendências de conciliação por empresa (dias com extrato não conciliado até a última data importada).
  const pendencias = useMemo(() => Object.fromEntries(empresas.map(e => [e, pendenciasDeConciliacao(movimentos ?? [], contasDaEmpresa(bancos ?? [], e))])) as Record<string, PendenciaConta[]>,
    [empresas, movimentos, bancos]);
  const carregando = carregandoMes || carregandoCompetencia || fichas.carregando || extra.chave !== chave;
  // Totais: esqueleto enquanto as cargas do mês não chegam; "—" se alguma falhou (nunca R$ 0,00 como se fosse real).
  const estadoCarga = useMemo(() => ({ carregando, erro: erroCompetencia || erroMes || fichas.erro || extra.erro }), [carregando, erroCompetencia, erroMes, fichas.erro, extra.erro]);

  return { apuracao, calculado, extra, chave, versao, setVersao, recarregar, empresas, movimentos, pendencias, carregando, estadoCarga, calculadoDe, fichas };
}
