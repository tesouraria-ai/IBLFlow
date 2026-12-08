// Retiradas dos sócios: identificação, sócio (pelo plano de contas), centro (grupo da empresa), situação e a matriz
// centro × sócio. Só leitura dos lançamentos já existentes.
import { lerPorChave } from './leitura-por-chave';
import type { Movimento } from './types';
import { ehReceita, empresaDoContexto, grupoCanonico, valorLancamento } from './utils';
import { competenciaDoLancamento, normalizarCompetencia } from './competencia';
import { supabase } from '@/integrations/supabase/client';

export { SOCIOS, normalizar } from './socios';
import { SOCIOS, normalizar } from './socios';
import { comTentativas, erroDaResposta } from './consulta';
export const SOCIO_OUTRO = 'Outro (verificar)';
export const CENTRO_SEM_GRUPO = 'Sem grupo (verificar)';

export type Situacao = 'todas' | 'executadas' | 'a_executar';
export const ROTULO_SITUACAO: Record<Situacao, string> = { todas: 'Todas', executadas: 'Executadas', a_executar: 'A executar' };

/** Lançamento de retirada: despesa cuja classificação contém "retirada" (sem acento nem maiúsculas). */
export function ehRetirada(m: Partial<Movimento> | null | undefined): boolean {
  return !!m && normalizar(m.classificacao).includes('retirada') && !ehReceita(m as Movimento);
}

const SOCIOS_NORMALIZADOS = new Map(SOCIOS.map(s => [normalizar(s), s]));

/** Sócio pelo plano de contas: tira o prefixo "Retirada " e casa exatamente com a lista (sem acento/maiúsculas).
 *  Nome fora da lista (ou plano vazio) → "Outro (verificar)". */
export function socioDoPlano(plano?: string | null): string {
  const nome = normalizar(plano).replace(/^retiradas?\s+(de\s+|do\s+|da\s+)?/, '').replace(/^[-–:]\s*/, '');
  return SOCIOS_NORMALIZADOS.get(nome) ?? SOCIO_OUTRO;
}

/** Centro = grupo da empresa (mesma função do Comparativo e do Calendário); sem grupo → "Sem grupo (verificar)". */
export function centroDoLancamento(m: Partial<Movimento>): string {
  return grupoCanonico(m.empresaNome || (m as any).empresa) ?? empresaDoContexto(m.filial, m.banco) ?? CENTRO_SEM_GRUPO;
}

/** Executada = tem data de pagamento. O campo status (pendente/conciliado) não é usado: as retiradas importadas
 *  ficam "pendente" até a conciliação, mas já foram pagas. */
export const executada = (m: Partial<Movimento>) => m.status !== 'rejeitado' && Boolean(m.dataPagamento && String(m.dataPagamento).trim()); // rejeitada não é executada

export function passaSituacao(m: Partial<Movimento>, situacao: Situacao): boolean {
  return situacao === 'todas' || (situacao === 'executadas' ? executada(m) : !executada(m));
}

export type LinhaRetirada = Movimento & { socio: string; centro: string; situacao: 'Executada' | 'A executar' };

/** Retiradas do período por COMPETÊNCIA (AAAA-MM ou MM/AAAA; "todos" = todos os meses), já com sócio, centro e
 *  situação. Uma retirada de competência 09 paga em 01/10 é de 09. */
export function retiradasDoPeriodo(movimentos: Movimento[], mes: string | 'todos'): LinhaRetirada[] {
  const alvo = mes === 'todos' ? 'todos' : normalizarCompetencia(mes);
  return (movimentos ?? [])
    // Linha do extrato já vinculada a um lançamento não conta (o lançamento existente é a retirada).
    .filter(m => ehRetirada(m) && !(m as any).vinculadoA && (alvo === 'todos' || competenciaDoLancamento(m) === alvo))
    .map(m => ({ ...m, socio: socioDoPlano(m.planoContas), centro: centroDoLancamento(m), situacao: executada(m) ? 'Executada' as const : 'A executar' as const }));
}

export type Celula = { executado: number; aExecutar: number };
export type Matriz = {
  centros: string[]; socios: string[];
  celulas: Record<string, Record<string, Celula>>; // centro → sócio
  porCentro: Record<string, Celula>; porSocio: Record<string, Celula>; total: Celula;
};
const cent = (v: number) => Math.round(v * 100) / 100;
const zero = (): Celula => ({ executado: 0, aExecutar: 0 });

/** Matriz centro × sócio (com o filtro de situação). Sócios na ordem da lista; "Outro (verificar)" no fim, se houver.
 *  Centros em ordem alfabética, "Sem grupo (verificar)" no fim. */
export function montarMatriz(linhas: LinhaRetirada[], situacao: Situacao): Matriz {
  const filtradas = linhas.filter(l => passaSituacao(l, situacao));
  const celulas: Matriz['celulas'] = {};
  const porCentro: Matriz['porCentro'] = {};
  const porSocio: Matriz['porSocio'] = {};
  const total = zero();
  for (const l of filtradas) {
    const v = valorLancamento(l);
    const campo: keyof Celula = l.situacao === 'Executada' ? 'executado' : 'aExecutar';
    const c = ((celulas[l.centro] ??= {})[l.socio] ??= zero());
    c[campo] += v;
    (porCentro[l.centro] ??= zero())[campo] += v;
    (porSocio[l.socio] ??= zero())[campo] += v;
    total[campo] += v;
  }
  const arred = (c: Celula) => { c.executado = cent(c.executado); c.aExecutar = cent(c.aExecutar); };
  Object.values(celulas).forEach(s => Object.values(s).forEach(arred));
  Object.values(porCentro).forEach(arred); Object.values(porSocio).forEach(arred); arred(total);
  const centros = Object.keys(porCentro).sort((a, b) => (a === CENTRO_SEM_GRUPO ? 1 : b === CENTRO_SEM_GRUPO ? -1 : a.localeCompare(b, 'pt-BR')));
  const socios: string[] = [...SOCIOS, ...(porSocio[SOCIO_OUTRO] ? [SOCIO_OUTRO] : [])];
  return { centros, socios, celulas, porCentro, porSocio, total };
}

// ---------- Analítico ----------
export type FiltrosAnalitico = { busca: string; socio: string; centro: string; situacao: Situacao; de: string; ate: string };
export type Ordenacao = { coluna: ColunaAnalitico; asc: boolean };
export type ColunaAnalitico = 'dataVencimento' | 'classificacao' | 'planoContas' | 'item' | 'formaPagamento' | 'banco' | 'filial' | 'centro' | 'valor' | 'dataPagamento' | 'situacao';
export const COLUNAS: { id: ColunaAnalitico; rotulo: string }[] = [
  { id: 'dataVencimento', rotulo: 'Data de vencimento' }, { id: 'classificacao', rotulo: 'Classificação' },
  { id: 'planoContas', rotulo: 'Plano de contas' }, { id: 'item', rotulo: 'Descrição' },
  { id: 'formaPagamento', rotulo: 'Forma de pagamento' }, { id: 'banco', rotulo: 'Banco' }, { id: 'filial', rotulo: 'Filial' },
  { id: 'centro', rotulo: 'Centro' }, { id: 'valor', rotulo: 'Valor' }, { id: 'dataPagamento', rotulo: 'Data do pagamento' },
  { id: 'situacao', rotulo: 'Situação' },
];

/** Texto livre: descrição, plano, banco, filial e valor (aceita "1.234,56", "1234,56" ou "1234.56"). */
function casaBusca(l: LinhaRetirada, busca: string): boolean {
  const termo = normalizar(busca);
  if (!termo) return true;
  const v = valorLancamento(l);
  const valores = [v.toFixed(2), v.toFixed(2).replace('.', ','), v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })];
  return [l.item, l.planoContas, l.banco, l.filial, ...valores].some(t => normalizar(t).includes(termo));
}

export function filtrarAnalitico(linhas: LinhaRetirada[], f: FiltrosAnalitico): LinhaRetirada[] {
  return linhas.filter(l =>
    passaSituacao(l, f.situacao)
    && (!f.socio || l.socio === f.socio)
    && (!f.centro || l.centro === f.centro)
    && (!f.de || (l.dataVencimento ?? '') >= f.de)
    && (!f.ate || (l.dataVencimento ?? '').slice(0, 10) <= f.ate)
    && casaBusca(l, f.busca));
}

export function ordenar(linhas: LinhaRetirada[], o: Ordenacao): LinhaRetirada[] {
  const valor = (l: LinhaRetirada) => (o.coluna === 'valor' ? valorLancamento(l) : String((l as any)[o.coluna] ?? ''));
  return [...linhas].sort((a, b) => {
    const x = valor(a); const y = valor(b);
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'pt-BR', { numeric: true });
    return (o.asc ? c : -c) || String(a.id).localeCompare(String(b.id));
  });
}

export function csvAnalitico(linhas: LinhaRetirada[]): string {
  const cel = (v: unknown) => `"${String(v ?? '').replace(/[\r\n]+/g, ' ').replace(/"/g, '""')}"`;
  const num = (v: number) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const cab = [...COLUNAS.map(c => c.rotulo), 'Sócio'];
  const corpo = linhas.map(l => [l.dataVencimento, l.classificacao, l.planoContas, l.item, l.formaPagamento, l.banco, l.filial, l.centro, num(valorLancamento(l)), l.dataPagamento, l.situacao, l.socio]);
  const total = ['Total', '', '', '', '', '', '', '', num(cent(linhas.reduce((t, l) => t + valorLancamento(l), 0))), '', `${linhas.length} lançamento(s)`, ''];
  return '﻿' + [cab, ...corpo, total].map(l => l.map(cel).join(';')).join('\n');
}

// ---------- Leitura (somente leitura, filtro no servidor) ----------
// Lista em memória por pouco tempo: uma importação nova aparece no máximo em 1 minuto (ou ao clicar "Atualizar").
const VALIDADE_CACHE_MS = 60_000;
let cache: Promise<Movimento[]> | null = null;
let cacheEm = 0;
export function limparCacheRetiradas() { cache = null; cacheEm = 0; }

/** Todas as retiradas (classificação contém "retirad"), em páginas de 1.000 ordenadas por id. São poucas linhas por
 *  mês, então o período é filtrado aqui (competência), e "Todos os meses" não precisa de outra consulta. */
export function buscarRetiradas(): Promise<Movimento[]> {
  if (cache && Date.now() - cacheEm < VALIDADE_CACHE_MS) return cache;
  cacheEm = Date.now();
  cache = comTentativas(async () => {
    const linhas: Movimento[] = [];
    const dados = await lerPorChave(() => (supabase.from('movimentos') as any)
      .select('id, dados').ilike('dados->>classificacao', '%retirad%'), e => erroDaResposta({ error: e }));
    for (const r of dados) linhas.push({ ...r.dados, id: String(r.id) });
    return linhas.filter(ehRetirada);
  });
  cache.catch(() => { cache = null; });
  return cache;
}
