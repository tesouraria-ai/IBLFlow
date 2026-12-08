// IXC Provedor: TODOS os nomes de campos, recursos e códigos usados pelo app ficam aqui, para ajustar num só lugar
// depois de ver respostas reais (o teste de conexão mostra os campos quando algum não é encontrado).
// Fonte: https://wikiapiprovedor.ixcsoft.com.br/formulario.php?form=<recurso>. Onde a documentação é ambígua (ex.:
// "conta_" nas baixas, nome do plano analítico), a lista traz candidatos em ordem de preferência.

export const RECURSO = {
  filial: 'filial',
  contas: 'contas',
  apagar: 'fn_apagar',
  baixas: 'fn_areceber_baixas',
  /** Tabela usada em qtype e sortname da rota fn_areceber_baixas (o suporte do IXC: a rota exige o nome da tabela). */
  movimFinan: 'fn_movim_finan',
  fornecedor: 'fornecedor',
  planoAnalitico: 'planejamento_analitico',
  areceber: 'fn_areceber',
} as const;

/** fn_apagar (Contas a pagar). */
export const CAMPOS_APAGAR = {
  id: 'id', filial: 'filial_id', fornecedor: 'id_fornecedor', descricao: 'obs', documento: 'documento',
  valor: 'valor', valorPago: 'valor_pago', valorTotalPago: 'valor_total_pago', vencimento: 'data_vencimento', emissao: 'data_emissao', pagamento: 'data_pagamento',
  status: 'status', plano: 'id_conta',
  /** Conta (cadastro "contas") onde o título foi pago: conta_pagamento (somente leitura, preenchida na baixa) e, sem ela,
   *  id_contas (conta prevista no título). tipo_pagamento: Dinheiro, Boleto, Cheque, Cartão, Depósito, Débito,
   *  Transferencia, Pix (form=fn_apagar). */
  contaPagamento: ['conta_pagamento', 'id_contas'], tipoPagamento: 'tipo_pagamento',
} as const;
/** tipo_pagamento do título pago em dinheiro. */
export const TIPO_PAGAMENTO_DINHEIRO = 'Dinheiro';
/** Cadastro "contas": tipo_conta C = Caixa, B = Banco, D = Dividendos (form=contas). */
export const CAMPOS_CONTA = { id: 'id', nome: 'conta', tipo: 'tipo_conta' } as const;
export const TIPO_CONTA_CAIXA = 'C';
/** Status de fn_apagar: A = a pagar, F = pago, P = parcial, C = cancelado. */
export const STATUS_APAGAR = { aberto: 'A', pago: 'F', parcial: 'P', cancelado: 'C' } as const;

/** fn_areceber_baixas (Recebimentos). `conta`: candidatos ("conta_" na documentação). */
export const CAMPOS_BAIXA = {
  id: 'id', titulo: 'id_receber', data: 'data', valor: 'valor_total_recebido', tipo: 'tipo_recebimento',
  /** Valores da baixa: líquido recebido (tesouraria) = valor + acréscimo − desconto − descontos adicionais. */
  liquido: 'valor_liquido_recebido', acrescimo: 'vacrescimo', desconto: 'vdesconto', descontoAdicional: 'descontos_adicionais',
  conta: ['conta_', 'conta', 'id_conta'], filial: 'filial_id', historico: 'historico', documento: 'documento',
  /** Nome do campo de data da baixa: não confirmado; a primeira leitura mostra os campos para conferir. */
  dataCandidatos: ['data', 'data_baixa', 'data_pagamento', 'data_recebimento', 'data_movimento', 'data_recebido'],
  /** Valor do recebimento, na ordem (o primeiro preenchido vale; com credito/debito, o credito). */
  valorCandidatos: ['valor_total_recebido', 'valor_recebido', 'valor', 'valor_baixa', 'valor_pago'],
  /** Id da conta a pagar (movimento de pagamento, não recebimento). */
  idPagar: ['id_pagar', 'id_conta_pagar', 'id_fn_apagar'],
  /** Campos que podem indicar estorno (diagnóstico, só contagem na simulação). */
  estornoCandidatos: /estorn|cancel|status/i,
} as const;
/** tipo_recebimento D = Dinheiro. */
export const TIPO_RECEBIMENTO_DINHEIRO = 'D';

/** Cadastros: nome do fornecedor e do plano analítico (candidatos em ordem). */
export const CAMPOS_FORNECEDOR = { id: 'id', nome: ['fantasia', 'razao'] } as const;
export const CAMPOS_PLANO_ANALITICO = { id: 'id', nome: ['planejamento_analitico', 'descricao', 'conta'] } as const;

/** Formato da data nos filtros (qtype/query): o exemplo da documentação usa DD/MM/AAAA. */
export const FORMATO_DATA_FILTRO: 'DD/MM/AAAA' | 'AAAA-MM-DD' = 'DD/MM/AAAA';

/** fn_areceber (Contas a receber): usado nos recebimentos quando a leitura das baixas falha (status R e pagamento_data,
 *  exemplo da documentação em recursos_api.php). tipo_recebimento do título vem por extenso ("Dinheiro"). */
export const CAMPOS_ARECEBER = {
  id: 'id', filial: 'filial_id', status: 'status', pagamentoData: 'pagamento_data', valorRecebido: ['valor_recebido', 'pagamento_valor', 'valor'],
  tipo: 'tipo_recebimento', obs: 'obs', documento: 'documento',
} as const;
export const STATUS_ARECEBER_RECEBIDO = 'R';
export const TIPO_TITULO_DINHEIRO = 'Dinheiro';
