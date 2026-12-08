// Linhas lidas do extrato (PDF/CSV do Bradesco) → lançamentos novos (origem "extrato", status "pendente"). Usado pela
// importação de um arquivo (etapa Classificar) e pela importação em lote: as duas gravam exatamente o mesmo formato.
import { classificarMovimento } from './classificador';
import { classificarMercadoPago, LAYOUT_MERCADO_PAGO } from './extrato-mercado-pago';
import { LAYOUT_MODOBANK } from './extrato-modobank';
import { documentoDoHistorico } from './conciliacao-extrato';
import { competenciaDoExtrato, dataReferenciaDoExtrato } from './extrato-corte';
import { normalizarDataExtrato, valorExtrato } from './extrato-parser';
import { empresaCanonica, generateId } from './utils';
import type { Movimento } from './types';

export type DestinoDoExtrato = { conta: string; contaNumero: string; filial: string; empresa: string };

/** Lançamentos do extrato (antes da conferência de pares). Linhas de valor 0 ficam de fora e são contadas. */
export function movimentosDoExtrato(rows: Record<string, any>[], destino: DestinoDoExtrato): { movimentos: Movimento[]; ignoradosZerados: number } {
  const { conta, contaNumero, filial, empresa } = destino;
  // Um lote por arquivo (antes cada linha pegava o relógio na hora e um arquivo virava vários lotes).
  const lote = `LOTE-${Date.now()}`;
  const movsBrutos: Movimento[] = rows.map((row, i) => {
    const get = (...keys: string[]) => keys.map(key => row[key]).find(value => value !== undefined && value !== '') ?? '';
    const historico = get('item', 'LANCAMENTO', 'HISTORICO', 'DESCRICAO', 'lançamento');
    const credito = get('CREDITO', 'CRÉDITO');
    const debito = get('DEBITO', 'DÉBITO');
    const valorStr = get('valor', 'VALOR') || credito || debito;
    const valor = valorExtrato(valorStr);
    const fluxo = get('fluxo', 'FLUXO') === 'SAÍDA' || (debito && !credito) ? 'SAÍDA' : valor >= 0 ? 'ENTRADA' : 'SAÍDA';
    // Mercado Pago (linha do leitor próprio): classificação própria; os demais extratos seguem a regra geral.
    // MODOBANK: classificação já feita na leitura do arquivo (CLASSIFICACAO/PLANO); o texto do item é o da leitura.
    const modobank = get('LAYOUT') === LAYOUT_MODOBANK;
    const result = modobank ? { classificacao: get('CLASSIFICACAO'), planoContas: get('PLANO'), centroCusto: '' }
      : get('LAYOUT') === LAYOUT_MERCADO_PAGO ? classificarMercadoPago(historico, fluxo as any) : classificarMovimento(historico, fluxo as any, contaNumero || conta, valor);
    const data = normalizarDataExtrato(get('dataLancamento', 'DATA', 'Data', 'Data De Vencimento') || new Date().toISOString().split('T')[0]);
    // Número do documento do banco (coluna Dcto.): entra na verificação de duplicados.
    const dcto = String(get('documento', 'DCTO', 'Dcto.', 'Dcto', 'DOCUMENTO', 'Documento')).trim();
    return {
      ...(dcto ? { documentoBanco: { documento: dcto } } : {}),
      id: generateId() + i,
      dataLancamento: data,
      dataVencimento: data,
      classificacao: result.classificacao,
      planoContas: result.planoContas,
      item: modobank ? historico : historico ? `${historico} - ${result.planoContas || fluxo}` : (result.planoContas || fluxo),
      formaPagamento: fluxo,
      banco: conta || 'Importado',
      centroCusto: '',
      // A data é sempre a do extrato; a competência vem da data DD/MM da descrição, se for de outro mês.
      competencia: competenciaDoExtrato(historico, data),
      ...(dataReferenciaDoExtrato(historico, data) ? { dataReferencia: dataReferenciaDoExtrato(historico, data) } : {}),
      // Filial e empresa já conferidas com o cadastro pelo chamador; nunca texto livre (sem filial: vazia).
      filial: filial || '',
      valor: Math.abs(valor),
      dataPagamento: data,
      origem: 'extrato' as const,
      empresaNome: empresa ? empresaCanonica(empresa) : undefined,
      status: 'pendente' as const,
      lote,
    } as Movimento;
  });
  const validos = movsBrutos.filter(m => Number.isFinite(m.valor) && Math.abs(m.valor) > 0);
  return { movimentos: validos, ignoradosZerados: movsBrutos.length - validos.length };
}

/** Como a linha é gravada no envio: o documento do banco vai junto para auditoria. */
export const paraGravar = (m: Movimento): Movimento => ({ ...m, documentoBanco: { ...documentoDoHistorico(m.item), ...((m as any).documentoBanco ?? {}) } } as any);
