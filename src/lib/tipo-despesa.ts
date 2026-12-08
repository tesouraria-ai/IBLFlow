// Tipo de despesa (Fixa | Variável | Não definido). A escolha é POR LANÇAMENTO: o mesmo plano tem despesas fixas e
// variáveis. Padrão: Não definido (ausente ou ''); o analista escolhe depois, e a escolha não é obrigatória.
// Lembrança: ao escolher o tipo à mão, guarda-se (fornecedor + plano) no catálogo que já existe (tipo
// `tipo_despesa_escolha`, uma linha por chave, como as escolhas do SISGP). Lançamento NOVO e importado do mesmo fornecedor
// e plano herda essa escolha; sem ela, herda o "Tipo de despesa padrão" do plano (só se o plano tiver um). Herança só na
// criação: nunca sobrescreve um lançamento que já tem tipoDespesa.
// A lembrança é gravada SÓ pelo servidor (tipo-despesa.functions.ts): a tabela catalogos aceita INSERT/UPDATE/DELETE
// só de administrador, então o analista não grava direto pelo navegador.

export const TIPOS_DESPESA = ['fixa', 'variavel'] as const;
export type TipoDespesa = (typeof TIPOS_DESPESA)[number];
/** Valor gravado no lançamento: 'fixa' | 'variavel' | '' (Não definido). */
export type TipoDespesaValor = TipoDespesa | '';

export const TIPO_CATALOGO_TIPO_DESPESA = 'tipo_despesa_escolha';
export const ROTULO_TIPO_DESPESA: Record<TipoDespesa, string> = { fixa: 'Fixa', variavel: 'Variável' };
export const ROTULO_NAO_DEFINIDO = 'Não definido';

/** Filtro "Tipo de despesa" da tela: Todos, cada tipo, ou Não definido. */
export type FiltroTipoDespesa = 'Todos' | TipoDespesa | 'nao_definido';
export const FILTROS_TIPO_DESPESA: { valor: FiltroTipoDespesa; rotulo: string }[] = [
  { valor: 'Todos', rotulo: 'Todos' }, { valor: 'fixa', rotulo: 'Fixa' }, { valor: 'variavel', rotulo: 'Variável' }, { valor: 'nao_definido', rotulo: ROTULO_NAO_DEFINIDO },
];

/** Tipo válido ou null (qualquer outro valor, inclusive '' e ausente, é Não definido). */
export function tipoValido(v: unknown): TipoDespesa | null {
  return v === 'fixa' || v === 'variavel' ? v : null;
}

/** Tipo do lançamento: 'fixa' | 'variavel', ou null = Não definido. Função para uso futuro (ex.: orçamento). */
export function tipoDeDespesa(m: { tipoDespesa?: unknown } | null | undefined): TipoDespesa | null {
  return tipoValido(m?.tipoDespesa);
}

/** Texto da coluna/exportação: "Fixa", "Variável" ou "Não definido". */
export function rotuloTipoDespesa(m: { tipoDespesa?: unknown } | null | undefined): string {
  const t = tipoDeDespesa(m);
  return t ? ROTULO_TIPO_DESPESA[t] : ROTULO_NAO_DEFINIDO;
}

/** Passa o filtro da tela? */
export function passaFiltroTipoDespesa(m: { tipoDespesa?: unknown } | null | undefined, filtro: FiltroTipoDespesa): boolean {
  if (filtro === 'Todos') return true;
  if (filtro === 'nao_definido') return tipoDeDespesa(m) === null;
  return tipoDeDespesa(m) === filtro;
}

import { dadosParaPagamento } from './aprovacoes-regras';
import { movimentosComDadosNormalizados } from './dados-gravacao';

/** Texto para comparar (sem acento, espaços juntos, maiúsculas). */
const normalizar = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();

/** Fornecedor para a lembrança: o código do fornecedor ("123 - NOME …", SISGP e IXC); senão o favorecido extraído
 *  como no resto do app (dadosParaPagamento) da primeira linha; senão a primeira linha. '' = sem fornecedor identificável. */
export function fornecedorDoTipo(item: unknown): string {
  const texto = String(item ?? '');
  const codigo = texto.match(/^\s*(\d+)\s*-/)?.[1];
  if (codigo) return `c:${codigo}`;
  const primeiraLinha = texto.split(/\r?\n/)[0] ?? '';
  const favorecido = dadosParaPagamento(primeiraLinha).favorecido || primeiraLinha;
  const nome = normalizar(favorecido).slice(0, 60).trim();
  return nome ? `t:${nome}` : '';
}

/** Chave da lembrança: fornecedor + plano (nome do plano, sem acento). */
export const chaveTipoDespesa = (fornecedor: string, plano: string) => `${fornecedor}|${normalizar(plano)}`;

/** Escolhas lembradas (chave → tipo) a partir das linhas do catálogo `tipo_despesa_escolha`. */
export function escolhasDoCatalogo(linhas: ({ dados?: any } | null | undefined)[]): Record<string, TipoDespesa> {
  const saida: Record<string, TipoDespesa> = {};
  for (const l of linhas) {
    const d = l?.dados ?? {};
    const tipo = tipoValido(d.tipoDespesa);
    if (d.chave && tipo) saida[String(d.chave)] = tipo;
  }
  return saida;
}

/** Tipo padrão dos planos (nome do plano, sem acento → tipo). Plano sem tipo padrão (ou misto) não entra. */
export function planosComTipoPadrao(planos: ({ nome?: unknown; tipoDespesaPadrao?: unknown } | null | undefined)[]): Record<string, TipoDespesa> {
  const saida: Record<string, TipoDespesa> = {};
  for (const p of planos) {
    const tipo = tipoValido(p?.tipoDespesaPadrao);
    if (p?.nome && tipo) saida[normalizar(p.nome)] = tipo;
  }
  return saida;
}

/** O que a herança usa: escolhas lembradas e tipos padrão dos planos. */
export type ContextoTipoDespesa = { escolhas: Record<string, TipoDespesa>; planoPadrao: Record<string, TipoDespesa> };
export const CONTEXTO_TIPO_VAZIO: ContextoTipoDespesa = { escolhas: {}, planoPadrao: {} };

/** Tipo que um lançamento NOVO herda: a lembrança de fornecedor + plano, senão o tipo padrão do plano. Sem plano, nada. */
export function tipoHerdado(p: { item?: unknown; planoContas?: unknown }, ctx: ContextoTipoDespesa): { tipo: TipoDespesa; origem: 'lembrado' | 'plano' } | null {
  const plano = normalizar(p.planoContas);
  if (!plano) return null;
  const fornecedor = fornecedorDoTipo(p.item);
  const lembrado = fornecedor ? ctx.escolhas[chaveTipoDespesa(fornecedor, plano)] : undefined;
  if (lembrado) return { tipo: lembrado, origem: 'lembrado' };
  const padrao = ctx.planoPadrao[plano];
  return padrao ? { tipo: padrao, origem: 'plano' } : null;
}

/** Campos a acrescentar num lançamento NOVO (criação). Nunca sobrescreve: se já tem tipoDespesa, devolve {}. */
export function camposHerdadosNovo(dados: Record<string, any>, ctx: ContextoTipoDespesa): Record<string, unknown> {
  if (dados && Object.prototype.hasOwnProperty.call(dados, 'tipoDespesa')) return {};
  const h = tipoHerdado(dados ?? {}, ctx);
  return h ? { tipoDespesa: h.tipo, tipoDespesaManual: false, tipoDespesaOrigem: h.origem } : {};
}

/** Campos da escolha à mão (edição, Novo lançamento, lote). Não mexe em nenhum outro campo do lançamento. */
export function camposTipoEscolhido(tipo: TipoDespesaValor, quem: string | null, agora: string): { tipoDespesa: TipoDespesaValor; tipoDespesaManual: true; tipoDespesaPor: string | null; tipoDespesaEm: string } {
  return { tipoDespesa: tipo, tipoDespesaManual: true, tipoDespesaPor: quem ?? null, tipoDespesaEm: agora };
}

/** Valor do campo da tela ("" ou tipo) lido com segurança. */
export function valorDoCampoTipo(v: unknown): TipoDespesaValor {
  return tipoValido(v) ?? '';
}

/** Lê as lembranças do catálogo (cliente do navegador ou do servidor). Só leitura. */
export async function lerLembrancasTipoDespesa(db: any): Promise<Record<string, TipoDespesa>> {
  const { data, error } = await db.from('catalogos').select('dados').eq('tipo', TIPO_CATALOGO_TIPO_DESPESA);
  if (error) throw new Error('Não foi possível ler as lembranças do tipo de despesa.');
  return escolhasDoCatalogo((data ?? []) as any[]);
}

/** Contexto completo para a herança (lembranças + tipo padrão dos planos), numa só leitura do catálogo. */
export async function lerContextoTipoDespesa(db: any): Promise<ContextoTipoDespesa> {
  const { data, error } = await db.from('catalogos').select('tipo, dados').in('tipo', [TIPO_CATALOGO_TIPO_DESPESA, 'plano_despesas', 'plano_personalizado']);
  if (error) throw new Error('Não foi possível ler o tipo de despesa padrão dos planos.');
  const linhas = (data ?? []) as { tipo: string; dados: any }[];
  return {
    escolhas: escolhasDoCatalogo(linhas.filter(l => l.tipo === TIPO_CATALOGO_TIPO_DESPESA)),
    planoPadrao: planosComTipoPadrao(linhas.filter(l => l.tipo !== TIPO_CATALOGO_TIPO_DESPESA).map(l => l.dados)),
  };
}

/** Contexto para herdar na CRIAÇÃO (importações). Falha ao ler as lembranças não impede a criação: segue sem herança
 *  (o lançamento fica em Não definido) e registra o aviso no console. */
export async function contextoParaCriacao(db: any): Promise<ContextoTipoDespesa> {
  try { return await lerContextoTipoDespesa(db); }
  catch (e) { console.warn('[tipo de despesa] lembranças indisponíveis; lançamentos novos sem herança', e); return CONTEXTO_TIPO_VAZIO; }
}

/** Grava a lembrança de uma chave (uma linha por chave: a nova substitui a anterior). Só o servidor chama, com o
 *  cliente administrativo. Devolve false se o banco recusar. */
export async function gravarLembrancaPorChave(db: any, chave: string, tipo: TipoDespesa): Promise<boolean> {
  if (!tipoValido(tipo) || !/^[ct]:[^|]+\|.+$/.test(chave)) return false;
  const { error: erroApagar } = await db.from('catalogos').delete().eq('tipo', TIPO_CATALOGO_TIPO_DESPESA).eq('dados->>chave', chave);
  if (erroApagar) return false;
  const { error } = await db.from('catalogos').insert({ tipo: TIPO_CATALOGO_TIPO_DESPESA, posicao: 0, dados: { chave, tipoDespesa: tipo } });
  return !error;
}

/** Grava o tipo de cada lançamento (lote "Marcar fixa/variável"): uma gravação por linha, ESPERADA (em lotes de 8), com o
 *  lançamento completo como base. Falha de uma linha não para as outras. Devolve os lançamentos gravados (já com o tipo) e
 *  os ids que falharam. Só grava tipoDespesa, quem e quando dentro de dados. */
export async function gravarTipoEmLote<T extends { id: string }>(
  db: any, bases: T[], tipo: TipoDespesaValor, quem: string | null, agora: string, tamanhoLote = 8,
): Promise<{ gravados: (T & Record<string, unknown>)[]; falhas: string[] }> {
  const gravados: (T & Record<string, unknown>)[] = [];
  const falhas: string[] = [];
  for (let i = 0; i < bases.length; i += tamanhoLote) {
    const lote = bases.slice(i, i + tamanhoLote);
    const resultados = await Promise.all(lote.map(async base => {
      const row = { ...base, ...camposTipoEscolhido(tipo, quem, agora) };
      try {
        const { data, error } = await movimentosComDadosNormalizados(db.from('movimentos')).update({ dados: row, updated_at: agora }).eq('id', String(base.id)).select('id');
        return !error && (data ?? []).length > 0 ? row : null;
      } catch { return null; }
    }));
    resultados.forEach((row, j) => (row ? gravados.push(row as T & Record<string, unknown>) : falhas.push(String(lote[j]!.id))));
  }
  return { gravados, falhas };
}

/** Alterações do lote "Marcar fixa / variável" (só o tipo e quem/quando). Lançamentos cancelados e recusados saem
 *  antes, com o motivo; o resto (pago, conciliado, etc.) entra. */
export function planejarLoteTipoDespesa<T extends { id: unknown }>(
  lancamentos: T[], situacao: (m: T) => 'cancelada' | 'recusada' | null,
): { aplicar: T[]; cancelados: number; recusados: number } {
  const aplicar: T[] = []; let cancelados = 0; let recusados = 0;
  for (const m of lancamentos) {
    const s = situacao(m);
    if (s === 'cancelada') cancelados++;
    else if (s === 'recusada') recusados++;
    else aplicar.push(m);
  }
  return { aplicar, cancelados, recusados };
}

/** Aviso do lote: o que foi marcado e o que foi ignorado (com o motivo). */
export function avisoLoteTipoDespesa(tipo: TipoDespesa, marcados: number, cancelados: number, recusados: number): string {
  const partes = [marcados ? `${marcados} lançamento(s) marcados como ${ROTULO_TIPO_DESPESA[tipo]}` : 'Nenhum lançamento marcado'];
  if (cancelados) partes.push(`ignorado(s) ${cancelados} cancelado(s)`);
  if (recusados) partes.push(`ignorado(s) ${recusados} recusado(s)`);
  return partes.join(' · ');
}
