// Camada única de consulta ao banco (Supabase): classifica o erro real, tenta de novo automaticamente e monta a
// mensagem curta para a tela. Usada pelas buscas compartilhadas (lançamentos do mês, resumo do mês, resumo de saldos,
// cadastros, retiradas e fichas) — nenhuma tela trata isso sozinha.

export type MotivoErro = 'tempo esgotado' | 'sem conexão' | 'sem permissão' | 'erro no servidor' | 'erro inesperado';

/** Erro de uma consulta, com o motivo resumido e o que o Supabase devolveu (código/status/mensagem). */
export class ErroDeCarga extends Error {
  motivo: MotivoErro; detalhe: string; codigo?: string; status?: number; tentavel: boolean;
  constructor(p: { motivo: MotivoErro; detalhe: string; codigo?: string; status?: number; tentavel: boolean }) {
    super(`${p.motivo}: ${p.detalhe}`);
    this.name = 'ErroDeCarga';
    this.motivo = p.motivo; this.detalhe = p.detalhe; this.codigo = p.codigo; this.status = p.status; this.tentavel = p.tentavel;
  }
}

const texto = (v: unknown) => String(v ?? '').trim();

/** Classifica o erro devolvido pelo Supabase (PostgrestError, resposta com status) ou pelo navegador (rede). */
export function classificarErro(e: any, status?: number): ErroDeCarga {
  if (e instanceof ErroDeCarga) return e;
  const codigo = texto(e?.code) || undefined;
  const st = Number(status ?? e?.status ?? e?.statusCode) || undefined;
  const msg = [texto(e?.message), texto(e?.details), texto(e?.hint)].filter(Boolean).join(' · ') || texto(e) || 'sem detalhe';
  const m = msg.toLowerCase();
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  // Postgres 57014 = statement timeout ("canceling statement due to statement timeout"); 504/408 = gateway/timeout.
  if (codigo === '57014' || st === 504 || st === 408 || /statement timeout|canceling statement|timed? ?out|timeout/.test(m)) {
    return new ErroDeCarga({ motivo: 'tempo esgotado', detalhe: msg, codigo, status: st, tentavel: true });
  }
  if (offline || /failed to fetch|networkerror|network request failed|load failed|fetch failed|err_network|err_internet/.test(m) || (e?.name === 'TypeError' && /fetch/.test(m))) {
    return new ErroDeCarga({ motivo: 'sem conexão', detalhe: msg, codigo, status: st, tentavel: true });
  }
  if (st === 401 || st === 403 || codigo === '42501' || codigo === 'PGRST301' || /jwt|permission denied|not authorized/.test(m)) {
    return new ErroDeCarga({ motivo: 'sem permissão', detalhe: msg, codigo, status: st, tentavel: false });
  }
  if ((st && st >= 500) || /^5\d\d$/.test(texto(codigo)) || codigo === '53300' || codigo === '57P01' || /internal server error|bad gateway|service unavailable|too many connections/.test(m)) {
    return new ErroDeCarga({ motivo: 'erro no servidor', detalhe: msg, codigo, status: st, tentavel: true });
  }
  return new ErroDeCarga({ motivo: 'erro inesperado', detalhe: msg, codigo, status: st, tentavel: true });
}

/** Resposta do Supabase ({ data, error, status }) com erro → ErroDeCarga (com o status HTTP). */
export function erroDaResposta(r: { error: any; status?: number }): ErroDeCarga {
  return classificarErro(r.error, r.status);
}

/** A função do banco (RPC) não existe: só aí a tela pode cair no cálculo de reserva. Tempo esgotado, rede ou 500 NÃO
 *  são "função ausente" (antes, qualquer falha passava a usar o cálculo pesado pelo resto da sessão). */
export function funcaoAusente(e: any, status?: number): boolean {
  const codigo = texto(e?.code);
  const m = texto(e?.message).toLowerCase();
  return codigo === 'PGRST202' || codigo === '42883' || (Number(status) === 404 && !codigo) || /could not find the function|function .* does not exist/.test(m);
}

/** Esperas antes de cada nova tentativa (ms): 2 novas tentativas, depois de 1 s e de 3 s. */
export const ESPERAS_TENTATIVA: number[] = [1000, 3000];
const esperar = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/** Executa a consulta; em erro tentável (tempo esgotado, rede, servidor), tenta de novo após 1 s e após 3 s antes de
 *  desistir. Erro de permissão não é repetido. Devolve sempre um ErroDeCarga quando falha. */
export async function comTentativas<T>(fn: () => Promise<T>, esperas: number[] = ESPERAS_TENTATIVA): Promise<T> {
  let ultimo: ErroDeCarga | undefined;
  for (let i = 0; i <= esperas.length; i++) {
    try { return await fn(); }
    catch (e) {
      ultimo = classificarErro(e);
      if (!ultimo.tentavel || i === esperas.length) break;
      await esperar(esperas[i]!);
    }
  }
  throw ultimo!;
}

/** "Não foi possível carregar <o quê>: tempo esgotado." */
export const mensagemDeCarga = (oQue: string, e: unknown) => `Não foi possível carregar ${oQue}: ${classificarErro(e).motivo}.`;
