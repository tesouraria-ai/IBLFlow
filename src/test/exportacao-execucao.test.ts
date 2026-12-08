import { describe, it, expect } from 'vitest';
import { executarExportacao, listarExecucoesExportacao, iniciarExportacao, exportarAbaRegistrada, JANELA_INTERRUPCAO_MS, STATUS_EM_ANDAMENTO } from '@/lib/exportacao-sheets-run';
import { CONFIG_PADRAO, lerConfigExportacao, nomePlanilha, TIPO_EXECUCAO_EXPORTACAO } from '@/lib/exportacao-sheets';
import { SEGREDO_GOOGLE } from '@/lib/google-auth';

const b64 = (bytes: ArrayBuffer) => { let s = ''; for (const x of new Uint8Array(bytes)) s += String.fromCharCode(x); return btoa(s); };
async function credencial(): Promise<string> {
  const par = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64(await crypto.subtle.exportKey('pkcs8', par.privateKey)).match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ client_email: 'app@projeto.iam.gserviceaccount.com', private_key: pem });
}

/** Banco simulado: a tabela catalogos com id automático (insert/select/update/delete); movimentos vazios. */
function fakeDb() {
  const catalogos: any[] = [];
  let seq = 0;
  const from = (tabela: string) => {
    const filtros: ((r: any) => boolean)[] = [];
    let modo: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let payload: any = null;
    let ordemDesc = false;
    let limite: number | null = null;
    const campo = (r: any, path: string) => (path === 'id' ? r.id : path === 'tipo' ? r.tipo : path.startsWith('dados->>') ? r.dados?.[path.slice(8)] : r[path]);
    const q: any = {};
    q.select = () => q;
    q.order = (_c: string, o?: { ascending?: boolean }) => { ordemDesc = o?.ascending === false; return q; };
    q.limit = (n: number) => { limite = n; return q; };
    for (const m of ['gt', 'gte', 'lte', 'in', 'range']) q[m] = () => q;
    q.eq = (c: string, v: unknown) => { filtros.push(r => String(campo(r, c) ?? '') === String(v)); return q; };
    q.insert = (row: any) => { modo = 'insert'; payload = row; return q; };
    q.update = (dados: any) => { modo = 'update'; payload = dados; return q; };
    q.delete = () => { modo = 'delete'; return q; };
    q.then = (ok: any, ko: any) => {
      if (tabela !== 'catalogos') return Promise.resolve({ data: [], error: null }).then(ok, ko);
      const casam = catalogos.filter(r => filtros.every(f => f(r)));
      if (modo === 'insert') {
        const nova = { id: ++seq, ...payload };
        catalogos.push(nova);
        return Promise.resolve({ data: [{ id: nova.id }], error: null }).then(ok, ko);
      }
      if (modo === 'update') { for (const r of casam) r.dados = payload.dados; return Promise.resolve({ error: null }).then(ok, ko); }
      if (modo === 'delete') { for (const r of casam) catalogos.splice(catalogos.indexOf(r), 1); return Promise.resolve({ error: null }).then(ok, ko); }
      let rows = [...casam].sort((a, b) => (ordemDesc ? b.id - a.id : a.id - b.id));
      if (limite !== null) rows = rows.slice(0, limite);
      return Promise.resolve({ data: rows.map(r => ({ id: r.id, dados: r.dados })), error: null }).then(ok, ko);
    };
    return q;
  };
  return { db: { from }, catalogos };
}

const googleOk = (async (url: string, init: RequestInit = {}) => {
  const u = String(url); const j = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
  if (u.startsWith('https://oauth2')) return j({ access_token: 't' });
  if (u.startsWith('https://www.googleapis.com/drive')) return j({ files: [{ id: 'P' }] });
  if (u.includes('?fields=sheets.properties.title')) return j({ sheets: ['ANALITICO', 'Em aberto', 'RETIRADAS', 'Receitas IXC'].map(t => ({ properties: { title: t } })) });
  if (u.includes('fields=sheets.properties(sheetId,title)')) return j({ sheets: ['ANALITICO', 'Em aberto', 'RETIRADAS', 'Receitas IXC'].map(t => ({ properties: { title: t, sheetId: 1 } })) });
  if ((init.method ?? 'GET') === 'GET') return j({ values: [] });
  return j({});
}) as unknown as typeof fetch;

const MES = { ano: 2026, mes: 11 };
const config = () => lerConfigExportacao({ ...CONFIG_PADRAO, ativo: true });
const DENTRO = new Date('2026-11-25T15:00:00Z');
const esperar = () => new Promise(r => setTimeout(r, 0));

describe('execução da exportação: registro, trava e interrompida', () => {
  it('duas chamadas seguidas: a primeira roda; a segunda recebe "já em andamento" e não grava nada', async () => {
    const f = fakeDb();
    const env = { [SEGREDO_GOOGLE]: await credencial() };
    let liberar!: () => void;
    const porta = new Promise<void>(r => { liberar = r; });
    const fetchSegurado = (async (url: string, init?: RequestInit) => { await porta; return googleOk(url, init); }) as unknown as typeof fetch;
    const primeira = executarExportacao({ db: f.db, env, fetchFn: fetchSegurado, agora: DENTRO, mes: MES, config: config() });
    for (let i = 0; i < 20 && !f.catalogos.some(r => r.dados?.status === 'em_andamento'); i++) await esperar();
    expect(f.catalogos.filter(r => r.tipo === TIPO_EXECUCAO_EXPORTACAO)).toHaveLength(1); // registrada antes de gravar as abas
    const segunda = await executarExportacao({ db: f.db, env, fetchFn: fetchSegurado, agora: DENTRO, mes: MES, config: config() });
    expect(segunda.status).toBe('ja_em_andamento');
    expect(f.catalogos.filter(r => r.tipo === TIPO_EXECUCAO_EXPORTACAO)).toHaveLength(1); // a segunda não registrou nada
    liberar();
    const r1 = await primeira;
    expect(r1.status).not.toBe('ja_em_andamento');
    // o mesmo registro recebe o resultado final (não fica "em andamento")
    const registros = f.catalogos.filter(r => r.tipo === TIPO_EXECUCAO_EXPORTACAO);
    expect(registros).toHaveLength(1);
    expect(registros[0].dados.status).toBe(r1.status);
  });

  it('execução interrompida (servidor caiu) aparece no histórico como "interrompida"; recente segue "em andamento"', async () => {
    const f = fakeDb();
    const planilha = nomePlanilha(config().nomeBase, MES, config().sufixo);
    f.catalogos.push({ id: 1, tipo: TIPO_EXECUCAO_EXPORTACAO, dados: { status: 'em_andamento', em: '2026-11-25T10:00:00.000Z', planilha, mes: '2026-11', abas: [] } });
    f.catalogos.push({ id: 2, tipo: TIPO_EXECUCAO_EXPORTACAO, dados: { status: 'em_andamento', em: '2026-11-25T14:59:00.000Z', planilha, mes: '2026-11', abas: [] } });
    const agora = new Date('2026-11-25T15:00:00.000Z');
    const lista = await listarExecucoesExportacao(f.db, 20, agora);
    const porEm = Object.fromEntries(lista.map(x => [x.em, x.status]));
    expect(porEm['2026-11-25T10:00:00.000Z']).toBe('interrompida');
    expect(porEm['2026-11-25T14:59:00.000Z']).toBe('em_andamento');
    expect(lista.find(x => x.status === 'interrompida')!.erro).toMatch(/interrompida/);
    expect(agora.getTime() - Date.parse('2026-11-25T10:00:00.000Z')).toBeGreaterThan(JANELA_INTERRUPCAO_MS);
  });

  it('uma execução interrompida não trava a próxima: a nova roda normalmente', async () => {
    const f = fakeDb();
    const planilha = nomePlanilha(config().nomeBase, MES, config().sufixo);
    f.catalogos.push({ id: 1, tipo: TIPO_EXECUCAO_EXPORTACAO, dados: { status: 'em_andamento', em: '2026-11-25T10:00:00.000Z', planilha, mes: '2026-11', abas: [] } });
    const env = { [SEGREDO_GOOGLE]: await credencial() };
    const r = await executarExportacao({ db: f.db, env, fetchFn: googleOk, agora: DENTRO, mes: MES, config: config() });
    expect(r.status).not.toBe('ja_em_andamento');
  });
});

describe('execução em etapas: uma aba por chamada, registro sempre atualizado, interrompida após 5 min', () => {
  const ABAS4 = ['ANALITICO', 'Em aberto', 'RETIRADAS', 'Receitas IXC'] as const;

  it('reprocessar um mês fechado (novembro): as quatro abas, uma por chamada; o registro vai sendo preenchido; ao fim, ok com duração por aba', async () => {
    const f = fakeDb();
    const env = { [SEGREDO_GOOGLE]: await credencial() };
    const chamadas: string[] = [];
    const fetchRegistrado = (async (url: string, init: RequestInit = {}) => { chamadas.push(String(init.body ?? '')); return googleOk(url, init); }) as unknown as typeof fetch;
    const inicio = await iniciarExportacao({ db: f.db, agora: DENTRO, mes: MES, config: config() });
    expect(inicio.ok).toBe(true);
    if (!inicio.ok) return;
    const tamanhos: number[] = [];
    let concluida = false;
    for (let i = 0; i < ABAS4.length; i++) {
      const x = await exportarAbaRegistrada({ db: f.db, env, fetchFn: fetchRegistrado, agora: new Date(DENTRO.getTime() + (i + 1) * 1000), mes: MES, config: config(), chave: inicio.chave, aba: ABAS4[i]! });
      tamanhos.push(x.resultado.abas.length);
      concluida = x.concluida;
    }
    expect(tamanhos).toEqual([1, 2, 3, 4]);
    expect(concluida).toBe(true);
    const registros = f.catalogos.filter(r => r.dados?.execucaoId === inicio.chave);
    expect(registros).toHaveLength(1);
    const reg = registros[0]!.dados;
    expect(reg.status).toBe('ok');
    expect(reg.abas.map((a: any) => a.aba)).toEqual([...ABAS4]);
    expect(reg.abas.every((a: any) => a.status === 'ok' && typeof a.duracaoMs === 'number')).toBe(true);
    expect(typeof reg.duracaoMs).toBe('number');
    expect(chamadas.some(c => c.includes('addSheet'))).toBe(false);
  });

  it('registro "em andamento" sem atualização há mais de 5 min aparece como "interrompida" (e fica marcado no banco); com atualização recente, segue', async () => {
    const f = fakeDb();
    f.catalogos.push({ id: 201, tipo: TIPO_EXECUCAO_EXPORTACAO, dados: { mes: '2026-11', planilha: 'P', em: '2026-11-25T13:00:00.000Z', atualizadoEm: '2026-11-25T13:00:00.000Z', status: STATUS_EM_ANDAMENTO, abas: [], erro: null, execucaoId: 'velha' } });
    f.catalogos.push({ id: 202, tipo: TIPO_EXECUCAO_EXPORTACAO, dados: { mes: '2026-11', planilha: 'P', em: '2026-11-25T14:50:00.000Z', atualizadoEm: '2026-11-25T14:58:00.000Z', status: STATUS_EM_ANDAMENTO, abas: [], erro: null, execucaoId: 'recente' } });
    const agora = new Date('2026-11-25T15:00:00.000Z');
    const lista = await listarExecucoesExportacao(f.db, 20, agora);
    const status = Object.fromEntries(lista.map(x => [x.em, x.status]));
    expect(status['2026-11-25T13:00:00.000Z']).toBe('interrompida');
    expect(status['2026-11-25T14:50:00.000Z']).toBe('em_andamento');
    expect(f.catalogos.find(r => r.id === 201)!.dados.status).toBe('interrompida');
    expect(f.catalogos.find(r => r.id === 201)!.dados.erro).toMatch(/5 minutos/);
    expect(f.catalogos.find(r => r.id === 202)!.dados.status).toBe(STATUS_EM_ANDAMENTO);
  });

  it('uma aba chamada depois de 5 min sem atualização não grava: a execução é marcada como interrompida', async () => {
    const f = fakeDb();
    const env = { [SEGREDO_GOOGLE]: await credencial() };
    const inicio = await iniciarExportacao({ db: f.db, agora: DENTRO, mes: MES, config: config() });
    if (!inicio.ok) throw new Error('deveria iniciar');
    const tarde = new Date(DENTRO.getTime() + JANELA_INTERRUPCAO_MS + 1000);
    await expect(exportarAbaRegistrada({ db: f.db, env, fetchFn: googleOk, agora: tarde, mes: MES, config: config(), chave: inicio.chave, aba: 'ANALITICO' }))
      .rejects.toThrow(/interrompida/);
    expect(f.catalogos.find(r => r.dados?.execucaoId === inicio.chave)!.dados.status).toBe('interrompida');
  });
});

