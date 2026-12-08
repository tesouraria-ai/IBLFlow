// Cobrança de baixas, lado servidor: recalcula as pendências e grava o estado em `catalogos` (uma linha por pendência,
// com abertaEm e fechadaEm). Roda pelo endpoint agendado (um recálculo por chamada), nunca dentro da sincronização.
// Só lê os sistemas; nunca grava neles.
//
// Suspensão: os tipos que dependem do estado na origem (baixa, cancelamento, vencido sem baixa, correção) só valem com
// uma leitura recente e completa (36 h). Sem ela, os títulos daquele sistema não geram esses tipos e as pendências abertas
// do sistema são mantidas (não fecham por falta de leitura).
//
// Ids de `catalogos` são UUID (texto): nunca convertê-los em número. Histórico é ordenado por created_at.
// Um item malformado (analista, atribuição, lançamento, registro) é pulado com aviso; só falha de leitura ou de gravação
// interrompe a rodada, e a falha fica no histórico com a etapa e uma mensagem segura (sem dados do banco).
import { mesmoDado } from './igualdade-dados';
import { calcularPendencias, fecharResolvidas, sistemaDe, TIPO_REMOVIDO_COBRANCA, type Analista, type AtribuicaoAnalista, type LancamentoCobranca, type PendenciaCobranca, type RegistroCobranca } from './cobranca-baixas';
import { dividirEmpresas, validarCadastroCobranca, normalizarCadastroCobranca, type CadastroCobranca } from './cobranca-cadastro';
import { paginar } from './exportacao-sheets-run';
import { ACESSOS_AGENDA, TIPO_EXECUCAO, type RegistroExecucao } from './ixc-agenda';
import { TIPO_DE_PARA_PLANO } from './ixc-sincronizacao';
import { chaveNome, DE_PARA_NATUREZA_PADRAO } from './sisgp';
import { TIPO_EXECUCAO_PROGRAMACAO_SISGP } from './programacao-sisgp-run';
import { mesmaEmpresa } from './utils';

export const TIPO_REGISTRO_COBRANCA = 'cobranca_pendencia';
export const TIPO_EXECUCAO_COBRANCA = 'cobranca_execucao';
/** Decisão de gestão sobre o plano de uma pendência "Falta corrigir" (por lançamento). */
export const TIPO_DECISAO_PLANO_COBRANCA = 'cobranca_decisao_plano';
/** Uma leitura vale por esta janela. Depois dela, os tipos que dependem da origem são suspensos. */
export const JANELA_LEITURA_MS = 36 * 3600_000;
/** Pagamentos, conciliações e cancelamentos dos últimos N dias (títulos com situação gravada entram sempre). */
export const DIAS_RECENTES_COBRANCA = 90;
/** Quantos avisos ficam no histórico (o total vai junto). */
export const MAX_AVISOS_EXECUCAO = 30;
const LOTE_ESCRITA = 25;
const LOTE_IDS = 200;

export type LeituraSistema = { sistema: 'SISGP' | 'IXC'; valida: boolean; ultima: string | null; motivo: string };
export type EtapaCobranca = 'leituras' | 'carregar' | 'planejar' | 'gravar';

/** Falha de uma etapa. A mensagem é sempre uma frase nossa (nunca o texto cru do banco); `codigo` é o código do erro, se houver. */
export class FalhaCobranca extends Error {
  constructor(readonly etapa: EtapaCobranca, readonly seguro: string, readonly codigo?: string) { super(seguro); this.name = 'FalhaCobranca'; }
}

/** Medição e avisos de uma rodada (preenchidos durante a execução, mesmo quando ela falha no meio). */
export type ContextoRodada = { tempos: Partial<Record<EtapaCobranca | 'total', number>>; avisos: string[]; etapa?: EtapaCobranca };

const codigoDe = (e: unknown): string | undefined => {
  const c = (e as { code?: unknown; status?: unknown } | null)?.code ?? (e as { status?: unknown } | null)?.status;
  return typeof c === 'string' || typeof c === 'number' ? String(c).slice(0, 20) : undefined;
};

/** Roda uma etapa: mede o tempo e converte qualquer erro em FalhaCobranca com a mensagem da etapa. */
async function etapa<T>(ctx: ContextoRodada, nome: EtapaCobranca, seguro: string, fn: () => Promise<T> | T): Promise<T> {
  ctx.etapa = nome;
  const t = Date.now();
  try {
    return await fn();
  } catch (e) {
    if (e instanceof FalhaCobranca) throw e;
    throw new FalhaCobranca(nome, seguro, codigoDe(e));
  } finally {
    ctx.tempos[nome] = (ctx.tempos[nome] ?? 0) + (Date.now() - t);
  }
}

const brt = (d: Date) => new Date(d.getTime() - 3 * 3600_000).toISOString().slice(0, 10);
const ms = (iso: string) => Date.parse(iso);

/** Leitura da Programação SISGP válida: a mais recente em modo "ligada", com status ok/parcial e dentro da janela. */
export function leituraSisgpValida(historico: readonly { modo?: string; status?: string; em?: string }[], agora: Date): LeituraSistema {
  const boas = historico.filter(h => h && h.modo === 'ligada' && (h.status === 'ok' || h.status === 'parcial') && typeof h.em === 'string');
  const ultima = boas.map(h => h.em!).sort().pop() ?? null;
  if (!ultima) return { sistema: 'SISGP', valida: false, ultima: null, motivo: 'Sem leitura ligada concluída' };
  const valida = agora.getTime() - ms(ultima) <= JANELA_LEITURA_MS;
  return { sistema: 'SISGP', valida, ultima, motivo: valida ? '' : 'Leitura do SISGP desatualizada' };
}

/** Leitura do IXC válida: para cada acesso com histórico, a última sincronização completa com status ok dentro da janela. */
export function leituraIxcValida(historico: readonly RegistroExecucao[], agora: Date): LeituraSistema {
  const porAcesso = new Map<string, RegistroExecucao[]>();
  for (const r of historico) if (r && r.acesso) porAcesso.set(r.acesso, [...(porAcesso.get(r.acesso) ?? []), r]);
  let ultima: string | null = null;
  let ok = true;
  for (const acesso of ACESSOS_AGENDA) {
    const regs = porAcesso.get(acesso) ?? [];
    if (!regs.length) continue; // acesso sem histórico não está em uso: não suspende
    const boa = regs.filter(r => r.modo === 'completa' && r.status === 'ok').map(r => r.fim || r.inicio).filter(Boolean).sort().pop();
    if (!boa) { ok = false; continue; }
    if (!ultima || boa > ultima) ultima = boa;
    if (agora.getTime() - ms(boa) > JANELA_LEITURA_MS) ok = false;
  }
  if (!ultima) return { sistema: 'IXC', valida: false, ultima: null, motivo: 'Sem sincronização completa' };
  return { sistema: 'IXC', valida: ok, ultima, motivo: ok ? '' : 'Leitura do IXC desatualizada' };
}

/** De-para para o plano do app: natureza do SISGP (padrão + catálogo sisgp_de_para_plano) e plano do IXC (catálogo de_para_plano_ixc). */
export type DeParas = { sisgp: Readonly<Record<string, string>>; ixc: Readonly<Record<string, string>> };

export async function carregarDeParas(db: any, avisos: string[] = []): Promise<DeParas> {
  const sisgp: Record<string, string> = {};
  for (const [natureza, plano] of Object.entries(DE_PARA_NATUREZA_PADRAO)) sisgp[chaveNome(natureza)] = plano;
  const ixc: Record<string, string> = {};
  const [catSisgp, catIxc] = await Promise.all([
    paginar(() => db.from('catalogos').select('id, dados').eq('tipo', 'sisgp_de_para_plano')),
    paginar(() => db.from('catalogos').select('id, dados').eq('tipo', TIPO_DE_PARA_PLANO)),
  ]);
  for (const r of catSisgp) {
    const d = r?.dados ?? {};
    if (typeof d.natureza === 'string' && d.natureza.trim() && typeof d.plano === 'string' && d.plano.trim()) sisgp[chaveNome(d.natureza)] = d.plano.trim();
    else avisos.push('De-para SISGP ignorado: natureza ou plano ausente.');
  }
  // De-para do IXC: "a conferir" (pelaDescricao) não tem plano fixo, então não entra.
  for (const r of catIxc) {
    const d = r?.dados ?? {};
    if (d.acesso && d.planoIxc && !d.pelaDescricao && d.planoContas) ixc[`${d.acesso}|${d.planoIxc}`] = String(d.planoContas);
  }
  return { sisgp, ixc };
}

/** Linha de `movimentos` → lançamento da cobrança. Campos ausentes ficam vazios (a regra trata cada caso). */
export function paraLancamentoCobranca(id: string, d: Record<string, any>, deParas: DeParas): LancamentoCobranca {
  const sisgp = d.sisgp ?? {};
  const ixc = d.ixc ?? {};
  const naturezaSisgp = sisgp.naturezaOriginal ? deParas.sisgp[chaveNome(sisgp.naturezaOriginal)] : undefined;
  const planoIxc = ixc.plano && ixc.acesso ? deParas.ixc[`${ixc.acesso}|${ixc.plano}`] : undefined;
  const baixa = sisgp.baixaOrigem ?? ixc.baixaOrigem;
  return {
    id, empresa: String(d.empresaNome ?? ''), filial: String(d.filial ?? ''),
    titulo: String(sisgp.numeroTitulo ?? ixc.documento ?? id), fornecedor: String(d.fornecedor ?? d.item ?? ''), descricao: String(d.item ?? ''),
    valor: Number(d.valor ?? 0), classificacao: String(d.classificacao ?? ''), plano: String(d.planoContas ?? ''), banco: String(d.banco ?? ''),
    origem: d.origem, status: String(d.status ?? ''), situacaoPagamento: d.situacaoPagamento,
    dataVencimento: String(d.dataVencimento ?? '').slice(0, 10), dataPagamento: String(d.dataPagamento ?? '').slice(0, 10),
    valorPago: d.valorPago === undefined ? undefined : Number(d.valorPago),
    conciliadoPor: d.conciliadoPor, conciliadoCom: d.conciliadoCom, vinculadoA: d.vinculadoA,
    canceladoEm: d.canceladoEm, rejeitadoEm: d.rejeitadoEm,
    usuarioSistema: baixa?.usuario, situacaoOrigem: sisgp.situacaoOrigem ?? ixc.situacao,
    baixaOrigem: baixa ? { valor: Number(baixa.valor), data: String(baixa.data).slice(0, 10), usuario: baixa.usuario } : undefined,
    planoSistema: naturezaSisgp ?? planoIxc,
    planoConferir: sisgp.planoConferir === true || d.planoAConferir === true,
    planoOrigemId: ixc.plano !== undefined && ixc.plano !== null ? String(ixc.plano) : undefined,
    naturezaOrigem: sisgp.naturezaOriginal ? String(sisgp.naturezaOriginal) : undefined,
  };
}

/** Carrega só o necessário: títulos com situação de origem gravada, movimentos recentes (pagamento, conciliação,
 *  cancelamento) e as pendências abertas. Cada linha entra uma vez; uma linha que não pode ser lida é pulada com aviso. */
export async function carregarLancamentosCobranca(db: any, hoje: string, idsAbertos: readonly string[], deParas: DeParas, avisos: string[] = []): Promise<{ lancamentos: LancamentoCobranca[]; lidos: number }> {
  const desde = new Date(Date.parse(`${hoje}T00:00:00Z`) - DIAS_RECENTES_COBRANCA * 86_400_000).toISOString().slice(0, 10);
  const porId = new Map<string, Record<string, any>>();
  const juntar = (linhas: Record<string, any>[]) => { for (const r of linhas) porId.set(String(r?.id), (r?.dados ?? {}) as Record<string, any>); };
  juntar(await paginar(() => db.from('movimentos').select('id, dados').not('dados->sisgp->>situacaoOrigem', 'is', null)));
  juntar(await paginar(() => db.from('movimentos').select('id, dados').not('dados->ixc->>situacao', 'is', null)));
  juntar(await paginar(() => db.from('movimentos').select('id, dados')
    .or(`dados->>dataPagamento.gte.${desde},dados->>canceladoEm.gte.${desde},dados->>rejeitadoEm.gte.${desde}`)));
  const ids = [...new Set(idsAbertos.filter(x => typeof x === 'string' && x))];
  for (let i = 0; i < ids.length; i += LOTE_IDS) {
    const { data, error } = await db.from('movimentos').select('id, dados').in('id', ids.slice(i, i + LOTE_IDS));
    if (error) throw Object.assign(new Error('lote de pendências abertas'), { code: error.code });
    juntar((data ?? []) as Record<string, any>[]);
  }
  const lancamentos: LancamentoCobranca[] = [];
  for (const [id, d] of porId) {
    try {
      lancamentos.push(paraLancamentoCobranca(id, d, deParas));
    } catch {
      avisos.push(`Lançamento ${id} ignorado: dados incompletos.`);
    }
  }
  return { lancamentos, lidos: porId.size };
}

/** Lê as duas leituras (histórico, mais recente primeiro pela data de criação) e diz se cada sistema está válido agora. */
export async function lerLeiturasCobranca(db: any, agora: Date): Promise<{ sisgp: LeituraSistema; ixc: LeituraSistema }> {
  const { data: s, error: eS } = await db.from('catalogos').select('dados').eq('tipo', TIPO_EXECUCAO_PROGRAMACAO_SISGP).order('created_at', { ascending: false }).limit(60);
  const { data: x, error: eX } = await db.from('catalogos').select('dados').eq('tipo', TIPO_EXECUCAO).order('created_at', { ascending: false }).limit(200);
  if (eS || eX) throw Object.assign(new Error('histórico das leituras'), { code: (eS ?? eX)?.code });
  return {
    sisgp: leituraSisgpValida(((s ?? []) as { dados: any }[]).map(r => r?.dados), agora),
    ixc: leituraIxcValida(((x ?? []) as { dados: RegistroExecucao }[]).map(r => r?.dados).filter(Boolean), agora),
  };
}

export type ResumoAtualizacaoCobranca = {
  em: string; hoje: string; leituras: { sisgp: LeituraSistema; ixc: LeituraSistema };
  abertas: number; novas: number; fechadas: number; mantidasPorSuspensao: number; lidos: number;
  tempos: Partial<Record<EtapaCobranca | 'total', number>>; avisos: string[];
};

const ehRegistro = (r: any): r is RegistroCobranca => !!r && typeof r.chave === 'string' && !!r.pendencia && typeof r.pendencia.chave === 'string' && typeof r.pendencia.sistema === 'string';

/** Recalcula e persiste as pendências. Idempotente: rodar de novo sem mudança não grava nada. Lança FalhaCobranca. */
export async function atualizarPendenciasCobranca(p: {
  db: any; agora: Date; cadastro?: CadastroCompleto; ctx?: ContextoRodada;
}): Promise<ResumoAtualizacaoCobranca> {
  const { db, agora } = p;
  const ctx: ContextoRodada = p.ctx ?? { tempos: {}, avisos: [] };
  const t0 = Date.now();
  const hoje = brt(agora);
  const agoraIso = agora.toISOString();

  const leituras = await etapa(ctx, 'leituras', 'Falha ao ler o histórico das leituras (SISGP e IXC).', () => lerLeiturasCobranca(db, agora));
  const suspenso = { SISGP: !leituras.sisgp.valida, IXC: !leituras.ixc.valida } as Record<string, boolean>;

  // Estado anterior: uma linha por (chave, abertaEm). As abertas dizem quais títulos ler.
  let decisoesPlano: Record<string, { planoApp: string; planoSistema: string; usuario: string; em: string }> = {};
  const { anteriores, cad, deParas, lancamentos, lidos } = await etapa(ctx, 'carregar', 'Falha ao ler os dados da cobrança (pendências, de-para, lançamentos ou cadastro).', async () => {
    const linhas = await paginar(() => db.from('catalogos').select('id, dados').eq('tipo', TIPO_REGISTRO_COBRANCA));
    const anteriores: { id: string; reg: RegistroCobranca }[] = [];
    for (const r of linhas) {
      if (ehRegistro(r.dados)) anteriores.push({ id: String(r.id), reg: r.dados });
      else ctx.avisos.push(`Registro de pendência ${String(r?.id ?? '?')} ignorado: formato inesperado.`);
    }
    const idsAbertos = anteriores.filter(a => !a.reg.fechadaEm).map(a => a.reg.pendencia.evidenciaId);
    const deParas = await carregarDeParas(db, ctx.avisos);
    const { lancamentos, lidos } = await carregarLancamentosCobranca(db, hoje, idsAbertos, deParas, ctx.avisos);
    const cad = p.cadastro ?? await carregarCadastroCompleto(db);
    ctx.avisos.push(...cad.avisos);
    decisoesPlano = await carregarDecisoesPlano(db);
    return { anteriores, cad, deParas, lancamentos, lidos };
  });

  return etapa(ctx, 'planejar', 'Falha ao calcular as pendências.', async () => {
    // Títulos de sistema suspenso: sem situação de origem nesta rodada (nenhum tipo que depende da origem aparece).
    const semLeitura = lancamentos.map(l => {
      const s = sistemaDe(l);
      return s && suspenso[s] ? { ...l, situacaoOrigem: undefined, baixaOrigem: undefined } : l;
    });
    const atuais = calcularPendencias({ lancamentos: semLeitura, hoje, feriados: cad.feriados, analistas: cad.analistas, atribuicoes: cad.atribuicoes, manuais: cad.manuais, avisos: ctx.avisos, decisoesPlano });
    // Pendências abertas de sistema suspenso ficam como estão (não fecham por falta de leitura).
    const abertasSuspensas: PendenciaCobranca[] = anteriores.map(a => a.reg)
    .filter(r => !r.fechadaEm && suspenso[r.pendencia.sistema] && r.pendencia.tipo !== TIPO_REMOVIDO_COBRANCA).map(r => r.pendencia);
    const chavesAtuais = new Set(atuais.map(x => x.chave));
    const mantidas = abertasSuspensas.filter(x => !chavesAtuais.has(x.chave));
    const proximo = fecharResolvidas(anteriores.map(a => a.reg), [...atuais, ...mantidas], agoraIso);
    const porChaveAbertura = new Map<string, { id: string; reg: RegistroCobranca }>(anteriores.map(a => [`${a.reg.chave}|${a.reg.abertaEm}`, a] as const));
    const inserir: RegistroCobranca[] = [];
    const atualizar: { id: string; dados: RegistroCobranca }[] = [];
    let novas = 0; let fechadas = 0;
    for (const reg of proximo) {
      const antes = porChaveAbertura.get(`${reg.chave}|${reg.abertaEm}`);
      if (!antes) { inserir.push(reg); if (reg.fechadaEm) fechadas++; else novas++; continue; }
      if (!mesmoDado(antes.reg, reg)) {
        atualizar.push({ id: antes.id, dados: reg });
        if (reg.fechadaEm && !antes.reg.fechadaEm) fechadas++;
      }
    }
    return { proximo, inserir, atualizar, novas, fechadas, mantidas };
  }).then(async ({ proximo, inserir, atualizar, novas, fechadas, mantidas }) => {
    await etapa(ctx, 'gravar', 'Falha ao gravar as pendências no banco.', async () => {
      for (let i = 0; i < inserir.length; i += LOTE_ESCRITA) {
        const lote = inserir.slice(i, i + LOTE_ESCRITA);
        const { error } = await db.from('catalogos').insert(lote.map(dados => ({ tipo: TIPO_REGISTRO_COBRANCA, posicao: 0, dados })));
        if (error) throw Object.assign(new Error('inserção de pendências'), { code: error.code });
      }
      for (let i = 0; i < atualizar.length; i += LOTE_ESCRITA) {
        const lote = atualizar.slice(i, i + LOTE_ESCRITA);
        const res = await Promise.all(lote.map(u => db.from('catalogos').update({ dados: u.dados }).eq('id', u.id)));
        const falha = res.find((r: { error: { code?: string } | null }) => r.error);
        if (falha) throw Object.assign(new Error('atualização de pendências'), { code: (falha as { error: { code?: string } }).error.code });
      }
    });
    ctx.tempos.total = Date.now() - t0;
    const abertas = proximo.filter(r => !r.fechadaEm).length;
    return {
      em: agoraIso, hoje, leituras, abertas, novas, fechadas, mantidasPorSuspensao: mantidas.length, lidos,
      tempos: { ...ctx.tempos }, avisos: [...ctx.avisos],
    };
  });
}

/** Uma rodada do recálculo, registrada em `catalogos` (tipo cobranca_execucao): status, etapa e mensagem segura quando
 *  falha, tempos de cada etapa e avisos (itens pulados). Nunca grava títulos, nomes ou o texto cru do banco. */
export async function executarAtualizacaoCobranca(p: { db: any; agora: Date }): Promise<Record<string, any>> {
  const ctx: ContextoRodada = { tempos: {}, avisos: [] };
  let dados: Record<string, any>;
  try {
    const r = await atualizarPendenciasCobranca({ db: p.db, agora: p.agora, ctx });
    dados = {
      em: r.em, hoje: r.hoje, status: 'ok', etapa: null, erroSeguro: null, codigo: null,
      abertas: r.abertas, novas: r.novas, fechadas: r.fechadas, mantidasPorSuspensao: r.mantidasPorSuspensao, lidos: r.lidos,
      tempos: r.tempos, avisos: r.avisos.slice(0, MAX_AVISOS_EXECUCAO), avisosTotal: r.avisos.length,
      leituras: { sisgp: { valida: r.leituras.sisgp.valida, ultima: r.leituras.sisgp.ultima }, ixc: { valida: r.leituras.ixc.valida, ultima: r.leituras.ixc.ultima } },
    };
  } catch (e) {
    const falha = e instanceof FalhaCobranca ? e : new FalhaCobranca(ctx.etapa ?? 'carregar', 'Erro inesperado na cobrança (ver o registro do servidor).', codigoDe(e));
    if (!(e instanceof FalhaCobranca)) console.error('[cobranca-baixas] erro inesperado:', (e as Error)?.name ?? 'erro');
    dados = {
      em: p.agora.toISOString(), hoje: null, status: 'erro', etapa: falha.etapa, erroSeguro: falha.seguro, codigo: falha.codigo ?? null,
      tempos: { ...ctx.tempos }, avisos: ctx.avisos.slice(0, MAX_AVISOS_EXECUCAO), avisosTotal: ctx.avisos.length, leituras: null,
    };
  }
  const { error } = await p.db.from('catalogos').insert({ tipo: TIPO_EXECUCAO_COBRANCA, posicao: 0, dados });
  if (error) console.warn('[cobranca-baixas] não foi possível registrar a execução');
  return dados;
}

// ---------- Cadastro, atribuição manual e leitura para a tela (catalogos) ----------
export const TIPO_ANALISTA_COBRANCA = 'cobranca_analista';
export const TIPO_ATRIBUICAO_COBRANCA = 'cobranca_atribuicao';
export const TIPO_FERIADO_COBRANCA = 'cobranca_feriado';
export const TIPO_CONFIG_COBRANCA = 'cobranca_config';
export const TIPO_MANUAL_COBRANCA = 'cobranca_manual';
const TIPO_EMPRESA = 'empresas';

/** Cadastro completo: o que o recálculo usa. `avisos` = itens do banco que foram pulados ao ler (cadastro malformado). */
export type CadastroCompleto = CadastroCobranca & {
  manuais: Record<string, string>; liberadaParaAnalistas: boolean; empresasCadastradas: string[]; avisos: string[];
};

/** Nomes das empresas cadastradas (catálogo "empresas"). */
export async function carregarEmpresasCadastradas(db: any): Promise<string[]> {
  const linhas = await paginar(() => db.from('catalogos').select('id, dados').eq('tipo', TIPO_EMPRESA));
  return linhas.map(r => String(r?.dados?.nome ?? '').trim()).filter(Boolean);
}

export async function carregarCadastroCompleto(db: any): Promise<CadastroCompleto> {
  const avisos: string[] = [];
  const lista = (tipo: string) => paginar(() => db.from('catalogos').select('id, dados').eq('tipo', tipo));
  const [an, at, fe, ma, cf, empresasCadastradas] = await Promise.all([
    lista(TIPO_ANALISTA_COBRANCA), lista(TIPO_ATRIBUICAO_COBRANCA), lista(TIPO_FERIADO_COBRANCA), lista(TIPO_MANUAL_COBRANCA), lista(TIPO_CONFIG_COBRANCA),
    carregarEmpresasCadastradas(db),
  ]);
  const analistas: Analista[] = [];
  for (const r of an) {
    const d = r?.dados ?? {};
    const usuario = typeof d.usuario === 'string' ? d.usuario.trim() : '';
    const nomes: string[] = Array.isArray(d.nomes) ? d.nomes.filter((n: unknown): n is string => typeof n === 'string' && n.trim() !== '').map((n: string) => n.trim()) : [];
    if (!usuario || !nomes.length) { avisos.push('Analista ignorado: cadastro sem usuário ou sem nomes de conciliação.'); continue; }
    analistas.push({ usuario, ...(typeof d.nome === 'string' && d.nome.trim() ? { nome: d.nome.trim() } : {}), nomes });
  }
  const usuarios = new Set(analistas.map(a => a.usuario));
  const atribuicoes: AtribuicaoAnalista[] = [];
  for (const r of at) {
    const d = r?.dados ?? {};
    const usuario = typeof d.usuario === 'string' ? d.usuario.trim() : '';
    if (!usuarios.has(usuario)) { avisos.push('Atribuição ignorada: o usuário não é analista do cadastro.'); continue; }
    // Formato novo: lista "empresas". Formato antigo: texto "empresa", que pode trazer várias separadas por vírgula.
    const empresas = dividirEmpresas(d.empresas ?? d.empresa);
    if (!empresas.length) { avisos.push('Atribuição ignorada: sem empresa.'); continue; }
    if (d.sistema !== undefined && d.sistema !== null && d.sistema !== 'SISGP' && d.sistema !== 'IXC') { avisos.push('Atribuição ignorada: sistema inválido.'); continue; }
    for (const e of empresas) {
      if (empresasCadastradas.length && !empresasCadastradas.some(n => mesmaEmpresa(n, e))) {
        avisos.push(`Empresa "${e}" não está cadastrada: a atribuição só casa com pendências com esse nome.`);
      }
    }
    const filial = typeof d.filial === 'string' && d.filial.trim() ? d.filial.trim() : undefined;
    atribuicoes.push({ usuario, empresas, ...(filial ? { filial } : {}), ...(d.sistema ? { sistema: d.sistema as 'SISGP' | 'IXC' } : {}) });
  }
  const feriados: string[] = [];
  for (const r of fe) {
    const v = typeof r?.dados?.data === 'string' ? r.dados.data.slice(0, 10) : '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))) feriados.push(v);
    else avisos.push('Feriado ignorado: data inválida.');
  }
  const manuais: Record<string, string> = {};
  for (const r of ma) {
    const k = r?.dados?.chave; const u = r?.dados?.usuario;
    if (typeof k === 'string' && typeof u === 'string' && usuarios.has(u)) manuais[k] = u;
    else avisos.push('Atribuição manual ignorada: formato inválido ou usuário que não é analista.');
  }
  return {
    analistas, atribuicoes, feriados, manuais, empresasCadastradas, avisos,
    liberadaParaAnalistas: cf.some(r => r?.dados?.liberadaParaAnalistas === true),
  };
}

async function substituirCatalogo(db: any, tipo: string, dados: Record<string, unknown>[]): Promise<void> {
  const { error: erroApagar } = await db.from('catalogos').delete().eq('tipo', tipo);
  if (erroApagar) throw new Error('Não foi possível gravar o cadastro da cobrança.');
  if (!dados.length) return;
  const { error } = await db.from('catalogos').insert(dados.map(d => ({ tipo, posicao: 0, dados: d })));
  if (error) throw new Error('Não foi possível gravar o cadastro da cobrança.');
}

/** Grava o cadastro depois de validar (inclusive contra as empresas cadastradas). Erro de cadastro = nada gravado. */
export async function gravarCadastroCobranca(db: any, bruto: CadastroCobranca & { liberadaParaAnalistas?: boolean }): Promise<void> {
  const c = normalizarCadastroCobranca(bruto);
  const empresasCadastradas = await carregarEmpresasCadastradas(db);
  const erros = validarCadastroCobranca(c, empresasCadastradas);
  if (erros.length) throw new Error(erros[0]);
  await substituirCatalogo(db, TIPO_ANALISTA_COBRANCA, c.analistas.map(a => ({ ...a })));
  await substituirCatalogo(db, TIPO_ATRIBUICAO_COBRANCA, c.atribuicoes.map(a => ({ ...a })));
  await substituirCatalogo(db, TIPO_FERIADO_COBRANCA, c.feriados.map(data => ({ data })));
  if (bruto.liberadaParaAnalistas !== undefined) {
    await substituirCatalogo(db, TIPO_CONFIG_COBRANCA, [{ liberadaParaAnalistas: bruto.liberadaParaAnalistas === true }]);
  }
}

/** Liga ou desliga a visão dos analistas (só essa configuração; o cadastro fica como está). */
export async function gravarLiberacaoCobranca(db: any, liberada: boolean): Promise<void> {
  await substituirCatalogo(db, TIPO_CONFIG_COBRANCA, [{ liberadaParaAnalistas: liberada === true }]);
}

/** Atribuição manual: fica guardada (sobrevive ao recálculo) e a pendência aberta já mostra o novo responsável. */
export async function atribuirPendenciaCobranca(db: any, chave: string, usuario: string | null): Promise<void> {
  const { error: erroApagar } = await db.from('catalogos').delete().eq('tipo', TIPO_MANUAL_COBRANCA).eq('dados->>chave', chave);
  if (erroApagar) throw new Error('Não foi possível atribuir a pendência.');
  if (usuario) {
    const { error } = await db.from('catalogos').insert({ tipo: TIPO_MANUAL_COBRANCA, posicao: 0, dados: { chave, usuario } });
    if (error) throw new Error('Não foi possível atribuir a pendência.');
  }
  const linhas = await paginar(() => db.from('catalogos').select('id, dados').eq('tipo', TIPO_REGISTRO_COBRANCA));
  for (const r of linhas) {
    const d = r?.dados as RegistroCobranca;
    if (!ehRegistro(d) || d.pendencia.chave !== chave || d.fechadaEm) continue;
    const novo = { ...d, pendencia: { ...d.pendencia, responsavel: usuario ? { usuario, fonte: 'manual' as const } : { fonte: 'sem' as const } } };
    const { error } = await db.from('catalogos').update({ dados: novo }).eq('id', r.id);
    if (error) throw new Error('Não foi possível atualizar a pendência.');
  }
}

/** Todos os registros de pendência válidos (abertos e fechados), para a tela e os indicadores. */
export async function carregarRegistrosCobranca(db: any): Promise<RegistroCobranca[]> {
  const linhas = await paginar(() => db.from('catalogos').select('id, dados').eq('tipo', TIPO_REGISTRO_COBRANCA));
  return linhas.map(r => r?.dados).filter(ehRegistro);
}

/** Última execução do recálculo (sem títulos): status, etapa, mensagem segura, tempos e avisos. */
export async function lerUltimaExecucaoCobranca(db: any): Promise<Record<string, any> | null> {
  const { data, error } = await db.from('catalogos').select('dados').eq('tipo', TIPO_EXECUCAO_COBRANCA).order('created_at', { ascending: false }).limit(1);
  if (error) throw new Error('Não foi possível ler a última execução da cobrança.');
  return ((data ?? [])[0] as { dados: Record<string, any> } | undefined)?.dados ?? null;
}

// ---------- Decisão de gestão sobre o plano e correção no app ----------
/** Decisões de plano gravadas, por id do lançamento (a mais recente vence). */
export async function carregarDecisoesPlano(db: any): Promise<Record<string, { planoApp: string; planoSistema: string; usuario: string; em: string }>> {
  const linhas = await paginar(() => db.from('catalogos').select('id, dados').eq('tipo', TIPO_DECISAO_PLANO_COBRANCA));
  const out: Record<string, { planoApp: string; planoSistema: string; usuario: string; em: string }> = {};
  for (const r of linhas) {
    const d = r?.dados;
    if (!d || typeof d.evidenciaId !== 'string' || d.decisao !== 'app_certo') continue;
    const atual = out[d.evidenciaId];
    if (!atual || String(d.em) > atual.em) out[d.evidenciaId] = { planoApp: String(d.planoApp ?? ''), planoSistema: String(d.planoSistema ?? ''), usuario: String(d.usuario ?? ''), em: String(d.em ?? '') };
  }
  return out;
}

/** Pendência aberta de plano (falta corrigir com motivo de plano) de um lançamento. */
async function pendenciaDePlano(db: any, chave: string): Promise<{ id: string; reg: RegistroCobranca } | null> {
  const linhas = await paginar(() => db.from('catalogos').select('id, dados').eq('tipo', TIPO_REGISTRO_COBRANCA));
  for (const r of linhas) {
    const reg = r?.dados as RegistroCobranca;
    if (!ehRegistro(reg) || reg.fechadaEm || reg.pendencia.chave !== chave) continue;
    if (!reg.pendencia.motivos?.some(m => m.campo === 'plano')) continue;
    return { id: String(r.id), reg };
  }
  return null;
}

/** "O app está certo — corrigir no sistema": grava a decisão. A pendência segue aberta até o plano do sistema mudar. */
export async function registrarDecisaoPlanoCobranca(db: any, chave: string, usuario: string, agora: Date): Promise<void> {
  const alvo = await pendenciaDePlano(db, chave);
  if (!alvo) throw new Error('Pendência de plano não encontrada.');
  const motivo = alvo.reg.pendencia.motivos!.find(m => m.campo === 'plano')!;
  const id = alvo.reg.pendencia.evidenciaId;
  // Uma decisão por lançamento: a nova substitui a anterior.
  const { error: erroApagar } = await db.from('catalogos').delete().eq('tipo', TIPO_DECISAO_PLANO_COBRANCA).eq('dados->>evidenciaId', id);
  if (erroApagar) throw new Error('Não foi possível gravar a decisão.');
  const { error } = await db.from('catalogos').insert({ tipo: TIPO_DECISAO_PLANO_COBRANCA, posicao: 0,
    dados: { evidenciaId: id, decisao: 'app_certo', planoApp: motivo.planoApp ?? '', planoSistema: motivo.planoSistema ?? '', usuario, em: agora.toISOString() } });
  if (error) throw new Error('Não foi possível gravar a decisão.');
}

/** "O sistema está certo — corrigir no app": troca o plano do lançamento no app pelo plano do sistema e fecha a pendência.
 *  Conferência de versão: se o lançamento mudou no meio, nada é gravado. Registra quem decidiu. */
export async function corrigirPlanoNoAppCobranca(db: any, chave: string, usuario: string, agora: Date): Promise<{ planoNovo: string }> {
  const alvo = await pendenciaDePlano(db, chave);
  if (!alvo) throw new Error('Pendência de plano não encontrada.');
  const motivo = alvo.reg.pendencia.motivos!.find(m => m.campo === 'plano')!;
  const planoNovo = String(motivo.planoSistema ?? '');
  if (!planoNovo) throw new Error('O sistema não tem um plano correspondente para aplicar no app.');
  const id = alvo.reg.pendencia.evidenciaId;
  const { data: linhas, error: erroLer } = await db.from('movimentos').select('id, updated_at, dados').eq('id', id);
  if (erroLer) throw new Error('Não foi possível ler o lançamento.');
  const atual = (linhas ?? [])[0] as { updated_at: string; dados: Record<string, any> } | undefined;
  if (!atual) throw new Error('Lançamento não encontrado no app.');
  const planoAnterior = String(atual.dados?.planoContas ?? '');
  const { data: gravados, error } = await db.from('movimentos')
    .update({ dados: { ...atual.dados, planoContas: planoNovo }, updated_at: agora.toISOString() })
    .eq('id', id).eq('updated_at', atual.updated_at).select('id');
  if (error) throw new Error('Não foi possível trocar o plano no app.');
  if (!(gravados ?? []).length) throw new Error('O lançamento mudou no meio: atualize a tela e tente de novo.');
  // Registro da decisão e fechamento da pendência (o histórico fica).
  const registro: RegistroCobranca = { ...alvo.reg, fechadaEm: agora.toISOString(), motivoFechamento: `corrigido no app por ${usuario}` };
  const { error: erroFechar } = await db.from('catalogos').update({ dados: registro }).eq('id', alvo.id);
  if (erroFechar) throw new Error('O plano foi trocado, mas a pendência não foi fechada. Atualize a tela.');
  const { error: erroDecisao } = await db.from('catalogos').insert({ tipo: TIPO_DECISAO_PLANO_COBRANCA, posicao: 0,
    dados: { evidenciaId: id, decisao: 'sistema_certo', planoApp: planoAnterior, planoSistema: planoNovo, usuario, em: agora.toISOString() } });
  if (erroDecisao) console.warn('[cobranca-baixas] decisão não registrada');
  return { planoNovo };
}
