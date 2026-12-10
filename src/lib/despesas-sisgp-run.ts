// Importação das despesas SISGP da aba "Despesas Sisgp" (planilha do mês, mesma conta de serviço das receitas). Não remove
// nada: X/E e linhas que deixam de valer viram pendência. Trava de leitura suspeita: nada é gravado. Histórico e
// configuração (usuários bloqueados) ficam no catálogo.
import { CONTEXTO_TIPO_VAZIO, camposHerdadosNovo, contextoParaCriacao } from './tipo-despesa';
import { competenciaDoMes, nomePlanilha, type ConfigExportacao, type MesRef, BANCO_DINHEIRO } from './exportacao-sheets';
import { movimentosComDadosNormalizados } from './dados-gravacao';
import { lerCredencialGoogle, obterTokenGoogle, SEGREDO_GOOGLE } from './google-auth';
import { criarClienteGoogle } from './google-api';
import { paginar, mensagemSegura, JANELA_HISTORICO, ordenarHistorico } from './exportacao-sheets-run';
import { acharAbaPorNome, avisoDeSeguranca, avisoLeituraSuspeita } from './receitas-sisgp-sync';
import { contasDoCadastroDb } from './conciliacao-automatica';
import { montarContextoSisgp, carregarCatalogosSisgp } from './sisgp-gravacao';
import { lerModificacaoPlanilha, marcarMudancaPlanilha, type CamposPlanilhaSisgp } from './planilha-sisgp-parada';
import { dadosDoItemSisgp, idSisgp, conciliadoCaixaSisgp, chaveNome, codigoFornecedor, textoDoFornecedor, CONTA_DINHEIRO_SISGP } from './sisgp';
import { empresaParaComparar } from './sisgp-receitas';
import {
  ABA_DESPESAS_SISGP, USUARIOS_BLOQUEADOS_PADRAO, FORMA_DESPESA_SISTEMA, FORMA_DESPESAS_LOJAS, lerDespesasDaAba, triarDespesasAba,
  planejarDespesasSisgp, programacaoEmAberto, resolverFornecedoresCandidatas, nomeFornecedorNormalizado, idOutraBaixaSisgp, temTituloSisgp,
  type FornecedorConhecido, type PendenciaDespesa, type ProgramacaoExistente, type SaidaCaixa, type JaExisteDespesa, type CriarDespesa,
} from './despesas-sisgp';

export const TIPO_EXECUCAO_DESPESAS_SISGP = 'despesas_sisgp_execucao';
export const TIPO_CONFIG_DESPESAS_SISGP = 'despesas_sisgp_config';
export const HISTORICO_DESPESAS_SISGP = 20;
export const MAX_PENDENCIAS_REGISTRO = 200;
const TAMANHO_BLOCO_IDS = 200;

export type ResultadoDespesasSisgp = {
  em: string; mes: string; planilha: string; status: 'ok' | 'parcial' | 'aviso' | 'erro';
  aviso: string | null; erro: string | null;
  lidas: number; criadas: number; pagas: number; atualizadas: number; jaExistentes: number; falhas: number;
  ignoradas: Record<string, number>;
  pendencias: PendenciaDespesa[]; totalPendencias: number; pendenciasPorMotivo: Partial<Record<PendenciaDespesa['tipo'], number>>;
  /** Criadas com plano de confiança baixa (marcadas para revisão). */
  aRevisar: { id: string; descricao: string; historico: string; fornecedor: string; natureza: string; plano: string; valor: number; data: string; usuario: string; versao: string; chaveEscolha: string }[];
  totalARevisar: number; lote: string | null;
  /** Simulação (nada gravado, nem histórico): o que seria feito, por empresa. */
  simulacao?: boolean;
  seriam?: { criadas: number; pagas: number; atualizadas: number; jaExistentes: number; valorCriar: number; duplicados: number; valorDuplicados: number;
    /** Criadas pela regra do título que a regra antiga (valor e data sem olhar o número do título) não criava. */
    recuperadas: number; valorRecuperadas: number };
  porEmpresa?: ResumoSimulacaoDespesas[];
} & CamposPlanilhaSisgp;
export type ResumoSimulacaoDespesas = {
  empresa: string; naPlanilha: number; valorPlanilha: number; criar: number; valorCriar: number; pagar: number; atualizar: number; jaNoApp: number;
  /** Possíveis duplicados (não criados): quantidade, valor e lista (linha da planilha → lançamento do app). */
  duplicados: number; valorDuplicados: number; listaDuplicados: { linhaId: string; idEncontrado: string; valor: number | null; data: string; titulo?: string; motivo?: string }[];
  /** Já no app: linha da planilha → lançamento com que casou e por quê. */
  listaJaNoApp?: { linhaId: string; idEncontrado: string; motivo: JaExisteDespesa['motivo']; valor: number | null; data: string; titulo?: string; detalhe?: string }[];
  /** Saídas que a regra antiga deixava de criar (com o lançamento com que casava). */
  recuperadas?: number; valorRecuperadas?: number;
  listaRecuperadas?: { linhaId: string; idCriar: string; idAntigo: string; motivoAntigo: NonNullable<CriarDespesa['regraAntiga']>['motivo']; valor: number; data: string; titulo: string; natureza: string }[];
};

/** Simulação por empresa: total da planilha (linhas candidatas), o que seria criado/pago/atualizado e o que já existe. */
export function resumoSimulacaoDespesas(candidatas: { empresa: string; valor: number | null }[], plano: { criar: (Pick<CriarDespesa, 'empresa' | 'valor'> & Partial<Pick<CriarDespesa, 'id' | 'linhaId' | 'data' | 'titulo' | 'natureza' | 'regraAntiga'>>)[]; pagar: { empresa: string; valor: number }[]; atualizar: { dadosAtuais: Record<string, any> }[]; jaExiste: (Pick<JaExisteDespesa, 'empresa'> & Partial<JaExisteDespesa>)[]; duplicados: { empresa: string; linhaId: string; idEncontrado: string; valor: number | null; data: string; titulo?: string; motivo?: string }[] }): ResumoSimulacaoDespesas[] {
  const mapa = new Map<string, ResumoSimulacaoDespesas>();
  const de = (e: string) => { const k = e || '(sem empresa)'; if (!mapa.has(k)) mapa.set(k, { empresa: k, naPlanilha: 0, valorPlanilha: 0, criar: 0, valorCriar: 0, pagar: 0, atualizar: 0, jaNoApp: 0, duplicados: 0, valorDuplicados: 0, listaDuplicados: [] }); return mapa.get(k)!; };
  for (const d of plano.duplicados) { const r = de(d.empresa); r.duplicados++; r.valorDuplicados = Math.round((r.valorDuplicados + (Number(d.valor) || 0)) * 100) / 100; r.listaDuplicados.push({ linhaId: d.linhaId, idEncontrado: d.idEncontrado, valor: d.valor, data: d.data, titulo: d.titulo, ...(d.motivo ? { motivo: d.motivo } : {}) }); }
  for (const c of candidatas) { const r = de(c.empresa); r.naPlanilha++; r.valorPlanilha = Math.round((r.valorPlanilha + (Number(c.valor) || 0)) * 100) / 100; }
  for (const c of plano.criar) { const r = de(c.empresa); r.criar++; r.valorCriar = Math.round((r.valorCriar + (Number(c.valor) || 0)) * 100) / 100; }
  for (const q of plano.pagar) de(q.empresa).pagar++;
  for (const a of plano.atualizar) de(String(a.dadosAtuais?.empresaNome ?? '')).atualizar++;
  for (const j of plano.jaExiste) {
    const r = de(j.empresa); r.jaNoApp++;
    if (j.linhaId && j.id && j.motivo) (r.listaJaNoApp ??= []).push({ linhaId: j.linhaId, idEncontrado: j.id, motivo: j.motivo, valor: j.valor ?? null, data: j.data ?? '', titulo: j.titulo, ...(j.detalhe ? { detalhe: j.detalhe } : {}) });
  }
  for (const c of plano.criar) {
    if (!c.regraAntiga) continue;
    const r = de(c.empresa);
    r.recuperadas = (r.recuperadas ?? 0) + 1;
    r.valorRecuperadas = Math.round(((r.valorRecuperadas ?? 0) + (Number(c.valor) || 0)) * 100) / 100;
    (r.listaRecuperadas ??= []).push({ linhaId: c.linhaId ?? '', idCriar: c.id ?? '', idAntigo: c.regraAntiga.idEncontrado, motivoAntigo: c.regraAntiga.motivo,
      valor: c.valor, data: c.data ?? '', titulo: c.titulo ?? '', natureza: c.natureza ?? '' });
  }
  return [...mapa.values()].sort((a, b) => a.empresa.localeCompare(b.empresa, 'pt-BR'));
}

/** Usuários bloqueados (catálogo; padrão no código). Sempre em maiúsculas, sem repetição. */
export function normalizarUsuarios(lista: readonly string[]): string[] {
  return [...new Set(lista.map(u => chaveNome(u)).filter(Boolean))];
}

export async function carregarUsuariosBloqueados(db: any): Promise<string[]> {
  const { data, error } = await db.from('catalogos').select('dados').eq('tipo', TIPO_CONFIG_DESPESAS_SISGP).order('id', { ascending: false }).limit(1);
  if (error) throw new Error('Não foi possível ler a configuração das despesas SISGP.');
  const lista = (data ?? [])[0]?.dados?.usuariosBloqueados;
  return Array.isArray(lista) ? normalizarUsuarios(lista.map(String)) : [...USUARIOS_BLOQUEADOS_PADRAO];
}

export async function salvarUsuariosBloqueados(db: any, usuarios: string[]): Promise<string[]> {
  const lista = normalizarUsuarios(usuarios);
  const { error: erroApagar } = await db.from('catalogos').delete().eq('tipo', TIPO_CONFIG_DESPESAS_SISGP);
  if (erroApagar) throw new Error('Não foi possível salvar os usuários bloqueados.');
  const { error } = await db.from('catalogos').insert({ tipo: TIPO_CONFIG_DESPESAS_SISGP, posicao: 0, dados: { usuariosBloqueados: lista } });
  if (error) throw new Error('Não foi possível salvar os usuários bloqueados.');
  return lista;
}

const dia = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** Janela da comparação com o caixa: mês ±1 dia. */
function janelaCaixa(mes: MesRef): { ini: string; fim: string } {
  const primeiro = Date.UTC(mes.ano, mes.mes - 1, 1);
  const ultimo = Date.UTC(mes.ano, mes.mes, 0);
  return { ini: dia(primeiro - 86400000), fim: dia(ultimo + 2 * 86400000) };
}

async function contarLojasDoMes(db: any, mes: MesRef): Promise<number> {
  const comp = competenciaDoMes(mes);
  const linhas = await paginar(() => db.from('movimentos').select('id')
    .eq('dados->>formaPagamento', FORMA_DESPESAS_LOJAS)
    .gte('dados->>dataPagamento', `${comp}-01`).lte('dados->>dataPagamento', `${comp}-31~`));
  return linhas.length;
}

export async function carregarPlanos(db: any): Promise<{ nome: string; categoria: string }[]> {
  const { data, error } = await db.from('catalogos').select('dados').in('tipo', ['plano_despesas', 'plano_personalizado']);
  if (error) throw new Error('Não foi possível ler os planos de contas.');
  return (data ?? []).map((r: { dados: any }) => ({ nome: String(r.dados?.nome ?? ''), categoria: String(r.dados?.categoria ?? '') })).filter((p: { nome: string }) => p.nome);
}

/** Saídas já no caixa Dinheiro na janela da comparação (qualquer origem, menos receitas), com filial e se têm título SISGP. */
async function carregarSaidasCaixa(db: any, mes: MesRef): Promise<SaidaCaixa[]> {
  const { ini, fim } = janelaCaixa(mes);
  const linhas = await paginar(() => db.from('movimentos').select('id, dados')
    .eq('dados->>banco', BANCO_DINHEIRO)
    .gte('dados->>dataPagamento', ini).lte('dados->>dataPagamento', fim));
  return linhas
    .map((r: any) => ({ id: String(r.id), d: r.dados ?? {} }))
    .filter(x => String(x.d.classificacao ?? '').toUpperCase() !== 'RECEITAS' && x.d.dataPagamento)
    .map(x => ({
      id: x.id, empresa: empresaParaComparar(String(x.d.empresaNome ?? ''), '') ?? chaveNome(x.d.empresaNome),
      valor: Number(x.d.valor ?? 0), data: String(x.d.dataPagamento).slice(0, 10),
      filial: String(x.d.filial ?? '') || undefined, comTitulo: temTituloSisgp(x.id, x.d), item: String(x.d.item ?? ''),
    }));
}

/** Fornecedores já conhecidos no app: itens da programação "código - nome" (buscados pelo maior termo de cada nome) e
 *  escolhas salvas com código ("código|CONTRATO código nome…"). Só entram os que casam com algum nome da aba. */
export async function carregarFornecedoresConhecidos(db: any, nomes: string[]): Promise<FornecedorConhecido[]> {
  const out: FornecedorConhecido[] = [];
  const { data: escolhas, error: erroEsc } = await db.from('catalogos').select('dados').eq('tipo', 'sisgp_escolha');
  if (erroEsc) throw new Error('Não foi possível ler as escolhas salvas.');
  for (const r of (escolhas ?? []) as { dados: any }[]) {
    const m = String(r.dados?.chave ?? '').match(/^(\d+)\|CONTRATO (\d+) (.+)$/);
    if (m) out.push({ codigo: m[1]!, nome: m[3]! });
  }
  for (const norm of new Set(nomes.map(nomeFornecedorNormalizado).filter(Boolean))) {
    const termo = norm.split(' ').sort((a, b) => b.length - a.length)[0]!;
    const { data, error } = await db.from('movimentos').select('dados').ilike('dados->>item', `%${termo}%`).limit(2000);
    if (error) throw new Error('Não foi possível ler os fornecedores da programação.');
    for (const r of (data ?? []) as { dados: any }[]) {
      const item = String(r.dados?.item ?? '');
      const cod = codigoFornecedor(item);
      if (cod) out.push({ codigo: cod, nome: textoDoFornecedor(item) });
    }
  }
  return out;
}

/** Lançamentos da programação de cada fornecedor (pelo código): base do histórico do fornecedor no plano. */
export async function carregarHistoricoCodigos(db: any, codigos: string[]): Promise<Record<string, any>[]> {
  const linhas: Record<string, any>[] = [];
  for (const c of new Set(codigos.filter(Boolean))) {
    const { data, error } = await db.from('movimentos').select('id, updated_at, dados').ilike('dados->>item', `${c} - %`).limit(5000);
    if (error) throw new Error('Não foi possível ler o histórico dos fornecedores.');
    linhas.push(...((data ?? []) as Record<string, any>[]));
  }
  return linhas;
}

/** Escolha salva do plano para o fornecedor (mesma forma da conferência da programação). */
export async function salvarEscolhaDespesa(db: any, chave: string, plano: string): Promise<void> {
  const { error: erroApagar } = await db.from('catalogos').delete().eq('tipo', 'sisgp_escolha').eq('dados->>chave', chave);
  if (erroApagar) throw new Error('Não foi possível salvar a escolha do plano.');
  const { error } = await db.from('catalogos').insert({ tipo: 'sisgp_escolha', posicao: 0, dados: { chave, plano } });
  if (error) throw new Error('Não foi possível salvar a escolha do plano.');
}

/** Troca de plano na revisão: grava o lançamento (com versão conferida) e a escolha salva do fornecedor. */
export async function trocarPlanoDespesaSisgp(db: any, p: { id: string; versao: string; plano: string; agora: Date }): Promise<'ok' | 'alterado' | 'nao_encontrado'> {
  const { data, error } = await db.from('movimentos').select('id, updated_at, dados').eq('id', p.id);
  if (error) throw new Error('Não foi possível ler o lançamento.');
  const row = (data ?? [])[0] as { updated_at: string; dados: Record<string, any> } | undefined;
  if (!row) return 'nao_encontrado';
  if (String(row.updated_at) !== p.versao) return 'alterado';
  const planos = await carregarPlanos(db);
  const pl = planos.find(x => chaveNome(x.nome) === chaveNome(p.plano));
  if (!pl) throw new Error('Plano não existe no catálogo.');
  const chave = String(row.dados?.sisgp?.chaveEscolha ?? '');
  if (!chave) throw new Error('Lançamento sem chave de fornecedor: não é possível salvar a escolha.');
  const d = row.dados ?? {};
  const dados = {
    ...d, planoContas: pl.nome, classificacao: pl.categoria,
    sisgp: { ...(d.sisgp ?? {}), planoConferir: false, planoOrigem: 'escolhido pelo analista' },
    alteradoPor: 'conferência SISGP', alteradoEm: p.agora.toISOString(),
  };
  const { data: ok, error: erroUp } = await movimentosComDadosNormalizados(db.from('movimentos')).update({ dados, updated_at: p.agora.toISOString() })
    .eq('id', p.id).eq('updated_at', p.versao).select('id');
  if (erroUp) throw new Error('Não foi possível gravar o plano.');
  if (!(ok ?? []).length) return 'alterado';
  await salvarEscolhaDespesa(db, chave, pl.nome);
  return 'ok';
}

/** Programação já existente dos títulos da aba, por id. */
async function carregarProgramacao(db: any, ids: string[]): Promise<Map<string, ProgramacaoExistente>> {
  const mapa = new Map<string, ProgramacaoExistente>();
  for (let i = 0; i < ids.length; i += TAMANHO_BLOCO_IDS) {
    const { data, error } = await db.from('movimentos').select('id, updated_at, dados').in('id', ids.slice(i, i + TAMANHO_BLOCO_IDS));
    if (error) throw new Error('Não foi possível ler a programação dos títulos.');
    for (const r of (data ?? []) as { id: string; updated_at: string; dados: Record<string, any> }[]) {
      mapa.set(String(r.id), { id: String(r.id), versao: String(r.updated_at), dados: r.dados ?? {} });
    }
  }
  return mapa;
}

/** Importa as despesas da aba do mês. Nada é removido; avisos e erros voltam no resultado (e vão para o histórico). */
export async function importarDespesasSisgp(p: {
  db: any; env: Record<string, string | undefined>; fetchFn: typeof fetch; agora: Date; mes: MesRef; config: ConfigExportacao;
  bloqueados?: string[]; simular?: boolean;
}): Promise<ResultadoDespesasSisgp> {
  const { db, env, fetchFn, agora, mes, config } = p;
  const nome = nomePlanilha(config.nomeBase, mes, config.sufixo);
  const base = { em: agora.toISOString(), mes: competenciaDoMes(mes), planilha: nome };
  const vazio = {
    lidas: 0, criadas: 0, pagas: 0, atualizadas: 0, jaExistentes: 0, falhas: 0, ignoradas: {}, pendencias: [], totalPendencias: 0,
    pendenciasPorMotivo: {}, aRevisar: [], totalARevisar: 0, lote: null, aviso: null,
  };
  const erro = (mensagem: string): ResultadoDespesasSisgp => ({ ...base, ...vazio, status: 'erro', erro: mensagem });

  let valores: unknown[][];
  // Data de modificação do arquivo no Drive (informativa; uma falha aqui não muda a importação).
  let planilhaModificadaEm: string | null = null;
  try {
    const cred = lerCredencialGoogle(env[SEGREDO_GOOGLE]);
    const g = criarClienteGoogle(await obterTokenGoogle(cred, fetchFn, agora.getTime()), fetchFn);
    const planilhaId = config.planilhaId || await g.acharPlanilha(nome);
    if (!planilhaId) return erro(`A planilha "${nome}" não existe. Nada foi importado.`);
    const aba = acharAbaPorNome(await g.abas(planilhaId), ABA_DESPESAS_SISGP);
    if (!aba) return erro(`A aba "${ABA_DESPESAS_SISGP}" não existe na planilha do mês. Nada foi importado.`);
    valores = await g.lerAba(planilhaId, aba);
    planilhaModificadaEm = await lerModificacaoPlanilha(g, planilhaId);
  } catch (e) {
    return erro(mensagemSegura(e));
  }
  const comDrive = (r: ResultadoDespesasSisgp): ResultadoDespesasSisgp => ({ ...r, planilhaModificadaEm });

  try {
    const bloqueados = p.bloqueados ?? await carregarUsuariosBloqueados(db);
    const { linhas, lidas } = lerDespesasDaAba(valores);
    const importadas = await contarLojasDoMes(db, mes);
    const aviso = avisoDeSeguranca(lidas, importadas);
    if (aviso) return comDrive({ ...base, ...vazio, lidas, status: 'aviso', aviso, erro: null });

    const tri = triarDespesasAba(linhas, base.mes, bloqueados);
    // Trava: linhas Dinheiro com data fora do mês ou ilegível demais → leitura suspeita, nada gravado.
    const dinheiro = linhas.filter(l => chaveNome(l.forma) === FORMA_DESPESA_SISTEMA);
    const datasSuspeitas = dinheiro.filter(l => !l.data || l.data.slice(0, 7) !== base.mes).length;
    const suspeita = avisoLeituraSuspeita({ sumiram: 0, sisgpNoMes: 0, dinheiroDeposito: dinheiro.length, datasForaOuInvalidas: datasSuspeitas });

    // Código pela coluna quando vem; sem ela, pelo nome (fornecedores já conhecidos no app).
    const conhecidos = await carregarFornecedoresConhecidos(db, tri.candidatas.filter(c => c.titulo && c.fornecedor && !c.codigoColuna).map(c => c.fornecedor));
    const candidatas = resolverFornecedoresCandidatas(tri.candidatas, conhecidos);
    // Programação do título e, para outra baixa do mesmo título, o lançamento com o id do movimento (pela chave primária).
    const ids = candidatas.filter(c => c.titulo).flatMap(c => [idSisgp(c.empresa, c.titulo!), idOutraBaixaSisgp(c.empresa, c.titulo!, c.id)]);
    const programacao = await carregarProgramacao(db, [...new Set(ids)]);
    const saidas = await carregarSaidasCaixa(db, mes);
    const planos = await carregarPlanos(db);
    const catalogos = await carregarCatalogosSisgp(db);
    const bancos = await contasDoCadastroDb(db);
    const codigos = candidatas.map(c => c.chaveFornecedor?.origem === 'codigo' ? c.chaveFornecedor.chave : '');
    const historico = await carregarHistoricoCodigos(db, codigos);
    const contexto = montarContextoSisgp({ bancos: bancos as any, planos, catalogos, movimentos: historico, inicio: '' });
    const plano = planejarDespesasSisgp(candidatas, { contexto, planos, programacao, saidas });

    const pendencias = [...tri.pendencias, ...plano.pendencias];
    const aRevisar = plano.criar.filter(c => c.planoConferir).map(c => ({
      id: c.id, descricao: c.descricao, historico: c.historico, fornecedor: c.fornecedor, natureza: c.natureza, plano: c.plano, valor: c.valor,
      data: c.data, usuario: c.usuario, versao: agora.toISOString(), chaveEscolha: c.chaveEscolha,
    }));
    const resumo = {
      ...base, lidas, jaExistentes: plano.jaExiste.length, ignoradas: { ...tri.ignoradas },
      pendencias: pendencias.slice(0, MAX_PENDENCIAS_REGISTRO), totalPendencias: pendencias.length,
      pendenciasPorMotivo: pendencias.reduce<Record<string, number>>((acc, x) => ({ ...acc, [x.tipo]: (acc[x.tipo] ?? 0) + 1 }), {}) as ResultadoDespesasSisgp['pendenciasPorMotivo'],
      aRevisar: aRevisar.slice(0, MAX_PENDENCIAS_REGISTRO), totalARevisar: aRevisar.length, erro: null,
    };
    if (suspeita) return comDrive({ ...resumo, criadas: 0, pagas: 0, atualizadas: 0, falhas: 0, status: 'aviso', aviso: suspeita, lote: null });

    if (p.simular) {
      // Simulação: nada é gravado (nem lançamentos, nem histórico). Mostra o que a importação faria.
      const porEmpresa = resumoSimulacaoDespesas(candidatas, plano);
      const duplicadosValor = Math.round(plano.duplicados.reduce((s, d) => s + (Number(d.valor) || 0), 0) * 100) / 100;
      return {
        ...resumo, criadas: 0, pagas: 0, atualizadas: 0, falhas: 0, status: 'ok', aviso: null, lote: null, simulacao: true,
        seriam: { criadas: plano.criar.length, pagas: plano.pagar.length, atualizadas: plano.atualizar.length, jaExistentes: plano.jaExiste.length,
          valorCriar: Math.round(plano.criar.reduce((s, c) => s + (Number(c.valor) || 0), 0) * 100) / 100,
          duplicados: plano.duplicados.length, valorDuplicados: duplicadosValor,
          recuperadas: plano.criar.filter(c => c.regraAntiga).length,
          valorRecuperadas: Math.round(plano.criar.filter(c => c.regraAntiga).reduce((s, c) => s + (Number(c.valor) || 0), 0) * 100) / 100 },
        porEmpresa,
      };
    }

    const lote = `lote-despesas-sisgp-${agora.toISOString().replace(/[^0-9]/g, '').slice(0, 14)}`;
    let criadas = 0, pagas = 0;
    const falhas: string[] = [];
    // Tipo de despesa herdado só na criação (lembrança do fornecedor + plano, senão o padrão do plano).
    const tiposNovos = plano.criar.length ? await contextoParaCriacao(db) : CONTEXTO_TIPO_VAZIO;
    for (const c of plano.criar) {
      const base = {
        ...dadosDoItemSisgp(c.item, agora.toISOString(), lote),
        formaPagamento: FORMA_DESPESAS_LOJAS, sisgpIdMovimento: c.linhaId, baixaSisgpUsuario: c.usuario,
      };
      const dados = { ...base, ...camposHerdadosNovo(base, tiposNovos) };
      const { error } = await movimentosComDadosNormalizados(db.from('movimentos')).insert({ id: c.id, dados, updated_at: agora.toISOString() });
      if (error) falhas.push(c.id); else criadas++;
    }
    let atualizadas = 0;
    for (const a of plano.atualizar) {
      const sg = (a.dadosAtuais.sisgp ?? {}) as Record<string, unknown>;
      const novoSg = {
        ...sg, numeroTitulo: a.titulo, textoAbatimento: a.textoAbatimento, descricaoTitulo: a.descricaoTitulo, codigoFornecedor: a.codigo,
        fornecedor: a.fornecedor, chaveFornecedor: a.chaveFornecedor, chaveEscolha: a.chaveEscolha,
      };
      const dados = a.reclassificar
        ? { ...a.dadosAtuais, item: a.descricao, planoContas: a.reclassificar.plano, classificacao: a.reclassificar.categoria,
            sisgp: { ...novoSg, planoOrigem: a.reclassificar.origem, planoConferir: a.reclassificar.conferir, confianca: a.reclassificar.confianca },
            alteradoEm: agora.toISOString() }
        : { ...a.dadosAtuais, item: a.descricao, sisgp: novoSg, alteradoEm: agora.toISOString() };
      // Versão conferida: se o lançamento mudou desde a leitura, não sobrescreve.
      const { data, error } = await movimentosComDadosNormalizados(db.from('movimentos')).update({ dados, updated_at: agora.toISOString() })
        .eq('id', a.id).eq('updated_at', a.versao).select('id');
      if (error || !(data ?? []).length) falhas.push(a.id); else atualizadas++;
    }
    for (const q of plano.pagar) {
      const dados = {
        ...q.dadosAtuais, dataPagamento: q.data, valor: q.valor, banco: CONTA_DINHEIRO_SISGP, formaPagamento: FORMA_DESPESAS_LOJAS,
        status: 'conciliado', conciliacaoManual: true, conciliadoCom: conciliadoCaixaSisgp(q.titulo), conciliadoPor: 'SISGP',
        conciliadoEm: `${q.data}T12:00:00.000Z`, valorOriginal: q.valor, baixaSisgpUsuario: q.usuario, sisgpIdMovimento: q.linhaId,
        lote, alteradoPor: 'SISGP', alteradoEm: agora.toISOString(),
      };
      // Mantém o plano já definido (planoContas/classificacao vêm de dadosAtuais). Versão conferida na gravação.
      const { data, error } = await movimentosComDadosNormalizados(db.from('movimentos')).update({ dados, updated_at: agora.toISOString() })
        .eq('id', q.id).eq('updated_at', q.versao).select('id');
      if (error || !(data ?? []).length) falhas.push(q.id); else pagas++;
    }
    return comDrive({
      ...resumo, criadas, pagas, atualizadas, falhas: falhas.length, aviso: null,
      status: falhas.length ? 'parcial' : 'ok', lote: criadas || pagas ? lote : null,
    });
  } catch (e) {
    return comDrive(erro(mensagemSegura(e)));
  }
}

/** Importa e registra no histórico (só contagens, motivos, pendências e aviso; sem segredos). */
export async function executarDespesasSisgp(p: Parameters<typeof importarDespesasSisgp>[0]): Promise<ResultadoDespesasSisgp> {
  const importada = await importarDespesasSisgp(p);
  if (p.simular) return importada; // simulação não entra no histórico
  // Compara com a execução anterior do mesmo mês (só aviso; uma falha aqui não derruba a importação).
  const r = await marcarMudancaPlanilha({ db: p.db, tipo: TIPO_EXECUCAO_DESPESAS_SISGP, fonte: 'despesas', resultado: importada, agora: p.agora });
  const { error } = await p.db.from('catalogos').insert({ tipo: TIPO_EXECUCAO_DESPESAS_SISGP, posicao: 0, dados: r });
  if (error) console.warn('[despesas-sisgp] não foi possível registrar a execução');
  return r;
}

export async function listarDespesasSisgp(db: any, limite = HISTORICO_DESPESAS_SISGP): Promise<ResultadoDespesasSisgp[]> {
  const { data, error } = await db.from('catalogos').select('dados').eq('tipo', TIPO_EXECUCAO_DESPESAS_SISGP).order('id', { ascending: false }).limit(Math.max(limite, JANELA_HISTORICO));
  if (error) throw new Error('Não foi possível ler o histórico das despesas SISGP.');
  return ordenarHistorico((data ?? []).map((r: { dados: ResultadoDespesasSisgp }) => r.dados), limite);
}
