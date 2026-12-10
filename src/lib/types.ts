// ConciliaFlow - Types
export interface Empresa {
  id: number;
  /** Apelido: chave do sistema (importações, exportação, fechamento, grupos de acesso). Não muda. */
  nome: string;
  cnpj: string;
  /** Nome completo (razão social). Opcional: sem ele, usa-se o apelido (ver razaoSocialDaEmpresa). */
  razaoSocial?: string;
}

export interface ContaBancaria {
  id: number;
  nome: string;
  tipo?: 'banco' | 'caixa' | 'ficha';
  saldoInicial: number;
  saldoAtual?: number;
  empresaId?: number;
  empresaNome?: string;
  filial?: string;
  depositos?: number;
  ativa?: boolean; // ausente = ativa
  /** Entra nas telas de conciliação (Calendário, Conciliação, Apuração). Ausente = sim. */
  entraConciliacao?: boolean;
}

export interface PlanoContas {
  codigo: string;
  nome: string;
  categoria: string;
  codigoCategoria: string;
  /** Plano de estorno (aceita receita com saída). Só vale com ESTORNO_POR_PLANO_LIGADO (desligado). */
  estorno?: boolean;
  /** Tipo de despesa padrão do plano (planos de despesa): 'fixa' | 'variavel'; ausente ou '' = Não definido. */
  tipoDespesaPadrao?: 'fixa' | 'variavel' | '';
}

export interface CentroCusto {
  codigo: string;
  nome: string;
}

export interface FormaPagamento {
  id: number;
  nome: string;
}

export interface Movimento {
  /** "Entra no resumo do fechamento?": só acrescenta o lançamento à guia Resumo saldos (não muda receitas/despesas). */
  entraResumoFechamento?: boolean;
  /** "Descrição no resumo": nome da linha agrupada na guia Resumo saldos (maiúsculas). */
  descricaoResumoFechamento?: string;
  /** Data usada só para casar na conciliação (ex.: liquidação de cobrança casa com as vendas de D-1). A data do
   *  lançamento (dataPagamento) não muda. */
  dataReferencia?: string;
  id: string;
  dataLancamento: string;
  dataVencimento: string;
  classificacao: string;
  planoContas: string;
  item: string;
  formaPagamento: string;
  banco: string;
  centroCusto: string;
  competencia?: string;
  filial: string;
  valor: number;
  dataPagamento: string;
  origem?: 'extrato' | 'manual';
  /** Linha de extrato enviada sem classificação: classifique antes de aprovar ("A CLASSIFICAR" na exportação). */
  aClassificar?: boolean;
  empresaNome?: string;
  marcadoPagamento?: boolean;
  status: 'pendente' | 'conciliado' | 'parcial' | 'divergente' | 'aprovado' | 'rejeitado';
  conciliadoCom?: string;
  conciliadoPor?: string;   // e-mail de quem conciliou (lote ou marcação manual)
  conciliadoEm?: string;    // data/hora ISO da conciliação
  conciliacaoManual?: boolean; // marcado como conciliado sem lado banco (meses antigos)
  lote?: string;
  /** Tipo de despesa: 'fixa' | 'variavel'; ausente ou '' = Não definido (ver tipo-despesa.ts). */
  tipoDespesa?: 'fixa' | 'variavel' | '';
  /** true quando escolhido à mão; false quando herdado (lembrança do fornecedor ou padrão do plano). */
  tipoDespesaManual?: boolean;
  tipoDespesaOrigem?: 'lembrado' | 'plano';
  tipoDespesaPor?: string | null;
  tipoDespesaEm?: string;
}

export interface DiaCalendario {
  dia: number;
  data: string;
  entradas: number;
  saidas: number;
  saldoDia: number;
  saldoAcumulado: number;
  transferencias?: number; // transferências entre contas da visão (fora de entradas/saídas)
  saldoBancario: number | null;
  diferenca: number | null;
  movimentos: number;
  status: 'conciliado' | 'parcial' | 'pendente' | 'divergente' | 'sem_movimento' | 'futuro';
  /** Em aberto (sem data de pagamento) no vencimento: só indicador, fora das somas (modo "Pagamento"). */
  emAberto?: { qtd: number; entradas: number; saidas: number };
}

export interface Atividade {
  id: string;
  tipo: 'importacao' | 'aprovacao' | 'divergencia' | 'ajuste' | 'fechamento';
  descricao: string;
  data: string;
  conta: string;
  quantidade: number;
  status: string;
}

export type StatusConciliacao = 'conciliado' | 'parcial' | 'pendente' | 'divergente' | 'sem_movimento' | 'futuro';
