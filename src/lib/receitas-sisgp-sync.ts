// Leitura da aba "Receitas Sisgp" da planilha do mês: triagem das linhas (o que é importado, o que é só contado e as
// pendências) e a análise de sincronismo com as receitas SISGP já importadas. Regras puras, sem rede e sem banco.
//
// Importa SÓ: Forma de Pagamento "Dinheiro Sistema" ou "Deposito Sistema", tipo C, sem sangria, sem status X/E, empresas
// do cadastro (OLIVEIRA/OUTROS com filial Castanhal → RA). Todo o resto é contado (motivo) ou fica como pendência.
//
// Sincronismo: nada é removido. Receita SISGP do mês que sumiu da aba, ou que passou a X/E (ou a ser ignorada), vira
// pendência para o analista decidir.
import { chaveNome, dataSisgp } from './sisgp';
import { empresaParaComparar, lerReceitasCaixa, PREFIXO_CONCILIADO_RECEITA, PREFIXO_ID_RECEITA, type LinhaReceitaCaixa } from './sisgp-receitas';

export const ABA_RECEITAS_SISGP = 'Receitas Sisgp';
/** Grupos do IXC (já vêm pelo caixa do IXC): só contados. ER DE ABREU é a mesma empresa que IBL NET. */
export const GRUPOS_IXC_ABA = ['IBL NET', 'ML NET', 'NET PARA', 'ER DE ABREU'] as const;
export const FORMAS_IMPORTADAS = ['DINHEIRO SISTEMA', 'DEPOSITO SISTEMA'] as const;
/** Fração mínima das linhas do mês já importadas que a aba precisa ter para o sincronismo rodar. */
export const FRACAO_MINIMA_ABA = 0.5;

export type MotivoIgnorado = 'tipo_nao_credito' | 'cancelado_estorno' | 'sangria' | 'outra_forma' | 'grupo_ixc';
export type MotivoPendencia = 'valor_zero' | 'data_invalida' | 'data_fora_do_mes' | 'empresa_nao_reconhecida';
/** Rótulos do relatório (pendências agrupadas por motivo). */
export const ROTULO_PENDENCIA: Record<Pendencia['tipo'], string> = {
  valor_zero: 'valor zero', data_invalida: 'data não reconhecida', data_fora_do_mes: 'data fora do mês', empresa_nao_reconhecida: 'empresa não reconhecida',
  sumiu_da_aba: 'sumiu da aba', virou_x_e: 'virou X/E', mudou_na_aba: 'mudou na aba',
};
export type Pendencia = {
  tipo: MotivoPendencia | 'sumiu_da_aba' | 'virou_x_e' | 'mudou_na_aba';
  id: string; empresa: string; valor: number | null; data: string; detalhe?: string;
};

/** Aba pelo nome, sem diferença de maiúsculas, acentos ou espaços. */
export function acharAbaPorNome(titulos: string[], alvo: string = ABA_RECEITAS_SISGP): string | null {
  const k = chaveNome(alvo);
  return titulos.find(t => chaveNome(t) === k) ?? null;
}

/** Linhas da aba (com o cabeçalho na primeira linha) como objetos; linhas em branco somem. Os valores ficam crus
 *  (número continua número, data de série continua número): quem interpreta é lerReceitasCaixa, com as mesmas funções
 *  da importação manual. */
export function linhasDaAbaParaObjetos(valores: unknown[][]): Record<string, unknown>[] {
  if (!valores.length) return [];
  const cabecalho = valores[0]!.map(c => String(c ?? '').trim());
  const vazio = (c: unknown) => c === undefined || c === null || String(c).trim() === '';
  return valores.slice(1)
    .filter(l => !l.every(vazio))
    .map(l => Object.fromEntries(cabecalho.map((h, i) => [h, l[i] ?? ''])));
}

/** Sangria: a coluna marca como verdadeira, ou o texto é de sangria/fechamento de caixa. */
export function ehSangria(l: LinhaReceitaCaixa): boolean {
  const coluna = chaveNome(l.sangria);
  if (['TRUE', 'VERDADEIRO', 'SIM', 'S', 'X', '1'].includes(coluna)) return true;
  const texto = chaveNome(l.historico);
  return texto.includes('SANGRIA DO OPERADOR') || texto.includes('FECHAMENTO DE CAIXA');
}

/** Motivo para só contar a linha (undefined = segue para a checagem de pendência e importação). */
export function motivoIgnorado(l: LinhaReceitaCaixa): MotivoIgnorado | undefined {
  if (chaveNome(l.tipoMovimento) !== 'C') return 'tipo_nao_credito';
  const st = chaveNome(l.status);
  if (st === 'X' || st === 'E') return 'cancelado_estorno';
  if (ehSangria(l)) return 'sangria';
  if (!(FORMAS_IMPORTADAS as readonly string[]).includes(chaveNome(l.formaPagamento))) return 'outra_forma';
  if ((GRUPOS_IXC_ABA as readonly string[]).includes(chaveNome(l.grupo))) return 'grupo_ixc';
  return undefined;
}

/** Motivo de pendência (a linha é de receita importável, mas não pode ser gravada). */
export function motivoPendencia(l: LinhaReceitaCaixa, mes: string): MotivoPendencia | undefined {
  if (l.valor === null || l.valor === 0) return 'valor_zero';
  if (!l.data) return 'data_invalida';
  if (l.data.slice(0, 7) !== mes) return 'data_fora_do_mes';
  // OLIVEIRA/OUTROS passam: a comparação com o caixa usa RA; sem casamento, o planejador as põe como pendência.
  if (!empresaParaComparar(l.grupo, l.filialMovimento)) return 'empresa_nao_reconhecida';
  return undefined;
}

export type Triagem = {
  /** Linhas prontas para a gravação (passam para a checagem de duplicidade do planejador). */
  aceitas: LinhaReceitaCaixa[];
  ignoradas: Record<MotivoIgnorado, number>;
  pendencias: Pendencia[];
  /** Por id da planilha: motivo de ignorar/pendência, ou null se a linha é importável. Para o sincronismo. */
  motivoPorId: Map<string, string | null>;
  /** Por id da planilha: status da linha (X, E, N…), para gravar X ou E no cancelamento. */
  statusPorId: Map<string, string>;
};

export function triarReceitasSisgp(linhas: LinhaReceitaCaixa[], mes: string): Triagem {
  const ignoradas: Record<MotivoIgnorado, number> = { tipo_nao_credito: 0, cancelado_estorno: 0, sangria: 0, outra_forma: 0, grupo_ixc: 0 };
  const aceitas: LinhaReceitaCaixa[] = [];
  const pendencias: Pendencia[] = [];
  const motivoPorId = new Map<string, string | null>();
  const statusPorId = new Map<string, string>();
  for (const l of linhas) {
    statusPorId.set(l.id, chaveNome(l.status));
    const ig = motivoIgnorado(l);
    if (ig) { ignoradas[ig]++; motivoPorId.set(l.id, ig); continue; }
    const pend = motivoPendencia(l, mes);
    if (pend) {
      pendencias.push({ tipo: pend, id: l.id, empresa: l.grupo, valor: l.valor, data: l.data });
      motivoPorId.set(l.id, pend);
      continue;
    }
    aceitas.push(l);
    motivoPorId.set(l.id, null);
  }
  return { aceitas, ignoradas, pendencias, motivoPorId, statusPorId };
}

/** Sincronismo: receitas SISGP do mês que sumiram da aba ou passaram a ser ignoradas/pendência. Nada é removido.
 *  X/E não entra aqui: é cancelado automaticamente (planejarCancelamentosSisgp). sumiram = saiu da aba. */
export function analisarSincronismo(sisgpDoMes: { id: string; empresa?: string; valor?: number | null; data?: string }[], motivoPorId: Map<string, string | null>): { pendencias: Pendencia[]; sumiram: number; mudaram: number } {
  const pendencias: Pendencia[] = [];
  let sumiram = 0, mudaram = 0;
  for (const r of sisgpDoMes) {
    const idPlanilha = r.id.startsWith(PREFIXO_ID_RECEITA) ? r.id.slice(PREFIXO_ID_RECEITA.length) : r.id;
    const base = { id: r.id, empresa: r.empresa ?? '', valor: r.valor ?? null, data: r.data ?? '' };
    if (!motivoPorId.has(idPlanilha)) { pendencias.push({ ...base, tipo: 'sumiu_da_aba' }); sumiram++; continue; }
    const motivo = motivoPorId.get(idPlanilha);
    if (!motivo) continue; // continua importável: nada a fazer
    // X/E: cancelamento automático (planejarCancelamentosSisgp); só a conciliada com banco vira pendência lá.
    if (motivo === 'cancelado_estorno') continue;
    pendencias.push({ ...base, tipo: 'mudou_na_aba', detalhe: motivo });
    mudaram++;
  }
  return { pendencias, sumiram, mudaram };
}

/** Contagem das pendências por motivo (o relatório mostra a contagem; a lista abre ao expandir). */
export function contarPendencias(pendencias: Pendencia[]): Partial<Record<Pendencia['tipo'], number>> {
  const r: Partial<Record<Pendencia['tipo'], number>> = {};
  for (const p of pendencias) r[p.tipo] = (r[p.tipo] ?? 0) + 1;
  return r;
}

/** Trava de segurança: leitura suspeita não grava nada. Dispara se mais de 20% das receitas SISGP já importadas do mês
 *  sumiram da aba, ou se mais de 20% das linhas Dinheiro/Depósito caem em data fora do mês (ou sem data legível). */
export const FRACAO_MAXIMA_SUSPEITA = 0.2;
export function avisoLeituraSuspeita(p: { sumiram: number; sisgpNoMes: number; dinheiroDeposito: number; datasForaOuInvalidas: number }): string | null {
  const alvo = 'leitura suspeita – conferir formato da aba';
  if (p.sisgpNoMes > 0 && p.sumiram > p.sisgpNoMes * FRACAO_MAXIMA_SUSPEITA)
    return `${alvo}: ${p.sumiram} de ${p.sisgpNoMes} receitas já importadas do mês sumiram da aba.`;
  if (p.dinheiroDeposito > 0 && p.datasForaOuInvalidas > p.dinheiroDeposito * FRACAO_MAXIMA_SUSPEITA)
    return `${alvo}: ${p.datasForaOuInvalidas} de ${p.dinheiroDeposito} linhas Dinheiro/Depósito com data fora do mês ou ilegível.`;
  return null;
}

/** Aviso que impede o sincronismo: aba vazia, ou com menos da fração mínima das receitas do mês já importadas. */
export function avisoDeSeguranca(linhasLidas: number, importadasNoMes: number): string | null {
  if (linhasLidas === 0) return 'Aba "Receitas Sisgp" vazia: nada foi processado.';
  if (importadasNoMes > 0 && linhasLidas < importadasNoMes * FRACAO_MINIMA_ABA) {
    return `A aba tem ${linhasLidas} linha(s), menos de ${Math.round(FRACAO_MINIMA_ABA * 100)}% das ${importadasNoMes} receitas já importadas deste mês: nada foi processado.`;
  }
  return null;
}

/** Lê as linhas da aba (objetos da planilha) para o formato de receitas do caixa. */
export function receitasDaAba(valores: unknown[][]): { linhas: LinhaReceitaCaixa[]; lidas: number } {
  const objetos = linhasDaAbaParaObjetos(valores);
  return { linhas: lerReceitasCaixa(objetos), lidas: objetos.length };
}

// ---------- Cancelamento e estorno (X/E) das receitas já importadas ----------
export const ABA_ESTORNOS_SISGP = 'Estornos Sisgp';
export const MOTIVO_CANCELAMENTO_SISGP = 'Cancelado/estornado no SISGP';
export const AVISO_CONCILIADA_CANCELADA = 'Receita conciliada com banco foi cancelada no SISGP: verificar';

export type EstornoSisgp = { dataEstorno: string; idEstorno: string; usuarioEstorno: string };
/** Dados gravados em dados.canceladoSisgp (a situação anterior volta quando a linha volta para N). */
export type CanceladoSisgp = {
  em: string; status: 'X' | 'E'; motivo: string; situacaoAnterior: string | null;
  dataEstorno?: string; idEstorno?: string; usuarioEstorno?: string;
};
export type ReceitaSisgpNoApp = { id: string; empresa: string; valor: number | null; data: string; versao: string; dados: Record<string, any> };
export type GravacaoCancelamento = { id: string; versao: string; dados: Record<string, any>; acao: 'cancelar' | 'restaurar' | 'estorno' };
export type ItemCanceladaSisgp = { id: string; empresa: string; filial: string; valor: number | null; data: string; status: 'X' | 'E'; dataEstorno: string };

const semAcento = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Aba "Estornos Sisgp" (situacao, id_cancelado, data_estorno, id_estorno, usuario_estorno) → por id da receita.
 *  Linha sem id_cancelado é ignorada; o mesmo id repetido vale a última linha. */
export function estornosDaAba(valores: unknown[][]): Map<string, EstornoSisgp> {
  const mapa = new Map<string, EstornoSisgp>();
  for (const l of linhasDaAbaParaObjetos(valores)) {
    const campo = (nome: string) => { const k = Object.keys(l).find(c => semAcento(c) === semAcento(nome)); return k ? l[k] : undefined; };
    const idCancelado = String(campo('id_cancelado') ?? '').trim();
    if (!idCancelado) continue;
    mapa.set(idCancelado, {
      dataEstorno: dataSisgp(campo('data_estorno')),
      idEstorno: String(campo('id_estorno') ?? '').trim(),
      usuarioEstorno: String(campo('usuario_estorno') ?? '').trim(),
    });
  }
  return mapa;
}

/** Conciliada com banco: status conciliado com vínculo que NÃO é o do caixa SISGP (extrato ou lançamento do banco). */
export function ehConciliadaComBanco(d: Record<string, any>): boolean {
  const vinculo = String(d.conciliadoCom ?? '').trim();
  return d.status === 'conciliado' && !!vinculo && !vinculo.startsWith(PREFIXO_CONCILIADO_RECEITA);
}

/** Texto do selo no tooltip da receita: "Estornada no SISGP em dd/mm" (data do estorno, ou a da importação). */
export function rotuloEstornoSisgp(c: Partial<CanceladoSisgp> | null | undefined): string | undefined {
  if (!c) return undefined;
  const iso = String(c.dataEstorno || c.em || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return undefined;
  return `Estornada no SISGP em ${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}

/** Planeja o cancelamento automático das receitas SISGP já importadas (não grava: a gravação é em sisgp-receitas-gravacao).
 *  - X/E na aba → situacaoPagamento 'cancelada' e canceladoSisgp (com a situação anterior). Nada é apagado.
 *  - conciliada com banco → não cancela: pendência "virou X/E" com o aviso para verificar.
 *  - voltou a N (importável) → volta a situação anterior e remove canceladoSisgp.
 *  - aba Estornos: data/id/usuário do estorno vão para canceladoSisgp quando o id_cancelado bate.
 *  Já cancelada e sem nada novo: nenhuma gravação (reimportar não muda nada). */
export function planejarCancelamentosSisgp(p: {
  sisgp: ReceitaSisgpNoApp[]; motivoPorId: Map<string, string | null>; statusPorId: Map<string, string>; estornos: Map<string, EstornoSisgp>; agora: string;
}): { gravar: GravacaoCancelamento[]; pendencias: Pendencia[]; canceladas: ItemCanceladaSisgp[]; restauradas: number } {
  const gravar: GravacaoCancelamento[] = [];
  const pendencias: Pendencia[] = [];
  const canceladas: ItemCanceladaSisgp[] = [];
  let restauradas = 0;
  const camposEstorno = (e?: EstornoSisgp) => (e ? { dataEstorno: e.dataEstorno, idEstorno: e.idEstorno, usuarioEstorno: e.usuarioEstorno } : {});
  for (const r of p.sisgp) {
    const idP = r.id.startsWith(PREFIXO_ID_RECEITA) ? r.id.slice(PREFIXO_ID_RECEITA.length) : r.id;
    const motivo = p.motivoPorId.get(idP);
    const est = p.estornos.get(idP);
    const cancelado = r.dados.canceladoSisgp as CanceladoSisgp | undefined;
    const base = { id: r.id, empresa: r.empresa, valor: r.valor, data: r.data };
    if (motivo === 'cancelado_estorno') {
      if (ehConciliadaComBanco(r.dados)) { pendencias.push({ ...base, tipo: 'virou_x_e', detalhe: AVISO_CONCILIADA_CANCELADA }); continue; }
      if (cancelado) {
        if (est && !cancelado.dataEstorno) gravar.push({ id: r.id, versao: r.versao, acao: 'estorno', dados: { ...r.dados, canceladoSisgp: { ...cancelado, ...camposEstorno(est) } } });
        continue;
      }
      const status: 'X' | 'E' = p.statusPorId.get(idP) === 'E' ? 'E' : 'X';
      const novo: CanceladoSisgp = { em: p.agora, status, motivo: MOTIVO_CANCELAMENTO_SISGP, situacaoAnterior: r.dados.situacaoPagamento ?? null, ...camposEstorno(est) };
      gravar.push({ id: r.id, versao: r.versao, acao: 'cancelar', dados: { ...r.dados, situacaoPagamento: 'cancelada', canceladoSisgp: novo } });
      canceladas.push({ id: r.id, empresa: r.empresa, filial: String(r.dados.filial ?? ''), valor: r.valor, data: r.data, status, dataEstorno: est?.dataEstorno ?? '' });
      continue;
    }
    if (cancelado && motivo === null) { // voltou a N: desfaz o cancelamento
      const dados: Record<string, any> = { ...r.dados };
      delete dados.canceladoSisgp;
      if (cancelado.situacaoAnterior === null || cancelado.situacaoAnterior === undefined) delete dados.situacaoPagamento;
      else dados.situacaoPagamento = cancelado.situacaoAnterior;
      gravar.push({ id: r.id, versao: r.versao, acao: 'restaurar', dados });
      restauradas++;
      continue;
    }
    if (cancelado && est && !cancelado.dataEstorno) gravar.push({ id: r.id, versao: r.versao, acao: 'estorno', dados: { ...r.dados, canceladoSisgp: { ...cancelado, ...camposEstorno(est) } } });
  }
  return { gravar, pendencias, canceladas, restauradas };
}
