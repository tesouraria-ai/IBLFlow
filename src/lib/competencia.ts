// Competência: formato único AAAA-MM em todas as comparações (movimentos.competencia, fichas_lancamentos,
// fichas_ajustes_mes e seletores). Converter só na entrada (normalizarCompetencia) e na exibição (exibirCompetencia).

/** Aceita "2026-09", "2026/9", "09/2026", "9/2026", "09-2026", "2026-09-15" (data) → "2026-09". Inválido → ''. */
export function normalizarCompetencia(valor: unknown): string {
  const s = String(valor ?? '').trim();
  if (!s) return '';
  let a: string | undefined; let m: string | undefined;
  const anoMes = s.match(/^(\d{4})[-/](\d{1,2})(?:[-/]\d{1,2}(?:[T ].*)?)?$/);
  const mesAno = s.match(/^(\d{1,2})[-/](\d{4})$/);
  if (anoMes) [a, m] = [anoMes[1], anoMes[2]];
  else if (mesAno) [a, m] = [mesAno[2], mesAno[1]];
  const n = Number(m);
  if (!a || !(n >= 1 && n <= 12)) return '';
  return `${a}-${String(n).padStart(2, '0')}`;
}

/** "2026-09" (ou "09/2026") → "09/2026" para exibir. */
export function exibirCompetencia(valor: unknown): string {
  const c = normalizarCompetencia(valor);
  return c ? `${c.slice(5, 7)}/${c.slice(0, 4)}` : '-';
}

/** Mesma competência, aceitando os dois formatos. */
export function mesmaCompetencia(a: unknown, b: unknown): boolean {
  const x = normalizarCompetencia(a);
  return !!x && x === normalizarCompetencia(b);
}

/** Competência de um lançamento: o campo competencia (qualquer dos formatos); sem ele, o mês do pagamento,
 *  do vencimento ou do lançamento. */
export function competenciaDoLancamento(m: { competencia?: unknown; dataPagamento?: unknown; dataVencimento?: unknown; dataLancamento?: unknown } | null | undefined): string {
  if (!m) return '';
  return normalizarCompetencia(m.competencia)
    || [m.dataPagamento, m.dataVencimento, m.dataLancamento].map(normalizarCompetencia).find(Boolean) || '';
}

/** Opções de competência dos formulários de lançamento: os próximos `futuros` meses, o mês atual e os `passados − 1`
 *  anteriores (padrão: 2 à frente + últimos 12), do mais recente ao mais antigo, em AAAA-MM. Inclui o valor atual se
 *  estiver fora da faixa, para não perdê-lo ao editar. */
export function opcoesCompetencia(atual?: string | null, hoje: Date = new Date(), passados = 12, futuros = 2): string[] {
  const lista: string[] = [];
  for (let i = futuros; i > -passados; i--) {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() + i, 1);
    lista.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  const v = normalizarCompetencia(atual);
  return v && !lista.includes(v) ? [v, ...lista] : lista;
}

/** Competência do formulário a partir do vencimento. REGRA: o vencimento preenche a competência (mês do vencimento)
 *  enquanto o usuário não a escolheu à mão; depois de uma escolha manual, mudar o vencimento NÃO altera a competência
 *  (a escolha manual prevalece) — o usuário pode voltar ao automático com "usar mês do vencimento". */
export function competenciaAoMudarVencimento(estado: { competencia: string; manual: boolean }, novoVencimento: string): { competencia: string; manual: boolean } {
  if (estado.manual) return estado;
  return { competencia: normalizarCompetencia(novoVencimento) || estado.competencia, manual: false };
}
