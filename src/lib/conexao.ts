// Mensagens de conexão: erro de login (rede × credencial × outro) e estado da conexão com o servidor (barra superior e
// faixa de aviso usam o MESMO estado, então não discordam).
import { useEffect, useSyncExternalStore } from 'react';

export const MSG_SEM_CONEXAO = 'Sem conexão com a internet. Verifique sua rede e tente de novo.';
export const MSG_CREDENCIAL = 'Telefone ou senha incorretos.';
export const MSG_ERRO_LOGIN = 'Não foi possível entrar agora. Tente novamente em instantes.';

export type TipoErroLogin = 'rede' | 'credencial' | 'outro';

/** Tipo do erro do signInWithPassword (ou do que ele lançou):
 *  - rede: AuthRetryableFetchError, falha de fetch (sem status HTTP) ou navegador offline;
 *  - credencial: status 400 ou código invalid_credentials;
 *  - outro: qualquer outro status (ex.: 429, 500). */
export function tipoErroLogin(erro: unknown, online: boolean = typeof navigator === 'undefined' ? true : navigator.onLine !== false): TipoErroLogin {
  const e = (erro ?? {}) as { name?: string; status?: number; code?: string; message?: string; __isAuthError?: boolean };
  const mensagem = String(e.message ?? '');
  if (!online) return 'rede';
  if (e.name === 'AuthRetryableFetchError' || e.name === 'TypeError' || /failed to fetch|networkerror|network request failed|load failed|fetch failed/i.test(mensagem)) return 'rede';
  if (e.code === 'invalid_credentials' || e.status === 400 || /invalid login credentials/i.test(mensagem)) return 'credencial';
  if (!e.status) return 'rede'; // sem status HTTP: a requisição nem chegou ao servidor
  return 'outro';
}

export function mensagemErroLogin(erro: unknown, online?: boolean): string {
  const tipo = tipoErroLogin(erro, online);
  return tipo === 'rede' ? MSG_SEM_CONEXAO : tipo === 'credencial' ? MSG_CREDENCIAL : MSG_ERRO_LOGIN;
}

// ---------- Estado da conexão (um só para o app) ----------
// conectado: o último contato com o servidor deu certo · sem_conexao: navegador offline ou a última verificação/chamada
// falhou · reconectando: verificação em andamento depois de uma falha. Começa "conectado" (igual ao HTML do servidor);
// o estado real só é lido depois de montar. Nada aqui bloqueia a tela nem apaga dados.
export type EstadoConexao = 'conectado' | 'sem_conexao' | 'reconectando';
type Instantaneo = { estado: EstadoConexao; voltou: boolean };

export const INTERVALO_VERIFICACAO_MS = 30_000;
export const TIMEOUT_VERIFICACAO_MS = 5_000;
export const DURACAO_RESTABELECIDA_MS = 4_000;
const INICIAL: Instantaneo = { estado: 'conectado', voltou: false };

let atual: Instantaneo = INICIAL;
const ouvintes = new Set<() => void>();
const aoReconectarFns = new Set<() => void>();
let timerVoltou: ReturnType<typeof setTimeout> | null = null;
let verificando: Promise<void> | null = null;
// Cada falha nova invalida a verificação em andamento: o resultado dela não pode marcar "Conectado" depois de um offline.
let geracao = 0;

function definir(prox: Instantaneo) {
  if (prox.estado === atual.estado && prox.voltou === atual.voltou) return;
  atual = prox;
  for (const f of ouvintes) f();
}

export function estadoConexao(): Instantaneo { return atual; }

/** Falha de rede (navegador offline, verificação ou chamada de dados sem resposta): "Sem conexão" na hora. */
export function marcarSemConexao() {
  geracao++;
  verificando = null;
  if (timerVoltou) { clearTimeout(timerVoltou); timerVoltou = null; }
  definir({ estado: 'sem_conexao', voltou: false });
}

/** Contato com o servidor deu certo. Vindo de falha: "Conexão restabelecida" por 4 s e recarga dos dados da tela. */
export function marcarConectado() {
  const vinhaDeFalha = atual.estado !== 'conectado';
  if (!vinhaDeFalha) return;
  definir({ estado: 'conectado', voltou: true });
  if (timerVoltou) clearTimeout(timerVoltou);
  timerVoltou = setTimeout(() => { timerVoltou = null; definir({ ...atual, voltou: false }); }, DURACAO_RESTABELECIDA_MS);
  for (const f of aoReconectarFns) { try { f(); } catch (e) { console.error('[conexão] recarga ao reconectar', e); } }
}

/** Registra o que fazer ao reconectar (ex.: recarregar os dados da tela atual). Devolve a função para remover. */
export function aoReconectar(fn: () => void): () => void { aoReconectarFns.add(fn); return () => { aoReconectarFns.delete(fn); }; }

const urlSupabase = () => String((import.meta as any).env?.VITE_SUPABASE_URL ?? '').replace(/\/+$/, '');
const chaveSupabase = () => String((import.meta as any).env?.VITE_SUPABASE_PUBLISHABLE_KEY ?? '');
/** Endpoint de saúde do Supabase (serviço de autenticação): resposta leve, sem dados. */
export const urlSaude = (base = urlSupabase()) => (base ? `${base}/auth/v1/health` : '');

/** Verificação leve com o servidor: GET em /auth/v1/health com a chave pública e timeout de 5 s. Qualquer resposta HTTP
 *  conta como contato (o servidor respondeu); erro de rede ou timeout contam como falha. */
export async function verificarServidor(fetchFn: typeof fetch, url = urlSaude(), chave = chaveSupabase(), timeoutMs = TIMEOUT_VERIFICACAO_MS): Promise<boolean> {
  if (!url) return true; // sem servidor configurado (ex.: testes, modo local): não há o que verificar
  const controle = new AbortController();
  const tempo = setTimeout(() => controle.abort(), timeoutMs);
  try {
    await Promise.race([
      fetchFn(url, { method: 'GET', headers: chave ? { apikey: chave } : undefined, cache: 'no-store', signal: controle.signal }),
      new Promise((_, rejeitar) => controle.signal.addEventListener('abort', () => rejeitar(new Error('timeout')))),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(tempo);
  }
}

let fetchOriginal: typeof fetch | null = null;
// Nos testes automatizados não há servidor: a verificação padrão não chama a rede (cada teste define a sua).
const emTeste = () => (import.meta as any).env?.MODE === 'test';
const verificadorPadrao = () => (emTeste() ? Promise.resolve(true) : verificarServidor(fetchOriginal ?? fetch));
let verificador: () => Promise<boolean> = verificadorPadrao;
/** Troca a verificação (testes). */
export function definirVerificador(fn: () => Promise<boolean>) { verificador = fn; }

/** Verifica agora (no intervalo, ao voltar o foco e ao voltar online). Durante a verificação depois de uma falha:
 *  "Reconectando". Navegador offline: "Sem conexão" sem chamar o servidor. */
export function verificarConexao(): Promise<void> {
  if (verificando) return verificando;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) { marcarSemConexao(); return Promise.resolve(); }
  if (atual.estado !== 'conectado') definir({ estado: 'reconectando', voltou: false });
  const minha = geracao;
  const tarefa: Promise<void> = verificador().then(ok => {
    if (minha !== geracao) return; // houve uma falha depois que esta verificação começou: resultado descartado
    if (ok && !(typeof navigator !== 'undefined' && navigator.onLine === false)) marcarConectado(); else marcarSemConexao();
  }, () => { if (minha === geracao) marcarSemConexao(); })
    .finally(() => { if (verificando === tarefa) verificando = null; });
  verificando = tarefa;
  return tarefa;
}

/** Chamadas de dados ao Supabase passam a avisar o estado: erro de rede → "Sem conexão" na hora; qualquer resposta →
 *  servidor alcançado. Instalado uma vez no navegador (embrulha window.fetch; o cliente gerado chama fetch a cada pedido). */
function instalarDetectorDeFalhas() {
  if (typeof window === 'undefined' || fetchOriginal || emTeste()) return;
  fetchOriginal = window.fetch.bind(window);
  const base = urlSupabase();
  window.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url;
    const doServidor = !!base && url.startsWith(base);
    try {
      const resposta = await fetchOriginal!(entrada as any, init);
      if (doServidor) marcarConectado();
      return resposta;
    } catch (erro: any) {
      if (doServidor && erro?.name !== 'AbortError') marcarSemConexao();
      throw erro;
    }
  }) as typeof fetch;
}

let usuarios = 0;
let pararMonitor: (() => void) | null = null;
/** Liga o monitor (uma vez para o app, mesmo com vários componentes usando o estado). */
function iniciarMonitor(): () => void {
  usuarios++;
  if (usuarios === 1 && typeof window !== 'undefined') {
    instalarDetectorDeFalhas();
    const offline = () => marcarSemConexao();
    const online = () => { void verificarConexao(); };
    const foco = () => { if (typeof document === 'undefined' || document.visibilityState !== 'hidden') void verificarConexao(); };
    window.addEventListener('offline', offline);
    window.addEventListener('online', online);
    window.addEventListener('focus', foco);
    document.addEventListener('visibilitychange', foco);
    const intervalo = setInterval(() => { void verificarConexao(); }, INTERVALO_VERIFICACAO_MS);
    // Primeira leitura real, depois de montar: navegador offline já marca; senão confere com o servidor.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) marcarSemConexao(); else void verificarConexao();
    pararMonitor = () => {
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', online);
      window.removeEventListener('focus', foco);
      document.removeEventListener('visibilitychange', foco);
      clearInterval(intervalo);
    };
  }
  return () => {
    usuarios = Math.max(0, usuarios - 1);
    if (usuarios === 0 && pararMonitor) { pararMonitor(); pararMonitor = null; }
  };
}

/** Estado da conexão para a tela (barra superior e faixa). `online` = conectado; `voltou` = "Conexão restabelecida". */
export function useConexao(): { estado: EstadoConexao; online: boolean; voltou: boolean } {
  const s = useSyncExternalStore(
    (f) => { ouvintes.add(f); return () => { ouvintes.delete(f); }; },
    () => atual,
    () => INICIAL, // servidor e hidratação: "Conectado"
  );
  useEffect(() => iniciarMonitor(), []);
  return { estado: s.estado, online: s.estado === 'conectado', voltou: s.voltou };
}

/** Só para testes: volta ao estado inicial. */
export function _reiniciarConexao() {
  if (pararMonitor) { pararMonitor(); pararMonitor = null; }
  usuarios = 0; verificando = null; atual = INICIAL; geracao++;
  if (timerVoltou) { clearTimeout(timerVoltou); timerVoltou = null; }
  aoReconectarFns.clear();
  verificador = verificadorPadrao;
}
