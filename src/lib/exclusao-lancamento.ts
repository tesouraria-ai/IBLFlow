// Exclusão de lançamento pela tela (Contas a Pagar / Receitas).
// - Criados no app (manual): regra de sempre — só o administrador exclui, e nunca um conciliado com item do extrato.
// - Vindos da importação (planilha "IMPORT-…" ou extrato), motivo obrigatório (mínimo de 10 caracteres):
//     analista: só os não conciliados (status ≠ conciliado, sem conciliadoCom e sem vínculo com o extrato) ou ainda sem
//     data de pagamento; administrador: qualquer um, inclusive conciliado (correção), com aviso. Ao excluir um
//     conciliado, só ele sai da conciliação: a contraparte direta volta a pendente (ou o vínculo passa para outro
//     lançamento do mesmo grupo); o resto da conciliação fica como está.
// - Em lote ("Excluir selecionados"): só o administrador. Conciliado com vínculo (conciliadoCom de extrato/planilha
//   ou item do extrato vinculado a um lançamento) não é excluído: fica de fora, listado no aviso; os demais são
//   excluídos. Registro de cada exclusão e um resumo do lote em atividades; o DELETE também vai para a auditoria (gatilho).
// Registro em atividades (tipo 'exclusao'): quem, quando, motivo, importado, conciliado e os dados. A tabela auditoria
// também registra o DELETE pelo gatilho.
import { supabase } from '@/integrations/supabase/client';
import { acompanharFichaSocio, tocaFichaSocio } from './ficha-credito-cliente';
import type { Movimento } from './types';
import { aplicarConciliacaoDoCadastro } from './conciliacao-automatica';

export const AVISO_IMPORTACAO = 'Este lançamento veio da importação; ajuste pela importação ou pela conciliação';
export const AVISO_CONCILIADO = 'Este lançamento está conciliado com um item do extrato; desfaça a conciliação antes de excluir';
export const CONFIRMACAO = 'Excluir este lançamento? Esta ação não pode ser desfeita';
/** Importado conciliado (conciliadoCom preenchido e com data de pagamento): o analista não exclui. */
export const AVISO_IMPORTADO_CONCILIADO = 'Este lançamento está conciliado. Desfaça a conciliação antes de excluir.';
export const SO_ADMIN = 'Somente o administrador pode excluir lançamentos.';
export const SO_ADMIN_MANUAL = 'Somente o administrador pode excluir lançamentos criados no app.';
export const MOTIVO_MINIMO = 10;
export const AVISO_MOTIVO = `Informe o motivo da exclusão (mínimo de ${MOTIVO_MINIMO} caracteres).`;
export const motivoValido = (motivo?: string | null) => String(motivo ?? '').trim().length >= MOTIVO_MINIMO;
export const AVISO_BANCO_NEGOU = 'O banco não permitiu a exclusão (a regra de acesso do banco só deixa o administrador excluir). Nada foi excluído.';

/** Identificação da conciliação do lançamento (conciliadoCom, ou o lançamento a que o item do extrato está vinculado). */
export const identificacaoConciliacao = (m: Partial<Movimento>) => String((m as any)?.conciliadoCom || (m as any)?.vinculadoA || '').trim();
/** Aviso do administrador antes de excluir um importado conciliado. */
export const avisoExclusaoConciliado = (m: Partial<Movimento>) =>
  `Este lançamento está conciliado. Ao excluir, ele sai da conciliação ${identificacaoConciliacao(m)}. Confirme.`;

/** Criado manualmente (Novo Lançamento): origem manual e lote "MANUAL-…" (ou sem lote). Planilha e extrato não. */
export function ehLancamentoManual(m: Partial<Movimento> | null | undefined): boolean {
  if (!m || m.origem === 'extrato') return false;
  const lote = String((m as any).lote ?? '');
  return !lote || lote.startsWith('MANUAL-');
}

/** Conciliado com um item do extrato (não conta o "conciliado sem banco", marcado MANUAL-…). */
export function conciliadoComExtrato(m: Partial<Movimento> | null | undefined): boolean {
  const com = String((m as any)?.conciliadoCom ?? '');
  return !!(m as any)?.vinculadoA || (!!com && !com.startsWith('MANUAL-'));
}

const temData = (d?: string | null) => /^\d{4}-\d{2}-\d{2}/.test(String(d ?? ''));

/** Importado em conciliação: status conciliado, conciliadoCom preenchido ou vínculo com item do extrato. */
export const importadoConciliado = (m: Partial<Movimento> | null | undefined) =>
  !!m && (m.status === 'conciliado' || !!String((m as any).conciliadoCom ?? '').trim() || !!(m as any).vinculadoA);

/** Importado que o analista pode excluir: ainda sem data de pagamento, ou não conciliado. */
export function importadoLiberado(m: Partial<Movimento> | null | undefined): boolean {
  if (!m) return false;
  return !temData(m.dataPagamento) || !importadoConciliado(m);
}

/** `conciliado`: importado conciliado com data de pagamento (só o administrador exclui, com o aviso). */
export type RegraExclusao = { ok: true; importado: boolean; conciliado: boolean } | { ok: false; motivo: string };

/** Pode excluir? Manual: regra de sempre (o botão aparece; só o administrador confirma). Importado: analista só os
 *  liberados (importadoLiberado); administrador qualquer um (conciliado = true pede o aviso). */
export function podeExcluir(m: Partial<Movimento> | null | undefined, opcoes: { isAdmin?: boolean } = {}): RegraExclusao {
  if (ehLancamentoManual(m)) return conciliadoComExtrato(m) ? { ok: false, motivo: AVISO_CONCILIADO } : { ok: true, importado: false, conciliado: false };
  if (importadoLiberado(m)) return { ok: true, importado: true, conciliado: false };
  if (opcoes.isAdmin) return { ok: true, importado: true, conciliado: true };
  return { ok: false, motivo: AVISO_IMPORTADO_CONCILIADO };
}

/** Mostra o botão Excluir? Manual: sempre (regra de sempre). Importado: só quando o usuário pode excluir. */
export const mostraBotaoExcluir = (m: Partial<Movimento> | null | undefined, isAdmin: boolean) => ehLancamentoManual(m) || podeExcluir(m, { isAdmin }).ok;

/** O usuário pode concluir a exclusão (inclui a exigência de administrador nos manuais). */
function permitidoAoUsuario(m: Movimento, isAdmin: boolean): RegraExclusao {
  const r = podeExcluir(m, { isAdmin });
  if (r.ok && !r.importado && !isAdmin) return { ok: false, motivo: SO_ADMIN_MANUAL };
  return r;
}

// ---------- Sair da conciliação ----------

type M = Partial<Movimento> & Record<string, any>;
const loteDoServidor = (k: string) => /^(MANUAL|LOTE)-/.test(k);
/** Campos que deixam um lançamento interno pendente (valor original restaurado, quando houver). */
const internoPendente = (m: M): Record<string, unknown> => ({
  status: 'pendente', conciliadoCom: undefined, conciliadoPor: undefined, conciliadoEm: undefined, conciliacaoManual: undefined,
  ...(m.valorOriginal !== undefined ? { valor: Number(m.valorOriginal), valorOriginal: undefined } : {}),
});
/** Campos que devolvem o item do extrato aos pendentes (valor original restaurado). */
const extratoPendente = (e: M): Record<string, unknown> => ({
  status: 'pendente', vinculadoA: undefined, conciliadoCom: undefined, conciliadoPor: undefined, conciliadoEm: undefined, mescladoEm: undefined,
  valor: Number(e.valorOriginal ?? e.valor), valorOriginal: undefined,
});
export type AjusteDaSaida = { id: string; campos: Record<string, unknown>; acao: 'pendente' | 'novo_vinculo' };

/** Ao excluir `m`, o que muda nos outros itens da conciliação para que só ele saia dela: a contraparte direta (1:1) volta
 *  a pendente; item do extrato vinculado a `m` num grupo passa para outro lançamento do grupo (ou volta a pendente se
 *  não houver). O resto do grupo não muda. `relacionados` = itens que podem estar na mesma conciliação. */
export function saidaDaConciliacao(m: M, relacionados: M[]): AjusteDaSaida[] {
  const id = String(m.id);
  const k = String(m.conciliadoCom ?? '');
  const outros = (relacionados ?? []).filter(x => x && String(x.id) !== id);
  const ajustes: AjusteDaSaida[] = [];
  if (m.origem === 'extrato') {
    // Item do extrato: o interno 1:1 (conciliadoCom = este item) volta a pendente. Em grupo, nada muda.
    const alvo = String(m.vinculadoA ?? '');
    for (const x of outros) if (x.origem !== 'extrato' && String(x.id) === alvo && String(x.conciliadoCom ?? '') === id) ajustes.push({ id: String(x.id), campos: internoPendente(x), acao: 'pendente' });
    return ajustes;
  }
  for (const e of outros.filter(x => x.origem === 'extrato' && String(x.vinculadoA ?? '') === id)) {
    const grupo = String(e.conciliadoCom ?? '');
    const doGrupo = grupo && grupo !== id && !loteDoServidor(grupo)
      ? outros.find(x => x.origem !== 'extrato' && String(x.conciliadoCom ?? '') === grupo) : undefined;
    ajustes.push(doGrupo ? { id: String(e.id), campos: { vinculadoA: String(doGrupo.id) }, acao: 'novo_vinculo' } : { id: String(e.id), campos: extratoPendente(e), acao: 'pendente' });
  }
  // Interno 1:1 cujo par é um item do extrato que não aponta de volta (vínculo só de um lado): libera o item.
  if (k && !loteDoServidor(k)) {
    const par = outros.find(x => x.origem === 'extrato' && String(x.id) === k && !ajustes.some(a => a.id === String(x.id)));
    if (par && (!par.vinculadoA || String(par.vinculadoA) === id)) ajustes.push({ id: String(par.id), campos: extratoPendente(par), acao: 'pendente' });
  }
  return ajustes;
}

/** Itens que podem estar na mesma conciliação de `m` (no banco). */
async function carregarRelacionados(m: M): Promise<M[]> {
  const id = String(m.id);
  const filtros = [`dados->>vinculadoA.eq.${id}`, `dados->>conciliadoCom.eq.${id}`];
  const k = String(m.conciliadoCom ?? ''); const v = String(m.vinculadoA ?? '');
  if (k) { filtros.push(`id.eq.${k}`); if (!loteDoServidor(k)) filtros.push(`dados->>conciliadoCom.eq.${k}`); }
  if (v) filtros.push(`id.eq.${v}`);
  const { data, error } = await (supabase.from('movimentos') as any).select('id, dados').or(filtros.join(','));
  if (error) throw new Error(`Não foi possível ler a conciliação: ${[error.code, error.message].filter(Boolean).join(': ')}`);
  return (data ?? []).map((r: any) => ({ ...(r.dados ?? {}), id: String(r.id) }));
}

/** Grava os ajustes da saída da conciliação (mesclando nos dados). Devolve os lançamentos atualizados. */
async function gravarSaida(ajustes: AjusteDaSaida[], relacionados: M[]): Promise<Movimento[]> {
  const atualizados: Movimento[] = [];
  for (const a of ajustes) {
    const atual = relacionados.find(x => String(x.id) === a.id) ?? { id: a.id };
    const base: Record<string, unknown> = { ...atual, ...a.campos };
    for (const [c, v] of Object.entries(base)) if (v === undefined) delete base[c];
    const novo = await aplicarConciliacaoDoCadastro(base, a.id) as Record<string, unknown>;
    const { error } = await supabase.from('movimentos').update({ dados: novo as any, updated_at: new Date().toISOString() }).eq('id', a.id);
    if (error) throw new Error(`Lançamento excluído, mas não foi possível tirar ${a.id} da conciliação: ${[error.code, error.message].filter(Boolean).join(': ')}`);
    atualizados.push(novo as unknown as Movimento);
  }
  return atualizados;
}

// ---------- Registro ----------

/** Dados do lançamento gravados no registro da exclusão. */
export const dadosDaExclusao = (m: Partial<Movimento>) => ({
  id: String(m.id ?? ''), item: m.item ?? '', valor: m.valor, data: m.dataPagamento || m.dataVencimento || m.dataLancamento || '',
  dataPagamento: m.dataPagamento ?? '', dataVencimento: m.dataVencimento ?? '', banco: m.banco ?? '', plano: m.planoContas ?? '',
  classificacao: m.classificacao ?? '', status: m.status ?? '', conciliadoCom: (m as any).conciliadoCom ?? '', vinculadoA: (m as any).vinculadoA ?? '',
  origem: m.origem ?? '', lote: (m as any).lote ?? '',
});

const quemExcluiu = (user: any) => String(user?.user_metadata?.nome || user?.phone || user?.email || user?.id || 'desconhecido');
const registroDeExclusao = (m: Movimento, user: any, quando: string, motivo: string, lote: boolean, saida: AjusteDaSaida[]) => {
  const id = `EXCLUSAO-${m.id}-${Date.now()}`;
  const importado = !ehLancamentoManual(m);
  return {
    id, tipo: 'exclusao', data: quando.slice(0, 10), quando, usuarioId: user?.id ?? null, usuario: quemExcluiu(user),
    descricao: `Lançamento excluído${lote ? ' (lote)' : ''}: ${m.item ?? ''} (${m.banco ?? ''}, ${m.valor})`, conta: m.banco ?? '', quantidade: 1, status: 'Excluído',
    ...(motivo ? { motivo } : {}), importado, conciliado: importado ? importadoConciliado(m) : conciliadoComExtrato(m),
    ...(saida.length ? { saiuDaConciliacao: { conciliacao: identificacaoConciliacao(m), ajustes: saida.map(a => ({ id: a.id, acao: a.acao })) } } : {}),
    excluido: dadosDaExclusao(m), lancamento: m,
  };
};

/** Apaga no banco e confere que apagou (a regra de acesso do banco pode recusar em silêncio: 0 linhas). */
async function apagar(ids: string[]): Promise<void> {
  const consulta = (supabase.from('movimentos') as any).delete({ count: 'exact' });
  const { error, count } = await (ids.length === 1 ? consulta.eq('id', ids[0]) : consulta.in('id', ids));
  if (error) throw new Error(`Não foi possível excluir: ${[error.code, error.message].filter(Boolean).join(': ')}`);
  if (typeof count === 'number' && count < ids.length) throw new Error(count === 0 ? AVISO_BANCO_NEGOU : `O banco excluiu só ${count} de ${ids.length}; confira a regra de acesso do banco.`);
}

/** Exclui um lançamento e registra a exclusão. Importado: motivo obrigatório; conciliado (só administrador): só ele sai
 *  da conciliação. Devolve os lançamentos alterados ao sair da conciliação (para atualizar a tela). */
export async function excluirLancamento(m: Movimento, isAdmin: boolean, motivo = ''): Promise<{ atualizados: Movimento[] }> {
  const r = permitidoAoUsuario(m, isAdmin);
  if (!r.ok) throw new Error(r.motivo);
  if (r.importado && !motivoValido(motivo)) throw new Error(AVISO_MOTIVO);
  const { data: { user } } = await supabase.auth.getUser();
  // Ligado a item do extrato: só ele sai da conciliação (a contraparte é liberada).
  const sairDaConciliacao = r.importado && conciliadoComExtrato(m);
  const relacionados = sairDaConciliacao ? await carregarRelacionados(m as M) : [];
  const saida = sairDaConciliacao ? saidaDaConciliacao(m as M, relacionados) : [];
  await apagar([String(m.id)]);
  if (tocaFichaSocio(m)) void acompanharFichaSocio(String(m.id), m); // o crédito na ficha sai junto
  const atualizados = await gravarSaida(saida, relacionados);
  const registro = registroDeExclusao(m, user, new Date().toISOString(), String(motivo ?? '').trim(), false, saida);
  const { error: e2 } = await supabase.from('atividades').insert({ id: registro.id, dados: registro as any });
  if (e2) throw new Error(`Lançamento excluído, mas a auditoria não foi gravada: ${[e2.code, e2.message].filter(Boolean).join(': ')}`);
  return { atualizados };
}

// ---------- Exclusão em lote ----------
export type IgnoradoNaExclusao = { lancamento: Movimento; motivo: string };

export const SO_ADMIN_LOTE = 'Somente o administrador exclui lançamentos em lote.';
export const MOTIVO_VINCULO = 'Conciliado com vínculo (extrato/planilha): desfaça a conciliação para excluir';

/** Conciliado com vínculo: conciliadoCom de um item do extrato ou da planilha (não o "conciliado sem banco",
 *  MANUAL-…), ou item do extrato vinculado a um lançamento. */
export const temVinculoDeConciliacao = (m: Partial<Movimento> | null | undefined) => conciliadoComExtrato(m);

/** Separa o que será excluído do que fica (com o motivo). Em lote: só o administrador; conciliado com vínculo fica. */
export function separarExclusaoEmLote(lancamentos: Movimento[], isAdmin = false): { excluir: Movimento[]; ignorados: IgnoradoNaExclusao[] } {
  const excluir: Movimento[] = [];
  const ignorados: IgnoradoNaExclusao[] = [];
  for (const m of lancamentos ?? []) {
    if (!isAdmin) { ignorados.push({ lancamento: m, motivo: SO_ADMIN_LOTE }); continue; }
    if (temVinculoDeConciliacao(m)) { ignorados.push({ lancamento: m, motivo: MOTIVO_VINCULO }); continue; }
    const r = permitidoAoUsuario(m, isAdmin);
    if (r.ok) excluir.push(m); else ignorados.push({ lancamento: m, motivo: r.motivo });
  }
  return { excluir, ignorados };
}

/** Resumo dos não permitidos por motivo: "1 conciliado(s), 2 criado(s) no app (só administrador)". */
export function resumoIgnorados(ignorados: IgnoradoNaExclusao[]): string {
  const conc = ignorados.filter(i => i.motivo === AVISO_CONCILIADO || i.motivo === AVISO_IMPORTADO_CONCILIADO || i.motivo === MOTIVO_VINCULO).length;
  const adm = ignorados.filter(i => i.motivo === SO_ADMIN_MANUAL || i.motivo === SO_ADMIN || i.motivo === SO_ADMIN_LOTE).length;
  const imp = ignorados.filter(i => i.motivo === AVISO_IMPORTACAO).length;
  return [conc && `${conc} conciliado(s)`, adm && `${adm} criado(s) no app (só administrador)`, imp && `${imp} vindo(s) da importação`].filter(Boolean).join(', ');
}

/** Exclusão em lote (só administrador): exclui os permitidos e mantém os conciliados com vínculo (devolvidos em
 *  `mantidos`). Com algum importado: motivo obrigatório. Registra cada exclusão e um resumo do lote. */
export async function excluirEmLote(lancamentos: Movimento[], isAdmin: boolean, motivo = ''): Promise<{ excluidos: string[]; atualizados: Movimento[]; mantidos: IgnoradoNaExclusao[] }> {
  if (!isAdmin) throw new Error(SO_ADMIN_LOTE);
  const { excluir, ignorados } = separarExclusaoEmLote(lancamentos, isAdmin);
  if (!excluir.length) return { excluidos: [], atualizados: [], mantidos: ignorados };
  if (excluir.some(m => !ehLancamentoManual(m)) && !motivoValido(motivo)) throw new Error(AVISO_MOTIVO);
  const { data: { user } } = await supabase.auth.getUser();
  const ids = new Set(excluir.map(m => String(m.id)));
  // Saída da conciliação dos importados conciliados (só administrador chega aqui com eles); itens do próprio lote não.
  const saidas = new Map<string, { saida: AjusteDaSaida[]; relacionados: M[] }>();
  for (const m of excluir) {
    if (ehLancamentoManual(m) || !conciliadoComExtrato(m)) continue;
    const relacionados = (await carregarRelacionados(m as M)).filter(x => !ids.has(String(x.id)));
    saidas.set(String(m.id), { saida: saidaDaConciliacao(m as M, relacionados), relacionados });
  }
  const excluidos: string[] = [];
  const atualizados: Movimento[] = [];
  for (let i = 0; i < excluir.length; i += 200) {
    const parte = excluir.slice(i, i + 200);
    await apagar(parte.map(m => String(m.id)));
    excluidos.push(...parte.map(m => String(m.id)));
    for (const m of parte) if (tocaFichaSocio(m)) void acompanharFichaSocio(String(m.id), m); // o crédito na ficha sai junto
    const quando = new Date().toISOString();
    for (const m of parte) { const s = saidas.get(String(m.id)); if (s) atualizados.push(...await gravarSaida(s.saida, s.relacionados)); }
    const registros = parte.map(m => { const dados = registroDeExclusao(m, user, quando, String(motivo ?? '').trim(), true, saidas.get(String(m.id))?.saida ?? []); return { id: dados.id, dados: dados as any }; });
    const { error: e2 } = await supabase.from('atividades').insert(registros);
    if (e2) throw new Error(`Lançamentos excluídos, mas a auditoria não foi gravada: ${[e2.code, e2.message].filter(Boolean).join(': ')}`);
  }
  // Resumo do lote: quantidade, total e os mantidos (conciliados com vínculo), com o motivo.
  const quando = new Date().toISOString();
  const total = Math.round(excluir.reduce((t, m) => t + Math.abs(Number(m.valor) || 0), 0) * 100) / 100;
  const resumo = {
    id: `EXCLUSAO-LOTE-${Date.now()}`, tipo: 'exclusao', data: quando.slice(0, 10), quando, usuarioId: user?.id ?? null, usuario: quemExcluiu(user),
    descricao: `Exclusão em lote: ${excluidos.length} lançamento(s), total ${total.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${ignorados.length ? `; ${ignorados.length} mantido(s) (conciliados com vínculo)` : ''}`,
    conta: '-', quantidade: excluidos.length, status: 'Excluído', ...(String(motivo ?? '').trim() ? { motivo: String(motivo).trim() } : {}),
    lote: { excluidos, total, mantidos: ignorados.map(i => ({ id: String(i.lancamento.id), motivo: i.motivo, conciliadoCom: identificacaoConciliacao(i.lancamento) })) },
  };
  const { error: e3 } = await supabase.from('atividades').insert({ id: resumo.id, dados: resumo as any });
  if (e3) throw new Error(`Lançamentos excluídos, mas o resumo do lote não foi gravado: ${[e3.code, e3.message].filter(Boolean).join(': ')}`);
  return { excluidos, atualizados, mantidos: ignorados };
}
