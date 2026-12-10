// Consulta de conciliações (aba "Consultar conciliação" da tela Conciliação). Só leitura: monta, a partir dos
// lançamentos e das linhas do extrato já conciliados, uma linha por conciliação (o que está ligado a quê), com filtros,
// ordenação, busca reversa por título e exportação. Nada aqui grava no banco.
import type { Movimento } from './types';
import { loteDe, paresSugeridos, type MovimentoExtrato, type ParSugerido } from './conciliacao-extrato';
import { valorDoBancoNoGrupo } from './conciliacao-regras';
import { mesmaConta, mesmaEmpresa, movimentoPertenceEmpresa, valorLancamento } from './utils';
import type { AbaFormatada, CelulaFormatada } from './xlsx-writer';

type Mov = Partial<MovimentoExtrato> & { id: string };

export type TipoVinculo = '1:1' | 'mescla' | 'direto' | 'quebrado' | 'sem_banco';
export const ROTULO_TIPO: Record<TipoVinculo, string> = {
  '1:1': '1:1 com título',
  mescla: 'vários títulos (mescla)',
  direto: 'criado direto do extrato (sem título)',
  quebrado: 'vínculo quebrado',
  sem_banco: 'conciliado sem banco',
};
export const TEXTO_DIRETO = 'Criado direto do extrato — sem título vinculado';
/** Códigos de grupo gravados em conciliadoCom (não são o id de um lançamento). */
const CODIGO_GRUPO = /^(CONC|LOTE|AUTO|MANUAL|IXC-CAIXA|SISGP-CAIXA)-/;

const cent = (v: number) => Math.round(v * 100) / 100;
const dia = (d?: string | null) => String(d ?? '').slice(0, 10);
const txt = (v: unknown) => String(v ?? '').trim();
const norm = (s?: string | null) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

/** Ligação gravada pelo app: a conciliação (1:1, mescla, grupo ou sem banco) ou o vínculo do extrato. */
const estaConciliado = (m: Mov) => m.status === 'conciliado' || !!txt(m.conciliadoCom) || !!txt(m.vinculadoA);
const ehExtrato = (m: Mov) => m.origem === 'extrato';
export const tituloDe = (m: Mov) => txt((m as any).sisgp?.numeroTitulo ?? (m as any).numeroTitulo);
export const fornecedorDe = (m: Mov) => txt((m as any).fornecedor ?? (m as any).sisgp?.nomeFornecedor);

/** Ids referenciados pelos vínculos que não estão no conjunto (a consulta busca esses antes de classificar). */
export function idsReferenciadosFaltando(movs: Mov[]): string[] {
  const ids = new Set(movs.map(m => txt(m.id)));
  const falta = new Set<string>();
  for (const m of movs) for (const a of [txt(m.conciliadoCom), txt(m.vinculadoA)]) if (a && !ids.has(a) && !CODIGO_GRUPO.test(a)) falta.add(a);
  return [...falta];
}

/** Componentes ligados por conciliadoCom (id ou código de grupo) e vinculadoA. Só entram os conciliados e os que eles apontam. */
function componentes(movs: Mov[]): Mov[][] {
  const porId = new Map(movs.map(m => [txt(m.id), m] as const));
  const pai = new Map<string, string>();
  const raiz = (x: string): string => {
    let r = x; while (pai.get(r) !== r) r = pai.get(r)!;
    let c = x; while (c !== r) { const n = pai.get(c)!; pai.set(c, r); c = n; }
    return r;
  };
  const no = (x: string) => { if (!pai.has(x)) pai.set(x, x); return x; };
  const unir = (a: string, b: string) => { const ra = raiz(no(a)), rb = raiz(no(b)); if (ra !== rb) pai.set(ra, rb); };
  for (const m of movs) {
    if (!estaConciliado(m)) continue;
    const id = no(txt(m.id));
    for (const alvo of [txt(m.conciliadoCom), txt(m.vinculadoA)]) {
      if (!alvo) continue;
      if (porId.has(alvo)) unir(id, alvo);
      else if (CODIGO_GRUPO.test(alvo)) unir(id, `cod:${alvo}`);
    }
  }
  const grupos = new Map<string, Mov[]>();
  for (const [id, m] of porId) {
    if (!pai.has(id)) continue;
    const r = raiz(id);
    grupos.set(r, [...(grupos.get(r) ?? []), m]);
  }
  return [...grupos.values()];
}

export type Conciliacao = {
  chave: string; tipo: TipoVinculo; motivo: string;
  extratos: Mov[]; lancamentos: Mov[]; faltando: string[];
  dataExtrato: string; dataLancamento: string; valor: number;
  banco: string; empresa: string; historico: string;
  conciliadoPor: string; conciliadoEm: string; lote: string; codigo: string;
  origens: string[]; titulos: string[]; fornecedores: string[]; situacoes: string[]; plano: string;
  /** Texto para busca livre (descrição): histórico do banco, descrição e plano dos dois lados, normalizado. */
  textoBusca: string;
};

/** Uma conciliação por componente. `pode` decide a permissão de empresa: a conciliação só aparece se TODOS os
 *  seus membros forem permitidos (não mostra metade de uma conciliação de outra empresa). */
export function montarConciliacoes(movs: Mov[], pode: (m: Mov) => boolean = m => movimentoPertenceEmpresa(m as any)): Conciliacao[] {
  const ids = new Set(movs.map(m => txt(m.id)));
  const saida: Conciliacao[] = [];
  for (const membros of componentes(movs)) {
    if (!membros.every(pode)) continue;
    const extratos = membros.filter(ehExtrato);
    const lancamentos = membros.filter(m => !ehExtrato(m));
    const faltando = [...new Set(membros.flatMap(m => [txt(m.conciliadoCom), txt(m.vinculadoA)])
      .filter(a => a && !ids.has(a) && !CODIGO_GRUPO.test(a)))];
    const direto = extratos.length === 1 && !lancamentos.length && !txt(extratos[0]!.vinculadoA) && !txt(extratos[0]!.conciliadoCom);
    let tipo: TipoVinculo; let motivo = '';
    if (direto) { tipo = 'direto'; motivo = TEXTO_DIRETO; }
    else if (faltando.length) { tipo = 'quebrado'; motivo = `vínculo com ${faltando.join(', ')} não encontrado`; }
    else if (!membros.every(estaConciliado)) { tipo = 'quebrado'; motivo = 'um dos lados não está conciliado'; }
    else if (!extratos.length) {
      if (lancamentos.every(m => txt(m.conciliadoCom).startsWith('MANUAL-'))) tipo = 'sem_banco';
      else { tipo = 'quebrado'; motivo = 'lançamento conciliado sem linha do extrato'; }
    }
    else if (!lancamentos.length) { tipo = 'quebrado'; motivo = 'linha do extrato sem lançamento vinculado'; }
    else if (extratos.length === 1 && lancamentos.length === 1) tipo = '1:1';
    else tipo = 'mescla';

    const primeiro = <T,>(xs: T[], f: (x: T) => string) => xs.map(f).find(Boolean) ?? '';
    const valor = extratos.length
      ? cent(extratos.reduce((s, e) => s + Math.abs(Number(valorDoBancoNoGrupo(e as any))), 0))
      : cent(lancamentos.reduce((s, m) => s + Math.abs(valorLancamento(m as Movimento)), 0));
    const historico = primeiro(extratos, e => txt(e.historicoBanco || e.item));
    const plano = primeiro(lancamentos, m => txt(m.planoContas || m.classificacao));
    const codigo = primeiro(membros, m => CODIGO_GRUPO.test(txt(m.conciliadoCom)) ? txt(m.conciliadoCom) : '');
    saida.push({
      chave: membros.map(m => txt(m.id)).sort().join('|'),
      tipo, motivo, extratos, lancamentos, faltando,
      dataExtrato: primeiro(extratos, e => dia((e as any).dataReferencia) || dia(e.dataPagamento)),
      dataLancamento: primeiro(lancamentos, m => dia(m.dataPagamento) || dia(m.dataLancamento)),
      valor,
      banco: primeiro(extratos, e => txt(e.banco)) || primeiro(lancamentos, m => txt(m.banco)),
      empresa: primeiro(membros, m => txt(m.empresaNome || (m as any).empresa)),
      historico,
      conciliadoPor: primeiro(membros, m => txt(m.conciliadoPor)),
      conciliadoEm: primeiro(membros, m => dia(m.conciliadoEm)),
      lote: primeiro(extratos, e => loteDe(e)),
      codigo,
      origens: [...new Set(membros.map(m => txt(m.origem)).filter(Boolean))],
      titulos: lancamentos.map(tituloDe).filter(Boolean),
      fornecedores: lancamentos.map(fornecedorDe).filter(Boolean),
      situacoes: lancamentos.map(m => txt(m.status)).filter(Boolean),
      plano,
      textoBusca: norm(membros.map(m => [m.historicoBanco, m.item, m.planoContas, m.classificacao].map(txt).join(' ')).join(' ')),
    });
  }
  return saida.sort((a, b) => a.dataExtrato.localeCompare(b.dataExtrato) || a.chave.localeCompare(b.chave));
}

export type FiltrosConsulta = Partial<{
  extratoDe: string; extratoAte: string; conciliadoDe: string; conciliadoAte: string;
  empresa: string; banco: string; texto: string; valorMin: number; valorMax: number;
  titulo: string; fornecedor: string; origem: string; conciliadoPor: string; lote: string; tipo: TipoVinculo | '';
}>;

const contem = (campo: string, termo: string) => norm(campo).includes(norm(termo));

export function filtrarConciliacoes(rows: Conciliacao[], f: FiltrosConsulta): Conciliacao[] {
  return rows.filter(r => {
    if (f.extratoDe && (!r.dataExtrato || r.dataExtrato < f.extratoDe)) return false;
    if (f.extratoAte && (!r.dataExtrato || r.dataExtrato > f.extratoAte)) return false;
    if (f.conciliadoDe && (!r.conciliadoEm || r.conciliadoEm < f.conciliadoDe)) return false;
    if (f.conciliadoAte && (!r.conciliadoEm || r.conciliadoEm > f.conciliadoAte)) return false;
    if (f.empresa && !mesmaEmpresa(r.empresa, f.empresa)) return false;
    if (f.banco && !mesmaConta(r.banco, f.banco)) return false;
    if (f.texto && !r.textoBusca.includes(norm(f.texto))) return false;
    if (f.valorMin != null && Number.isFinite(f.valorMin) && r.valor < cent(f.valorMin)) return false;
    if (f.valorMax != null && Number.isFinite(f.valorMax) && r.valor > cent(f.valorMax)) return false;
    if (f.titulo && !r.titulos.some(t => t.includes(txt(f.titulo)))) return false;
    if (f.fornecedor && !r.fornecedores.some(x => contem(x, f.fornecedor!))) return false;
    if (f.origem && !r.origens.includes(f.origem)) return false;
    if (f.conciliadoPor && !contem(r.conciliadoPor, f.conciliadoPor)) return false;
    if (f.lote && !contem(r.lote, f.lote)) return false;
    if (f.tipo && r.tipo !== f.tipo) return false;
    return true;
  });
}

export type ColunaConsulta = 'dataExtrato' | 'valor' | 'banco' | 'empresa' | 'titulo' | 'fornecedor' | 'tipo' | 'conciliadoPor' | 'conciliadoEm' | 'lote';
const chaveOrdem = (r: Conciliacao, c: ColunaConsulta): string | number => {
  switch (c) {
    case 'valor': return r.valor;
    case 'banco': return norm(r.banco);
    case 'empresa': return norm(r.empresa);
    case 'titulo': return r.titulos.join(',');
    case 'fornecedor': return norm(r.fornecedores.join(','));
    case 'tipo': return ROTULO_TIPO[r.tipo];
    case 'conciliadoPor': return norm(r.conciliadoPor);
    case 'conciliadoEm': return r.conciliadoEm;
    case 'lote': return r.lote;
    default: return r.dataExtrato;
  }
};
export function ordenarConciliacoes(rows: Conciliacao[], coluna: ColunaConsulta, sentido: 1 | -1): Conciliacao[] {
  return [...rows].sort((a, b) => {
    const x = chaveOrdem(a, coluna), y = chaveOrdem(b, coluna);
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'pt-BR');
    return (c * sentido) || a.chave.localeCompare(b.chave);
  });
}

/** Lançamentos com o id ou o nº do título SISGP informado (busca reversa). */
export function lancamentosComTitulo(movs: Mov[], termo: string): Mov[] {
  const t = txt(termo).replace(/\s+/g, '');
  if (!t) return [];
  return movs.filter(m => !ehExtrato(m) && (txt(m.id) === t || tituloDe(m).replace(/\s+/g, '') === t));
}

/** Conciliações que contêm algum dos lançamentos informados. */
export function conciliacoesDoLancamento(rows: Conciliacao[], lancamentoIds: Set<string>): Conciliacao[] {
  return rows.filter(r => r.lancamentos.some(m => lancamentoIds.has(txt(m.id))));
}

/** Sem conciliação: linhas do extrato pendentes com o mesmo valor e data do lançamento (paresSugeridos). Só sugere. */
export function sugestoesParaLancamento(movs: Mov[], lancamentoIds: Set<string>): ParSugerido[] {
  return paresSugeridos(movs as Partial<MovimentoExtrato>[]).filter(p => lancamentoIds.has(p.internoId));
}

export const CABECALHO_CONSULTA = ['Tipo do vínculo', 'Data do extrato', 'Banco/conta (extrato)', 'Empresa', 'Histórico do banco',
  'Valor (banco)', 'Id do lançamento', 'Nº título SISGP', 'Fornecedor/descrição', 'Vencimento', 'Valor do lançamento',
  'Origem', 'Situação', 'Plano/classificação', 'Conciliado por', 'Conciliado em', 'Lote', 'Observação'];

const dataBr = (d?: string | null) => { const [a, m, x] = dia(d).split('-'); return a && m && x ? `${x}/${m}/${a}` : ''; };
const dataHoraBr = (iso?: string | null) => { const d = dataBr(iso); const h = String(iso ?? '').slice(11, 16); return d ? `${d}${h ? ' ' + h : ''}` : ''; };

/** Linhas para o xlsx: uma por conciliação. Valores em número (formatados como moeda). */
export function linhasConsulta(rows: Conciliacao[]): CelulaFormatada[][] {
  return rows.map(r => {
    const e = r.extratos[0];
    const l = r.lancamentos;
    const vencimento = l.map(m => dataBr(m.dataVencimento)).filter(Boolean).join(' | ');
    const valorLanc = l.reduce((s, m) => s + Math.abs(valorLancamento(m as Movimento)), 0);
    return [
      ROTULO_TIPO[r.tipo],
      dataBr(r.dataExtrato),
      r.banco,
      r.empresa,
      r.historico,
      { v: r.valor, e: 'moeda' },
      l.map(m => txt(m.id)).join(' | ') || (e ? txt(e.id) : ''),
      r.titulos.join(' | '),
      r.fornecedores.join(' | ') || (l.map(m => txt(m.item)).join(' | ')),
      vencimento,
      l.length ? { v: cent(valorLanc), e: 'moeda' } : '',
      r.origens.join(' | '),
      r.situacoes.join(' | '),
      r.plano,
      r.conciliadoPor,
      dataHoraBr(r.conciliadoEm),
      r.lote,
      r.tipo === 'direto' ? TEXTO_DIRETO : r.motivo,
    ];
  });
}

export function abaConsulta(rows: Conciliacao[]): AbaFormatada {
  return {
    nome: 'Conciliações',
    linhas: [CABECALHO_CONSULTA.map(c => ({ v: c, e: 'cabecalho' })) as CelulaFormatada[], ...linhasConsulta(rows)],
    larguras: [26, 14, 26, 18, 40, 16, 22, 16, 36, 14, 16, 22, 14, 30, 18, 18, 22, 36],
    congelar: 1,
  } as AbaFormatada;
}

export const AVISO_CORTE = (total: number, lidos: number) =>
  `A lista foi cortada: ${total} lançamentos conciliados no total, ${lidos} lidos. Filtre por período para ver o resto.`;
