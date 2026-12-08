// Planilha de de-para dos planos do IXC (Sincronização IXC): exportar (uma linha por id de plano dos títulos do
// fn_apagar, com exemplos, a sugestão pelos pares do vínculo e as colunas "Classificação app" / "Plano app" com lista
// suspensa só de despesas) e importar de volta (validação contra o catálogo e prévia antes de gravar).
// Sem rede e sem cliente do Supabase: roda na tela e no servidor.
import type { AbaFormatada, CelulaFormatada } from './xlsx-writer';
import type { XlsxSheetData } from './xlsx-parser';
import { CLASSIFICAR_PELA_DESCRICAO, classificacaoDeDespesa, type AcessoChave, type DeParaPlano, type ExemploPlano, type LinhaPlanoIxc } from './ixc-sincronizacao';

export const ROTULO_ACESSO: Record<AcessoChave, string> = { ibl: 'IBL / NET PARA', mlnet: 'ML NET' };
export const ABA_PLANOS = 'Planos IXC';
export const ABA_LISTAS = 'Listas';
export const CABECALHO_PLANOS = ['Acesso', 'Plano IXC (id)', 'Nome no IXC', 'Qtd títulos', 'Exemplo 1', 'Exemplo 2', 'Exemplo 3',
  'Sugestão do app (Classificação · Plano)', 'Confiança', 'Classificação app', 'Plano app', 'De-para atual'] as const;
/** Confiança mínima para pré-preencher "Classificação app" e "Plano app" com a sugestão. */
export const CONFIANCA_MINIMA = 0.8;

type PlanoCatalogo = { nome: string; categoria: string };
const norm = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const brl = (v: number) => `R$ ${v.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
const dataBr = (d: string) => (/^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
const cmp = (a: string, b: string) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base', numeric: true });

/** Só os planos de despesa do catálogo, sem repetir (mesma classificação e nome), em ordem. */
export function planosDeDespesa(planos: PlanoCatalogo[]): PlanoCatalogo[] {
  const vistos = new Set<string>();
  return (planos ?? []).filter(p => p?.nome && p.categoria && classificacaoDeDespesa(p.categoria))
    .filter(p => { const k = `${norm(p.categoria)}\u0000${norm(p.nome)}`; if (vistos.has(k)) return false; vistos.add(k); return true; })
    .sort((a, b) => cmp(a.categoria, b.categoria) || cmp(a.nome, b.nome));
}

/** "fornecedor · descrição · R$ 1.234,56 · 10/11/2026 · filial 2" */
export const textoExemplo = (x: ExemploPlano | undefined) => (x ? [x.fornecedor, x.descricao, brl(x.valor), dataBr(x.vencimento), x.filial ? `filial ${x.filial}` : ''].filter(Boolean).join(' · ') : '');
/** "18 de 20 = 90%" */
export const textoConfianca = (s: LinhaPlanoIxc['sugestaoPares']) => (s ? `${s.pares} de ${s.total} = ${Math.round((s.pares / s.total) * 100)}%` : '');

/** Abas da planilha (Planos IXC + Listas) para um ou mais acessos, ordenadas por quantidade de títulos. */
export function abasPlanosIxc(acessos: { acesso: AcessoChave; linhas: LinhaPlanoIxc[] }[], catalogo: PlanoCatalogo[]): AbaFormatada[] {
  const despesas = planosDeDespesa(catalogo);
  // Primeira opção das duas listas: "classificar pela descrição" (plano sem plano fixo).
  const classificacoes = [CLASSIFICAR_PELA_DESCRICAO, ...new Map(despesas.map(p => [norm(p.categoria), p.categoria])).values()];
  const nomes = [CLASSIFICAR_PELA_DESCRICAO, ...[...new Map(despesas.map(p => [norm(p.nome), p.nome])).values()].sort(cmp)];
  const linhas = acessos.flatMap(a => a.linhas.filter(l => l.id !== '(vazio)').map(l => ({ acesso: a.acesso, l })))
    .sort((x, y) => y.l.quantidade - x.l.quantidade || cmp(x.acesso, y.acesso) || cmp(x.l.id, y.l.id));
  const t = (v: string): CelulaFormatada => ({ v, e: 'texto' });
  const corpo: CelulaFormatada[][] = linhas.map(({ acesso, l }) => {
    const s = l.sugestaoPares ?? null;
    const preencher = !l.dePara && !!s && s.pares / s.total >= CONFIANCA_MINIMA;
    return [t(ROTULO_ACESSO[acesso]), t(l.id), t(l.nomeIxc), { v: l.quantidade, e: 'normal' }, t(textoExemplo(l.exemplos?.[0])), t(textoExemplo(l.exemplos?.[1])), t(textoExemplo(l.exemplos?.[2])),
      t(s ? `${s.classificacao} · ${s.planoContas}` : ''), t(textoConfianca(s)), t(preencher ? s!.classificacao : ''), t(preencher ? s!.planoContas : ''),
      t(l.dePara ? (l.dePara.pelaDescricao ? CLASSIFICAR_PELA_DESCRICAO : `${l.dePara.classificacao} · ${l.dePara.planoContas}`) : '')];
  });
  const ultima = Math.max(corpo.length, 1) + 1;
  const planos: AbaFormatada = {
    nome: ABA_PLANOS, congelar: 1,
    linhas: [CABECALHO_PLANOS.map(h => ({ v: h, e: 'cabecalho' as const })), ...corpo],
    larguras: [16, 14, 30, 11, 50, 50, 50, 42, 18, 30, 34, 42],
    validacoes: [
      { intervalo: `J2:J${ultima}`, lista: `'${ABA_LISTAS}'!$A$2:$A$${Math.max(classificacoes.length, 1) + 1}`, erro: 'Escolha uma classificação de despesa da lista (aba Listas).' },
      { intervalo: `K2:K${ultima}`, lista: `'${ABA_LISTAS}'!$B$2:$B$${Math.max(nomes.length, 1) + 1}`, erro: 'Escolha um plano de despesa da lista (aba Listas).' },
    ],
  };
  const n = Math.max(classificacoes.length, nomes.length, despesas.length);
  const listas: AbaFormatada = {
    nome: ABA_LISTAS, congelar: 1,
    linhas: [[{ v: 'Classificação (despesa)', e: 'cabecalho' }, { v: 'Plano (despesa)', e: 'cabecalho' }, { v: '', e: 'normal' }, { v: 'Classificação · Plano (pares válidos)', e: 'cabecalho' }],
      ...Array.from({ length: n }, (_, i) => [t(classificacoes[i] ?? ''), t(nomes[i] ?? ''), '', t(despesas[i] ? `${despesas[i]!.categoria} · ${despesas[i]!.nome}` : '')])],
    larguras: [34, 40, 3, 60],
  };
  return [planos, listas];
}

// ---------- Importar ----------
export type LinhaImportada = { linha: number; acessoTexto: string; acesso: AcessoChave | null; planoIxc: string; classificacao: string; planoContas: string };
const ACESSO_PELO_TEXTO = (v: string): AcessoChave | null => {
  const n = norm(v).replace(/[^A-Z]/g, '');
  if (n === 'IBLNETPARA' || n === 'IBL') return 'ibl';
  if (n === 'MLNET' || n === 'ML') return 'mlnet';
  return null;
};
/** Lê a aba "Planos IXC" (ou a primeira com a coluna "Plano IXC (id)"): acesso, id, Classificação app e Plano app. */
export function lerPlanilhaPlanos(abas: XlsxSheetData[]): { linhas: LinhaImportada[]; erro?: string } {
  const temColuna = (a: XlsxSheetData) => a.cabecalhos.some(h => norm(h) === norm('Plano IXC (id)'));
  const aba = abas.find(a => norm(a.nome) === norm(ABA_PLANOS) && temColuna(a)) ?? abas.find(temColuna);
  if (!aba) return { linhas: [], erro: 'Planilha sem a aba "Planos IXC" (coluna "Plano IXC (id)"). Use a planilha exportada por esta tela.' };
  const col = (nome: string) => aba.cabecalhos.find(h => norm(h) === norm(nome));
  const [cA, cId, cCl, cPl] = [col('Acesso'), col('Plano IXC (id)'), col('Classificação app'), col('Plano app')];
  if (!cA || !cId || !cCl || !cPl) return { linhas: [], erro: 'Faltam colunas na aba "Planos IXC" (Acesso, Plano IXC (id), Classificação app, Plano app).' };
  const txt = (v: unknown) => (typeof v === 'number' ? String(v) : String(v ?? '').trim());
  return {
    linhas: aba.linhas.filter(r => txt(r[cId]) || txt(r[cA])).map(r => ({
      linha: Number(r.__LINHA) || 0, acessoTexto: txt(r[cA]), acesso: ACESSO_PELO_TEXTO(txt(r[cA])), planoIxc: txt(r[cId]).replace(/\.0+$/, ''),
      classificacao: txt(r[cCl]), planoContas: txt(r[cPl]),
    })),
  };
}

export type AcaoPrevia = 'novo' | 'alterar' | 'igual' | 'ignorada' | 'invalida';
export type ItemPreviaPlano = { linha: number; acesso: AcessoChave | null; planoIxc: string; acao: AcaoPrevia; motivo?: string; antes: DeParaPlano | null; depois: DeParaPlano | null };
export const ROTULO_ACAO_PREVIA: Record<AcaoPrevia, string> = { novo: 'Novo', alterar: 'Altera', igual: 'Igual (nada muda)', ignorada: 'Sem escolha (fica como está)', invalida: 'Inválida (não grava)' };

/** Prévia da importação: cada linha validada contra o catálogo (só despesas; a grafia gravada é a do catálogo) e
 *  comparada com o de-para atual. Linha sem Classificação e Plano: ignorada (o de-para atual fica). */
export function previaDeParaPlanos(linhas: LinhaImportada[], atual: Partial<Record<AcessoChave, Map<string, DeParaPlano>>>, catalogo: PlanoCatalogo[]): ItemPreviaPlano[] {
  const despesas = planosDeDespesa(catalogo);
  const vistos = new Set<string>();
  return linhas.map(l => {
    const base = { linha: l.linha, acesso: l.acesso, planoIxc: l.planoIxc };
    const antes = (l.acesso && atual[l.acesso]?.get(l.planoIxc)) || null;
    const invalida = (motivo: string): ItemPreviaPlano => ({ ...base, acao: 'invalida', motivo, antes, depois: null });
    if (!l.acesso) return invalida(`acesso "${l.acessoTexto || '(vazio)'}" desconhecido (use IBL / NET PARA ou ML NET)`);
    if (!/^\d{1,11}$/.test(l.planoIxc)) return invalida(`id do plano "${l.planoIxc || '(vazio)'}" inválido`);
    const chave = `${l.acesso}:${l.planoIxc}`;
    if (vistos.has(chave)) return invalida('linha repetida (mesmo acesso e id)');
    vistos.add(chave);
    if (!l.classificacao && !l.planoContas) return { ...base, acao: 'ignorada', antes, depois: null };
    // "(classificar pela descrição)" na Classificação (Plano app vazio ou igual): plano sem plano fixo.
    if (l.classificacao === CLASSIFICAR_PELA_DESCRICAO && (!l.planoContas || l.planoContas === CLASSIFICAR_PELA_DESCRICAO)) {
      const depois: DeParaPlano = { classificacao: '', planoContas: '', pelaDescricao: true };
      return { ...base, acao: !antes ? 'novo' : antes.pelaDescricao ? 'igual' : 'alterar', antes, depois };
    }
    if (!l.classificacao || !l.planoContas) return invalida('preencha a Classificação app e o Plano app');
    if (!classificacaoDeDespesa(l.classificacao)) return invalida(`"${l.classificacao}" não é classificação de despesa`);
    const p = despesas.find(x => norm(x.categoria) === norm(l.classificacao) && norm(x.nome) === norm(l.planoContas));
    if (!p) return invalida(`"${l.classificacao} · ${l.planoContas}" não está no plano de despesas do app`);
    const depois: DeParaPlano = { classificacao: p.categoria, planoContas: p.nome };
    const acao: AcaoPrevia = !antes ? 'novo' : !antes.pelaDescricao && antes.classificacao === depois.classificacao && antes.planoContas === depois.planoContas ? 'igual' : 'alterar';
    return { ...base, acao, antes, depois };
  });
}
