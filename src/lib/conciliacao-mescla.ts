// Mescla da linha do extrato numa conciliação. Uma só implementação para a tela (planejarConciliacao e vincularExtrato) e
// para o servidor (conciliarEmLote): a linha do banco vira só o lado banco, fora do total (vinculadoA = lançamento
// interno pareado), com o valor original guardado e o valor zerado. Módulo sem dependências (evita ciclo de import).

/** Campos da linha do extrato quando ela entra numa conciliação. `vinculadoA` é o lançamento interno pareado (âncora). */
export function camposMesclaExtrato(extrato: { valor?: unknown; valorOriginal?: unknown }, vinculadoA: string, agora: string) {
  return { vinculadoA, valorOriginal: Number(extrato.valorOriginal ?? extrato.valor), valor: 0, mescladoEm: agora };
}

/** Código de conciliação em lote (LOTE-…, do extrato) ou na tela (CONC-…, grupo). Outros valores de conciliadoCom não entram. */
export const CODIGO_CONCILIACAO_EM_LOTE = /^(LOTE|CONC)-/;

/** Linha do extrato conciliada COM outro lançamento (conciliadoCom = LOTE-… ou CONC-…), sem vínculo e ainda com valor:
 *  é o caso que dobra o total do mês (aviso). Linha criada a partir do extrato (sem conciliadoCom) é o próprio
 *  lançamento e não entra; linha mesclada (vinculadoA, valor 0) também não. */
export function extratoConciliadoSemVinculo<T extends { origem?: unknown; status?: unknown; conciliadoCom?: unknown; vinculadoA?: unknown; valor?: unknown }>(movimentos: readonly (T | null | undefined)[] | null | undefined): T[] {
  return (movimentos ?? []).filter((m): m is T => !!m && m.origem === 'extrato' && m.status === 'conciliado'
    && CODIGO_CONCILIACAO_EM_LOTE.test(String(m.conciliadoCom ?? '')) && !m.vinculadoA && Math.abs(Number(m.valor) || 0) > 0.004);
}

/** Linha do extrato com vínculo (vinculadoA) e ainda com valor: o total do mês conta o valor duas vezes (a linha e o
 *  lançamento vinculado). Só para aviso/log; não altera dados. Linha mesclada (valor 0) não entra. */
export function extratoVinculadoComValor<T extends { origem?: unknown; vinculadoA?: unknown; valor?: unknown }>(movimentos: readonly (T | null | undefined)[] | null | undefined): T[] {
  return (movimentos ?? []).filter((m): m is T => !!m && m.origem === 'extrato' && !!m.vinculadoA && Math.abs(Number(m.valor) || 0) > 0.004);
}
