import { describe, it, expect } from 'vitest';
import { planejarReceitasCaixa, lerReceitasCaixa, empresaParaComparar } from '@/lib/sisgp-receitas';
import { importarReceitasSisgp } from '@/lib/receitas-sisgp-run';
import { CONFIG_PADRAO, lerConfigExportacao } from '@/lib/exportacao-sheets';
import { SEGREDO_GOOGLE } from '@/lib/google-auth';
import { listarExecucoesExportacao, ordenarHistorico } from '@/lib/exportacao-sheets-run';
import { TIPO_EXECUCAO_EXPORTACAO } from '@/lib/exportacao-sheets';
import { listarReceitasSisgp, TIPO_EXECUCAO_RECEITAS_SISGP } from '@/lib/receitas-sisgp-run';

const CAB = ['data', 'Grupo', 'filialMovimento', 'sangria', 'historico', 'natureza', 'valor', 'status', 'conta', 'tipoMovimento', 'observacoes', 'Forma de Pagamento', 'id'];
const linhaAba = (p: { grupo: string; filial: string; data: string; valor: string; id: string }) =>
  [p.data, p.grupo, p.filial, 'FALSE', 'VENDA BALCÃO', '', p.valor, 'N', 'CAIXA', 'C', '', 'Dinheiro Sistema', p.id];
const linhaDb = (id: string, empresa: string, data: string, valor: number) => ({
  id, dados: { classificacao: 'RECEITAS', banco: 'Dinheiro', empresaNome: empresa, dataPagamento: data, valor },
});
const b64 = (bytes: ArrayBuffer) => { let s = ''; for (const x of new Uint8Array(bytes)) s += String.fromCharCode(x); return btoa(s); };
async function credencial(): Promise<string> {
  const par = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64(await crypto.subtle.exportKey('pkcs8', par.privateKey)).match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ client_email: 'app@projeto.iam.gserviceaccount.com', private_key: pem });
}
function fakeDb(tabelas: Record<string, any[]>) {
  const inserts: any[] = [];
  const campo = (r: any, path: string) => (path === 'id' ? r.id : path.startsWith('dados->>') ? r.dados?.[path.slice(8)] : r[path]);
  const from = (tabela: string) => {
    const filtros: ((r: any) => boolean)[] = [];
    let faixa: [number, number] | null = null;
    const q: any = {};
    q.select = () => q; q.order = () => q; q.limit = () => q;
    q.range = (de: number, ate: number) => { faixa = [de, ate]; return q; };
    q.eq = (c: string, v: unknown) => { filtros.push(r => String(campo(r, c) ?? '') === String(v)); return q; };
    q.in = (c: string, vs: unknown[]) => { filtros.push(r => vs.includes(campo(r, c))); return q; };
    q.gte = (c: string, v: string) => { filtros.push(r => String(campo(r, c) ?? '') >= v); return q; };
    q.lte = (c: string, v: string) => { filtros.push(r => String(campo(r, c) ?? '') <= v); return q; };
    q.insert = (l: any) => { const lista = Array.isArray(l) ? l : [l]; inserts.push(...lista); (tabelas[tabela] ??= []).push(...lista); return Promise.resolve({ error: null }); };
    q.then = (ok: any, ko: any) => {
      const base = (tabelas[tabela] ?? []).filter(r => filtros.every(f => f(r)));
      const rows = faixa ? base.slice(faixa[0], faixa[1] + 1) : base;
      return Promise.resolve({ data: rows, error: null }).then(ok, ko);
    };
    return q;
  };
  return { db: { from }, inserts, tabelas };
}
const BANCOS = [{ id: 1, dados: { nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia' } }];
const MES = { ano: 2026, mes: 11 };
const cfg = () => lerConfigExportacao({ ...CONFIG_PADRAO, ativo: true });

describe('OLIVEIRA e OUTROS casam com o caixa da RA no "já existe"', () => {
  it('empresaParaComparar: OLIVEIRA e OUTROS são RA em qualquer filial; criar segue a regra Castanhal', () => {
    expect(empresaParaComparar('OLIVEIRA', 'Açailândia')).toBe('RA');
    expect(empresaParaComparar('outros', 'Qualquer')).toBe('RA');
    expect(empresaParaComparar('FOO', 'Castanhal')).toBeUndefined();
  });

  it('planilha OLIVEIRA · Dinheiro · 05/11 · 100,00 casa com a RA já lançada: 0 criadas, 1 já existia', () => {
    const linhas = lerReceitasCaixa([{ id: '7', data: '2026-11-05', Grupo: 'OLIVEIRA', filialMovimento: 'Açailândia', valor: 100, 'Forma de Pagamento': 'Dinheiro Sistema', tipoMovimento: 'C', status: 'N', sangria: 'FALSE', historico: 'X', observacoes: '' }]);
    const plano = planejarReceitasCaixa(linhas, { filiais: [] as any, existentes: [{ id: 'm1', banco: 'Dinheiro', empresaNome: 'RA', dataPagamento: '2026-11-05', valor: 100 }] });
    expect(plano.criar).toHaveLength(0);
    expect(plano.jaExiste).toHaveLength(1);
  });

  it('OLIVEIRA fora de Castanhal, sem caixa correspondente: cria como RA (mesma regra das despesas)', () => {
    const linhas = lerReceitasCaixa([{ id: '8', data: '2026-11-05', Grupo: 'OLIVEIRA', filialMovimento: 'Açailândia', valor: 50, 'Forma de Pagamento': 'Dinheiro Sistema', tipoMovimento: 'C', status: 'N', sangria: 'FALSE', historico: 'X', observacoes: '' }]);
    const plano = planejarReceitasCaixa(linhas, { filiais: [] as any, existentes: [] });
    expect(plano.criar.map(c => [c.id, c.empresa])).toEqual([['sisgp-rec-8', 'RA']]);
    expect(plano.jaExiste).toHaveLength(0);
  });

  it('aba SISGP com OLIVEIRA e o mesmo caixa já lançado como RA: 0 criadas, 1 já existia', async () => {
    const f = fakeDb({ movimentos: [linhaDb('m1', 'RA', '2026-11-05', 100)], bancos: BANCOS });
    const aba = [CAB, linhaAba({ grupo: 'OLIVEIRA', filial: 'Açailândia', data: '05/11/2026', valor: '100,00', id: '7' })];
    const r = await importarReceitasSisgp({ db: f.db, env: { [SEGREDO_GOOGLE]: await credencial() }, fetchFn: fakeGoogleFn(aba), agora: new Date('2026-11-25T15:00:00Z'), mes: MES, config: cfg() });
    expect(r.status).toBe('ok');
    expect(r.criadas).toBe(0);
    expect(r.jaExistentes).toBe(1);
    expect(f.inserts).toHaveLength(0);
  });
});

function fakeGoogleFn(valores: unknown[][]) {
  return (async (url: string) => {
    const u = decodeURIComponent(String(url));
    const j = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
    if (u.startsWith('https://oauth2')) return j({ access_token: 't' });
    if (u.startsWith('https://www.googleapis.com/drive')) return j({ files: [{ id: 'PLAN' }] });
    if (u.includes('?fields=sheets.properties.title')) return j({ sheets: [{ properties: { title: 'Receitas Sisgp' } }] });
    if (u.includes("'Receitas Sisgp'!A:AZ")) return j({ values: valores });
    return j({});
  }) as unknown as typeof fetch;
}

describe('histórico em ordem de data/hora real (mais recente no topo)', () => {
  it('ordenarHistorico coloca 21:08 antes de 20:30 mesmo que tenham sido gravadas fora de ordem', () => {
    const r = ordenarHistorico([{ em: '2026-11-26T20:10:00.000Z' }, { em: '2026-11-26T21:08:00.000Z' }, { em: '2026-11-26T20:30:00.000Z' }], 10);
    expect(r.map(x => x.em)).toEqual(['2026-11-26T21:08:00.000Z', '2026-11-26T20:30:00.000Z', '2026-11-26T20:10:00.000Z']);
  });
  it('listarExecucoesExportacao e listarReceitasSisgp usam essa ordem', async () => {
    const f = fakeDb({
      catalogos: [
        { id: 1, tipo: TIPO_EXECUCAO_EXPORTACAO, dados: { em: '2026-11-26T20:10:00.000Z' } },
        { id: 2, tipo: TIPO_EXECUCAO_EXPORTACAO, dados: { em: '2026-11-26T21:08:00.000Z' } },
        { id: 3, tipo: TIPO_EXECUCAO_EXPORTACAO, dados: { em: '2026-11-26T20:30:00.000Z' } },
        { id: 4, tipo: TIPO_EXECUCAO_RECEITAS_SISGP, dados: { em: '2026-11-26T20:10:00.000Z' } },
        { id: 5, tipo: TIPO_EXECUCAO_RECEITAS_SISGP, dados: { em: '2026-11-26T21:08:00.000Z' } },
      ],
    });
    const exp = await listarExecucoesExportacao(f.db);
    expect(exp.map(e => e.em)).toEqual(['2026-11-26T21:08:00.000Z', '2026-11-26T20:30:00.000Z', '2026-11-26T20:10:00.000Z']);
    const rec = await listarReceitasSisgp(f.db);
    expect(rec.map(e => e.em)).toEqual(['2026-11-26T21:08:00.000Z', '2026-11-26T20:10:00.000Z']);
  });
});
