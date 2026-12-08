// Importação de vários extratos de uma vez. Reaproveita a importação individual sem mudá-la:
//  - leitura: parsePdfFile / parseCsvText (mesmos formatos aceitos: PDF e CSV do Bradesco);
//  - conta/empresa/filial: a MESMA regra da individual (detectarConta + mapFiliais/EMPRESA_POR_CONTA, no parser); o
//    cadastro de contas só confere. Nunca grava empresa/filial diferente do que a individual gravaria para o arquivo;
//  - lançamentos: movimentosDoExtrato (classificação automática) e paraGravar, os mesmos da individual;
//  - duplicidade: paresNaImportacao (regra do Dcto. repetido = Dcto + valor + dia + sentido), contra o que já está
//    gravado E contra as linhas dos arquivos anteriores do mesmo lote;
//  - possível duplicidade (duplicidadesNaImportacao): mesma conta + dia + valor + sentido + histórico de uma linha de
//    outro lote, mesmo com Dcto. diferente; no lote não entra (importe o arquivo sozinho para escolher "importar mesmo assim");
//  - inclusão padrão da individual: "Novo" até a data de corte entra; "Conferir" e depois do corte ficam de fora (e
//    vão para o resumo, para importar o arquivo sozinho se quiser incluí-las).
// Destino igual ao da individual: lançamentos origem "extrato", status "pendente" (aguardam a Conciliação).
import { mapFiliais } from './classificador';
import { duplicidadesNaImportacao, lotesSobrepostos, paresNaImportacao, type LoteSobreposto } from './conciliacao-extrato';
import { aposOCorte, dataDeCorte } from './extrato-corte';
import { movimentosDoExtrato, type DestinoDoExtrato } from './extrato-importacao';
import type { ExtratoParseResult } from './extrato-parser';
import { chaveFilial } from './opcoes-edicao';
import { contaPertenceEmpresa, empresaCanonica, empresaLiberadaNoApp, erroSentidoClassificacao, mesmaEmpresa, numeroDaConta, sentidoDoLancamento, sentidoInformado } from './utils';
import type { ContaBancaria, Movimento } from './types';

export type SituacaoArquivo = 'pronto' | 'com_existentes' | 'conferir_conta' | 'sem_permissao' | 'erro_leitura' | 'conferir_classificacao' | 'leitura_incompleta';
export const ROTULO_SITUACAO: Record<SituacaoArquivo, string> = {
  pronto: 'Pronto', com_existentes: 'Pronto · com lançamentos já importados', conferir_conta: 'Conferir conta',
  sem_permissao: 'Sem permissão', erro_leitura: 'Erro de leitura', conferir_classificacao: 'Conferir classificação',
  leitura_incompleta: 'Leitura incompleta',
};
export const importavel = (s: SituacaoArquivo) => s === 'pronto' || s === 'com_existentes';

/** Conta do arquivo: o que a individual gravaria (destino) e a conferência com o cadastro. */
export type ContaDoArquivo = {
  situacao: 'ok' | 'conferir_conta' | 'sem_permissao';
  motivo?: string;
  /** O que será gravado (igual à individual). Ausente: falta escolher a conta. */
  destino?: DestinoDoExtrato;
  /** Conta do cadastro que confere com o arquivo. */
  cadastro?: ContaBancaria;
  /** Número lido do arquivo e se está no mapa da importação. */
  numeroLido?: string;
  noMapa: boolean;
  /** Contas permitidas que podem ser escolhidas à mão (vazio: só remover ou importar o arquivo sozinho). */
  opcoesManuais: ContaBancaria[];
};

const contasDeBanco = (bancos: ContaBancaria[]) => (bancos ?? []).filter(b => b && b.ativa !== false && b.tipo !== 'caixa' && b.tipo !== 'ficha');
const permitida = (b: ContaBancaria) => contaPertenceEmpresa(b);
/** Contas de banco ativas que o usuário pode usar (grupos liberados, inclusive liberações temporárias válidas). */
export const contasPermitidas = (bancos: ContaBancaria[]) => contasDeBanco(bancos).filter(permitida);
/** Número da conta sem zeros à esquerda (o parser normaliza 0014455-0 → 14455-0). */
const numeroNormalizado = (t?: string | null) => { const n = numeroDaConta(t); return n ? n.replace(/^0+(?=\d)/, '') : undefined; };

/** Destino que a importação individual grava quando a conta é escolhida à mão (o arquivo não trouxe conta). */
export const destinoDaContaEscolhida = (b: ContaBancaria): DestinoDoExtrato => ({ conta: b.nome, contaNumero: '', filial: b.filial ?? '', empresa: empresaCanonica(b.empresaNome ?? '') });
/** Destino gravado: a conta do mapa, com a empresa e a filial do cadastro (nunca o texto do mapa). */
const comCadastro = (d: DestinoDoExtrato, b: ContaBancaria): DestinoDoExtrato => ({ ...d, filial: String(b.filial ?? '').trim(), empresa: empresaCanonica(b.empresaNome ?? '') });

/**
 * Conta do arquivo pela regra da importação individual e conferência com o cadastro:
 *  - número lido e no mapa: grava o que o mapa diz (como a individual). Confere com o cadastro: sem conta cadastrada com
 *    esse número, empresa/filial do cadastro diferente do mapa ou conta cadastrada sem filial → "conferir conta";
 *    a escolha manual só aceita a conta cadastrada de mesmo número (a gravação continua a do mapa).
 *  - número lido fora do mapa: a individual gravaria "Conta N" / "Filial - Geral" → "conferir conta", sem escolha
 *    (importar o arquivo sozinho).
 *  - sem número: escolha manual entre as contas permitidas (como os campos manuais da individual).
 *  - empresa ou conta de grupo sem acesso para o usuário (liberações temporárias já aplicadas): "sem permissão".
 */
export function contaDoArquivo(res: Pick<ExtratoParseResult, 'conta' | 'contaNumero' | 'filial' | 'empresa'>, bancos: ContaBancaria[]): ContaDoArquivo {
  const contas = contasDeBanco(bancos);
  const numero = res.contaNumero || undefined;
  if (!numero) {
    return { situacao: 'conferir_conta', motivo: 'Conta não encontrada no arquivo: escolha a conta.', noMapa: false, opcoesManuais: contas.filter(permitida) };
  }
  const noMapa = Boolean((mapFiliais as Record<string, unknown>)[numero]);
  const mesmoNumero = contas.filter(b => numeroNormalizado(b.nome) === numeroNormalizado(numero));
  if (!noMapa) {
    return { situacao: 'conferir_conta', motivo: `Conta ${numero} fora do mapa da importação: importe este arquivo sozinho.`, numeroLido: numero, noMapa, opcoesManuais: [] };
  }
  const destino: DestinoDoExtrato = { conta: res.conta ?? '', contaNumero: numero, filial: res.filial ?? '', empresa: res.empresa ?? '' };
  // Permissão: a empresa que será gravada e a conta cadastrada (quando houver) precisam estar liberadas.
  if (!empresaLiberadaNoApp(destino.empresa) || (mesmoNumero.length > 0 && !mesmoNumero.some(permitida))) {
    return { situacao: 'sem_permissao', motivo: 'Conta de um grupo de empresas sem acesso para você.', destino, numeroLido: numero, noMapa, opcoesManuais: [] };
  }
  const opcoes = mesmoNumero.filter(permitida);
  if (!mesmoNumero.length) return { situacao: 'conferir_conta', motivo: `Conta ${numero} não está no cadastro de contas.`, destino, numeroLido: numero, noMapa, opcoesManuais: [] };
  if (opcoes.length > 1) return { situacao: 'conferir_conta', motivo: `Mais de uma conta cadastrada com o número ${numero}: escolha.`, destino, numeroLido: numero, noMapa, opcoesManuais: opcoes };
  const cadastro = opcoes[0]!;
  if (!String(cadastro.filial ?? '').trim()) return { situacao: 'conferir_conta', motivo: 'A conta do cadastro está sem filial.', destino, cadastro, numeroLido: numero, noMapa, opcoesManuais: opcoes };
  if (!mesmaEmpresa(cadastro.empresaNome, destino.empresa)) return { situacao: 'conferir_conta', motivo: `Empresa do cadastro (${cadastro.empresaNome ?? '—'}) diferente da identificada no arquivo (${destino.empresa || '—'}).`, destino, cadastro, numeroLido: numero, noMapa, opcoesManuais: opcoes };
  if (chaveFilial(cadastro.filial) !== chaveFilial(destino.filial)) return { situacao: 'conferir_conta', motivo: `Filial do cadastro (${cadastro.filial}) diferente da identificada no arquivo (${destino.filial || '—'}).`, destino, cadastro, numeroLido: numero, noMapa, opcoesManuais: opcoes };
  return { situacao: 'ok', destino: comCadastro(destino, cadastro), cadastro, numeroLido: numero, noMapa, opcoesManuais: opcoes };
}

/** Escolha manual: com número lido (no mapa) só confirma a conta de mesmo número e grava o do mapa; sem número, grava a
 *  conta escolhida. Devolve o destino, ou undefined se a escolha não for aceita. */
export function aplicarEscolha(c: ContaDoArquivo, escolhida: ContaBancaria | undefined): DestinoDoExtrato | undefined {
  if (!escolhida || !c.opcoesManuais.some(o => o.id === escolhida.id)) return undefined;
  if (c.numeroLido) return c.noMapa && c.destino && numeroNormalizado(escolhida.nome) === numeroNormalizado(c.numeroLido) ? comCadastro(c.destino, escolhida) : undefined;
  return destinoDaContaEscolhida(escolhida);
}

/** Período do arquivo (menor e maior data dos lançamentos). */
export function periodoDoArquivo(movs: Pick<Movimento, 'dataPagamento'>[]): { de?: string; ate?: string } {
  const datas = movs.map(m => String(m.dataPagamento ?? '').slice(0, 10)).filter(Boolean).sort();
  return { de: datas[0], ate: datas[datas.length - 1] };
}

export type LinhaResumo = { data: string; descricao: string; valor: number };
export type PreparoArquivo = {
  movimentos: Movimento[]; envio: Movimento[]; jaExistiam: number; conferir: Movimento[]; aposCorte: Movimento[];
  erroSentido: Movimento[]; ignoradosZerados: number; corte: string;
  /** Possível duplicidade (mesma chave em lote anterior da mesma conta): não entram no lote. */
  duplicidade: Movimento[];
  /** Outros lotes da mesma conta no período do arquivo (aviso). */
  sobrepostos: LoteSobreposto[];
};

/**
 * O que entra de um arquivo, com as regras padrão da individual. `existentes`: lançamentos já gravados na conta/período
 * mais as linhas que os arquivos anteriores do lote vão gravar (assim o mesmo lançamento em dois arquivos entra uma vez).
 */
export function prepararArquivo(rows: Record<string, any>[], destino: DestinoDoExtrato, existentes: Partial<Movimento>[], dataOperacao?: string): PreparoArquivo {
  const { movimentos, ignoradosZerados } = movimentosDoExtrato(rows, destino);
  const corte = dataDeCorte(dataOperacao);
  const pares = paresNaImportacao(movimentos as any[], existentes as any[]);
  const tipo = (m: Movimento) => pares.get(String(m.id))?.tipo;
  const bloqueadas = movimentos.filter(m => tipo(m) && tipo(m) !== 'conferir');
  const dups = duplicidadesNaImportacao(movimentos as any[], existentes as any[], pares);
  const duplicidade = movimentos.filter(m => dups.has(String(m.id)));
  const conferir = movimentos.filter(m => tipo(m) === 'conferir' && !dups.has(String(m.id)));
  const novos = movimentos.filter(m => !tipo(m) && !dups.has(String(m.id)));
  const aposCorte = novos.filter(m => aposOCorte(m.dataPagamento, corte));
  const envio = novos.filter(m => !aposOCorte(m.dataPagamento, corte));
  const erroSentido = envio.filter(m => erroSentidoClassificacao(m.classificacao, sentidoInformado(m)));
  return { movimentos, envio, jaExistiam: bloqueadas.length, conferir, aposCorte, erroSentido, ignoradosZerados, corte, duplicidade, sobrepostos: lotesSobrepostos(movimentos as any[], existentes as any[], pares, dups) };
}

export const situacaoDoPreparo = (p: PreparoArquivo): SituacaoArquivo =>
  p.erroSentido.length ? 'conferir_classificacao' : p.jaExistiam || p.duplicidade.length ? 'com_existentes' : 'pronto';

/** Linhas do resumo (data, descrição, valor), na ordem das datas. */
export const linhasDoResumo = (movs: Movimento[]): LinhaResumo[] => movs
  .map(m => ({ data: String(m.dataPagamento ?? '').slice(0, 10), descricao: String(m.item ?? ''), valor: Number(m.valor) || 0 }))
  .sort((a, b) => a.data.localeCompare(b.data));

/** Correção de descrição na reimportação: o lançamento que já existe (mesmo DCTO, sentido e valor) ganha o texto que a
 *  importação atual daria ao item. Só o texto muda; classificação, conciliação e plano não. Ambíguo (mais de um
 *  candidato com o mesmo DCTO, sentido e valor): não corrige. */
export type CorrecaoDescricao = { id: string; dcto: string; atual: string; nova: string };
export function correcoesDeDescricao(rows: Record<string, any>[], destino: DestinoDoExtrato, existentes: Partial<Movimento>[]): CorrecaoDescricao[] {
  const { movimentos } = movimentosDoExtrato(rows, destino);
  const porDcto = new Map<string, Partial<Movimento>[]>();
  for (const e of existentes) {
    const d = String((e as any).documentoBanco?.documento ?? '');
    if (d) porDcto.set(d, [...(porDcto.get(d) ?? []), e]);
  }
  const out: CorrecaoDescricao[] = [];
  for (const m of movimentos as any[]) {
    const dcto = String(m.documentoBanco?.documento ?? '');
    const candidatos = (porDcto.get(dcto) ?? []).filter(e => Math.abs(Number(e.valor) || 0) === Math.abs(Number(m.valor) || 0) && sentidoDoLancamento(e as any) === sentidoDoLancamento(m));
    if (candidatos.length !== 1) continue;
    const atual = String(candidatos[0]!.item ?? '');
    const nova = String(m.item ?? '');
    if (nova && nova !== atual) out.push({ id: String(candidatos[0]!.id), dcto, atual, nova });
  }
  return out;
}
