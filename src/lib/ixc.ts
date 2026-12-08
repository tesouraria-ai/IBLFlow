// IXC Provedor · teste de conexão SÓ DE LEITURA (sem gravar nada no IXC nem no banco do app).
// Documentação: https://wikiapiprovedor.ixcsoft.com.br/
//  - Autenticação: Authorization: Basic base64("<id do usuário>:<token>"); base https://HOST/webservice/v1/<recurso>
//    (formulario.php?form=fn_apagar, exemplos de código).
//  - Listagem: POST com cabeçalho "ixcsoft: listar" e corpo { qtype, query, oper, page, rp, sortname, sortorder,
//    grid_param } (mesma página; grid_param em recursos_api.php, "Filtros da grid - API"). Resposta: "registros".
// Cuidados: só presente/ausente dos secrets, nomes de filial/conta e quantidades no resultado; o cadastro de filial é
// descartado além de id, nome e ativo (ele guarda senhas e tokens de nota fiscal), e o de contas além de id, nome e
// tipo_conta; das baixas, só códigos (conta, tipo_recebimento) e quantidades; nunca registra URL, cabeçalhos,
// usuário ou token, nem devolve mensagens de erro de rede (podem conter a URL).

import { CAMPOS_BAIXA } from './ixc-campos';

/** Nomes dos secrets de cada acesso, em ordem de preferência (o primeiro que existir é usado). IBL: os nomes novos
 *  IXC_IBL_NET_* e, se não existirem, os antigos IXC_URL / IXC_USER_ID / IXC_TOKEN. */
export type AcessoIxc = { chave: 'ibl' | 'mlnet'; nome: string; envUrl: readonly string[]; envUsuario: readonly string[]; envToken: readonly string[] };
export const ACESSOS_IXC: readonly AcessoIxc[] = [
  { chave: 'ibl', nome: 'IBL / NET PARA', envUrl: ['IXC_IBL_NET_URL', 'IXC_URL'], envUsuario: ['IXC_IBL_NET_USER_ID', 'IXC_USER_ID'], envToken: ['IXC_IBL_NET_TOKEN', 'IXC_TOKEN'] },
  { chave: 'mlnet', nome: 'ML NET', envUrl: ['IXC_ML_NET_URL'], envUsuario: ['IXC_ML_NET_USER_ID'], envToken: ['IXC_ML_NET_TOKEN'] },
];

/** Valor e NOME do primeiro secret preenchido da lista (o nome não é sigiloso; o valor nunca vai para o resultado). */
function lerSecret(env: Env, nomes: readonly string[]): { valor?: string; nome: string | null } {
  for (const n of nomes) { const v = env[n]; if (v && v.trim()) return { valor: v, nome: n }; }
  return { nome: null };
}
export function secretsDoAcesso(acesso: AcessoIxc, env: Env) {
  const url = lerSecret(env, acesso.envUrl); const usuario = lerSecret(env, acesso.envUsuario); const token = lerSecret(env, acesso.envToken);
  return { url: url.valor, usuario: usuario.valor, token: token.valor, nomes: { url: url.nome, usuario: usuario.nome, token: token.nome } };
}

/** Mensagem quando o IXC recusa o IP de origem (ex.: "Seu IP não está liberado para efetuar login!"). */
export const MENSAGEM_IP_RECUSADO = 'O IXC recusou o IP do servidor do app. É preciso liberar este IP no IXC ou usar um usuário de API sem restrição de IP.';
/** Bloqueio de IP: a mensagem do IXC contém a frase "IP não está liberado" (com ou sem acento, inclusive escapada como
 *  \u00e3 no JSON). Só vale para respostas SEM "registros" (ver listar): uma lista com "tipo_pix" e "liberado":"S" é
 *  sucesso, não bloqueio. */
export function respostaDeIpRecusado(corpo: string): boolean {
  const t = String(corpo ?? '').replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return /\bip\s+nao\s+esta\s+liberado/.test(t);
}

export const TEMPO_LIMITE_MS = 15_000;
/** Registros por página nas listagens paginadas e limite de páginas (proteção contra laço infinito). */
export const POR_PAGINA = 1000;
export const MAX_PAGINAS = 50;

export type Presenca = 'presente' | 'ausente';
export type Filial = { id: string; nome: string; ativo: boolean };
/** Conta do cadastro "contas": tipo_conta C = Caixa, B = Banco, D = Dividendos (form=contas). */
export type ContaIxc = { id: string; nome: string; tipo: string };
export const ROTULO_TIPO_CONTA: Record<string, string> = { C: 'Caixa', B: 'Banco', D: 'Dividendos' };
/** tipo_recebimento da baixa (form=fn_areceber_baixas). */
export const ROTULO_TIPO_RECEBIMENTO: Record<string, string> = { D: 'Dinheiro', H: 'Cheque', C: 'Cartão de crédito', CD: 'Cartão de débito', DP: 'Depósito', P: 'Pix', T: 'Transferência', B: 'Boleto', DC: 'Débito em conta' };
export type BaixasPorTipo = { tipo: string; quantidade: number };
export type BaixasPorTipoEConta = { tipo: string; conta: string; quantidade: number };
export type BaixasPorConta = { conta: string; quantidade: number };
export type ResultadoAcesso = {
  acesso: string;
  secrets: { url: Presenca; usuario: Presenca; token: Presenca };
  /** Nome do secret lido em cada campo (null = nenhum existe). */
  secretsUsados?: { url: string | null; usuario: string | null; token: string | null };
  /** IP público de saída do servidor do app (ou "não foi possível obter"). */
  ipSaida?: string;
  /** O IXC respondeu que o IP de origem não está liberado. */
  ipRecusado?: boolean;
  /** Avisos (não são erros), ex.: sem permissão para listar filiais. */
  avisos?: string[];
  /** Diagnóstico das baixas: chamada sem filtro (só para ver se o recurso responde) e com o filtro de data do dia. */
  baixasDiagnostico?: { semFiltro: TentativaBaixas; comFiltro: (TentativaBaixas & { formato: string })[]; formatoQueFuncionou: string | null };
  filiais?: Filial[];
  contasPagarEmAberto?: Contagem;
  baixasNoDia?: Contagem & { porConta: BaixasPorConta[]; porTipo: BaixasPorTipo[]; porTipoEConta: BaixasPorTipoEConta[]; campoConta: string | null; formatoData: string | null; camposDaBaixa?: string[] };
  contas?: ContaIxc[];
  /** Diagnóstico da URL e das chamadas, sem o host (trocado por "HOST"), sem usuário e sem token. */
  diagnosticoUrl?: DiagnosticoUrl;
  diagnosticoCredencial?: DiagnosticoCredencial;
  chamadas?: DiagnosticoChamada[];
  erros: string[];
};
export type TentativaBaixas = { resultado: 'ok' | 'erro'; quantidade?: number; total?: number; erro?: string; semPermissao?: boolean };
export type DiagnosticoUrl = { esquema: string; terminaComBarra: boolean; contemWebservice: boolean; caminhoNoSecret: string; caminhos: Record<string, string> };
export type DiagnosticoChamada = { recurso: string; metodo: 'POST'; caminho: string; status: number; contentType: string; redirecionado: boolean; caminhoFinal?: string; inicioCorpo: string };
/** Quantas chamadas o diagnóstico guarda por acesso. */
export const MAX_CHAMADAS_DIAGNOSTICO = 15;
/** `minimo`: passou do limite de páginas; a quantidade real é pelo menos esta. */
export type Contagem = { quantidade: number; minimo?: boolean };

export type Env = Record<string, string | undefined>;
export type RespostaBuscar = { ok: boolean; status: number; text: () => Promise<string>; headers?: { get(nome: string): string | null }; redirected?: boolean; url?: string };
export type Buscar = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal }) => Promise<RespostaBuscar>;

/** Única forma de listagem do cliente: POST com corpo JSON e "ixcsoft: listar", igual ao fn_apagar (fetch não envia corpo em GET).
 *  A rota fn_areceber_baixas faz estorno com DELETE no IXC: nela só a listagem é permitida; DELETE, PUT, PATCH e GET são
 *  recusados aqui, antes de sair do servidor. */
export const ROTA_SOMENTE_LEITURA = 'fn_areceber_baixas';
export const METODO_LISTAGEM = 'POST';
export function metodoDaRota(_recurso: string): 'POST' { return METODO_LISTAGEM; }
export function assertMetodoPermitido(recurso: string, metodo: string, cabecalhoIxcsoft = 'listar'): void {
  if (metodo !== METODO_LISTAGEM) throw new Error(`Método ${metodo} não é permitido na integração com o IXC (só a listagem por POST).`);
  if (cabecalhoIxcsoft !== 'listar') throw new Error(`${recurso}: só a listagem ("ixcsoft: listar") é permitida.`);
}

const presenca = (v?: string): Presenca => (v && v.trim() ? 'presente' : 'ausente');

/** Endereço base: só esquema, domínio e porta do secret + "/webservice/v1". Qualquer caminho, consulta ou âncora do
 *  secret é descartado (ex.: "https://HOST/app/login" → "https://HOST/webservice/v1"); usuário:senha antes do domínio
 *  também. Secret sem esquema: https. O diagnóstico continua mostrando o "Caminho no secret". */
export function urlBase(url: string): string {
  const p = partesUrl(url);
  const esquema = p.esquema === '(sem esquema)' ? 'https' : p.esquema;
  return `${esquema}://${p.host}/webservice/v1`;
}

/** Esquema, host (só para mascarar; nunca vai para o resultado) e caminho de uma URL, sem depender de URL() aceitar. */
function partesUrl(url: string): { esquema: string; host: string; caminho: string } {
  const m = /^\s*([a-z][a-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)/i.exec(url);
  // host = domínio e porta (sem "usuário:senha@", se houver)
  const semUsuario = (h: string) => h.slice(h.lastIndexOf('@') + 1);
  if (m) return { esquema: m[1]!.toLowerCase(), host: semUsuario(m[2]!), caminho: m[3]! };
  const sem = url.trim().replace(/[?#].*$/, ''); const i = sem.indexOf('/');
  return { esquema: '(sem esquema)', host: semUsuario(i >= 0 ? sem.slice(0, i) : sem), caminho: i >= 0 ? sem.slice(i) : '' };
}
/** URL com o esquema e o host trocados por "HOST" (outro host que não o do secret: "HOST(outro)"). */
export function caminhoComHost(url: string, hostDoSecret: string): string {
  const p = partesUrl(url);
  return `${p.host && p.host.toLowerCase() !== hostDoSecret.toLowerCase() ? 'HOST(outro)' : 'HOST'}${p.caminho}`;
}
/** Diagnóstico do secret da URL e dos caminhos chamados, sem o host. */
export function diagnosticarUrl(urlSecret: string, recursos: string[]): DiagnosticoUrl {
  const p = partesUrl(urlSecret);
  const base = urlBase(urlSecret);
  return {
    esquema: p.esquema, terminaComBarra: /\/\s*$/.test(urlSecret), contemWebservice: /\/webservice\/v1/i.test(urlSecret),
    caminhoNoSecret: `HOST${p.caminho}`, caminhos: Object.fromEntries(recursos.map(r => [r, caminhoComHost(`${base}/${r}`, p.host)])),
  };
}
/** Primeiros 120 caracteres do corpo, sem o host (→ HOST), sem URLs e sem sequências longas de letras e números (→ ***). */
export function trechoSeguro(corpo: string, hostDoSecret: string, segredos: string[] = [], limite = 120): string {
  let t = String(corpo ?? '');
  for (const s of segredos.filter(x => x && x.length >= 4)) t = t.split(s).join('***');
  if (hostDoSecret) t = t.replace(new RegExp(hostDoSecret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), 'HOST');
  t = t.replace(/[a-z][a-z0-9+.-]*:\/\/[^\s"'<>/]+/gi, 'HOST').replace(/[A-Za-z0-9]{20,}/g, '***').replace(/\s+/g, ' ').trim();
  return t.slice(0, limite);
}
/** Texto legível de uma resposta HTML: sem scripts, estilos, comentários e tags; entidades comuns decodificadas;
 *  espaços juntados. (O mascaramento vem depois, em trechoSeguro.) */
export function textoDeHtml(html: string): string {
  return String(html ?? '')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ').trim();
}
export const pareceHtml = (corpo: string, contentType = '') => /html/i.test(contentType) || /^\s*</.test(corpo);
/** Limite do texto mostrado de mensagens do IXC (HTML ou JSON de erro). */
export const LIMITE_MENSAGEM = 300;
/** Registro de diagnóstico de cada chamada (opcional). */
export type Registrar = (d: DiagnosticoChamada) => void;

/** Basic base64("<id>:<token>"); se o token já vier no formato "id:token", não repete o id. */
export function cabecalhoAutorizacao(usuario: string, token: string): string {
  return `Basic ${base64Utf8(montarCredencial(usuario, token))}`;
}

/** Credencial do Basic, igual à que funciona fora do app: o token copiado do IXC no formato "id:código" vai inteiro;
 *  token sem ":" recebe o usuário na frente. Espaços e quebras de linha no início/fim de usuário e token são removidos. */
export function montarCredencial(usuario: string, token: string): string {
  const t = String(token ?? '').trim(); const u = String(usuario ?? '').trim();
  return t.includes(':') ? t : `${u}:${t}`;
}
/** base64 dos bytes UTF-8 (o mesmo que `echo -n … | base64`). */
function base64Utf8(texto: string): string {
  let bin = '';
  for (const b of new TextEncoder().encode(texto)) bin += String.fromCharCode(b);
  return btoa(bin);
}

/** Diagnóstico da credencial: só sim/não e quantidades, nenhum valor. */
export type DiagnosticoCredencial = {
  usuarioSoNumero: boolean; tokenTemDoisPontos: boolean;
  /** null quando o token não tem ":". */
  numeroAntesDoisPontosIgualUsuario: boolean | null;
  espacosNoUsuario: boolean; espacosNoToken: boolean;
  credencialComUmDoisPontos: boolean; tamanhoCredencial: number;
};
export function diagnosticarCredencial(usuario: string, token: string): DiagnosticoCredencial {
  const u = String(usuario ?? ''); const t = String(token ?? '');
  const ut = u.trim(); const tt = t.trim();
  const cred = montarCredencial(u, t);
  const tem = tt.includes(':');
  return {
    usuarioSoNumero: /^\d+$/.test(ut), tokenTemDoisPontos: tem,
    numeroAntesDoisPontosIgualUsuario: tem ? tt.slice(0, tt.indexOf(':')).trim() === ut : null,
    espacosNoUsuario: u !== ut, espacosNoToken: t !== tt,
    credencialComUmDoisPontos: cred.split(':').length === 2, tamanhoCredencial: [...cred].length,
  };
}

/** Erro sem detalhes sensíveis (nunca a mensagem original, que pode conter a URL). */
export class ErroIxc extends Error {
  /** O IXC respondeu que o usuário da API não tem permissão para o recurso. */
  semPermissao = false;
  /** O IXC recusou o IP de origem (a mensagem já traz o texto original, mascarado). */
  ipRecusado = false;
  constructor(mensagem: string, semPermissao = false, ipRecusado = false) { super(mensagem); this.semPermissao = semPermissao; this.ipRecusado = ipRecusado; }
}
export const respostaSemPermissao = (texto: string) => /permiss/i.test(texto);
function erroSeguro(e: unknown): string {
  if (e instanceof ErroIxc) return e.message;
  if (e && typeof e === 'object' && (e as any).name === 'AbortError') return `tempo esgotado (${TEMPO_LIMITE_MS / 1000} s)`;
  return 'falha de conexão (rede ou certificado)';
}

export type ParametrosListagem = { qtype: string; query: string; oper: string; page?: number; rp?: number; sortname?: string; sortorder?: 'asc' | 'desc'; grid_param?: { TB: string; OP: string; P: string }[]; /** Tempo limite desta chamada (ms); padrão: TEMPO_LIMITE_MS. */ tempoLimiteMs?: number };
type RespostaListagem = { total?: number; registros: Record<string, unknown>[] };

/** Uma chamada de listagem (só leitura), com tempo limite. */
export async function listar(buscar: Buscar, base: string, autorizacao: string, recurso: string, p: ParametrosListagem, registrar?: Registrar, mascarar?: { host: string; segredos: string[] }): Promise<RespostaListagem> {
  const corpo: Record<string, string> = {
    qtype: p.qtype, query: p.query, oper: p.oper, page: String(p.page ?? 1), rp: String(p.rp ?? POR_PAGINA),
    sortname: p.sortname ?? p.qtype, sortorder: p.sortorder ?? 'asc',
  };
  if (p.grid_param?.length) corpo['grid_param'] = JSON.stringify(p.grid_param);
  const metodo = metodoDaRota(recurso);
  assertMetodoPermitido(recurso, metodo, 'listar');
  const controle = new AbortController();
  const timer = setTimeout(() => controle.abort(), p.tempoLimiteMs ?? TEMPO_LIMITE_MS);
  try {
    // Mesma chamada do fn_apagar: URL da rota sem query string; parâmetros no corpo JSON.
    const r = await buscar(`${base}/${recurso}`, {
      method: metodo,
      headers: { 'Content-Type': 'application/json', Authorization: autorizacao, ixcsoft: 'listar' },
      body: JSON.stringify(corpo), signal: controle.signal,
    });
    const corpoTexto = await r.text().catch(() => '');
    let json: any; let ehJson = false;
    try { json = JSON.parse(corpoTexto); ehJson = true; } catch { /* tratado abaixo */ }
    const host = mascarar?.host ?? partesUrl(base).host;
    const segredos = [autorizacao.replace(/^Basic\s+/i, ''), ...(mascarar?.segredos ?? [])];
    const contentType = r.headers?.get('content-type') ?? '';
    // Mensagem legível (mascarada): o texto do HTML (sem tags e estilos) ou o "message" de um JSON de erro.
    const ehHtml = !ehJson && pareceHtml(corpoTexto, contentType);
    const textoMensagem = ehHtml ? textoDeHtml(corpoTexto) : ehJson && json && typeof json.message === 'string' ? json.message : ehJson ? '' : corpoTexto;
    const mensagem = textoMensagem ? trechoSeguro(textoMensagem, host, segredos, LIMITE_MENSAGEM) : '';
    const comMensagem = (base: string) => (mensagem ? `${base}: ${mensagem}` : base);
    if (registrar) {
      // Resposta JSON com registros: só o resumo (os registros têm nomes, valores e históricos). Erro ou resposta que não
      // é JSON: os primeiros 120 caracteres, sem host, URLs, credenciais e sequências longas de letras e números.
      const resumoJson = r.ok && ehJson && json && Array.isArray(json.registros) ? `JSON: total=${json.total ?? '?'}, registros=${json.registros.length} (conteúdo omitido)` : null;
      registrar({
        recurso, metodo, caminho: caminhoComHost(`${base}/${recurso}`, host), status: r.status, contentType,
        redirecionado: !!r.redirected, ...(r.redirected && r.url ? { caminhoFinal: caminhoComHost(r.url, host) } : {}),
        // HTML: o texto da mensagem (até 300); outros: os primeiros 120 caracteres do corpo.
        inicioCorpo: resumoJson ?? (ehHtml ? mensagem : trechoSeguro(corpoTexto, host, segredos)),
      });
    }
    // IP recusado: o texto padrão e o texto original devolvido pelo IXC (mascarado). Resposta JSON com "registros" é
    // sucesso, mesmo que algum registro tenha "pix"/"liberado"; só sem registros e com a frase do IXC é bloqueio.
    const temRegistros = ehJson && !!json && Array.isArray(json.registros);
    if (!temRegistros && respostaDeIpRecusado(corpoTexto)) {
      const original = mensagem || trechoSeguro(corpoTexto, host, segredos, LIMITE_MENSAGEM);
      throw new ErroIxc(`${recurso}: ${MENSAGEM_IP_RECUSADO}${original ? ` Resposta do IXC: "${original}"` : ''}`, false, true);
    }
    const semPermissao = respostaSemPermissao(textoMensagem);
    if (!r.ok) throw new ErroIxc(comMensagem(`${recurso}: HTTP ${r.status}${r.status === 401 ? ' (token alterado ou usuário sem acesso ao webservice)' : ''}`), semPermissao);
    if (!ehJson) throw new ErroIxc(comMensagem(`${recurso}: resposta não é JSON`), semPermissao);
    if (json && json.type === 'error') throw new ErroIxc(comMensagem(`${recurso}: o IXC recusou a consulta`), semPermissao);
    const total = Number(json?.total);
    return { total: Number.isFinite(total) ? total : undefined, registros: Array.isArray(json?.registros) ? json.registros : [] };
  } finally { clearTimeout(timer); }
}

/** Todas as páginas de uma listagem (até `maxPaginas`). `completo` = false quando parou no limite. */
export async function listarTudo(buscar: Buscar, base: string, aut: string, recurso: string, p: ParametrosListagem, maxPaginas = MAX_PAGINAS, registrar?: Registrar, mascarar?: { host: string; segredos: string[] }) {
  const registros: Record<string, unknown>[] = [];
  for (let page = 1; page <= maxPaginas; page++) {
    const r = await listar(buscar, base, aut, recurso, { ...p, page, rp: POR_PAGINA }, registrar, mascarar);
    registros.push(...r.registros);
    const fim = r.registros.length < POR_PAGINA || (r.total !== undefined && registros.length >= r.total);
    if (fim) return { registros, completo: true };
  }
  return { registros, completo: false };
}

/** Quantidade: usa o "total" da resposta quando vier (1 registro por página); senão conta paginando. */
async function contar(buscar: Buscar, base: string, aut: string, recurso: string, p: ParametrosListagem, registrar?: Registrar, mascarar?: { host: string; segredos: string[] }): Promise<Contagem> {
  const r = await listar(buscar, base, aut, recurso, { ...p, page: 1, rp: 1 }, registrar, mascarar);
  if (r.total !== undefined) return { quantidade: r.total };
  const tudo = await listarTudo(buscar, base, aut, recurso, p, MAX_PAGINAS, registrar, mascarar);
  return tudo.completo ? { quantidade: tudo.registros.length } : { quantidade: tudo.registros.length, minimo: true };
}

const texto = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());

/** Filial: só id, nome (fantasia; sem ela, razão) e ativo. Todo o resto do cadastro é descartado aqui. */
export const filialSegura = (f: Record<string, unknown>): Filial => ({
  id: texto(f['id']), nome: texto(f['fantasia']) || texto(f['razao']) || `Filial ${texto(f['id'])}`, ativo: texto(f['ativo']).toUpperCase() !== 'N',
});
/** Conta (cadastro "contas"): só id, nome e tipo_conta (código). */
export const contaSegura = (c: Record<string, unknown>): ContaIxc => ({ id: texto(c['id']), nome: texto(c['conta']) || `Conta ${texto(c['id'])}`, tipo: texto(c['tipo_conta']).toUpperCase() || '(sem tipo)' });

/** Data da baixa (AAAA-MM-DD ou DD/MM/AAAA) pelo primeiro campo de data preenchido (CAMPOS_BAIXA.dataCandidatos). */
export function dataDeBaixa(b: Record<string, unknown>): string {
  for (const c of CAMPOS_BAIXA.dataCandidatos) {
    const v = texto(b[c]);
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v) ?? /^(\d{2})\/(\d{2})\/(\d{4})/.exec(v);
    if (m) return m[3]!.length === 4 ? `${m[3]}-${m[2]}-${m[1]}` : `${m[1]}-${m[2]}-${m[3]}`;
  }
  return '';
}
/** Campo da conta de recebimento na baixa. A documentação (form=fn_areceber_baixas) mostra "conta_" (tabela contas).
 *  Os candidatos ficam em ixc-campos.ts (CAMPOS_BAIXA.conta). */
export const CAMPOS_CONTA_BAIXA = CAMPOS_BAIXA.conta;

/** Baixas agrupadas pela conta de recebimento: só id da conta e quantidade (ordem: mais baixas primeiro). */
export function agruparBaixasPorConta(baixas: Record<string, unknown>[]): { porConta: BaixasPorConta[]; campoConta: string | null } {
  const campo = CAMPOS_CONTA_BAIXA.find(c => baixas.some(b => texto(b[c]) !== '')) ?? null;
  const m = new Map<string, number>();
  for (const b of baixas) { const k = campo ? texto(b[campo]) || '(sem conta)' : '(sem conta)'; m.set(k, (m.get(k) ?? 0) + 1); }
  const porConta = [...m].map(([conta, quantidade]) => ({ conta, quantidade })).sort((a, b) => b.quantidade - a.quantidade || a.conta.localeCompare(b.conta, 'pt-BR', { numeric: true }));
  return { porConta, campoConta: campo };
}

const SEM_TIPO = '(sem tipo)';
const ordemQtd = <T extends { quantidade: number }>(chave: (x: T) => string) => (a: T, b: T) => b.quantidade - a.quantidade || chave(a).localeCompare(chave(b), 'pt-BR', { numeric: true });

/** Baixas por tipo_recebimento e por tipo × conta de recebimento: só códigos e quantidades. */
export function agruparBaixasPorTipo(baixas: Record<string, unknown>[], campoConta: string | null): { porTipo: BaixasPorTipo[]; porTipoEConta: BaixasPorTipoEConta[] } {
  const tipos = new Map<string, number>(); const cruz = new Map<string, BaixasPorTipoEConta>();
  for (const b of baixas) {
    const tipo = texto(b['tipo_recebimento']).toUpperCase() || SEM_TIPO;
    const conta = campoConta ? texto(b[campoConta]) || '(sem conta)' : '(sem conta)';
    tipos.set(tipo, (tipos.get(tipo) ?? 0) + 1);
    const k = `${tipo}|${conta}`; const atual = cruz.get(k) ?? { tipo, conta, quantidade: 0 }; atual.quantidade++; cruz.set(k, atual);
  }
  return {
    porTipo: [...tipos].map(([tipo, quantidade]) => ({ tipo, quantidade })).sort(ordemQtd(x => x.tipo)),
    porTipoEConta: [...cruz.values()].sort(ordemQtd(x => `${x.tipo}|${x.conta}`)),
  };
}

/** AAAA-MM-DD → DD/MM/AAAA (formato do exemplo de filtro por data em recursos_api.php). */
export const dataBr = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}/${dia.slice(0, 4)}`;

/** Base e autorização do acesso a partir dos secrets; null quando faltam (nada é chamado). */
export function credenciaisDoAcesso(acesso: AcessoIxc, env: Env): { base: string; autorizacao: string } | null {
  const { url, usuario, token } = secretsDoAcesso(acesso, env);
  if (!url?.trim() || !token?.trim() || (!usuario?.trim() && !token.includes(':'))) return null;
  return { base: urlBase(url), autorizacao: cabecalhoAutorizacao(usuario ?? '', token) };
}
export { erroSeguro };

/** Mensagem do erro (segura); se o IXC recusou o IP, acrescenta o IP de saída do servidor no momento daquela leitura. */
export async function mensagemDoErro(e: unknown, buscarIp?: BuscarIp): Promise<string> {
  const m = erroSeguro(e);
  if (e instanceof ErroIxc && e.ipRecusado && buscarIp) return `${m} IP de saída nesta leitura: ${await ipDeSaida(buscarIp)}.`;
  return m;
}

export const AVISO_FILIAL_SEM_PERMISSAO = 'O usuário da API não tem permissão para listar as filiais no IXC. A sincronização não depende dessa lista: a empresa sai do número da filial de cada título.';

/** Teste de um acesso: filiais, contas a pagar em aberto, baixas do dia por conta e cadastro de contas. */
export async function testarAcessoIxc(acesso: AcessoIxc, env: Env, buscar: Buscar, dia: string, buscarIp?: BuscarIp): Promise<ResultadoAcesso> {
  const { url, usuario, token, nomes } = secretsDoAcesso(acesso, env);
  const r: ResultadoAcesso = { acesso: acesso.nome, secrets: { url: presenca(url), usuario: presenca(usuario), token: presenca(token) }, secretsUsados: nomes, erros: [] };
  const tokenTemId = !!token && token.includes(':');
  if (!url?.trim() || !token?.trim() || (!usuario?.trim() && !tokenTemId)) { r.erros.push('secrets ausentes: teste não executado'); return r; }
  const base = urlBase(url);
  const aut = cabecalhoAutorizacao(usuario ?? '', token);
  const etapa = async (fn: () => Promise<void>) => { try { await fn(); } catch (e) { r.erros.push(await mensagemDoErro(e, buscarIp)); } };
  // Diagnóstico sem revelar host, usuário ou token: o host vira "HOST" e o token/credencial viram "***".
  r.diagnosticoUrl = diagnosticarUrl(url, ['filial', 'fn_apagar', 'fn_areceber_baixas', 'contas']);
  r.diagnosticoCredencial = diagnosticarCredencial(usuario ?? '', token);
  r.chamadas = [];
  const mascarar = { host: partesUrl(url).host, segredos: [token.trim(), token.includes(':') ? token.split(':').slice(1).join(':') : '', (usuario ?? '').trim()] };
  const registrar: Registrar = d => { if (r.chamadas!.length < MAX_CHAMADAS_DIAGNOSTICO) r.chamadas!.push(d); };
  const tudoDe = (recurso: string, p: ParametrosListagem) => listarTudo(buscar, base, aut, recurso, p, MAX_PAGINAS, registrar, mascarar);

  await (async () => {
    try {
      const f = await tudoDe('filial', { qtype: 'filial.id', query: '0', oper: '>', sortname: 'filial.id' });
      r.filiais = f.registros.map(filialSegura);
    } catch (e) {
      // Sem permissão para filiais: aviso, não erro (a sincronização usa o número da filial de cada título).
      if (e instanceof ErroIxc && e.semPermissao) (r.avisos ??= []).push(AVISO_FILIAL_SEM_PERMISSAO);
      else r.erros.push(await mensagemDoErro(e, buscarIp));
    }
  })();
  await etapa(async () => {
    r.contasPagarEmAberto = await contar(buscar, base, aut, 'fn_apagar', { qtype: 'fn_apagar.status', query: 'A', oper: '=', sortname: 'fn_apagar.id' }, registrar, mascarar);
  });
  await (async () => {
    // Baixas (rota só-leitura: GET; qtype e sortname na tabela fn_movim_finan, como pede o suporte do IXC). Uma leitura da
    // página mais recente (id desc, rp=50), sem filtro de data no IXC: mostra se a rota responde e conta as baixas do dia de
    // referência no app. A data da baixa é conferida no app (o nome do campo aparece nos "campos" da leitura do sincronizar).
    const falha = async (e: unknown): Promise<TentativaBaixas> => ({ resultado: 'erro', erro: await mensagemDoErro(e, buscarIp), ...(e instanceof ErroIxc && e.semPermissao ? { semPermissao: true } : {}) });
    const diag: NonNullable<ResultadoAcesso['baixasDiagnostico']> = { semFiltro: { resultado: 'erro' }, comFiltro: [], formatoQueFuncionou: null };
    let pagina: Record<string, unknown>[] = []; let paginaCheia = false;
    try {
      const x = await listar(buscar, base, aut, 'fn_areceber_baixas', { qtype: 'fn_movim_finan.id', query: '0', oper: '>', page: 1, rp: 50, sortname: 'fn_movim_finan.id', sortorder: 'desc' }, registrar, mascarar);
      pagina = x.registros; paginaCheia = x.registros.length >= 50;
      diag.semFiltro = { resultado: 'ok', quantidade: x.registros.length, ...(x.total !== undefined ? { total: x.total } : {}) };
    } catch (e) { diag.semFiltro = await falha(e); }
    r.baixasDiagnostico = diag;
    if (diag.semFiltro.resultado !== 'ok') { if (diag.semFiltro.erro) r.erros.push(diag.semFiltro.erro); return; }
    diag.formatoQueFuncionou = 'fn_movim_finan.id desc, rp=50 (filtro do dia no app)';
    const doDia = pagina.filter(b => dataDeBaixa(b) === dia);
    const g = agruparBaixasPorConta(doDia);
    const t = agruparBaixasPorTipo(doDia, g.campoConta);
    r.baixasNoDia = { quantidade: doDia.length, ...(paginaCheia ? { minimo: true } : {}), porConta: g.porConta, porTipo: t.porTipo, porTipoEConta: t.porTipoEConta, campoConta: g.campoConta, formatoData: diag.formatoQueFuncionou };
    // Campo da conta não encontrado: devolve só os NOMES dos campos da baixa (nenhum valor), para ajustar o código.
    if (pagina.length && !g.campoConta) r.baixasNoDia.camposDaBaixa = Object.keys(pagina[0]!).sort();
  })();
  await etapa(async () => {
    const c = await tudoDe('contas', { qtype: 'contas.id', query: '0', oper: '>', sortname: 'contas.id' });
    r.contas = c.registros.map(contaSegura);
  });
  return r;
}

/** Todos os acessos (um de cada vez). */
export async function testarConexaoIxcCom(env: Env, buscar: Buscar, dia: string, buscarIp?: BuscarIp): Promise<ResultadoAcesso[]> {
  const ip = buscarIp ? await ipDeSaida(buscarIp) : undefined;
  const out: ResultadoAcesso[] = [];
  for (const a of ACESSOS_IXC) {
    const r = await testarAcessoIxc(a, env, buscar, dia, buscarIp);
    if (ip !== undefined) r.ipSaida = ip;
    if (r.erros.some(e => e.includes(MENSAGEM_IP_RECUSADO))) r.ipRecusado = true;
    out.push(r);
  }
  return out;
}

// ---------- IP público de saída do servidor ----------
export const URL_IP_SAIDA = 'https://api.ipify.org?format=json';
export const TEMPO_LIMITE_IP_MS = 5_000;
export const IP_NAO_OBTIDO = 'não foi possível obter';
export type BuscarIp = (url: string, init: { signal: AbortSignal }) => Promise<{ ok: boolean; text: () => Promise<string> }>;
/** IP público de saída (api.ipify.org), com tempo limite de 5 s; qualquer falha → "não foi possível obter". */
export async function ipDeSaida(buscarIp: BuscarIp): Promise<string> {
  const controle = new AbortController();
  const timer = setTimeout(() => controle.abort(), TEMPO_LIMITE_IP_MS);
  try {
    const r = await buscarIp(URL_IP_SAIDA, { signal: controle.signal });
    if (!r.ok) return IP_NAO_OBTIDO;
    const ip = String(JSON.parse(await r.text())?.ip ?? '').trim();
    return /^(\d{1,3}\.){3}\d{1,3}$/.test(ip) || /^[0-9a-f:]+$/i.test(ip) && ip.includes(':') ? ip : IP_NAO_OBTIDO;
  } catch { return IP_NAO_OBTIDO; }
  finally { clearTimeout(timer); }
}
