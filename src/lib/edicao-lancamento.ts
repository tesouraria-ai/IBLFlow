// Edição de lançamento (diálogo "Editar lançamento"): formulário inicial e validações da gravação, as mesmas em Contas a
// Pagar e na Conciliação. Nada aqui grava: devolve as alterações (ou o erro) para a tela gravar.
import type { Movimento, PlanoContas } from './types';
import { competenciaDe, erroSentidoClassificacao, sentidoDoLancamento, sentidoInformado, sentidoNaEdicao } from './utils';
import { MSG_CONTA_OBRIGATORIA } from './pagamento';
import { empresaDaEdicao } from './opcoes-edicao';
import { normalizarCompetencia } from './competencia';
import { MSG_VALOR_INVALIDO, validarValor, valorDoTexto } from './valor-reais';
import { alteracaoDoVencimento } from './vencimento-edicao';
import { conferirFilialDaEdicao } from './cadastro-empresa-filial';
import { campoDescricaoResumo, campoResumoFechamento, entraResumoFechamento, erroFlagResumo } from './fechamento-resumo';
import { socioParaGravar } from './ficha-credito';
import { empresaFoiAlterada } from './mover-empresa';
import { erroPlanoNaEdicao, MSG_PLANO_DA_LISTA, planoDaLista } from './conciliacao-extrato';
import { camposTipoEscolhido, tipoDeDespesa, valorDoCampoTipo } from './tipo-despesa';

/** Valor digitado na edição: aceita "1234.56", "1234,56" e "1.234,56". Vazio ou inválido → null (mesma leitura do campo de reais). */
export function valorDaEdicao(texto: unknown): number | null {
  return valorDoTexto(texto);
}

/** Formulário inicial do diálogo de edição. `despesa`: Contas a Pagar mostra o "Tipo de despesa" (Não definido por padrão). */
export function formularioDeEdicao(m: any, empresaSelecionada: string, podeResumo: boolean, despesa = false): Record<string, any> {
  const empresa = empresaDaEdicao(m, empresaSelecionada);
  const competencia = competenciaDe(m);
  // Competência já diferente do mês do vencimento = escolhida à mão (o vencimento não a recalcula).
  const competenciaManual = !!competencia && competencia !== String(m?.dataVencimento ?? '').slice(0, 7);
  return {
    item: m?.item ?? '', classificacao: m?.classificacao ?? '', planoContas: m?.planoContas ?? '', formaPagamento: m?.formaPagamento ?? '', banco: m?.banco ?? '', socio: m?.socio ?? '',
    competencia, competenciaManual, dataVencimento: m?.dataVencimento ?? '', filial: m?.filial ?? '', empresa, valor: m?.valor == null ? '' : String(m.valor),
    ...(podeResumo ? { entraResumoFechamento: entraResumoFechamento(m), descricaoResumoFechamento: m?.descricaoResumoFechamento ?? '' } : {}),
    ...(despesa ? { tipoDespesa: tipoDeDespesa(m) ?? '' } : {}),
  };
}

export type ResultadoEdicao = { erro: string } | { erro?: undefined; alteracoes: Partial<Movimento>; empresa: string; mudouEmpresa: boolean };

/** Validações da gravação (as de Contas a Pagar): competência, valor, conta, vencimento, sentido, plano do catálogo,
 *  flag do resumo, filial do cadastro e sócio da Ficha Sócio. Devolve o primeiro erro ou as alterações a gravar. */
export function prepararEdicao(p: {
  form: Record<string, any>; original: Partial<Movimento> | undefined; planos: PlanoContas[];
  bancos: any[]; empresas: any[]; podeResumo: boolean; tiposReceita?: any;
  /** Quem grava e quando (para o tipo de despesa escolhido à mão). */
  quem?: string | null; agora?: string;
}): ResultadoEdicao {
  const { form, original } = p;
  const { empresa: _empresa, competenciaManual: _manual, dataVencimento, valor: valorDigitado, entraResumoFechamento: marcadoResumo, descricaoResumoFechamento: descricaoResumo, socio: socioEscolhido, tipoDespesa: tipoNaTela, ...campos } = form;
  const competencia = normalizarCompetencia(campos.competencia);
  if (!competencia) return { erro: 'Informe a competência.' };
  // Valor maior que zero, sem negativo. Um valor já gravado que não foi mexido (ex.: 0 de linha mesclada na conciliação) não trava a edição.
  const valor = valorDaEdicao(valorDigitado);
  const valorGravado = Number(original?.valor);
  const semMudanca = valor !== null && Number.isFinite(valorGravado) && Math.abs(valor - valorGravado) < 0.005;
  if (!semMudanca && validarValor(valorDigitado).erro) return { erro: MSG_VALOR_INVALIDO };
  if (valor === null) return { erro: MSG_VALOR_INVALIDO };
  if (original?.dataPagamento && original?.origem !== 'extrato' && !String(campos.banco ?? '').trim()) return { erro: MSG_CONTA_OBRIGATORIA };
  // Vencimento: editável se não estiver pago nem conciliado (manual ou importado); grava só dados.dataVencimento.
  const { erro: erroVencimento, campos: vencimento } = alteracaoDoVencimento(original as any, dataVencimento);
  if (erroVencimento) return { erro: erroVencimento };
  // Classificação alterada para o lado contrário ao sentido da linha: recusa. A gravada errada não trava (só avisa).
  const { bloqueio } = sentidoNaEdicao(original as any, campos);
  if (bloqueio) return { erro: bloqueio };
  // Plano alterado: precisa ser do catálogo e do sentido da linha (plano antigo não alterado não trava a edição).
  const erroPlano = erroPlanoNaEdicao(original, campos, p.planos);
  if (erroPlano) return { erro: erroPlano };
  const valorAntes = Number(original?.valor);
  const mudouValor = !Number.isFinite(valorAntes) || Math.abs(valor - valorAntes) >= 0.005;
  // "Entra no resumo do fechamento?": só admin/aprovador altera; num lançamento que já soma nas receitas/despesas, não salva.
  const mexeNaFlag = p.podeResumo && 'entraResumoFechamento' in form;
  const erroResumo = mexeNaFlag ? erroFlagResumo({ ...(original ?? {}), ...campos } as any, !!marcadoResumo, p.tiposReceita) : null;
  if (erroResumo) return { erro: erroResumo };
  // Filial SEMPRE do cadastro: fora do cadastro não salva; grava o nome exato do cadastro.
  const cadastroFilial = conferirFilialDaEdicao({ empresa: form.empresa, filial: campos.filial }, p.bancos as any, p.empresas as any);
  if (cadastroFilial.bloqueio) return { erro: cadastroFilial.bloqueio };
  if ('filial' in campos) (campos as any).filial = cadastroFilial.filial ?? '';
  // Tipo de despesa (só Contas a Pagar mostra o campo): grava só se mudou; "Não definido" não bloqueia nada.
  const tipoMudou = tipoNaTela !== undefined && valorDoCampoTipo(tipoNaTela) !== (tipoDeDespesa(original) ?? '');
  const tipo = tipoMudou ? camposTipoEscolhido(valorDoCampoTipo(tipoNaTela), p.quem ?? null, p.agora ?? new Date().toISOString()) : {};
  const alteracoes = {
    ...campos, competencia, ...vencimento, ...(mudouValor ? { valor } : {}), ...tipo,
    ...(mexeNaFlag ? { ...campoResumoFechamento(original as any, !!marcadoResumo), ...campoDescricaoResumo(original as any, descricaoResumo, !!marcadoResumo) } : {}),
  } as Partial<Movimento>;
  // Banco "Ficha Sócio" que gera crédito: exige o sócio.
  const ficha = socioParaGravar({ ...(original ?? {}), ...alteracoes } as any, socioEscolhido);
  if (ficha.erro) return { erro: ficha.erro };
  if (ficha.socio) (alteracoes as any).socio = ficha.socio;
  return { alteracoes, empresa: form.empresa, mudouEmpresa: empresaFoiAlterada(original as any, form.empresa) };
}

// ---------- Conciliação: classificação e plano de lançamento ou linha já conciliada ----------

export const AVISO_CONCILIADO_PLANO = 'Conciliado: trocar o plano não altera a conciliação';
export const MSG_CONCILIADO_SO_PLANO = 'Lançamento conciliado: aqui só a classificação e o plano podem ser alterados.';

/** Lançamento ou linha do extrato já conciliada (inclusive a linha do extrato vinculada a um lançamento). */
export const jaConciliado = (m: Partial<Movimento> | null | undefined) => !!m && (m.status === 'conciliado' || !!(m as any).vinculadoA || !!(m as any).conciliadoCom);

/** Troca só de classificação e plano (lançamento ou linha conciliada): devolve SÓ esses dois campos, com a validação de
 *  sentido e catálogo. Status, valor, conciliadoCom, vinculadoA e valorOriginal nunca entram. */
export function trocaDeClassificacaoPlano(original: Partial<Movimento>, novo: { classificacao: string; planoContas: string }, planos: PlanoContas[]): { erro: string } | { erro?: undefined; campos: Pick<Movimento, 'classificacao' | 'planoContas'> } {
  const campos = { classificacao: String(novo.classificacao ?? '').trim(), planoContas: String(novo.planoContas ?? '').trim() };
  if (!campos.classificacao || !campos.planoContas) return { erro: 'Escolha a classificação e o plano.' };
  // Sentido da linha: coluna ENTRADA/SAÍDA (extrato) ou, sem ela, o lado do lançamento como está gravado (receita/despesa).
  const sentido = sentidoInformado(original as any) ?? sentidoDoLancamento(original as any);
  const erroSentido = erroSentidoClassificacao(campos.classificacao, sentido);
  if (erroSentido) return { erro: erroSentido };
  // O par escolhido tem de ser do catálogo e do mesmo sentido.
  if (!planoDaLista(campos.planoContas, sentido, planos)) return { erro: MSG_PLANO_DA_LISTA };
  return { campos };
}
