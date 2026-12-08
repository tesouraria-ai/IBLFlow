// Leitura paginada do histórico da exportação (Configurações → Exportação para o Google): só o necessário, ordenado por
// created_at (mais recente primeiro). Só a leitura muda; os registros, as regras e os dados são os mesmos de antes.
import { TIPO_EXECUCAO_EXPORTACAO } from './exportacao-sheets';
import { marcarInterrompida, marcarInterrompidasNoBanco } from './exportacao-sheets-run';
import { TIPO_EXECUCAO_RECEITAS_SISGP } from './receitas-sisgp-run';
import { TIPO_EXECUCAO_DESPESAS_SISGP } from './despesas-sisgp-run';
import { TIPO_EXECUCAO_PROGRAMACAO_SISGP, ajustarInterrompidaProgramacao, normalizarHistoricoProgramacao } from './programacao-sisgp-run';

import { TAMANHO_PRIMEIRA_PAGINA, TIPOS_HISTORICO, type TipoHistorico } from './historico-paginas';
export { TAMANHO_PAGINA_MAIS, TAMANHO_PRIMEIRA_PAGINA, TIPOS_HISTORICO, type TipoHistorico } from './historico-paginas';
const TIPO_NO_BANCO: Record<TipoHistorico, string> = {
  receitas: TIPO_EXECUCAO_RECEITAS_SISGP, programacao: TIPO_EXECUCAO_PROGRAMACAO_SISGP, despesas: TIPO_EXECUCAO_DESPESAS_SISGP, execucoes: TIPO_EXECUCAO_EXPORTACAO,
};


const mapear = (tipo: TipoHistorico, dados: any, agora: Date) => {
  if (tipo === 'programacao') return ajustarInterrompidaProgramacao(normalizarHistoricoProgramacao(dados), agora);
  if (tipo === 'execucoes') return marcarInterrompida(dados, agora);
  return dados;
};

/** Uma página do histórico: `limite` itens a partir de `offset`, do mais recente para o mais antigo. `temMais` diz se há
 *  mais após esta página (lê um item a mais para saber). A marcação de execuções interrompidas, que hoje acontece ao
 *  listar, acontece na primeira página. */
export async function lerPaginaHistorico(db: any, tipo: TipoHistorico, offset: number, limite: number, agora: Date = new Date()): Promise<{ itens: any[]; temMais: boolean }> {
  if (tipo === 'execucoes' && offset === 0) await marcarInterrompidasNoBanco(db, agora);
  const { data, error } = await db.from('catalogos').select('dados').eq('tipo', TIPO_NO_BANCO[tipo])
    .order('created_at', { ascending: false }).range(offset, offset + limite);
  if (error) throw new Error('Não foi possível ler o histórico da exportação.');
  const linhas = ((data ?? []) as { dados: any }[]).map(r => mapear(tipo, r.dados, agora));
  return { itens: linhas.slice(0, limite), temMais: linhas.length > limite };
}
