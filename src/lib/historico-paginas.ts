// Constantes do histórico paginado da exportação. Fica separado de exportacao-historico.ts (que usa o servidor) para
// poder ser importado pela tela sem trazer código do servidor para o navegador.
export type TipoHistorico = 'receitas' | 'programacao' | 'despesas' | 'execucoes';
export const TIPOS_HISTORICO: readonly TipoHistorico[] = ['receitas', 'programacao', 'despesas', 'execucoes'];
/** Quantas execuções aparecem ao expandir a seção no primeiro momento. */
export const TAMANHO_PRIMEIRA_PAGINA = 3;
/** Quantas são acrescentadas a cada "Ver mais". */
export const TAMANHO_PAGINA_MAIS = 10;
