// Programação SISGP automática (Contas a Pagar). Roda no próprio endpoint (POST /api/sheets/programacao-sisgp-agendado),
// separado das Receitas e das Despesas, para caber no tempo de uma chamada do Worker. Lê a aba "Programação Sisgp" da
// planilha do mês e usa o MESMO planejador da tela (planejarProgramacaoSisgp) e o MESMO gravador (aplicarProgramacaoSisgp),
// sem revisão. Modos: desligada (não roda), simulação (roda tudo e só registra o que faria) e ligada.
// Histórico em duas etapas: o registro entra como "em_andamento" antes de processar e é atualizado no fim; se a chamada
// for cortada, o registro fica "em andamento" e, depois de 10 minutos, aparece como "interrompida" (não terminou).
// Por empresa: uma empresa por chamada (escopo), para caber no tempo quando a aba é grande.
import { competenciaDoMes, nomePlanilha, type ConfigExportacao, type MesRef, BANCO_DINHEIRO } from './exportacao-sheets';
import { lerCredencialGoogle, obterTokenGoogle, SEGREDO_GOOGLE } from './google-auth';
import { criarClienteGoogle } from './google-api';
import { mensagemSegura, JANELA_HISTORICO, ordenarHistorico } from './exportacao-sheets-run';
import { acharAbaPorNome, linhasDaAbaParaObjetos } from './receitas-sisgp-sync';
import { contasDoCadastroDb } from './conciliacao-automatica';
import { aplicarProgramacaoSisgp, carregarCatalogosSisgp, carregarDinheiroCompletoSisgp, carregarLancamentosDaProgramacao, carregarSaidasExtratoSisgp, mesclarLancamentosProgramacao, montarContextoSisgp } from './sisgp-gravacao';
import { carregarPlanos } from './despesas-sisgp-run';
import { lerModificacaoPlanilha, marcarMudancaPlanilha, type CamposPlanilhaSisgp } from './planilha-sisgp-parada';
import { INICIO_SISGP_PADRAO, lerLinhasSisgp, planejarProgramacaoSisgp, podeVerProgramacaoManual, type ItemSisgp, type Pendencia, type PlanoProgramacao } from './sisgp';

export const ABA_PROGRAMACAO_SISGP = 'Programação Sisgp';
export const TIPO_CONFIG_PROGRAMACAO_SISGP = 'programacao_sisgp_config';
export const TIPO_EXECUCAO_PROGRAMACAO_SISGP = 'programacao_sisgp_execucao';
export const MAX_ACOES_REGISTRO = 200;
/** Depois deste tempo, um registro "em andamento" é uma execução que não terminou (a chamada foi cortada). */
export const JANELA_PROGRAMACAO_INTERROMPIDA_MS = 10 * 60 * 1000;

export type ModoProgramacaoSisgp = 'desligada' | 'simulacao' | 'ligada';
export const MODOS_PROGRAMACAO_SISGP: readonly ModoProgramacaoSisgp[] = ['desligada', 'simulacao', 'ligada'];
/** Começa em simulação: nada é gravado até o administrador ligar. */
export const MODO_PROGRAMACAO_PADRAO: ModoProgramacaoSisgp = 'simulacao';

/** Uma ação prevista ou feita por esta rodada (para o histórico e a lista expansível). */
export type AcaoProgramacaoSisgp = {
  acao: 'criar' | 'atualizar' | 'cancelar' | 'vincular' | 'pagar' | 'corrigir_baixa' | 'desfazer_pagamento' | 'restaurar' | 'duplicado' | 'atualizar_descricao';
  id: string; empresa: string; numeroTitulo: string; fornecedor: string; valor: number | null; vencimento: string;
  /** Colunas extras do SISGP (quem lançou e o último movimento), quando existirem. */
  lancadoPor?: string; ultimoMovimentoPor?: string; ultimoMovimentoEm?: string;
  /** Atualizar de lançamento validado ou selecionado: o que mudou (valor, vencimento, descrição; antes e depois). */
  aposValidacao?: import('./sisgp-alteracoes').MudancaSisgpAposValidacao;
};
/** Configuração da programação: modo e o bloqueio da importação manual para analistas. */
export type ConfigProgramacaoSisgp = { modo: ModoProgramacaoSisgp; bloquearManualAnalistas: boolean };

export type StatusProgramacaoSisgp = 'ok' | 'parcial' | 'simulacao' | 'aviso' | 'erro' | 'desligada' | 'em_andamento' | 'interrompida';

export type ResultadoProgramacaoSisgp = {
  em: string; mes: string; planilha: string; modo: ModoProgramacaoSisgp;
  status: StatusProgramacaoSisgp;
  aviso: string | null; erro: string | null;
  /** Identificador da execução (liga o registro "em andamento" ao resultado final). */
  execucaoId: string | null;
  /** Empresa da rodada (uma por chamada) ou null para a aba toda. */
  empresa: string | null;
  /** Títulos da aba inteira (sem as linhas em branco) e os da empresa desta rodada. */
  lidas: number; lidasEmpresa: number;
  criar: number; atualizar: number; cancelar: number; vincular: number; semAlteracao: number;
  /** Ações novas: pagar (tesouraria), desfazer pagamento (baixa estornada), restaurar (cancelado que voltou) e duplicados. */
  pagar: number; corrigirBaixa: number; desfazerPagamento: number; restaurar: number; duplicados: number;
  antesDoInicio: number; naoReconhecidas: number;
  falhas: number;
  pendencias: Pendencia[]; totalPendencias: number; pendenciasPorMotivo: Record<string, number>;
  acoes: AcaoProgramacaoSisgp[]; totalAcoes: number;
  lote: string | null;
  /** Tempo de cada etapa, em milissegundos: ler a aba, carregar lançamentos, planejar e gravar. */
  tempos: Record<string, number>;
  /** Escopo da rodada (diária ou completa), títulos da aba inteira, gravações feitas e adiadas para a próxima rodada. */
  escopo: EscopoProgramacao; lidasDaAba?: number; gravacoes?: number; adiadas?: number;
} & CamposPlanilhaSisgp;

/** Modo da programação (catálogo; padrão: simulação). Valor desconhecido também cai na simulação. */
export async function carregarModoProgramacao(db: any): Promise<ModoProgramacaoSisgp> {
  return (await carregarConfigProgramacao(db)).modo;
}

/** Configuração completa (modo e bloqueio para analistas). Padrões: simulação e sem bloqueio. */
export async function carregarConfigProgramacao(db: any): Promise<ConfigProgramacaoSisgp> {
  const { data, error } = await db.from('catalogos').select('dados').eq('tipo', TIPO_CONFIG_PROGRAMACAO_SISGP).order('created_at', { ascending: false }).limit(1);
  if (error) throw new Error('Não foi possível ler a configuração da programação SISGP.');
  const d = (data ?? [])[0]?.dados ?? {};
  const modo = (MODOS_PROGRAMACAO_SISGP as readonly string[]).includes(d.modo) ? d.modo as ModoProgramacaoSisgp : MODO_PROGRAMACAO_PADRAO;
  return { modo, bloquearManualAnalistas: d.bloquearManualAnalistas === true };
}

export async function salvarConfigProgramacao(db: any, config: ConfigProgramacaoSisgp): Promise<ConfigProgramacaoSisgp> {
  if (!(MODOS_PROGRAMACAO_SISGP as readonly string[]).includes(config.modo)) throw new Error('Modo inválido.');
  const limpa = { modo: config.modo, bloquearManualAnalistas: config.bloquearManualAnalistas === true };
  const { error: erroApagar } = await db.from('catalogos').delete().eq('tipo', TIPO_CONFIG_PROGRAMACAO_SISGP);
  if (erroApagar) throw new Error('Não foi possível salvar a configuração da programação.');
  const { error } = await db.from('catalogos').insert({ tipo: TIPO_CONFIG_PROGRAMACAO_SISGP, posicao: 0, dados: limpa });
  if (error) throw new Error('Não foi possível salvar a configuração da programação.');
  return limpa;
}

export async function salvarModoProgramacao(db: any, modo: ModoProgramacaoSisgp): Promise<ModoProgramacaoSisgp> {
  const atual = await carregarConfigProgramacao(db);
  return (await salvarConfigProgramacao(db, { ...atual, modo })).modo;
}

export { podeVerProgramacaoManual };

/** Títulos lidos na última rodada que gravou ou simulou (aba inteira): base da trava "menos da metade". */
/** Escopos da rodada. Diária: títulos com vencimento até o último dia do mês seguinte (inclui os vencidos desde o início
 *  da programação). Completa: a aba inteira. Os títulos fora da rodada não contam como pendência nem como "sumiu". */
export const ESCOPOS_PROGRAMACAO = ['diario', 'completa'] as const;
export type EscopoProgramacao = (typeof ESCOPOS_PROGRAMACAO)[number];
export const ESCOPO_PADRAO_PROGRAMACAO: EscopoProgramacao = 'diario';
/** Máximo de gravações por rodada (cada escopo). O que passar fica para a próxima rodada e aparece como "adiadas". */
export const LIMITE_GRAVACOES_PROGRAMACAO: Record<EscopoProgramacao, number> = { diario: 300, completa: 2000 };
export const PAUSA_ENTRE_LOTES_PROGRAMACAO_MS = 150;

/** Último dia do mês seguinte ao mês atual (Brasília), AAAA-MM-DD. Ex.: 30/11/2026 → 31/12/2026. */
export function fimDoMesSeguinte(agora: Date): string {
  const b = new Date(agora.getTime() - 3 * 3600_000);
  return new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth() + 2, 0)).toISOString().slice(0, 10);
}

/** Linhas que entram na rodada do escopo. Diária: vencimento até o fim do mês seguinte; completa: todas. */
export function linhasDoEscopo<T extends { vencimento: string }>(linhas: readonly T[], escopo: EscopoProgramacao, agora: Date): T[] {
  if (escopo === 'completa') return [...linhas];
  const fim = fimDoMesSeguinte(agora);
  return linhas.filter(l => !!l.vencimento && l.vencimento <= fim);
}

/** Escopo gravado num registro do histórico. Registros antigos (sem escopo) leram a aba inteira: são "completa". */
export const escopoDoRegistro = (d: { escopo?: unknown } | null | undefined): EscopoProgramacao => (d?.escopo === 'diario' ? 'diario' : 'completa');

/** Títulos lidos na última rodada CONCLUÍDA do mesmo escopo (ok, parcial ou simulação, com leitura). Mais recente pela data. */
export function ultimaLeituraDoEscopo(historico: readonly { escopo?: unknown; status?: unknown; lidas?: unknown; em?: unknown }[], escopo: EscopoProgramacao): number {
  const boas = historico
    .filter(d => d && escopoDoRegistro(d) === escopo && (d.status === 'ok' || d.status === 'simulacao' || d.status === 'parcial') && Number(d.lidas) > 0)
    .sort((x, y) => String(y.em ?? '').localeCompare(String(x.em ?? '')));
  return boas.length ? Number(boas[0]!.lidas) : 0;
}

/** Trava: a rodada não processa quando a aba tem menos da metade dos títulos da última leitura do MESMO escopo. */
export const travaDaLeitura = (lidas: number, ultima: number): boolean => ultima > 0 && lidas < ultima / 2;

async function titulosDaUltimaLeitura(db: any, escopo: EscopoProgramacao): Promise<number> {
  const { data, error } = await db.from('catalogos').select('dados').eq('tipo', TIPO_EXECUCAO_PROGRAMACAO_SISGP).order('created_at', { ascending: false }).limit(60);
  if (error) throw new Error('Não foi possível ler o histórico da programação SISGP.');
  return ultimaLeituraDoEscopo(((data ?? []) as { dados: any }[]).map(r => r.dados ?? {}), escopo);
}

const acaoDe = (acao: AcaoProgramacaoSisgp['acao'], i: ItemSisgp): AcaoProgramacaoSisgp => ({
  acao, id: i.id, empresa: i.empresa, numeroTitulo: i.numeroTitulo, fornecedor: i.descricao, valor: i.valor ?? null, vencimento: i.vencimento,
  lancadoPor: i.sisgp.extras?.lancadoPor, ultimoMovimentoPor: i.sisgp.extras?.ultimoMovimentoPor, ultimoMovimentoEm: i.sisgp.extras?.ultimoMovimentoEm,
});
/** Ação de um lançamento já existente no app (cancelar, pagar, desfazer, restaurar): dados vêm do lançamento lido. */
const acaoDeExistente = (acao: AcaoProgramacaoSisgp['acao'], d: { id: string; numeroTitulo: string; dadosAtuais: Record<string, any>; valor?: number }): AcaoProgramacaoSisgp => {
  const x = d.dadosAtuais?.sisgp?.extras ?? {};
  return {
    acao, id: d.id, empresa: String(d.dadosAtuais?.empresaNome ?? ''), numeroTitulo: d.numeroTitulo, fornecedor: String(d.dadosAtuais?.item ?? ''),
    valor: d.valor ?? (Number(d.dadosAtuais?.valor ?? 0) || null), vencimento: String(d.dadosAtuais?.dataVencimento ?? ''),
    lancadoPor: x.lancadoPor, ultimoMovimentoPor: x.ultimoMovimentoPor, ultimoMovimentoEm: x.ultimoMovimentoEm,
  };
};

/** Lista das ações previstas no plano, com o mesmo texto que o histórico mostra (simulação e ligada). */
export function acoesDoPlano(plano: PlanoProgramacao): AcaoProgramacaoSisgp[] {
  return [
    ...plano.criar.map(i => acaoDe('criar', i)),
    ...plano.atualizar.map(a => ({ ...acaoDe('atualizar', a.item), ...(a.aposValidacao ? { aposValidacao: a.aposValidacao } : {}) })),
    ...plano.cancelar.map(c => ({ acao: 'cancelar' as const, id: c.id, empresa: String(c.dadosAtuais?.empresaNome ?? ''), numeroTitulo: c.numeroTitulo, fornecedor: String(c.dadosAtuais?.item ?? ''), valor: Number(c.dadosAtuais?.valor ?? 0) || null, vencimento: String(c.dadosAtuais?.dataVencimento ?? '') })),
    ...plano.pagosJaExistentes.map(v => acaoDe('vincular', v.item)),
    ...plano.pagar.map(g => acaoDeExistente('pagar', { id: g.id, numeroTitulo: g.numeroTitulo, dadosAtuais: g.dadosAtuais, valor: g.valorBaixa })),
    ...(plano.corrigirBaixa ?? []).map(g => acaoDeExistente('corrigir_baixa', { id: g.id, numeroTitulo: g.numeroTitulo, dadosAtuais: g.dadosAtuais, valor: g.valorBaixa })),
    ...(plano.atualizarDescricao ?? []).map(x => ({ ...acaoDeExistente('atualizar_descricao', { id: x.id, numeroTitulo: x.numeroTitulo, dadosAtuais: x.dadosAtuais }), fornecedor: x.descricao })),
    ...plano.desfazerPagamento.map(d => acaoDeExistente('desfazer_pagamento', { id: d.id, numeroTitulo: d.numeroTitulo, dadosAtuais: d.dadosAtuais })),
    ...plano.restaurar.map(x => acaoDeExistente('restaurar', { id: x.id, numeroTitulo: x.numeroTitulo, dadosAtuais: x.dadosAtuais })),
    ...plano.duplicados.map(d => ({ acao: 'duplicado' as const, id: d.idEncontrado, empresa: d.empresa, numeroTitulo: d.numeroTitulo, fornecedor: '', valor: d.valor, vencimento: d.vencimento })),
  ];
}

/** Importa a programação do mês (ou de uma empresa). Não lança erro: avisos e erros voltam no resultado. */
export async function importarProgramacaoSisgp(p: {
  db: any; env: Record<string, string | undefined>; fetchFn: typeof fetch; agora: Date; mes: MesRef; config: ConfigExportacao; modo: ModoProgramacaoSisgp;
  empresa?: string | null; execucaoId?: string | null; escopo?: EscopoProgramacao;
}): Promise<ResultadoProgramacaoSisgp> {
  const { db, env, fetchFn, agora, mes, config, modo } = p;
  const empresa = p.empresa ? p.empresa.toUpperCase() : null;
  const nome = nomePlanilha(config.nomeBase, mes, config.sufixo);
  const escopo: EscopoProgramacao = p.escopo ?? 'completa';
  const base: { em: string; mes: string; planilha: string; modo: ModoProgramacaoSisgp; execucaoId: string | null; empresa: string | null; escopo: EscopoProgramacao; planilhaModificadaEm?: string | null } =
    { em: agora.toISOString(), mes: competenciaDoMes(mes), planilha: nome, modo, execucaoId: p.execucaoId ?? null, empresa, escopo };
  const vazio = {
    lidas: 0, lidasEmpresa: 0, criar: 0, atualizar: 0, cancelar: 0, vincular: 0, semAlteracao: 0, pagar: 0, corrigirBaixa: 0, desfazerPagamento: 0, restaurar: 0, duplicados: 0, antesDoInicio: 0, naoReconhecidas: 0, falhas: 0,
    pendencias: [] as Pendencia[], totalPendencias: 0, pendenciasPorMotivo: {} as Record<string, number>, acoes: [] as AcaoProgramacaoSisgp[], totalAcoes: 0, lote: null, tempos: {} as Record<string, number>,
  };
  const erro = (mensagem: string): ResultadoProgramacaoSisgp => ({ ...base, ...vazio, status: 'erro', aviso: null, erro: mensagem });
  const aviso = (texto: string, lidas = 0): ResultadoProgramacaoSisgp => ({ ...base, ...vazio, lidas, status: 'aviso', aviso: texto, erro: null });

  if (modo === 'desligada') return { ...base, ...vazio, status: 'desligada', aviso: null, erro: null };

  const tempos: Record<string, number> = {};
  const medir = async <T,>(etapa: string, fn: () => Promise<T> | T): Promise<T> => {
    const t0 = Date.now();
    try { return await fn(); } finally { tempos[etapa] = Date.now() - t0; }
  };

  // Leitura da aba: os avisos de negócio (planilha ou aba ausente) voltam como resultado, com o texto próprio.
  const lido = await medir('lerAba', async (): Promise<{ valores: unknown[][]; modificadaEm: string | null } | { erro: string }> => {
    try {
      const cred = lerCredencialGoogle(env[SEGREDO_GOOGLE]);
      const g = criarClienteGoogle(await obterTokenGoogle(cred, fetchFn, agora.getTime()), fetchFn);
      const planilhaId = config.planilhaId || await g.acharPlanilha(nome);
      if (!planilhaId) return { erro: `A planilha "${nome}" não existe. Nada foi importado.` };
      const aba = acharAbaPorNome(await g.abas(planilhaId), ABA_PROGRAMACAO_SISGP);
      if (!aba) return { erro: `A aba "${ABA_PROGRAMACAO_SISGP}" não existe na planilha do mês. Nada foi importado.` };
      const valores = await g.lerAba(planilhaId, aba);
      // Data de modificação do arquivo no Drive (informativa; uma falha aqui não muda a importação).
      return { valores, modificadaEm: await lerModificacaoPlanilha(g, planilhaId) };
    } catch (e) {
      return { erro: mensagemSegura(e) };
    }
  });
  if ('erro' in lido) return erro(lido.erro);
  const valores = lido.valores;
  base.planilhaModificadaEm = lido.modificadaEm;

  try {
    // Mesma leitura da tela manual: a aba vira o formato do leitor (cabeçalhos + linhas como objetos).
    const objetos = linhasDaAbaParaObjetos(valores);
    const cabecalhos = valores.length ? (valores[0] ?? []).map(c => String(c ?? '').trim()) : [];
    const leitura = lerLinhasSisgp([{ nome: ABA_PROGRAMACAO_SISGP, cabecalhos, linhas: objetos }]);
    const todas = leitura.linhas.filter(l => l.status !== 'VAZIA');
    if (!todas.length) return aviso('Aba "Programação Sisgp" vazia ou sem o layout SISGP: nada foi processado.');
    // Escopo da rodada: a diária lê só o que vence até o fim do mês seguinte; o resto não conta como sumido.
    const doEscopo = linhasDoEscopo(todas, escopo, agora);
    const lidas = doEscopo.length;
    if (!lidas) return aviso(`Nenhum título com vencimento até ${fimDoMesSeguinte(agora)} na aba: rodada ${escopo === 'diario' ? 'diária' : 'completa'} sem o que processar.`);
    // Trava: compara com a última leitura do MESMO escopo (a diária tem menos títulos que a completa).
    const ultima = await titulosDaUltimaLeitura(db, escopo);
    if (travaDaLeitura(lidas, ultima)) {
      return aviso(`A aba tem ${lidas} título(s) no escopo ${escopo}, menos da metade dos ${ultima} da última leitura desse escopo: nada foi processado.`, lidas);
    }
    const linhas = empresa ? doEscopo.filter(l => l.empresa === empresa) : doEscopo;

    // Contexto no servidor: a mesma montagem da tela, com a carga só do necessário (títulos da aba em lotes).
    const ctxDados = await medir('carregar', async () => {
      const bancos = await contasDoCadastroDb(db);
      const planos = await carregarPlanos(db);
      const catalogos = await carregarCatalogosSisgp(db);
      const codigos = [...new Set(linhas.map(l => l.codigoFornecedor).filter(Boolean))];
      const hoje = agora.toISOString().slice(0, 10);
      const baixaInicio = `${hoje.slice(0, 8)}01`;
      const lancamentos = await carregarLancamentosDaProgramacao(linhas, codigos, db);
      const dinheiro = await carregarDinheiroCompletoSisgp(baixaInicio, hoje, [], db);
      const porId = new Map<string, Record<string, any>>();
      for (const m of mesclarLancamentosProgramacao(lancamentos, dinheiro)) porId.set(String(m.id), m);
      const saidas = await carregarSaidasExtratoSisgp(undefined, db);
      const ctx = montarContextoSisgp({ bancos: bancos as any, planos, catalogos, movimentos: [...porId.values()], inicio: INICIO_SISGP_PADRAO, pagosDinheiro: { inicio: baixaInicio, fim: hoje }, candidatosExtrato: saidas });
      return { ctx };
    });
    const plano = await medir('planejar', () => planejarProgramacaoSisgp(linhas, ctxDados.ctx));

    const acoes = acoesDoPlano(plano);
    const resumo = {
      ...base, lidas, lidasDaAba: todas.length, lidasEmpresa: linhas.length,
      criar: plano.criar.length, atualizar: plano.atualizar.length, cancelar: plano.cancelar.length, vincular: plano.pagosJaExistentes.length,
      pagar: plano.pagar.length, corrigirBaixa: plano.corrigirBaixa.length, desfazerPagamento: plano.desfazerPagamento.length, restaurar: plano.restaurar.length, duplicados: plano.duplicados.length,
      semAlteracao: plano.totais.semAlteracao, antesDoInicio: plano.antesDoInicio.qtd, naoReconhecidas: plano.naoReconhecidas.length, falhas: 0,
      pendencias: plano.pendencias.slice(0, MAX_ACOES_REGISTRO), totalPendencias: plano.pendencias.length,
      pendenciasPorMotivo: plano.pendencias.reduce<Record<string, number>>((m, x) => ({ ...m, [x.motivo]: (m[x.motivo] ?? 0) + 1 }), {}),
      acoes: acoes.slice(0, MAX_ACOES_REGISTRO), totalAcoes: acoes.length, aviso: null, erro: null,
    };

    if (modo === 'simulacao') return { ...resumo, status: 'simulacao', lote: null, tempos };

    const grav = await medir('gravar', () => aplicarProgramacaoSisgp(plano, agora.toISOString(), plano.pagosJaExistentes, db, {
      limite: LIMITE_GRAVACOES_PROGRAMACAO[escopo], pausaMs: PAUSA_ENTRE_LOTES_PROGRAMACAO_MS,
    }));
    const falhas = grav.falhas.length;
    return {
      ...resumo, falhas, lote: grav.criadas || grav.atualizadas || grav.canceladas || grav.vinculadas || grav.pagas || grav.baixasCorrigidas || grav.desfeitas || grav.restauradas ? grav.lote : null,
      status: falhas ? 'parcial' : 'ok', tempos, gravacoes: grav.gravacoes, adiadas: grav.adiadas,
    };
  } catch (e) {
    return erro(mensagemSegura(e));
  }
}

/** Gera um identificador da execução (UUID do runtime; se não houver, um aleatório de 16 bytes em hex). */
function novoIdExecucao(): string {
  const c = (globalThis as any).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return Array.from({ length: 16 }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0')).join('');
}

/** Executa e registra no histórico em duas etapas: "em_andamento" antes de processar; ao terminar, o MESMO registro recebe
 *  o resultado. Se a chamada for cortada, o registro fica "em andamento" e vira "interrompida" depois da janela. */
export async function executarProgramacaoSisgp(p: Parameters<typeof importarProgramacaoSisgp>[0]): Promise<ResultadoProgramacaoSisgp> {
  if (p.modo === 'desligada') return importarProgramacaoSisgp(p);
  const execucaoId = novoIdExecucao();
  const inicio = {
    em: p.agora.toISOString(), mes: competenciaDoMes(p.mes), planilha: nomePlanilha(p.config.nomeBase, p.mes, p.config.sufixo), modo: p.modo,
    execucaoId, empresa: p.empresa ? p.empresa.toUpperCase() : null, escopo: p.escopo ?? 'completa', status: 'em_andamento', lidas: 0,
  };
  const { error: erroInicio } = await p.db.from('catalogos').insert({ tipo: TIPO_EXECUCAO_PROGRAMACAO_SISGP, posicao: 0, dados: inicio });
  if (erroInicio) console.warn('[programacao-sisgp] não foi possível registrar o início da execução');
  let r: ResultadoProgramacaoSisgp;
  try {
    r = await importarProgramacaoSisgp({ ...p, execucaoId });
  } catch (e) {
    r = { ...inicio, aviso: null, erro: mensagemSegura(e), lidasEmpresa: 0, criar: 0, atualizar: 0, cancelar: 0, vincular: 0, semAlteracao: 0, pagar: 0, corrigirBaixa: 0, desfazerPagamento: 0, restaurar: 0, duplicados: 0, antesDoInicio: 0, naoReconhecidas: 0, falhas: 0, pendencias: [], totalPendencias: 0, pendenciasPorMotivo: {}, acoes: [], totalAcoes: 0, lote: null, tempos: {}, status: 'erro' } as ResultadoProgramacaoSisgp;
  }
  // Compara com a execução anterior do mesmo mês (outra rodada; só aviso, uma falha aqui não derruba a importação).
  r = await marcarMudancaPlanilha({ db: p.db, tipo: TIPO_EXECUCAO_PROGRAMACAO_SISGP, fonte: 'programacao', resultado: r, agora: p.agora });
  // Atualiza o MESMO registro (pela execução); se não existir (início não gravado), grava o resultado como novo.
  const { data, error } = await p.db.from('catalogos').update({ dados: r }).eq('dados->>execucaoId', execucaoId).select('id');
  if (error || !(data ?? []).length) {
    const { error: erroFim } = await p.db.from('catalogos').insert({ tipo: TIPO_EXECUCAO_PROGRAMACAO_SISGP, posicao: 0, dados: r });
    if (erroFim) console.warn('[programacao-sisgp] não foi possível registrar o fim da execução');
  }
  return r;
}

/** Histórico com o status real: "em andamento" além da janela vira "interrompida" (a chamada foi cortada). */
/** Registro do histórico com todos os campos que a tela lê. Um registro "em andamento" (ou de versão antiga) não tem
 *  as listas de ações e pendências: aqui viram listas vazias, para a tela nunca quebrar por falta de campo. */
export function normalizarHistoricoProgramacao(d: any): ResultadoProgramacaoSisgp {
  const x = d && typeof d === 'object' ? d : {};
  const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const lista = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  return {
    ...x,
    em: String(x.em ?? ''), mes: String(x.mes ?? ''), planilha: String(x.planilha ?? ''), modo: x.modo ?? 'simulacao',
    status: x.status ?? 'erro', aviso: x.aviso ?? null, erro: x.erro ?? null, execucaoId: x.execucaoId ?? null, empresa: x.empresa ?? null,
    escopo: x.escopo === 'diario' ? 'diario' : 'completa',
    lidas: num(x.lidas), lidasEmpresa: num(x.lidasEmpresa), lidasDaAba: num(x.lidasDaAba),
    criar: num(x.criar), atualizar: num(x.atualizar), cancelar: num(x.cancelar), vincular: num(x.vincular), semAlteracao: num(x.semAlteracao),
    pagar: num(x.pagar), corrigirBaixa: num(x.corrigirBaixa), desfazerPagamento: num(x.desfazerPagamento), restaurar: num(x.restaurar), duplicados: num(x.duplicados),
    antesDoInicio: num(x.antesDoInicio), naoReconhecidas: num(x.naoReconhecidas), falhas: num(x.falhas),
    pendencias: lista(x.pendencias), totalPendencias: num(x.totalPendencias), pendenciasPorMotivo: x.pendenciasPorMotivo && typeof x.pendenciasPorMotivo === 'object' ? x.pendenciasPorMotivo : {},
    acoes: lista(x.acoes), totalAcoes: num(x.totalAcoes), lote: x.lote ?? null, tempos: x.tempos && typeof x.tempos === 'object' ? x.tempos : {},
    gravacoes: num(x.gravacoes), adiadas: num(x.adiadas),
  } as ResultadoProgramacaoSisgp;
}

export async function listarProgramacaoSisgp(db: any, limite = 20, agora: Date = new Date()): Promise<ResultadoProgramacaoSisgp[]> {
  const { data, error } = await db.from('catalogos').select('dados').eq('tipo', TIPO_EXECUCAO_PROGRAMACAO_SISGP).order('created_at', { ascending: false }).limit(Math.max(limite, JANELA_HISTORICO));
  if (error) throw new Error('Não foi possível ler o histórico da programação SISGP.');
  const linhas = ((data ?? []) as { dados: any }[]).map(r => normalizarHistoricoProgramacao(r.dados)).map(d => ajustarInterrompidaProgramacao(d, agora));
  return ordenarHistorico(linhas, limite);
}

/** Execução "em andamento" há mais que a janela vira "interrompida" na leitura (não grava nada). */
export function ajustarInterrompidaProgramacao(d: ResultadoProgramacaoSisgp, agora: Date): ResultadoProgramacaoSisgp {
  if (d?.status !== 'em_andamento') return d;
  const idade = agora.getTime() - (Date.parse(String(d.em)) || 0);
  return idade > JANELA_PROGRAMACAO_INTERROMPIDA_MS
    ? { ...d, status: 'interrompida', aviso: 'Não terminou: a execução foi cortada antes de concluir (o tempo da chamada acabou).' }
    : d;
}
