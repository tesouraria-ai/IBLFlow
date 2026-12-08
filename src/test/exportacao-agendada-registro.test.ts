import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { tratarExportacaoAgendada, HEADER_TOKEN_EXPORTACAO, SEGREDO_EXPORTACAO } from '@/lib/exportacao-sheets-endpoint';
import { tratarReceitasSisgpAgendada } from '@/lib/receitas-sisgp-endpoint';
import { executarExportacao } from '@/lib/exportacao-sheets-run';
import { CONFIG_PADRAO, TIPO_CONFIG_EXPORTACAO, TIPO_EXECUCAO_EXPORTACAO, lerConfigExportacao, nomePlanilha } from '@/lib/exportacao-sheets';
import { SEGREDO_GOOGLE } from '@/lib/google-auth';

const b64 = (bytes: ArrayBuffer) => { let s = ''; for (const x of new Uint8Array(bytes)) s += String.fromCharCode(x); return btoa(s); };
async function credencial(): Promise<string> {
  const par = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64(await crypto.subtle.exportKey('pkcs8', par.privateKey)).match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ client_email: 'app@projeto.iam.gserviceaccount.com', private_key: pem });
}

/** Banco de serviço simulado: catalogos com id uuid (como no banco real), created_at, insert/update/delete e filtros de
 *  json (dados->>x). `falhaRegistro`: o registro inicial falha. `semIdNoRetorno`: o insert devolve sem id. */
function banco(opts: { falhaRegistro?: boolean; semIdNoRetorno?: boolean } = {}) {
  const catalogos: any[] = [{
    id: 'cfg-1', tipo: TIPO_CONFIG_EXPORTACAO, posicao: 0, created_at: '2026-01-01T00:00:00Z',
    dados: { ...CONFIG_PADRAO, ativo: true, emails: [], janela: { inicio: '07:00', fim: '19:00' }, planilhaId: '' },
  }];
  let seq = 0;
  const from = (tabela: string) => {
    const filtros: ((r: any) => boolean)[] = [];
    let modo: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let payload: any = null;
    const campo = (r: any, path: string) => (path === 'id' ? r.id : path === 'tipo' ? r.tipo : path.startsWith('dados->>') ? r.dados?.[path.slice(8)] : r[path]);
    const q: any = {};
    q.select = () => q; q.order = () => q; q.limit = () => q; q.range = () => q; q.in = () => q; q.gte = () => q; q.lte = () => q; q.ilike = () => q;
    q.eq = (c: string, v: unknown) => { filtros.push(r => String(campo(r, c) ?? '') === String(v)); return q; };
    q.insert = (row: any) => { modo = 'insert'; payload = row; return q; };
    q.update = (v: any) => { modo = 'update'; payload = v; return q; };
    q.delete = () => { modo = 'delete'; return q; };
    q.then = (ok: any, ko: any) => {
      if (tabela !== 'catalogos') return Promise.resolve({ data: [], error: null }).then(ok, ko);
      const casam = catalogos.filter(r => filtros.every(f => f(r)));
      if (modo === 'insert') {
        if (opts.falhaRegistro && payload.dados?.status === 'em_andamento') return Promise.resolve({ data: null, error: { message: 'falha simulada' } }).then(ok, ko);
        const nova = { id: `u-${++seq}`, created_at: new Date(2026, 10, 27, 0, 0, seq).toISOString(), ...payload };
        catalogos.push(nova);
        return Promise.resolve({ data: opts.semIdNoRetorno ? [] : [{ id: nova.id }], error: null }).then(ok, ko);
      }
      if (modo === 'update') { for (const r of casam) { r.dados = payload.dados ?? r.dados; } return Promise.resolve({ error: null }).then(ok, ko); }
      if (modo === 'delete') { for (const r of casam) catalogos.splice(catalogos.indexOf(r), 1); return Promise.resolve({ error: null }).then(ok, ko); }
      return Promise.resolve({ data: casam.map(r => ({ id: r.id, dados: r.dados })), error: null }).then(ok, ko);
    };
    return q;
  };
  return { db: { from }, catalogos };
}

/** Google simulado: token, planilha achada, abas existentes e gravações ok; conta as chamadas. */
function googleOk(opts: { falha?: boolean } = {}) {
  const chamadas = { n: 0 };
  const fn = (async (url: string, init: RequestInit = {}) => {
    chamadas.n++;
    const u = String(url); const j = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
    if (opts.falha && !u.startsWith('https://oauth2')) return new Response('falha', { status: 500 });
    if (u.startsWith('https://oauth2')) return j({ access_token: 't' });
    if (u.startsWith('https://www.googleapis.com/drive')) return j({ files: [{ id: 'P' }] });
    if (u.includes('?fields=sheets.properties.title')) return j({ sheets: ['ANALITICO', 'Em aberto', 'RETIRADAS', 'Receitas IXC'].map(t => ({ properties: { title: t } })) });
    if (u.includes('fields=sheets.properties(sheetId,title)')) return j({ sheets: ['ANALITICO', 'Em aberto', 'RETIRADAS', 'Receitas IXC'].map(t => ({ properties: { title: t, sheetId: 1 } })) });
    if ((init.method ?? 'GET') === 'GET') return j({ values: [] });
    return j({});
  }) as unknown as typeof fetch;
  return { fn, chamadas };
}

const MES = { ano: 2026, mes: 11 };
const config = () => lerConfigExportacao({ ...CONFIG_PADRAO, ativo: true });
const DENTRO = new Date('2026-11-25T15:00:00Z');
const req = (token: string) => new Request('https://app.exemplo/api/sheets/exportar-agendado', { method: 'POST', headers: { [HEADER_TOKEN_EXPORTACAO]: token } });
const execucoes = (cat: any[]) => cat.filter(r => r.tipo === TIPO_EXECUCAO_EXPORTACAO);

describe('exportação agendada: registro com o cliente de serviço', () => {
  it('chamada agendada registra e finaliza: uma linha, com o status final (não fica "em andamento")', async () => {
    const b = banco();
    const g = googleOk();
    const env = { [SEGREDO_EXPORTACAO]: 'segredo-agenda', [SEGREDO_GOOGLE]: await credencial() };
    const r = await tratarExportacaoAgendada(req('segredo-agenda'), { env, fetchFn: g.fn, db: b.db, agora: () => DENTRO });
    const j = await r.json() as { status: string };
    const regs = execucoes(b.catalogos);
    expect(regs).toHaveLength(1);
    expect(regs[0].dados.status).toBe(j.status);
    expect(regs[0].dados.status).not.toBe('em_andamento');
    expect(['ok', 'parcial', 'erro']).toContain(j.status);
  });

  it('a mesma chamada, com a planilha falhando: registra o "erro" final (não fica em andamento)', async () => {
    const b = banco();
    const g = googleOk({ falha: true });
    const env = { [SEGREDO_EXPORTACAO]: 'segredo-agenda', [SEGREDO_GOOGLE]: await credencial() };
    const r = await tratarExportacaoAgendada(req('segredo-agenda'), { env, fetchFn: g.fn, db: b.db, agora: () => DENTRO });
    const j = await r.json() as { status: string };
    const regs = execucoes(b.catalogos);
    expect(regs).toHaveLength(1);
    expect(regs[0].dados.status).toBe(j.status);
    expect(j.status).not.toBe('em_andamento');
  });
});

describe('em andamento antigo não bloqueia; interrompida aparece', () => {
  it('execução "em andamento" de 27/11 15:20 UTC, com mais de 15 min, vira interrompida e não bloqueia a próxima', async () => {
    const b = banco();
    const planilha = nomePlanilha(CONFIG_PADRAO.nomeBase, MES, CONFIG_PADRAO.sufixo);
    b.catalogos.push({ id: 'velha', tipo: TIPO_EXECUCAO_EXPORTACAO, posicao: 0, created_at: '2026-11-27T15:20:02Z',
      dados: { status: 'em_andamento', em: '2026-11-27T15:20:02.000Z', planilha, mes: '2026-11', abas: [], erro: null } });
    const g = googleOk();
    const env = { [SEGREDO_EXPORTACAO]: 'segredo-agenda', [SEGREDO_GOOGLE]: await credencial() };
    const agora = new Date('2026-11-27T16:00:00Z');
    const r = await tratarExportacaoAgendada(req('segredo-agenda'), { env, fetchFn: g.fn, db: b.db, agora: () => agora });
    const j = await r.json() as { status: string };
    expect(j.status).not.toBe('ja_em_andamento');
    expect(b.catalogos.find(x => x.id === 'velha')!.dados.status).toBe('interrompida');
  });
});

describe('falha no registro inicial não impede a exportação', () => {
  it('insert do início falha → a exportação roda mesmo assim e o resultado é gravado no fim', async () => {
    const b = banco({ falhaRegistro: true });
    const g = googleOk();
    const r = await executarExportacao({ db: b.db, env: { [SEGREDO_GOOGLE]: await credencial() }, fetchFn: g.fn, agora: DENTRO, mes: MES, config: config() });
    expect(r.status).not.toBe('erro');
    expect(r.erro ?? '').not.toMatch(/registrar/);
    expect(g.chamadas.n).toBeGreaterThan(0); // a planilha foi procurada: a exportação seguiu
    const regs = execucoes(b.catalogos);
    expect(regs).toHaveLength(1);
    expect(regs[0].dados.status).toBe(r.status);
  });

  it('insert devolve sem id (o sintoma de produção) → não é erro: exportação segue e registra o fim', async () => {
    const b = banco({ semIdNoRetorno: true });
    const g = googleOk();
    const r = await executarExportacao({ db: b.db, env: { [SEGREDO_GOOGLE]: await credencial() }, fetchFn: g.fn, agora: DENTRO, mes: MES, config: config() });
    expect(r.erro ?? '').not.toMatch(/Não foi possível registrar/);
    expect(execucoes(b.catalogos).at(-1)!.dados.status).toBe(r.status);
  });
});

describe('receitas agendadas: o histórico não impede a importação', () => {
  it('falha ao gravar o histórico das receitas → a resposta segue (sem a mensagem de registro)', async () => {
    const b = banco();
    const origInsert = b.db.from;
    b.db.from = (t: string) => {
      const q = origInsert(t);
      if (t === 'catalogos') { const ins = q.insert; q.insert = (row: any) => { const p = ins(row); p.then = (ok: any, ko: any) => Promise.resolve({ error: { message: 'falha' } }).then(ok, ko); return p; }; }
      return q;
    };
    const g = googleOk();
    const env = { [SEGREDO_EXPORTACAO]: 'segredo-agenda', [SEGREDO_GOOGLE]: await credencial() };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const r = await tratarReceitasSisgpAgendada(req('segredo-agenda'), { env, fetchFn: g.fn, db: b.db, agora: () => DENTRO });
    expect(r.status).toBe(200);
    expect(await r.text()).not.toMatch(/Não foi possível registrar/);
    warn.mockRestore();
  });
});

describe('sem segundo plano: a exportação é aguardada até o fim', () => {
  it('exportação lenta termina com o resultado final, sem "iniciado": a requisição espera a planilha responder', async () => {
    // A primeira chamada ao Google (o token) só responde depois de um atraso: a requisição tem de esperar, sem limite
    // de tempo e sem resposta antecipada. O atraso é curto de propósito (o que importa é aguardar até o fim, não o tempo).
    const cred = await credencial();
    const b = banco();
    const g = googleOk();
    let chegou = false;
    const lento = (async (url: string, init?: RequestInit) => {
      if (String(url).startsWith('https://oauth2') && !chegou) {
        chegou = true;
        await new Promise(r => setTimeout(r, 60));
      }
      return g.fn(url, init);
    }) as unknown as typeof fetch;
    const env = { [SEGREDO_EXPORTACAO]: 'segredo-agenda', [SEGREDO_GOOGLE]: cred };
    const r = await tratarExportacaoAgendada(req('segredo-agenda'), { env, fetchFn: lento, db: b.db, agora: () => DENTRO });
    const j = await r.json() as { status: string };
    expect(chegou).toBe(true); // a chamada lenta de fato aconteceu
    expect(j.status).toBe('ok');
    expect(j.status).not.toBe('iniciado');
    const regs = execucoes(b.catalogos);
    expect(regs).toHaveLength(1);
    expect(regs[0].dados.status).toBe('ok');
  });

  it('nenhum caminho de exportação usa limite de tempo, segundo plano ou promessa solta', () => {
    const arquivos = ['../lib/exportacao-sheets.functions.ts', '../lib/exportacao-sheets-run.ts', '../lib/exportacao-sheets-endpoint.ts', '../lib/receitas-sisgp-endpoint.ts'];
    for (const a of arquivos) {
      const fonte = readFileSync(new URL(a, import.meta.url), 'utf8');
      expect(fonte, a).not.toMatch(/Promise\.race/);
      expect(fonte, a).not.toMatch(/'iniciado'/);
      expect(fonte, a).not.toMatch(/LIMITE_RESPOSTA/);
      expect(fonte, a).not.toMatch(/trabalho\.catch/);
    }
  });
});
