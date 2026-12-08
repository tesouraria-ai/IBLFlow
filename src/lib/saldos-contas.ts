// Saldo final de cada conta no mês (Apuração de Saldos):
//   saldo final calculado = o último saldo acumulado do último dia do mês da conta, o mesmo "Acum." do Calendário
//   (saldo-final-conta.ts: saldo inicial cadastrado em Contas Bancárias + tudo pago antes do mês + dias do mês contando
//   só lançamentos pagos, pela data de pagamento). Não existe saldo inicial do mês.
// O saldo informado e a observação ficam por empresa, conta e mês na tabela apuracao_saldos_contas (chave empresa +
// conta + competencia), com alterado_por / alterado_em gravados a cada salvamento. O caixa Dinheiro fica na mesma tabela
// (saldo informado, campo manual).
import { valorDoTexto } from './valor-reais';
import type { ContaBancaria } from './types';
import { supabase } from '@/integrations/supabase/client';
import { normalizarCompetencia } from './competencia';
import { contaDaApuracao, empresaDaConta } from './apuracao-saldos';
import { ehCaixaDinheiro } from './pagamento';
import { contaDeTodasEmpresas, mesmaEmpresa } from './utils';

const cent = (v: number) => Math.round((Number(v) || 0) * 100) / 100;
const numeroOuNulo = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : cent(Number(v)));

/** Valores gravados de uma conta no mês (tabela apuracao_saldos_contas). */
export type SaldoInformado = { empresa: string; conta: string; competencia: string; saldoInformado: number | null; observacao: string; alteradoPor: string | null; alteradoEm: string | null };
export type SaldoConta = {
  empresa: string; contaId: number; conta: string;
  /** "Acum." do último dia do mês (null enquanto o saldo do Calendário ainda está carregando). */
  calculado: number | null;
  informado: number | null; observacao: string;
  /** Informado − calculado; null quando não há informado, não há calculado ou a diferença é zero. */
  diferenca: number | null;
  alteradoPor: string | null; alteradoEm: string | null;
};
/** Caixa Dinheiro da empresa: saldo informado no mês (campo manual; tabela apuracao_saldos_contas). */
export type CaixaEmpresa = { contaId: number; conta: string; valor: number; alteradoPor: string | null; alteradoEm: string | null };
export type SaldosEmpresa = { empresa: string; contas: SaldoConta[]; caixas: CaixaEmpresa[]; totalCalculado: number; totalInformado: number; diferenca: number | null };

/** Diferença informado − calculado; só existe quando há valor informado e ela não é zero. */
export function diferencaSaldo(calculado: number, informado: number | null | undefined): number | null {
  if (informado === null || informado === undefined || !Number.isFinite(informado)) return null;
  const d = cent(informado - calculado);
  return Math.abs(d) < 0.005 ? null : d;
}

/** Gravado do mês para a conta (null se não houver). */
export const gravadoDe = (informados: SaldoInformado[], empresa: string, conta: string, mes: string) =>
  informados.find(i => i.empresa === empresa && i.conta === conta && normalizarCompetencia(i.competencia) === normalizarCompetencia(mes)) ?? null;

/** Uma linha por empresa, com as contas bancárias dela, os caixas Dinheiro e os totais. `saldoFinalDe`: o "Acum." do
 *  último dia do mês da conta (null = ainda carregando). O caixa entra nos dois totais (calculado e informado) com o
 *  valor informado. Conta sem informado entra no total informado pelo calculado. */
export function saldosPorEmpresa(p: {
  empresas: string[]; bancos: ContaBancaria[]; mes: string; informados: SaldoInformado[];
  saldoFinalDe: (conta: ContaBancaria, empresa: string) => number | null;
}): SaldosEmpresa[] {
  const mes = normalizarCompetencia(p.mes);
  return p.empresas.map(empresa => {
    const contas: SaldoConta[] = p.bancos
      .filter(c => contaDaApuracao(c) && !contaDeTodasEmpresas(c) && mesmaEmpresa(empresaDaConta(c), empresa))
      .sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR', { numeric: true }))
      .map(c => {
        const g = gravadoDe(p.informados, empresa, c.nome, mes);
        const calculado = p.saldoFinalDe(c, empresa);
        const informado = g?.saldoInformado ?? null;
        return { empresa, contaId: c.id, conta: c.nome, calculado, informado, observacao: g?.observacao ?? '',
          diferenca: calculado === null ? null : diferencaSaldo(calculado, informado), alteradoPor: g?.alteradoPor ?? null, alteradoEm: g?.alteradoEm ?? null };
      });
    const caixas: CaixaEmpresa[] = p.bancos
      .filter(c => ehCaixaDinheiro(c) && c.ativa !== false && (contaDeTodasEmpresas(c) || mesmaEmpresa(c.empresaNome, empresa)))
      .map(c => { const g = gravadoDe(p.informados, empresa, c.nome, mes); return { contaId: c.id, conta: c.nome, valor: cent(g?.saldoInformado ?? 0), alteradoPor: g?.alteradoPor ?? null, alteradoEm: g?.alteradoEm ?? null }; });
    const totalCaixas = caixas.reduce((t, c) => t + c.valor, 0);
    const totalCalculado = cent(contas.reduce((t, c) => t + (c.calculado ?? 0), 0) + totalCaixas);
    const totalInformado = cent(contas.reduce((t, c) => t + (c.informado ?? c.calculado ?? 0), 0) + totalCaixas);
    return { empresa, contas, caixas, totalCalculado, totalInformado, diferenca: diferencaSaldo(totalCalculado, totalInformado) };
  });
}

/** "alterado por <nome> em <data>": o usuário logado aparece como "você"; com a lista de nomes (administrador), o nome;
 *  senão "usuário" com o início do id. Sem data: null. */
export function textoAlteradoPor(alteradoPor: string | null | undefined, alteradoEm: string | null | undefined, ctx: { usuarioAtual?: string | null; nomes?: Record<string, string> } = {}): string | null {
  if (!alteradoEm || !Number.isFinite(Date.parse(alteradoEm))) return null;
  const quando = new Date(alteradoEm).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const id = String(alteradoPor ?? '');
  const nome = !id ? '—' : id === ctx.usuarioAtual ? 'você' : ctx.nomes?.[id] || `usuário ${id.slice(0, 8)}`;
  return `alterado por ${nome} em ${quando}`;
}

// ---------- Banco (tabela apuracao_saldos_contas, proposta à parte) ----------
const tabela = () => (supabase.from('apuracao_saldos_contas' as any) as any);
/** Valores gravados do mês (só a competência pedida). Erro de leitura: nenhuma linha e a mensagem. */
export async function carregarSaldosInformados(mes: string): Promise<{ linhas: SaldoInformado[]; erro?: string }> {
  const competencia = normalizarCompetencia(mes);
  try {
    const { data, error } = await tabela().select('empresa, conta, competencia, saldo_informado, observacao, alterado_por, alterado_em').eq('competencia', competencia);
    if (error) return { linhas: [], erro: `Não foi possível ler os saldos gravados: ${error.message ?? 'erro desconhecido'}` };
    return { linhas: (data ?? []).filter((r: any) => normalizarCompetencia(r.competencia) === competencia).map((r: any) => ({
      empresa: r.empresa, conta: r.conta, competencia: r.competencia, saldoInformado: numeroOuNulo(r.saldo_informado), observacao: r.observacao ?? '',
      alteradoPor: r.alterado_por ?? null, alteradoEm: r.alterado_em ?? null,
    })) };
  } catch (e: any) { return { linhas: [], erro: `Não foi possível ler os saldos gravados: ${e?.message ?? 'sem conexão'}` }; }
}

export type RegistroSaldo = { empresa: string; conta: string; competencia: string; saldoCalculado: number; saldoInformado: number | null; observacao: string };

/** Grava (um clique em Salvar) o calculado, o informado, a diferença e a observação das contas de uma empresa no mês:
 *  upsert na chave (empresa, conta, competencia), então salvar de novo atualiza a mesma linha. A coluna saldo_inicial
 *  (antiga) não é enviada: o que já estiver gravado fica como está. alterado_por (usuário logado) e alterado_em (agora)
 *  vão em cada gravação. Diferença ≠ 0 exige observação. */
export async function salvarSaldosInformados(registros: RegistroSaldo[]): Promise<void> {
  const faltaObs = registros.filter(r => diferencaSaldo(r.saldoCalculado, r.saldoInformado) !== null && !r.observacao.trim());
  if (faltaObs.length) throw new Error(`Informe a observação da diferença em: ${faltaObs.map(r => r.conta).join(', ')}.`);
  if (!registros.length) return;
  // alterado_por / alterado_em enviados a cada gravação: o padrão do banco só vale na inclusão, e a tela mostra
  // "alterado por <nome> em <data>" da última alteração.
  let usuario: string | null = null;
  try { usuario = (await supabase.auth.getUser()).data.user?.id ?? null; } catch { usuario = null; }
  const agora = new Date().toISOString();
  const { error } = await tabela().upsert(registros.map(r => ({
    empresa: r.empresa, conta: r.conta, competencia: normalizarCompetencia(r.competencia),
    saldo_calculado: cent(r.saldoCalculado),
    saldo_informado: r.saldoInformado === null ? null : cent(r.saldoInformado),
    diferenca: r.saldoInformado === null ? null : cent(r.saldoInformado - r.saldoCalculado),
    observacao: r.observacao.trim(),
    alterado_em: agora, ...(usuario ? { alterado_por: usuario } : {}),
  })), { onConflict: 'empresa,conta,competencia' });
  if (error) throw new Error(`Não foi possível salvar os saldos: ${error.message ?? 'erro desconhecido'}`);
}

/** Valor digitado: "1234.56", "1234,56" e "1.234,56" (também negativo). Vazio ou inválido → null. Mesma leitura do campo de reais. */
export function lerValorDigitado(texto: unknown): number | null {
  return valorDoTexto(texto);
}
