// Alerta de planilha SISGP parada: o robô que grava as abas "Receitas Sisgp", "Despesas Sisgp" e "Programação Sisgp" pode
// falhar e deixar a planilha do mês sem mudar. As importações do app continuam "ok" (criadas = 0) e ninguém percebe.
// Aqui só há aviso: cada execução compara a leitura ("lidas"; na Programação, os títulos da aba inteira) com a execução
// anterior do mesmo mês e guarda a última mudança; o banner aparece quando TODAS as abas com leitura estão paradas há mais
// de HORAS_UTEIS_ALERTA horas úteis (seg–sáb, 08:00–19:00 Brasília). Não muda regra de importação nem dado.
// Módulo sem imports de servidor: a tela usa os textos e o servidor passa o banco (db) como parâmetro.

export type FontePlanilhaSisgp = 'receitas' | 'despesas' | 'programacao';
export const FONTES_PLANILHA_SISGP: readonly FontePlanilhaSisgp[] = ['receitas', 'despesas', 'programacao'];

/** Execuções a menos disto da atual são da mesma rodada (a Programação roda uma empresa por chamada): não servem de base. */
export const JANELA_MESMA_RODADA_MS = 30 * 60_000;
/** Horas úteis sem mudança a partir das quais o banner aparece. */
export const HORAS_UTEIS_ALERTA = 4;
/** Expediente (Brasília) em que o banner pode aparecer e as horas contam. */
export const INICIO_EXPEDIENTE = 8;
export const FIM_EXPEDIENTE = 19;
const FUSO_MS = 3 * 3_600_000; // Brasília = UTC−3 (sem horário de verão)
/** Registros lidos do histórico para achar a execução anterior e a última mudança. */
export const LIMITE_HISTORICO_PLANILHA = 40;

export const TEXTO_BANNER_PLANILHA = (desde: string) =>
  `A planilha do SISGP não foi atualizada desde ${formatarDataHoraBrasilia(desde)}. Receitas e baixas recentes podem estar faltando no app.`;
export const textoAvisoPlanilha = (desde: string) => `Planilha sem alteração desde ${formatarDataHoraBrasilia(desde)}`;

/** Campos que as execuções de receitas, despesas e programação passam a guardar (opcionais: registros antigos não têm). */
export type CamposPlanilhaSisgp = {
  /** Quando a leitura mudou pela última vez (ISO). Null quando a execução não leu a aba (erro, desligada). */
  ultimaMudancaPlanilha?: string | null;
  /** "Planilha sem alteração desde …" quando a leitura é igual à da execução anterior, em dia útil. */
  avisoPlanilha?: string | null;
  /** Data de modificação do arquivo no Google Drive, quando a credencial permite ler (ISO). Só informativa: a exportação do
   *  app grava outras abas no mesmo arquivo, então ela muda mesmo com as abas do SISGP paradas. */
  planilhaModificadaEm?: string | null;
};

/** Campos de um registro do histórico usados aqui (o resto do registro não importa). */
export type RegistroLeituraPlanilha = {
  em?: unknown; mes?: unknown; status?: unknown; lidas?: unknown; lidasDaAba?: unknown; ultimaMudancaPlanilha?: unknown; execucaoId?: unknown;
};

const STATUS_SEM_LEITURA = new Set(['erro', 'em_andamento', 'interrompida', 'desligada']);

/** O que a execução leu da aba: "lidas" (receitas e despesas) ou os títulos da aba inteira (programação). Null: não leu. */
export function leituraDoRegistro(fonte: FontePlanilhaSisgp, r: RegistroLeituraPlanilha | null | undefined): number | null {
  if (!r || STATUS_SEM_LEITURA.has(String(r.status ?? ''))) return null;
  const v = Number(fonte === 'programacao' ? r.lidasDaAba : r.lidas);
  return Number.isFinite(v) && v > 0 ? v : null;
}

const instante = (v: unknown): number | null => {
  const t = Date.parse(String(v ?? ''));
  return Number.isFinite(t) ? t : null;
};
/** Data "de parede" de Brasília (os campos UTC do Date guardam a hora local). */
const brasilia = (t: number) => new Date(t - FUSO_MS);

/** Segunda a sábado, no horário de Brasília. */
export function diaUtilBrasilia(agora: Date): boolean {
  return brasilia(agora.getTime()).getUTCDay() !== 0;
}

/** Dia útil e entre 08:00 e 19:00 de Brasília. */
export function dentroDoExpediente(agora: Date): boolean {
  const b = brasilia(agora.getTime());
  const h = b.getUTCHours() + b.getUTCMinutes() / 60;
  return b.getUTCDay() !== 0 && h >= INICIO_EXPEDIENTE && h < FIM_EXPEDIENTE;
}

/** Horas de expediente (seg–sáb, 08:00–19:00 Brasília) entre dois instantes. Noite e domingo não contam. */
export function horasUteisEntre(inicio: Date, fim: Date): number {
  const a = inicio.getTime(), b = fim.getTime();
  if (!(b > a)) return 0;
  let total = 0;
  // Meia-noite de Brasília do dia do início, em UTC; um dia por volta (no máximo ~2 meses, para não girar à toa).
  const b0 = brasilia(a);
  let dia = Date.UTC(b0.getUTCFullYear(), b0.getUTCMonth(), b0.getUTCDate()) + FUSO_MS;
  for (let i = 0; dia < b && i < 62; i++, dia += 24 * 3_600_000) {
    if (new Date(dia - FUSO_MS).getUTCDay() === 0) continue;
    const ini = Math.max(a, dia + INICIO_EXPEDIENTE * 3_600_000);
    const fimDia = Math.min(b, dia + FIM_EXPEDIENTE * 3_600_000);
    if (fimDia > ini) total += fimDia - ini;
  }
  return total / 3_600_000;
}

/** dd/mm/aaaa hh:mm em Brasília. Texto vazio quando a data não é válida. */
export function formatarDataHoraBrasilia(iso: string | null | undefined): string {
  const t = instante(iso);
  if (t === null) return '';
  const b = brasilia(t);
  const d2 = (n: number) => String(n).padStart(2, '0');
  return `${d2(b.getUTCDate())}/${d2(b.getUTCMonth() + 1)}/${b.getUTCFullYear()} ${d2(b.getUTCHours())}:${d2(b.getUTCMinutes())}`;
}

/** Registros com leitura, do mais recente para o mais antigo. */
function comLeitura(fonte: FontePlanilhaSisgp, historico: readonly RegistroLeituraPlanilha[]) {
  return historico
    .map(r => ({ r, t: instante(r.em), leitura: leituraDoRegistro(fonte, r) }))
    .filter((x): x is { r: RegistroLeituraPlanilha; t: number; leitura: number } => x.t !== null && x.leitura !== null)
    .sort((x, y) => y.t - x.t);
}

/** Última mudança a partir de um registro: a gravada nele; em registro antigo (sem o campo), a execução mais antiga da
 *  sequência seguida de leituras iguais (a primeira vez que este valor foi visto). */
function ultimaMudancaDesde(lista: ReturnType<typeof comLeitura>, indice: number): string {
  const gravada = lista[indice]!.r.ultimaMudancaPlanilha;
  if (instante(gravada) !== null) return String(gravada);
  let k = indice;
  while (k + 1 < lista.length && lista[k + 1]!.leitura === lista[indice]!.leitura) k++;
  return new Date(lista[k]!.t).toISOString();
}

/** Compara a leitura desta execução com a anterior do mesmo mês (o histórico já vem filtrado pelo mês). Leitura igual:
 *  mantém a última mudança e, em dia útil, devolve o aviso. Diferente (ou sem anterior): a mudança é agora. Sem leitura
 *  (erro, desligada): nada. */
export function avaliarMudancaPlanilha(p: {
  fonte: FontePlanilhaSisgp; atual: number | null; agora: Date; historico: readonly RegistroLeituraPlanilha[]; execucaoId?: string | null;
}): { ultimaMudancaPlanilha: string | null; avisoPlanilha: string | null } {
  if (p.atual === null || !(p.atual > 0)) return { ultimaMudancaPlanilha: null, avisoPlanilha: null };
  const limite = p.agora.getTime() - JANELA_MESMA_RODADA_MS;
  const anteriores = comLeitura(p.fonte, p.historico.filter(r => !p.execucaoId || r.execucaoId !== p.execucaoId)).filter(x => x.t < limite);
  const agoraIso = p.agora.toISOString();
  if (!anteriores.length || anteriores[0]!.leitura !== p.atual) return { ultimaMudancaPlanilha: agoraIso, avisoPlanilha: null };
  const desde = ultimaMudancaDesde(anteriores, 0);
  return { ultimaMudancaPlanilha: desde, avisoPlanilha: diaUtilBrasilia(p.agora) ? textoAvisoPlanilha(desde) : null };
}

export type AlertaPlanilhaSisgp = {
  mostrar: boolean;
  /** Última mudança da planilha (a mais recente entre as abas paradas), ISO. */
  desde: string | null;
  texto: string | null;
  /** Por aba: a última mudança vista e as horas úteis desde então (para a tela e os testes). */
  fontes: { fonte: FontePlanilhaSisgp; desde: string; horasUteis: number }[];
};
export const SEM_ALERTA_PLANILHA: AlertaPlanilhaSisgp = { mostrar: false, desde: null, texto: null, fontes: [] };

/** Banner: no expediente, quando TODAS as abas com leitura no mês estão sem mudança há mais de HORAS_UTEIS_ALERTA horas
 *  úteis. Uma aba sozinha parada pode ser só um período calmo (poucas despesas); o robô parado congela todas. */
export function alertaPlanilhaParada(p: { porFonte: Partial<Record<FontePlanilhaSisgp, readonly RegistroLeituraPlanilha[]>>; agora: Date }): AlertaPlanilhaSisgp {
  const fontes: AlertaPlanilhaSisgp['fontes'] = [];
  for (const fonte of FONTES_PLANILHA_SISGP) {
    const lista = comLeitura(fonte, p.porFonte[fonte] ?? []);
    if (!lista.length) continue;
    const desde = ultimaMudancaDesde(lista, 0);
    fontes.push({ fonte, desde, horasUteis: horasUteisEntre(new Date(desde), p.agora) });
  }
  if (!fontes.length || !dentroDoExpediente(p.agora) || !fontes.every(f => f.horasUteis > HORAS_UTEIS_ALERTA)) return { ...SEM_ALERTA_PLANILHA, fontes };
  const desde = fontes.map(f => f.desde).sort().at(-1)!;
  return { mostrar: true, desde, texto: TEXTO_BANNER_PLANILHA(desde), fontes };
}

// ---------- Leituras no banco (o servidor passa o db) ----------

/** Só os campos usados aqui: o registro da Programação traz listas grandes de ações e pendências. */
const CAMPOS_LEITURA = 'em:dados->>em,mes:dados->>mes,status:dados->>status,lidas:dados->lidas,lidasDaAba:dados->lidasDaAba,ultimaMudancaPlanilha:dados->>ultimaMudancaPlanilha,execucaoId:dados->>execucaoId';

/** Execuções do mês (mais recentes primeiro). Falha na leitura: erro (quem chama decide; a importação não cai). */
export async function carregarLeiturasDoMes(db: any, tipo: string, mes: string, limite = LIMITE_HISTORICO_PLANILHA): Promise<RegistroLeituraPlanilha[]> {
  const { data, error } = await db.from('catalogos').select(CAMPOS_LEITURA).eq('tipo', tipo).eq('dados->>mes', mes)
    .order('created_at', { ascending: false }).limit(limite);
  if (error) throw new Error('Não foi possível ler o histórico para comparar a planilha.');
  return (data ?? []) as RegistroLeituraPlanilha[];
}

/** Acrescenta ao resultado a última mudança e o aviso. Qualquer falha aqui deixa o resultado como veio (só sem o aviso). */
export async function marcarMudancaPlanilha<T extends RegistroLeituraPlanilha & CamposPlanilhaSisgp>(p: {
  db: any; tipo: string; fonte: FontePlanilhaSisgp; resultado: T; agora: Date;
}): Promise<T & CamposPlanilhaSisgp> {
  const atual = leituraDoRegistro(p.fonte, p.resultado);
  if (atual === null) return { ...p.resultado, ultimaMudancaPlanilha: null, avisoPlanilha: null };
  try {
    const historico = await carregarLeiturasDoMes(p.db, p.tipo, String(p.resultado.mes ?? ''));
    const execucaoId = typeof p.resultado.execucaoId === 'string' ? p.resultado.execucaoId : null;
    return { ...p.resultado, ...avaliarMudancaPlanilha({ fonte: p.fonte, atual, agora: p.agora, historico, execucaoId }) };
  } catch {
    return p.resultado;
  }
}

/** Data de modificação do arquivo no Drive; null quando a credencial não permite ou a chamada falha (nunca lança). */
export async function lerModificacaoPlanilha(g: { modificadaEm?: (id: string) => Promise<string | null> } | null | undefined, planilhaId: string | null | undefined): Promise<string | null> {
  if (!g || !planilhaId || typeof g.modificadaEm !== 'function') return null;
  try { return (await g.modificadaEm(planilhaId)) ?? null; } catch { return null; }
}
