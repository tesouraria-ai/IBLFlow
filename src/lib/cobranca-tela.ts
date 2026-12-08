// Lógica da tela da Cobrança de baixas (função pura): cartões, filtros, linhas da lista e do Excel.
import { faixaIdade, ROTULO_TIPO_COBRANCA, type PendenciaCobranca, type TipoPendenciaCobranca } from './cobranca-baixas';

export type FiltrosCobranca = {
  analista: string; // usuário, "" = todos, "_sem" = sem responsável
  empresa: string;  // "" = todas
  sistema: string;  // "" = todos
  tipo: string;     // "" = todos
  idade: string;    // "" | "ate2" | "de3a7" | "mais7"
};
export const FILTROS_VAZIOS: FiltrosCobranca = { analista: '', empresa: '', sistema: '', tipo: '', idade: '' };

export const ROTULO_IDADE: Record<'ate2' | 'de3a7' | 'mais7', string> = { ate2: 'Até 2 dias', de3a7: '3 a 7 dias', mais7: 'Mais de 7 dias' };
/** Cor da idade (cartões e lista): verde até 2 dias, âmbar de 3 a 7, vermelho acima de 7. */
export const COR_IDADE: Record<'ate2' | 'de3a7' | 'mais7', string> = { ate2: 'text-emerald-600', de3a7: 'text-amber-600', mais7: 'text-red-600' };

export function filtrarCobranca(pendencias: readonly PendenciaCobranca[], f: FiltrosCobranca): PendenciaCobranca[] {
  return pendencias.filter(p =>
    (!f.analista || (f.analista === '_sem' ? !p.responsavel.usuario : p.responsavel.usuario === f.analista))
    && (!f.empresa || p.empresa === f.empresa)
    && (!f.sistema || p.sistema === f.sistema)
    && (!f.tipo || p.tipo === f.tipo)
    && (!f.idade || faixaIdade(p.diasAtraso) === f.idade));
}

export type CartaoCobranca = { chave: string; rotulo: string; quantidade: number; valor: number; maisAntiga: number };

/** Resume por um campo (analista, empresa ou sistema): quantidade, valor e a pendência mais antiga em dias. */
export function cartoesPor(pendencias: readonly PendenciaCobranca[], campo: (p: PendenciaCobranca) => string, rotulo: (k: string) => string): CartaoCobranca[] {
  const mapa = new Map<string, CartaoCobranca>();
  for (const p of pendencias) {
    const k = campo(p);
    const c = mapa.get(k) ?? { chave: k, rotulo: rotulo(k), quantidade: 0, valor: 0, maisAntiga: 0 };
    c.quantidade++;
    c.valor = Math.round((c.valor + p.valor) * 100) / 100;
    c.maisAntiga = Math.max(c.maisAntiga, p.diasAtraso);
    mapa.set(k, c);
  }
  return [...mapa.values()].sort((a, b) => b.maisAntiga - a.maisAntiga || a.rotulo.localeCompare(b.rotulo));
}

/** Mensagem por analista: só o que é dele (a lista do escopo já vem filtrada). */
export const pendenciasDoAnalista = (pendencias: readonly PendenciaCobranca[], usuario: string) =>
  pendencias.filter(p => p.responsavel.usuario === usuario);

const dataBr = (iso: string) => (iso && iso.length >= 10 ? iso.slice(0, 10).split('-').reverse().join('/') : '');

/** Cabeçalho e linhas do Excel: a lista filtrada, na ordem da tela. */
export function linhasExcelCobranca(pendencias: readonly PendenciaCobranca[], nomeDe: (usuario?: string) => string): (string | number)[][] {
  const cabecalho = ['Tipo', 'Sistema', 'Empresa', 'Filial', 'Título', 'Fornecedor', 'Valor', 'Data do fato', 'Dias', 'Responsável', 'O que corrigir', 'Evidência'];
  return [cabecalho, ...pendencias.map(p => [
    ROTULO_TIPO_COBRANCA[p.tipo as TipoPendenciaCobranca] ?? p.tipo, p.sistema, p.empresa, p.filial, p.titulo, p.fornecedor,
    p.valor, dataBr(p.dataFato), p.diasAtraso, p.responsavel.usuario ? nomeDe(p.responsavel.usuario) : (p.responsavel.nome ?? 'Sem responsável'),
    (p.motivos ?? []).map(m => m.texto).join('\n'), p.evidenciaId,
  ])];
}
