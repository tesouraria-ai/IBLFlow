import { describe, it, expect, vi } from 'vitest';
import { importarProgramacaoSisgp, executarProgramacaoSisgp, carregarModoProgramacao, salvarModoProgramacao, listarProgramacaoSisgp, MODO_PROGRAMACAO_PADRAO } from '@/lib/programacao-sisgp-run';
import { CONFIG_PADRAO, lerConfigExportacao } from '@/lib/exportacao-sheets';
import { SEGREDO_GOOGLE } from '@/lib/google-auth';

// Programação SISGP automática: mesmas regras do planejador da tela, com banco e Google simulados. Dados sintéticos.

const b64 = (bytes: ArrayBuffer) => { let s = ''; for (const x of new Uint8Array(bytes)) s += String.fromCharCode(x); return btoa(s); };
async function credencial(): Promise<string> {
  const par = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64(await crypto.subtle.exportKey('pkcs8', par.privateKey)).match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ client_email: 'app@projeto.iam.gserviceaccount.com', private_key: pem });
}

/** Banco simulado: select/eq/in/gte/lte/like/not/order/range/limit, insert, update e delete com versão (updated_at). */
function fakeDb(tabelas: Record<string, any[]>) {
  const inserts: { tabela: string; linha: any }[] = [];
  const campo = (r: any, path: string) => {
    if (path === 'id') return r.id;
    if (path.startsWith('dados->sisgp->>')) return r.dados?.sisgp?.[path.slice(15)];
    if (path.startsWith('dados->>')) return r.dados?.[path.slice(8)];
    return r[path];
  };
  const from = (tabela: string) => {
    const filtros: ((r: any) => boolean)[] = [];
    let faixa: [number, number] | null = null;
    let limite: number | null = null;
    const q: any = {};
    const add = (f: (r: any) => boolean) => { filtros.push(f); return q; };
    q.select = () => q;
    q.order = () => q;
    q.eq = (c: string, v: unknown) => add(r => String(campo(r, c) ?? '') === String(v));
    q.in = (c: string, vs: unknown[]) => add(r => vs.includes(campo(r, c)));
    q.gte = (c: string, v: string) => add(r => String(campo(r, c) ?? '') >= v);
    q.lte = (c: string, v: string) => add(r => String(campo(r, c) ?? '') <= v);
    q.like = (c: string, padrao: string) => add(r => String(campo(r, c) ?? '').startsWith(padrao.replace(/%$/, '')));
    q.not = (c: string, _op: string, v: unknown) => add(r => (v === null ? campo(r, c) !== null && campo(r, c) !== undefined : true));
    q.range = (de: number, ate: number) => { faixa = [de, ate]; return q; };
    q.limit = (n: number) => { limite = n; return q; };
    const linhas = () => {
      let base = (tabelas[tabela] ?? []).filter(r => filtros.every(f => f(r)));
      if (faixa) base = base.slice(faixa[0], faixa[1] + 1);
      if (limite !== null) base = base.slice(0, limite);
      return base;
    };
    q.insert = (l: any) => {
      const lista = Array.isArray(l) ? l : [l];
      for (const x of lista) {
        if (tabela === 'movimentos' && (tabelas.movimentos ?? []).some((m: any) => m.id === x.id)) return Promise.resolve({ error: { message: 'duplicado' } });
        inserts.push({ tabela, linha: x });
        (tabelas[tabela] ??= []).push(x.id !== undefined ? x : { id: `c${inserts.length}`, ...x });
      }
      return Promise.resolve({ error: null });
    };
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
    q.delete = () => {
      const confere: ((r: any) => boolean)[] = [];
      const d: any = {};
      d.eq = (c: string, v: unknown) => { confere.push(r => String(campo(r, c) ?? '') === String(v)); return d; };
      d.then = (ok: any, ko: any) => {
        tabelas[tabela] = (tabelas[tabela] ?? []).filter(r => !confere.every(f => f(r)));
        return Promise.resolve({ error: null }).then(ok, ko);
      };
      return d;
    };
    q.then = (ok: any, ko: any) => Promise.resolve({ data: linhas(), error: null }).then(ok, ko);
    return q;
  };
  // A função do histórico não existe no banco simulado: o código cai na consulta direta (mesmo resultado).
  const rpc = () => {
    const r: any = {};
    r.order = () => r; r.range = () => r;
    r.then = (ok: any, ko: any) => Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'could not find the function' } }).then(ok, ko);
    return r;
  };
  return { db: { from, rpc }, inserts, tabelas };
}

/** Google simulado: token, planilha achada, títulos das abas e os valores da aba da programação. */
function fakeGoogle(opts: { valores?: unknown[][]; abas?: string[] } = {}) {
  const chamadas: string[] = [];
  const fn = (async (url: string, init: RequestInit = {}) => {
    const u = decodeURIComponent(String(url));
    chamadas.push(`${init.method ?? 'GET'} ${u}`);
    const j = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
    if (u.startsWith('https://oauth2')) return j({ access_token: 't' });
    if (u.startsWith('https://www.googleapis.com/drive')) return j({ files: [{ id: 'PLAN' }] });
    if (u.includes('?fields=sheets.properties.title')) return j({ sheets: (opts.abas ?? ['Programação Sisgp']).map(t => ({ properties: { title: t } })) });
    if (u.includes("'Programação Sisgp'!A:AZ")) return j({ values: opts.valores ?? [] });
    return j({});
  }) as unknown as typeof fetch;
  return { fn, chamadas };
}

const CAB = ['Empresa', 'dataVencimento', 'natureza', 'fornecedor_historico', 'valorOriginal', 'valorBaixa', 'dataBaixa', 'numeroTitulo', 'OBS', 'emitente', 'usuario', 'dataLancamento', 'Centro de custo'];
/** Uma linha da programação: título, fornecedor "código - nome", vencimento e status (OBS). */
const linha = (numero: string, p: { empresa?: string; obs?: string; venc?: string; valor?: number } = {}) =>
  [p.empresa ?? 'RA', p.venc ?? '15/12/2026', 'ENERGIA ELETRICA', '1234 - MERCADO TESTE', p.valor ?? 150, '', '', numero, p.obs ?? 'PENDENTE', 'Filial - Açailândia', '', '01/12/2026', 'Adm'];
const ABA = (...linhas: unknown[][]) => [CAB, ...linhas];
const AGORA = new Date('2026-12-05T15:00:00Z');
const MES = { ano: 2026, mes: 12 };
const cfg = () => lerConfigExportacao({ ...CONFIG_PADRAO, ativo: true });
const BASE = (tabelas: Record<string, any[]> = {}) => ({
  bancos: [{ id: 1, dados: { nome: 'BB 1111-1', empresaNome: 'RA', filial: 'Filial - Açailândia', tipo: 'banco', saldoInicial: 0 } }],
  catalogos: [{ id: 1, tipo: 'plano_despesas', dados: { nome: 'Energia Elétrica', categoria: 'DESPESAS C/ ENERGIA' } }],
  movimentos: [], ...tabelas,
});
const rodar = async (db: any, valores: unknown[][], modo: 'simulacao' | 'ligada', abas?: string[]) => {
  const g = fakeGoogle({ valores, abas });
  const r = await importarProgramacaoSisgp({ db, env: { [SEGREDO_GOOGLE]: await credencial() }, fetchFn: g.fn, agora: AGORA, mes: MES, config: cfg(), modo });
  return { r, g };
};
const programacaoNoBanco = (tabelas: Record<string, any[]>) => (tabelas.movimentos ?? []).filter(m => String(m.id).startsWith('sisgp-'));

describe('modo da programação SISGP', () => {
  it('começa em simulação; salvar e ler volta o mesmo modo; modo inválido é recusado', async () => {
    const f = fakeDb(BASE());
    expect(await carregarModoProgramacao(f.db)).toBe(MODO_PROGRAMACAO_PADRAO);
    expect(MODO_PROGRAMACAO_PADRAO).toBe('simulacao');
    await salvarModoProgramacao(f.db, 'ligada');
    expect(await carregarModoProgramacao(f.db)).toBe('ligada');
    await expect(salvarModoProgramacao(f.db, 'tudo' as any)).rejects.toThrow('Modo inválido');
  });
});

describe('importação da programação SISGP', () => {
  it('desligada: não roda, não chama o Google e não grava', async () => {
    const f = fakeDb(BASE());
    const g = fakeGoogle({ valores: ABA(linha('9001')) });
    const r = await importarProgramacaoSisgp({ db: f.db, env: { [SEGREDO_GOOGLE]: await credencial() }, fetchFn: g.fn, agora: AGORA, mes: MES, config: cfg(), modo: 'desligada' });
    expect(r.status).toBe('desligada');
    expect(g.chamadas).toHaveLength(0);
    expect(f.inserts).toHaveLength(0);
  });

  it('aba "Programação Sisgp" ausente: erro claro, nada gravado', async () => {
    const f = fakeDb(BASE());
    const { r } = await rodar(f.db, [], 'ligada', ['ANALITICO']);
    expect(r.status).toBe('erro');
    expect(r.erro).toMatch(/aba "Programação Sisgp" não existe/);
    expect(f.inserts).toHaveLength(0);
  });

  it('aba só com o cabeçalho (vazia): aviso, nada gravado', async () => {
    const f = fakeDb(BASE());
    const { r } = await rodar(f.db, ABA(), 'ligada');
    expect(r.status).toBe('aviso');
    expect(r.aviso).toMatch(/vazia/);
    expect(f.inserts).toHaveLength(0);
  });

  it('simulação: registra o que faria (criar) e não grava nada', async () => {
    const f = fakeDb(BASE());
    const { r } = await rodar(f.db, ABA(linha('9001')), 'simulacao');
    expect(r.status).toBe('simulacao');
    expect(r.criar).toBe(1);
    expect(r.acoes).toEqual([expect.objectContaining({ acao: 'criar', empresa: 'RA', numeroTitulo: '9001' })]);
    expect(f.inserts).toHaveLength(0);
    expect(programacaoNoBanco(f.tabelas)).toHaveLength(0);
  });

  it('ligada: PENDENTE novo cria em aberto com id sisgp-<empresa minúscula>-<título> (como na importação manual), lote e dados.sisgp', async () => {
    const f = fakeDb(BASE());
    const { r } = await rodar(f.db, ABA(linha('9001')), 'ligada');
    expect(r.status).toBe('ok');
    expect(r.criar).toBe(1);
    expect(r.lote).toMatch(/^lote-sisgp-/);
    const criado = programacaoNoBanco(f.tabelas).find(m => m.id === 'sisgp-ra-9001')!;
    expect(criado).toBeDefined();
    expect(criado.dados.dataPagamento).toBeFalsy();                       // em aberto
    expect(criado.dados.sisgp.numeroTitulo).toBe('9001');
    expect(criado.dados.lote).toBe(r.lote);
  });

  it('reimportar a mesma aba (ligada) não muda nada', async () => {
    const f = fakeDb(BASE());
    const aba = ABA(linha('9001'), linha('9002', { valor: 80 }));
    await rodar(f.db, aba, 'ligada');
    const antes = JSON.stringify(f.tabelas.movimentos);
    const { r } = await rodar(f.db, aba, 'ligada');
    expect(r.criar).toBe(0);
    expect(r.atualizar).toBe(0);
    expect(r.cancelar).toBe(0);
    expect(JSON.stringify(f.tabelas.movimentos)).toBe(antes);
  });

  it('trava: menos da metade dos títulos da última leitura → aviso e nada gravado', async () => {
    const f = fakeDb(BASE());
    const cheia = ABA(linha('9001'), linha('9002', { valor: 10 }), linha('9003', { valor: 20 }), linha('9004', { valor: 30 }));
    const primeira = await rodar(f.db, cheia, 'ligada');
    await executarProgramacaoSisgp({ db: f.db, env: { [SEGREDO_GOOGLE]: await credencial() }, fetchFn: fakeGoogle({ valores: cheia }).fn, agora: AGORA, mes: MES, config: cfg(), modo: 'ligada' });
    expect(primeira.r.lidas).toBe(4);
    const antes = f.inserts.length;
    const { r } = await rodar(f.db, ABA(linha('9001')), 'ligada');
    expect(r.status).toBe('aviso');
    expect(r.aviso).toMatch(/menos da metade dos 4/);
    expect(f.inserts.length).toBe(antes);
  });

  it('o histórico guarda as contagens e a lista de ações', async () => {
    const f = fakeDb(BASE());
    const g = fakeGoogle({ valores: ABA(linha('9001')) });
    await executarProgramacaoSisgp({ db: f.db, env: { [SEGREDO_GOOGLE]: await credencial() }, fetchFn: g.fn, agora: AGORA, mes: MES, config: cfg(), modo: 'simulacao' });
    const [h] = await listarProgramacaoSisgp(f.db);
    expect(h!.modo).toBe('simulacao');
    expect(h!.criar).toBe(1);
    expect(h!.acoes[0]).toMatchObject({ acao: 'criar', numeroTitulo: '9001' });
    const reg = f.inserts.find(i => i.tabela === 'catalogos')!;
    expect(JSON.stringify(reg.linha)).not.toContain('BEGIN PRIVATE KEY');
  });
});

// ---------- Pagamento, possível duplicado, baixa estornada, cancelamento e colunas extras ----------
const CAB_EXTRAS = [...CAB, 'idTitulo', 'statusSisgp', 'lancadoPor', 'ultimoMovimentoPor', 'ultimoMovimentoEm'];
/** Linha paga (PAGO) com a data e o valor da baixa, e o usuário que deu a baixa. */
const pago = (numero: string, p: { usuario?: string; dataBaixa?: string; valorBaixa?: number; venc?: string; valor?: number } = {}) =>
  ['RA', p.venc ?? '15/12/2026', 'ENERGIA ELETRICA', '1234 - MERCADO TESTE', p.valor ?? 150, p.valorBaixa ?? 150, p.dataBaixa ?? '10/12/2026', numero, 'PAGO', 'Filial - Açailândia', p.usuario ?? 'TESOURARIA', '01/12/2026', 'Adm'];
const cancelado = (numero: string) => linha(numero, { obs: 'CANCELADO' });
/** Linha com as colunas extras (quem lançou e último movimento). */
const comExtras = (numero: string, e: { lancadoPor?: string; ultimoMovimentoPor?: string; ultimoMovimentoEm?: string; obs?: string; venc?: string; valor?: number } = {}) =>
  [...linha(numero, { obs: e.obs, venc: e.venc, valor: e.valor }), '', 'PENDENTE_EXTRA', e.lancadoPor ?? '', e.ultimoMovimentoPor ?? '', e.ultimoMovimentoEm ?? '01/12/2026'];
const ABAX = (...l: unknown[][]) => [CAB_EXTRAS, ...l];
const movimento = (f: { tabelas: Record<string, any[]> }, id: string) => (f.tabelas.movimentos ?? []).find(m => m.id === id);

describe('regras de pagamento, duplicado, cancelamento e extras da programação', () => {
  it('PAGO da tesouraria em aberto no app: marca como pago, aguardando extrato (sem conciliar)', async () => {
    const f = fakeDb(BASE());
    await rodar(f.db, ABA(linha('9100')), 'ligada');
    const { r } = await rodar(f.db, ABA(pago('9100')), 'ligada');
    expect(r.status).toBe('ok');
    const m = movimento(f, 'sisgp-ra-9100')!;
    expect(m.dados).toMatchObject({ dataPagamento: '2026-12-10', valor: 150, status: 'pendente' });
    expect(m.dados.conciliadoCom).toBeUndefined();
    expect(m.dados.sisgp.pagoPelaSincronizacao).toMatchObject({ dataPagamento: '2026-12-10', valorAnterior: 150, usuario: 'TESOURARIA' });
  });

  it('PAGO da tesouraria sem lançamento no app (vencimento a partir de 2026-12-01): cria já pago, aguardando extrato', async () => {
    const f = fakeDb(BASE());
    const { r } = await rodar(f.db, ABA(pago('9200')), 'ligada');
    expect(r.criar).toBe(1);
    const m = movimento(f, 'sisgp-ra-9200')!;
    expect(m.dados).toMatchObject({ dataPagamento: '2026-12-10', valor: 150, status: 'pendente' });
  });

  it('PAGO de LOJA fora do período do Dinheiro: não marca pago pela tesouraria nem cria', async () => {
    const f = fakeDb(BASE());
    // Baixa de novembro: fora do período do Dinheiro (a partir de 01/12); dentro dele, a LOJA segue o caminho do Dinheiro.
    const { r } = await rodar(f.db, ABA(pago('9300', { usuario: 'LOJA', dataBaixa: '20/11/2026' })), 'ligada');
    expect(r.criar).toBe(0);
    expect(r.pagar).toBe(0);
    expect(movimento(f, 'sisgp-ra-9300')).toBeUndefined();
  });

  it('possível duplicado: lançamento de outra origem (mesma empresa, código, valor e vencimento ±5 dias) não é criado', async () => {
    const f = fakeDb(BASE({
      movimentos: [{ id: 'PLAN-1', dados: { empresaNome: 'RA', item: '1234 - MERCADO TESTE', valor: 150, dataVencimento: '2026-12-17', dataLancamento: '2026-12-01', competencia: '2026-12', status: 'pendente', origem: 'manual' } }],
    }));
    const { r } = await rodar(f.db, ABA(linha('9400')), 'ligada');
    expect(r.criar).toBe(0);
    expect(r.duplicados).toBe(1);
    expect(r.pendencias.map(p => p.motivo).join(' ')).toMatch(/possível duplicado \(lançamento PLAN-1\)/);
    expect(movimento(f, 'sisgp-ra-9400')).toBeUndefined();
  });

  it('caso VE (parcela 5/5 do aluguel, R$ 1.500,00): título já conciliado (sisgp-ve-440744) não gera outro título novo (sisgp-ve-464740)', async () => {
    // O título 440744 já existe (pago e conciliado em 01/12). A planilha traz o 464740, com o mesmo fornecedor, valor e vencimento.
    const item = '4288 - EDGAR RIBEIRO DE ABREU - ALUGUEL SUP. DOM ELISEU R$ 1.500,00 - VALOR VAI ENTRAR NA FICHA DO SÓCIO Parcela 5/5';
    const f = fakeDb(BASE({
      bancos: [{ id: 2, dados: { nome: 'BB VE 2222-2', empresaNome: 'VE', filial: 'Filial - Açailândia', tipo: 'banco', saldoInicial: 0 } }],
      movimentos: [{ id: 'sisgp-ve-440744', dados: { empresaNome: 'VE', item, valor: 1500, dataVencimento: '2026-12-01', dataLancamento: '2026-11-26', dataPagamento: '2026-12-01', competencia: '2026-12', status: 'conciliado', conciliadoCom: 'AUTO-FichaSócio-sisgp-ve-440744', origem: 'sisgp', classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Aluguel', banco: 'BB VE 2222-2', filial: 'Filial - Açailândia', sisgp: { numeroTitulo: '440744', codigoFornecedor: '4288' } } }],
    }));
    const { r } = await rodar(f.db, ABA([...linha('464740', { empresa: 'VE', venc: '01/12/2026', valor: 1500 }).slice(0, 3), item, ...linha('464740', { empresa: 'VE', venc: '01/12/2026', valor: 1500 }).slice(4)]), 'ligada');
    expect(r.criar).toBe(0);
    expect(r.duplicados).toBe(1);
    expect(r.pendencias.map(p => p.motivo).join(' ')).toMatch(/possível duplicado \(lançamento sisgp-ve-440744\)/);
    expect(movimento(f, 'sisgp-ve-464740')).toBeUndefined();
    expect(movimento(f, 'sisgp-ve-440744')!.dados.status).toBe('conciliado');
  });

  it('o próprio título SISGP já existente não é tratado como duplicado (é atualizado, não recriado)', async () => {
    const f = fakeDb(BASE({
      movimentos: [{ id: 'sisgp-ra-9450', dados: { empresaNome: 'RA', item: '1234 - MERCADO TESTE', valor: 150, dataVencimento: '2026-12-17', dataLancamento: '2026-12-01', competencia: '2026-12', status: 'pendente', origem: 'sisgp', classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia Elétrica', sisgp: { numeroTitulo: '9450', codigoFornecedor: '1234' } } }],
    }));
    const { r } = await rodar(f.db, ABA(linha('9450')), 'ligada');
    expect(r.duplicados).toBe(0);
    expect(r.criar).toBe(0);
  });

  it('baixa estornada no SISGP: desfaz só o pagamento que a sincronização fez (valor anterior volta)', async () => {
    const f = fakeDb(BASE());
    await rodar(f.db, ABA(pago('9500')), 'ligada');                       // a sincronização cria já pago
    expect(movimento(f, 'sisgp-ra-9500')!.dados.dataPagamento).toBe('2026-12-10');
    const { r } = await rodar(f.db, ABA(linha('9500')), 'ligada');        // volta a PENDENTE no SISGP
    expect(r.desfazerPagamento).toBe(1);
    expect(movimento(f, 'sisgp-ra-9500')!.dados.dataPagamento).toBe('');
    expect(movimento(f, 'sisgp-ra-9500')!.dados.sisgp.pagoPelaSincronizacao).toBeUndefined();
  });

  it('pagamento feito à mão no app nunca é desfeito pela sincronização', async () => {
    const f = fakeDb(BASE());
    await rodar(f.db, ABA(linha('9510')), 'ligada');
    movimento(f, 'sisgp-ra-9510')!.dados.dataPagamento = '2026-12-03';   // pago à mão
    const { r } = await rodar(f.db, ABA(linha('9510')), 'ligada');
    expect(r.desfazerPagamento).toBe(0);
    expect(movimento(f, 'sisgp-ra-9510')!.dados.dataPagamento).toBe('2026-12-03');
  });

  it('cancelado no SISGP com pagamento no app: não cancela, vira pendência', async () => {
    const f = fakeDb(BASE());
    await rodar(f.db, ABA(linha('9600')), 'ligada');
    movimento(f, 'sisgp-ra-9600')!.dados.dataPagamento = '2026-12-03';
    const { r } = await rodar(f.db, ABA(cancelado('9600')), 'ligada');
    expect(r.cancelar).toBe(0);
    expect(r.pendencias.map(p => p.motivo)).toContain('cancelado no SISGP com pagamento no app — conferir');
    expect(movimento(f, 'sisgp-ra-9600')!.dados.situacaoPagamento).toBeUndefined();
  });

  it('cancelado que volta a PENDENTE: restaura a situação anterior', async () => {
    const f = fakeDb(BASE());
    await rodar(f.db, ABA(linha('9700')), 'ligada');
    await rodar(f.db, ABA(cancelado('9700')), 'ligada');
    expect(movimento(f, 'sisgp-ra-9700')!.dados).toMatchObject({ situacaoPagamento: 'cancelada', canceladoSisgp: { situacaoAnterior: null } });
    const { r } = await rodar(f.db, ABA(linha('9700')), 'ligada');
    expect(r.restaurar).toBe(1);
    expect(movimento(f, 'sisgp-ra-9700')!.dados.situacaoPagamento).toBeUndefined();
    expect(movimento(f, 'sisgp-ra-9700')!.dados.canceladoSisgp).toBeUndefined();
  });

  it('colunas extras são gravadas sem gerar "mudou no SISGP" nem atualização', async () => {
    const f = fakeDb(BASE());
    await rodar(f.db, ABAX(comExtras('9800', { lancadoPor: 'ANA' })), 'ligada');
    expect(movimento(f, 'sisgp-ra-9800')!.dados.sisgp.extras).toMatchObject({ lancadoPor: 'ANA' });
    const { r } = await rodar(f.db, ABAX(comExtras('9800', { lancadoPor: 'BRUNO', ultimoMovimentoPor: 'CARLA' })), 'ligada');
    expect(r.atualizar).toBe(0);
    expect(r.pendencias.filter(p => p.motivo.startsWith('mudou'))).toHaveLength(0);
    expect(movimento(f, 'sisgp-ra-9800')!.dados.sisgp.extras).toMatchObject({ lancadoPor: 'BRUNO', ultimoMovimentoPor: 'CARLA' });
  });

  it('lançamento selecionado para pagamento segue a mudança do SISGP: atualiza, mantém a situação e registra o antes e o depois', async () => {
    const f = fakeDb(BASE());
    await rodar(f.db, ABA(linha('9900')), 'ligada');
    movimento(f, 'sisgp-ra-9900')!.dados.situacaoPagamento = 'selecionada';
    const { r } = await rodar(f.db, ABA(linha('9900', { valor: 200 })), 'ligada');
    expect(r.atualizar).toBe(1);
    expect(r.pendencias.map(p => p.motivo).join(' ')).not.toMatch(/mudou no SISGP/);
    const dados = movimento(f, 'sisgp-ra-9900')!.dados;
    expect(dados.valor).toBe(200);
    expect(dados.situacaoPagamento).toBe('selecionada');
    expect(dados.historicoAlteracoes).toEqual([expect.objectContaining({ origem: 'programacao-sisgp', situacao: 'selecionada', campos: { valor: { de: 150, para: 200 } } })]);
  });

  it('simulação: lista o que pagaria e desfaria, sem gravar nada', async () => {
    const f = fakeDb(BASE());
    await rodar(f.db, ABA(linha('9110')), 'ligada');
    const antes = JSON.stringify(f.tabelas.movimentos);
    const { r } = await rodar(f.db, ABA(pago('9110')), 'simulacao');
    expect(r.status).toBe('simulacao');
    expect(r.pagar).toBe(1);
    expect(r.acoes.map(a => a.acao)).toContain('pagar');
    expect(JSON.stringify(f.tabelas.movimentos)).toBe(antes);
  });
});

describe('visibilidade da Programação para analistas e texto de quem lançou', () => {
  it('bloqueio ligado: só o administrador vê o modo manual; desligado: todos veem', async () => {
    const { podeVerProgramacaoManual } = await import('@/lib/sisgp');
    expect(podeVerProgramacaoManual({ bloquearManualAnalistas: true }, false)).toBe(false);
    expect(podeVerProgramacaoManual({ bloquearManualAnalistas: true }, true)).toBe(true);
    expect(podeVerProgramacaoManual({ bloquearManualAnalistas: false }, false)).toBe(true);
  });

  it('configuração guarda o bloqueio e o modo; padrão: sem bloqueio', async () => {
    const { carregarConfigProgramacao, salvarConfigProgramacao } = await import('@/lib/programacao-sisgp-run');
    const f = fakeDb(BASE());
    expect(await carregarConfigProgramacao(f.db)).toEqual({ modo: 'simulacao', bloquearManualAnalistas: false });
    await salvarConfigProgramacao(f.db, { modo: 'ligada', bloquearManualAnalistas: true });
    expect(await carregarConfigProgramacao(f.db)).toEqual({ modo: 'ligada', bloquearManualAnalistas: true });
  });

  it('texto de quem lançou: "Lançado por … · Último movimento por … (dd/mm/aaaa)"', async () => {
    const { textoQuemLancou } = await import('@/lib/sisgp');
    expect(textoQuemLancou({ lancadoPor: 'ANA', ultimoMovimentoPor: 'BRUNO', ultimoMovimentoEm: '2026-12-03' })).toBe('Lançado por ANA · Último movimento por BRUNO (03/12/2026)');
    expect(textoQuemLancou(undefined)).toBeUndefined();
  });
});

// ---------- Histórico em duas etapas, interrompida, por empresa e proteção de enviado ao banco ----------
describe('histórico da execução: em andamento, concluído e interrompido', () => {
  it('registro entra como "em andamento" e o mesmo registro vira concluído no fim (sem duplicar)', async () => {
    const { executarProgramacaoSisgp } = await import('@/lib/programacao-sisgp-run');
    const f = fakeDb(BASE());
    const g = fakeGoogle({ valores: ABA(linha('9001')) });
    const r = await executarProgramacaoSisgp({ db: f.db, env: { [SEGREDO_GOOGLE]: await credencial() }, fetchFn: g.fn, agora: AGORA, mes: MES, config: cfg(), modo: 'simulacao' });
    expect(r.status).toBe('simulacao');
    const registros = (f.tabelas.catalogos ?? []).filter(c => c.tipo === 'programacao_sisgp_execucao');
    expect(registros).toHaveLength(1);
    expect(registros[0]!.dados.status).toBe('simulacao');
    expect(registros[0]!.dados.execucaoId).toBe(r.execucaoId);
    expect(r.tempos).toMatchObject({ lerAba: expect.any(Number), carregar: expect.any(Number), planejar: expect.any(Number) });
  });

  it('chamada cortada: registro "em andamento" há mais de 10 minutos aparece como "interrompida"', async () => {
    const { listarProgramacaoSisgp } = await import('@/lib/programacao-sisgp-run');
    const f = fakeDb(BASE({
      catalogos: [
        { id: 1, tipo: 'programacao_sisgp_execucao', dados: { status: 'em_andamento', em: '2026-12-05T14:40:00.000Z', execucaoId: 'a', modo: 'ligada', lidas: 0 } },
        { id: 2, tipo: 'programacao_sisgp_execucao', dados: { status: 'em_andamento', em: '2026-12-05T14:58:00.000Z', execucaoId: 'b', modo: 'ligada', lidas: 0 } },
      ],
    }));
    const lista = await listarProgramacaoSisgp(f.db, 20, new Date('2026-12-05T15:00:00.000Z'));
    expect(lista.map(x => [x.execucaoId, x.status])).toEqual([['b', 'em_andamento'], ['a', 'interrompida']]);
    expect(lista.find(x => x.execucaoId === 'a')!.aviso).toMatch(/não terminou/i);
  });

  it('por empresa: a rodada cria só os títulos da empresa pedida', async () => {
    const { executarProgramacaoSisgp } = await import('@/lib/programacao-sisgp-run');
    const f = fakeDb(BASE());
    const g = fakeGoogle({ valores: ABA(linha('9001', { empresa: 'RA' }), linha('9002', { empresa: 'LA' })) });
    const r = await executarProgramacaoSisgp({ db: f.db, env: { [SEGREDO_GOOGLE]: await credencial() }, fetchFn: g.fn, agora: AGORA, mes: MES, config: cfg(), modo: 'ligada', empresa: 'RA' });
    expect(r.empresa).toBe('RA');
    expect(r.lidas).toBe(2);                    // a aba inteira (para a trava)
    expect(r.lidasEmpresa).toBe(1);
    expect(r.criar).toBe(1);
    expect(movimento(f, 'sisgp-ra-9001')).toBeDefined();
    expect(movimento(f, 'sisgp-la-9002')).toBeUndefined();
  });
});

describe('enviado ao banco é protegido', () => {
  it('enviado ao banco: não atualiza (vira pendência), não cancela e não marca pago pela tesouraria', async () => {
    const f = fakeDb(BASE());
    await rodar(f.db, ABA(linha('9120')), 'ligada');
    movimento(f, 'sisgp-ra-9120')!.dados.marcadoPagamento = true;      // enviado ao banco (aprovacoes.enviadoAoBanco)
    const upd = await rodar(f.db, ABA(linha('9120', { valor: 200 })), 'ligada');
    expect(upd.r.atualizar).toBe(0);
    expect(upd.r.pendencias.map(p => p.motivo).join(' ')).toMatch(/enviado ao banco: não alterado/);
    expect(movimento(f, 'sisgp-ra-9120')!.dados.valor).toBe(150);
    const canc = await rodar(f.db, ABA(cancelado('9120')), 'ligada');
    expect(canc.r.cancelar).toBe(0);
    expect(canc.r.pendencias.map(p => p.motivo).join(' ')).toMatch(/enviado ao banco: não cancelado/);
    expect(movimento(f, 'sisgp-ra-9120')!.dados.situacaoPagamento).toBeUndefined();
    const pg = await rodar(f.db, ABA(pago('9120')), 'ligada');
    expect(pg.r.pagar).toBe(0);
    expect(movimento(f, 'sisgp-ra-9120')!.dados.dataPagamento).toBeFalsy();
  });
});

describe('situação de origem do SISGP (OBS) gravada a cada leitura', () => {
  it('a leitura grava o OBS no título (PENDENTE), em silêncio, e a próxima leitura troca quando muda (PAGO)', async () => {
    const f = fakeDb(BASE());
    await rodar(f.db, ABA(linha('9150')), 'ligada');                       // cria em aberto
    await rodar(f.db, ABA(linha('9150')), 'ligada');                       // segunda leitura: grava o OBS
    expect(movimento(f, 'sisgp-ra-9150')!.dados.sisgp.situacaoOrigem).toBe('PENDENTE');
    const { r } = await rodar(f.db, ABA(pago('9150')), 'ligada');          // PAGO pela tesouraria
    expect(movimento(f, 'sisgp-ra-9150')!.dados.sisgp.situacaoOrigem).toBe('PAGO');
    expect(r.pagar).toBe(1);                                               // a gravação do OBS não conta como ação
  });
  it('simulação não grava o OBS', async () => {
    const f = fakeDb(BASE());
    await rodar(f.db, ABA(linha('9160')), 'ligada');
    const antes = JSON.stringify(f.tabelas.movimentos);
    await rodar(f.db, ABA(linha('9160')), 'simulacao');
    expect(JSON.stringify(f.tabelas.movimentos)).toBe(antes);
  });
});
