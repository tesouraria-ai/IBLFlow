import { describe, it, expect } from 'vitest';
import { assinarAssertion, ErroCredencialGoogle, lerCredencialGoogle, obterTokenGoogle, SEGREDO_GOOGLE, URL_TOKEN_GOOGLE } from '@/lib/google-auth';

const b64 = (bytes: ArrayBuffer | Uint8Array) => {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = ''; for (const x of u) s += String.fromCharCode(x);
  return btoa(s);
};
const deB64url = (t: string) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

async function credencialDeTeste() {
  const par = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'],
  );
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', par.privateKey);
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64(pkcs8).match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----\n`;
  const json = JSON.stringify({ type: 'service_account', client_email: 'app@projeto.iam.gserviceaccount.com', private_key: pem });
  return { json, publicKey: par.publicKey };
}

describe('credencial da conta de serviço', () => {
  it('sem o segredo: erro claro, nomeando o segredo, sem conteúdo', () => {
    expect(() => lerCredencialGoogle(undefined)).toThrow(ErroCredencialGoogle);
    expect(() => lerCredencialGoogle('   ')).toThrow(`Credencial do Google não configurada (segredo ${SEGREDO_GOOGLE}).`);
  });
  it('JSON inválido ou sem os campos: erro sem mostrar o texto recebido', () => {
    const lixo = '{"client_email":"pessoa@x.com", "private_key": ';
    try { lerCredencialGoogle(lixo); } catch (e) { expect((e as Error).message).not.toContain('pessoa@x.com'); }
    expect(() => lerCredencialGoogle(lixo)).toThrow(/não é um JSON/);
    expect(() => lerCredencialGoogle('{"client_email":"a@b.com"}')).toThrow(/faltam client_email ou private_key/);
  });
});

describe('token de acesso (JWT RS256)', () => {
  it('a assinatura confere com a chave pública da conta, e o escopo é planilhas + Drive', async () => {
    const { json, publicKey } = await credencialDeTeste();
    const cred = lerCredencialGoogle(json);
    const agora = Date.UTC(2026, 10, 25, 12, 0, 0);
    const assertion = await assinarAssertion(cred, agora);
    const [h, c, s] = assertion.split('.');
    const claims = JSON.parse(new TextDecoder().decode(deB64url(c!)));
    expect(claims).toMatchObject({ iss: 'app@projeto.iam.gserviceaccount.com', aud: URL_TOKEN_GOOGLE, iat: Math.floor(agora / 1000) });
    expect(claims.scope).toContain('https://www.googleapis.com/auth/spreadsheets');
    expect(claims.scope).toContain('https://www.googleapis.com/auth/drive');
    expect(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, deB64url(s!), new TextEncoder().encode(`${h}.${c}`))).toBe(true);
  });

  it('troca a assinatura por token e não manda o segredo fora do JWT', async () => {
    const { json } = await credencialDeTeste();
    const chamadas: { url: string; body: string }[] = [];
    const fetchFalso = (async (url: string, init: RequestInit) => {
      chamadas.push({ url: String(url), body: String(init.body) });
      return new Response(JSON.stringify({ access_token: 'token-de-teste' }), { status: 200 });
    }) as unknown as typeof fetch;
    const token = await obterTokenGoogle(lerCredencialGoogle(json), fetchFalso);
    expect(token).toBe('token-de-teste');
    expect(chamadas[0]!.url).toBe(URL_TOKEN_GOOGLE);
    expect(chamadas[0]!.body).toContain('grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer');
    expect(chamadas[0]!.body).not.toContain('BEGIN PRIVATE KEY');
  });

  it('falha do Google: erro só com o HTTP, sem o corpo da resposta', async () => {
    const { json } = await credencialDeTeste();
    const fetchFalso = (async () => new Response('detalhe-sensivel-do-google', { status: 401 })) as unknown as typeof fetch;
    await expect(obterTokenGoogle(lerCredencialGoogle(json), fetchFalso)).rejects.toThrow('Não foi possível obter acesso ao Google (HTTP 401).');
    const err = await obterTokenGoogle(lerCredencialGoogle(json), fetchFalso).then(() => null, (e: unknown) => e as Error);
    expect(err!.message).not.toContain('detalhe-sensivel');
  });
});
