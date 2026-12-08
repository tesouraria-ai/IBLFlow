// ConciliaFlow - Types
export interface Empresa {
  id: number;
  nome: string;
  cnpj: string;
}

export interface ContaBancaria {
  id: number;
  nome: string;
  tipo?: 'banco' | 'caixa';
  saldoInicial: number;
  saldoAtual?: number;
  empresaId?: number;
  empresaNome?: string;
  filial?: string;
  depositos?: number;
}

export interface PlanoContas {
  codigo: string;
  nome: string;
  categoria: string;
  codigoCategoria: string;
}

export interface CentroCusto {
  codigo: string;
  nome: string;
}

export interface FormaPagamento {
  id: number;
  nome: string;
}

export interface SaldoFilial {
  filial: string;
  saldo: number;
}

export interface Movimento {
  id: string;
  dataLancamento: string;
  dataVencimento: string;
  classificacao: string;
  planoContas: string;
  item: string;
  formaPagamento: string;
  banco: string;
  centroCusto: string;
  filial: string;
  valor: number;
  dataPagamento: string;
  origem?: 'extrato' | 'manual';
  empresaNome?: string;
  marcadoPagamento?: boolean;
  status: 'pendente' | 'conciliado' | 'parcial' | 'divergente' | 'aprovado' | 'rejeitado';
  conciliadoCom?: string;
  lote?: string;
}

export interface DiaCalendario {
  dia: number;
  data: string;
  entradas: number;
  saidas: number;
  saldoDia: number;
  saldoAcumulado: number;
  saldoBancario: number | null;
  diferenca: number | null;
  movimentos: number;
  status: 'conciliado' | 'parcial' | 'pendente' | 'divergente' | 'sem_movimento' | 'futuro';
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
