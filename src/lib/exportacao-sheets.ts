import { z } from 'zod';
// Exportação para o Google Sheets: regras puras (sem rede e sem banco). Mês de referência no fuso de São Paulo, nome da
// planilha, formatos (dd/mm/aaaa e valor com vírgula) e a separação dos lançamentos nas abas de dados:
//   ANALITICO      competência do mês com data de pagamento (sem as receitas do caixa Dinheiro/Depósitos Sistema)
//   Em aberto      competência do mês sem data de pagamento
//   RETIRADAS      pagas e em aberto cuja classificação contém RETIRADA
//   Receitas IXC   recebimentos de caixa vindos do IXC (Dinheiro/Depósitos Sistema) do mês, no formato da aba DADOS
// A aba "Receitas Sisgp" continua com o script Python; o app não a grava.
import { chaveNome } from './sisgp';
import { classificacaoExibida } from './a-classificar';

export const FUSO_EXPORTACAO = 'America/Sao_Paulo';
export const NOMES_MESES = ['JANEIRO', 'FEVEREIRO', 'MARÇO', 'ABRIL', 'MAIO', 'JUNHO', 'JULHO', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO'] as const;
export const ABAS_DADOS = ['ANALITICO', 'Em aberto', 'RETIRADAS', 'Receitas IXC'] as const;
export type AbaDados = typeof ABAS_DADOS[number];

export const CABECALHO_LANCAMENTOS = ['Data De Vencimento', 'Classificação', 'Plano de Contas', 'Descrição', 'Forma de Pagamento', 'Banco', 'Filial', 'Valor', 'Data do Pagamento', 'Grupo'] as const;
/** Em aberto: a última coluna é "Centro" (centro de custo), no lugar de "Grupo". */
export const CABECALHO_EM_ABERTO = [...CABECALHO_LANCAMENTOS.slice(0, 9), 'Centro'] as const;
/** Receitas IXC: as 13 colunas da aba "Receitas Analitico" (Forma de Pagamento fica em L, que a aba "Receitas" lê). */
export const CABECALHO_RECEITAS_IXC = ['data', 'Grupo', 'filialMovimento', 'sangria', 'historico', 'natureza', 'valor', 'status', 'conta', 'tipoMovimento', 'observacoes', 'Forma de Pagamento', 'id'] as const;
/** Largura fixa de cada aba: a escrita e a limpeza ficam só nestas colunas (as fórmulas à direita não são tocadas). */
export const LARGURA_ABA: Record<AbaDados, number> = { ANALITICO: 10, 'Em aberto': 10, RETIRADAS: 10, 'Receitas IXC': 13 };

/** Nome do grupo/centro na planilha: OLIVEIRA (Castanhal migrou) → RA; ER DE ABREU → IBL NET. Os demais, como estão. */
export function grupoParaPlanilha(v: unknown): string {
  const t = String(v ?? '').trim();
  const k = chaveNome(t);
  if (k === 'OLIVEIRA') return 'RA';
  if (k === 'ER DE ABREU') return 'IBL NET';
  return t;
}

export const BANCO_DINHEIRO = 'Dinheiro';
export const BANCO_DEPOSITO = 'Depósitos Sistema';
export const GRUPOS_IXC_CAIXA = ['IBL NET', 'ML NET', 'NET PARA'] as const;

export type MesRef = { ano: number; mes: number };

/** Mês de referência = mês atual em São Paulo (ou o mês pedido). */
/** Mês pedido por quem chama: ano e mês juntos, ou nenhum (então vale o mês atual). Ano sem mês é recusado. */
export const ESQUEMA_MES_OPCIONAL = z.object({
  ano: z.number().int().min(2020).max(2100).optional(),
  mes: z.number().int().min(1).max(12).optional(),
}).refine(v => (v.ano === undefined) === (v.mes === undefined), 'Informe ano e mês juntos');

/** O mês da operação: o pedido (validado) ou o mês atual pelo fuso de São Paulo. */
export function mesDaOperacao(pedido: { ano?: number; mes?: number } | undefined, agora: Date): MesRef {
  return pedido?.ano !== undefined && pedido?.mes !== undefined ? { ano: pedido.ano, mes: pedido.mes } : mesDeReferencia(agora);
}

export function mesDeReferencia(agora: Date = new Date()): MesRef {
  const partes = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO_EXPORTACAO, year: 'numeric', month: '2-digit' }).formatToParts(agora);
  const ano = Number(partes.find(p => p.type === 'year')?.value);
  const mes = Number(partes.find(p => p.type === 'month')?.value);
  return { ano, mes };
}
export const competenciaDoMes = (m: MesRef) => `${m.ano}-${String(m.mes).padStart(2, '0')}`;

/** Nome da planilha: base com {MÊS} e {ANO} + sufixo (ex.: " (APP)"). */
export function nomePlanilha(base: string, m: MesRef, sufixo: string): string {
  return `${base.replace('{MÊS}', NOMES_MESES[m.mes - 1] ?? '').replace('{ANO}', String(m.ano))}${sufixo ?? ''}`;
}

/** Data ISO (aaaa-mm-dd ou com hora) → dd/mm/aaaa. Vazio se não for data. */
export function dataBR(v: unknown): string {
  const m = String(v ?? '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/** Valor com vírgula decimal (duas casas), sem separador de milhar. Vazio se não for número. */
export function valorBR(v: unknown): string {
  if (v === null || v === undefined || String(v).trim() === '') return '';
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
  if (!Number.isFinite(n)) return '';
  return n.toFixed(2).replace('.', ',');
}

const cancelado = (d: Record<string, any>) => d.situacaoPagamento === 'cancelada' || d.status === 'rejeitado';
/** Linha-espelho do extrato: lançamento de extrato mesclado à conciliação (vinculado ou mesclado a outro). O valor já
 *  está no lançamento vinculado, então ela não é exportada. */
export const ehLinhaEspelho = (d: Record<string, any>) =>
  d.origem === 'extrato' && (!!String(d.vinculadoA ?? '').trim() || !!String(d.mescladoEm ?? '').trim());
/** Valor zero não é exportado (por segurança: nunca vira linha na planilha). */
export const valorZero = (d: Record<string, any>) => d.valor !== null && d.valor !== undefined && String(d.valor).trim() !== '' && Number(d.valor) === 0;
export const bancoEhCaixa = (banco: unknown) => [BANCO_DINHEIRO, BANCO_DEPOSITO].some(b => chaveNome(b) === chaveNome(String(banco ?? '')));
/** Receita do caixa (Dinheiro ou Depósitos Sistema, classificação RECEITAS): fica só nas abas de receitas do caixa. */
export const ehReceitaCaixa = (d: Record<string, any>) => bancoEhCaixa(d.banco) && chaveNome(d.classificacao) === 'RECEITAS';
/** Receita de caixa das empresas do IXC (IBL NET, ML NET, NET PARA; ER DE ABREU conta como IBL NET), de qualquer origem
 *  (sincronização IXC ou planilha): classificação RECEITAS e banco Dinheiro ou Depósitos Sistema. */
export const ehReceitaIxcCaixa = (d: Record<string, any>) =>
  ehReceitaCaixa(d) && (GRUPOS_IXC_CAIXA as readonly string[]).includes(chaveNome(grupoParaPlanilha(d.empresaNome)));

export type LancamentoLido = { id: string; dados: Record<string, any> };
export type Separacao = { analitico: Record<string, any>[]; emAberto: Record<string, any>[]; retiradas: Record<string, any>[]; receitasIxc: Record<string, any>[] };

/** Separa os lançamentos (já filtrados no servidor por mês) nas abas. Cancelados e rejeitados ficam de fora de todas. */
export function separarParaExportacao(lidos: LancamentoLido[], mes: MesRef): Separacao {
  const comp = competenciaDoMes(mes);
  const out: Separacao = { analitico: [], emAberto: [], retiradas: [], receitasIxc: [] };
  const vistos = new Set<string>();
  for (const { id, dados: d } of lidos) {
    if (vistos.has(id)) continue; // a mesma linha pode vir em mais de uma consulta do mês
    vistos.add(id);
    if (cancelado(d) || ehLinhaEspelho(d) || valorZero(d)) continue;
    const pago = !!String(d.dataPagamento ?? '').trim();
    const competencia = String(d.competencia ?? '') || String(d.dataVencimento ?? '').slice(0, 7);
    const doMes = competencia === comp;
    const retirada = chaveNome(d.classificacao).includes('RETIRADA');
    if (ehReceitaIxcCaixa(d) && doMes) out.receitasIxc.push({ id, ...d });
    if (!doMes) continue;
    if (pago && !ehReceitaCaixa(d)) { out.analitico.push({ id, ...d }); if (retirada) out.retiradas.push({ id, ...d }); }
    else if (!pago) { out.emAberto.push({ id, ...d }); if (retirada) out.retiradas.push({ id, ...d }); }
  }
  const porData = (a: Record<string, any>, b: Record<string, any>) => String(a.dataVencimento ?? '').localeCompare(String(b.dataVencimento ?? '')) || String(a.id).localeCompare(String(b.id));
  out.analitico.sort(porData); out.emAberto.sort(porData); out.retiradas.sort(porData);
  out.receitasIxc.sort((a, b) => String(a.dataPagamento ?? '').localeCompare(String(b.dataPagamento ?? '')) || String(a.id).localeCompare(String(b.id)));
  return out;
}

/** Linha de lançamento (ANALITICO, Em aberto, RETIRADAS). */
/** Filial sem o prefixo "Filial - " (formato da aba DADOS das receitas IXC: "Açailândia"). */
export const filialSemPrefixo = (f: unknown): string => String(f ?? '').trim().replace(/^Filial - /, '');
/** Filial com o prefixo "Filial - " (formato das abas de lançamentos: "Filial - Bragança"). Vazia continua vazia. */
export const filialComPrefixo = (f: unknown): string => { const s = filialSemPrefixo(f); return s ? `Filial - ${s}` : ''; };

export function linhaLancamento(d: Record<string, any>, aba: 'lancamentos' | 'em_aberto'): (string | number)[] {
  const base = [
    dataBR(d.dataVencimento), classificacaoExibida(d), String(d.planoContas ?? ''), String(d.item ?? ''), String(d.formaPagamento ?? ''),
    String(d.banco ?? ''), filialComPrefixo(d.filial), valorBR(d.valor), dataBR(d.dataPagamento),
  ];
  return [...base, grupoParaPlanilha(aba === 'em_aberto' ? d.centroCusto : d.empresaNome)];
}

/** Linha de receita do caixa IXC: mesmo formato das colunas da aba DADOS (receitas SISGP), sem sangria. */
export function linhaReceitaIxc(d: Record<string, any>): (string | number | boolean)[] {
  const dinheiro = chaveNome(d.banco) === chaveNome(BANCO_DINHEIRO);
  const ixc = (d.ixc ?? {}) as Record<string, any>;
  return [
    dataBR(d.dataPagamento), grupoParaPlanilha(d.empresaNome), filialSemPrefixo(d.filial), false,
    String(d.item ?? ''), '', valorBR(d.valor), 'N', dinheiro ? 'CAIXA DINHEIRO GERAL' : String(d.banco ?? ''), 'C', '',
    dinheiro ? 'Dinheiro Sistema' : 'Deposito Sistema', String(ixc.documento || ixc.id || d.id || ''),
  ];
}

/** Monta o bloco de uma aba: cabeçalho + linhas (já no formato da aba). */
export function blocoDaAba(aba: AbaDados, sep: Separacao): (string | number | boolean)[][] {
  if (aba === 'Receitas IXC') return [[...CABECALHO_RECEITAS_IXC], ...sep.receitasIxc.map(linhaReceitaIxc)];
  if (aba === 'Em aberto') return [[...CABECALHO_EM_ABERTO], ...sep.emAberto.map(d => linhaLancamento(d, 'em_aberto'))];
  const lista = aba === 'ANALITICO' ? sep.analitico : sep.retiradas;
  return [[...CABECALHO_LANCAMENTOS], ...lista.map(d => linhaLancamento(d, 'lancamentos'))];
}

/** Quantidade de lançamentos (sem o cabeçalho) por aba. */
export const quantidadeDaAba = (aba: AbaDados, sep: Separacao) =>
  aba === 'ANALITICO' ? sep.analitico.length : aba === 'Em aberto' ? sep.emAberto.length : aba === 'RETIRADAS' ? sep.retiradas.length : sep.receitasIxc.length;

/** Configuração (catálogo google_sheets_export) com os padrões. */
export type ConfigExportacao = {
  ativo: boolean; nomeBase: string; sufixo: string; emails: string[];
  janela: { inicio: string; fim: string }; planilhaId: string;
};
export const CONFIG_PADRAO: ConfigExportacao = {
  ativo: false, nomeBase: 'ORÇAMENTO {MÊS} {ANO} - ANALITICO', sufixo: ' (APP)', emails: [],
  janela: { inicio: '07:00', fim: '19:00' }, planilhaId: '',
};
export const TIPO_CONFIG_EXPORTACAO = 'google_sheets_export';
export const TIPO_EXECUCAO_EXPORTACAO = 'google_sheets_execucao';

/** Lê a configuração guardada (campos ausentes voltam ao padrão). */
export function lerConfigExportacao(dados: Record<string, any> | null | undefined): ConfigExportacao {
  const d = dados ?? {};
  return {
    ativo: d.ativo === true,
    nomeBase: typeof d.nomeBase === 'string' && d.nomeBase.trim() ? d.nomeBase : CONFIG_PADRAO.nomeBase,
    sufixo: typeof d.sufixo === 'string' ? d.sufixo : CONFIG_PADRAO.sufixo,
    emails: Array.isArray(d.emails) ? d.emails.filter((e: unknown): e is string => typeof e === 'string') : [],
    janela: { inicio: d.janela?.inicio ?? CONFIG_PADRAO.janela.inicio, fim: d.janela?.fim ?? CONFIG_PADRAO.janela.fim },
    planilhaId: typeof d.planilhaId === 'string' ? d.planilhaId : '',
  };
}

/** Hora (HH:MM) em São Paulo dentro da janela [início, fim] (fim incluído, de hora em hora). */
export function dentroDaJanela(agora: Date, janela: { inicio: string; fim: string }): boolean {
  const partes = new Intl.DateTimeFormat('en-GB', { timeZone: FUSO_EXPORTACAO, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(agora);
  const hh = partes.find(p => p.type === 'hour')?.value ?? '00';
  const mm = partes.find(p => p.type === 'minute')?.value ?? '00';
  const agoraMin = Number(hh) * 60 + Number(mm);
  const [hi, mi] = janela.inicio.split(':').map(Number);
  const [hf, mf] = janela.fim.split(':').map(Number);
  return agoraMin >= (hi ?? 7) * 60 + (mi ?? 0) && agoraMin <= (hf ?? 19) * 60 + (mf ?? 0);
}

export const EMAIL_VALIDO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
