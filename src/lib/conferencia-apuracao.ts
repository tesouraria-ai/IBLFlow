// Fechamento → guia Resumo saldos: conferência do SALDO ACUMULADO CAIXA com a Apuração de Saldos da mesma competência.
// O resultado da Apuração vem das mesmas funções da aba Resumo da Apuração (totalDoGrupo / resultadoDoMes), sem outra
// regra. Tolerância: padrão R$ 5.000,00, gravada pelo administrador numa linha de id fixo em catalogos (como o
// cabeçalho da ficha): sem tabela nova.
import { supabase } from '@/integrations/supabase/client';
import { resultadoDoMes, totalDoGrupo, type ApuracaoEmpresa } from './apuracao-saldos';

export const TOLERANCIA_PADRAO = 5000;
export const ID_TOLERANCIA = 'fechamento-tolerancia-apuracao';

export type SituacaoConferencia = 'confere' | 'proximo' | 'divergente';
export const ROTULO_SITUACAO: Record<SituacaoConferencia, string> = { confere: 'Confere', proximo: 'Próximo', divergente: 'Divergente' };

export type ConferenciaApuracao = {
  competencia: string;
  saldoFechamento: number;
  resultadoApuracao: number;
  /** Apuração − Fechamento. */
  diferenca: number;
  /** Diferença sobre as receitas do mês (%); sem receitas, null. */
  percentual: number | null;
  situacao: SituacaoConferencia;
  tolerancia: number;
  /** 1ª quinzena: a Apuração é mensal (valores do mês até a data). */
  quinzena: boolean;
  porEmpresa: { empresa: string; resultado: number }[];
};

const cent = (v: number) => Math.round(v * 100) / 100;

/** Verde até a tolerância; amarelo até 3× a tolerância; vermelho acima. */
export function situacaoDaDiferenca(diferenca: number, tolerancia: number): SituacaoConferencia {
  const d = Math.abs(diferenca);
  if (d <= tolerancia + 0.004) return 'confere';
  if (d <= 3 * tolerancia + 0.004) return 'proximo';
  return 'divergente';
}

export function conferirComApuracao(p: {
  competencia: string; saldoFechamento: number; empresas: Pick<ApuracaoEmpresa, 'empresa' | 'totalEntradas' | 'totalSaidas' | 'calculando'>[];
  receitasMes: number; tolerancia?: number; quinzena?: boolean;
}): ConferenciaApuracao {
  const tolerancia = Number.isFinite(p.tolerancia) && (p.tolerancia ?? -1) >= 0 ? p.tolerancia! : TOLERANCIA_PADRAO;
  const resultadoApuracao = totalDoGrupo(p.empresas).resultado;
  const diferenca = cent(resultadoApuracao - p.saldoFechamento);
  const percentual = p.receitasMes ? cent((diferenca / p.receitasMes) * 100) : null;
  return {
    competencia: p.competencia, saldoFechamento: cent(p.saldoFechamento), resultadoApuracao, diferenca, percentual,
    situacao: situacaoDaDiferenca(diferenca, tolerancia), tolerancia, quinzena: !!p.quinzena,
    porEmpresa: p.empresas.map(e => ({ empresa: e.empresa, resultado: resultadoDoMes(e) })),
  };
}

// ---------- Tolerância (catalogos, id fixo; leitura: quem tem acesso; gravação: só admin pela RLS de catalogos) ----------
export async function carregarTolerancia(): Promise<number> {
  try {
    const { data, error } = await (supabase.from('catalogos') as any).select('dados').eq('id', ID_TOLERANCIA).maybeSingle();
    const v = Number(data?.dados?.valor);
    return !error && Number.isFinite(v) && v >= 0 ? v : TOLERANCIA_PADRAO;
  } catch { return TOLERANCIA_PADRAO; }
}
export async function salvarTolerancia(isAdmin: boolean, valor: number): Promise<void> {
  if (!isAdmin) throw new Error('Somente o administrador altera a tolerância da conferência.');
  if (!Number.isFinite(valor) || valor < 0) throw new Error('Informe uma tolerância válida (zero ou mais).');
  const dados = { valor: cent(valor) } as any;
  const tabela = () => supabase.from('catalogos') as any;
  const { data: existe, error: e1 } = await tabela().select('id').eq('id', ID_TOLERANCIA).maybeSingle();
  if (e1) throw new Error(e1.message);
  const { error } = existe
    ? await tabela().update({ dados }).eq('id', ID_TOLERANCIA)
    : await tabela().insert({ id: ID_TOLERANCIA, tipo: 'fechamento_tolerancia', posicao: 0, dados });
  if (error) throw new Error(error.message);
}
