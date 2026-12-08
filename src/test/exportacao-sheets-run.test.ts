import { describe, it, expect } from 'vitest';
import { executarExportacao, exportarPlanilhasDoMes, carregarLancamentosDoMes, PAGINA_CONSULTA } from '@/lib/exportacao-sheets-run';
import { CONFIG_PADRAO, lerConfigExportacao, TIPO_EXECUCAO_EXPORTACAO, TIPO_CONFIG_EXPORTACAO, type ConfigExportacao } from '@/lib/exportacao-sheets';
import { SEGREDO_GOOGLE } from '@/lib/google-auth';

const b64 = (bytes: ArrayBuffer) => { let s = ''; for (const x of new Uint8Array(bytes)) s += String.fromCharCode(x); return btoa(s); };
async function credencialDeTeste(): Promise<string> {
  const par = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', par.privateKey);
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64(pkcs8).match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ client_email: 'app@projeto.iam.gserviceaccount.com', private_key: pem });
}

/** Banco simulado: movimentos (com paginação por range) e catálogos (inserção, busca por campos e atualização); registra as
 *  inserções e as atualizações de catálogos. */
function fakeDb(movimentos: { id: string; dados: Record<string, any> }[], catalogos: Record<string, any>[] = []) {
  const inserts: { tabela: string; row: any }[] = [];
  const updates: { tabela: string; dados: any }[] = [];
  const cat: { id: number; tipo?: string; dados: any }[] = catalogos.map((c, i) => ({ id: -(i + 1), tipo: TIPO_CONFIG_EXPORTACAO, dados: c }));
  let seq = 0;
  const campo = (r: any, c: string) => (c.startsWith('dados->>') ? r.dados?.[c.slice(8)] : c === 'tipo' ? r.tipo : c === 'id' ? r.id : r[c]);
  const from = (tabela: string) => {
    const q: any = { faixa: null as [number, number] | null, filtros: [] as ((r: any) => boolean)[] };
    for (const m of ['select', 'gte', 'lte', 'in', 'order']) q[m] = () => q;
    q.eq = (c: string, v: unknown) => { q.filtros.push((r: any) => String(campo(r, c) ?? '') === String(v)); return q; };
    q.range = (de: number, ate: number) => { q.faixa = [de, ate]; return q; };
    q.limit = (n: number) => { q.faixa = [0, n - 1]; return q; }; q.gt = (_c: string, v: string) => { q.ultimo = v; return q; };
    q.insert = (row: any) => {
      inserts.push({ tabela, row });
      if (tabela === 'catalogos') {
        const nova = { id: ++seq, tipo: row.tipo, dados: row.dados };
        cat.push(nova);
        const p: any = Promise.resolve({ error: null, data: [{ id: nova.id }] });
        p.select = () => p;
        return p;
      }
      const p: any = Promise.resolve({ error: null, data: [{ id: inserts.length }] });
      p.select = () => p;
      return p;
    };
    q.update = (valores: any) => ({
      eq: async (c: string, v: unknown) => {
        for (const r of cat.filter(r => String(campo(r, c) ?? '') === String(v))) r.dados = valores.dados;
        updates.push({ tabela, dados: valores.dados });
        return { error: null };
      },
    });
    q.then = (ok: any, ko: any) => {
      if (tabela === 'catalogos') return Promise.resolve({ data: cat.filter(r => q.filtros.every((f: any) => f(r))).map(r => ({ id: r.id, dados: r.dados })), error: null }).then(ok, ko);
      const base = movimentos;
      const ord = [...base].filter((r: any) => q.ultimo === undefined || String(r.id) > String(q.ultimo)).sort((x: any, y: any) => String(x.id) < String(y.id) ? -1 : String(x.id) > String(y.id) ? 1 : 0);
      const rows = q.faixa ? ord.slice(q.faixa[0], q.faixa[1] + 1) : ord;
      return Promise.resolve({ data: rows, error: null }).then(ok, ko);
    };
    return q;
  };
  return { db: { from }, inserts, updates };
}

/** Google simulado por rota. `planilhaExiste`, `abasExistentes` e `falha` (título da aba que falha na gravação). */
function fakeGoogle(opts: { planilhaExiste?: boolean; abasExistentes?: string[]; falhaAba?: string } = {}) {
  const chamadas: { metodo: string; url: string; body?: string }[] = [];
  const abas = new Set(opts.abasExistentes ?? ['ANALITICO', 'Em aberto', 'RETIRADAS', 'Receitas IXC']);
  const fetchFn = (async (url: string, init: RequestInit = {}) => {
    const u = decodeURIComponent(String(url));
    const metodo = init.method ?? 'GET';
    chamadas.push({ metodo, url: String(url), body: init.body ? String(init.body) : undefined });
    const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });
    if (String(url).startsWith('https://oauth2.googleapis.com/token')) return json({ access_token: 'token-de-teste' });
    if (String(url).startsWith('https://www.googleapis.com/drive/v3/files')) return json({ files: opts.planilhaExiste === false ? [] : [{ id: 'PLAN-ID' }] });
    if (u.includes(':batchUpdate')) return json({});
    if (u.includes('?fields=sheets.properties.title')) return json({ sheets: [...abas].map(t => ({ properties: { title: t } })) });
    if (u.includes('fields=sheets.properties(sheetId,title)')) return json({ sheets: [...abas].map(t => ({ properties: { title: t, sheetId: 1 } })) });
    if (metodo === 'GET' && u.includes('/values/')) return json({ values: [['cabecalho']] });
    if (metodo === 'PUT') {
      const aba = [...abas, 'ANALITICO', 'Em aberto', 'RETIRADAS', 'Receitas IXC'].find(a => u.includes(`'${a}'!`));
      if (opts.falhaAba && aba === opts.falhaAba) return json({ error: { message: 'detalhe interno' } }, 500);
      return json({});
    }
    return json({});
  }) as unknown as typeof fetch;
  return { fetchFn, chamadas };
}

const MES = { ano: 2026, mes: 11 };
const AGORA = new Date('2026-11-25T15:00:00Z');
const pagoMes = (id: string, extra: Record<string, any> = {}) => ({ id, dados: { competencia: '2026-11', dataVencimento: '2026-11-10', dataPagamento: '2026-11-12', valor: 100, banco: 'Bradesco', classificacao: 'DESPESAS', planoContas: 'Energia', item: `CONTA ${id}`, formaPagamento: 'Transferência', filial: 'Filial - Açailândia', empresaNome: 'RA', status: 'pago', ...extra } });
const caixaIxc = { id: 'ixc-ibl-fn_areceber_baixas-9', dados: { competencia: '2026-11', dataVencimento: '2026-11-03', dataPagamento: '2026-11-03', valor: 80, banco: 'Dinheiro', classificacao: 'RECEITAS', planoContas: 'Dinheiro', item: 'VENDA', formaPagamento: 'DINHEIRO SISTEMA', filial: 'Filial - Igarapé', empresaNome: 'IBL NET', ixc: { documento: 'D9' }, status: 'pago' } };
const caixaSistema = { id: 'PLAN-REC-1', dados: { competencia: '2026-11', dataVencimento: '2026-11-03', dataPagamento: '2026-11-03', valor: 55, banco: 'Dinheiro', classificacao: 'RECEITAS', planoContas: 'Dinheiro', item: 'CAIXA LOJA', formaPagamento: 'DINHEIRO SISTEMA', filial: 'Filial - Açailândia', empresaNome: 'RA', status: 'pago' } };
const aberto = { id: 'ABERTO-1', dados: { competencia: '2026-11', dataVencimento: '2026-11-20', valor: 50.5, banco: 'Bradesco', classificacao: 'RETIRADA SÓCIO', planoContas: 'Retirada', item: 'RETIRADA', formaPagamento: '', filial: 'Filial - Açailândia', empresaNome: 'RA', centroCusto: 'ADM', status: 'pendente' } };

const cfg = (over: Partial<ConfigExportacao> = {}) => lerConfigExportacao({ ...CONFIG_PADRAO, ativo: true, ...over });

describe('exportação do mês: caminho feliz', () => {
  it('grava as quatro abas de dados com os cabeçalhos certos; o caixa do ANALITICO fica de fora; sem abas de receita antiga', async () => {
    const g = fakeGoogle();
    const { db } = fakeDb([pagoMes('1'), caixaIxc, caixaSistema, aberto]);
    const r = await exportarPlanilhasDoMes({ db, env: { [SEGREDO_GOOGLE]: await credencialDeTeste() }, fetchFn: g.fetchFn, agora: AGORA, mes: MES, config: cfg() });
    expect(r.status).toBe('ok');
    expect(r.planilha).toBe('ORÇAMENTO NOVEMBRO 2026 - ANALITICO (APP)');
    const porAba = Object.fromEntries(r.abas.map(a => [a.aba, a.quantidade]));
    expect(porAba).toEqual({ ANALITICO: 1, 'Em aberto': 1, RETIRADAS: 1, 'Receitas IXC': 1 });
    const escritas = g.chamadas.filter(c => c.metodo === 'PUT').map(c => decodeURIComponent(c.url));
    expect(escritas.some(u => u.includes("'Receitas Analitico'") || u.includes("'Receitas Sisgp'"))).toBe(false);
    const put = (aba: string) => JSON.parse(g.chamadas.find(c => c.metodo === 'PUT' && decodeURIComponent(c.url).includes(`'${aba}'!`))!.body!);
    expect(put('ANALITICO').values[0]).toEqual(['Data De Vencimento', 'Classificação', 'Plano de Contas', 'Descrição', 'Forma de Pagamento', 'Banco', 'Filial', 'Valor', 'Data do Pagamento', 'Grupo']);
    expect(put('ANALITICO').values[1][0]).toBe('10/11/2026');
    expect(put('ANALITICO').values.some((l: any[]) => l.includes('VENDA') || l.includes('CAIXA LOJA'))).toBe(false);
    expect(put('Receitas IXC').values[1]).toEqual(['03/11/2026', 'IBL NET', 'Igarapé', false, 'VENDA', '', '80,00', 'N', 'CAIXA DINHEIRO GERAL', 'C', '', 'Dinheiro Sistema', 'D9']);
    expect(put('Em aberto').values[0][9]).toBe('Centro');
    expect(put('RETIRADAS').values[1][9]).toBe('RA');
  });

  it('valores com vírgula, datas dd/mm/aaaa e envio USER_ENTERED', async () => {
    const g = fakeGoogle();
    const { db } = fakeDb([pagoMes('1', { valor: 1234.5 })]);
    await exportarPlanilhasDoMes({ db, env: { [SEGREDO_GOOGLE]: await credencialDeTeste() }, fetchFn: g.fetchFn, agora: AGORA, mes: MES, config: cfg() });
    const put = g.chamadas.find(c => c.metodo === 'PUT' && decodeURIComponent(c.url).includes("'ANALITICO'!"))!;
    expect(put.url).toContain('USER_ENTERED');
    expect(put.body).toContain('1234,50');
  });
});

describe('reprocessar e planilha inexistente', () => {
  it('reprocessar um mês anterior: só atualiza as abas de dados (nada é criado no Drive nem novas abas)', async () => {
    const g = fakeGoogle();
    const { db } = fakeDb([pagoMes('1', { competencia: '2026-10', dataVencimento: '2026-10-10', dataPagamento: '2026-10-12' })]);
    const r = await exportarPlanilhasDoMes({ db, env: { [SEGREDO_GOOGLE]: await credencialDeTeste() }, fetchFn: g.fetchFn, agora: AGORA, mes: { ano: 2026, mes: 10 }, config: cfg() });
    expect(r.planilha).toBe('ORÇAMENTO OUTUBRO 2026 - ANALITICO (APP)');
    expect(r.status).toBe('ok');
    // a única atualização de planilha é a formatação do cabeçalho (nenhuma aba nova)
    expect(g.chamadas.some(c => c.metodo === 'POST' && c.body?.includes('addSheet'))).toBe(false);
    expect(g.chamadas.some(c => c.metodo === 'POST' && c.url.includes('googleapis.com/drive'))).toBe(false);
  });

  it('planilha do mês não existe: erro claro, nada criado (a cópia depende da migração do script)', async () => {
    const g = fakeGoogle({ planilhaExiste: false });
    const { db } = fakeDb([pagoMes('1')]);
    const r = await exportarPlanilhasDoMes({ db, env: { [SEGREDO_GOOGLE]: await credencialDeTeste() }, fetchFn: g.fetchFn, agora: AGORA, mes: MES, config: cfg() });
    expect(r.status).toBe('erro');
    expect(r.erro).toContain('não existe');
    expect(r.erro).toContain('migração do script');
    expect(g.chamadas.filter(c => c.metodo === 'PUT')).toHaveLength(0);
    // (a troca de token é um POST ao endereço de autenticação; o resto não pode criar nada)
    expect(g.chamadas.filter(c => c.metodo === 'POST' && !c.url.startsWith('https://oauth2'))).toHaveLength(0);
  });
});

describe('falhas', () => {
  it('falha numa aba não impede as outras: status parcial, a falha vem com mensagem segura', async () => {
    const g = fakeGoogle({ falhaAba: 'Em aberto' });
    const { db } = fakeDb([pagoMes('1'), aberto]);
    const r = await exportarPlanilhasDoMes({ db, env: { [SEGREDO_GOOGLE]: await credencialDeTeste() }, fetchFn: g.fetchFn, agora: AGORA, mes: MES, config: cfg() });
    expect(r.status).toBe('parcial');
    const porAba = Object.fromEntries(r.abas.map(a => [a.aba, a.status]));
    expect(porAba).toEqual({ ANALITICO: 'ok', 'Em aberto': 'erro', RETIRADAS: 'ok', 'Receitas IXC': 'ok' });
    const falha = r.abas.find(a => a.aba === 'Em aberto')!;
    expect(falha.erro).toBe('Google Sheets (gravar bloco) respondeu HTTP 500.');
    expect(JSON.stringify(r)).not.toContain('detalhe interno');
  });

  it('credencial ausente: erro claro no resultado, sem nenhuma chamada ao Google, sem conteúdo do segredo', async () => {
    const g = fakeGoogle();
    const { db } = fakeDb([pagoMes('1')]);
    const r = await exportarPlanilhasDoMes({ db, env: {}, fetchFn: g.fetchFn, agora: AGORA, mes: MES, config: cfg() });
    expect(r.status).toBe('erro');
    expect(r.erro).toBe(`Credencial do Google não configurada (segredo ${SEGREDO_GOOGLE}).`);
    expect(g.chamadas).toHaveLength(0);
  });

  it('credencial inválida: erro sem mostrar o conteúdo recebido', async () => {
    const g = fakeGoogle();
    const { db } = fakeDb([]);
    const r = await exportarPlanilhasDoMes({ db, env: { [SEGREDO_GOOGLE]: '{"client_email":"pessoa-real@empresa.com"' }, fetchFn: g.fetchFn, agora: AGORA, mes: MES, config: cfg() });
    expect(r.status).toBe('erro');
    expect(JSON.stringify(r)).not.toContain('pessoa-real');
  });
});

describe('registro e desempenho', () => {
  it('executarExportacao registra no histórico sem segredo nem token', async () => {
    const g = fakeGoogle();
    const { db, inserts, updates } = fakeDb([pagoMes('1')]);
    const cred = await credencialDeTeste();
    await executarExportacao({ db, env: { [SEGREDO_GOOGLE]: cred }, fetchFn: g.fetchFn, agora: AGORA, mes: MES, config: cfg() });
    const reg = inserts.find(i => i.tabela === 'catalogos')!;
    expect(reg.row.tipo).toBe(TIPO_EXECUCAO_EXPORTACAO);
    // o registro é gravado "em andamento" antes das abas; o resultado final vai no mesmo registro
    expect(reg.row.dados.status).toBe('em_andamento');
    const fim = updates.filter(u => u.tabela === 'catalogos').at(-1)!.dados;
    expect(fim.abas).toHaveLength(4);
    for (const texto of [JSON.stringify(reg.row), JSON.stringify(fim)]) {
      expect(texto).not.toContain('BEGIN PRIVATE KEY');
      expect(texto).not.toContain('token-de-teste');
      expect(texto).not.toContain('app@projeto');
    }
  });

  it('paginação: 1.200 lançamentos do mês chegam inteiros (uma página não é o fim)', async () => {
    const muitos = Array.from({ length: PAGINA_CONSULTA + 200 }, (_, i) => pagoMes(`L${i}`));
    const { db } = fakeDb(muitos);
    const lidos = await carregarLancamentosDoMes(db, MES);
    expect(lidos).toHaveLength(PAGINA_CONSULTA + 200);
  });
});

describe('a escrita nunca toca as colunas à direita das abas', () => {
  it('cada faixa gravada e limpa termina em J (3 abas) ou M (Receitas IXC); nenhuma referencia K ou além', async () => {
    const g = fakeGoogle();
    // planilha com linhas antigas (excedente) e fórmulas em K1 e L:R: a escrita não pode tocar nelas
    const fetchComExcedente = (async (url: string, init: RequestInit = {}) => {
      if (init.method === undefined && String(url).includes('/values/') && String(url).includes('!A:A')) {
        return new Response(JSON.stringify({ values: Array.from({ length: 40 }, () => ['x']) }), { status: 200 });
      }
      return g.fetchFn(url, init);
    }) as unknown as typeof fetch;
    const { db } = fakeDb([pagoMes('1'), aberto, caixaIxc]);
    await exportarPlanilhasDoMes({ db, env: { [SEGREDO_GOOGLE]: await credencialDeTeste() }, fetchFn: fetchComExcedente, agora: AGORA, mes: MES, config: cfg() });
    const faixas = g.chamadas.filter(c => (c.metodo === 'PUT' || c.url.endsWith(':clear')) && c.url.includes('/values/')).map(c => decodeURIComponent(c.url));
    expect(faixas.length).toBeGreaterThan(0);
    for (const f of faixas) {
      const fim = f.match(/!A\d+:([A-Z]+)\d+/);
      expect(fim).not.toBeNull();
      const coluna = fim![1]!;
      expect(['J', 'M']).toContain(coluna);
      expect(f).not.toMatch(/!K|!L\d|!N\d|!Z/);
    }
    expect(faixas.some(f => f.includes("'Receitas IXC'!A1:M"))).toBe(true);
    expect(faixas.some(f => f.includes("'ANALITICO'!A1:J"))).toBe(true);
  });
});
