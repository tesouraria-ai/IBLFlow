import { empresaLiberadaNoApp, grupoCanonico } from '@/lib/utils';
import { pagosEConciliados, type GrupoDia, type ResumoMes } from '@/lib/resumo-mes';

export type PendenciaCalendario = { empresa: string; desde: string; quantidade: number };

const chaveDoGrupo = (nome: string) =>
  grupoCanonico(nome) ?? nome.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '');

/** Nome do grupo para mostrar: o da empresa cadastrada desse grupo (uma só → ela; várias → a de nome igual ao grupo,
 *  senão a primeira em ordem alfabética). Sem cadastro: o primeiro nome do resumo em ordem alfabética. */
function nomeDoGrupo(chave: string, nomesDoResumo: string[], cadastro: string[]): string {
  const doGrupo = [...new Set(cadastro.filter(e => e && chaveDoGrupo(e) === chave))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  if (doGrupo.length === 1) return doGrupo[0]!;
  if (doGrupo.length > 1) return doGrupo.find(e => e.trim().toUpperCase() === chave) ?? doGrupo[0]!;
  return [...nomesDoResumo].sort((a, b) => a.localeCompare(b, 'pt-BR'))[0]!;
}

/**
 * Aviso "pendência(s) de conciliação" do Calendário: do mês inteiro, independente da conta/empresa escolhida na tela,
 * somente empresas autorizadas. Conta só o que tem data de pagamento até hoje e não está conciliado (despesas e receitas
 * pagas sem conciliação e linhas do extrato pendentes). Em aberto (sem data de pagamento) nunca conta; canceladas já vêm
 * fora do resumo. Como o Calendário usa a data de pagamento como referência, o dia de um pago é a data de pagamento:
 * "a partir de" é a menor data de pagamento entre as pendências. Agrupado pelo grupo da empresa ("RA" e "RA TELECOM").
 */
export function pendenciasCalendario(resumo: ResumoMes | null | undefined, hoje: string, empresasCadastro: string[] = [],
  contaForaDaConciliacao: (banco?: string | null) => boolean = () => false): PendenciaCalendario[] {
  const grupos = new Map<string, { nomes: Set<string>; desde: string; quantidade: number }>();
  for (const d of resumo?.dias ?? []) {
    // Conta fora da conciliação (Contas Bancárias): não gera aviso de pendência.
    if (!d.dia || d.dia > hoje || !empresaLiberadaNoApp(d.empresaNome) || contaForaDaConciliacao(d.banco)) continue;
    const { pendentes } = pagosEConciliados(d.qtd, d.conciliados, d.qtdAbertos ?? 0, d.conciliadosAbertos ?? 0);
    if (!pendentes) continue;
    const chave = chaveDoGrupo(d.empresaNome);
    const g = grupos.get(chave) ?? { nomes: new Set<string>(), desde: d.dia, quantidade: 0 };
    g.nomes.add(d.empresaNome);
    if (d.dia < g.desde) g.desde = d.dia;
    g.quantidade += pendentes;
    grupos.set(chave, g);
  }
  return [...grupos.entries()]
    .map(([chave, g]) => ({ empresa: nomeDoGrupo(chave, [...g.nomes], empresasCadastro), desde: g.desde, quantidade: g.quantidade }))
    .sort((a, b) => a.empresa.localeCompare(b.empresa, 'pt-BR'));
}

/**
 * Conciliação do mês para o card da Visão Geral: A MESMA contagem do aviso do Calendário (pagosEConciliados, por dia do
 * resumo): só dias até hoje, empresas autorizadas, contas fora da conciliação excluídas; em aberto (sem data de pagamento)
 * nunca conta. Pendentes = pagos − conciliados pagos. Percentual = conciliados pagos ÷ pagos (null sem pagos no mês).
 * `passa`: filtro de empresa da tela.
 */
export function conciliacaoDoMes(resumo: ResumoMes | null | undefined, hoje: string, passa: (d: GrupoDia) => boolean = () => true,
  contaForaDaConciliacao: (banco?: string | null) => boolean = () => false): { pagos: number; conciliadosPagos: number; pendentes: number; pct: number | null } {
  let pagos = 0; let conciliadosPagos = 0;
  for (const d of resumo?.dias ?? []) {
    if (!d.dia || d.dia > hoje || !empresaLiberadaNoApp(d.empresaNome) || contaForaDaConciliacao(d.banco) || !passa(d)) continue;
    const r = pagosEConciliados(d.qtd, d.conciliados, d.qtdAbertos ?? 0, d.conciliadosAbertos ?? 0);
    pagos += r.pagos;
    conciliadosPagos += r.conciliadosPagos;
  }
  return { pagos, conciliadosPagos, pendentes: pagos - conciliadosPagos, pct: pagos ? Math.round((conciliadosPagos / pagos) * 100) : null };
}
