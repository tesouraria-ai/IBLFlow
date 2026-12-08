// Crédito na ficha do sócio ligado a um lançamento com banco "Ficha Sócio". Regra pura (sem banco): a importação, a
// edição/criação/exclusão do lançamento e a conferência em Fichas usam a mesma.
//   - Gera crédito: banco "Ficha Sócio", valor > 0 e não for RETIRADA nem REEMBOLSO/CUSTAS (fichaSemCredito);
//     "APENAS EXECUÇÃO" credita (decisão de 04/11/2026), como na importação.
//   - Crédito: data = pagamento || vencimento || lançamento; competência do lançamento (ou a padrão); valor; descrição
//     com [ref:<id do lançamento>].
//   - Ligação: [ref:<id>]; créditos antigos da importação têm [ref:<competência>|<aba>|L<linha>|<centavos>] e se ligam ao
//     lançamento da mesma aba/linha (id "...-<aba>-L<linha>"), mesma competência e mesmo valor.
import { fichaSemCredito } from './regras-contas';
import { ehContaFicha, normalizar, socioIndicado, SOCIOS } from './socios';
import { competenciaPadrao } from './utils';
import type { Movimento } from './types';

export type CreditoGravado = { id: number; data: string; competencia: string; valor: number; descricao: string; fichaId: number };
export type CreditoEsperado = { data: string; competencia: string; valor: number; descricao: string; socio: string };

export const MSG_ESCOLHA_SOCIO = 'Escolha o sócio da Ficha Sócio para salvar (o crédito vai para a ficha dele).';
export const SEM_SOCIO = 'Sem sócio definido: escolha o sócio no lançamento.';

const cent = (v: number) => Math.round((Number(v) || 0) * 100) / 100;
const dia = (d?: string | null) => String(d ?? '').slice(0, 10);

/** O lançamento deve ter crédito na ficha? */
export function geraCreditoNaFicha(m: Partial<Movimento> | null | undefined): boolean {
  if (!m || !ehContaFicha(m.banco)) return false;
  if (!(Number(m.valor) > 0)) return false;
  const regra = fichaSemCredito(m.item, m.planoContas);
  return !regra || regra.motivo === 'execucao';
}

/** Sócio do lançamento: o escolhido (dados.socio), senão o indicado no item/plano (um só). */
export function socioDoLancamento(m: Partial<Movimento> | null | undefined): string | undefined {
  const escolhido = String((m as any)?.socio ?? '').trim();
  const valido = escolhido ? SOCIOS.find(s => normalizar(s) === normalizar(escolhido)) : undefined;
  return valido ?? socioIndicado([m?.item, m?.planoContas]);
}

/** Na gravação: banco "Ficha Sócio" que gera crédito exige o sócio. Devolve o sócio a gravar (ou o erro). */
export function socioParaGravar(m: Partial<Movimento>, escolhido?: string | null): { socio?: string; erro?: string } {
  if (!geraCreditoNaFicha(m)) return {};
  const socio = socioDoLancamento({ ...m, socio: escolhido ?? (m as any).socio } as any);
  return socio ? { socio } : { erro: MSG_ESCOLHA_SOCIO };
}

export const competenciaDoCredito = (m: Partial<Movimento>) =>
  /^\d{4}-\d{2}$/.test(String(m.competencia ?? '')) ? String(m.competencia) : competenciaPadrao(m as any);

/** Crédito que o lançamento deve ter (null: nenhum; sem sócio: socio = ''). */
export function creditoEsperado(m: Partial<Movimento> | null | undefined): CreditoEsperado | null {
  if (!m || !geraCreditoNaFicha(m)) return null;
  return {
    socio: socioDoLancamento(m) ?? '',
    data: dia(m.dataPagamento || m.dataVencimento || m.dataLancamento),
    competencia: competenciaDoCredito(m),
    valor: cent(Number(m.valor)),
    descricao: `Ficha Sócio: ${m.item || m.planoContas || ''}${m.empresaNome ? ` (${m.empresaNome})` : ''} [ref:${m.id}]`,
  };
}

export const refDoCredito = (descricao?: string | null) => String(descricao ?? '').match(/\[ref:([^\]]+)\]/)?.[1];

const idDaAba = (nome: string) => nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '_');
/** Forma antiga do id da aba (acentos viravam "_": "programação" → "programa_o"). */
const idDaAbaAntigo = (nome: string) => nome.replace(/[^\w-]+/g, '_');
/** Crédito da importação antiga ([ref:<competência>|<aba>|L<linha>|<centavos>]) é deste lançamento? */
function chaveAntigaDoLancamento(ref: string, m: Partial<Movimento>): boolean {
  const k = ref.match(/^(\d{4}-\d{2})\|(.+)\|L(\d+)\|(\d+)$/);
  if (!k) return false;
  const [, competencia, aba, linha, centavos] = k;
  // id da planilha com o hash do conteúdo no fim (…-L<linha>-<hash6>): compara sem o hash
  const id = String(m.id ?? '').replace(/(-L\d+(?:-\d+)?)-[0-9a-z]{6}$/, '$1');
  const fins = [...new Set([idDaAba(aba), idDaAbaAntigo(aba)])].flatMap(a => [`-${a}-L${linha}`, `-${a}-L${linha}-2`]);
  return fins.some(f => id.endsWith(f))
    && competenciaDoCredito(m) === competencia && Math.round(Number(m.valor) * 100) === Number(centavos);
}

/** Créditos ligados ao lançamento (pela referência). */
export function creditosDoLancamento(m: Partial<Movimento>, creditos: CreditoGravado[]): CreditoGravado[] {
  return creditos.filter(c => { const ref = refDoCredito(c.descricao); return !!ref && (ref === String(m.id) || chaveAntigaDoLancamento(ref, m)); });
}

export type AcaoCredito =
  | { tipo: 'nada' }
  | { tipo: 'criar'; credito: CreditoEsperado; fichaId: number }
  | { tipo: 'atualizar'; id: number; credito: CreditoEsperado; fichaId: number }
  | { tipo: 'remover'; ids: number[] }
  | { tipo: 'sem_socio' }
  | { tipo: 'fechado'; competencia: string; socio: string };

/** O que fazer para o crédito acompanhar o lançamento (m = null: lançamento excluído). `fechado(fichaId, competência)`:
 *  mês da ficha já fechado — aí nada muda e o administrador é avisado. Créditos repetidos (mais de um ligado): fica um. */
export function acaoDoCredito(m: Partial<Movimento> | null, ligados: CreditoGravado[], fichas: { id: number; nome: string }[],
  fechado: (fichaId: number, competencia: string) => boolean): AcaoCredito {
  const esperado = creditoEsperado(m);
  const nomeDa = (fichaId: number) => fichas.find(f => f.id === fichaId)?.nome ?? String(fichaId);
  const bloqueio = ligados.find(c => fechado(c.fichaId, c.competencia));
  if (!esperado) {
    if (!ligados.length) return { tipo: 'nada' };
    return bloqueio ? { tipo: 'fechado', competencia: bloqueio.competencia, socio: nomeDa(bloqueio.fichaId) } : { tipo: 'remover', ids: ligados.map(c => c.id) };
  }
  // Sem sócio no lançamento (nem escolhido, nem na descrição): vale a ficha do crédito que já existe.
  if (!esperado.socio && ligados[0]) esperado.socio = nomeDa(ligados[0].fichaId);
  if (!esperado.socio) return { tipo: 'sem_socio' };
  const ficha = fichas.find(f => normalizar(f.nome) === normalizar(esperado.socio));
  if (!ficha) return { tipo: 'sem_socio' };
  const [atual, ...repetidos] = ligados;
  const igual = !!atual && atual.fichaId === ficha.id && atual.competencia === esperado.competencia && cent(atual.valor) === esperado.valor && dia(atual.data) === esperado.data;
  if (igual && !repetidos.length) return { tipo: 'nada' };
  if (bloqueio) return { tipo: 'fechado', competencia: bloqueio.competencia, socio: nomeDa(bloqueio.fichaId) };
  if (fechado(ficha.id, esperado.competencia)) return { tipo: 'fechado', competencia: esperado.competencia, socio: ficha.nome };
  if (repetidos.length) return { tipo: 'remover', ids: repetidos.map(c => c.id) }; // depois deste passo, sincronizar de novo ajusta o que ficou
  if (!atual) return { tipo: 'criar', credito: esperado, fichaId: ficha.id };
  return { tipo: 'atualizar', id: atual.id, credito: esperado, fichaId: ficha.id };
}

// ---------- Conferência (Fichas) ----------

export type DivergenciaFicha =
  | { tipo: 'sem_credito'; competencia: string; lancamento: Partial<Movimento>; socio: string; valor: number }
  | { tipo: 'credito_diferente'; competencia: string; lancamento: Partial<Movimento>; credito: CreditoGravado; socio: string; valor: number; motivo: string }
  | { tipo: 'credito_sem_lancamento'; competencia: string; credito: CreditoGravado; motivo: string };

/** Lançamentos "Ficha Sócio" sem o crédito certo e créditos (com [ref:...]) sem lançamento que os gere, por competência.
 *  Créditos lançados à mão, sem [ref:...], não entram (não são de lançamento). */
export function conferirCreditosDeFicha(lancamentos: Partial<Movimento>[], creditos: CreditoGravado[], fichas: { id: number; nome: string }[]): DivergenciaFicha[] {
  const out: DivergenciaFicha[] = [];
  const usados = new Set<number>();
  const comRef = creditos.filter(c => refDoCredito(c.descricao));
  for (const m of lancamentos) {
    if (!ehContaFicha(m.banco)) continue;
    const ligados = creditosDoLancamento(m, comRef);
    ligados.forEach(c => usados.add(c.id));
    const esperado = creditoEsperado(m);
    if (!esperado) {
      for (const c of ligados) out.push({ tipo: 'credito_sem_lancamento', competencia: c.competencia, credito: c, motivo: 'O lançamento não gera crédito (retirada, reembolso ou valor zerado)' });
      continue;
    }
    if (!ligados.length) { out.push({ tipo: 'sem_credito', competencia: esperado.competencia, lancamento: m, socio: esperado.socio, valor: esperado.valor }); continue; }
    const [atual, ...repetidos] = ligados;
    // Sem sócio no lançamento: vale a ficha do crédito existente (não é divergência).
    const ficha = esperado.socio ? fichas.find(f => normalizar(f.nome) === normalizar(esperado.socio)) : fichas.find(f => f.id === atual.fichaId);
    const socio = esperado.socio || ficha?.nome || '';
    const motivos = [
      ficha && atual.fichaId !== ficha.id ? `ficha de outro sócio (${fichas.find(f => f.id === atual.fichaId)?.nome ?? atual.fichaId})` : '',
      cent(atual.valor) !== esperado.valor ? 'valor diferente' : '',
      atual.competencia !== esperado.competencia ? 'competência diferente' : '',
      repetidos.length ? `${repetidos.length + 1} créditos para o mesmo lançamento` : '',
    ].filter(Boolean);
    if (motivos.length) out.push({ tipo: 'credito_diferente', competencia: esperado.competencia, lancamento: m, credito: atual, socio, valor: esperado.valor, motivo: motivos.join(', ') });
  }
  for (const c of comRef) if (!usados.has(c.id)) out.push({ tipo: 'credito_sem_lancamento', competencia: c.competencia, credito: c, motivo: 'Nenhum lançamento "Ficha Sócio" com esta referência' });
  return out.sort((a, b) => b.competencia.localeCompare(a.competencia));
}
