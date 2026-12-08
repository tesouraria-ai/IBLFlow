// Acesso ao Google com a conta de serviço (segredo GOOGLE_SERVICE_ACCOUNT_JSON). O JSON da conta nunca entra no código,
// no banco ou em log: a leitura valida só os campos usados e os erros não mostram o conteúdo. Assinatura RS256 com
// WebCrypto (sem dependências). Escopos: planilhas e Drive.
export const SEGREDO_GOOGLE = 'GOOGLE_SERVICE_ACCOUNT_JSON';
export const ESCOPOS_GOOGLE = ['https://www.googleapis.com/auth/spreadsheets', 'https://www.googleapis.com/auth/drive'] as const;
export const URL_TOKEN_GOOGLE = 'https://oauth2.googleapis.com/token';

export class ErroCredencialGoogle extends Error {}

export type CredencialGoogle = { client_email: string; private_key: string };

/** Lê e valida a credencial. Nunca inclui o conteúdo do segredo na mensagem de erro. */
export function lerCredencialGoogle(texto: string | undefined | null): CredencialGoogle {
  if (!texto || !String(texto).trim()) throw new ErroCredencialGoogle(`Credencial do Google não configurada (segredo ${SEGREDO_GOOGLE}).`);
  let obj: any;
  try { obj = JSON.parse(String(texto)); }
  catch { throw new ErroCredencialGoogle(`Credencial do Google inválida: ${SEGREDO_GOOGLE} não é um JSON.`); }
  if (typeof obj?.client_email !== 'string' || !obj.client_email || typeof obj?.private_key !== 'string' || !obj.private_key) {
    throw new ErroCredencialGoogle('Credencial do Google inválida: faltam client_email ou private_key.');
  }
  return { client_email: obj.client_email, private_key: obj.private_key };
}

const base64url = (bytes: Uint8Array): string => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const textoParaBytes = (t: string) => new TextEncoder().encode(t);

/** Chave PKCS#8 (PEM) → bytes DER. */
export function pemParaDer(pem: string): Uint8Array {
  const base64 = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');
  const bin = atob(base64);
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}

/** Assertion JWT (RS256) para a troca por token de acesso. */
export async function assinarAssertion(cred: CredencialGoogle, agora: number): Promise<string> {
  const iat = Math.floor(agora / 1000);
  const header = base64url(textoParaBytes(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claims = base64url(textoParaBytes(JSON.stringify({
    iss: cred.client_email, scope: ESCOPOS_GOOGLE.join(' '), aud: URL_TOKEN_GOOGLE, iat, exp: iat + 3600,
  })));
  const entrada = `${header}.${claims}`;
  const der = Uint8Array.from(pemParaDer(cred.private_key));
  const chave = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const assinatura = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', chave, textoParaBytes(entrada));
  return `${entrada}.${base64url(new Uint8Array(assinatura))}`;
}

/** Token de acesso (uma troca por execução). Erro sem o corpo da resposta (pode trazer detalhes). */
export async function obterTokenGoogle(cred: CredencialGoogle, fetchFn: typeof fetch = fetch, agora: number = Date.now()): Promise<string> {
  const assertion = await assinarAssertion(cred, agora);
  const r = await fetchFn(URL_TOKEN_GOOGLE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
  });
  if (!r.ok) throw new ErroCredencialGoogle(`Não foi possível obter acesso ao Google (HTTP ${r.status}).`);
  const j = await r.json() as { access_token?: unknown };
  if (typeof j.access_token !== 'string' || !j.access_token) throw new ErroCredencialGoogle('O Google não devolveu um token de acesso.');
  return j.access_token;
}
