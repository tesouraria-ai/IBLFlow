import { describe, it, expect } from 'vitest';
import { tratarExportacaoAgendada, HEADER_TOKEN_EXPORTACAO, SEGREDO_EXPORTACAO } from '@/lib/exportacao-sheets-endpoint';
import { SEGREDO_GOOGLE } from '@/lib/google-auth';
import { TIPO_CONFIG_EXPORTACAO } from '@/lib/exportacao-sheets';

const b64 = (bytes: ArrayBuffer) => { let s = ''; for (const x of new Uint8Array(bytes)) s += String.fromCharCode(x); return btoa(s); };
async function credencial(): Promise<string> {
  const par = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64(await crypto.subtle.exportKey('pkcs8', par.privateKey)).match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ client_email: 'app@projeto.iam.gserviceaccount.com', private_key: pem });
}
/** Banco mínimo: a configuração do catálogo e as execuções (inserção, busca por tipo e por execucaoId, atualização). */
function dbComConfig(ativo: boolean) {
  const registros: { id: number; tipo?: string; dados: any }[] = [
    { id: 0, tipo: TIPO_CONFIG_EXPORTACAO, dados: { ativo, nomeBase: 'ORÇAMENTO {MÊS} {ANO} - ANALITICO', sufixo: ' (APP)', emails: [], janela: { inicio: '07:00', fim: '19:00' }, planilhaId: '' } },
  ];
  let seq = 0;
  const from = (tabela: string) => {
    const filtros: ((r: any) => boolean)[] = [];
    let modo: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let payload: any = null;
    const campo = (r: any, c: string) => (c.startsWith('dados->>') ? r.dados?.[c.slice(8)] : c === 'tipo' ? r.tipo : c === 'id' ? r.id : undefined);
    const q: any = {};
    for (const m of ['gte', 'lte', 'in', 'order', 'limit', 'range']) q[m] = () => q;
    q.select = () => q;
    q.eq = (c: string, v: unknown) => { filtros.push(r => String(campo(r, c) ?? '') === String(v)); return q; };
    q.insert = (row: any) => { modo = 'insert'; payload = row; return q; };
    q.update = (dados: any) => { modo = 'update'; payload = dados; return q; };
    q.delete = () => { modo = 'delete'; return q; };
    q.then = (ok: any, ko: any) => {
      if (tabela !== 'catalogos') return Promise.resolve({ data: [], error: null }).then(ok, ko);
      const casam = registros.filter(r => filtros.every(f => f(r)));
      if (modo === 'insert') { const nova = { id: ++seq, ...payload }; registros.push(nova); return Promise.resolve({ data: [{ id: nova.id }], error: null }).then(ok, ko); }
      if (modo === 'update') { for (const r of casam) r.dados = payload.dados; return Promise.resolve({ error: null }).then(ok, ko); }
      if (modo === 'delete') { for (const r of casam) registros.splice(registros.indexOf(r), 1); return Promise.resolve({ error: null }).then(ok, ko); }
      return Promise.resolve({ data: casam.map(r => ({ id: r.id, dados: r.dados })), error: null }).then(ok, ko);
    };
    return q;
  };
  return { from };
}
/** Google mínimo: token, planilha achada, abas existentes e gravações sempre ok. */
const googleOk = (async (url: string, init: RequestInit = {}) => {
  const u = String(url); const j = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
  if (u.startsWith('https://oauth2')) return j({ access_token: 't' });
  if (u.startsWith('https://www.googleapis.com/drive')) return j({ files: [{ id: 'P' }] });
  if (u.includes('?fields=sheets.properties.title')) return j({ sheets: ['ANALITICO', 'Em aberto', 'RETIRADAS', 'Receitas IXC'].map(t => ({ properties: { title: t } })) });
  if (u.includes('fields=sheets.properties(sheetId,title)')) return j({ sheets: ['ANALITICO', 'Em aberto', 'RETIRADAS', 'Receitas IXC'].map(t => ({ properties: { title: t, sheetId: 1 } })) });
  if ((init.method ?? 'GET') === 'GET') return j({ values: [] });
  return j({});
}) as unknown as typeof fetch;

const req = (token: string | null) => new Request('https://app.exemplo/api/sheets/exportar-agendado', {
  method: 'POST', headers: token === null ? {} : { [HEADER_TOKEN_EXPORTACAO]: token },
});
const env = async () => ({ [SEGREDO_EXPORTACAO]: 'segredo-agenda', [SEGREDO_GOOGLE]: await credencial() });
const DENTRO = new Date('2026-11-25T15:00:00Z'); // 12h em São Paulo
const FORA = new Date('2026-11-26T03:00:00Z');   // 00h em São Paulo

describe('endpoint agendado da exportação', () => {
  it('sem o token certo (ou sem segredo configurado): 401, sem dizer o motivo', async () => {
    const r = await tratarExportacaoAgendada(req('errado'), { env: await env(), fetchFn: googleOk, db: dbComConfig(true), agora: () => DENTRO });
    expect(r.status).toBe(401);
    const sem = await tratarExportacaoAgendada(req('x'), { env: {}, fetchFn: googleOk, db: dbComConfig(true), agora: () => DENTRO });
    expect(sem.status).toBe(401);
  });
  it('só POST', async () => {
    const r = await tratarExportacaoAgendada(new Request('https://x', { method: 'GET' }), { env: await env(), fetchFn: googleOk, db: dbComConfig(true) });
    expect(r.status).toBe(405);
  });
  it('exportação desligada: não roda', async () => {
    const r = await tratarExportacaoAgendada(req('segredo-agenda'), { env: await env(), fetchFn: googleOk, db: dbComConfig(false), agora: () => DENTRO });
    expect(await r.json()).toEqual({ status: 'desligada' });
  });
  it('fora da janela (00h em São Paulo): não roda', async () => {
    const r = await tratarExportacaoAgendada(req('segredo-agenda'), { env: await env(), fetchFn: googleOk, db: dbComConfig(true), agora: () => FORA });
    expect(await r.json()).toEqual({ status: 'fora_da_janela' });
  });
  it('ligada, dentro da janela: exporta o mês atual e responde status e contagens (sem credencial)', async () => {
    const r = await tratarExportacaoAgendada(req('segredo-agenda'), { env: await env(), fetchFn: googleOk, db: dbComConfig(true), agora: () => DENTRO });
    const j = await r.json() as { status: string; mes: string; abas: { aba: string; status: string }[] };
    expect(j.status).toBe('ok');
    expect(j.mes).toBe('2026-11');
    expect(j.abas.map(a => a.aba)).toEqual(['ANALITICO', 'Em aberto', 'RETIRADAS', 'Receitas IXC']);
    expect(JSON.stringify(j)).not.toContain('BEGIN PRIVATE KEY');
    expect(TIPO_CONFIG_EXPORTACAO).toBe('google_sheets_export');
  });
});
