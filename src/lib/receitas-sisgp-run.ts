// Importação das receitas SISGP da aba "Receitas Sisgp" (planilha do mês, mesma conta de serviço da exportação). Usa a
// mesma lógica da importação "Receitas (caixa)": id sisgp-rec-<id>, já conciliado com o caixa e a checagem "já existe".
// Não apaga nada. Receita já importada que vira X/E é cancelada (situação "cancelada", com canceladoSisgp), exceto a
// conciliada com banco, que vira pendência. Quando a linha volta a N, o cancelamento é desfeito. Sem a aba do mês, ou com a
// aba vazia ou pequena demais, nada é gravado e o aviso vai para o histórico.
import { competenciaDoMes, nomePlanilha, type ConfigExportacao, type MesRef, BANCO_DEPOSITO, BANCO_DINHEIRO } from './exportacao-sheets';
import { lerCredencialGoogle, obterTokenGoogle, SEGREDO_GOOGLE } from './google-auth';
import { criarClienteGoogle } from './google-api';
import { paginar, mensagemSegura, JANELA_HISTORICO, ordenarHistorico } from './exportacao-sheets-run';
import { ABA_ESTORNOS_SISGP, acharAbaPorNome, analisarSincronismo, ABA_RECEITAS_SISGP, avisoDeSeguranca, avisoLeituraSuspeita, contarPendencias, estornosDaAba, FORMAS_IMPORTADAS, type ItemCanceladaSisgp, motivoPendencia, planejarCancelamentosSisgp, receitasDaAba, type ReceitaSisgpNoApp, triarReceitasSisgp, type Pendencia } from './receitas-sisgp-sync';
import { chaveNome } from './sisgp';
import { aplicarCancelamentosReceitasSisgp, aplicarReceitasCaixa } from './sisgp-receitas-gravacao';
import { montarContextoSisgp } from './sisgp-gravacao';
import { planejarReceitasCaixa, PREFIXO_ID_RECEITA, type ExistenteReceita } from './sisgp-receitas';
import { contasDoCadastroDb } from './conciliacao-automatica';
import { lerModificacaoPlanilha, marcarMudancaPlanilha, type CamposPlanilhaSisgp } from './planilha-sisgp-parada';

export const TIPO_EXECUCAO_RECEITAS_SISGP = 'receitas_sisgp_execucao';
export const HISTORICO_RECEITAS_SISGP = 20;
export const MAX_PENDENCIAS_REGISTRO = 200;

export type ResultadoReceitasSisgp = {
  em: string; mes: string; planilha: string; status: 'ok' | 'parcial' | 'aviso' | 'erro';
  aviso: string | null; erro: string | null;
  lidas: number; criadas: number; jaExistentes: number;
  /** Receitas SISGP do mês que sumiram da aba (nada é removido: viram pendência). */
  sumiram: number;
  /** Receitas que continuam na aba, mas viraram X/E ignoradas ou pendência. */
  mudaram: number;
  falhas: number;
  ignoradas: Record<string, number>; pendencias: Pendencia[]; totalPendencias: number;
  pendenciasPorMotivo: Partial<Record<Pendencia['tipo'], number>>; lote: string | null;
  /** Receitas já importadas que foram canceladas nesta importação (X/E). A lista vai até MAX_PENDENCIAS_REGISTRO. */
  canceladasSisgp: number; canceladas: ItemCanceladaSisgp[];
  /** Receitas que voltaram para N e tiveram o cancelamento desfeito. */
  restauradas: number;
} & CamposPlanilhaSisgp;

/** Receitas do caixa (Dinheiro e Depósitos Sistema) do mês no banco, para a checagem "já existe" e o sincronismo. */
export async function carregarReceitasDoMes(db: any, mes: MesRef): Promise<{ existentes: ExistenteReceita[]; sisgp: ReceitaSisgpNoApp[] }> {
  const comp = competenciaDoMes(mes);
  const linhas = await paginar(() => db.from('movimentos').select('id, updated_at, dados')
    .eq('dados->>classificacao', 'RECEITAS')
    .in('dados->>banco', [BANCO_DINHEIRO, BANCO_DEPOSITO])
    .gte('dados->>dataPagamento', `${comp}-01`).lte('dados->>dataPagamento', `${comp}-31~`));
  const existentes = linhas.map(r => {
    const d = (r.dados ?? {}) as Record<string, any>;
    return { id: String(r.id), banco: String(d.banco ?? ''), empresaNome: String(d.empresaNome ?? ''), dataPagamento: String(d.dataPagamento ?? '').slice(0, 10), valor: Number(d.valor ?? 0) };
  });
  // Versão (updated_at) e dados completos: o cancelamento grava o lançamento inteiro, conferindo a versão lida.
  const sisgp: ReceitaSisgpNoApp[] = linhas.filter(r => String(r.id).startsWith(PREFIXO_ID_RECEITA)).map(r => {
    const d = (r.dados ?? {}) as Record<string, any>;
    return { id: String(r.id), empresa: String(d.empresaNome ?? ''), valor: Number(d.valor ?? 0), data: String(d.dataPagamento ?? '').slice(0, 10), versao: String(r.updated_at ?? ''), dados: d };
  });
  return { existentes, sisgp };
}

/** Importa as receitas da aba do mês. Nada é apagado; avisos e erros voltam no resultado (e vão para o histórico). */
export async function importarReceitasSisgp(p: {
  db: any; env: Record<string, string | undefined>; fetchFn: typeof fetch; agora: Date; mes: MesRef; config: ConfigExportacao;
}): Promise<ResultadoReceitasSisgp> {
  const { db, env, fetchFn, agora, mes, config } = p;
  const nome = nomePlanilha(config.nomeBase, mes, config.sufixo);
  const base = { em: agora.toISOString(), mes: competenciaDoMes(mes), planilha: nome };
  const vazio = {
    lidas: 0, criadas: 0, jaExistentes: 0, sumiram: 0, mudaram: 0, falhas: 0, ignoradas: {}, pendencias: [], totalPendencias: 0, pendenciasPorMotivo: {}, lote: null, aviso: null,
    canceladasSisgp: 0, canceladas: [], restauradas: 0,
  };
  const erro = (mensagem: string): ResultadoReceitasSisgp => ({ ...base, ...vazio, status: 'erro', erro: mensagem });

  let g: ReturnType<typeof criarClienteGoogle>;
  let planilhaId: string | null;
  let aba: string | null;
  let valores: unknown[][];
  // Aba "Estornos Sisgp": opcional. Sem ela, a importação segue sem os dados de estorno.
  let valoresEstornos: unknown[][] = [];
  // Data de modificação do arquivo no Drive (informativa; uma falha aqui não muda a importação).
  let planilhaModificadaEm: string | null = null;
  try {
    const cred = lerCredencialGoogle(env[SEGREDO_GOOGLE]);
    g = criarClienteGoogle(await obterTokenGoogle(cred, fetchFn, agora.getTime()), fetchFn);
    planilhaId = config.planilhaId || await g.acharPlanilha(nome);
    if (!planilhaId) return erro(`A planilha "${nome}" não existe. Nada foi importado.`);
    const titulos = await g.abas(planilhaId);
    aba = acharAbaPorNome(titulos);
    if (!aba) return erro(`A aba "${ABA_RECEITAS_SISGP}" não existe na planilha do mês. Nada foi importado.`);
    valores = await g.lerAba(planilhaId, aba);
    const abaEstornos = acharAbaPorNome(titulos, ABA_ESTORNOS_SISGP);
    if (abaEstornos) valoresEstornos = await g.lerAba(planilhaId, abaEstornos);
    planilhaModificadaEm = await lerModificacaoPlanilha(g, planilhaId);
  } catch (e) {
    return erro(mensagemSegura(e));
  }
  const comDrive = (r: ResultadoReceitasSisgp): ResultadoReceitasSisgp => ({ ...r, planilhaModificadaEm });

  try {
    const { linhas, lidas } = receitasDaAba(valores);
    const { existentes, sisgp } = await carregarReceitasDoMes(db, mes);
    const aviso = avisoDeSeguranca(lidas, sisgp.length);
    if (aviso) return comDrive({ ...base, ...vazio, lidas, status: 'aviso', aviso, erro: null });

    const bancos = await contasDoCadastroDb(db);
    const filiais = montarContextoSisgp({ bancos: bancos as any, planos: [], catalogos: { contaPrincipal: {}, deParaNatureza: {}, escolhas: {}, escolhasBanco: {} }, movimentos: [], inicio: '' }).filiais;

    // Tudo abaixo é cálculo: a trava de segurança decide ANTES de qualquer gravação.
    const triagem = triarReceitasSisgp(linhas, base.mes);
    const plano = planejarReceitasCaixa(triagem.aceitas, { filiais, existentes });
    const analise = analisarSincronismo(sisgp.map(s => ({ id: s.id, empresa: s.empresa, valor: s.valor, data: s.data })), triagem.motivoPorId);
    const cancel = planejarCancelamentosSisgp({
      sisgp, motivoPorId: triagem.motivoPorId, statusPorId: triagem.statusPorId, estornos: estornosDaAba(valoresEstornos), agora: agora.toISOString(),
    });
    const pendencias = [...triagem.pendencias, ...analise.pendencias, ...cancel.pendencias];
    const dinheiroDeposito = linhas.filter(l => (FORMAS_IMPORTADAS as readonly string[]).includes(chaveNome(l.formaPagamento)));
    const datasSuspeitas = dinheiroDeposito.filter(l => { const m = motivoPendencia(l, base.mes); return m === 'data_fora_do_mes' || m === 'data_invalida'; }).length;
    const suspeita = avisoLeituraSuspeita({ sumiram: analise.sumiram, sisgpNoMes: sisgp.length, dinheiroDeposito: dinheiroDeposito.length, datasForaOuInvalidas: datasSuspeitas });
    const resumo = {
      ...base, lidas, jaExistentes: plano.jaExiste.length, sumiram: analise.sumiram, mudaram: analise.mudaram + cancel.pendencias.length, falhas: 0,
      ignoradas: { ...triagem.ignoradas }, pendencias: pendencias.slice(0, MAX_PENDENCIAS_REGISTRO), totalPendencias: pendencias.length,
      pendenciasPorMotivo: contarPendencias(pendencias), erro: null,
    };
    if (suspeita) return comDrive({ ...resumo, criadas: 0, status: 'aviso', aviso: suspeita, lote: null, canceladasSisgp: 0, canceladas: [], restauradas: 0 });

    const grav = await aplicarReceitasCaixa(plano.criar, agora.toISOString(), db);
    const cancelGrav = await aplicarCancelamentosReceitasSisgp(cancel.gravar, agora.toISOString(), db);
    const canceladas = cancel.canceladas.filter(c => cancelGrav.ok.has(c.id));
    const restauradas = cancel.gravar.filter(x => x.acao === 'restaurar' && cancelGrav.ok.has(x.id)).length;
    const falhas = grav.falhas.length + cancelGrav.falhas.length;
    return comDrive({
      ...resumo, criadas: grav.criadas, falhas, aviso: null,
      status: falhas ? 'parcial' : 'ok', lote: grav.criadas ? grav.lote : null,
      canceladasSisgp: canceladas.length, canceladas: canceladas.slice(0, MAX_PENDENCIAS_REGISTRO), restauradas,
    });
  } catch (e) {
    return comDrive(erro(mensagemSegura(e)));
  }
}

/** Importa e registra no histórico (sem segredos: só contagens, motivos, pendências e avisos). */
export async function executarReceitasSisgp(p: Parameters<typeof importarReceitasSisgp>[0]): Promise<ResultadoReceitasSisgp> {
  // Compara com a execução anterior do mesmo mês (só aviso; uma falha aqui não derruba a importação).
  const r = await marcarMudancaPlanilha({ db: p.db, tipo: TIPO_EXECUCAO_RECEITAS_SISGP, fonte: 'receitas', resultado: await importarReceitasSisgp(p), agora: p.agora });
  const { error } = await p.db.from('catalogos').insert({ tipo: TIPO_EXECUCAO_RECEITAS_SISGP, posicao: 0, dados: r });
  if (error) console.warn('[receitas-sisgp] não foi possível registrar a execução');
  return r;
}

export async function listarReceitasSisgp(db: any, limite = HISTORICO_RECEITAS_SISGP): Promise<ResultadoReceitasSisgp[]> {
  const { data, error } = await db.from('catalogos').select('dados').eq('tipo', TIPO_EXECUCAO_RECEITAS_SISGP).order('id', { ascending: false }).limit(Math.max(limite, JANELA_HISTORICO));
  if (error) throw new Error('Não foi possível ler o histórico das receitas SISGP.');
  return ordenarHistorico((data ?? []).map((r: { dados: ResultadoReceitasSisgp }) => r.dados), limite);
}
