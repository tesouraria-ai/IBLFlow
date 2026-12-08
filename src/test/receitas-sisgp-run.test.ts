import { describe, it, expect } from 'vitest';
import { importarReceitasSisgp, executarReceitasSisgp, listarReceitasSisgp, TIPO_EXECUCAO_RECEITAS_SISGP } from '@/lib/receitas-sisgp-run';
import { CONFIG_PADRAO, lerConfigExportacao, mesDaOperacao, ESQUEMA_MES_OPCIONAL, type ConfigExportacao } from '@/lib/exportacao-sheets';
import { SEGREDO_GOOGLE } from '@/lib/google-auth';
import { lancamentoCancelado } from '@/lib/aprovacoes';
import { rotuloEstornoSisgp, estornosDaAba } from '@/lib/receitas-sisgp-sync';

const b64 = (bytes: ArrayBuffer) => { let s = ''; for (const x of new Uint8Array(bytes)) s += String.fromCharCode(x); return btoa(s); };
async function credencial(): Promise<string> {
  const par = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64(await crypto.subtle.exportKey('pkcs8', par.privateKey)).match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ client_email: 'app@projeto.iam.gserviceaccount.com', private_key: pem });
}

type Linha = { id: string; dados: Record<string, any> } | Record<string, any>;
/** Banco simulado com filtros de verdade (eq, in, gte, lte) sobre `dados->>campo` e `id`; insert e histórico em catálogos. */
function fakeDb(tabelas: Record<string, Linha[]>) {
  const inserts: { tabela: string; linha: any }[] = [];
  const campo = (r: any, path: string) => {
    if (path === 'id') return r.id;
    if (path.startsWith('dados->>')) return r.dados?.[path.slice(8)];
    return r[path];
  };
  const from = (tabela: string) => {
    const filtros: ((r: any) => boolean)[] = [];
    let faixa: [number, number] | null = null;
    const q: any = {};
    q.select = () => q;
    q.order = () => q;
    q.limit = () => q;
    q.eq = (c: string, v: unknown) => { filtros.push(r => String(campo(r, c) ?? '') === String(v)); return q; };
    q.in = (c: string, vs: unknown[]) => { filtros.push(r => vs.includes(campo(r, c))); return q; };
    q.gte = (c: string, v: string) => { filtros.push(r => String(campo(r, c) ?? '') >= v); return q; };
    q.lte = (c: string, v: string) => { filtros.push(r => String(campo(r, c) ?? '') <= v); return q; };
    q.range = (de: number, ate: number) => { faixa = [de, ate]; return q; };
    q.limit = (n: number) => { faixa = [0, n - 1]; return q; }; q.gt = (_c: string, v: string) => { q.ultimo = v; return q; };
    q.update = (vals: any) => {
      const confere: ((r: any) => boolean)[] = [];
      const u: any = {};
      u.eq = (c: string, v: unknown) => { confere.push(r => String(campo(r, c) ?? '') === String(v)); return u; };
      u.select = () => {
        const alvo = (tabelas[tabela] ?? []).filter(r => confere.every(f => f(r)));
        for (const r of alvo) Object.assign(r, vals);
        return Promise.resolve({ data: alvo.map(r => ({ id: r.id })), error: null });
      };
      return u;
    };
    q.insert = (linhas: any) => {
      const lista = Array.isArray(linhas) ? linhas : [linhas];
      for (const l of lista) {
        if (tabela === 'movimentos' && (tabelas.movimentos ?? []).some((m: any) => m.id === l.id)) return Promise.resolve({ error: { message: 'duplicado' } });
        inserts.push({ tabela, linha: l });
        (tabelas[tabela] ??= []).push(l.id !== undefined ? l : { id: `c${inserts.length}`, ...l });
      }
      return Promise.resolve({ error: null });
    };
    q.then = (ok: any, ko: any) => {
      const base = (tabelas[tabela] ?? []).filter(r => filtros.every(f => f(r)));
      const ord = [...base].filter((r: any) => q.ultimo === undefined || String(r.id) > String(q.ultimo)).sort((x: any, y: any) => String(x.id) < String(y.id) ? -1 : String(x.id) > String(y.id) ? 1 : 0);
      const rows = faixa ? ord.slice(faixa[0], faixa[1] + 1) : ord;
      return Promise.resolve({ data: rows, error: null }).then(ok, ko);
    };
    return q;
  };
  return { db: { from }, inserts, tabelas };
}

/** Google simulado: token, planilha achada, títulos das abas e os valores da aba "Receitas Sisgp". */
function fakeGoogle(opts: { valores?: string[][]; planilhaExiste?: boolean; abas?: string[]; estornos?: unknown[][] } = {}) {
  const chamadas: string[] = [];
  const fn = (async (url: string, init: RequestInit = {}) => {
    const u = decodeURIComponent(String(url));
    chamadas.push(`${init.method ?? 'GET'} ${u}`);
    const j = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
    if (u.startsWith('https://oauth2')) return j({ access_token: 't' });
    if (u.startsWith('https://www.googleapis.com/drive')) return j({ files: opts.planilhaExiste === false ? [] : [{ id: 'PLAN' }] });
    if (u.includes('?fields=sheets.properties.title')) return j({ sheets: (opts.abas ?? ['ANALITICO', 'Receitas Sisgp', ...(opts.estornos ? ['Estornos Sisgp'] : [])]).map(t => ({ properties: { title: t } })) });
    if (u.includes("'Receitas Sisgp'!A:AZ")) return j({ values: opts.valores ?? [] });
    if (u.includes("'Estornos Sisgp'!A:AZ")) return j({ values: opts.estornos ?? [] });
    return j({});
  }) as unknown as typeof fetch;
  return { fn, chamadas };
}

const CAB = ['data', 'Grupo', 'filialMovimento', 'sangria', 'historico', 'natureza', 'valor', 'status', 'conta', 'tipoMovimento', 'observacoes', 'Forma de Pagamento', 'id', 'extra'];
const linha = (p: Record<string, string>) => [p.data ?? '16/11/2026', p.Grupo ?? 'RA', p.filialMovimento ?? 'Açailândia', p.sangria ?? 'FALSE', p.historico ?? 'VENDA BALCÃO', '', p.valor ?? '80,00', p.status ?? 'N', 'CAIXA', p.tipoMovimento ?? 'C', '', p.forma ?? 'Dinheiro Sistema', p.id ?? '1001', 'x'];
const ABA = (...linhas: string[][]) => [CAB, ...linhas];
const AGORA = new Date('2026-11-25T15:00:00Z');
const MES = { ano: 2026, mes: 11 };
const cfg = (over: Partial<ConfigExportacao> = {}) => lerConfigExportacao({ ...CONFIG_PADRAO, ativo: true, ...over });
const BANCOS = [{ id: 1, dados: { nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia' } }];
const rodar = async (db: any, valores: string[][], extra: { planilhaExiste?: boolean; abas?: string[]; estornos?: unknown[][] } = {}) => {
  const g = fakeGoogle({ valores, ...extra });
  const r = await importarReceitasSisgp({ db, env: { [SEGREDO_GOOGLE]: await credencial() }, fetchFn: g.fn, agora: AGORA, mes: MES, config: cfg() });
  return { r, g };
};
const sisgpNoBanco = (tabelas: Record<string, any[]>) => (tabelas.movimentos ?? []).filter(m => String(m.id).startsWith('sisgp-rec-'));

describe('importação das receitas SISGP', () => {
  it('cria as receitas válidas: conciliadas com o caixa, id sisgp-rec-<id>, sem sangria, outras formas, IXC e débitos', async () => {
    const f = fakeDb({ movimentos: [], bancos: BANCOS });
    const { r } = await rodar(f.db, ABA(
      linha({ id: '1', valor: '80,00' }),
      linha({ id: '2', forma: 'Deposito Sistema', Grupo: 'VE', filialMovimento: 'Dom Eliseu', valor: '1.234,50' }),
      linha({ id: '3', sangria: 'TRUE' }),                 // sangria
      linha({ id: '4', Grupo: 'IBL NET' }),                 // IXC
      linha({ id: '5', forma: 'PIX' }),                    // outra forma
      linha({ id: '6', tipoMovimento: 'D' }),              // débito
    ));
    expect(r.status).toBe('ok');
    expect(r.criadas).toBe(2);
    expect(r.ignoradas).toMatchObject({ sangria: 1, grupo_ixc: 1, outra_forma: 1, tipo_nao_credito: 1 });
    const criados = sisgpNoBanco(f.tabelas);
    expect(criados.map(c => c.id).sort()).toEqual(['sisgp-rec-1', 'sisgp-rec-2']);
    const um = criados.find(c => c.id === 'sisgp-rec-1')!;
    expect(um.dados).toMatchObject({ status: 'conciliado', conciliadoCom: 'SISGP-CAIXA-REC-1', conciliadoPor: 'SISGP', banco: 'Dinheiro', formaPagamento: 'Dinheiro Sistema', valor: 80, dataPagamento: '2026-11-16' });
    expect(criados.find(c => c.id === 'sisgp-rec-2')!.dados).toMatchObject({ banco: 'Depósitos Sistema', valor: 1234.5 });
  });

  it('reimportar a mesma aba não cria nada (já existe pelo id)', async () => {
    const f = fakeDb({ movimentos: [], bancos: BANCOS });
    const valores = ABA(linha({ id: '1' }), linha({ id: '2', valor: '10,00' }));
    await rodar(f.db, valores);
    const { r } = await rodar(f.db, valores);
    expect(r.criadas).toBe(0);
    expect(r.jaExistentes).toBe(2);
    expect(sisgpNoBanco(f.tabelas)).toHaveLength(2);
    expect(r.totalPendencias).toBe(0);
  });

  it('linha que vira X é cancelada automaticamente: não é removida, sai dos totais e não vira pendência', async () => {
    const f = fakeDb({ movimentos: [], bancos: BANCOS });
    await rodar(f.db, ABA(linha({ id: '1' }), linha({ id: '2', valor: '10,00' }), linha({ id: '3', valor: '20,00' })));
    const { r } = await rodar(f.db, ABA(linha({ id: '1' }), linha({ id: '2', valor: '10,00', status: 'X' }), linha({ id: '3', valor: '20,00' })));
    expect(r.criadas).toBe(0);
    expect(r.canceladasSisgp).toBe(1);
    expect(r.canceladas.map(c => c.id)).toEqual(['sisgp-rec-2']);
    expect(r.sumiram).toBe(0);
    expect(r.pendencias).toEqual([]);
    expect(sisgpNoBanco(f.tabelas)).toHaveLength(3); // nada foi removido
    const cancelada = sisgpNoBanco(f.tabelas).find(c => c.id === 'sisgp-rec-2')!;
    expect(cancelada.dados).toMatchObject({ situacaoPagamento: 'cancelada', valor: 10 });
    expect(cancelada.dados.canceladoSisgp).toMatchObject({ status: 'X', motivo: 'Cancelado/estornado no SISGP', em: AGORA.toISOString(), situacaoAnterior: null });
    expect(lancamentoCancelado(cancelada.dados)).toBe(true); // mesmo filtro de "cancelada": fora dos totais
  });

  it('receita SISGP que sumiu da aba: pendência "sumiu da aba", sem remover', async () => {
    const f = fakeDb({ movimentos: [], bancos: BANCOS });
    const base = Array.from({ length: 10 }, (_, i) => linha({ id: String(i + 1), valor: `${i + 1},00` }));
    await rodar(f.db, ABA(...base));
    // 1 de 10 sumiu (10%, abaixo da trava); a nova (id 11) entra
    const { r } = await rodar(f.db, ABA(...base.slice(1), linha({ id: '11', valor: '5,00' })));
    expect(r.status).toBe('ok');
    expect(r.sumiram).toBe(1);
    expect(r.pendencias.map(p => [p.tipo, p.id])).toContainEqual(['sumiu_da_aba', 'sisgp-rec-1']);
    // a receita que sumiu continua no banco; a nova (id 11) foi criada
    expect(sisgpNoBanco(f.tabelas)).toHaveLength(11);
    expect(sisgpNoBanco(f.tabelas).map(c => c.id)).toContain('sisgp-rec-1');
    expect(r.criadas).toBe(1);
  });

  it('"já existe" contra lançamento de planilha (PLAN-rec) do mesmo dia, empresa, banco e valor: não cria', async () => {
    const f = fakeDb({ movimentos: [{ id: 'PLAN-REC-9', dados: { banco: 'Dinheiro', empresaNome: 'RA', dataPagamento: '2026-11-16', valor: 80, classificacao: 'RECEITAS', item: 'PLANILHA' } }], bancos: BANCOS });
    const { r } = await rodar(f.db, ABA(linha({ id: '1001', valor: '80,00' })));
    expect(r.criadas).toBe(0);
    expect(r.jaExistentes).toBe(1);
    expect(sisgpNoBanco(f.tabelas)).toHaveLength(0);
  });

  it('pendências (não gravar): empresa não reconhecida, valor zero e data fora do mês aparecem na lista', async () => {
    const f = fakeDb({ movimentos: [], bancos: BANCOS });
    const { r } = await rodar(f.db, ABA(
      linha({ id: '1', Grupo: 'FOO' }), linha({ id: '2', valor: '0,00' }), linha({ id: '3', data: '03/12/2026' }),
      ...Array.from({ length: 7 }, (_, i) => linha({ id: String(i + 4) })), // 1 data fora em 10 = 10%: abaixo da trava
    ));
    expect(r.status).toBe('ok');
    expect(r.criadas).toBe(7);
    expect(r.pendencias.map(p => p.tipo).sort()).toEqual(['data_fora_do_mes', 'empresa_nao_reconhecida', 'valor_zero']);
  });

  it('aba vazia ou com menos de 50% das já importadas: aviso no histórico e nada gravado', async () => {
    const f = fakeDb({ movimentos: [], bancos: BANCOS });
    await rodar(f.db, ABA(...Array.from({ length: 4 }, (_, i) => linha({ id: String(i + 1), valor: `${i + 1},00` }))));
    const pequena = await rodar(f.db, ABA(linha({ id: '1', valor: '1,00' })));
    expect(pequena.r.status).toBe('aviso');
    expect(pequena.r.aviso).toMatch(/menos de 50%/);
    expect(sisgpNoBanco(f.tabelas)).toHaveLength(4);
    const vazia = await rodar(f.db, []);
    expect(vazia.r.aviso).toMatch(/vazia/);
  });

  it('aba "Receitas Sisgp" ausente ou planilha ausente: erro claro, nada gravado', async () => {
    const f = fakeDb({ movimentos: [], bancos: BANCOS });
    const semAba = await rodar(f.db, ABA(linha({ id: '1' })), { abas: ['ANALITICO'] });
    expect(semAba.r.status).toBe('erro');
    expect(semAba.r.erro).toMatch(/aba "Receitas Sisgp" não existe/);
    const semPlanilha = await rodar(f.db, ABA(linha({ id: '1' })), { planilhaExiste: false });
    expect(semPlanilha.r.erro).toMatch(/não existe/);
    expect(sisgpNoBanco(f.tabelas)).toHaveLength(0);
  });

  it('credencial ausente: erro no resultado, sem nenhuma chamada ao Google', async () => {
    const f = fakeDb({ movimentos: [], bancos: BANCOS });
    const g = fakeGoogle({ valores: ABA(linha({ id: '1' })) });
    const r = await importarReceitasSisgp({ db: f.db, env: {}, fetchFn: g.fn, agora: AGORA, mes: MES, config: cfg() });
    expect(r.status).toBe('erro');
    expect(r.erro).toContain(SEGREDO_GOOGLE);
    expect(g.chamadas).toHaveLength(0);
  });

  it('histórico: registra as contagens e as pendências, sem credencial nem token', async () => {
    const f = fakeDb({ movimentos: [], bancos: BANCOS });
    const cred = await credencial();
    const g = fakeGoogle({ valores: ABA(linha({ id: '1' }), linha({ id: '2', Grupo: 'FOO' })) });
    const r = await executarReceitasSisgp({ db: f.db, env: { [SEGREDO_GOOGLE]: cred }, fetchFn: g.fn, agora: AGORA, mes: MES, config: cfg() });
    expect(r.criadas).toBe(1);
    const reg = f.inserts.find(i => i.tabela === 'catalogos')!;
    expect(reg.linha.tipo).toBe(TIPO_EXECUCAO_RECEITAS_SISGP);
    const texto = JSON.stringify(reg.linha);
    expect(texto).not.toContain('BEGIN PRIVATE KEY');
    expect(texto).not.toContain('app@projeto');
    expect(texto).toContain('empresa_nao_reconhecida');
    const historico = await listarReceitasSisgp(f.db);
    expect(historico[0]!.criadas).toBe(1);
  });
});

describe('datas, trava de segurança e relatório (leitura suspeita não grava)', () => {
  const linhaCrua = (id: string, data: number | string, extra: Partial<Record<'valor' | 'Grupo', string>> = {}) =>
    [data, extra.Grupo ?? 'RA', 'Açailândia', 'FALSE', 'VENDA BALCÃO', '', extra.valor ?? '80,00', 'N', 'CAIXA', 'C', '', 'Dinheiro Sistema', id, 'x'] as unknown as string[];

  it('05/11/2026 vira 2026-11-05, 26/11/2026 é válido e a serial 46331 vira 2026-11-05', async () => {
    const f = fakeDb({ movimentos: [], bancos: BANCOS });
    const { r } = await rodar(f.db, ABA(
      linha({ id: '1', data: '05/11/2026' }),
      linha({ id: '2', data: '26/11/2026' }),
      linhaCrua('3', 46331),
    ));
    expect(r.status).toBe('ok');
    expect(r.criadas).toBe(3);
    expect(r.totalPendencias).toBe(0);
    const datas = Object.fromEntries(sisgpNoBanco(f.tabelas).map(c => [c.id, c.dados.dataPagamento]));
    expect(datas).toEqual({ 'sisgp-rec-1': '2026-11-05', 'sisgp-rec-2': '2026-11-26', 'sisgp-rec-3': '2026-11-05' });
  });

  it('reimportar a mesma aba com 3.711 receitas já importadas: 0 criadas, 3.711 já existiam, 0 sumiram', async () => {
    const N = 3711;
    const aba = ABA(...Array.from({ length: N }, (_, i) => linha({ id: String(i + 1), valor: '10,00' })));
    const f = fakeDb({ movimentos: [], bancos: BANCOS });
    const primeira = await rodar(f.db, aba);
    expect(primeira.r.criadas).toBe(N);
    const segunda = await rodar(f.db, aba);
    expect(segunda.r.status).toBe('ok');
    expect(segunda.r.criadas).toBe(0);
    expect(segunda.r.jaExistentes).toBe(N);
    expect(segunda.r.sumiram).toBe(0);
    expect(segunda.r.mudaram).toBe(0);
    expect(sisgpNoBanco(f.tabelas)).toHaveLength(N);
  }, 60000);

  it('trava: mais de 20% das linhas Dinheiro/Depósito com data fora do mês → não grava nada, aviso de leitura suspeita', async () => {
    const f = fakeDb({ movimentos: [], bancos: BANCOS });
    const valores = ABA(
      ...Array.from({ length: 7 }, (_, i) => linha({ id: String(i + 1) })),
      ...Array.from({ length: 3 }, (_, i) => linha({ id: String(i + 8), data: '15/10/2026' })), // 3 de 10 = 30%
    );
    const { r } = await rodar(f.db, valores);
    expect(r.status).toBe('aviso');
    expect(r.aviso).toMatch(/^leitura suspeita – conferir formato da aba/);
    expect(r.criadas).toBe(0);
    expect(f.inserts).toHaveLength(0);
    expect(r.pendenciasPorMotivo).toMatchObject({ data_fora_do_mes: 3 });
  });

  it('dentro do limite (2 de 10 = 20%) não dispara a trava e grava as válidas', async () => {
    const f = fakeDb({ movimentos: [], bancos: BANCOS });
    const valores = ABA(
      ...Array.from({ length: 8 }, (_, i) => linha({ id: String(i + 1) })),
      ...Array.from({ length: 2 }, (_, i) => linha({ id: String(i + 9), data: '15/10/2026' })),
    );
    const { r } = await rodar(f.db, valores);
    expect(r.status).toBe('ok');
    expect(r.criadas).toBe(8);
    expect(r.pendenciasPorMotivo).toMatchObject({ data_fora_do_mes: 2 });
  });

  it('trava: mais de 20% das receitas já importadas sumiram da aba → não grava nada', async () => {
    const f = fakeDb({ movimentos: [], bancos: BANCOS });
    const todas = Array.from({ length: 10 }, (_, i) => linha({ id: String(i + 1) }));
    await rodar(f.db, ABA(...todas));
    const antes = f.inserts.length;
    const { r } = await rodar(f.db, ABA(...todas.slice(0, 7), linha({ id: '99' }))); // 3 de 10 sumiram = 30%
    expect(r.status).toBe('aviso');
    expect(r.aviso).toMatch(/leitura suspeita – conferir formato da aba/);
    expect(r.sumiram).toBe(3);
    expect(f.inserts.length).toBe(antes);
    expect(sisgpNoBanco(f.tabelas)).toHaveLength(10); // nada removido, nada criado
  });

  it('relatório: pendências contadas por motivo', async () => {
    const f = fakeDb({ movimentos: [], bancos: BANCOS });
    const { r } = await rodar(f.db, ABA(linha({ id: '1' }), linha({ id: '2', Grupo: 'FOO' })));
    expect(r.pendenciasPorMotivo).toEqual({ empresa_nao_reconhecida: 1 });
    expect(r.criadas).toBe(1);
  });
});

describe('cancelamento e estorno (X/E) das receitas já importadas', () => {
  const CAB_ESTORNOS = ['situacao', 'id_cancelado', 'data_estorno', 'id_estorno', 'usuario_estorno'];
  const estorno = (idCancelado: string, data = '20/11/2026') => [['E', idCancelado, data, '900', 'ADMIN']];
  const X_NA_2 = () => ABA(linha({ id: '1' }), linha({ id: '2', valor: '10,00', status: 'X' }), linha({ id: '3', valor: '20,00' }));
  const N_TUDO = () => ABA(linha({ id: '1' }), linha({ id: '2', valor: '10,00' }), linha({ id: '3', valor: '20,00' }));
  const receita = (f: ReturnType<typeof fakeDb>, id: string) => sisgpNoBanco(f.tabelas).find(c => c.id === id)!;
  const importar = async (f: ReturnType<typeof fakeDb>, valores: string[][], extra: Parameters<typeof rodar>[2] = {}) => rodar(f.db, valores, extra);

  it('com a linha na aba Estornos Sisgp: grava a data, o id e o usuário do estorno', async () => {
    const f = fakeDb({ movimentos: [], bancos: BANCOS });
    await importar(f, N_TUDO());
    const { r } = await importar(f, X_NA_2(), { estornos: [CAB_ESTORNOS, ...estorno('2')] });
    expect(r.status).toBe('ok');
    expect(r.canceladas[0]).toMatchObject({ id: 'sisgp-rec-2', dataEstorno: '2026-11-20' });
    expect(receita(f, 'sisgp-rec-2').dados.canceladoSisgp).toMatchObject({ dataEstorno: '2026-11-20', idEstorno: '900', usuarioEstorno: 'ADMIN' });
  });

  it('sem a aba Estornos Sisgp: segue sem erro e sem os dados de estorno', async () => {
    const f = fakeDb({ movimentos: [], bancos: BANCOS });
    await importar(f, N_TUDO());
    const { r } = await importar(f, X_NA_2());
    expect(r.status).toBe('ok');
    expect(r.erro).toBeNull();
    expect(receita(f, 'sisgp-rec-2').dados.canceladoSisgp.dataEstorno).toBeUndefined();
  });

  it('receita conciliada com banco não é cancelada: fica como pendência "virou X/E" com o aviso', async () => {
    const f = fakeDb({ movimentos: [], bancos: BANCOS });
    await importar(f, N_TUDO());
    // a receita 2 foi conciliada com um lançamento do extrato bancário (não só com o caixa)
    Object.assign(receita(f, 'sisgp-rec-2').dados, { status: 'conciliado', conciliadoCom: 'EXT-77' });
    const { r } = await importar(f, X_NA_2());
    expect(r.canceladasSisgp).toBe(0);
    expect(r.pendencias.map(p => [p.tipo, p.id, p.detalhe])).toEqual([['virou_x_e', 'sisgp-rec-2', 'Receita conciliada com banco foi cancelada no SISGP: verificar']]);
    expect(receita(f, 'sisgp-rec-2').dados.situacaoPagamento).toBeUndefined();
    expect(receita(f, 'sisgp-rec-2').dados.conciliadoCom).toBe('EXT-77');
  });

  it('volta para N: restaura a situação anterior e remove canceladoSisgp', async () => {
    const f = fakeDb({ movimentos: [], bancos: BANCOS });
    await importar(f, N_TUDO());
    receita(f, 'sisgp-rec-2').dados.situacaoPagamento = 'em_aberto'; // situação que tinha antes do cancelamento
    await importar(f, X_NA_2());
    expect(receita(f, 'sisgp-rec-2').dados).toMatchObject({ situacaoPagamento: 'cancelada', canceladoSisgp: { situacaoAnterior: 'em_aberto' } });
    const { r } = await importar(f, N_TUDO());
    expect(r.restauradas).toBe(1);
    expect(receita(f, 'sisgp-rec-2').dados.situacaoPagamento).toBe('em_aberto');
    expect(receita(f, 'sisgp-rec-2').dados.canceladoSisgp).toBeUndefined();
  });

  it('reimportar o mesmo arquivo com a linha já cancelada não muda nada (idempotente)', async () => {
    const f = fakeDb({ movimentos: [], bancos: BANCOS });
    await importar(f, N_TUDO());
    const aba = X_NA_2();
    await importar(f, aba, { estornos: [CAB_ESTORNOS, ...estorno('2')] });
    const antes = JSON.stringify(f.tabelas.movimentos);
    const { r } = await importar(f, aba, { estornos: [CAB_ESTORNOS, ...estorno('2')] });
    expect(r.status).toBe('ok');
    expect(r.canceladasSisgp).toBe(0);
    expect(r.restauradas).toBe(0);
    expect(r.criadas).toBe(0);
    expect(JSON.stringify(f.tabelas.movimentos)).toBe(antes);
  });

  it('aba Estornos que chega depois: grava a data do estorno na receita já cancelada, sem mudar a situação', async () => {
    const f = fakeDb({ movimentos: [], bancos: BANCOS });
    await importar(f, N_TUDO());
    await importar(f, X_NA_2());
    const { r } = await importar(f, X_NA_2(), { estornos: [CAB_ESTORNOS, ...estorno('2', '21/11/2026')] });
    expect(r.canceladasSisgp).toBe(0);
    expect(receita(f, 'sisgp-rec-2').dados).toMatchObject({ situacaoPagamento: 'cancelada', canceladoSisgp: { dataEstorno: '2026-11-21' } });
  });

  it('a leitura do estorno: id_cancelado numérico, data em texto ou serial, linhas sem id ignoradas', () => {
    const mapa = estornosDaAba([CAB_ESTORNOS, ['E', 2, '20/11/2026', 900, 'ADMIN'], ['E', '', '20/11/2026', '901', 'X'], ['E', '3', 46331, '902', 'Y']]);
    expect([...mapa.keys()]).toEqual(['2', '3']);
    expect(mapa.get('2')).toEqual({ dataEstorno: '2026-11-20', idEstorno: '900', usuarioEstorno: 'ADMIN' });
    expect(mapa.get('3')!.dataEstorno).toBe('2026-11-05');
  });

  it('o selo do tooltip: "Estornada no SISGP em dd/mm" (data do estorno, ou a da importação)', () => {
    expect(rotuloEstornoSisgp({ em: '2026-11-25T15:00:00.000Z', dataEstorno: '2026-11-20' } as any)).toBe('Estornada no SISGP em 20/11');
    expect(rotuloEstornoSisgp({ em: '2026-11-25T15:00:00.000Z' } as any)).toBe('Estornada no SISGP em 25/11');
    expect(rotuloEstornoSisgp(undefined)).toBeUndefined();
  });
});

describe('importação das receitas escolhendo o mês (Configurações)', () => {
  it('o mês escolhido (novembro) usa a planilha de novembro, não a do mês atual', async () => {
    const f = fakeDb({ movimentos: [], bancos: BANCOS });
    const g = fakeGoogle({ valores: ABA(linha({ id: '1' })) });
    const r = await importarReceitasSisgp({ db: f.db, env: { [SEGREDO_GOOGLE]: await credencial() }, fetchFn: g.fn, agora: AGORA, mes: { ano: 2026, mes: 11 }, config: cfg() });
    expect(r.planilha).toBe('ORÇAMENTO NOVEMBRO 2026 - ANALITICO (APP)');
    expect(r.mes).toBe('2026-11');
    expect(g.chamadas.some(c => c.includes('ORÇAMENTO NOVEMBRO 2026 - ANALITICO (APP)'))).toBe(true);
    expect(g.chamadas.some(c => c.includes('DEZEMBRO'))).toBe(false);
  });

  it('um mês diferente (dezembro) usa a planilha de dezembro', async () => {
    const f = fakeDb({ movimentos: [], bancos: BANCOS });
    const g = fakeGoogle({ valores: ABA(linha({ id: '1' })) });
    const r = await importarReceitasSisgp({ db: f.db, env: { [SEGREDO_GOOGLE]: await credencial() }, fetchFn: g.fn, agora: AGORA, mes: { ano: 2026, mes: 12 }, config: cfg() });
    expect(r.planilha).toBe('ORÇAMENTO DEZEMBRO 2026 - ANALITICO (APP)');
    expect(r.mes).toBe('2026-12');
  });

  it('sem mês escolhido vale o mês atual (pela data do servidor)', () => {
    expect(mesDaOperacao(undefined, new Date('2026-11-25T15:00:00Z'))).toEqual({ ano: 2026, mes: 11 });
    expect(mesDaOperacao(undefined, new Date('2026-12-01T12:00:00Z'))).toEqual({ ano: 2026, mes: 12 });
    expect(mesDaOperacao({ ano: 2026, mes: 10 }, new Date('2026-12-01T12:00:00Z'))).toEqual({ ano: 2026, mes: 10 });
  });

  it('ano sem mês (ou mês sem ano) é recusado; ano e mês juntos, ou nenhum, passam', () => {
    expect(ESQUEMA_MES_OPCIONAL.safeParse({ ano: 2026 }).success).toBe(false);
    expect(ESQUEMA_MES_OPCIONAL.safeParse({ mes: 11 }).success).toBe(false);
    expect(ESQUEMA_MES_OPCIONAL.safeParse({ ano: 2026, mes: 13 }).success).toBe(false);
    expect(ESQUEMA_MES_OPCIONAL.safeParse({ ano: 2026, mes: 11 }).success).toBe(true);
    expect(ESQUEMA_MES_OPCIONAL.safeParse({}).success).toBe(true);
  });

  it('a linha já importada não duplica no mês escolhido; o histórico grava o mês importado', async () => {
    const f = fakeDb({ movimentos: [], bancos: BANCOS });
    const valores = ABA(linha({ id: '1' }), linha({ id: '2', valor: '10,00' }));
    const env = { [SEGREDO_GOOGLE]: await credencial() };
    const g = fakeGoogle({ valores });
    const args = { db: f.db, env, fetchFn: g.fn, agora: AGORA, mes: { ano: 2026, mes: 11 }, config: cfg() };
    await executarReceitasSisgp(args);
    const de2 = await executarReceitasSisgp(args);
    expect(de2.criadas).toBe(0);
    expect(de2.jaExistentes).toBe(2);
    expect(sisgpNoBanco(f.tabelas)).toHaveLength(2);
    const historico = f.inserts.filter(i => i.tabela === 'catalogos').map(i => i.linha.dados);
    expect(historico.every(h => h.mes === '2026-11')).toBe(true);
  });
});

