// Sincronização IXC → app (lógica sem rede; a função do servidor lê o IXC e o banco e chama isto).
// Regras (decididas pelo usuário em 12/11/2026):
//  - Corte: títulos com vencimento (despesas) ou recebimento (baixas em dinheiro) a partir de 01/11/2026.
//  - Identificador: dados.ixc = { acesso, recurso, id, documento, sincronizadoEm } e id ixc-<acesso>-<recurso>-<id>; a
//    gravação atualiza a linha existente (achada pelo bloco ixc ou pelo id) e nunca cria uma segunda.
//  - Despesas (fn_apagar): A pendente; P pendente com aviso de pagamento parcial e o valor já pago; F paga com a data do
//    IXC; C cancelada ("cancelada pelo sistema IXC"). Sumiu do IXC: cancelada, só com leitura completa e sem erro.
//    Conflito (app pago/conciliado e IXC em aberto, parcial, cancelado ou sumiu): o app não muda; vai para o aviso.
//    Filial fora da lista ou plano sem de-para: pendência (não grava).
//  - Despesas pagas (F), pela conta do pagamento no IXC (conta_pagamento; sem ela, id_contas) e o cadastro "contas":
//    caixa (tipo C, ou tipo de pagamento Dinheiro sem conta) → conta Dinheiro, paga e conciliada na data (pagarNoCaixa);
//    conta bancária → conta do app com o mesmo número, data do IXC, SEM ir para a Aprovação de pagamentos. A saída do
//    extrato (mesma conta, valor igual, data até 1 dia; senão outra conta da empresa, com aviso) casa com ela: uma saída
//    pendente concilia o par ("IXC (automático)"); duas ou mais vão para a escolha; sem saída fica aguardando o extrato
//    (nunca ignorado); títulos do mesmo dia somando uma saída (± R$ 0,05) são conciliados juntos; sem conta identificável → paga, sem conta, com o aviso "pago no IXC — escolher a conta" (fora da
//    conciliação até escolher).
//  - Horizonte (22/11/2026, depois 3 meses por padrão, configurável de 1 a 12): só são criados títulos com vencimento até N meses depois da data da sincronização; os
//    demais aparecem na simulação como "fora do horizonte" e entram quando chegarem na janela.
//  - Plano: de-para "plano IXC (id) → Classificação · Plano do app" (catalogos tipo de_para_plano_ixc, editado pelo
//    admin na tela); sem de-para → pendência "plano IXC N sem correspondência".
//  - Receitas: só baixas em dinheiro (tipo D), uma por lançamento, conta Dinheiro, RECEITAS / Dinheiro, recebida e
//    conciliada na data (formato do pagarNoCaixa). Recebimentos em dinheiro: gravados só pelo botão "Gravar sincronização", com a prévia (GRAVACAO_IXC.receitas);
//    a execução automática nunca lê nem grava recebimentos (TRAVAS_AGENDA em ixc-agenda.functions.ts).
//  - Vínculo (primeira sincronização do acesso): enquanto não for concluído nada é criado; pares por empresa, valor ao
//    centavo, vencimento e descrição parecida.
//  - Toda alteração leva dados.alteradoPor = 'IXC'.

import { mesmoDado } from './igualdade-dados';
import { camposMesclaExtrato } from './conciliacao-mescla';
import { CAMPOS_APAGAR, CAMPOS_BAIXA, RECURSO, STATUS_APAGAR, TIPO_CONTA_CAIXA, TIPO_PAGAMENTO_DINHEIRO, TIPO_RECEBIMENTO_DINHEIRO } from './ixc-campos';
import { lancamentoExecutado } from './aprovacoes';
import { INICIO_RECEITAS_PADRAO, LIMITE_ESTORNOS_RECEITAS, PERCENTUAL_ESTORNOS_RECEITAS } from './ixc-receitas-inicio';
import { classificarMovimento } from './classificador';
import { ehContaFicha, SOCIOS } from './socios';
import { empresaCanonica, mesmaConta, mesmaEmpresa, sentidoDoLancamento } from './utils';
import { filialDoCadastro } from './importacao-planilha';
import { MOTIVO_NAO_CADASTRADA } from './cadastro-empresa-filial';
import { filiaisDaEmpresa } from './opcoes-edicao';
import type { ContaBancaria } from './types';

/** Sem acento, maiúsculas (mesma regra de comparação de nomes do app). */
const normalizarTexto = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();

export type AcessoChave = 'ibl' | 'mlnet';
/** Travas da gravação, separadas: despesas (contas a pagar, e o vínculo) e receitas (recebimentos em dinheiro).
 *  Constantes no código (não são configuráveis pela tela). Receitas desligadas: aparecem só na simulação, marcadas
 *  "não gravadas", e nunca vão para a gravação. */
/** Descrição de um recebimento: "Rec. <histórico> doc.: <N>". O histórico do IXC já pode trazer "doc.: N": nesse caso o
 *  documento não é acrescentado de novo (sem "doc.: 4148577 doc.: 4148577"). */
export function descricaoRecebimento(historico: string | null | undefined, documento: string): string {
  const nome = String(historico ?? '').replace(/^\s*rec\.?\s*/i, '').trim() || 'Recebimento';
  const traz = /\bdoc\.?\s*:/i.test(nome);
  return `Rec. ${nome}${!traz && documento ? ` doc.: ${documento}` : ''}`;
}

export type TravasGravacao = { despesas: boolean; receitas: boolean };
export const GRAVACAO_IXC: Readonly<TravasGravacao> = { despesas: true, receitas: true };
/** Nada liberado (as duas travas desligadas): só a simulação funciona. */
export const MODO_SOMENTE_SIMULACAO = !GRAVACAO_IXC.despesas && !GRAVACAO_IXC.receitas;
/** Recebimentos: só pela gravação manual (botão, com a prévia). A sincronização automática não lê recebimentos. */
export const MENSAGEM_MODO_TESTE = 'Modo de teste: nada é gravado.';
export const MENSAGEM_RECEITAS_TESTE = 'Receitas (recebimentos em dinheiro): só simulação, não são gravadas.';
/** Operação deste recurso pode ser gravada com as travas atuais? */
export const podeGravar = (recurso: string, travas: TravasGravacao = GRAVACAO_IXC) => (recurso === RECURSO.baixas ? travas.receitas : travas.despesas);
/** Horizonte padrão: só títulos com vencimento até 3 meses depois da data da sincronização são criados. O admin muda na
 *  tela (1 a 12 meses), gravado em catalogos (tipo ixc_horizonte). */
export const MESES_HORIZONTE = 3;
export const MESES_HORIZONTE_MIN = 1;
export const MESES_HORIZONTE_MAX = 12;
export const TIPO_HORIZONTE = 'ixc_horizonte';
/** Último vencimento dentro do horizonte (AAAA-MM-DD): a data da sincronização + `meses` (31/01 → 30/04 em 3 meses;
 *  29/02 → 28/02 em 12 meses: o dia é limitado ao último do mês de destino). */
export function limiteHorizonte(agora: string, meses: number = MESES_HORIZONTE): string {
  const d = /^\d{4}-\d{2}-\d{2}/.test(agora) ? agora.slice(0, 10) : new Date().toISOString().slice(0, 10);
  const [a, m, dia] = d.split('-').map(Number) as [number, number, number];
  const ultimo = new Date(Date.UTC(a + Math.floor((m - 1 + meses) / 12), ((m - 1 + meses) % 12) + 1, 0)).getUTCDate();
  const mes = ((m - 1 + meses) % 12) + 1, ano = a + Math.floor((m - 1 + meses) / 12);
  return `${ano}-${String(mes).padStart(2, '0')}-${String(Math.min(dia, ultimo)).padStart(2, '0')}`;
}
/** Meses do horizonte configurado: inteiro entre MIN e MAX; qualquer outro valor vira o padrão. */
export const horizonteValido = (v: unknown) => (Number.isInteger(v) && (v as number) >= MESES_HORIZONTE_MIN && (v as number) <= MESES_HORIZONTE_MAX ? (v as number) : MESES_HORIZONTE);
export const CORTE_IXC = '2026-11-01';
/** Modo da leitura do fn_apagar. "mes": só o período de vencimento (mês atual; do mês anterior até o dia 10). Não cancela
 *  ausentes. "completa": tudo a partir do corte; é a única que cancela os sumidos. */
export type ModoLeitura = 'mes' | 'completa';
export const MODOS_LEITURA: readonly ModoLeitura[] = ['mes', 'completa'];
export type PeriodoLeitura = { inicio: string; fim: string | null };
/** Período lido (AAAA-MM-DD), pelo dia de Brasília de `agora`. Nunca antes do corte (01/11/2026).
 *  mes: dias 1–10 → do 1º dia do mês anterior ao último do mês atual; dia 11 em diante → do 1º ao último dia do mês atual.
 *  completa: a partir do corte, sem fim. */
export function periodoLeitura(modo: ModoLeitura, agora: string): PeriodoLeitura {
  if (modo === 'completa') return { inicio: CORTE_IXC, fim: null };
  const hoje = new Date(Date.parse(agora) - 3 * 3600_000).toISOString().slice(0, 10);
  const [a, m, dia] = hoje.split('-').map(Number) as [number, number, number];
  const ultimo = (ano: number, mes: number) => new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  const iso = (ano: number, mes: number, d: number) => `${ano}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const mesAnterior = m === 1 ? [a - 1, 12] as const : [a, m - 1] as const;
  const [anoIni, mesIni] = dia <= 10 ? mesAnterior : [a, m] as const;
  const inicio = iso(anoIni, mesIni, 1) < CORTE_IXC ? CORTE_IXC : iso(anoIni, mesIni, 1);
  return { inicio, fim: iso(a, m, ultimo(a, m)) };
}
export const MOTIVO_CANCELAMENTO_IXC = 'cancelada pelo sistema IXC';
export const ALTERADO_POR_IXC = 'IXC';
export const CONTA_DINHEIRO = 'Dinheiro';
export const CLASSIFICACAO_RECEITA = 'RECEITAS';
export const PLANO_DINHEIRO = 'Dinheiro';
export const MOTIVO_DATA_INVALIDA = 'data inválida no IXC';
/** Ano entre 2000 e 2100 (datas fora disso, como 2914, são erro de digitação no IXC). */
export const anoPlausivel = (data: string) => { const a = Number(String(data).slice(0, 4)); return a >= 2000 && a <= 2100; };
export const AVISO_RECEITAS_SEM_LEITURA = 'Nenhuma leitura de recebimentos funcionou (baixas sem filtro de data nem títulos recebidos): as receitas em dinheiro ficam fora. Contate o suporte do IXC.';

/** De-para das filiais do IXC (fonte: planilha da usuária): número da filial no IXC → nome, empresa (como gravada nos
 *  lançamentos já existentes) e nome da filial a procurar no cadastro do app (null = filial a definir: fica vazia). */
export type FilialIxc = { nome: string; empresa: string; filialApp: string | null };
export const EMPRESA_IBL = 'IBL NET';
export const EMPRESA_NET_PARA = 'NET PARA';
export const EMPRESA_ML_NET = 'ML NET';
export const DE_PARA_FILIAIS: Readonly<Record<AcessoChave, Readonly<Record<string, FilialIxc>>>> = {
  ibl: {
    '1': { nome: 'Tailândia', empresa: EMPRESA_IBL, filialApp: 'Tailândia' },
    '2': { nome: 'Imperatriz (IBL)', empresa: EMPRESA_IBL, filialApp: 'Imperatriz (IBL)' },
    '3': { nome: 'Mãe do Rio', empresa: EMPRESA_IBL, filialApp: 'Mãe do Rio' },
    '4': { nome: 'Quatro bocas', empresa: EMPRESA_IBL, filialApp: 'Quatro bocas' },
    '5': { nome: 'Concórdia', empresa: EMPRESA_IBL, filialApp: 'Concórdia' },
    '6': { nome: 'Paragominas (IBL)', empresa: EMPRESA_IBL, filialApp: 'Paragominas (IBL)' },
    '7': { nome: 'Paragominas (NET PARA)', empresa: EMPRESA_NET_PARA, filialApp: 'Paragominas (NET PARA)' },
    '8': { nome: 'Ipixuna', empresa: EMPRESA_NET_PARA, filialApp: 'Ipixuna' },
    '9': { nome: 'Palmares', empresa: EMPRESA_NET_PARA, filialApp: 'Palmares' },
    '10': { nome: 'Forquilha', empresa: EMPRESA_NET_PARA, filialApp: 'Forquilha' },
    '11': { nome: 'IBL CONTEUDOS DIGITAIS LTDA', empresa: EMPRESA_IBL, filialApp: 'IBL NET CONTEUDOS DIGITAIS LTDA' },
    // Definida pela usuária em 22/11/2026: IBL - TECNOLOGIA → IBL NET, Filial - Paragominas (ER DE ABREU).
    '12': { nome: 'IBL - TECNOLOGIA', empresa: EMPRESA_IBL, filialApp: 'Paragominas (ER DE ABREU)' },
  },
  mlnet: {
    '1': { nome: 'Capanema', empresa: EMPRESA_ML_NET, filialApp: 'Capanema' },
    '2': { nome: 'Capitão poço', empresa: EMPRESA_ML_NET, filialApp: 'Capitão poço' },
    '3': { nome: 'Ourém', empresa: EMPRESA_ML_NET, filialApp: 'Ourém' },
    '4': { nome: 'Tracuateua', empresa: EMPRESA_ML_NET, filialApp: 'Tracuateua' },
  },
};
/** Empresas de cada acesso (para os candidatos do vínculo), com o nome gravado nos lançamentos. */
export const GRUPOS_DO_ACESSO: Readonly<Record<AcessoChave, string[]>> = { ibl: [EMPRESA_IBL, EMPRESA_NET_PARA], mlnet: [EMPRESA_ML_NET] };

/** `plano`: id do plano (id_conta) visto no IXC na última sincronização; a troca dele no IXC muda a classificação e o
 *  plano no app (também em despesa paga ou conciliada). */
export type BlocoIxc = { acesso: AcessoChave; recurso: string; id: string; documento: string; sincronizadoEm: string; plano?: string; /** Código do favorecido (fornecedor) no IXC. */ favorecido?: string };
export type RegistroApp = { id: string; dados: Record<string, any>; updated_at: string };

export const idDeterministico = (acesso: AcessoChave, recurso: string, ixcId: string) => `ixc-${acesso}-${recurso}-${ixcId}`;
const chaveIxc = (recurso: string, ixcId: string) => `${recurso}:${ixcId}`;

// ---------- Conversões ----------
const texto = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
/** Data do IXC (AAAA-MM-DD..., ou DD/MM/AAAA) → AAAA-MM-DD; vazia ou zerada → ''. */
export function dataIxc(v: unknown): string {
  const s = texto(v);
  let d = '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) d = s.slice(0, 10);
  else if (/^\d{2}\/\d{2}\/\d{4}/.test(s)) d = `${s.slice(6, 10)}-${s.slice(3, 5)}-${s.slice(0, 2)}`;
  return d && !d.startsWith('0000') && d.slice(5, 7) !== '00' ? d : '';
}
/** Valor do IXC ("123.45" ou "123,45") → número com 2 casas. */
/** Regra final do valor do título: A, C e P → valor do título (P com o aviso do já pago); F (baixado) → valor_total_pago
 *  (com juros/multa), senão valor_pago, senão valor. Guarda o valor original e a diferença (juros/multa). */
export function valorDoTitulo(t: Record<string, unknown>, status: string): { original: number; aplicado: number; jurosMulta: number; total: number } {
  const original = valorIxc(t[CAMPOS_APAGAR.valor]);
  const total = valorIxc(t[CAMPOS_APAGAR.valorTotalPago]);
  const pago = valorIxc(t[CAMPOS_APAGAR.valorPago]);
  const aplicado = status === STATUS_APAGAR.pago ? (total > 0 ? total : pago > 0 ? pago : original) : original;
  return { original, aplicado, jurosMulta: Math.round((aplicado - original) * 100) / 100, total };
}
/** Baixa do título no IXC (pago ou parcial): valor (total pago, senão valor pago) e data de pagamento. Sem valor ou data: undefined. */
export function baixaDoIxc(t: Record<string, unknown>, status: string): { valor: number; data: string } | undefined {
  if (status !== STATUS_APAGAR.pago && status !== STATUS_APAGAR.parcial) return undefined;
  const valor = valorIxc(t[CAMPOS_APAGAR.valorTotalPago]) || valorIxc(t[CAMPOS_APAGAR.valorPago]);
  const data = dataIxc(t[CAMPOS_APAGAR.pagamento]);
  return valor > 0 && data ? { valor, data } : undefined;
}
export function valorIxc(v: unknown): number {
  let s = texto(v);
  if (s.includes(',') && !s.includes('.')) s = s.replace(',', '.');
  else if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}
const cent = (v: unknown) => Math.round(Number(v || 0) * 100);
const primeiro = (r: Record<string, unknown>, campos: readonly string[]) => { for (const c of campos) { const v = texto(r[c]); if (v) return v; } return ''; };

/** Empresa pela filial do IXC, com o nome dos lançamentos já existentes ("IBL NET", "NET PARA", "ML NET"); null se a
 *  filial não está no de-para do acesso. */
export function empresaDaFilial(acesso: AcessoChave, filialId: string): string | null {
  return DE_PARA_FILIAIS[acesso][texto(filialId)]?.empresa ?? null;
}

/** Filial do app para a filial do IXC: o nome exato do cadastro (filialDoCadastro, como na importação de planilha).
 *  Procura primeiro o nome completo do de-para ("Filial - Paragominas (IBL)") e só depois a forma sem o sufixo entre
 *  parênteses ("Filial - Paragominas"). Sem nome no de-para (a definir) ou sem correspondência no cadastro: vazia. */
export function filialDoApp(acesso: AcessoChave, filialId: string, bancos: ContaBancaria[]): { filial: string; encontrada: boolean; aDefinir: boolean } {
  const d = DE_PARA_FILIAIS[acesso][texto(filialId)];
  if (!d || !d.filialApp) return { filial: '', encontrada: false, aDefinir: !!d };
  const doCadastro = filiaisDaEmpresa(bancos, d.empresa);
  const semSufixo = d.filialApp.replace(/\s*\([^)]*\)\s*$/, '').trim();
  for (const candidato of [...new Set([d.filialApp, semSufixo])].filter(Boolean)) {
    const nome = filialDoCadastro(candidato, d.empresa, bancos);
    if (doCadastro.includes(nome)) return { filial: nome, encontrada: true, aDefinir: false };
  }
  return { filial: '', encontrada: false, aDefinir: false };
}

/** Leitura de um recurso do IXC na simulação (resultado, quantidade e o erro com o mesmo mascaramento do teste de
 *  conexão). Principal = decide se a leitura está completa (fn_apagar, e baixas para as receitas); apoio = nomes. */
export type Leitura = { recurso: string; papel: 'principal' | 'apoio'; resultado: 'ok' | 'erro'; quantidade?: number; completo?: boolean; formato?: string; erro?: string; semPermissao?: boolean;
  /** Progresso da leitura paginada: páginas lidas e total de páginas (pelo total do IXC), quando houver. */
  progresso?: { paginas: number; de?: number };
  /** Tempo da leitura, em milissegundos (a leitura de recebimentos mostra o total). */
  tempoMs?: number;
  /** Campos que vieram nos registros (diagnóstico: ex. achar a conta/caixa do recebimento em dinheiro). */
  campos?: CampoLido[];
  /** De quais registros vieram os campos (ex.: "títulos pagos (F): 303"). */
  camposDe?: string };
/** Campo lido do IXC: nome e, nos campos de código (conta, caixa, tipo, forma, carteira, portador), os valores e quantos. */
export type CampoLido = { campo: string; valores?: { valor: string; quantidade: number }[] };
const CAMPO_DE_CODIGO = /conta|caixa|tipo|forma|carteira|portador/i;
/** Nomes dos campos dos registros e, só nos campos de código, até 10 valores curtos (≤ 20 caracteres) com a quantidade.
 *  Nada de nomes de clientes nem textos livres (histórico, obs). */
export function camposDosRegistros(registros: Record<string, unknown>[]): CampoLido[] {
  const nomes = [...new Set(registros.flatMap(r => Object.keys(r ?? {})))].sort();
  return nomes.map(campo => {
    if (!CAMPO_DE_CODIGO.test(campo)) return { campo };
    const cont = new Map<string, number>();
    for (const r of registros) { const v = String(r?.[campo] ?? '').trim(); if (v.length <= 20) cont.set(v || '(vazio)', (cont.get(v || '(vazio)') ?? 0) + 1); }
    const valores = [...cont].map(([valor, quantidade]) => ({ valor, quantidade })).sort((a, b) => b.quantidade - a.quantidade || a.valor.localeCompare(b.valor)).slice(0, 10);
    return { campo, ...(valores.length ? { valores } : {}) };
  });
}
/** Linha do de-para na simulação: filial do IXC, nome, empresa, filial do app encontrada e quantos títulos. */
export type LinhaDePara = { filial: string; nome: string; empresa: string; filialApp: string; titulos: number; noDePara: boolean };

/** Plano do app com o mesmo nome (sem acento/maiúsculas) do plano analítico do IXC. */
export function planoDoApp(nomeIxc: string, planosApp: { nome: string; categoria: string }[]): { nome: string; categoria: string } | null {
  const k = normalizarTexto(nomeIxc).replace(/\s+/g, ' ').trim();
  if (!k) return null;
  return planosApp.find(p => normalizarTexto(p.nome).replace(/\s+/g, ' ').trim() === k) ?? null;
}

// ---------- De-para dos planos do IXC ----------
/** De-para "plano IXC (id_conta do fn_apagar) → Classificação · Plano do app" de um acesso (catalogos, tipo
 *  de_para_plano_ixc: uma linha por acesso e id). */
export const TIPO_DE_PARA_PLANO = 'de_para_plano_ixc';
/** Plano do IXC "classificar pela descrição" (ex.: DESPESA PADRÃO, 43808): sem plano fixo; cada título é classificado
 *  pelo fornecedor, pelo classificador ou pela escolha do analista (senão fica pendente). */
export type DeParaPlano = { classificacao: string; planoContas: string; pelaDescricao?: boolean };
/** Texto da planilha para "classificar pela descrição" (coluna Classificação app). */
export const CLASSIFICAR_PELA_DESCRICAO = '(classificar pela descrição)';
export const MOTIVO_DESPESA_PADRAO = 'DESPESA PADRÃO – escolher plano';
/** Regra do fornecedor: pelo menos estas despesas do app com o mesmo fornecedor e confiança mínima (a mais frequente). */
export const MINIMO_PARES_FORNECEDOR = 2;
export const CONFIANCA_FORNECEDOR = 0.8;
export const motivoPlanoSemCorrespondencia = (id: string) => `plano IXC ${id} sem correspondência`;
export const MOTIVO_TITULO_SEM_PLANO = 'título sem plano no IXC (id_conta vazio)';
/** Classificações de receita (fora do de-para, que é só de despesas). */
const CLASSIFICACOES_RECEITA = ['RECEITAS', 'REPASSES ( C )'];
export const classificacaoDeDespesa = (c: string) => !!String(c ?? '').trim() && !CLASSIFICACOES_RECEITA.includes(normalizarTexto(c).replace(/\s+/g, ' ').trim());
/** O de-para aponta para um plano de despesa que existe no catálogo do app? Devolve o plano com a grafia do catálogo.
 *  "Classificar pela descrição" não aponta para um plano fixo: devolve null. */
export function planoDoDePara(dp: DeParaPlano | undefined, planosApp: { nome: string; categoria: string }[]): { nome: string; categoria: string } | null {
  if (!dp || dp.pelaDescricao || !classificacaoDeDespesa(dp.classificacao)) return null;
  const n = (v: string) => normalizarTexto(v).replace(/\s+/g, ' ').trim();
  return planosApp.find(p => n(p.categoria) === n(dp.classificacao) && n(p.nome) === n(dp.planoContas)) ?? null;
}
/** Linha da tabela de planos do IXC na simulação: id, nome no IXC (com a permissão do planejamento_analitico), quantos
 *  títulos, um exemplo de descrição, o de-para atual e, sem de-para, a sugestão pelo nome. */
export type LinhaPlanoIxc = { id: string; nomeIxc: string; quantidade: number; exemplo: string; dePara: DeParaPlano | null; sugestao: DeParaPlano | null;
  /** Até 3 títulos de exemplo (fornecedor, descrição, valor, vencimento, filial do IXC). */
  exemplos?: ExemploPlano[];
  /** Sugestão pelos pares do vínculo: o Classificação · Plano mais frequente nas despesas do app pareadas com títulos
   *  deste plano (`pares` de `total`). Sem pares: null. */
  sugestaoPares?: (DeParaPlano & { pares: number; total: number }) | null };
export type ExemploPlano = { fornecedor: string; descricao: string; valor: number; vencimento: string; filial: string };
const SEP_PLANO = '\u0001';
/** Conta, por id de plano do IXC, o Classificação · Plano das despesas do app pareadas (só planos de despesa). */
export function contarParesPorPlano(pares: { plano?: string; dados: Record<string, any> | undefined }[]): Map<string, Map<string, number>> {
  const r = new Map<string, Map<string, number>>();
  for (const p of pares) {
    const id = String(p.plano ?? '').trim(); const c = String(p.dados?.classificacao ?? '').trim(); const pl = String(p.dados?.planoContas ?? '').trim();
    if (!id || id === '0' || !c || !pl || !classificacaoDeDespesa(c)) continue;
    const m = r.get(id) ?? new Map<string, number>(); const k = `${c}${SEP_PLANO}${pl}`;
    m.set(k, (m.get(k) ?? 0) + 1); r.set(id, m);
  }
  return r;
}
/** A mais frequente (empate: ordem alfabética), com quantos pares e o total do id. */
export function sugestaoDosPares(contagem: Map<string, number> | undefined): LinhaPlanoIxc['sugestaoPares'] {
  if (!contagem?.size) return null;
  const total = [...contagem.values()].reduce((a, b) => a + b, 0);
  const [k, pares] = [...contagem].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'pt-BR'))[0]!;
  const [classificacao, planoContas] = k.split(SEP_PLANO) as [string, string];
  return { classificacao, planoContas, pares, total };
}

// ---------- Conta do pagamento (despesas pagas) ----------
export type ContaIxcCadastro = { nome: string; tipo: string };
/** Número da conta no nome ("BRADESCO CC 26.517-9" → "26517-9"; zeros à esquerda ignorados). */
export function numeroContaIxc(nome?: string | null): string | null {
  const m = String(nome ?? '').replace(/(\d)\.(?=\d)/g, '$1').match(/(\d{2,12})\s*-\s*([\dXx])(?![\d])/);
  return m ? `${m[1]!.replace(/^0+/, '') || '0'}-${m[2]!.toUpperCase()}` : null;
}
/** Conta bancária do app (ativa, tipo banco, da empresa do título) para a conta do IXC: mesmo número; sem número, mesmo
 *  nome (sem acento, maiúsculas e separadores). Mais de uma ou nenhuma: null (sem conta identificável). */
export function contaAppDaContaIxc(nomeIxc: string, empresa: string, bancos: ContaBancaria[]): ContaBancaria | null {
  // A Ficha Sócio é compartilhada (empresa "Todas"): a conta de ficha do IXC vai para ela, qualquer que seja a empresa.
  if (ehContaFicha(nomeIxc)) { const fichas = (bancos ?? []).filter(b => b?.nome && b.ativa !== false && ehContaFicha(b.nome)); return fichas.length === 1 ? fichas[0]! : null; }
  const daEmpresa = (bancos ?? []).filter(b => b?.nome && b.ativa !== false && (b.tipo ?? 'banco') === 'banco' && mesmaEmpresa(String(b.empresaNome ?? ''), empresa));
  const num = numeroContaIxc(nomeIxc);
  if (num) { const porNumero = daEmpresa.filter(b => numeroContaIxc(b.nome) === num); return porNumero.length === 1 ? porNumero[0]! : null; }
  const n = (v: string) => normalizarTexto(v).replace(/[^A-Z0-9]+/g, ' ').trim();
  const porNome = n(nomeIxc) ? daEmpresa.filter(b => n(b.nome) === n(nomeIxc)) : [];
  return porNome.length === 1 ? porNome[0]! : null;
}
/** Mesmo texto de situacao-pagamento.ts (que não é importado aqui: ele carrega o cliente do Supabase). */
export const AVISO_PAGO_SEM_CONTA = 'pago no IXC — escolher a conta';
export const MOTIVO_PAGO_DIFERENTE = 'Pago no IXC com dados diferentes do pagamento registrado no app';
export const MOTIVO_ALTERADO_EM_PAGO = 'Valor, vencimento ou conta alterados no IXC; pago ou conciliado no app';
const brl = (v: number) => `R$ ${v.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
const dataBr = (d: string) => (/^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
/** "valor: R$ 100,00 no app → R$ 120,00 no IXC; vencimento: …" */
export const textoDiferencas = (difs: Diferenca[]) => difs.map(d => `${d.campo}: ${d.app || '(vazio)'} no app → ${d.ixc || '(vazio)'} no IXC`).join('; ');
/** CSV "Pagas no app, em aberto no IXC" (para dar a baixa no IXC). */
export function csvPagasNoAppAbertasNoIxc(itens: PagaNoAppAbertaNoIxc[]): string {
  const esc = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const linhas = itens.map(i => [i.ixcId, i.descricao, i.empresa, dataBr(i.vencimento), dataBr(i.dataPagamento), i.valor.toFixed(2).replace('.', ','), i.conta, i.quemPagou, i.conciliado ? 'sim' : 'não'].map(x => esc(String(x))).join(';'));
  return ['Título IXC;Descrição;Empresa;Vencimento;Data de pagamento;Valor;Conta;Quem pagou;Conciliado', ...linhas].join('\n');
}
/** Destino do pagamento de um título pago (F). */
export type PagamentoIxc =
  | { destino: 'dinheiro'; contaIxc: string }
  | { destino: 'banco'; contaIxc: string; conta: string }
  | { destino: 'sem_conta'; contaIxc: string; motivo: string }
  /** Conta marcada "(ignorar despesas desta conta)" no de-para: o título não é criado nem atualizado. */
  | { destino: 'ignorada'; contaIxc: string };
/** Valores especiais da coluna "Conta do app" do de-para de contas (além do nome de uma conta do app e "Dinheiro"). */
export const CONTA_NAO_USAR = '(não usar em despesa)';
export const CONTA_IGNORAR = '(ignorar despesas desta conta)';
/** Tipos do catálogo: de-para de contas (conta do IXC → conta do app) e escolha do analista por título (DESPESA PADRÃO). */
export const TIPO_DE_PARA_CONTA = 'de_para_conta_ixc';
export const TIPO_ESCOLHA_TITULO = 'ixc_escolha_titulo';
/** Opções da coluna "Conta do app": Dinheiro, os dois valores especiais e os nomes das contas bancárias (sem repetir). */
export function opcoesContaApp(nomesContas: string[]): string[] {
  const norm = (v: string) => String(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
  const porChave = new Map<string, string>();
  for (const n of nomesContas ?? []) { const v = String(n ?? '').trim(); if (v && !porChave.has(norm(v))) porChave.set(norm(v), v); }
  const nomes = [...porChave].filter(([k]) => k !== norm(CONTA_DINHEIRO)).map(([, v]) => v)
    .sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base', numeric: true }));
  return [CONTA_DINHEIRO, CONTA_NAO_USAR, CONTA_IGNORAR, ...nomes];
}
/** Título pago numa conta marcada "(ignorar…)" no de-para: fica de fora (nem criado nem atualizado). */
export const contaIgnorada = (t: Record<string, unknown>, deParaContas?: Map<string, string>) => {
  const c = primeiro(t, CAMPOS_APAGAR.contaPagamento);
  return !!c && c !== '0' && deParaContas?.get(c) === CONTA_IGNORAR;
};
/** Caixa no IXC (conta tipo C, ou tipo de pagamento Dinheiro sem conta) → Dinheiro; conta bancária com par único no app
 *  → essa conta; o resto → sem conta identificável. O de-para de contas (conta do IXC → conta do app) vale antes de tudo. */
export function pagamentoDoTitulo(t: Record<string, unknown>, empresa: string, contasIxc: Map<string, ContaIxcCadastro>, bancos: ContaBancaria[], deParaContas?: Map<string, string>): PagamentoIxc {
  const contaIxc = primeiro(t, CAMPOS_APAGAR.contaPagamento);
  const mapeada = contaIxc && contaIxc !== '0' ? deParaContas?.get(contaIxc) : undefined;
  if (mapeada !== undefined) {
    if (mapeada === CONTA_IGNORAR) return { destino: 'ignorada', contaIxc };
    if (mapeada === CONTA_NAO_USAR) return { destino: 'sem_conta', contaIxc, motivo: 'conta marcada "não usar em despesa" no de-para' };
    if (normalizarTexto(mapeada) === normalizarTexto(CONTA_DINHEIRO)) return { destino: 'dinheiro', contaIxc };
    const daEmpresa = (bancos ?? []).find(b => b?.nome && b.ativa !== false && (b.tipo ?? 'banco') === 'banco' && (mesmaEmpresa(String(b.empresaNome ?? ''), empresa) || ehContaFicha(b.nome)) && mesmaConta(b.nome, mapeada));
    return daEmpresa ? { destino: 'banco', contaIxc, conta: daEmpresa.nome } : { destino: 'sem_conta', contaIxc, motivo: `conta "${mapeada}" do de-para sem correspondência em ${empresa}` };
  }
  const tipoPagamento = texto(t[CAMPOS_APAGAR.tipoPagamento]);
  const dinheiro = normalizarTexto(tipoPagamento) === normalizarTexto(TIPO_PAGAMENTO_DINHEIRO);
  const cad = contaIxc && contaIxc !== '0' ? contasIxc.get(contaIxc) : undefined;
  if (cad?.tipo.toUpperCase() === TIPO_CONTA_CAIXA) return { destino: 'dinheiro', contaIxc };
  if (!cad && dinheiro && (!contaIxc || contaIxc === '0' || !contasIxc.size)) return { destino: 'dinheiro', contaIxc };
  if (!cad) return { destino: 'sem_conta', contaIxc, motivo: contaIxc && contaIxc !== '0' ? `conta ${contaIxc} do IXC fora do cadastro lido` : 'título sem conta de pagamento no IXC' };
  const conta = contaAppDaContaIxc(cad.nome, empresa, bancos);
  return conta ? { destino: 'banco', contaIxc, conta: conta.nome } : { destino: 'sem_conta', contaIxc, motivo: `conta "${cad.nome}" do IXC sem conta correspondente em ${empresa}` };
}
/** Campos do lançamento para o pagamento do IXC. Banco: só a conta e a data (sem marcadoPagamento: não vai para a
 *  Aprovação de pagamentos). Dinheiro: pago e conciliado na data (pagarNoCaixa). Sem conta: data e o aviso. */
export function camposDoPagamento(pg: PagamentoIxc, data: string, acesso: AcessoChave, ixcId: string, bancoAtual = ''): Record<string, any> {
  // Lançamento já na Ficha Sócio (vínculo com título baixado em caixa): mantém a ficha; só pago e conciliado na data.
  if (pg.destino === 'dinheiro' && ehContaFicha(bancoAtual)) return { dataPagamento: data, status: 'conciliado', conciliadoCom: `MANUAL-FICHA-IXC-${acesso}-${ixcId}`, conciliacaoManual: true, conciliadoPor: ALTERADO_POR_IXC, conciliadoEm: `${data}T12:00:00.000Z`, ixcPagoSemConta: undefined, ixcBaixa: undefined };
  if (pg.destino === 'dinheiro') return { dataPagamento: data, banco: CONTA_DINHEIRO, formaPagamento: 'Dinheiro', status: 'conciliado', conciliadoCom: `MANUAL-CAIXA-IXC-${acesso}-${ixcId}`, conciliacaoManual: true, conciliadoPor: ALTERADO_POR_IXC, conciliadoEm: `${data}T12:00:00.000Z`, ixcPagoSemConta: undefined, ixcBaixa: undefined };
  // Conta "Ficha Sócio" (sem banco, mesmo tipo banco): pago e conciliado na data, como o caixa, com o nome da ficha.
  if (pg.destino === 'banco' && ehContaFicha(pg.conta)) return { dataPagamento: data, banco: pg.conta, status: 'conciliado', conciliadoCom: `MANUAL-FICHA-IXC-${acesso}-${ixcId}`, conciliacaoManual: true, conciliadoPor: ALTERADO_POR_IXC, conciliadoEm: `${data}T12:00:00.000Z`, ixcPagoSemConta: undefined, ixcBaixa: undefined };
  // ixcBaixa: baixado no IXC em banco, ainda falta conciliar com o extrato (selo "Baixada no IXC — falta conciliar").
  if (pg.destino === 'banco') return { dataPagamento: data, banco: pg.conta, ixcPagoSemConta: undefined, ixcBaixa: true };
  // Sem conta: se o lançamento já tem conta (planilha), fica com ela; senão, sem conta e com o aviso.
  return bancoAtual ? { dataPagamento: data, ixcPagoSemConta: undefined, ixcBaixa: true } : { dataPagamento: data, banco: '', ixcPagoSemConta: true, ixcBaixa: true };
}
/** Linha da tabela de contas de pagamento na simulação (títulos pagos agrupados pela conta do IXC e a empresa). */
export type LinhaContaPagamento = { contaIxc: string; nomeIxc: string; tipoIxc: string; empresa: string; destino: PagamentoIxc['destino']; contaApp: string; titulos: number;
  /** De onde veio o destino: o de-para de contas ou o cadastro automático (conta de mesmo número/nome). */
  origem: 'de_para' | 'automatica' | '' };
/** Conta do cadastro "contas" do IXC para a planilha de contas: títulos pagos, empresas, sugestão automática e de-para. */
export type LinhaContaIxc = { contaIxc: string; nomeIxc: string; tipoIxc: string; titulosPagos: number; empresas: string[]; sugestao: string; deParaAtual: string };

// ---------- Vínculo: escolha automática ----------
/** Descrição normalizada (sem acento, maiúsculas, só letras e números separados por espaço). */
export const descricaoNormalizada = (s: unknown) => normalizarTexto(s).replace(/[^A-Z0-9]+/g, ' ').trim();
/** Identificadores do título na descrição: número de contrato ("CONTRATO 703299824", "CONTR 016884836"), COD PAG / COD
 *  (código de barras, só dígitos) e auto de infração ("N003032906"). Números sem zeros à esquerda, com 6+ dígitos. */
export function identificadores(texto0: string): string[] {
  const t = normalizarTexto(texto0);
  const ids = new Set<string>();
  const num = (v: string) => { const d = v.replace(/\D/g, '').replace(/^0+/, ''); if (d.length >= 6) ids.add(`N${d}`); };
  for (const m of t.matchAll(/\bCONTR(?:ATO)?\b\.?\s*(?:N[O°º]?\.?\s*)?:?\s*(\d[\d.\-\/]{4,})/g)) num(m[1]!);
  for (const m of t.matchAll(/\bCOD(?:IGO)?\b\.?\s*(?:DE\s+)?(?:PAG(?:AMENTO)?|PG|BARRAS)?\s*:?\s*(\d[\d .]{9,})/g)) num(m[1]!);
  for (const m of t.matchAll(/(?<![A-Z0-9])([A-Z]\d{9})(?!\d)/g)) ids.add(`A${m[1]}`);
  return [...ids];
}
/** Parcela na descrição ("PARCELA 2/90", "Parcela: 1/1") → "2/90"; sem parcela → null. */
export function parcelaDe(texto0: string): string | null {
  const m = normalizarTexto(texto0).match(/\bPARCELA\s*:?\s*(\d{1,3})\s*\/\s*(\d{1,3})\b/);
  return m ? `${Number(m[1])}/${Number(m[2])}` : null;
}
/** Escolha automática entre os candidatos (mesma empresa, valor e vencimento): descrição idêntica (normalizada) a um
 *  único candidato; ou um único candidato com o mesmo contrato, COD PAG ou auto de infração E a mesma parcela. */
export function escolhaAutomatica<R extends { dados: Record<string, any> }>(descricao: string, documento: string, cands: R[]): R | null {
  const d = descricaoNormalizada(descricao);
  const iguais = d ? cands.filter(r => descricaoNormalizada(r.dados.item) === d) : [];
  if (iguais.length === 1) return iguais[0]!;
  if (iguais.length > 1) return null;
  const ids = identificadores(`${descricao} ${documento}`);
  if (!ids.length) return null;
  const parcela = parcelaDe(descricao);
  const porId = cands.filter(r => { const item = String(r.dados.item ?? ''); return identificadores(item).some(x => ids.includes(x)) && parcelaDe(item) === parcela; });
  return porId.length === 1 ? porId[0]! : null;
}

// ---------- Plano da sincronização ----------
/** 'situacao': só grava a situação de origem (A/F/P/C) do título; não é ação para o analista (fica fora das contagens). */
export type TipoOperacao = 'criar' | 'atualizar' | 'pagar' | 'cancelar' | 'ignorar' | 'situacao' | 'designorar';
/** Para conferência na tela: fornecedor, valor, vencimento (ou data do recebimento) e filial do IXC. */
export type Detalhe = { fornecedor: string; valor: number; vencimento: string; filial: string };
/** `dependeDe`: operações que precisam estar gravadas antes (a despesa antes da linha do extrato); se falharem, esta não é gravada. */
export type Operacao = { tipo: TipoOperacao; id: string; recurso: string; ixcId: string; descricao: string; valor: number; versao: string | null; dados: Record<string, any>; detalhe?: Detalhe; dependeDe?: string[] };
export type Pendencia = { recurso: string; ixcId: string; descricao: string; motivo: string; detalhe?: Detalhe };
/** Diferença entre o app e o IXC num conflito (antes = app, depois = IXC). */
export type Diferenca = { campo: string; app: string; ixc: string };
export type Conflito = { id: string; ixcId: string; descricao: string; motivo: string; detalhe?: Detalhe; diferencas?: Diferenca[] };
/** Pago (ou conciliado) no app e em aberto no IXC: o app não muda; a lista serve para dar a baixa no IXC. */
export type PagaNoAppAbertaNoIxc = { id: string; ixcId: string; descricao: string; empresa: string; vencimento: string; dataPagamento: string; valor: number; conta: string; quemPagou: string; conciliado: boolean };
export type Aviso = { id?: string; ixcId?: string; texto: string };
export type ItemVinculo = { ixcId: string; descricao: string; valor: number; vencimento: string; empresa: string; documento: string; fornecedor: string; filial: string; plano?: string;
  /** Título pago (F) ou parcial (P) com valor_total_pago: também casa com o lançamento pelo total (com juros/multa). */
  valorTotalPago?: number };
export type CandidatoVinculo = { appId: string; versao: string; descricao: string; vencimento?: string; valor?: number };
export type Vinculo = {
  pares: (ItemVinculo & CandidatoVinculo & { descricaoApp: string; /** Casou pelo total pago, não pelo valor do título. */ casouPeloTotal?: boolean; jurosMultaIxc?: number })[];
  /** `aproximado`: veio da segunda busca (vencimento até 10 dias ou descrição muito parecida no mesmo mês). */
  revisao: (ItemVinculo & { candidatos: CandidatoVinculo[]; aproximado?: boolean; decidido?: 'mesmo' })[];
  /** Só no IXC dentro do horizonte (serão criados depois do vínculo). */
  soNoIxc: ItemVinculo[];
  /** Só no IXC com vencimento depois do horizonte: entram quando chegarem na janela. */
  soNoIxcForaDoHorizonte?: number;
  /** Pares escolhidos sozinhos pela regra nova (descrição idêntica, ou contrato/COD PAG/auto de infração + parcela). */
  automaticos?: number;
  soNoApp: { appId: string; descricao: string; valor: number; vencimento: string; empresa: string; versao?: string }[];
  /** "Só no IXC" por mês de vencimento (AAAA-MM). */
  soNoIxcPorMes: { mes: string; quantidade: number }[];
};
/** Título do IXC que não será criado porque há lançamento manual parecido no app (vínculo já concluído). */
export type PossivelDuplicidade = { ixcId: string; descricao: string; valor: number; vencimento: string; empresa: string; documento: string; fornecedor: string; filial: string; plano?: string; candidatos: CandidatoVinculo[]; decidido?: 'mesmo' };
/** Lançamento criado pelo IXC (id ixc-…) que já foi pago e tem um lançamento do extrato parecido. */
/** Uma linha de baixa do documento de exemplo (campos principais, sem texto de outros campos). */
export type LinhaExemploBaixa = { id: string; data: string; conta: string; campoValor: string; valor: number; credito?: string; debito?: string; historico: string; idReceber: string; idPagar: string; pagamento: boolean };
export type CopiaCriadaIxc = { id: string; versao: string; descricao: string; valor: number; data: string; empresa: string; banco: string; dinheiro: boolean };
export type RevisaoCopiaIxc = { ixcId: string; copia: CopiaCriadaIxc; extratos: { appId: string; versao: string; descricao: string; valor: number; data: string; empresa: string; banco: string }[] };
/** Cópia criada pelo IXC já paga, sem lançamento do extrato igual: conferir (ignorar ou manter). `proximos` ajuda a conferir. */
export type CopiaSemPar = { ixcId: string; copia: CopiaCriadaIxc; proximos: { appId: string; versao: string; descricao: string; valor: number; data: string; empresa: string; banco: string; origem: 'manual' | 'extrato' }[] };
/** Lançamento de extrato usado como candidato (mesma conta, saída, valor e data de pagamento). */
export type ExtratoCandidato = { appId: string; versao: string; descricao: string; valor: number; data: string; empresa: string; banco: string };
/** Pago no IXC por conta bancária com mais de uma saída pendente no extrato: a escolha da linha (a despesa já existe). */
export type EscolhaExtrato = { ixcId: string; descricao: string; valor: number; pagamento: string; conta: string; documento: string; plano?: string; outraConta?: boolean; candidatos: ExtratoCandidato[] };
/** Pagamentos em lote (títulos do mesmo dia e conta) conciliados juntos com uma linha do extrato (soma ± R$ 0,05). */
export type LoteExtrato = { conta: string; data: string; titulos: { ixcId: string; descricao: string; valor: number }[]; soma: number; linha: ExtratoCandidato };
/** Pago no IXC, criado como pago e ainda sem saída conciliada no extrato (aguardando). Nunca é ignorado. */
export type AguardandoExtrato = { ixcId: string; descricao: string; valor: number; pagamento: string; conta: string };
/** Título que a regra antiga ("o extrato prevalece") tinha ignorado e que agora volta a ser criado (mostrado antes de gravar). */
/** Caso (A: cria e concilia, a linha sai do total; B: só vincula à despesa existente; C: possível duplicidade; D: cria aguardando) e o valor que a criação soma ao total do mês. */
export type Reprocessado = AguardandoExtrato & { caso: 'A' | 'B' | 'C' | 'D'; impacto: number };
export const TOLERANCIA_LOTE_EXTRATO = 0.05;
/** Diferença máxima, em dias, entre a data do pagamento no IXC e a da saída no extrato. */
export const DIAS_PAGAMENTO_EXTRATO = 1;
/** Quem concilia na regra automática do IXC (campo "Conciliado por"). */
export const CONCILIADO_POR_IXC = 'IXC (automático)';
/** Prefixo da chave comum aos dois lados do par (despesa do IXC e linha do extrato). */
export const PREFIXO_PAR_IXC = 'IXC-PAR-';
/** Motivo da marca automática da regra antiga: a marca é desfeita e o título volta a ser criado. */
export const MOTIVO_EXTRATO_PREVALECE = 'pago no IXC em dia já conciliado; o extrato prevalece';
export const chaveParIxc = (acesso: AcessoChave, ixcId: string) => `${PREFIXO_PAR_IXC}${acesso}-${ixcId}`;
export const chaveLoteIxc = (acesso: AcessoChave, linhaId: string) => `${PREFIXO_PAR_IXC}${acesso}-LOTE-${linhaId}`;
/** Lançamento conciliado pela regra do IXC (despesa ou linha do extrato do par). */
export const ehParIxc = (d: Record<string, any> | undefined) => String(d?.conciliadoCom ?? '').startsWith(PREFIXO_PAR_IXC);
/** Linha do extrato ainda não conciliada no app (sem status conciliado e sem vínculo manual). */
export const linhaPendente = (d: Record<string, any> | undefined) => String(d?.status ?? '') !== 'conciliado' && !d?.conciliadoCom && !d?.vinculadoA;
const dataDaSaida = (r: RegistroApp) => String(r.dados.dataPagamento || r.dados.dataLancamento || '').slice(0, 10);
/** Busca a saída do pagamento: valor igual ao centavo e data até 1 dia. Procura na mesma conta; só se não houver nenhuma,
 *  nas outras contas da mesma empresa (o chamador tira da lista as saídas já usadas nesta rodada). */
export type BuscaSaida = { tipo: 'nenhuma' } | { tipo: 'unica' | 'varias'; linhas: RegistroApp[]; outraConta: boolean } | { tipo: 'conciliada'; linha: RegistroApp; com: string; outraConta: boolean };
export function buscarSaidaPagamento(candidatos: readonly RegistroApp[], t: { empresa: string; conta: string; pagamento: string; valores: number[] }): BuscaSaida {
  const casa = (r: RegistroApp) => sentidoDoLancamento(r.dados as any) === 'saida'
    && t.valores.some(v => cent(r.dados.valor) === cent(v))
    && diasEntre(dataDaSaida(r), t.pagamento) <= DIAS_PAGAMENTO_EXTRATO;
  const todos = candidatos.filter(casa);
  const daConta = todos.filter(r => mesmaConta(String(r.dados.banco ?? ''), t.conta));
  const outraConta = daConta.length === 0;
  const pool = outraConta ? todos.filter(r => mesmaEmpresa(String(r.dados.empresaNome ?? ''), t.empresa)) : daConta;
  // Já conciliada com outro lançamento tem precedência: um pagamento que já está no app nunca é criado de novo.
  const ja = pool.find(r => !linhaPendente(r.dados));
  // Linha conciliada sem vínculo a outro lançamento (ex.: criada direto do extrato): o próprio id e a descrição identificam.
  if (ja) {
    const descricao = String(ja.dados.item ?? ja.dados.historicoBanco ?? '').trim();
    const com = String(ja.dados.conciliadoCom ?? ja.dados.vinculadoA ?? '') || [String(ja.id), descricao].filter(Boolean).join(' — ');
    return { tipo: 'conciliada', linha: ja, com, outraConta };
  }
  const pendentes = pool.filter(r => linhaPendente(r.dados));
  if (pendentes.length) return { tipo: pendentes.length === 1 ? 'unica' : 'varias', linhas: pendentes, outraConta };
  return { tipo: 'nenhuma' };
}
/** Trava do total: criar uma despesa paga no banco cuja saída do extrato já está conciliada (com outro lançamento) duplicaria
 *  o total do mês. A gravação é recusada com a lista. Só a conta, o valor e a data (±1 dia) contam. */
export function bloqueiosDeTotal(operacoes: readonly Operacao[], saidas: readonly RegistroApp[]): PlanoSincronizacao['bloqueios'] {
  const bloqueios: PlanoSincronizacao['bloqueios'] = [];
  for (const o of operacoes) {
    if (o.tipo !== 'criar' || o.recurso !== RECURSO.apagar || !o.dados.banco || !o.dados.dataPagamento) continue;
    const pagamentoOp = String(o.dados.dataPagamento).slice(0, 10);
    const linha = saidas.find(r => mesmaConta(String(r.dados.banco ?? ''), String(o.dados.banco)) && cent(r.dados.valor) === cent(o.valor)
      && diasEntre(dataDaSaida(r), pagamentoOp) <= DIAS_PAGAMENTO_EXTRATO && !linhaPendente(r.dados) && r.dados.vinculadoA !== o.id);
    if (linha) bloqueios.push({ ixcId: o.ixcId, descricao: o.descricao, valor: o.valor, pagamento: pagamentoOp, linhaId: linha.id });
  }
  return bloqueios;
}
/** Campos da despesa do IXC conciliada com a saída do extrato (a data e a conta são as do pagamento no IXC). */
export const camposDespesaConciliada = (chave: string, agora: string, pagamento: string, quem: string = CONCILIADO_POR_IXC): Record<string, any> =>
  ({ dataPagamento: pagamento, status: 'conciliado', conciliadoCom: chave, conciliacaoManual: true, conciliadoPor: quem, conciliadoEm: agora, ixcBaixa: undefined });
/** Campos da linha do extrato que vira o lado banco do par. */
export const camposLinhaConciliada = (chave: string, agora: string, quem: string = CONCILIADO_POR_IXC): Record<string, any> =>
  ({ status: 'conciliado', conciliadoCom: chave, conciliacaoManual: true, conciliadoPor: quem, conciliadoEm: agora });
/** Linha do extrato que vira o lado banco de um par (vinculadoA = despesa/lançamento). Mesma mescla da conciliação normal
 *  (camposMesclaExtrato): valor guardado em valorOriginal e valor zerado, para o total do mês não contar duas vezes. */
export const camposLinhaVinculada = (linha: Record<string, any>, chave: string, agora: string, vinculadoA: string, quem: string = CONCILIADO_POR_IXC): Record<string, any> =>
  ({ ...camposLinhaConciliada(chave, agora, quem), ...camposMesclaExtrato(linha, vinculadoA, agora) });
/** Dados da despesa ao parear com a saída: se o analista já deu plano à linha do extrato (pareamento de uma linha só),
 *  esse plano vale na despesa; o plano do IXC continua no bloco ixc, e a Cobrança compara os dois. */
export function dadosDespesaComExtrato(dadosDespesa: Record<string, any>, linha: Record<string, any>, chave: string, agora: string, pagamento: string, pareUnico: boolean): Record<string, any> {
  const plano = pareUnico && linha.planoContas ? { classificacao: String(linha.classificacao ?? ''), planoContas: String(linha.planoContas) } : {};
  return { ...dadosDespesa, ...camposDespesaConciliada(chave, agora, pagamento), ...plano };
}
export const extratoCandidato = (x: RegistroApp): ExtratoCandidato => ({ appId: x.id, versao: x.updated_at, descricao: String(x.dados.item ?? ''), valor: Number(x.dados.valor) || 0,
  data: String(x.dados.dataPagamento || x.dados.dataLancamento || '').slice(0, 10), empresa: String(x.dados.empresaNome ?? ''), banco: String(x.dados.banco ?? '') });
export type PlanoSincronizacao = {
  acesso: AcessoChave; completo: boolean; vinculoConcluido: boolean;
  /** Situação de origem dos títulos que mudou (gravada em silêncio, depois das operações). */
  situacoes: Operacao[];
  /** Títulos que a gravação criaria sobre saídas já conciliadas (trava: duplicaria o total do mês). Nada é gravado com eles. */
  bloqueios: { ixcId: string; descricao: string; valor: number; pagamento: string; linhaId: string }[];
  /** Regra do extrato: pago por conta bancária é criado e casado com a saída. Escolha (2 ou mais saídas), lotes já
   *  conciliados juntos, o que aguarda o extrato e os títulos reprocessados (antes ignorados pela regra antiga). */
  escolhaExtrato: EscolhaExtrato[];
  lotesExtrato: LoteExtrato[];
  aguardandoExtrato: AguardandoExtrato[];
  reprocessados: Reprocessado[];
  /** Títulos com data de vencimento inválida no IXC (ano fora de 2000–2100): ignorados, em um só aviso. */
  datasInvalidas: { quantidade: number; exemplos: { ixcId: string; vencimento: string }[] };
  /** Cópias pagas no IXC sem par no app (a conferir): "ignorar" ou "manter" (é despesa nova). */
  pagasSemPar: CopiaSemPar[];
  /** Cópias criadas pelo IXC que têm candidato no extrato: "é o mesmo" (liga e exclui a cópia), "não é" ou "ignorar". */
  revisaoCopias: RevisaoCopiaIxc[];
  /** Possível duplicidade (depois do vínculo): segurados até decidir "é o mesmo" ou "não é o mesmo". */
  possiveisDuplicidades: PossivelDuplicidade[];
  /** Modo da leitura, período lido e quantos títulos o IXC devolveu nessa leitura. */
  leitura: { modo: ModoLeitura; periodo: PeriodoLeitura | null; lidos: number; lidosPorVencimento?: number; lidosPorPagamento?: number; noPeriodo?: number };
  /** Leitura das baixas (receitas em dinheiro) completa e sem erro. */
  completoBaixas: boolean;
  /** Qual leitura de recebimentos foi usada (null = nenhuma funcionou: receitas fora). */
  fonteReceitas: string | null;
  leituras: Leitura[];
  dePara: LinhaDePara[];
  /** Operações que serão gravadas (só as liberadas pelas travas: hoje, despesas). */
  operacoes: Operacao[];
  /** Operações só de simulação, marcadas "não gravadas" (hoje, as receitas). Nunca vão para a gravação. */
  simuladas: Operacao[];
  pendencias: Pendencia[]; conflitos: Conflito[]; avisos: Aviso[]; vinculo?: Vinculo;
  /** "Pagas no app, em aberto no IXC": para dar a baixa no IXC (nada muda no app). */
  pagasNoAppAbertasNoIxc: PagaNoAppAbertaNoIxc[];
  resumo: { criar: number; atualizar: number; pagar: number; cancelar: number; pendencias: number; conflitos: number };
  /** Travas usadas nesta simulação (o que grava e o que é teste). */
  gravacao: TravasGravacao;
  /** Horizonte: último vencimento criado e os títulos fora dele (não criados agora), por mês. */
  horizonte: { limite: string; meses: number; foraDoHorizonte: number; porMes: { mes: string; quantidade: number }[] };
  /** Títulos que vieram repetidos na leitura do IXC (mesmo id): contados uma vez. */
  titulosRepetidos: number;
  /** Planos do IXC nos títulos lidos (campo id_conta), com quantidade, exemplo, nome e de-para. */
  planos: { campo: string; nomesDisponiveis: boolean; linhas: LinhaPlanoIxc[] };
  /** Títulos pagos (F) por conta de pagamento do IXC e destino no app (Dinheiro, conta do app ou sem conta). */
  contasPagamento: LinhaContaPagamento[];
  /** Títulos pagos numa conta "(ignorar despesas desta conta)" do de-para: fora da criação e da atualização. */
  ignoradosPorConta: { contaIxc: string; nomeIxc: string; titulos: number }[];
  /** Despesas dos planos "classificar pela descrição": de-para fixo, escolha do analista, fornecedor, classificador e as
   *  que ficaram pendentes ("DESPESA PADRÃO"). Conta só os títulos que chegaram à classificação. */
  classificacaoDespesas: { deDePara: number; porEscolhaFornecedor: number; porDescricaoForte: number; porEscolha: number; porFornecedor: number; porClassificador: number; pendentes: number };
  /** Conciliadas no app com conta diferente da conta de pagamento do IXC: listadas, nada é gravado. */
  contasDiferentesNoIxc: { id: string; ixcId: string; descricao: string; empresa: string; contaApp: string; contaIxc: string }[];
  /** Conciliadas e pagas no IXC com diferença pequena (data, vencimento ou valor até R$ 1,00): informativas, não conflito. */
  diferencasInformativas: { id: string; ixcId: string; descricao: string; diferencas: Diferenca[] }[];
  /** Cadastro de contas do IXC (todas as lidas, com as que pagaram títulos) e o de-para atual: planilha de contas. */
  contas: LinhaContaIxc[];
  /** Opções válidas da "Conta do app" na planilha de contas. */
  opcoesConta: string[];
  /** Possível Ficha Sócio: pendentes (aguardam o analista), e as já decididas (ficha ou despesa normal). */
  fichaSocio: { pendentes: number; confirmadasFicha: number; confirmadasNormal: number; aguardandoPagamento: number };
  /** Títulos já decididos como Ficha Sócio que ainda não foram pagos no IXC: não são pendência; gravam quando pagarem. */
  fichaAguardandoPagamento: { ixcId: string; descricao: string; socio: string; valor: number; vencimento: string }[];
  /** Títulos (fn_apagar) lidos do IXC: total, por filial (id do IXC) e por status (A, P, F, C). */
  estatisticas: { titulosLidos: number; porFilial: { filial: string; quantidade: number }[]; porStatus: Record<string, number> };
  /** Recebimentos lidos no período: quantidade por tipo de recebimento e quantos são em dinheiro (D); `criarDinheiro`:
   *  quantos lançamentos em dinheiro a simulação criaria agora (0 enquanto o vínculo não for concluído). */
  recebimentos: {
    lidos: number; porTipo: { tipo: string; quantidade: number }[]; emDinheiro: number; criarDinheiro: number;
    /** Linhas lidas no período; movimentos de pagamento ignorados; recebimentos únicos (mesma baixa conta uma vez); valor indefinido. */
    linhasLidas: number; pagamentosIgnorados: number; recebimentosUnicos: number; valorIndefinidos: number;
    /** Campos de valor usados pelos recebimentos únicos; campos com valor preenchido nas linhas lidas. */
    camposValor: { campo: string; quantidade: number }[];
    camposPreenchidos: { campo: string; preenchidos: number; de: number }[];
    /** Um documento que aparece repetido, com as suas linhas (campos principais). */
    exemplo: { documento: string; linhas: LinhaExemploBaixa[] } | null;

    /** Baixas (desde o corte): total e valor; "em conta caixa" = a conta de recebimento é do tipo caixa no cadastro. */
    totalBaixas: number; valorTotal: number; emContaCaixa: number;
    porConta: { contaIxc: string; nome: string; tipo: string; caixa: boolean; quantidade: number; valor: number }[];
    /** Baixas em dinheiro do período por filial (id do IXC). */
    porFilial: { filial: string; quantidade: number; valor: number }[];
    /** Como o corte de data foi feito: no IXC (grid_param) ou no app. */
    filtroData: 'ixc' | 'app';
    /** Campo de data que as baixas trouxeram (null: nenhum reconhecido). */
    campoData: string | null;
    /** Campos que podem indicar estorno, com a contagem dos valores (só diagnóstico; nada é gravado). */
    estornos: { campo: string; comValor: number; valores: { valor: string; quantidade: number }[] }[];
    /** Linhas com valor que não são de conta caixa (ignoradas): quantidade, valor e 3 exemplos. */
    foraDeCaixa: { linhas: number; valor: number; exemplo: LinhaExemploBaixa[] };
    /** Prévia informativa: recebimentos em caixa por conta e dia (para decidir a gravação por recebimento ou por dia). */
    porCaixaDia: { conta: string; data: string; quantidade: number; valor: number }[];
    /** Prévia da gravação dos recebimentos: criar, atualizar e estornar (por empresa e por conta caixa). */
    gravacao: { criar: ResumoReceitas; atualizar: ResumoReceitas; estornar: ResumoReceitas };
    /** Recebimentos com data antes do início da empresa (não criados, contados à parte). */
    antesDoInicio: { quantidade: number; valor: number };
    /** Início dos recebimentos por empresa em vigor (configuração ou padrão). */
    inicios: Record<string, string>;
    /** Títulos a conferir no IXC (grupo sumido): a planoDoAcesso confere e planeja de novo. */
    titulosAConferir: string[];
    /** Colunas somadas dos recebimentos em caixa: crédito (valor), acréscimos, descontos e líquido. */
    somas: { credito: number; acrescimos: number; descontos: number; liquido: number };
    /** Linhas de caixa sem valor líquido nem cálculo (usou-se o campo bruto): valor líquido não disponível. */
    liquidoIndisponivel: number;
    /** Regra A (relatório) × regra B (conta caixa), lado a lado, no período escolhido para a comparação. */
    comparacao: ComparacaoReceitas;
  };
  assinatura: string;
};
/** Regra dos recebimentos em dinheiro: A = relatório da tesouraria; B = conta caixa (atual); AB = só o que as duas concordam. */
export type RegraReceita = 'A' | 'B' | 'AB';
export const REGRAS_RECEITA: RegraReceita[] = ['A', 'B', 'AB'];
export const REGRA_RECEITA_PADRAO: RegraReceita = 'AB';
export const EXCLUSOES_RECEITA_PADRAO = ['sangria', 'fechamento de caixa', 'fechamento caixa', 'deposito', 'juros recebidos', 'juros pagos', 'descontos concedidos', 'Pag.'];
export const TIPO_EXCLUSAO_RECEITA = 'ixc_receita_exclusao';
export const TIPO_REGRA_RECEITA = 'ixc_receita_regra';
export type LinhaComparacao = { id: string; data: string; conta: string; credito: string; historico: string; documento: string };
export type ResumoReceitas = { quantidade: number; total: number; porEmpresa: { empresa: string; quantidade: number; total: number }[]; porCaixa: { conta: string; nome: string; quantidade: number; total: number }[] };
export type ComparacaoReceitas = {
  regra: RegraReceita; periodo: { de: string; ate: string | null }; termos: string[];
  /** total = valor líquido; credito = soma do valor (bruto) das mesmas linhas. */
  A: { quantidade: number; total: number; credito: number; porFilial: { filial: string; quantidade: number; valor: number; credito: number }[] };
  B: { quantidade: number; total: number; credito: number; porConta: { contaIxc: string; nome: string; quantidade: number; valor: number; credito: number }[] };
  AB: { quantidade: number; total: number; credito: number };
  soA: { quantidade: number; total: number; exemplo: LinhaComparacao[] };
  soB: { quantidade: number; total: number; exemplo: LinhaComparacao[] };
  /** Mesmo recebimento (documento, data, conta) nas duas regras, mas com valores diferentes. */
  valorDiferente: number;
  /** Linhas fora de caixa com valor (B) e, dentre elas, as que as exclusões eliminam da regra A. */
  foraDeCaixa: { linhas: number; valor: number };
  foraExcluidas: { linhas: number; valor: number };
};
/** Termos de exclusão válidos: aparados, sem repetir (sem diferenciar maiúsculas/acentos), até 50 termos de até 60 caracteres. */
export function termosReceitaValidos(termos: string[]): string[] {
  const vistos = new Map<string, string>();
  for (const t of termos) {
    const limpo = String(t ?? '').replace(/\s+/g, ' ').trim();
    if (!limpo) continue;
    const chave = normalizarTexto(limpo);
    if (!vistos.has(chave)) vistos.set(chave, limpo.slice(0, 60));
  }
  return [...vistos.values()].slice(0, 50);
}

export type EntradaPlano = {
  acesso: AcessoChave; agora: string;
  /** Lançamentos de extrato (saídas) desta empresa que ainda não têm ixc, e os títulos já ignorados pelo analista. */
  candidatosExtrato?: RegistroApp[];
  /** Regra dos recebimentos em dinheiro (padrão B), termos de exclusão da regra A (padrão da lista) e período da comparação. */
  regraReceita?: RegraReceita;
  exclusoesReceita?: string[];
  periodoComparacao?: { de: string; ate: string | null };
  /** Corte dos recebimentos (padrão 01/11/2026; no modo mês, o início do mês corrente ou do anterior). */
  corteBaixas?: string;
  /** Início dos recebimentos por empresa (catalogos); meses fechados (AAAA-MM); títulos conferidos (idReceber → A, R ou X);
   *  receitasLidas: a leitura de recebimentos foi feita (só então um grupo sumido vira estorno ou pendência). */
  inicioReceitas?: Record<string, string>;
  mesesFechados?: Set<string>;
  statusTitulos?: Record<string, string>;
  receitasLidas?: boolean;
  ignorados?: Set<string>;
  /** Último extrato importado de cada conta (banco → AAAA-MM-DD), a partir de todos os extratos; ignorados automáticos; criar mesmo. */
  ignoradosAuto?: Set<string>;
  /** Todas as saídas do extrato da empresa (conciliadas ou não), para casar pagamentos. */
  saidasExtrato?: RegistroApp[];
  /** Lançamentos ligados a cada saída já conciliada (pela chave comum ou pelo vínculo), por id da linha. */
  relacionadosDaLinha?: Map<string, RegistroApp[]>;
  /** Títulos que o analista confirmou como despesa nova (não aparecem de novo na conferência). */
  mantidos?: Set<string>;
  /** Decisões da "Possível duplicidade" (por título do IXC): o app é o mesmo, ou não é (criar). */
  duplicidades?: Map<string, { appId: string; decisao: DecisaoDuplicidade }[]>;
  /** Modo da leitura de fn_apagar e o período lido (o padrão, sem informar, é a completa). */
  modoLeitura?: ModoLeitura; periodo?: PeriodoLeitura | null; lidos?: number;
  /** Corte de data das baixas feito no IXC (grid_param) em vez de no app. */
  filtroDataIxc?: boolean;
  /** Quantos títulos cada leitura do modo mês trouxe, e quantos ficaram dentro do período. */
  lidosPorVencimento?: number; lidosPorPagamento?: number; noPeriodo?: number;
  titulos: Record<string, unknown>[]; titulosCompletos: boolean;
  baixas: Record<string, unknown>[]; baixasCompletas: boolean;
  /** Erros da leitura de fn_apagar (impedem cancelar títulos ausentes). Leituras de apoio não entram aqui. */
  errosLeitura: string[];
  /** Resultado de cada leitura (principal e de apoio), para mostrar na simulação. */
  leituras?: Leitura[];
  fornecedores: Map<string, string>; planosIxc: Map<string, string>;
  /** Cadastro "contas" do IXC (id → nome e tipo C/B/D), para a conta do pagamento das despesas pagas. */
  contasIxc?: Map<string, ContaIxcCadastro>;
  /** De-para dos planos deste acesso (id do plano no IXC → Classificação · Plano do app). */
  deParaPlanos?: Map<string, DeParaPlano>;
  /** Travas da gravação (padrão: GRAVACAO_IXC). */
  gravacao?: TravasGravacao;
  empresasApp: string[]; planosApp: { nome: string; categoria: string }[];
  /** Contas bancárias do app (para achar a filial do cadastro). */
  bancosApp?: ContaBancaria[];
  /** Escolha do analista por título de plano "pela descrição" (DESPESA PADRÃO): id do título → Classificação · Plano. */
  escolhasTitulos?: Map<string, DeParaPlano>;
  /** Escolha salva do plano por fornecedor (favorecido do IXC → Classificação · Plano). */
  escolhasFornecedores?: Map<string, DeParaPlano>;
  /** De-para de contas de pagamento do IXC: id da conta → "Conta do app" (nome da conta, "Dinheiro" ou um valor especial). */
  deParaContas?: Map<string, string>;
  /** Meses do horizonte de criação (configurado pelo admin; padrão 3). */
  horizonteMeses?: number;
  /** Decisões do analista para "Possível Ficha Sócio": chave `t:<id do título>` ou `b:<descrição base>`. */
  decisoesFicha?: Map<string, DecisaoFicha>;
  /** Leitura de recebimentos que funcionou (null = nenhuma: receitas fora). undefined = não informado. */
  fonteReceitas?: string | null;
  /** Lançamentos do app já ligados a este acesso (dados.ixc.acesso) e os de id determinístico. */
  existentes: RegistroApp[];
  /** Despesas do app sem bloco ixc, das empresas do acesso, com vencimento a partir do corte (vínculo). */
  candidatosVinculo: RegistroApp[];
  vinculoConcluido: boolean;
};

const descricaoTitulo = (t: Record<string, unknown>, fornecedores: Map<string, string>) => {
  const forn = fornecedores.get(texto(t[CAMPOS_APAGAR.fornecedor])) ?? '';
  const obs = texto(t[CAMPOS_APAGAR.descricao]);
  return [forn, obs].filter(Boolean).join(' - ') || `Título IXC ${texto(t[CAMPOS_APAGAR.id])}`;
};
const bloco = (acesso: AcessoChave, recurso: string, ixcId: string, documento: string, agora: string, plano?: string, favorecido?: string): BlocoIxc => ({ acesso, recurso, id: ixcId, documento, sincronizadoEm: agora, ...(plano ? { plano } : {}), ...(favorecido ? { favorecido } : {}) });

/** Campos comparados para saber se uma atualização muda algo (o bloco ixc e alteradoPor não contam). */
const CAMPOS_COMPARADOS = ['valor', 'dataVencimento', 'dataPagamento', 'situacaoPagamento', 'motivoCancelamento', 'ixcParcial', 'dataLancamento', 'item', 'empresaNome', 'status', 'banco', 'ixcPagoSemConta', 'conciliadoCom', 'classificacao', 'planoContas', 'ixcBaixa'] as const;
// O id do plano no bloco ixc também conta, mas só depois de existir (gravar só a primeira referência não é mudança).
const mudou = (antes: Record<string, any>, depois: Record<string, any>) => CAMPOS_COMPARADOS.some(c => !mesmoDado(antes[c], depois[c]))
  || (antes.ixc?.plano !== undefined && antes.ixc.plano !== depois.ixc?.plano);
const semUndefined = (o: Record<string, any>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** Palavras significativas (3+ letras, sem acento) para comparar descrições. */
const palavras = (s: string) => new Set(normalizarTexto(s).split(/[^A-Z0-9]+/).filter((w: string) => w.length >= 3));
export function descricaoParecida(a: string, b: string): boolean {
  const pa = palavras(a); const pb = palavras(b);
  for (const w of pa) if (pb.has(w)) return true;
  return false;
}

// ---------- Possível Ficha Sócio (confirmação do analista) ----------
export const MOTIVO_FICHA_SOCIO_CONFIRMAR = 'Possível Ficha Sócio — confirmar';
export const MOTIVO_FICHA_SEM_CONTA = 'Ficha Sócio sem conta cadastrada no app';
export const MOTIVO_FICHA_SEM_PAGAMENTO = 'Ficha Sócio: o título ainda não está pago no IXC (a ficha recebe só títulos pagos)';
/** Descrições que indicam ficha de sócio (texto normalizado, sem acento e em maiúsculas). */
export const FRASES_FICHA_SOCIO = ['FICHA DA SOC', 'FIXA DA SOC', 'FICHA DO SOCIO', 'PROVISIONAMENTO', 'APENAS EXECUCAO'];
/** Decisão do analista para um título (ou para todas as parcelas da mesma descrição base). */
export type DecisaoFicha = { decisao: 'ficha' | 'normal'; socio?: string };
/** Candidato: o fornecedor é um sócio (nome normalizado, como em socios.ts) ou a descrição traz uma frase de ficha. */
export function candidatoFichaSocio(fornecedor: string, descricao: string): boolean {
  const nome = descricaoNormalizada(fornecedor);
  if (nome && SOCIOS.some(s => descricaoNormalizada(s) === nome)) return true;
  const txt = ` ${descricaoNormalizada(descricao)} `;
  return FRASES_FICHA_SOCIO.some(f => txt.includes(` ${f}`));
}
/** Plano "RETIRADAS DOS SÓCIOS" (saída real do sócio): não é ficha, segue o caminho normal. */
export const ehRetiradaDeSocios = (categoria: string, nome: string) => /RETIRAD\w* DOS? SOCIOS?/.test(descricaoNormalizada(`${categoria} ${nome}`));
/** Descrição sem a parcela ("ALUGUEL 2/5" e "ALUGUEL 3/5" → "ALUGUEL"): a decisão por título vale para as parcelas. */
export function baseDaDescricao(descricao: string): string {
  return descricaoNormalizada(descricao).replace(/\bPARC(ELA)? \d{1,3}( \d{1,3})?\b/g, '').replace(/ \d{1,3} \d{1,3}$/, '').replace(/\s+/g, ' ').trim();
}
/** Decisão do título: a do próprio título; senão a das parcelas da mesma descrição base. */
export function decisaoFichaDoTitulo(decisoes: Map<string, DecisaoFicha> | undefined, ixcId: string, descricao: string): DecisaoFicha | undefined {
  if (!decisoes?.size) return undefined;
  return decisoes.get(`t:${ixcId}`) ?? decisoes.get(`b:${baseDaDescricao(descricao)}`);
}
/** Nome da conta Ficha Sócio cadastrada (ativa), ou null. */
export function nomeContaFicha(bancos: ContaBancaria[]): string | null {
  const f = (bancos ?? []).filter(b => b?.nome && b.ativa !== false && ehContaFicha(b.nome));
  return f.length === 1 ? f[0]!.nome : null;
}

// ---------- Plano "classificar pela descrição" (DESPESA PADRÃO) ----------
/** Despesa do app reduzida ao que a regra do fornecedor precisa: descrição normalizada e Classificação · Plano. */
export type RegistroPlano = { item: string; classificacao: string; planoContas: string };
export type FonteClassificacao = 'de_para' | 'escolha' | 'escolha_fornecedor' | 'descricao_regra' | 'fornecedor' | 'classificador';

/** Escolha salva do plano por fornecedor do IXC (acesso + código do favorecido): correção feita no lançamento. */
export const TIPO_ESCOLHA_FORNECEDOR = 'ixc_escolha_fornecedor';
export const PLANO_REFEICOES = 'Lanches e Refeições';
export const PLANO_ESTORNOS = 'Estornos';
export const PLANO_VIAGEM = 'Despesas com Viagem';
export const PLANO_COMBUSTIVEL = 'Combustiveis e Lubrificantes';
/** Sem acento, maiúsculas e pontuação viraram espaço: "JANTA." e "JANTA" são o mesmo termo. */
export const normTxt = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();

// Regras pela descrição (termos já normalizados). Ordem: estorno → viagem → refeição → combustível.
const RE_ESTORNO = /\b(DEVOLUCAO DE DINHEIRO|DEVOLUCAO PARA O CLIENTE|REEMBOLSO AO CLIENTE|ESTORNO|PAGAMENTO REFERENTE AO CREDITO)\b/;
const RE_VIAGEM = /\b(PEDAGIO|PASSAGEM|PASSAGENS|HOSPEDAGEM|HOTEL|HOTEIS|DIARIA|DIARIAS|DESLOCAMENTO|VIAGEM)\b/;
const RE_REFEICAO = /\b(JANTA|JANTAS|JANTAR|ALMOCO|ALMOCOS|REFEICAO|REFEICOES|LANCHE|LANCHES|MARMITA|MARMITAS|CAFE DA MANHA)\b/;
/** Sinal de deslocamento numa descrição de refeição: a refeição vira viagem. ("em outra cidade" não é checado: o título
 *  IXC traz só o id da filial, não o nome da cidade.) */
const RE_SINAL_DESLOCAMENTO = /\b(PEDAGIO|DESLOCAMENTO|VIAGEM|RETORNO|PRESTANDO DEMANDAS EM)\b/;
const RE_COMBUSTIVEL = /\b(COMBUSTIVEL|GASOLINA|DIESEL|ETANOL|ABASTECIMENTO)\b/;

const planoPeloNome = (nome: string, planosApp: { nome: string; categoria: string }[]): { nome: string; categoria: string } | null => {
  const p = planosApp.find(x => normTxt(x.nome) === normTxt(nome));
  return p ? { nome: p.nome, categoria: p.categoria } : null;
};

/** Plano pela descrição, quando um termo de regra aparece. Sem o plano correspondente no catálogo, a regra não se aplica. */
export function regraDaDescricao(descricao: string, planosApp: { nome: string; categoria: string }[]):
  { plano: { nome: string; categoria: string }; regra: 'estorno' | 'viagem' | 'refeicao' | 'combustivel' } | null {
  const d = normTxt(descricao);
  if (RE_ESTORNO.test(d)) {
    const plano = planoPeloNome(PLANO_ESTORNOS, planosApp);
    if (plano) return { plano, regra: 'estorno' };
  }
  if (RE_VIAGEM.test(d)) {
    const plano = planoPeloNome(PLANO_VIAGEM, planosApp);
    return plano ? { plano, regra: 'viagem' } : null;
  }
  if (RE_REFEICAO.test(d)) {
    // Refeição com sinal de deslocamento é viagem; sem plano de viagem no catálogo, a descrição não é classificada aqui.
    if (RE_SINAL_DESLOCAMENTO.test(d)) {
      const plano = planoPeloNome(PLANO_VIAGEM, planosApp);
      return plano ? { plano, regra: 'viagem' } : null;
    }
    const plano = planoPeloNome(PLANO_REFEICOES, planosApp);
    if (plano) return { plano, regra: 'refeicao' };
  }
  if (RE_COMBUSTIVEL.test(d)) {
    const plano = planoPeloNome(PLANO_COMBUSTIVEL, planosApp);
    if (plano) return { plano, regra: 'combustivel' };
  }
  return null;
}

/** Tem palavra de refeição (sem considerar o sinal de viagem): usado nos testes e na leitura. */
export const descricaoEhRefeicao = (descricao: string): boolean => RE_REFEICAO.test(normTxt(descricao));

/** Plano de um título IXC, nesta ordem: (1) escolha salva do fornecedor (acesso + favorecido); (2) regras pela descrição
 *  (estorno, viagem, refeição, combustível) — valem antes do de-para, para qualquer plano; (3) de-para do plano IXC (fixo)
 *  ou, para "classificar pela descrição", escolha do título → fornecedor → classificador. Não grava nada. */
export function classificarTituloIxc(p: { favorecido: string; fornecedor: string; descricao: string; dp: DeParaPlano; escolhaFornecedor?: DeParaPlano; escolhaTitulo?: DeParaPlano;
  indice: () => RegistroPlano[]; planosApp: { nome: string; categoria: string }[] }): { plano: { nome: string; categoria: string }; fonte: FonteClassificacao; detalhe?: string } | null {
  const porFornecedor = p.favorecido ? planoDoDePara(p.escolhaFornecedor, p.planosApp) : null;
  if (porFornecedor) return { plano: porFornecedor, fonte: 'escolha_fornecedor' };
  const regra = regraDaDescricao(p.descricao, p.planosApp);
  if (regra) return { plano: regra.plano, fonte: 'descricao_regra', detalhe: regra.regra };
  if (!p.dp.pelaDescricao) {
    const fixo = planoDoDePara(p.dp, p.planosApp);
    return fixo ? { plano: fixo, fonte: 'de_para' } : null;
  }
  return classificarPelaDescricao({ fornecedor: p.fornecedor, descricao: p.descricao, escolha: p.escolhaTitulo, indice: p.indice, planosApp: p.planosApp });
}

/** Índice das despesas do app (com plano de despesa), uma vez por simulação. */
export function indiceDespesasApp(registros: { dados?: Record<string, any> }[]): RegistroPlano[] {
  const r: RegistroPlano[] = [];
  for (const x of registros) {
    const d = x.dados ?? {}; const item = descricaoNormalizada(d.item);
    if (!item || d.origem === 'extrato' || !classificacaoDeDespesa(String(d.classificacao ?? ''))) continue;
    r.push({ item, classificacao: String(d.classificacao ?? '').trim(), planoContas: String(d.planoContas ?? '').trim() });
  }
  return r;
}
/** Regra do fornecedor: a descrição das despesas do app começa com o nome do fornecedor; o plano mais usado nelas vale
 *  se for pelo menos CONFIANCA_FORNECEDOR das ocorrências, com MINIMO_PARES_FORNECEDOR no mínimo. */
export function classificacaoPeloFornecedor(fornecedor: string, indice: RegistroPlano[], planosApp: { nome: string; categoria: string }[]): { plano: { nome: string; categoria: string }; pares: number; total: number } | null {
  const chave = descricaoNormalizada(fornecedor);
  if (chave.length < 4) return null;
  const contagem = new Map<string, number>(); let total = 0;
  for (const r of indice) {
    if (r.item !== chave && !r.item.startsWith(`${chave} `)) continue;
    const k = `${r.classificacao}${SEP_PLANO}${r.planoContas}`;
    contagem.set(k, (contagem.get(k) ?? 0) + 1); total++;
  }
  if (total < MINIMO_PARES_FORNECEDOR) return null;
  const [k, pares] = [...contagem].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'pt-BR'))[0]!;
  if (pares / total < CONFIANCA_FORNECEDOR) return null;
  const [classificacao, planoContas] = k.split(SEP_PLANO) as [string, string];
  const plano = planoDoDePara({ classificacao, planoContas }, planosApp);
  return plano ? { plano, pares, total } : null;
}
/** Plano de um título de plano "pela descrição", nesta ordem: escolha do analista (na tela), regra do fornecedor e o
 *  classificador automático (pela descrição). Sem resultado seguro: null (vira pendência "DESPESA PADRÃO"). */
export function classificarPelaDescricao(p: { fornecedor: string; descricao: string; escolha?: DeParaPlano; indice: () => RegistroPlano[]; planosApp: { nome: string; categoria: string }[] }):
  { plano: { nome: string; categoria: string }; fonte: FonteClassificacao; detalhe?: string } | null {
  const escolha = planoDoDePara(p.escolha, p.planosApp);
  if (escolha) return { plano: escolha, fonte: 'escolha' };
  const f = classificacaoPeloFornecedor(p.fornecedor, p.indice(), p.planosApp);
  if (f) return { plano: f.plano, fonte: 'fornecedor', detalhe: `${f.pares} de ${f.total} despesas do app com este fornecedor` };
  const c = classificarMovimento(p.descricao, 'SAÍDA', '');
  const plano = planoDoDePara({ classificacao: c.classificacao, planoContas: c.planoContas }, p.planosApp);
  return plano ? { plano, fonte: 'classificador' } : null;
}

/** Data de Brasília (AAAA-MM-DD) e no formato DD/MM/AAAA, para observações gravadas. */
const dataBrt = (agora: string) => new Date(Date.parse(agora) - 3 * 3600_000).toISOString().slice(0, 10);
const dataBrDoIso = (iso: string) => { const [a, m, d] = iso.split('-'); return `${d}/${m}/${a}`; };
/** Resumo da prévia de uma ação sobre recebimentos (criar, atualizar ou estornar), por empresa e por conta caixa. */
function resumoDeReceitas(ops: Operacao[], tipo: TipoOperacao): ResumoReceitas {
  const mesmo = ops.filter(o => o.recurso === RECURSO.baixas && o.tipo === tipo);
  const soma = (xs: Operacao[]) => cent2(xs.reduce((s, o) => s + o.valor, 0));
  const porEmpresa = new Map<string, Operacao[]>(); const porCaixa = new Map<string, Operacao[]>();
  for (const o of mesmo) {
    const emp = String(o.dados?.empresaNome ?? '(sem empresa)'); porEmpresa.set(emp, [...(porEmpresa.get(emp) ?? []), o]);
    const cx = String(o.dados?.ixc?.contaCaixa ?? '(sem conta)'); porCaixa.set(cx, [...(porCaixa.get(cx) ?? []), o]);
  }
  return {
    quantidade: mesmo.length, total: soma(mesmo),
    porEmpresa: [...porEmpresa].map(([empresa, xs]) => ({ empresa, quantidade: xs.length, total: soma(xs) })).sort((a, b) => a.empresa.localeCompare(b.empresa, 'pt-BR')),
    porCaixa: [...porCaixa].map(([conta, xs]) => ({ conta, nome: String(xs[0]?.dados?.ixc?.contaCaixaNome ?? ''), quantidade: xs.length, total: soma(xs) })).sort((a, b) => a.conta.localeCompare(b.conta, 'pt-BR', { numeric: true })),
  };
}

/** Título pago por conta bancária que ainda precisa casar com a saída do extrato (novo ou já criado). */
type Aguardo = { ixcId: string; descricao: string; valor: number; detalhe: Detalhe; empresa: string; documento: string; plano: string; pagamento: string; conta: string; valores: number[]; id: string; existente?: RegistroApp; op?: Operacao };
export function planejarSincronizacao(e: EntradaPlano): PlanoSincronizacao {
  const operacoes: Operacao[] = []; const situacoes: Operacao[] = []; const pendencias: Pendencia[] = []; const conflitos: Conflito[] = []; const avisos: Aviso[] = [];
  const porIxc = new Map<string, RegistroApp>(); const porId = new Map<string, RegistroApp>();
  for (const r of e.existentes) {
    porId.set(r.id, r);
    const b = r.dados?.ixc as BlocoIxc | undefined;
    if (b?.acesso === e.acesso && b.recurso && b.id) porIxc.set(chaveIxc(b.recurso, String(b.id)), r);
  }
  const achar = (recurso: string, ixcId: string) => porIxc.get(chaveIxc(recurso, ixcId)) ?? porId.get(idDeterministico(e.acesso, recurso, ixcId));
  // Só a leitura de fn_apagar decide se dá para cancelar ausentes; leituras de apoio (nomes) não bloqueiam.
  const completo = e.titulosCompletos && e.errosLeitura.length === 0;
  const bancos = e.bancosApp ?? [];
  const filiaisSemCadastro = new Set<string>();
  const filialApp = (filialId: string) => {
    const f = filialDoApp(e.acesso, filialId, bancos);
    if (!f.encontrada && !f.aDefinir && DE_PARA_FILIAIS[e.acesso][filialId]) filiaisSemCadastro.add(filialId);
    return f.filial;
  };
  const atualizar = (r: RegistroApp, recurso: string, ixcId: string, documento: string, patch: Record<string, any>, tipo: TipoOperacao, descricao: string, detalhe?: Detalhe, ixcExtra: Partial<BlocoIxc> = {}) => {
    const antes = r.dados;
    const depois = semUndefined({ ...antes, ...patch, ixc: { ...(antes.ixc ?? bloco(e.acesso, recurso, ixcId, documento, e.agora)), ...ixcExtra, documento, sincronizadoEm: e.agora }, alteradoPor: ALTERADO_POR_IXC });
    if (!mudou(antes, depois)) return;
    operacoes.push({ tipo, id: r.id, recurso, ixcId, descricao, valor: Number(depois.valor) || 0, versao: r.updated_at, dados: depois, ...(detalhe ? { detalhe } : {}) });
  };

  // ---- Despesas ----
  const vistos = new Set<string>();
  const meses = horizonteValido(e.horizonteMeses);
  const limite = limiteHorizonte(e.agora, meses);
  const foraDoHorizonte: { vencimento: string }[] = [];
  const contasIxc = e.contasIxc ?? new Map<string, ContaIxcCadastro>();
  const deParaPlanos = e.deParaPlanos ?? new Map<string, DeParaPlano>();
  const deParaContas = e.deParaContas ?? new Map<string, string>();
  const contasPagamento = new Map<string, LinhaContaPagamento>();
  const ignoradosConta = new Map<string, { contaIxc: string; nomeIxc: string; titulos: number }>();
  const contasDiferentesNoIxc: PlanoSincronizacao['contasDiferentesNoIxc'] = [];
  const diferencasInformativas: PlanoSincronizacao['diferencasInformativas'] = [];
  const possiveisDuplicidades: PossivelDuplicidade[] = [];
  const revisaoCopias: RevisaoCopiaIxc[] = [];
  const pagasSemPar: CopiaSemPar[] = [];
  const datasInvalidas: { ixcId: string; vencimento: string }[] = [];
  const escolhaExtrato: EscolhaExtrato[] = [];
  const lotesPareados: LoteExtrato[] = [];
  const aguardandoExtrato: AguardandoExtrato[] = [];
  const reprocessados: Reprocessado[] = [];
  const aguardandoNovos: Aguardo[] = [];
  const usadas = new Set<string>();
  const pagasNoAppAbertasNoIxc: PagaNoAppAbertaNoIxc[] = [];
  const contarPagamento = (pg: PagamentoIxc, empresa: string) => {
    if (pg.destino === 'ignorada') return;
    const k = `${pg.contaIxc}|${empresa}`;
    const cad = pg.contaIxc ? contasIxc.get(pg.contaIxc) : undefined;
    const mapeada = pg.contaIxc ? deParaContas.get(pg.contaIxc) : undefined;
    const l = contasPagamento.get(k) ?? { contaIxc: pg.contaIxc || '(vazia)', nomeIxc: cad?.nome ?? '', tipoIxc: cad?.tipo ?? '', empresa, destino: pg.destino,
      contaApp: pg.destino === 'banco' ? pg.conta : pg.destino === 'dinheiro' ? CONTA_DINHEIRO : (mapeada ?? ''), titulos: 0, origem: mapeada !== undefined ? 'de_para' : pg.contaIxc ? 'automatica' : '' };
    l.titulos++; contasPagamento.set(k, l);
  };
  // Plano "classificar pela descrição" (DESPESA PADRÃO): escolha do analista, fornecedor, classificador; o resto fica pendente.
  // O índice das despesas do app é montado uma vez, só se algum título precisar dele.
  let indiceApp: RegistroPlano[] | null = null;
  const indice = () => (indiceApp ??= indiceDespesasApp([...e.existentes, ...e.candidatosVinculo]));
  const escolhas = e.escolhasTitulos ?? new Map<string, DeParaPlano>();
  const classificacaoDespesas = { deDePara: 0, porEscolhaFornecedor: 0, porDescricaoForte: 0, porEscolha: 0, porFornecedor: 0, porClassificador: 0, pendentes: 0 };
  const fichaSocioCont = { pendentes: 0, confirmadasFicha: 0, confirmadasNormal: 0, aguardandoPagamento: 0 };
  const fichaAguardando: PlanoSincronizacao['fichaAguardandoPagamento'] = [];
  const decisoesFicha = e.decisoesFicha ?? new Map<string, DecisaoFicha>();
  const nomeFicha = nomeContaFicha(e.bancosApp ?? []);
  /** Plano do título pelo de-para (fixo) ou pela descrição. `contar` = entra na contagem da simulação (criação). */
  const classificar = (ixcId: string, dp: DeParaPlano, fornecedor: string, descricao: string, contar = true, favorecido = ''): { plano: { nome: string; categoria: string }; fonte: FonteClassificacao } | null => {
    const r = classificarTituloIxc({ favorecido, fornecedor, descricao, dp, escolhaFornecedor: favorecido ? e.escolhasFornecedores?.get(favorecido) : undefined,
      escolhaTitulo: escolhas.get(ixcId), indice, planosApp: e.planosApp });
    if (contar) {
      if (!r) { if (dp.pelaDescricao) classificacaoDespesas.pendentes++; }
      else if (r.fonte === 'de_para') classificacaoDespesas.deDePara++;
      else if (r.fonte === 'escolha_fornecedor') classificacaoDespesas.porEscolhaFornecedor++;
      else if (r.fonte === 'descricao_regra') classificacaoDespesas.porDescricaoForte++;
      else if (r.fonte === 'escolha') classificacaoDespesas.porEscolha++;
      else if (r.fonte === 'fornecedor') classificacaoDespesas.porFornecedor++;
      else classificacaoDespesas.porClassificador++;
    }
    return r ? { plano: r.plano, fonte: r.fonte } : null;
  };
  // Títulos repetidos na leitura (o mesmo id em duas páginas do IXC): só o primeiro conta (senão a pendência, a criação
  // e o vínculo aparecem duas vezes).
  const titulosUnicos: Record<string, unknown>[] = []; const idsLidos = new Set<string>(); let titulosRepetidos = 0;
  for (const t of e.titulos) {
    const id = texto(t[CAMPOS_APAGAR.id]);
    if (id && idsLidos.has(id)) { titulosRepetidos++; continue; }
    if (id) idsLidos.add(id);
    titulosUnicos.push(t);
  }
  if (titulosRepetidos) avisos.push({ texto: `${titulosRepetidos} título(s) vieram repetidos na leitura do IXC (mesmo id): cada um foi considerado uma vez.` });
  const titulosNoCorte: { t: Record<string, unknown>; ixcId: string; venc: string; status: string; empresa: string | null; descricao: string; documento: string; valor: number; valorAplicado: number; jurosMulta: number; valorTotal: number; fornecedor: string; filial: string; plano: string }[] = [];
  for (const t of titulosUnicos) {
    const venc = dataIxc(t[CAMPOS_APAGAR.vencimento]);
    const ixcId = texto(t[CAMPOS_APAGAR.id]);
    // Data absurda (ano < 2000 ou > 2100, ex.: "2914-12-19"): pendência, sem criar nada nem entrar no vínculo. O título
    // existe no IXC, então não conta como ausente.
    if (venc && !anoPlausivel(venc)) {
      if (ixcId) vistos.add(ixcId);
      // Um agregado só (contagem e "Ver"): não vira pendência por título nem entra na duplicidade.
      datasInvalidas.push({ ixcId, vencimento: texto(t[CAMPOS_APAGAR.vencimento]) });
      continue;
    }
    if (!venc || venc < CORTE_IXC) continue;
    if (!ixcId) continue;
    vistos.add(ixcId);
    const status0 = texto(t[CAMPOS_APAGAR.status]).toUpperCase();
    const vt = valorDoTitulo(t, status0);
    titulosNoCorte.push({ t, ixcId, venc, status: status0, empresa: empresaDaFilial(e.acesso, texto(t[CAMPOS_APAGAR.filial])),
      descricao: descricaoTitulo(t, e.fornecedores), documento: texto(t[CAMPOS_APAGAR.documento]), valor: vt.original,
      // F e P: o total pago também casa com o lançamento (vínculo); F grava o valor aplicado (regra final)
      valorAplicado: vt.aplicado, jurosMulta: vt.jurosMulta, valorTotal: (status0 === STATUS_APAGAR.pago || status0 === STATUS_APAGAR.parcial) ? vt.total : 0,
      fornecedor: e.fornecedores.get(texto(t[CAMPOS_APAGAR.fornecedor])) ?? '', filial: texto(t[CAMPOS_APAGAR.filial]), plano: texto(t[CAMPOS_APAGAR.plano]) });
  }
  for (const x of titulosNoCorte) {
    const { t, ixcId, venc, status, empresa, descricao, documento, valor, valorAplicado, jurosMulta } = x;
    // Título ignorado pelo analista ("já lançado de outra forma"): é lido, mas nunca criado nem atualizado.
    // Ignorado à mão: fica de fora. Marca automática da regra antiga: reprocessada se o pagamento é do corte em diante.
    if (e.ignorados?.has(ixcId) && !(e.ignoradosAuto?.has(ixcId) && status === STATUS_APAGAR.pago && dataIxc(t[CAMPOS_APAGAR.pagamento]) >= CORTE_IXC)) continue;
    // Pago numa conta "(ignorar despesas desta conta)": não é criado nem atualizado; só conta na simulação.
    if (status === STATUS_APAGAR.pago && contaIgnorada(t, deParaContas)) {
      const c = primeiro(t, CAMPOS_APAGAR.contaPagamento);
      const l = ignoradosConta.get(c) ?? { contaIxc: c, nomeIxc: contasIxc.get(c)?.nome ?? '', titulos: 0 };
      l.titulos++; ignoradosConta.set(c, l);
      continue;
    }
    const detalhe: Detalhe = { fornecedor: x.fornecedor, valor, vencimento: venc, filial: x.filial };
    const existente = achar(RECURSO.apagar, ixcId);
    // Situação de origem (A, F, P, C) gravada a cada leitura: o app passa a saber se o título está em aberto no IXC.
    // Só grava quando a situação mudou (ou nunca foi gravada); não é mudança do lançamento nem ação do analista.
    // Baixa na origem (valor e data de pagamento que esta leitura já traz), para "falta corrigir" na Cobrança.
    const baixaIxc = baixaDoIxc(t, status);
    if (existente && (existente.dados?.ixc?.situacao !== status || !mesmoDado(existente.dados?.ixc?.baixaOrigem, baixaIxc))) {
      situacoes.push({ tipo: 'situacao', id: existente.id, recurso: RECURSO.apagar, ixcId, descricao, valor: Number(existente.dados.valor) || 0, versao: existente.updated_at,
        dados: { ...existente.dados, ixc: { ...(existente.dados.ixc ?? {}), situacao: status, baixaOrigem: baixaIxc } } });
    }
    const pagamento = dataIxc(t[CAMPOS_APAGAR.pagamento]);
    const valorPago = valorIxc(t[CAMPOS_APAGAR.valorPago]);
    if (!existente) {
      if (!e.vinculoConcluido) continue; // primeiro o vínculo: nada é criado
      if (status === STATUS_APAGAR.cancelado) continue; // cancelado no IXC e inexistente no app: nada a fazer
      // Fora do horizonte (vencimento depois do limite configurado): só aparece na simulação; entra quando chegar na janela.
      if (venc > limite) { foraDoHorizonte.push({ vencimento: venc }); continue; }
      if (!empresa) { pendencias.push({ recurso: RECURSO.apagar, ixcId, descricao, motivo: `Filial ${texto(t[CAMPOS_APAGAR.filial]) || '(vazia)'} fora da lista do acesso`, detalhe }); continue; }
      const idPlano = texto(t[CAMPOS_APAGAR.plano]);
      if (!idPlano || idPlano === '0') { pendencias.push({ recurso: RECURSO.apagar, ixcId, descricao, motivo: MOTIVO_TITULO_SEM_PLANO, detalhe }); continue; }
      const dp = deParaPlanos.get(idPlano);
      if (!dp) { pendencias.push({ recurso: RECURSO.apagar, ixcId, descricao, motivo: motivoPlanoSemCorrespondencia(idPlano), detalhe }); continue; }
      const achado = classificar(ixcId, dp, x.fornecedor, descricao, true, texto(x.t[CAMPOS_APAGAR.fornecedor]));
      if (!achado) { pendencias.push({ recurso: RECURSO.apagar, ixcId, descricao, motivo: dp.pelaDescricao ? MOTIVO_DESPESA_PADRAO : `de-para do plano IXC ${idPlano} aponta para "${dp.classificacao} · ${dp.planoContas}", que não está no plano de despesas do app`, detalhe }); continue; }
      const plano = achado.plano;
      // Possível Ficha Sócio: não grava até o analista decidir. "Ficha Sócio" → conta da ficha, pago e conciliado, com o
      // crédito na ficha do sócio; "Despesa normal" → segue o caminho comum (conta de pagamento do IXC).
      let fichaSocio: { socio: string; fichaNome: string } | null = null;
      if (candidatoFichaSocio(x.fornecedor, descricao) && !ehRetiradaDeSocios(plano.categoria, plano.nome)) {
        const decisao = decisaoFichaDoTitulo(decisoesFicha, ixcId, descricao);
        if (!decisao) { fichaSocioCont.pendentes++; pendencias.push({ recurso: RECURSO.apagar, ixcId, descricao, motivo: MOTIVO_FICHA_SOCIO_CONFIRMAR, detalhe }); continue; }
        if (decisao.decisao === 'ficha') {
          if (!nomeFicha) { pendencias.push({ recurso: RECURSO.apagar, ixcId, descricao, motivo: MOTIVO_FICHA_SEM_CONTA, detalhe }); continue; }
          // Decidido como Ficha Sócio e ainda não pago no IXC: não volta para as pendências; grava quando o título for pago.
          if (status !== STATUS_APAGAR.pago || !pagamento) {
            fichaSocioCont.aguardandoPagamento++;
            fichaAguardando.push({ ixcId, descricao, socio: decisao.socio ?? '', valor, vencimento: venc });
            continue;
          }
          fichaSocio = { socio: decisao.socio ?? '', fichaNome: nomeFicha };
          fichaSocioCont.confirmadasFicha++;
        } else fichaSocioCont.confirmadasNormal++;
      }
      if (status === STATUS_APAGAR.pago && !pagamento) { pendencias.push({ recurso: RECURSO.apagar, ixcId, descricao, motivo: 'Pago no IXC sem data de pagamento', detalhe }); continue; }
      // Pago por conta bancária: sempre criado (paga na data e conta do IXC). A saída do extrato é casada depois da criação
      // (um par, escolha, lote ou "aguardando o extrato"). Nunca é ignorado.
      const pgConta = status === STATUS_APAGAR.pago ? pagamentoDoTitulo(t, empresa, contasIxc, bancos, deParaContas) : null;
      const aguardaExtrato = pgConta?.destino === 'banco' && pgConta.conta && pagamento && !fichaSocio
        ? { conta: pgConta.conta, pagamento, valores: [valor, valorAplicado, ...(x.valorTotal > 0 ? [x.valorTotal] : [])] } : null;
      const reprocessar = !!e.ignoradosAuto?.has(ixcId) && !!aguardaExtrato;
      // Saída do extrato, antes de criar. A: saída pendente (é a própria despesa, sem vínculo): cria a despesa e concilia; a
      // linha vira só o lado banco (vinculadoA), fora do total. B: saída já conciliada com outro lançamento: não cria; só
      // vincula o título à despesa existente. C/D: sem saída: checagem de duplicidade e, se não houver, cria aguardando.
      const saida = aguardaExtrato ? buscarSaidaPagamento((e.saidasExtrato ?? []).filter(r => !usadas.has(r.id)), { empresa, conta: aguardaExtrato.conta, pagamento: aguardaExtrato.pagamento, valores: aguardaExtrato.valores }) : null;
      const marcarReprocesso = (caso: 'A' | 'B' | 'C' | 'D', impacto: number) => {
        if (!reprocessar || !aguardaExtrato) return;
        operacoes.push({ tipo: 'designorar', id: `ignorado-${e.acesso}-${ixcId}`, recurso: RECURSO.apagar, ixcId, descricao, valor, versao: null, dados: { acesso: e.acesso, ixcId } });
        reprocessados.push({ ixcId, descricao, valor, pagamento: aguardaExtrato.pagamento, conta: aguardaExtrato.conta, caso, impacto });
      };
      if (saida?.tipo === 'conciliada') {
        const rel = e.relacionadosDaLinha?.get(saida.linha.id) ?? [];
        const outrosIxc = rel.some(r => r.dados?.ixc && String(r.dados.ixc.id ?? '') !== ixcId);
        marcarReprocesso('B', 0);
        if (rel.length === 1 && !outrosIxc) {
          const R = rel[0]!;
          operacoes.push({ tipo: 'atualizar', id: R.id, recurso: RECURSO.apagar, ixcId, descricao, valor: Number(R.dados.valor) || 0, versao: R.updated_at,
            dados: dadosDoVinculo(R.dados, e.acesso, { ixcId, documento, plano: idPlano }, e.agora), detalhe });
          avisos.push({ id: R.id, ixcId, texto: `pago no IXC: vinculado à despesa já conciliada com a saída do extrato (${R.id}); diferenças de valor, data ou plano vão para a Cobrança` });
        } else pendencias.push({ recurso: RECURSO.apagar, ixcId, descricao, detalhe,
          motivo: `pago no IXC: a saída do extrato já está conciliada com outro lançamento (${saida.com || '—'}) e não dá para vincular sozinho; não criado — conferir` });
        continue;
      }
      const linhaUnica = aguardaExtrato && saida?.tipo === 'unica' ? saida.linhas[0] : undefined;
      // Possível duplicidade (vínculo concluído): um lançamento manual parecido do app segura a criação até decidir.
      // "Não é o mesmo" (gravado) libera; "é o mesmo" (gravado) segura e aguarda o vínculo.
      const dec = e.duplicidades?.get(ixcId) ?? [];
      const naoSao = new Set(dec.filter(d => d.decisao === 'diferente').map(d => d.appId));
      const mesmo = dec.find(d => d.decisao === 'mesmo');
      const valores = [valor, valorAplicado, ...(x.valorTotal > 0 ? [x.valorTotal] : [])];
      // Lançamentos manuais/planilha (descrição parecida) e de extrato (mesmo valor e data de pagamento até 5 dias; a descrição não entra).
      const temSaida = !!aguardaExtrato && !!saida && saida.tipo !== 'nenhuma';
      const suspeitos = [
        ...(temSaida ? [] : suspeitosDeDuplicidade(e.candidatosVinculo ?? [], { empresa, venc, descricao, documento, valores })),
        ...(pagamento && !aguardaExtrato ? (e.candidatosExtrato ?? []).filter(r => casaExtratoPelaData(r, { empresa, pagamento, valores })) : []),
      ].filter(r => !naoSao.has(r.id));
      if (mesmo || suspeitos.length) {
        marcarReprocesso('C', 0);
        const cands = mesmo ? (e.candidatosVinculo ?? []).filter(r => r.id === mesmo.appId) : suspeitos;
        possiveisDuplicidades.push({ ixcId, descricao, valor, vencimento: venc, empresa, documento, fornecedor: x.fornecedor, filial: x.filial, plano: idPlano,
          candidatos: cands.map(r => ({ appId: r.id, versao: r.updated_at, descricao: String(r.dados.item ?? ''), vencimento: String(r.dados.dataVencimento ?? '').slice(0, 10), valor: Number(r.dados.valor) || 0 })),
          ...(mesmo ? { decidido: 'mesmo' as const } : {}) });
        pendencias.push({ recurso: RECURSO.apagar, ixcId, descricao, motivo: mesmo ? 'Possível duplicidade decidida como "é o mesmo": vincular antes de criar' : 'Possível duplicidade: há lançamento manual parecido no app; decida antes de criar', detalhe });
        continue;
      }
      const id = idDeterministico(e.acesso, RECURSO.apagar, ixcId);
      let pago: Record<string, any> = { dataPagamento: '' };
      if (status === STATUS_APAGAR.pago) {
        const pg = pagamentoDoTitulo(t, empresa, contasIxc, bancos, deParaContas);
        contarPagamento(pg, empresa);
        pago = fichaSocio
          ? { dataPagamento: pagamento, banco: fichaSocio.fichaNome, status: 'conciliado', conciliadoCom: `MANUAL-FICHA-IXC-${e.acesso}-${ixcId}`, conciliacaoManual: true, conciliadoPor: ALTERADO_POR_IXC, conciliadoEm: `${pagamento}T12:00:00.000Z`, ixcPagoSemConta: undefined, ixcBaixa: undefined }
          : camposDoPagamento(pg, pagamento, e.acesso, ixcId);
        if (pg.destino === 'sem_conta') avisos.push({ id, ixcId, texto: `${AVISO_PAGO_SEM_CONTA}: ${descricao} (${pg.motivo})` });
      }
      const dados = semUndefined({
        id, dataLancamento: venc, dataVencimento: venc, classificacao: plano.categoria, planoContas: plano.nome, item: descricao, formaPagamento: '', banco: '', centroCusto: '',
        competencia: venc.slice(0, 7), filial: filialApp(x.filial), valor: valorAplicado, origem: 'manual', empresaNome: empresa, status: 'pendente', situacaoPagamento: 'pendente',
        ...pago,
        ixcParcial: status === STATUS_APAGAR.parcial ? { valorPago } : undefined,
        // Baixado: valor original do título e a diferença (juros/multa), para aparecer na edição.
        ...(status === STATUS_APAGAR.pago ? { ixcValorTitulo: valor, ixcJurosMulta: jurosMulta } : {}),
        ixc: { ...bloco(e.acesso, RECURSO.apagar, ixcId, documento, e.agora, idPlano, texto(x.t[CAMPOS_APAGAR.fornecedor])), situacao: status, ...(baixaIxc ? { baixaOrigem: baixaIxc } : {}) }, alteradoPor: ALTERADO_POR_IXC,
        // Plano vindo de regra da descrição: a revisar até o analista escolher (vira escolha salva do fornecedor).
        ...(achado.fonte === 'descricao_regra' ? { planoAConferir: true, origemPlano: 'regra de descrição' } : {}),
        ...(fichaSocio?.socio ? { socio: fichaSocio.socio } : {}),
      });
      let dadosCriar: Record<string, any> = dados;
      let linhaOp: Operacao | undefined;
      if (linhaUnica) {
        // A: a despesa leva a data, a conta e o valor da saída (o total do mês não muda); o plano do analista na linha vale.
        const chave = chaveParIxc(e.acesso, ixcId);
        usadas.add(linhaUnica.id);
        // A despesa fica na conta onde o dinheiro saiu (a da linha); a conta do IXC vai guardada em ixc.contaPagamento.
        dadosCriar = { ...dadosDespesaComExtrato(dados, linhaUnica.dados, chave, e.agora, dataDaSaida(linhaUnica), true), banco: String(linhaUnica.dados.banco ?? ''), valor: Number(linhaUnica.dados.valor) || 0 };
        dadosCriar = { ...dadosCriar, ixc: { ...(dadosCriar.ixc ?? {}), contaPagamento: aguardaExtrato!.conta } };
        linhaOp = { tipo: 'atualizar', id: linhaUnica.id, recurso: RECURSO.apagar, ixcId, descricao: String(linhaUnica.dados.item ?? descricao), valor: Number(linhaUnica.dados.valor) || 0,
          versao: linhaUnica.updated_at, dados: { ...linhaUnica.dados, ...camposLinhaVinculada(linhaUnica.dados, chave, e.agora, id) }, dependeDe: [id] };
        if (saida?.tipo === 'unica' && saida.outraConta) {
          avisos.push({ id, ixcId, texto: `pago no IXC pela conta ${aguardaExtrato!.conta}, saída na conta ${String(linhaUnica.dados.banco ?? '')} — corrigir no IXC` });
        }
        marcarReprocesso('A', 0);
      } else if (aguardaExtrato) marcarReprocesso('D', valorAplicado);
      const opCriar: Operacao = { tipo: 'criar', id, recurso: RECURSO.apagar, ixcId, descricao, valor: valorAplicado, versao: null, dados: dadosCriar, detalhe };
      operacoes.push(opCriar);
      if (linhaOp) operacoes.push(linhaOp);
      if (aguardaExtrato && !linhaUnica) aguardandoNovos.push({ ixcId, descricao, valor: valorAplicado, detalhe, empresa, documento, plano: idPlano, pagamento: aguardaExtrato.pagamento, conta: aguardaExtrato.conta, valores: aguardaExtrato.valores, id, op: opCriar });
      if (status === STATUS_APAGAR.parcial) avisos.push({ id, ixcId, texto: `Pagamento parcial no IXC: ${descricao} (já pago ${valorPago.toFixed(2)})` });
      continue;
    }
    const m = existente.dados;
    const executado = lancamentoExecutado(m);
    const cancelada = String(m.situacaoPagamento ?? '').toLowerCase() === 'cancelada';
    const descApp = String(m.item ?? descricao);
    const conflito = (motivo: string, diferencas: Diferenca[] = []) => conflitos.push({ id: existente.id, ixcId, descricao: descApp, motivo: diferencas.length ? `${motivo}: ${textoDiferencas(diferencas)}` : motivo, detalhe, ...(diferencas.length ? { diferencas } : {}) });
    // Plano: trocou no IXC (id diferente do visto na última sincronização) → classificação e plano do de-para, também em
    // despesa paga ou conciliada (só esses dois campos). Sem referência ainda: guarda a atual, sem mudar o plano.
    const idPlanoIxc = texto(t[CAMPOS_APAGAR.plano]);
    const planoVisto = (m.ixc as BlocoIxc | undefined)?.plano;
    let patchPlano: Record<string, any> = {}; const ixcExtra: Partial<BlocoIxc> = {};
    if (idPlanoIxc && idPlanoIxc !== '0' && planoVisto === undefined) ixcExtra.plano = idPlanoIxc;
    else if (idPlanoIxc && idPlanoIxc !== '0' && planoVisto !== idPlanoIxc) {
      const dpNovo = deParaPlanos.get(idPlanoIxc);
      const novoPlano = dpNovo ? classificar(ixcId, dpNovo, x.fornecedor, descricao, false, texto(x.t[CAMPOS_APAGAR.fornecedor]))?.plano : undefined;
      const semPlano = `(plano alterado no IXC; o app continua com ${m.classificacao || '—'} · ${m.planoContas || '—'})`;
      if (!novoPlano) pendencias.push({ recurso: RECURSO.apagar, ixcId, descricao: descApp, motivo: dpNovo?.pelaDescricao ? `${MOTIVO_DESPESA_PADRAO} ${semPlano}` : `${motivoPlanoSemCorrespondencia(idPlanoIxc)} ${semPlano}`, detalhe });
      else { ixcExtra.plano = idPlanoIxc; patchPlano = { classificacao: novoPlano.categoria, planoContas: novoPlano.nome }; }
    }
    if (executado) {
      // Pago ou conciliado no app: só o plano pode mudar. Valor, vencimento, conta, data e valor do pagamento diferentes
      // no IXC são conflito (o app fica como está), com o antes (app) e o depois (IXC).
      const difs: Diferenca[] = [];
      // Conciliado e pago no IXC: diferenças pequenas (data de pagamento até 7 dias, vencimento até 10 dias, valor até
      // R$ 1,00) são informativas (o extrato prevalece), não conflito. O resto continua conflito.
      const conciliadoPago = m.status === 'conciliado' && status === STATUS_APAGAR.pago;
      const informativas: Diferenca[] = [];
      const valorComparado = status === STATUS_APAGAR.pago ? valorAplicado : valor; // baixado: o total pago vale
      if (cent(m.valor) !== cent(valorComparado)) {
        const d: Diferenca = { campo: 'valor', app: brl(Number(m.valor) || 0), ixc: brl(valorComparado) };
        (conciliadoPago && Math.abs((Number(m.valor) || 0) - valorComparado) <= TOLERANCIA_VALOR_INFORMATIVO ? informativas : difs).push(d);
      }
      if (String(m.dataVencimento ?? '').slice(0, 10) !== venc) {
        const d: Diferenca = { campo: 'vencimento', app: dataBr(String(m.dataVencimento ?? '')), ixc: dataBr(venc) };
        (conciliadoPago && diasEntre(String(m.dataVencimento ?? '').slice(0, 10), venc) <= DIAS_TOLERANCIA_VENCIMENTO ? informativas : difs).push(d);
      }
      if (status === STATUS_APAGAR.pago && pagamento) {
        const empresaPg = String(m.empresaNome ?? '') || empresa || '';
        const pg = pagamentoDoTitulo(t, empresaPg, contasIxc, bancos, deParaContas);
        const contaIxc = pg.destino === 'banco' ? pg.conta : pg.destino === 'dinheiro' ? CONTA_DINHEIRO : '';
        if (contaIxc && String(m.banco ?? '').trim() && !ehContaFicha(String(m.banco)) && !mesmaConta(String(m.banco), contaIxc)) {
          // Conciliado: a conta é a do extrato e não muda pela sincronização; só aparece na lista (não grava).
          if (m.status === 'conciliado') contasDiferentesNoIxc.push({ id: existente.id, ixcId, descricao: descApp, empresa: empresaPg, contaApp: String(m.banco), contaIxc });
          else difs.push({ campo: 'conta', app: String(m.banco), ixc: contaIxc });
        }
        if (String(m.dataPagamento ?? '').slice(0, 10) !== pagamento) {
          const d: Diferenca = { campo: 'data de pagamento', app: dataBr(String(m.dataPagamento ?? '')) || '(conciliado, sem data)', ixc: dataBr(pagamento) };
          (conciliadoPago && diasEntre(String(m.dataPagamento ?? '').slice(0, 10), pagamento) <= DIAS_TOLERANCIA_PAGAMENTO ? informativas : difs).push(d);
        }
      }
      if (status === STATUS_APAGAR.cancelado) conflito('Pago ou conciliado no app; cancelado no IXC', difs);
      else if (status === STATUS_APAGAR.parcial) conflito('Pago ou conciliado no app; pagamento parcial no IXC', difs);
      else if (status === STATUS_APAGAR.pago) { if (difs.length) conflito(MOTIVO_PAGO_DIFERENTE, difs); }
      else {
        if (difs.length) conflito(MOTIVO_ALTERADO_EM_PAGO, difs);
        pagasNoAppAbertasNoIxc.push({ id: existente.id, ixcId, descricao: descApp, empresa: String(m.empresaNome ?? ''), vencimento: String(m.dataVencimento ?? '').slice(0, 10),
          dataPagamento: String(m.dataPagamento ?? '').slice(0, 10), valor: Number(m.valor) || 0, conta: String(m.banco ?? ''), quemPagou: String(m.marcadoPagamentoPor || m.conciliadoPor || ''), conciliado: m.status === 'conciliado' });
      }
      if (informativas.length) diferencasInformativas.push({ id: existente.id, ixcId, descricao: descApp, diferencas: informativas });
      // Plano: grava só classificação e plano (status, valor, datas, conta e vínculos ficam como estão).
      if (Object.keys(patchPlano).length || ixcExtra.plano !== undefined) atualizar(existente, RECURSO.apagar, ixcId, documento, patchPlano, 'atualizar', descricao, detalhe, ixcExtra);
      continue;
    }
    if (status === STATUS_APAGAR.pago) {
      if (!pagamento) { pendencias.push({ recurso: RECURSO.apagar, ixcId, descricao, motivo: 'Pago no IXC sem data de pagamento', detalhe }); continue; }
      const empresaPg = String(m.empresaNome ?? '') || empresa || '';
      const pg = pagamentoDoTitulo(t, empresaPg, contasIxc, bancos, deParaContas);
      contarPagamento(pg, empresaPg);
      const campos = camposDoPagamento(pg, pagamento, e.acesso, ixcId, String(m.banco ?? '').trim());
      if (pg.destino === 'sem_conta' && !String(m.banco ?? '').trim()) avisos.push({ id: existente.id, ixcId, texto: `${AVISO_PAGO_SEM_CONTA}: ${descApp} (${pg.motivo})` });
      atualizar(existente, RECURSO.apagar, ixcId, documento, { valor: valorAplicado, ixcValorTitulo: valor, ixcJurosMulta: jurosMulta, dataVencimento: venc, ...patchPlano, ...campos, situacaoPagamento: cancelada ? 'pendente' : m.situacaoPagamento, motivoCancelamento: undefined, ixcParcial: undefined }, 'pagar', descricao, detalhe, ixcExtra);
    } else if (status === STATUS_APAGAR.cancelado) {
      if (cancelada) continue;
      atualizar(existente, RECURSO.apagar, ixcId, documento, { ...patchPlano, situacaoPagamento: 'cancelada', motivoCancelamento: MOTIVO_CANCELAMENTO_IXC, ixcParcial: undefined }, 'cancelar', descricao, detalhe, ixcExtra);
    } else if (status === STATUS_APAGAR.parcial) {
      avisos.push({ id: existente.id, ixcId, texto: `Pagamento parcial no IXC: ${descApp} (já pago ${valorPago.toFixed(2)})` });
      atualizar(existente, RECURSO.apagar, ixcId, documento, { valor, dataVencimento: venc, ...patchPlano, ixcParcial: { valorPago }, ...(cancelada && m.motivoCancelamento === MOTIVO_CANCELAMENTO_IXC ? { situacaoPagamento: 'pendente', motivoCancelamento: undefined } : {}) }, 'atualizar', descricao, detalhe, ixcExtra);
    } else {
      atualizar(existente, RECURSO.apagar, ixcId, documento, { valor, dataVencimento: venc, ...patchPlano, ixcParcial: undefined, ...(cancelada && m.motivoCancelamento === MOTIVO_CANCELAMENTO_IXC ? { situacaoPagamento: 'pendente', motivoCancelamento: undefined } : {}) }, 'atualizar', descricao, detalhe, ixcExtra);
    }
  }
  // Ausentes do IXC: só na leitura COMPLETA, com leitura completa e sem erro. No modo mês nada é cancelado (nem conflito).
  const cancelaAusentes = (e.modoLeitura ?? 'completa') === 'completa';
  const ausentes = !cancelaAusentes ? [] : e.existentes.filter(r => {
    const b = r.dados?.ixc as BlocoIxc | undefined;
    return b?.acesso === e.acesso && b.recurso === RECURSO.apagar && !vistos.has(String(b.id)) && String(r.dados.dataVencimento ?? '') >= CORTE_IXC
      && String(r.dados.situacaoPagamento ?? '').toLowerCase() !== 'cancelada';
  });
  if (ausentes.length && !completo) avisos.push({ texto: `Leitura do IXC incompleta ou com erro: ${ausentes.length} título(s) ausente(s) não foram cancelados.` });
  if (completo) for (const r of ausentes) {
    const b = r.dados.ixc as BlocoIxc;
    const detalhe: Detalhe = { fornecedor: String(r.dados.item ?? ''), valor: Number(r.dados.valor) || 0, vencimento: String(r.dados.dataVencimento ?? '').slice(0, 10), filial: '' };
    if (lancamentoExecutado(r.dados)) { conflitos.push({ id: r.id, ixcId: String(b.id), descricao: String(r.dados.item ?? ''), motivo: 'Pago ou conciliado no app; não veio mais do IXC', detalhe }); continue; }
    atualizar(r, RECURSO.apagar, String(b.id), b.documento ?? '', { situacaoPagamento: 'cancelada', motivoCancelamento: MOTIVO_CANCELAMENTO_IXC, ixcParcial: undefined }, 'cancelar', String(r.dados.item ?? ''), detalhe);
  }

  // ---- Cópias criadas pelo IXC que têm um lançamento do extrato parecido: revisar (é o mesmo / não é / ignorar) ----
  for (const r of e.existentes) {
    const b = r.dados?.ixc as BlocoIxc | undefined;
    if (b?.acesso !== e.acesso || b.recurso !== RECURSO.apagar || !r.id.startsWith('ixc-')) continue;
    const ixcId = String(b.id);
    const pagoEm = String(r.dados.dataPagamento ?? '').slice(0, 10);
    if (!pagoEm || e.ignorados?.has(ixcId) || ehParIxc(r.dados) || r.dados.ixcBaixa === true) continue;
    if (copiaDoRegistro(r, pagoEm).dinheiro) continue; // pago em caixa/dinheiro/ficha: não tem linha no extrato
    const dec = e.duplicidades?.get(ixcId) ?? [];
    const naoSao = new Set(dec.filter(d => d.decisao === 'diferente').map(d => d.appId));
    const valores = [Number(r.dados.valor) || 0, Number(r.dados.ixcValorTitulo) || 0].filter(v => v > 0);
    const extratos = (e.candidatosExtrato ?? []).filter(x => !naoSao.has(x.id) && casaExtratoPelaData(x, { empresa: String(r.dados.empresaNome ?? ''), pagamento: pagoEm, valores }));
    if (!extratos.length) continue;
    const banco = String(r.dados.banco ?? '');
    revisaoCopias.push({
      ixcId,
      copia: { id: r.id, versao: r.updated_at, descricao: String(r.dados.item ?? ''), valor: Number(r.dados.valor) || 0, data: pagoEm, empresa: String(r.dados.empresaNome ?? ''), banco,
        dinheiro: banco === CONTA_DINHEIRO || String(r.dados.conciliadoCom ?? '').startsWith('MANUAL-CAIXA') },
      extratos: extratos.map(x => ({ appId: x.id, versao: x.updated_at, descricao: String(x.dados.item ?? ''), valor: Number(x.dados.valor) || 0, data: String(x.dados.dataPagamento || x.dados.dataLancamento || '').slice(0, 10), empresa: String(x.dados.empresaNome ?? ''), banco: String(x.dados.banco ?? '') })),
    });
  }

  // ---- Pagamento aguardando o extrato (criado agora ou antes, sem saída conciliada): casa com a saída do extrato.
  // Uma saída pendente → par (despesa e linha conciliadas, "IXC (automático)"). Duas ou mais → escolha. Saída já conciliada
  // com outro lançamento → possível duplicidade (a despesa fica criada). Títulos do mesmo dia e conta que somam uma saída
  // pendente (± R$ 0,05) → conciliados juntos. O que sobra fica aguardando. Nada é ignorado. ----
  const aguardos: Aguardo[] = [...aguardandoNovos];
  for (const r of e.existentes) {
    const b = r.dados?.ixc as BlocoIxc | undefined;
    if (b?.acesso !== e.acesso || b.recurso !== RECURSO.apagar || !r.id.startsWith('ixc-')) continue;
    const d = r.dados;
    const ixcId = String(b.id);
    if (d.ixcBaixa !== true || d.status === 'conciliado' || d.conciliadoCom || !d.banco || !d.dataPagamento) continue;
    if (e.ignorados?.has(ixcId) || operacoes.some(o => o.id === r.id && o.tipo !== 'situacao')) continue;
    const valor = Number(d.valor) || 0;
    aguardos.push({ ixcId, descricao: String(d.item ?? ''), valor, detalhe: { fornecedor: String(d.item ?? ''), valor, vencimento: String(d.dataVencimento ?? '').slice(0, 10), filial: '' },
      empresa: String(d.empresaNome ?? ''), documento: String(b.documento ?? ''), plano: String(b.plano ?? ''), pagamento: String(d.dataPagamento).slice(0, 10), conta: String(d.banco),
      valores: [valor, Number(d.ixcValorTitulo) || 0].filter(v => v > 0), id: r.id, existente: r });
  }
  const sobraram: Aguardo[] = [];
  const parear = (a: Aguardo, linha: RegistroApp, chave: string, unico: boolean) => {
    if (a.op) { a.op.dados = dadosDespesaComExtrato(a.op.dados, linha.dados, chave, e.agora, a.pagamento, unico); return; }
    const jaOp = operacoes.find(o => o.id === a.id);
    const dados = dadosDespesaComExtrato(jaOp ? jaOp.dados : a.existente!.dados, linha.dados, chave, e.agora, a.pagamento, unico);
    if (jaOp) jaOp.dados = dados;
    else operacoes.push({ tipo: 'atualizar', id: a.id, recurso: RECURSO.apagar, ixcId: a.ixcId, descricao: a.descricao, valor: a.valor, versao: a.existente!.updated_at, dados, detalhe: a.detalhe });
  };
  // A linha conciliada com a despesa passa a ser só o lado banco: vinculadoA tira a linha do total (a despesa conta).
  const parearLinha = (linha: RegistroApp, chave: string, a: Aguardo, vinculadoA: string, dependeDe: string[]) => {
    usadas.add(linha.id);
    operacoes.push({ tipo: 'atualizar', id: linha.id, recurso: RECURSO.apagar, ixcId: a.ixcId, descricao: String(linha.dados.item ?? a.descricao), valor: Number(linha.dados.valor) || 0,
      versao: linha.updated_at, dados: { ...linha.dados, ...camposLinhaVinculada(linha.dados, chave, e.agora, vinculadoA) }, dependeDe });
  };
  const naoCasou: Aguardo[] = [];
  for (const a of aguardos) {
    const busca = buscarSaidaPagamento((e.saidasExtrato ?? []).filter(r => !usadas.has(r.id)), { empresa: a.empresa, conta: a.conta, pagamento: a.pagamento, valores: a.valores });
    if (busca.tipo === 'unica') {
      const linha = busca.linhas[0]!;
      const chave = chaveParIxc(e.acesso, a.ixcId);
      parear(a, linha, chave, true);
      parearLinha(linha, chave, a, a.id, [a.id]);
      if (busca.outraConta) avisos.push({ id: a.id, ixcId: a.ixcId, texto: `pago no IXC pela conta ${a.conta}, saída na conta ${String(linha.dados.banco ?? '')}: conferir no IXC` });
    } else if (busca.tipo === 'varias') {
      escolhaExtrato.push({ ixcId: a.ixcId, descricao: a.descricao, valor: a.valor, pagamento: a.pagamento, conta: a.conta, documento: a.documento, plano: a.plano, outraConta: busca.outraConta, candidatos: busca.linhas.map(extratoCandidato) });
      pendencias.push({ recurso: RECURSO.apagar, ixcId: a.ixcId, descricao: a.descricao, motivo: 'Pago no IXC: escolher a linha do extrato', detalhe: a.detalhe });
      sobraram.push(a);
    } else if (busca.tipo === 'conciliada') {
      const l = busca.linha;
      pendencias.push({ recurso: RECURSO.apagar, ixcId: a.ixcId, descricao: a.descricao, detalhe: a.detalhe,
        motivo: `Possível duplicidade: a saída do extrato ${String(l.dados.item ?? '')} (${brl(Number(l.dados.valor) || 0)} em ${dataDaSaida(l)}) já está conciliada com outro lançamento (${busca.com || '—'}). Decida se é o mesmo pagamento.` });
      sobraram.push(a);
    } else naoCasou.push(a);
  }
  // Lote: títulos do mesmo dia e conta que somam uma saída pendente (± R$ 0,05); a linha passa a ser conciliada com todos.
  const grupos = new Map<string, Aguardo[]>();
  for (const a of naoCasou) grupos.set(`${a.conta}|${a.pagamento}`, [...(grupos.get(`${a.conta}|${a.pagamento}`) ?? []), a]);
  for (const titulos of grupos.values()) {
    const ref = titulos[0]!;
    const soma = Math.round(titulos.reduce((s, a) => s + a.valor, 0) * 100) / 100;
    const linha = titulos.length < 2 ? undefined : (e.candidatosExtrato ?? [])
      .filter(r => !usadas.has(r.id) && linhaPendente(r.dados) && mesmaConta(String(r.dados.banco ?? ''), ref.conta)
        && diasEntre(dataDaSaida(r), ref.pagamento) <= DIAS_PAGAMENTO_EXTRATO && Math.abs((Number(r.dados.valor) || 0) - soma) <= TOLERANCIA_LOTE_EXTRATO + 1e-9)
      .sort((p, q) => Math.abs((Number(p.dados.valor) || 0) - soma) - Math.abs((Number(q.dados.valor) || 0) - soma))[0];
    if (!linha) { sobraram.push(...titulos); continue; }
    const chave = chaveLoteIxc(e.acesso, linha.id);
    for (const a of titulos) parear(a, linha, chave, false);
    parearLinha(linha, chave, ref, titulos[0]!.id, titulos.map(t => t.id));
    lotesPareados.push({ conta: ref.conta, data: ref.pagamento, titulos: titulos.map(a => ({ ixcId: a.ixcId, descricao: a.descricao, valor: a.valor })), soma, linha: extratoCandidato(linha) });
  }
  aguardandoExtrato.push(...sobraram.map(a => ({ ixcId: a.ixcId, descricao: a.descricao, valor: a.valor, pagamento: a.pagamento, conta: a.conta })));

  // ---- Cópias criadas pelo IXC já pagas, sem par no app: conferir (ignorar ou manter). Ajuda: lançamentos do app da mesma
  // empresa com data de pagamento até 5 dias e descrição parecida (o valor não precisa bater). ----
  const jaNaRevisao = new Set(revisaoCopias.map(c => c.ixcId));
  for (const r of e.existentes) {
    const b = r.dados?.ixc as BlocoIxc | undefined;
    if (b?.acesso !== e.acesso || b.recurso !== RECURSO.apagar || !r.id.startsWith('ixc-')) continue;
    const ixcId = String(b.id);
    const pagoEm = String(r.dados.dataPagamento ?? '').slice(0, 10);
    if (!pagoEm || jaNaRevisao.has(ixcId) || e.ignorados?.has(ixcId) || e.mantidos?.has(ixcId) || ehParIxc(r.dados) || r.dados.ixcBaixa === true) continue;
    const copia = copiaDoRegistro(r, pagoEm);
    if (copia.dinheiro) continue; // pago em caixa/dinheiro/ficha: não tem linha no extrato
    const proximos = [
      ...(e.candidatosVinculo ?? []).map(x => ({ x, origem: 'manual' as const })),
      ...(e.candidatosExtrato ?? []).map(x => ({ x, origem: 'extrato' as const })),
    ].filter(({ x }) => {
      const data = String(x.dados.dataPagamento || '').slice(0, 10);
      return !!data && mesmaEmpresa(String(x.dados.empresaNome ?? ''), copia.empresa) && diasEntre(data, pagoEm) <= DIAS_TOLERANCIA_EXTRATO && descricaoParecida(String(x.dados.item ?? ''), copia.descricao);
    }).map(({ x, origem }) => ({ appId: x.id, versao: x.updated_at, descricao: String(x.dados.item ?? ''), valor: Number(x.dados.valor) || 0, data: String(x.dados.dataPagamento).slice(0, 10), empresa: String(x.dados.empresaNome ?? ''), banco: String(x.dados.banco ?? ''), origem }));
    pagasSemPar.push({ ixcId, copia, proximos });
  }

  // ---- Receitas: baixas em dinheiro ----
  // Recebimentos em dinheiro (IXC): um lançamento por recebimento agrupado (documento, data e conta caixa), na regra
  // escolhida (padrão A e B), valor líquido, só a partir do início da empresa. Mês fechado: pendência. Grupo já gravado com
  // outro valor: atualiza. Grupo gravado que sumiu do IXC: estorno (título A) ou pendência (título R ou não conferido),
  // só com a leitura de recebimentos completa. Nada é gravado aqui: a gravação é a manual, com a prévia.
  const corteBaixas = e.corteBaixas ?? CORTE_IXC;
  const termosReceita = e.exclusoesReceita ?? EXCLUSOES_RECEITA_PADRAO;
  const regraReceita: RegraReceita = e.regraReceita ?? REGRA_RECEITA_PADRAO;
  const gruposReceita = gruposParaRegra(compararRecebimentos(e.baixas, contasIxc, termosReceita, { de: corteBaixas, ate: null }), regraReceita);
  const iniciosReceita = { ...INICIO_RECEITAS_PADRAO, ...(e.inicioReceitas ?? {}) };
  const fechadoNo = (data: string) => (e.mesesFechados ?? new Set<string>()).has(data.slice(0, 7));
  const receitasAntesDoInicio: GrupoRecebimento[] = [];
  const chavesReceita = new Set(gruposReceita.map(g => g.chave));
  for (const g of gruposReceita) {
    const b = g.linhas[0]!;
    const data = g.data;
    if (!data || data < corteBaixas) continue;
    const ixcId = g.chave;
    const empresa = empresaDaFilial(e.acesso, texto(b[CAMPOS_BAIXA.filial]));
    const existente = achar(RECURSO.baixas, ixcId);
    const documento = texto(b[CAMPOS_BAIXA.documento]) || g.documento;
    const descricao = descricaoRecebimento(g.historico, documento);
    const detalhe: Detalhe = { fornecedor: '', valor: g.valor, vencimento: data, filial: texto(b[CAMPOS_BAIXA.filial]) };
    if (!existente && empresa && data < (iniciosReceita[empresa] ?? '')) { receitasAntesDoInicio.push(g); continue; }
    if (fechadoNo(data)) { pendencias.push({ recurso: RECURSO.baixas, ixcId, descricao, motivo: `Mês ${data.slice(0, 7)} fechado: recebimento não gravado`, detalhe }); continue; }
    if (existente) {
      atualizar(existente, RECURSO.baixas, ixcId, documento, { valor: g.valor, dataLancamento: data, dataVencimento: data, dataPagamento: data, competencia: data.slice(0, 7) }, 'atualizar', descricao, detalhe);
      continue;
    }
    if (!e.vinculoConcluido) continue;
    if (!empresa) { pendencias.push({ recurso: RECURSO.baixas, ixcId, descricao, motivo: `Filial ${texto(b[CAMPOS_BAIXA.filial]) || '(vazia)'} fora da lista do acesso`, detalhe }); continue; }
    // Filial SEMPRE do cadastro do app (a mesma regra da importação de planilha).
    const filialDaBaixa = filialDoApp(e.acesso, texto(b[CAMPOS_BAIXA.filial]), bancos);
    if (!filialDaBaixa.encontrada && !filialDaBaixa.aDefinir) {
      const nomeIxc = DE_PARA_FILIAIS[e.acesso][texto(b[CAMPOS_BAIXA.filial])]?.filialApp ?? texto(b[CAMPOS_BAIXA.filial]);
      filiaisSemCadastro.add(texto(b[CAMPOS_BAIXA.filial]));
      pendencias.push({ recurso: RECURSO.baixas, ixcId, descricao, motivo: `${MOTIVO_NAO_CADASTRADA}: filial ${nomeIxc} em ${empresa} (cadastre em Configurações → Filiais)`, detalhe });
      continue;
    }
    const id = idDeterministico(e.acesso, RECURSO.baixas, ixcId);
    const nomeCaixa = contasIxc.get(g.conta)?.nome ?? g.conta;
    const dados = {
      id, dataLancamento: data, dataVencimento: data, dataPagamento: data, classificacao: CLASSIFICACAO_RECEITA, planoContas: PLANO_DINHEIRO,
      item: `${descricaoRecebimento(g.historico, documento)} - Dinheiro (${nomeCaixa})`, formaPagamento: 'DINHEIRO SISTEMA', banco: CONTA_DINHEIRO,
      centroCusto: '', competencia: data.slice(0, 7), filial: filialDaBaixa.filial, valor: g.valor,
      origem: 'manual', empresaNome: empresaCanonica(empresa), status: 'conciliado', conciliadoCom: `IXC-CAIXA-${ixcId}`, conciliacaoManual: true,
      conciliadoPor: ALTERADO_POR_IXC, conciliadoEm: `${data}T12:00:00.000Z`,
      ixc: { acesso: e.acesso, recurso: RECURSO.baixas, id: ixcId, documento, idReceber: texto(b[CAMPOS_BAIXA.titulo]), contaCaixa: g.conta, contaCaixaNome: nomeCaixa,
        ids: g.linhas.map(l => texto(l[CAMPOS_BAIXA.id])), valorBruto: g.credito, acrescimo: g.acrescimo, desconto: g.desconto, sincronizadoEm: e.agora },
      alteradoPor: ALTERADO_POR_IXC,
    };
    operacoes.push({ tipo: 'criar', id, recurso: RECURSO.baixas, ixcId, descricao, valor: g.valor, versao: null, dados, detalhe });
  }

  // Grupos gravados que sumiram do IXC: só com a leitura de recebimentos completa e sem erro.
  const titulosAConferir: string[] = [];
  const gravadosReceita = (e.existentes ?? []).filter(r => r.dados?.ixc?.recurso === RECURSO.baixas && String(r.dados.ixc.acesso ?? '') === e.acesso && String(r.dados.dataLancamento ?? '') >= corteBaixas);
  if (e.receitasLidas && e.baixasCompletas) {
    const estornos: RegistroApp[] = [];
    for (const r of gravadosReceita) {
      const chave = String(r.dados.ixc.id ?? '');
      if (chavesReceita.has(chave)) continue;
      const idReceber = String(r.dados.ixc.idReceber ?? '');
      const descricao = String(r.dados.item ?? '');
      const st = e.statusTitulos?.[idReceber];
      if (st === undefined) { titulosAConferir.push(idReceber); continue; }
      if (st === 'R') { pendencias.push({ recurso: RECURSO.baixas, ixcId: chave, descricao, motivo: 'baixa alterada no IXC — conferir' }); continue; }
      if (st !== 'A') { pendencias.push({ recurso: RECURSO.baixas, ixcId: chave, descricao, motivo: 'não foi possível conferir o título no IXC' }); continue; }
      estornos.push(r);
    }
    // Volume anormal: estornos acima de 2% dos recebimentos gravados OU acima de 20. Passando disso, nenhum estorno é
    // gravado nesta execução (cada um vira pendência "volume anormal").
    const limite = Math.min(LIMITE_ESTORNOS_RECEITAS, gravadosReceita.length * PERCENTUAL_ESTORNOS_RECEITAS);
    const anormal = estornos.length > limite;
    for (const r of estornos) {
      const chave = String(r.dados.ixc.id ?? '');
      const descricao = String(r.dados.item ?? '');
      if (anormal) { pendencias.push({ recurso: RECURSO.baixas, ixcId: chave, descricao, motivo: `volume anormal: ${estornos.length} estornos de ${gravadosReceita.length} recebimentos (limite ${Math.floor(limite * 100) / 100}); nenhum estorno gravado` }); continue; }
      if (fechadoNo(String(r.dados.dataLancamento ?? ''))) { pendencias.push({ recurso: RECURSO.baixas, ixcId: chave, descricao, motivo: 'estorno de mês fechado: não alterado' }); continue; }
      const dataEstorno = dataBrDoIso(dataBrt(e.agora));
      atualizar(r, RECURSO.baixas, chave, String(r.dados.ixc.documento ?? ''),
        { status: 'rejeitado', motivoRejeicao: `estornado no IXC em ${dataEstorno}`, observacao: `estornado no IXC em ${dataEstorno}`, rejeitadoEm: e.agora },
        'cancelar', descricao, undefined);
    }
  }

  // ---- Vínculo (primeira sincronização) ----
  let vinculo: Vinculo | undefined;
  if (!e.vinculoConcluido) {
    vinculo = montarVinculo(titulosNoCorte.filter(x => x.status !== STATUS_APAGAR.cancelado && !achar(RECURSO.apagar, x.ixcId)), e.candidatosVinculo, pendencias, e.duplicidades ?? new Map());
    // Os títulos depois do horizonte também entram na busca de pares (para não duplicar quando chegarem na janela), mas
    // não são criados agora: saem de "Só no IXC" e ficam só na contagem.
    const dentro = vinculo.soNoIxc.filter(i => i.vencimento <= limite);
    for (const i of vinculo.soNoIxc) if (i.vencimento > limite) foraDoHorizonte.push({ vencimento: i.vencimento });
    vinculo.soNoIxcForaDoHorizonte = vinculo.soNoIxc.length - dentro.length;
    vinculo.soNoIxc = dentro;
    vinculo.soNoIxcPorMes = porMesDeVencimento(dentro);
  }
  // Pares IXC × app para a sugestão do de-para: os pares propostos do vínculo e, depois dele, os lançamentos ligados que
  // vieram do app (não criados pela sincronização), com o plano do título no IXC.
  const paresDosPlanos = () => {
    const planoDoTitulo = new Map(titulosNoCorte.map(x => [x.ixcId, x.plano]));
    const candPorId = new Map(e.candidatosVinculo.map(r => [r.id, r]));
    const lista: { plano?: string; dados: Record<string, any> | undefined }[] = (vinculo?.pares ?? []).map(p => ({ plano: p.plano, dados: candPorId.get(p.appId)?.dados }));
    for (const r of e.existentes) {
      const b = r.dados?.ixc as BlocoIxc | undefined;
      if (b?.acesso !== e.acesso || b.recurso !== RECURSO.apagar || r.id.startsWith('ixc-')) continue;
      lista.push({ plano: planoDoTitulo.get(String(b.id)), dados: r.dados });
    }
    return contarParesPorPlano(lista);
  };
  // Travas: o que não pode ser gravado (receitas) fica só na simulação, marcado "não gravado".
  const gravacao = e.gravacao ?? GRAVACAO_IXC;
  const simuladas = operacoes.filter(o => !podeGravar(o.recurso, gravacao));
  const gravaveis = operacoes.filter(o => podeGravar(o.recurso, gravacao));
  operacoes.length = 0; operacoes.push(...gravaveis);

  const resumo = {
    criar: operacoes.filter(o => o.tipo === 'criar').length, atualizar: operacoes.filter(o => o.tipo === 'atualizar').length,
    pagar: operacoes.filter(o => o.tipo === 'pagar').length, cancelar: operacoes.filter(o => o.tipo === 'cancelar').length,
    pendencias: pendencias.length, conflitos: conflitos.length,
  };
  // De-para: todas as filiais do acesso e as que vieram nos títulos fora do de-para, com a filial do app encontrada.
  const contagem = new Map<string, number>();
  for (const t of titulosUnicos) { const f = texto(t[CAMPOS_APAGAR.filial]); contagem.set(f, (contagem.get(f) ?? 0) + 1); }
  const ids = [...new Set([...Object.keys(DE_PARA_FILIAIS[e.acesso]), ...contagem.keys()])].sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));
  const dePara: LinhaDePara[] = ids.map(id => {
    const d = DE_PARA_FILIAIS[e.acesso][id];
    return { filial: id || '(vazia)', nome: d?.nome ?? '', empresa: d?.empresa ?? '', filialApp: d ? filialDoApp(e.acesso, id, bancos).filial : '', titulos: contagem.get(id) ?? 0, noDePara: !!d };
  });
  for (const id of [...filiaisSemCadastro].sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }))) {
    const d = DE_PARA_FILIAIS[e.acesso][id]!;
    avisos.push({ texto: `Filial ${id} (${d.nome}) não casou com nenhuma filial de ${d.empresa} no cadastro do app: a filial fica vazia.` });
  }
  const fonteReceitas = e.fonteReceitas === undefined ? (e.baixasCompletas ? RECURSO.baixas : null) : e.fonteReceitas;
  const completoBaixas = e.baixasCompletas && fonteReceitas !== null;
  if (fonteReceitas === null) avisos.push({ texto: AVISO_RECEITAS_SEM_LEITURA });
  const recebimentos: PlanoSincronizacao['recebimentos'] = { ...recebimentosPorTipo(e.baixas, [...operacoes, ...simuladas].filter(o => o.tipo === 'criar' && o.recurso === RECURSO.baixas).length, contasIxc, e.filtroDataIxc ? 'ixc' : 'app', corteBaixas), comparacao: resumoComparacao(compararRecebimentos(e.baixas, contasIxc, termosReceita, e.periodoComparacao ?? { de: corteBaixas, ate: null }), regraReceita, contasIxc) , gravacao: { criar: resumoDeReceitas([...operacoes, ...simuladas], 'criar'), atualizar: resumoDeReceitas([...operacoes, ...simuladas], 'atualizar'), estornar: resumoDeReceitas([...operacoes, ...simuladas], 'cancelar') }, antesDoInicio: { quantidade: receitasAntesDoInicio.length, valor: cent2(receitasAntesDoInicio.reduce((x, g) => x + g.valor, 0)) }, inicios: iniciosReceita, titulosAConferir: [...new Set(titulosAConferir)] };
  if ((e.leituras ?? []).some(l => l.recurso === RECURSO.contas && l.resultado === 'erro') && contasPagamento.size) avisos.push({ texto: 'Cadastro de contas do IXC não foi lido: só os pagos com tipo de pagamento "Dinheiro" e sem conta vão para o caixa; os demais ficam sem conta (escolher a conta).' });
  // Cadastro de contas do IXC (planilha de contas): as lidas no cadastro e as que pagaram títulos, com a sugestão
  // automática (conta do app de mesmo número ou nome, só se for a mesma em todas as empresas dos títulos) e o de-para.
  const titulosPagosPorConta = new Map<string, { titulos: number; empresas: Set<string> }>();
  for (const x of titulosNoCorte) {
    const c = primeiro(x.t, CAMPOS_APAGAR.contaPagamento);
    if (!c || c === '0' || x.status !== STATUS_APAGAR.pago) continue;
    const l = titulosPagosPorConta.get(c) ?? { titulos: 0, empresas: new Set<string>() };
    l.titulos++; if (x.empresa) l.empresas.add(x.empresa); titulosPagosPorConta.set(c, l);
  }
  const contas: LinhaContaIxc[] = [...new Set([...contasIxc.keys(), ...titulosPagosPorConta.keys(), ...deParaContas.keys()])].filter(c => c && c !== '0').map(c => {
    const cad = contasIxc.get(c); const pagos = titulosPagosPorConta.get(c);
    const empresas = [...(pagos?.empresas ?? [])].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const achados = [...new Set(empresas.map(emp => contaAppDaContaIxc(cad?.nome ?? '', emp, bancos)?.nome ?? '').filter(Boolean))];
    const sugestao = achados.length === 1 && achados.length === empresas.length ? achados[0]! : '';
    return { contaIxc: c, nomeIxc: cad?.nome ?? '', tipoIxc: cad?.tipo ?? '', titulosPagos: pagos?.titulos ?? 0, empresas, sugestao, deParaAtual: deParaContas.get(c) ?? '' };
  }).sort((a, b) => b.titulosPagos - a.titulosPagos || a.contaIxc.localeCompare(b.contaIxc, 'pt-BR', { numeric: true }));

  const leitura = { modo: e.modoLeitura ?? 'completa', periodo: e.periodo ?? null, lidos: e.lidos ?? e.titulos.length, lidosPorVencimento: e.lidosPorVencimento, lidosPorPagamento: e.lidosPorPagamento, noPeriodo: e.noPeriodo } as PlanoSincronizacao['leitura'];
  // Trava do total (ver bloqueiosDeTotal): a gravação é recusada se alguma criação duplicaria o total do mês.
  const bloqueios = bloqueiosDeTotal(operacoes, e.saidasExtrato ?? []);
  for (const b of bloqueios) pendencias.push({ recurso: RECURSO.apagar, ixcId: b.ixcId, descricao: b.descricao,
    motivo: `gravação bloqueada: a saída do extrato (${b.linhaId}) já está conciliada; criar a despesa duplicaria o total do mês` });
  return {
    bloqueios, acesso: e.acesso, leitura, situacoes, possiveisDuplicidades, revisaoCopias, pagasSemPar, escolhaExtrato, lotesExtrato: lotesPareados, aguardandoExtrato, reprocessados, datasInvalidas: { quantidade: datasInvalidas.length, exemplos: datasInvalidas.slice(0, 500) }, completo, completoBaixas, fonteReceitas, vinculoConcluido: e.vinculoConcluido, leituras: e.leituras ?? [], dePara, operacoes, simuladas, pendencias, conflitos, avisos, vinculo, resumo, pagasNoAppAbertasNoIxc,
    estatisticas: estatisticasDosTitulos(titulosUnicos), recebimentos, assinatura: assinaturaDoPlano(operacoes), gravacao,
    horizonte: { limite, meses, foraDoHorizonte: foraDoHorizonte.length, porMes: porMesDeVencimento(foraDoHorizonte) }, titulosRepetidos,
    planos: tabelaDePlanos(titulosUnicos, e, paresDosPlanos()), contasPagamento: [...contasPagamento.values()].sort((a, b) => b.titulos - a.titulos || a.contaIxc.localeCompare(b.contaIxc, 'pt-BR', { numeric: true })),
    ignoradosPorConta: [...ignoradosConta.values()].sort((a, b) => b.titulos - a.titulos || a.contaIxc.localeCompare(b.contaIxc, 'pt-BR', { numeric: true })),
    classificacaoDespesas, contasDiferentesNoIxc, contas, diferencasInformativas,
    fichaSocio: { ...fichaSocioCont }, fichaAguardandoPagamento: fichaAguardando,
    opcoesConta: opcoesContaApp((e.bancosApp ?? []).filter(b => b?.nome && b.ativa !== false && (b.tipo ?? 'banco') === 'banco').map(b => String(b.nome))),
  };
}

/** Planos do IXC nos títulos lidos (a partir do corte, datas válidas): id_conta, nome no IXC (se o
 *  planejamento_analitico foi lido), quantidade, um exemplo de descrição, o de-para e a sugestão pelo nome. */
export function tabelaDePlanos(titulos: Record<string, unknown>[], e: Pick<EntradaPlano, 'planosIxc' | 'fornecedores' | 'planosApp' | 'deParaPlanos'>, paresPorPlano: Map<string, Map<string, number>> = new Map()): PlanoSincronizacao['planos'] {
  // Todos os títulos lidos do fn_apagar (todos os status), um por id de plano.
  const linhas = new Map<string, LinhaPlanoIxc>();
  const exemplo = (t: Record<string, unknown>): ExemploPlano => ({ fornecedor: e.fornecedores.get(texto(t[CAMPOS_APAGAR.fornecedor])) ?? '', descricao: texto(t[CAMPOS_APAGAR.descricao]).slice(0, 160),
    valor: valorIxc(t[CAMPOS_APAGAR.valor]), vencimento: dataIxc(t[CAMPOS_APAGAR.vencimento]), filial: texto(t[CAMPOS_APAGAR.filial]) });
  for (const t of titulos ?? []) {
    const id = texto(t[CAMPOS_APAGAR.plano]) || '(vazio)';
    const l = linhas.get(id);
    if (l) { l.quantidade++; if ((l.exemplos?.length ?? 0) < 3) l.exemplos!.push(exemplo(t)); continue; }
    const nomeIxc = e.planosIxc.get(id) ?? '';
    const dp = e.deParaPlanos?.get(id) ?? null;
    const sug = !dp && nomeIxc ? planoDoApp(nomeIxc, e.planosApp) : null;
    linhas.set(id, { id, nomeIxc, quantidade: 1, exemplo: descricaoTitulo(t, e.fornecedores).slice(0, 160), dePara: dp, sugestao: sug && classificacaoDeDespesa(sug.categoria) ? { classificacao: sug.categoria, planoContas: sug.nome } : null,
      exemplos: [exemplo(t)], sugestaoPares: sugestaoDosPares(paresPorPlano.get(id)) });
  }
  return { campo: CAMPOS_APAGAR.plano, nomesDisponiveis: e.planosIxc.size > 0, linhas: [...linhas.values()].sort((a, b) => b.quantidade - a.quantidade || a.id.localeCompare(b.id, 'pt-BR', { numeric: true })) };
}

/** Data da baixa (AAAA-MM-DD): o primeiro campo de data preenchido (CAMPOS_BAIXA.dataCandidatos). */
/** Candidato do extrato que nunca pode ser pagamento de título do IXC: tarifa bancária, transferência entre filiais ou
 *  REPASSES (classificação ou plano de contas). */
export function ehTarifaOuTransferencia(dados: Record<string, unknown> | null | undefined): boolean {
  const classificacao = normalizarTexto(dados?.classificacao);
  const plano = normalizarTexto(dados?.planoContas);
  return classificacao.startsWith('REPASSES') || /TARIFA|TRANSFER/.test(plano);
}

export function dataDaBaixa(b: Record<string, unknown>): string {
  for (const c of CAMPOS_BAIXA.dataCandidatos) { const d = dataIxc(b[c]); if (d) return d; }
  return '';
}
/** Campo de data usado pelas baixas (o primeiro candidato preenchido em alguma delas). */
export function campoDataDaBaixa(baixas: Record<string, unknown>[]): string | null {
  for (const c of CAMPOS_BAIXA.dataCandidatos) if ((baixas ?? []).some(b => dataIxc(b[c]))) return c;
  return null;
}
/** Recebimento em dinheiro = a conta de recebimento é do tipo caixa no cadastro "contas" (a mesma regra das despesas). */
export function baixaEmContaCaixa(b: Record<string, unknown>, contas: Map<string, { tipo: string }>): boolean {
  const conta = primeiro(b, CAMPOS_BAIXA.conta);
  return !!conta && (contas.get(conta)?.tipo ?? '').toUpperCase() === TIPO_CONTA_CAIXA;
}

/** Valor do recebimento. Com credito/debito: recebimento = credito (o debito é pagamento). Sem eles: o primeiro campo de
 *  valor preenchido (> 0). Nenhum preenchido: campo null ("campo de valor não identificado"), valor 0. */
/** Corte da leitura de recebimentos. Completa: 01/11/2026. Modo mês: 1º dia do mês corrente (dias 1 a 10: do mês anterior),
 *  sem o piso de 01/11/2026 (que vale só para a completa). */
export function inicioLeituraReceitas(modo: ModoLeitura, agora: string): string {
  if (modo === 'completa') return CORTE_IXC;
  const hoje = new Date(Date.parse(agora) - 3 * 3600_000).toISOString().slice(0, 10);
  const [a, m, dia] = hoje.split('-').map(Number) as [number, number, number];
  const [ano, mes] = dia <= 10 ? (m === 1 ? [a - 1, 12] : [a, m - 1]) : [a, m];
  return `${ano}-${String(mes).padStart(2, '0')}-01`;
}
/** Predicado de uma linha de recebimento para provar uma leitura reduzida: tipo D, desde o corte, e "Rec." no histórico
 *  (alvo 'rec') ou a conta caixa indicada (alvo = id da conta). */
export function predicadoReducaoReceitas(corte: string, alvo: 'tipo' | 'rec' | string): (b: Record<string, unknown>) => boolean {
  return b => {
    if (normalizarTexto(b[CAMPOS_BAIXA.tipo]).trim() !== normalizarTexto(TIPO_RECEBIMENTO_DINHEIRO)) return false;
    if ((dataDaBaixa(b) || '') < corte) return false;
    if (alvo === 'tipo') return true;
    return alvo === 'rec' ? normalizarTexto(b[CAMPOS_BAIXA.historico]).includes('REC.') : primeiro(b, CAMPOS_BAIXA.conta) === alvo;
  };
}
/** Prova de "mesmo resultado": a leitura reduzida só traz linhas do predicado e, na ordem do IXC, as mesmas primeiras
 *  linhas que a leitura sem redução. Se a primeira página sem redução já for a lista toda, a comparação é completa. */
export function mesmoResultadoReduzido(reduzida: Record<string, unknown>[], semReducao: Record<string, unknown>[], pred: (b: Record<string, unknown>) => boolean, rp: number): boolean {
  if (!reduzida.every(pred)) return false;
  const esperado = semReducao.filter(pred);
  const ids = (l: Record<string, unknown>[]) => l.map(b => texto(b[CAMPOS_BAIXA.id])).join('|');
  const completa = semReducao.length < rp;
  if (completa) return reduzida.length === Math.min(rp, esperado.length) && ids(reduzida) === ids(esperado.slice(0, reduzida.length));
  const n = Math.min(esperado.length, reduzida.length);
  return n > 0 && ids(reduzida.slice(0, n)) === ids(esperado.slice(0, n));
}

/** Valor do recebimento = valor líquido (tesouraria). Sem o líquido: crédito + acréscimo − desconto − descontos adicionais
 *  (origem "calculado"); sem crédito: o primeiro campo de valor preenchido (origem "bruto": valor líquido não disponível).
 *  Crédito 0 não é recebimento. Vazio em tudo: campo null ("campo de valor não identificado"). */
export type OrigemValor = 'liquido' | 'calculado' | 'bruto';
export function valorDaBaixa(b: Record<string, unknown>): { valor: number; campo: string | null; origem: OrigemValor | null } {
  if (b && texto(b[CAMPOS_BAIXA.liquido]) !== '' && !(texto(b.credito) !== '' && valorIxc(b.credito) <= 0)) {
    return { valor: cent2(valorIxc(b[CAMPOS_BAIXA.liquido])), campo: CAMPOS_BAIXA.liquido, origem: 'liquido' };
  }
  if (b && 'credito' in b && texto(b.credito) !== '') {
    const bruto = valorIxc(b.credito);
    if (bruto <= 0) return { valor: 0, campo: 'credito', origem: 'calculado' };
    const liquido = cent2(bruto + valorIxc(b[CAMPOS_BAIXA.acrescimo]) - valorIxc(b[CAMPOS_BAIXA.desconto]) - valorIxc(b[CAMPOS_BAIXA.descontoAdicional]));
    return { valor: liquido, campo: 'credito', origem: 'calculado' };
  }
  for (const c of CAMPOS_BAIXA.valorCandidatos) {
    if (!(b && c in b)) continue;
    const v = valorIxc(b[c]);
    if (v > 0) return { valor: v, campo: c, origem: 'bruto' };
  }
  return { valor: 0, campo: null, origem: null };
}
/** Partes do valor de uma linha: crédito (bruto), acréscimo, desconto (inclui os descontos adicionais) e o líquido. */
export function somasDaBaixa(b: Record<string, unknown>): { credito: number; acrescimo: number; desconto: number; liquido: number } {
  const { valor, origem } = valorDaBaixa(b);
  if (origem !== 'calculado' && origem !== 'liquido') return { credito: valor, acrescimo: 0, desconto: 0, liquido: valor };
  const credito = texto(b.credito) !== '' ? valorIxc(b.credito) : valor;
  return {
    credito: cent2(credito), acrescimo: cent2(valorIxc(b[CAMPOS_BAIXA.acrescimo])),
    desconto: cent2(valorIxc(b[CAMPOS_BAIXA.desconto]) + valorIxc(b[CAMPOS_BAIXA.descontoAdicional])), liquido: valor,
  };
}

/** Movimentação de pagamento (não é recebimento; a despesa já vem pelo fn_apagar): histórico "Pag.", id de conta a pagar
 *  preenchido, ou só débito (sem crédito). */
export function ehPagamentoDeBaixa(b: Record<string, unknown>): boolean {
  if (/^\s*PAG\b/i.test(texto(b[CAMPOS_BAIXA.historico]))) return true;
  const idPagar = primeiro(b, CAMPOS_BAIXA.idPagar);
  if (idPagar && idPagar !== '0') return true;
  const credito = 'credito' in b ? valorIxc(b.credito) : 0;
  const debito = 'debito' in b ? valorIxc(b.debito) : 0;
  return debito > 0 && credito === 0;
}

/** Mesma baixa em mais de uma linha: documento (ou id do título), data e valor. Conta uma vez. */
const chaveRecebimento = (b: Record<string, unknown>, valor: number) => `${primeiro(b, ['documento', 'id_receber']) || texto(b[CAMPOS_BAIXA.id])}|${dataDaBaixa(b)}|${valor.toFixed(2)}`;

/** Recebimento em dinheiro agrupado: as linhas do mesmo documento, na mesma data e na mesma conta caixa somam um recebimento.
 *  Só conta de recebimento do tipo caixa no cadastro (sem conta, conta 0 ou sem cadastro não são dinheiro); pagamentos e
 *  linhas com crédito 0 não viram recebimento. Nada é gravado aqui. */
export type GrupoRecebimento = { chave: string; documento: string; data: string; conta: string; filial: string; historico: string; valor: number; credito: number; acrescimo: number; desconto: number; linhas: Record<string, unknown>[] };
const cent2 = (v: number) => Math.round(v * 100) / 100;
const chaveDocumentoBaixa = (b: Record<string, unknown>) => primeiro(b, ['documento', 'id_receber']) || `id${texto(b[CAMPOS_BAIXA.id])}`;

/** Agrupa as linhas "dentro" por documento, data e conta. Soma o valor líquido (e crédito, acréscimo e desconto, para
 *  mostrar as colunas). Linha sem nenhum campo de valor vai para `indefinidas`; linha de fora com valor, para `fora`. */
function agruparValores(linhas: Record<string, unknown>[], dentro: (b: Record<string, unknown>) => boolean) {
  const grupos = new Map<string, GrupoRecebimento>();
  const fora: Record<string, unknown>[] = [];
  const indefinidas: Record<string, unknown>[] = [];
  for (const b of linhas) {
    const { valor, campo } = valorDaBaixa(b);
    if (!dentro(b)) { if (valor > 0) fora.push(b); continue; }
    if (campo === null) { indefinidas.push(b); continue; }
    if (valor <= 0) continue; // crédito 0: não é recebimento
    const documento = chaveDocumentoBaixa(b);
    const data = dataDaBaixa(b);
    const conta = primeiro(b, CAMPOS_BAIXA.conta);
    const chave = `${documento}|${data}|${conta}`;
    const partes = somasDaBaixa(b);
    const g = grupos.get(chave) ?? { chave, documento, data, conta, filial: texto(b[CAMPOS_BAIXA.filial]), historico: texto(b[CAMPOS_BAIXA.historico]), valor: 0, credito: 0, acrescimo: 0, desconto: 0, linhas: [] };
    g.valor = cent2(g.valor + valor);
    g.credito = cent2(g.credito + partes.credito);
    g.acrescimo = cent2(g.acrescimo + partes.acrescimo);
    g.desconto = cent2(g.desconto + partes.desconto);
    g.linhas.push(b);
    grupos.set(chave, g);
  }
  return { grupos: [...grupos.values()], fora, indefinidas };
}

/** Conta caixa (regra B): as linhas de caixa desde o corte, sem pagamentos. */
export function agruparRecebimentosCaixa(baixas: Record<string, unknown>[], contas: Map<string, ContaIxcCadastro> = new Map(), corte: string = CORTE_IXC) {
  const linhas = (baixas ?? []).filter(b => { const d = dataDaBaixa(b); return !!d && d >= corte; });
  const pagamentos = linhas.filter(ehPagamentoDeBaixa);
  const receitas = linhas.filter(b => !ehPagamentoDeBaixa(b));
  const r = agruparValores(receitas, b => baixaEmContaCaixa(b, contas));
  return { grupos: r.grupos, foraDeCaixa: r.fora, indefinidas: r.indefinidas, pagamentos, linhas };
}

/** Regra A (relatório da tesouraria, query-builder sobre fn_movim_finan): tipo_recebimento = D, histórico com "Rec." e
 *  sem nenhum termo da lista de exclusões (sem diferenciar maiúsculas e acentos). */
export function ehReceitaRelatorio(b: Record<string, unknown>, termos: string[]): boolean {
  if (!ehTipoRecDinheiro(b)) return false;
  const hist = normalizarTexto(b[CAMPOS_BAIXA.historico]);
  if (!hist.includes('REC.')) return false;
  return !termos.some(t => { const n = normalizarTexto(t).replace(/\s+/g, ' ').trim(); return !!n && hist.includes(n); });
}
const ehTipoRecDinheiro = (b: Record<string, unknown>) => normalizarTexto(b[CAMPOS_BAIXA.tipo]).trim() === normalizarTexto(TIPO_RECEBIMENTO_DINHEIRO);

const linhaComparacao = (b: Record<string, unknown>): LinhaComparacao => ({
  id: texto(b[CAMPOS_BAIXA.id]), data: dataDaBaixa(b), conta: primeiro(b, CAMPOS_BAIXA.conta), credito: texto(b.credito), historico: texto(b[CAMPOS_BAIXA.historico]), documento: chaveDocumentoBaixa(b),
});
const exemploComparacao = (grupos: GrupoRecebimento[]): LinhaComparacao[] => grupos.flatMap(g => g.linhas).slice(0, 10).map(linhaComparacao);

/** Compara as regras no período: A (relatório), B (conta caixa) e AB (caixa E relatório, linha a linha). Os grupos são
 *  por documento, data e conta; o valor é o líquido. */
export function compararRecebimentos(baixas: Record<string, unknown>[], contas: Map<string, ContaIxcCadastro>, termos: string[], periodo: { de: string; ate: string | null }) {
  const linhas = (baixas ?? []).filter(b => { const d = dataDaBaixa(b); return !!d && d >= periodo.de && (!periodo.ate || d <= periodo.ate); });
  const naoPag = linhas.filter(b => !ehPagamentoDeBaixa(b));
  const caixa = (b: Record<string, unknown>) => baixaEmContaCaixa(b, contas);
  const B = agruparValores(naoPag, caixa);
  const A = agruparValores(linhas, b => ehReceitaRelatorio(b, termos));
  const AB = agruparValores(naoPag, b => caixa(b) && ehReceitaRelatorio(b, termos));
  const chavesA = new Set(A.grupos.map(g => g.chave));
  const chavesB = new Map(B.grupos.map(g => [g.chave, g]));
  const soA = A.grupos.filter(g => !chavesB.has(g.chave));
  const soB = B.grupos.filter(g => !chavesA.has(g.chave));
  const valorDiferente = A.grupos.filter(g => chavesB.has(g.chave) && cent2(chavesB.get(g.chave)!.valor) !== cent2(g.valor)).length;
  const recDinheiro = (b: Record<string, unknown>) => ehTipoRecDinheiro(b) && normalizarTexto(b[CAMPOS_BAIXA.historico]).includes('REC.');
  const foraExcl = B.fora.filter(b => recDinheiro(b) && !ehReceitaRelatorio(b, termos));
  return {
    periodo, termos, A, B, AB, soA, soB, valorDiferente,
    foraDeCaixa: { linhas: B.fora.length, valor: cent2(B.fora.reduce((s, b) => s + valorDaBaixa(b).valor, 0)) },
    foraExcluidas: { linhas: foraExcl.length, valor: cent2(foraExcl.reduce((s, b) => s + valorDaBaixa(b).valor, 0)) },
  };
}
type Comparacao = ReturnType<typeof compararRecebimentos>;
/** Grupos que viram lançamento conforme a regra escolhida (padrão A e B). */
export function gruposParaRegra(cmp: Comparacao, regra: RegraReceita): GrupoRecebimento[] {
  return regra === 'A' ? cmp.A.grupos : regra === 'B' ? cmp.B.grupos : cmp.AB.grupos;
}
export function resumoComparacao(cmp: Comparacao, regra: RegraReceita, contas: Map<string, ContaIxcCadastro>): ComparacaoReceitas {
  const soma = (gs: GrupoRecebimento[]) => cent2(gs.reduce((s, g) => s + g.valor, 0));
  const somaCredito = (gs: GrupoRecebimento[]) => cent2(gs.reduce((s, g) => s + g.credito, 0));
  const agrupar = <K extends string>(gs: GrupoRecebimento[], chave: (g: GrupoRecebimento) => K) => {
    const m = new Map<K, { quantidade: number; valor: number; credito: number }>();
    for (const g of gs) { const k = chave(g); const x = m.get(k) ?? { quantidade: 0, valor: 0, credito: 0 }; x.quantidade++; x.valor = cent2(x.valor + g.valor); x.credito = cent2(x.credito + g.credito); m.set(k, x); }
    return m;
  };
  const porFilial = [...agrupar(cmp.A.grupos, g => g.filial || '(sem filial)')].map(([filial, x]) => ({ filial, ...x }))
    .sort((a, b) => b.quantidade - a.quantidade || a.filial.localeCompare(b.filial, 'pt-BR', { numeric: true }));
  const porConta = [...agrupar(cmp.B.grupos, g => g.conta || '(sem conta)')].map(([contaIxc, x]) => ({ contaIxc, nome: contas.get(contaIxc)?.nome ?? '', ...x }))
    .sort((a, b) => b.quantidade - a.quantidade || a.contaIxc.localeCompare(b.contaIxc, 'pt-BR', { numeric: true }));
  return {
    regra, periodo: cmp.periodo, termos: cmp.termos,
    A: { quantidade: cmp.A.grupos.length, total: soma(cmp.A.grupos), credito: somaCredito(cmp.A.grupos), porFilial },
    B: { quantidade: cmp.B.grupos.length, total: soma(cmp.B.grupos), credito: somaCredito(cmp.B.grupos), porConta },
    AB: { quantidade: cmp.AB.grupos.length, total: soma(cmp.AB.grupos), credito: somaCredito(cmp.AB.grupos) },
    soA: { quantidade: cmp.soA.length, total: soma(cmp.soA), exemplo: exemploComparacao(cmp.soA) },
    soB: { quantidade: cmp.soB.length, total: soma(cmp.soB), exemplo: exemploComparacao(cmp.soB) },
    valorDiferente: cmp.valorDiferente, foraDeCaixa: cmp.foraDeCaixa, foraExcluidas: cmp.foraExcluidas,
  };
}

const linhaExemploBaixa = (b: Record<string, unknown>): LinhaExemploBaixa => {
  const { valor, campo } = valorDaBaixa(b);
  const idPagar = primeiro(b, CAMPOS_BAIXA.idPagar);
  return { id: texto(b[CAMPOS_BAIXA.id]), data: dataDaBaixa(b), conta: primeiro(b, CAMPOS_BAIXA.conta), campoValor: campo ?? '(nenhum)', valor,
    ...('credito' in b ? { credito: texto(b.credito) } : {}), ...('debito' in b ? { debito: texto(b.debito) } : {}),
    historico: texto(b[CAMPOS_BAIXA.historico]), idReceber: texto(b.id_receber), idPagar: idPagar === '0' ? '' : idPagar, pagamento: ehPagamentoDeBaixa(b) };
};

/** Recebimentos do período em dinheiro (conta caixa), já agrupados: quantidade por tipo, totais por filial, conta e dia,
 *  linhas fora de caixa (ignoradas), pagamentos, campos de valor e estornos. `criarDinheiro`: quantos lançamentos a
 *  simulação cria agora (0 enquanto o vínculo não for concluído). */
export function recebimentosPorTipo(baixas: Record<string, unknown>[], criarDinheiro = 0, contas: Map<string, ContaIxcCadastro> = new Map(), filtroDataAtual: 'ixc' | 'app' = 'app', corte: string = CORTE_IXC): Omit<PlanoSincronizacao['recebimentos'], 'comparacao' | 'gravacao' | 'antesDoInicio' | 'inicios' | 'titulosAConferir'> {
  const { grupos, foraDeCaixa, indefinidas, pagamentos, linhas } = agruparRecebimentosCaixa(baixas, contas, corte);
  const valorTotal = cent2(grupos.reduce((s, g) => s + g.valor, 0));
  const tipos = new Map<string, number>(); const porContaMap = new Map<string, { quantidade: number; valor: number }>();
  const porFilialMap = new Map<string, { quantidade: number; valor: number }>(); const diaMap = new Map<string, { conta: string; data: string; quantidade: number; valor: number }>();
  for (const g of grupos) {
    const t = texto(g.linhas[0]![CAMPOS_BAIXA.tipo]).toUpperCase() || '(vazio)'; tipos.set(t, (tipos.get(t) ?? 0) + 1);
    const pc = porContaMap.get(g.conta) ?? { quantidade: 0, valor: 0 }; pc.quantidade++; pc.valor = cent2(pc.valor + g.valor); porContaMap.set(g.conta, pc);
    const f = g.filial || '(sem filial)';
    const pf = porFilialMap.get(f) ?? { quantidade: 0, valor: 0 }; pf.quantidade++; pf.valor = cent2(pf.valor + g.valor); porFilialMap.set(f, pf);
    const k = `${g.conta}|${g.data}`;
    const pd = diaMap.get(k) ?? { conta: g.conta, data: g.data, quantidade: 0, valor: 0 }; pd.quantidade++; pd.valor = cent2(pd.valor + g.valor); diaMap.set(k, pd);
  }
  const porTipo = [...tipos].map(([tipo, quantidade]) => ({ tipo, quantidade })).sort((a, b) => b.quantidade - a.quantidade || a.tipo.localeCompare(b.tipo));
  const porConta = [...porContaMap].map(([contaIxc, l]) => {
    const c = contas.get(contaIxc);
    return { contaIxc, nome: c?.nome ?? '', tipo: c?.tipo ?? '', caixa: true, quantidade: l.quantidade, valor: l.valor };
  }).sort((a, b) => b.quantidade - a.quantidade || a.contaIxc.localeCompare(b.contaIxc, 'pt-BR', { numeric: true }));
  const porFilial = [...porFilialMap].map(([filial, l]) => ({ filial, ...l })).sort((a, b) => b.quantidade - a.quantidade || a.filial.localeCompare(b.filial, 'pt-BR', { numeric: true }));
  const porCaixaDia = [...diaMap.values()].sort((a, b) => a.data.localeCompare(b.data) || a.conta.localeCompare(b.conta, 'pt-BR', { numeric: true }));
  // Campos de estorno: os que contêm estorn/cancel/status; contagem dos valores (vazio incluído).
  const chaves = new Set<string>();
  for (const b of linhas) for (const k of Object.keys(b)) if (CAMPOS_BAIXA.estornoCandidatos.test(k)) chaves.add(k);
  const estornos = [...chaves].sort().slice(0, 8).map(campo => {
    const cont = new Map<string, number>(); let comValor = 0;
    for (const b of linhas) { const v = texto(b[campo]) || '(vazio)'; if (v !== '(vazio)') comValor++; cont.set(v.slice(0, 40), (cont.get(v.slice(0, 40)) ?? 0) + 1); }
    return { campo, comValor, valores: [...cont].map(([valor, quantidade]) => ({ valor, quantidade })).sort((a, b) => b.quantidade - a.quantidade).slice(0, 5) };
  });
  // Campos com valor preenchido nas linhas lidas (sem texto livre: só a contagem).
  const todosCampos = [...new Set(linhas.flatMap(b => Object.keys(b)))].sort();
  const camposPreenchidos = todosCampos.map(campo => ({ campo, preenchidos: linhas.filter(b => texto(b[campo]) !== '').length, de: linhas.length }));
  // Campos de valor usados pelas linhas que viraram recebimento.
  const linhasEmCaixa = grupos.flatMap(g => g.linhas);
  const camposValorMap = new Map<string, number>();
  for (const b of linhasEmCaixa) { const { campo } = valorDaBaixa(b); if (campo) camposValorMap.set(campo, (camposValorMap.get(campo) ?? 0) + 1); }
  // Exemplo: um documento que aparece em mais de uma linha de caixa (ex.: 3 linhas de um mesmo recebimento).
  const contagemDocumento = new Map<string, number>();
  for (const b of linhasEmCaixa) { const d = chaveDocumentoBaixa(b); contagemDocumento.set(d, (contagemDocumento.get(d) ?? 0) + 1); }
  const [docMaisRepetido] = [...contagemDocumento].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const exemplo = docMaisRepetido ? {
    documento: docMaisRepetido[0],
    linhas: linhasEmCaixa.filter(b => chaveDocumentoBaixa(b) === docMaisRepetido[0]).map(linhaExemploBaixa),
  } : null;
  return {
    lidos: grupos.length, porTipo, emDinheiro: grupos.length, criarDinheiro,
    linhasLidas: linhas.length, pagamentosIgnorados: pagamentos.length, recebimentosUnicos: grupos.length, valorIndefinidos: indefinidas.length,
    camposValor: [...camposValorMap].map(([campo, quantidade]) => ({ campo, quantidade })),
    camposPreenchidos, exemplo,
    foraDeCaixa: { linhas: foraDeCaixa.length, valor: cent2(foraDeCaixa.reduce((s, b) => s + valorDaBaixa(b).valor, 0)), exemplo: foraDeCaixa.slice(0, 3).map(linhaExemploBaixa) },
    porCaixaDia,
    totalBaixas: grupos.length, valorTotal, emContaCaixa: grupos.length, porConta, porFilial, filtroData: filtroDataAtual,
    campoData: campoDataDaBaixa(baixas ?? []), estornos,
    somas: { credito: cent2(grupos.reduce((x, g) => x + g.credito, 0)), acrescimos: cent2(grupos.reduce((x, g) => x + g.acrescimo, 0)), descontos: cent2(grupos.reduce((x, g) => x + g.desconto, 0)), liquido: valorTotal },
    liquidoIndisponivel: linhasEmCaixa.filter(b => valorDaBaixa(b).origem === 'bruto').length,
  };
}

/** Títulos lidos do IXC por filial (id; ordem numérica) e por status (A, P, F, C primeiro), para conferir a leitura. */
export function estatisticasDosTitulos(titulos: Record<string, unknown>[]): PlanoSincronizacao['estatisticas'] {
  const filiais = new Map<string, number>(); const status: Record<string, number> = { A: 0, P: 0, F: 0, C: 0 };
  for (const t of titulos ?? []) {
    const f = texto(t[CAMPOS_APAGAR.filial]) || '(vazia)'; filiais.set(f, (filiais.get(f) ?? 0) + 1);
    const st = texto(t[CAMPOS_APAGAR.status]).toUpperCase() || '(vazio)'; status[st] = (status[st] ?? 0) + 1;
  }
  const porFilial = [...filiais].map(([filial, quantidade]) => ({ filial, quantidade })).sort((a, b) => a.filial.localeCompare(b.filial, 'pt-BR', { numeric: true }));
  return { titulosLidos: (titulos ?? []).length, porFilial, porStatus: status };
}

export type DecisaoDuplicidade = 'mesmo' | 'diferente';
function montarVinculo(titulos: { ixcId: string; venc: string; empresa: string | null; descricao: string; documento: string; valor: number; valorTotal?: number; fornecedor: string; filial: string; plano?: string }[], candidatos: RegistroApp[], pendencias: Pendencia[], duplicidades: Map<string, { appId: string; decisao: DecisaoDuplicidade }[]> = new Map()): Vinculo {
  const v: Vinculo = { pares: [], revisao: [], soNoIxc: [], soNoApp: [], soNoIxcPorMes: [] };
  const usados = new Map<string, number>(); // appId → quantos títulos o têm como par único
  const propostas: { item: ItemVinculo; cands: RegistroApp[]; parecidos: RegistroApp[]; escolhido: RegistroApp | null; automatico: boolean }[] = [];
  for (const t of titulos) {
    const detalhe: Detalhe = { fornecedor: t.fornecedor, valor: t.valor, vencimento: t.venc, filial: t.filial };
    if (!t.empresa) { pendencias.push({ recurso: RECURSO.apagar, ixcId: t.ixcId, descricao: t.descricao, motivo: `Filial ${t.filial || '(vazia)'} fora da lista do acesso (vínculo)`, detalhe }); continue; }
    const item: ItemVinculo = { ixcId: t.ixcId, descricao: t.descricao, valor: t.valor, vencimento: t.venc, empresa: t.empresa, documento: t.documento, fornecedor: t.fornecedor, filial: t.filial, ...(t.plano && t.plano !== '0' ? { plano: t.plano } : {}), ...(t.valorTotal ? { valorTotalPago: t.valorTotal } : {}) };
    const casaValor = (r: RegistroApp) => cent(r.dados.valor) === cent(t.valor) || (!!t.valorTotal && cent(r.dados.valor) === cent(t.valorTotal));
    const cands = candidatos.filter(r => mesmaEmpresa(String(r.dados.empresaNome ?? ''), t.empresa!) && casaValor(r) && String(r.dados.dataVencimento ?? '').slice(0, 10) === t.venc);
    const parecidos = cands.filter(r => descricaoParecida(String(r.dados.item ?? ''), `${t.descricao} ${t.documento}`));
    // Escolha: descrição idêntica a um só candidato, ou contrato/COD PAG/auto de infração + parcela de um só candidato;
    // senão, como antes, um só candidato com descrição parecida.
    const auto = cands.length > 1 || parecidos.length !== 1 ? escolhaAutomatica(t.descricao, t.documento, cands) : null;
    const escolhido = auto ?? (parecidos.length === 1 ? parecidos[0]! : null);
    if (escolhido) usados.set(escolhido.id, (usados.get(escolhido.id) ?? 0) + 1);
    propostas.push({ item, cands, parecidos, escolhido, automatico: !!auto });
  }
  const tocados = new Set<string>();
  const cand = (r: RegistroApp): CandidatoVinculo => ({ appId: r.id, versao: r.updated_at, descricao: String(r.dados.item ?? ''), vencimento: String(r.dados.dataVencimento ?? '').slice(0, 10), valor: Number(r.dados.valor) || 0 });
  let automaticos = 0;
  for (const { item, cands, parecidos, escolhido, automatico } of propostas) {
    for (const r of cands) tocados.add(r.id);
    // Par único: o escolhido não é o escolhido de outro título (senão continua ambíguo e vai para a revisão).
    if (escolhido && usados.get(escolhido.id) === 1) {
      if (automatico) automaticos++;
      // Casou pelo total pago (com juros/multa), e não pelo valor do título: mostra a diferença no par.
      const pelaTotal = !!item.valorTotalPago && cent(escolhido.dados.valor) === cent(item.valorTotalPago) && cent(escolhido.dados.valor) !== cent(item.valor);
      v.pares.push({ ...item, ...cand(escolhido), descricaoApp: String(escolhido.dados.item ?? ''), ...(pelaTotal ? { casouPeloTotal: true, jurosMultaIxc: Math.round((item.valorTotalPago! - item.valor) * 100) / 100 } : {}) });
      continue;
    }
    if (cands.length) { v.revisao.push({ ...item, candidatos: (parecidos.length ? parecidos : cands).map(cand) }); continue; }
    v.soNoIxc.push(item);
  }
  // Segunda busca: "Só no IXC" × "Só no app" da mesma empresa e mesmo valor ao centavo, com vencimento até 10 dias de
  // diferença ou descrição muito parecida no mesmo mês. Vai SEMPRE para a revisão manual (nunca vira par nem criação).
  const livres = candidatos.filter(r => !tocados.has(r.id));
  const restantes: ItemVinculo[] = [];
  for (const item of v.soNoIxc) {
    // Decisão gravada: "é o mesmo" leva só esse lançamento (fica na revisão, sem criar); "não é o mesmo" tira esses
    // lançamentos da busca, e o título é criado se não sobrar outro candidato.
    const dec = duplicidades.get(item.ixcId) ?? [];
    const mesmo = dec.find(d => d.decisao === 'mesmo');
    const naoSao = new Set(dec.filter(d => d.decisao === 'diferente').map(d => d.appId));
    const aprox = mesmo
      ? livres.filter(r => r.id === mesmo.appId && !tocados.has(r.id) && mesmaEmpresa(String(r.dados.empresaNome ?? ''), item.empresa))
      : livres.filter(r => !naoSao.has(r.id) && !tocados.has(r.id) && mesmaEmpresa(String(r.dados.empresaNome ?? ''), item.empresa) && (cent(r.dados.valor) === cent(item.valor) || (!!item.valorTotalPago && cent(r.dados.valor) === cent(item.valorTotalPago))) && (() => {
      const venc = String(r.dados.dataVencimento ?? '').slice(0, 10);
      return diasEntre(venc, item.vencimento) <= DIAS_TOLERANCIA_VENCIMENTO || (venc.slice(0, 7) === item.vencimento.slice(0, 7) && descricaoMuitoParecida(String(r.dados.item ?? ''), `${item.descricao} ${item.documento}`));
    })());
    if (mesmo && !aprox.length) { v.revisao.push({ ...item, candidatos: [], aproximado: true, decidido: 'mesmo' }); continue; } // decidido e indisponível: não cria
    if (!aprox.length) { restantes.push(item); continue; }
    for (const r of aprox) tocados.add(r.id);
    v.revisao.push({ ...item, candidatos: aprox.map(cand), aproximado: true, ...(mesmo ? { decidido: 'mesmo' as const } : {}) });
  }
  v.soNoIxc = restantes;
  for (const r of candidatos) if (!tocados.has(r.id)) v.soNoApp.push({ appId: r.id, descricao: String(r.dados.item ?? ''), valor: Number(r.dados.valor) || 0, vencimento: String(r.dados.dataVencimento ?? '').slice(0, 10), empresa: String(r.dados.empresaNome ?? ''), versao: r.updated_at });
  v.soNoIxcPorMes = porMesDeVencimento(v.soNoIxc);
  v.automaticos = automaticos;
  return v;
}

export const DIAS_TOLERANCIA_VENCIMENTO = 10;
/** Pagamento do IXC × lançamento do extrato: data até 5 dias de diferença. */
export const DIAS_TOLERANCIA_EXTRATO = 5;
/** Cópia criada pelo IXC, lida como registro do app (data de pagamento informada). */
export const copiaDoRegistro = (r: RegistroApp, data: string): CopiaCriadaIxc => {
  const banco = String(r.dados.banco ?? '');
  return { id: r.id, versao: r.updated_at, descricao: String(r.dados.item ?? ''), valor: Number(r.dados.valor) || 0, data, empresa: String(r.dados.empresaNome ?? ''), banco,
    dinheiro: banco === CONTA_DINHEIRO || String(r.dados.conciliadoCom ?? '').startsWith('MANUAL-CAIXA') || String(r.dados.conciliadoCom ?? '').startsWith('MANUAL-FICHA') };
};
/** Lançamento de extrato (saída) que pode ser o mesmo pagamento do IXC: mesma empresa, valor igual ao centavo (algum dos
 *  valores informados) e data de pagamento até 5 dias. A descrição não entra: serve só de desempate na revisão. */
export function casaExtratoPelaData(r: RegistroApp, t: { empresa: string; pagamento: string; valores: number[] }): boolean {
  if (sentidoDoLancamento(r.dados as any) !== 'saida') return false;
  if (!mesmaEmpresa(String(r.dados.empresaNome ?? ''), t.empresa)) return false;
  const data = String(r.dados.dataPagamento || r.dados.dataLancamento || '').slice(0, 10);
  return t.valores.some(v => cent(r.dados.valor) === cent(v)) && diasEntre(data, t.pagamento) <= DIAS_TOLERANCIA_EXTRATO;
}
/** Lançamentos do app que podem ser o mesmo título do IXC (vínculo concluído): mesma empresa, valor igual ao centavo
 *  (qualquer um dos valores informados), vencimento até 10 dias e descrição parecida (regra dos pares). */
export function suspeitosDeDuplicidade(cands: RegistroApp[], t: { empresa: string; venc: string; descricao: string; documento: string; valores: number[] }): RegistroApp[] {
  return cands.filter(r => mesmaEmpresa(String(r.dados.empresaNome ?? ''), t.empresa)
    && t.valores.some(v => cent(r.dados.valor) === cent(v))
    && diasEntre(String(r.dados.dataVencimento ?? '').slice(0, 10), t.venc) <= DIAS_TOLERANCIA_VENCIMENTO
    && descricaoParecida(String(r.dados.item ?? ''), `${t.descricao} ${t.documento}`));
}
/** Conciliado e pago no IXC: data de pagamento até 7 dias e valor até R$ 1,00 de diferença são informativos. */
export const DIAS_TOLERANCIA_PAGAMENTO = 7;
export const TOLERANCIA_VALOR_INFORMATIVO = 1;
/** Diferença em dias entre duas datas AAAA-MM-DD (data inválida: infinito). */
export function diasEntre(a: string, b: string): number {
  const ta = Date.parse(`${a}T00:00:00Z`); const tb = Date.parse(`${b}T00:00:00Z`);
  return Number.isFinite(ta) && Number.isFinite(tb) ? Math.abs(ta - tb) / 86_400_000 : Infinity;
}
/** Descrição muito parecida: pelo menos 2 palavras significativas em comum e elas cobrem 60% das palavras da descrição
 *  menor (ou as duas são a mesma palavra). */
export function descricaoMuitoParecida(a: string, b: string): boolean {
  const pa = palavras(a); const pb = palavras(b);
  if (!pa.size || !pb.size) return false;
  let comuns = 0; for (const w of pa) if (pb.has(w)) comuns++;
  const menor = Math.min(pa.size, pb.size);
  return (comuns >= 2 && comuns / menor >= 0.6) || (menor === 1 && comuns === 1);
}
/** Quantidade por mês de vencimento (AAAA-MM), em ordem. */
export function porMesDeVencimento(itens: { vencimento: string }[]): { mes: string; quantidade: number }[] {
  const m = new Map<string, number>();
  for (const i of itens) { const k = String(i.vencimento ?? '').slice(0, 7) || '(sem data)'; m.set(k, (m.get(k) ?? 0) + 1); }
  return [...m].map(([mes, quantidade]) => ({ mes, quantidade })).sort((a, b) => a.mes.localeCompare(b.mes));
}

/** Par manual do vínculo: título de "Só no IXC" ligado à mão a um lançamento de "Só no app" da MESMA empresa. */
export function parManualValido(v: Vinculo, ixcId: string, appId: string): ItemVinculo | null {
  const item = v.soNoIxc.find(x => x.ixcId === ixcId);
  const app = v.soNoApp.find(x => x.appId === appId);
  return item && app && mesmaEmpresa(app.empresa, item.empresa) ? item : null;
}
/** Lançamentos de "Só no app" que podem ser ligados à mão a um título (mesma empresa), filtrados pelo texto digitado
 *  (valor, vencimento dd/mm/aaaa ou aaaa-mm-dd, ou parte da descrição). */
export function candidatosManuais(v: Vinculo, item: { empresa: string }, filtro = ''): Vinculo['soNoApp'] {
  const f = normalizarTexto(filtro).trim();
  const br = (d: string) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
  return v.soNoApp.filter(a => mesmaEmpresa(a.empresa, item.empresa)).filter(a => {
    if (!f) return true;
    const valor = a.valor.toFixed(2); const valorBr = valor.replace('.', ',');
    return [normalizarTexto(a.descricao), a.vencimento, br(a.vencimento), valor, valorBr].some(c => c.includes(f) || c.includes(f.replace(/^R\$\s*/, '')));
  });
}

/** Assinatura do plano (tipo, id, versão e dados sem o horário da sincronização): a gravação só segue se a simulação
 *  refeita no servidor der a mesma assinatura (nada mudou no IXC nem no app desde a conferência). */
export function assinaturaDoPlano(ops: Operacao[]): string {
  const base = JSON.stringify(ops.map(o => [o.tipo, o.id, o.versao, { ...o.dados, ixc: { ...o.dados.ixc, sincronizadoEm: '' } }]).sort((a, b) => String(a[1]).localeCompare(String(b[1]))));
  let h = 5381;
  for (let i = 0; i < base.length; i++) h = ((h << 5) + h + base.charCodeAt(i)) | 0;
  return `${ops.length}-${(h >>> 0).toString(36)}`;
}

/** Dados do lançamento ao confirmar um par do vínculo: só o bloco ixc e a marca de alteração pela sincronização. */
export function dadosDoVinculo(dados: Record<string, any>, acesso: AcessoChave, item: { ixcId: string; documento: string; plano?: string }, agora: string): Record<string, any> {
  // Mantém o favorecido já gravado (a escolha salva do fornecedor depende dele).
  const favorecido = dados.ixc?.favorecido ? String(dados.ixc.favorecido) : undefined;
  return { ...dados, ixc: bloco(acesso, RECURSO.apagar, item.ixcId, item.documento, agora, item.plano, favorecido), alteradoPor: ALTERADO_POR_IXC };
}
