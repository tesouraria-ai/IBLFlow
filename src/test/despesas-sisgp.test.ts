import { describe, it, expect } from 'vitest';
import { importarDespesasSisgp, executarDespesasSisgp, trocarPlanoDespesaSisgp } from '@/lib/despesas-sisgp-run';
import { nomeFornecedorNormalizado, resolverChaveFornecedor, chaveEscolhaDespesa, historicoCompativel } from '@/lib/despesas-sisgp';
import { ehDas as ehDasSisgp } from '@/lib/sisgp';
import { lerConfigExportacao, CONFIG_PADRAO } from '@/lib/exportacao-sheets';
import { SEGREDO_GOOGLE } from '@/lib/google-auth';

const b64 = (bytes: ArrayBuffer) => { let s = ''; for (const x of new Uint8Array(bytes)) s += String.fromCharCode(x); return btoa(s); };
async function credencial(): Promise<string> {
  const par = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64(await crypto.subtle.exportKey('pkcs8', par.privateKey)).match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ client_email: 'app@projeto.iam.gserviceaccount.com', private_key: pem });
}

/** Banco simulado: filtros (eq, in, gte, lte, range), insert, update com versão (updated_at) e delete. */
function fakeDb(tabelas: Record<string, any[]>) {
  const campo = (r: any, path: string) => (path === 'id' ? r.id : path.startsWith('dados->>') ? r.dados?.[path.slice(8)] : r[path]);
  const from = (tabela: string) => {
    const filtros: ((r: any) => boolean)[] = [];
    let faixa: [number, number] | null = null;
    let modo: 'select' | 'update' | 'delete' = 'select';
    let payload: any = null;
    const q: any = {};
    q.select = () => q; q.order = () => q; q.limit = () => q;
    q.range = (de: number, ate: number) => { faixa = [de, ate]; return q; };
    q.eq = (c: string, v: unknown) => { filtros.push(r => String(campo(r, c) ?? '') === String(v)); return q; };
    q.in = (c: string, vs: unknown[]) => { filtros.push(r => vs.includes(campo(r, c))); return q; };
    q.gte = (c: string, v: string) => { filtros.push(r => String(campo(r, c) ?? '') >= v); return q; };
    q.lte = (c: string, v: string) => { filtros.push(r => String(campo(r, c) ?? '') <= v); return q; };
    q.ilike = (c: string, pat: string) => {
      const re = new RegExp(`^${pat.split('%').map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i');
      filtros.push(r => re.test(String(campo(r, c) ?? '')));
      return q;
    };
    q.update = (p: any) => { modo = 'update'; payload = p; return q; };
    q.delete = () => { modo = 'delete'; return q; };
    q.insert = (l: any) => {
      const lista = Array.isArray(l) ? l : [l];
      (tabelas[tabela] ??= []).push(...lista.map(x => ({ ...x })));
      return Promise.resolve({ error: null });
    };
    q.then = (ok: any, ko: any) => {
      const rows = tabelas[tabela] ?? [];
      const casam = rows.filter(r => filtros.every(f => f(r)));
      if (modo === 'update') {
        for (const r of casam) { r.dados = payload.dados; r.updated_at = payload.updated_at; }
        return Promise.resolve({ data: casam.map(r => ({ id: r.id })), error: null }).then(ok, ko);
      }
      if (modo === 'delete') {
        tabelas[tabela] = rows.filter(r => !casam.includes(r));
        return Promise.resolve({ error: null }).then(ok, ko);
      }
      const base = faixa ? casam.slice(faixa[0], faixa[1] + 1) : casam;
      return Promise.resolve({ data: base, error: null }).then(ok, ko);
    };
    return q;
  };
  return { db: { from }, tabelas };
}

const PLANOS = [
  { id: 1, tipo: 'plano_despesas', dados: { nome: 'Aluguel', categoria: 'DESPESAS OPERACIONAIS' } },
  { id: 2, tipo: 'plano_despesas', dados: { nome: 'Outras Despesas Operacionais', categoria: 'DESPESAS OPERACIONAIS' } },
];
const BANCOS = [{ id: 1, dados: { nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia' } }];
const CAB = ['data', 'Grupo', 'filialMovimento', 'sangria', 'historico', 'natureza', 'valor', 'status', 'conta', 'tipoMovimento', 'usuário', 'observacoes', 'Forma de Pagamento', 'id', 'extra'];
const linha = (p: Record<string, any>) => [
  p.data ?? '05/11/2026', p.grupo ?? 'RA', p.filial ?? 'Açailândia', 'FALSE',
  p.historico ?? `Abatimento título: ${p.titulo ?? '123'}, Fornecedor: JOSE DA SILVA`, p.natureza ?? '', p.valor ?? 200,
  p.status ?? 'N', 'CAIXA', p.tipo ?? 'D', p.usuario ?? 'LOJA', '', p.forma ?? 'Dinheiro Sistema', p.id ?? '9001', 'x',
];
const ABA = (...l: unknown[][]) => [CAB, ...l];
const AGORA = new Date('2026-11-25T15:00:00Z');
const MES = { ano: 2026, mes: 11 };
const config = () => lerConfigExportacao({ ...CONFIG_PADRAO, ativo: true });

function fakeGoogle(valores: unknown[][]) {
  return (async (url: string) => {
    const u = decodeURIComponent(String(url));
    const j = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
    if (u.startsWith('https://oauth2')) return j({ access_token: 't' });
    if (u.startsWith('https://www.googleapis.com/drive')) return j({ files: [{ id: 'PLAN' }] });
    if (u.includes('?fields=sheets.properties.title')) return j({ sheets: [{ properties: { title: 'Receitas Sisgp' } }, { properties: { title: 'Despesas Sisgp' } }] });
    if (u.includes("'Despesas Sisgp'!A:AZ")) return j({ values: valores });
    return j({});
  }) as unknown as typeof fetch;
}

async function rodar(db: any, valores: unknown[][], bloqueados?: string[]) {
  return importarDespesasSisgp({ db, env: { [SEGREDO_GOOGLE]: await credencial() }, fetchFn: fakeGoogle(valores), agora: AGORA, mes: MES, config: config(), bloqueados });
}
const doSisgp = (t: Record<string, any[]>) => (t.movimentos ?? []).filter(m => String(m.id).startsWith('sisgp-'));

describe('despesas SISGP: programação e caixa', () => {
  it('título da programação em aberto vira pago no caixa, mantendo o plano já definido', async () => {
    const f = fakeDb({
      movimentos: [{ id: 'sisgp-ra-123', updated_at: 'v1', dados: { id: 'sisgp-ra-123', classificacao: 'DESPESAS', planoContas: 'Aluguel', item: '123 - JOSE', valor: 200, empresaNome: 'RA', dataVencimento: '2026-11-03', banco: 'Banco X', status: 'pendente', formaPagamento: '' } }],
      catalogos: [...PLANOS], bancos: BANCOS,
    });
    const r = await rodar(f.db, ABA(linha({ titulo: '123', valor: 200 })));
    expect(r.status).toBe('ok');
    expect(r.pagas).toBe(1);
    expect(r.criadas).toBe(0);
    const d = f.tabelas.movimentos.find(m => m.id === 'sisgp-ra-123')!.dados;
    expect(d).toMatchObject({ planoContas: 'Aluguel', dataPagamento: '2026-11-05', banco: 'Dinheiro', status: 'conciliado', conciliadoCom: 'SISGP-CAIXA-123', conciliadoPor: 'SISGP' });
    expect(d.valor).toBe(200);
  });

  it('título já pago (ou conciliado) → já existia, sem alterar', async () => {
    const versao = 'v9';
    const f = fakeDb({
      movimentos: [{ id: 'sisgp-ra-124', updated_at: versao, dados: { classificacao: 'DESPESAS', planoContas: 'Aluguel', valor: 200, empresaNome: 'RA', dataPagamento: '2026-11-04', status: 'conciliado' } }],
      catalogos: [...PLANOS], bancos: BANCOS,
    });
    const r = await rodar(f.db, ABA(linha({ titulo: '124', valor: 200 })));
    expect(r.jaExistentes).toBe(1);
    expect(r.pagas).toBe(0);
    expect(f.tabelas.movimentos[0].updated_at).toBe(versao);
  });

  it('valor da baixa diferente do título → pendência "pagamento diferente", sem gravar', async () => {
    const f = fakeDb({
      movimentos: [{ id: 'sisgp-ra-125', updated_at: 'v1', dados: { classificacao: 'DESPESAS', planoContas: 'Aluguel', valor: 200, empresaNome: 'RA', status: 'pendente' } }],
      catalogos: [...PLANOS], bancos: BANCOS,
    });
    const r = await rodar(f.db, ABA(linha({ titulo: '125', valor: 180 })));
    expect(r.pagas).toBe(0);
    expect(r.pendenciasPorMotivo).toMatchObject({ pagamento_diferente: 1 });
    expect(f.tabelas.movimentos[0].dados.status).toBe('pendente');
  });

  it('despesa da planilha dos analistas (sem título) → já existia por empresa + valor + data (OLIVEIRA = RA)', async () => {
    const f = fakeDb({
      movimentos: [{ id: 'm1', updated_at: 'x', dados: { classificacao: 'DESPESAS', banco: 'Dinheiro', empresaNome: 'OLIVEIRA', dataPagamento: '2026-11-05', valor: 50 } }],
      catalogos: [...PLANOS], bancos: BANCOS,
    });
    const r = await rodar(f.db, ABA(linha({ historico: 'PAGAMENTO FORNECEDOR', grupo: 'RA', valor: 50 })));
    expect(r.status).toBe('ok');
    expect(r.jaExistentes).toBe(1);
    expect(r.criadas).toBe(0);
    expect(doSisgp(f.tabelas)).toHaveLength(0);
  });

  it('linha de usuário bloqueado (DENISE, padrão) é ignorada e contada; a da LOJA é criada', async () => {
    const f = fakeDb({ movimentos: [], catalogos: [...PLANOS], bancos: BANCOS });
    const r = await rodar(f.db, ABA(linha({ titulo: '555', usuario: 'DENISE', id: '1' }), linha({ titulo: '556', usuario: 'LOJA', id: '2' })));
    expect(r.ignoradas.usuario_bloqueado).toBe(1);
    expect(r.criadas).toBe(1);
    expect(doSisgp(f.tabelas).map(m => m.id)).toEqual(['sisgp-ra-556']);
  });

  it('X/E só vira pendência: a programação existente não é removida nem alterada', async () => {
    const f = fakeDb({
      movimentos: [{ id: 'sisgp-ra-777', updated_at: 'v1', dados: { classificacao: 'DESPESAS', planoContas: 'Aluguel', valor: 200, empresaNome: 'RA', status: 'pendente' } }],
      catalogos: [...PLANOS], bancos: BANCOS,
    });
    const r = await rodar(f.db, ABA(linha({ titulo: '777', valor: 200, status: 'X' })));
    expect(r.pendenciasPorMotivo).toMatchObject({ cancelado_estorno: 1 });
    expect(r.criadas + r.pagas).toBe(0);
    expect(f.tabelas.movimentos).toHaveLength(1);
    expect(f.tabelas.movimentos[0].updated_at).toBe('v1');
  });

  it('reimportar a mesma aba → 0 criadas e nada pago de novo', async () => {
    const f = fakeDb({ movimentos: [], catalogos: [...PLANOS], bancos: BANCOS });
    const aba = ABA(linha({ titulo: '901', id: '1' }), linha({ titulo: '902', id: '2', valor: 75 }), linha({ titulo: '903', id: '3', valor: 30 }));
    const primeira = await rodar(f.db, aba);
    expect(primeira.criadas).toBe(3);
    const segunda = await rodar(f.db, aba);
    expect(segunda.criadas).toBe(0);
    expect(segunda.pagas).toBe(0);
    expect(segunda.jaExistentes).toBe(3);
    expect(doSisgp(f.tabelas)).toHaveLength(3);
  });

  it('plano de confiança baixa é criado marcado para revisar e aparece na lista de revisão', async () => {
    const f = fakeDb({ movimentos: [], catalogos: [...PLANOS], bancos: BANCOS });
    const r = await rodar(f.db, ABA(linha({ titulo: '888', natureza: 'XYZ', historico: 'Abatimento título: 888, Fornecedor: FULANO' })));
    expect(r.criadas).toBe(1);
    expect(r.totalARevisar).toBe(1);
    expect(r.aRevisar[0]).toMatchObject({ fornecedor: 'FULANO', natureza: 'XYZ' });
    const d = f.tabelas.movimentos[0].dados;
    expect(d.sisgp.planoConferir).toBe(true);
    expect(d.formaPagamento).toBe('Despesas de Lojas');
    expect(d.sisgpIdMovimento).toBe('9001');
  });

  it('execução grava no histórico com o resultado (sem segredos)', async () => {
    const f = fakeDb({ movimentos: [], catalogos: [...PLANOS], bancos: BANCOS });
    const r = await executarDespesasSisgp({ db: f.db, env: { [SEGREDO_GOOGLE]: await credencial() }, fetchFn: fakeGoogle(ABA(linha({ titulo: '950' }))), agora: AGORA, mes: MES, config: config() });
    expect(r.status).toBe('ok');
    const hist = f.tabelas.catalogos.find(c => c.tipo === 'despesas_sisgp_execucao');
    expect(hist?.dados.criadas).toBe(1);
    expect(JSON.stringify(hist)).not.toMatch(/BEGIN PRIVATE KEY/);
  });
});

describe('chave do fornecedor, DAS e revisão de plano', () => {
  it('nome normalizado: sem acento, pontuação, caixa, sufixo societário', () => {
    expect(nomeFornecedorNormalizado('L. S. SILVA COMERCIO & SERVICOS LTDA')).toBe('L S SILVA COMERCIO SERVICOS');
    expect(nomeFornecedorNormalizado('L. S. SILVA COMERCIO & SERVICOS')).toBe('L S SILVA COMERCIO SERVICOS');
    expect(nomeFornecedorNormalizado('Comércio  Alfa S/A')).toBe('COMERCIO ALFA');
    expect(nomeFornecedorNormalizado('Beta ME')).toBe('BETA');
  });

  it('código pelo nome: exatamente um código → código; nenhum ou dois → "nome:"', () => {
    const conhecidos = [{ codigo: '123', nome: 'L. S. SILVA COMERCIO & SERVICOS LTDA' }];
    expect(resolverChaveFornecedor('L. S. SILVA COMERCIO & SERVICOS', conhecidos)).toMatchObject({ chave: '123', origem: 'codigo' });
    expect(resolverChaveFornecedor('FULANO DE TAL', conhecidos)).toMatchObject({ chave: 'nome:FULANO DE TAL', origem: 'nome' });
    const dois = [{ codigo: '300', nome: 'ACME LTDA' }, { codigo: '301', nome: 'ACME' }];
    expect(resolverChaveFornecedor('ACME', dois)).toMatchObject({ chave: 'nome:ACME', origem: 'nome' });
  });

  it('DAS só com termo de imposto: "MARIA DAS DORES" não vira DAS; "DAS SIMPLES NACIONAL 10/2026" vira', () => {
    expect(ehDasSisgp('DOCUMENTO DE ARRECADACAO 10/2026')).toBe(true);
    expect(ehDasSisgp('MARIA DAS DORES DIAS DO VALE')).toBe(false);
    expect(ehDasSisgp('DAS SIMPLES NACIONAL 10/2026')).toBe(true);
  });

  const PLANOS_EXT = [
    ...PLANOS,
    { id: 3, tipo: 'plano_despesas', dados: { nome: 'DAS - Simples Nacional', categoria: 'IMPOSTOS' } },
    { id: 4, tipo: 'plano_despesas', dados: { nome: 'Combustiveis e Lubrificantes', categoria: 'DESPESAS OPERACIONAIS' } },
  ];
  const programacaoSilva = { id: 'sisgp-ra-50', updated_at: 'v0', dados: { item: '123 - L. S. SILVA COMERCIO & SERVICOS LTDA - parcela 1/2', classificacao: 'DESPESAS', planoContas: 'Aluguel', valor: 100, empresaNome: 'RA', dataVencimento: '2026-10-03', status: 'pendente' } };

  it('fornecedor da programação casa pelo nome → código 123 (escolha e histórico passam a valer)', async () => {
    const f = fakeDb({ movimentos: [programacaoSilva], catalogos: [...PLANOS_EXT], bancos: BANCOS });
    const r = await rodar(f.db, ABA(linha({ titulo: '701', historico: 'Abatimento título: 701, Fornecedor: L. S. SILVA COMERCIO & SERVICOS', natureza: '' })));
    expect(r.criadas).toBe(1);
    const d = f.tabelas.movimentos.find(m => m.id === 'sisgp-ra-701')!.dados;
    expect(d.sisgp.chaveFornecedor).toBe('123');
    expect(d.sisgp.chaveEscolha.startsWith('123|')).toBe(true);
  });

  it('fornecedor sem código → chave "nome:" só nas despesas', async () => {
    const f = fakeDb({ movimentos: [], catalogos: [...PLANOS_EXT], bancos: BANCOS });
    await rodar(f.db, ABA(linha({ titulo: '702', historico: 'Abatimento título: 702, Fornecedor: FULANO DE TAL' })));
    const d = f.tabelas.movimentos.find(m => m.id === 'sisgp-ra-702')!.dados;
    expect(d.sisgp.chaveFornecedor).toBe('nome:FULANO DE TAL');
  });

  it('DAS: "MARIA DAS DORES" não vira DAS - Simples Nacional na despesa', async () => {
    const f = fakeDb({ movimentos: [], catalogos: [...PLANOS_EXT], bancos: BANCOS });
    await rodar(f.db, ABA(linha({ titulo: '464412', historico: 'Abatimento título: 464412, Fornecedor: MARIA DAS DORES DIAS DO VALE' })));
    const d = f.tabelas.movimentos.find(m => m.id === 'sisgp-ra-464412')!.dados;
    expect(d.planoContas).not.toBe('DAS - Simples Nacional');
  });

  it('plano só por palavra da descrição entra como "plano a revisar"', async () => {
    const f = fakeDb({ movimentos: [], catalogos: [...PLANOS_EXT], bancos: BANCOS });
    await rodar(f.db, ABA(linha({ titulo: '703', historico: 'Abatimento título: 703, Fornecedor: POSTO ABASTEC CENTRAL LTDA', natureza: '' })));
    const d = f.tabelas.movimentos.find(m => m.id === 'sisgp-ra-703')!.dados;
    expect(d.sisgp.planoOrigem).toBe('palavra da descrição');
    expect(d.sisgp.planoConferir).toBe(true);
  });

  it('troca de plano na revisão grava a escolha salva e ela é usada na próxima importação', async () => {
    const f = fakeDb({ movimentos: [programacaoSilva], catalogos: [...PLANOS_EXT], bancos: BANCOS });
    const aba = (titulo: string) => ABA(linha({ titulo, historico: `Abatimento título: ${titulo}, Fornecedor: L. S. SILVA COMERCIO & SERVICOS`, natureza: '', id: titulo }));
    await rodar(f.db, aba('701'));
    const criado = f.tabelas.movimentos.find(m => m.id === 'sisgp-ra-701')!;
    const troca = await trocarPlanoDespesaSisgp(f.db, { id: 'sisgp-ra-701', versao: criado.updated_at, plano: 'Outras Despesas Operacionais', agora: AGORA });
    expect(troca).toBe('ok');
    const escolha = f.tabelas.catalogos.find(c => c.tipo === 'sisgp_escolha');
    expect(escolha?.dados).toMatchObject({ plano: 'Outras Despesas Operacionais', chave: f.tabelas.movimentos.find(m => m.id === 'sisgp-ra-701')!.dados.sisgp.chaveEscolha });
    expect(escolha?.dados.chave).toBe(chaveEscolhaDespesa({ chave: '123', norm: 'L S SILVA COMERCIO SERVICOS', origem: 'codigo' }));
    // a próxima importação (outro título do mesmo fornecedor) usa a escolha salva
    // valor diferente do 701 (senão a saída já no caixa, mesma empresa/valor/data, faria o papel de "já existia")
    await rodar(f.db, ABA(linha({ titulo: '702', valor: 350, historico: 'Abatimento título: 702, Fornecedor: L. S. SILVA COMERCIO & SERVICOS', natureza: '', id: '702' })));
    const seguinte = f.tabelas.movimentos.find(m => m.id === 'sisgp-ra-702')!.dados;
    expect(seguinte.planoContas).toBe('Outras Despesas Operacionais');
    expect(seguinte.sisgp.planoOrigem).toBe('escolha salva');
  });

  it('troca com versão antiga não grava (alterado no meio)', async () => {
    const f = fakeDb({ movimentos: [programacaoSilva], catalogos: [...PLANOS_EXT], bancos: BANCOS });
    await rodar(f.db, ABA(linha({ titulo: '704', historico: 'Abatimento título: 704, Fornecedor: L. S. SILVA COMERCIO & SERVICOS' })));
    const r = await trocarPlanoDespesaSisgp(f.db, { id: 'sisgp-ra-704', versao: 'versao-antiga', plano: 'Aluguel', agora: AGORA });
    expect(r).toBe('alterado');
  });
});

describe('descrição do título, código da coluna, filial, reimportação e DAS', () => {
  const HDR = ['data', 'Grupo', 'filialMovimento', 'sangria', 'historico', 'natureza', 'valor', 'status', 'conta', 'tipoMovimento', 'usuário',
    'observacoes', 'Forma de Pagamento', 'id', 'descricaoTitulo', 'codigoFornecedor', 'fornecedor', 'naturezaTitulo', 'centroCusto', 'vencimentoTitulo', 'valorTitulo'];
  const PADRAO: Record<string, unknown> = {
    data: '05/11/2026', Grupo: 'RA', filialMovimento: 'Açailândia', sangria: 'FALSE', historico: 'Abatimento título: 123, Fornecedor: JOSE DA SILVA',
    natureza: '', valor: 200, status: 'N', conta: 'CAIXA', tipoMovimento: 'D', usuário: 'LOJA', observacoes: '', 'Forma de Pagamento': 'Dinheiro Sistema',
    id: '9001', descricaoTitulo: '', codigoFornecedor: '', fornecedor: '', naturezaTitulo: '', centroCusto: '', vencimentoTitulo: '', valorTitulo: '',
  };
  /** Linha pelo nome das colunas (campos não informados vão vazios/padrão). */
  const LN = (p: Record<string, unknown>) => HDR.map(h => (p[h] ?? PADRAO[h] ?? ''));
  const ABA2 = (...l: unknown[][]) => [HDR, ...l];
  const SILVA = 'L. S. SILVA COMERCIO & SERVICOS LTDA';
  const PLANOS_T = [
    { id: 1, tipo: 'plano_despesas', dados: { nome: 'Aluguel', categoria: 'DESPESAS OPERACIONAIS' } },
    { id: 2, tipo: 'plano_despesas', dados: { nome: 'Outras Despesas Operacionais', categoria: 'DESPESAS OPERACIONAIS' } },
    { id: 3, tipo: 'plano_despesas', dados: { nome: 'DAS - Simples Nacional', categoria: 'IMPOSTOS' } },
  ];
  const BANCOS_F = [...BANCOS, { id: 2, dados: { nome: 'MARABA / 555', empresaNome: 'RA', filial: 'Filial - Marabá' } }];
  const progSilva = { id: 'sisgp-ra-50', updated_at: 'v0', dados: { item: `123 - ${SILVA} - parcela 1/2`, classificacao: 'DESPESAS', planoContas: 'Aluguel', valor: 100, empresaNome: 'RA', dataVencimento: '2026-10-03', status: 'pendente' } };

  it('descrição no formato da programação: código - fornecedor - descrição do título; o "Abatimento" fica nos dados SISGP', async () => {
    const f = fakeDb({ movimentos: [], catalogos: [...PLANOS_T], bancos: BANCOS_F });
    await rodar(f.db, ABA2(LN({ id: '701', historico: `Abatimento título: 701, Fornecedor: ${SILVA}`, codigoFornecedor: '123', fornecedor: SILVA, descricaoTitulo: 'ALUGUEL PARCELA 2/10' })));
    const d = f.tabelas.movimentos.find(m => m.id === 'sisgp-ra-701')!.dados;
    expect(d.item).toBe(`123 - ${SILVA} - ALUGUEL PARCELA 2/10`);
    expect(d.sisgp.numeroTitulo).toBe('701');
    expect(d.sisgp.textoAbatimento).toBe(`Abatimento título: 701, Fornecedor: ${SILVA}`);
    expect(d.sisgp.codigoFornecedor).toBe('123');
  });

  it('sem descricaoTitulo, mantém "Abatimento título: <n>, Fornecedor: <nome>"', async () => {
    const f = fakeDb({ movimentos: [], catalogos: [...PLANOS_T], bancos: BANCOS_F });
    await rodar(f.db, ABA2(LN({ id: '702', historico: 'Abatimento título: 702, Fornecedor: FULANO' })));
    expect(f.tabelas.movimentos.find(m => m.id === 'sisgp-ra-702')!.dados.item).toBe('Abatimento título: 702, Fornecedor: FULANO');
  });

  it('escolha salva pelo código da coluna é usada na importação seguinte (outro título, mesmo fornecedor)', async () => {
    const f = fakeDb({ movimentos: [progSilva], catalogos: [...PLANOS_T], bancos: BANCOS_F });
    const aba = (id: string, valor: number, desc: string) => ABA2(LN({ id, valor, historico: `Abatimento título: ${id}, Fornecedor: ${SILVA}`, codigoFornecedor: '123', fornecedor: SILVA, descricaoTitulo: desc }));
    await rodar(f.db, aba('711', 200, 'DESCRICAO A'));
    const criado = f.tabelas.movimentos.find(m => m.id === 'sisgp-ra-711')!;
    expect(await trocarPlanoDespesaSisgp(f.db, { id: 'sisgp-ra-711', versao: criado.updated_at, plano: 'Outras Despesas Operacionais', agora: AGORA })).toBe('ok');
    await rodar(f.db, aba('712', 350, 'DESCRICAO B'));
    const seguinte = f.tabelas.movimentos.find(m => m.id === 'sisgp-ra-712')!.dados;
    expect(seguinte.planoContas).toBe('Outras Despesas Operacionais');
    expect(seguinte.sisgp.planoOrigem).toBe('escolha salva');
  });

  it('reimportação troca a descrição dos já criados e não mexe no plano alterado à mão', async () => {
    const f = fakeDb({ movimentos: [], catalogos: [...PLANOS_T], bancos: BANCOS_F });
    await rodar(f.db, ABA2(LN({ id: '801', historico: 'Abatimento título: 801, Fornecedor: FORNECEDOR X', natureza: '' })));
    const criado = f.tabelas.movimentos.find(m => m.id === 'sisgp-ra-801')!;
    expect(await trocarPlanoDespesaSisgp(f.db, { id: 'sisgp-ra-801', versao: criado.updated_at, plano: 'Aluguel', agora: AGORA })).toBe('ok');
    const r2 = await rodar(f.db, ABA2(LN({ id: '801', historico: 'Abatimento título: 801, Fornecedor: FORNECEDOR X', codigoFornecedor: '321', fornecedor: 'FORNECEDOR X', descricaoTitulo: 'SERVICO DE LIMPEZA' })));
    expect(r2.atualizadas).toBe(1);
    const d = f.tabelas.movimentos.find(m => m.id === 'sisgp-ra-801')!.dados;
    expect(d.item).toBe('321 - FORNECEDOR X - SERVICO DE LIMPEZA');
    expect(d.sisgp.codigoFornecedor).toBe('321');
    expect(d.planoContas).toBe('Aluguel');
    // já atualizado: a próxima reimportação não mexe mais
    const r3 = await rodar(f.db, ABA2(LN({ id: '801', historico: 'Abatimento título: 801, Fornecedor: FORNECEDOR X', codigoFornecedor: '321', fornecedor: 'FORNECEDOR X', descricaoTitulo: 'SERVICO DE LIMPEZA' })));
    expect(r3.atualizadas).toBe(0);
    expect(r3.jaExistentes).toBe(1);
  });

  it('reimportação reclassifica quando não há alteração à mão e a confiança nova é maior', async () => {
    const f = fakeDb({ movimentos: [], catalogos: [...PLANOS_T], bancos: BANCOS_F });
    await rodar(f.db, ABA2(LN({ id: '802', historico: 'Abatimento título: 802, Fornecedor: FORNECEDOR Y', natureza: '' })));
    await rodar(f.db, ABA2(LN({ id: '802', historico: 'Abatimento título: 802, Fornecedor: FORNECEDOR Y', codigoFornecedor: '322', fornecedor: 'FORNECEDOR Y', descricaoTitulo: 'ALUGUEL MENSAL DO IMOVEL' })));
    const d = f.tabelas.movimentos.find(m => m.id === 'sisgp-ra-802')!.dados;
    expect(d.planoContas).toBe('Aluguel');
    expect(d.sisgp.planoConferir).toBe(true); // por palavra da descrição: a revisar
  });

  it('filial "Marabá" → "Filial - Marabá"; filial sem cadastro → "Filial - <nome>" + pendência, mas cria', async () => {
    const f = fakeDb({ movimentos: [], catalogos: [...PLANOS_T], bancos: BANCOS_F });
    const r = await rodar(f.db, ABA2(LN({ id: '803', filialMovimento: 'Marabá', historico: 'Abatimento título: 803, Fornecedor: A' }), LN({ id: '804', filialMovimento: 'Xinguara', historico: 'Abatimento título: 804, Fornecedor: B' })));
    expect(f.tabelas.movimentos.find(m => m.id === 'sisgp-ra-803')!.dados.filial).toBe('Filial - Marabá');
    expect(f.tabelas.movimentos.find(m => m.id === 'sisgp-ra-804')!.dados.filial).toBe('Filial - Xinguara');
    expect(r.pendenciasPorMotivo).toMatchObject({ filial_nao_reconhecida: 1 });
    expect(r.criadas).toBe(2);
  });

  it('"MARIA DAS DORES DIAS DO VALE" não vira DAS - Simples Nacional, com ou sem descrição do título', async () => {
    const f = fakeDb({ movimentos: [], catalogos: [...PLANOS_T], bancos: BANCOS_F });
    await rodar(f.db, ABA2(
      LN({ id: '464412', historico: 'Abatimento título: 464412, Fornecedor: MARIA DAS DORES DIAS DO VALE', fornecedor: 'MARIA DAS DORES DIAS DO VALE' }),
      LN({ id: '464413', historico: 'Abatimento título: 464413, Fornecedor: MARIA DAS DORES DIAS DO VALE', fornecedor: 'MARIA DAS DORES DIAS DO VALE', descricaoTitulo: 'PAGAMENTO DIARIAS' }),
    ));
    for (const id of ['sisgp-ra-464412', 'sisgp-ra-464413']) expect(f.tabelas.movimentos.find(m => m.id === id)!.dados.planoContas).not.toBe('DAS - Simples Nacional');
  });
});

describe('despesas SISGP: simulação e mês', () => {
  const simular = async (db: any, valores: unknown[][]) => importarDespesasSisgp({ db, env: { [SEGREDO_GOOGLE]: await credencial() }, fetchFn: fakeGoogle(valores), agora: AGORA, mes: MES, config: config(), simular: true });

  it('simulação não grava lançamento nem histórico, e conta o que seria criado', async () => {
    const f = fakeDb({ movimentos: [], catalogos: [...PLANOS], bancos: BANCOS });
    const aba = ABA(linha({ titulo: '701', id: '1', valor: 120 }), linha({ titulo: '702', id: '2', valor: 80 }));
    const r = await simular(f.db, aba);
    expect(r.simulacao).toBe(true);
    expect(r.seriam?.criadas).toBe(2);
    expect(r.seriam?.valorCriar).toBe(200);
    expect(r.criadas).toBe(0);
    expect(doSisgp(f.tabelas)).toHaveLength(0);
    expect((f.tabelas.catalogos ?? []).some(c => String(c.tipo).startsWith('despesas_sisgp_execucao'))).toBe(false);
  });

  it('simulação por empresa: total da planilha, o que criaria e o que já existe no app', async () => {
    const f = fakeDb({ movimentos: [], catalogos: [...PLANOS], bancos: BANCOS });
    await rodar(f.db, ABA(linha({ titulo: '801', id: '1', valor: 50 })));       // grava uma vez (RA)
    const r = await simular(f.db, ABA(linha({ titulo: '801', id: '1', valor: 50 }), linha({ titulo: '802', id: '2', valor: 30 })));
    const ra = r.porEmpresa?.find(e => e.empresa === 'RA');
    expect(ra).toMatchObject({ naPlanilha: 2, valorPlanilha: 80, criar: 1, valorCriar: 30 });
    expect(r.porEmpresa?.reduce((s, e) => s + e.criar, 0)).toBe(r.seriam?.criadas);
  });

  it('a simulação não muda o que existe: depois de simular, importar grava como sempre', async () => {
    const f = fakeDb({ movimentos: [], catalogos: [...PLANOS], bancos: BANCOS });
    const aba = ABA(linha({ titulo: '901', id: '1' }), linha({ titulo: '902', id: '2' }));
    await simular(f.db, aba);
    const real = await rodar(f.db, aba);
    expect(real.criadas).toBe(2);
    expect(doSisgp(f.tabelas)).toHaveLength(2);
  });
});

describe('resumo da simulação por empresa (função pura)', () => {
  it('agrupa por empresa e trata valor nulo como zero', async () => {
    const { resumoSimulacaoDespesas } = await import('@/lib/despesas-sisgp-run');
    const r = resumoSimulacaoDespesas(
      [{ empresa: 'RA', valor: 10 }, { empresa: 'RA', valor: null }, { empresa: 'VE', valor: 5 }],
      { criar: [{ empresa: 'RA', valor: 10 }], pagar: [{ empresa: 'VE', valor: 5 }], atualizar: [{ dadosAtuais: { empresaNome: 'RA' } }], jaExiste: [{ empresa: 'VE' }], duplicados: [] },
    );
    expect(r).toEqual([
      { empresa: 'RA', naPlanilha: 2, valorPlanilha: 10, criar: 1, valorCriar: 10, pagar: 0, atualizar: 1, jaNoApp: 0, duplicados: 0, valorDuplicados: 0, listaDuplicados: [] },
      { empresa: 'VE', naPlanilha: 1, valorPlanilha: 5, criar: 0, valorCriar: 0, pagar: 1, atualizar: 0, jaNoApp: 1, duplicados: 0, valorDuplicados: 0, listaDuplicados: [] },
    ]);
  });
});

describe('despesas SISGP: possível duplicado de lançamento do app', () => {
  const HDR = ['data', 'Grupo', 'filialMovimento', 'sangria', 'historico', 'natureza', 'valor', 'status', 'conta', 'tipoMovimento', 'usuário',
    'observacoes', 'Forma de Pagamento', 'id', 'descricaoTitulo', 'codigoFornecedor', 'fornecedor', 'naturezaTitulo', 'centroCusto', 'vencimentoTitulo', 'valorTitulo'];
  const PADRAO: Record<string, unknown> = {
    data: '05/11/2026', Grupo: 'RA', filialMovimento: 'Açailândia', sangria: 'FALSE', historico: 'Abatimento título: 123, Fornecedor: JOSE DA SILVA',
    natureza: '', valor: 200, status: 'N', conta: 'CAIXA', tipoMovimento: 'D', usuário: 'LOJA', observacoes: '', 'Forma de Pagamento': 'Dinheiro Sistema',
    id: '9001', descricaoTitulo: '', codigoFornecedor: '', fornecedor: '', naturezaTitulo: '', centroCusto: '', vencimentoTitulo: '', valorTitulo: '',
  };
  const LN = (p: Record<string, unknown>) => HDR.map(h => (p[h] ?? PADRAO[h] ?? ''));
  const ABA3 = (...l: unknown[][]) => [HDR, ...l];
  const SILVA = 'L. S. SILVA COMERCIO & SERVICOS LTDA';
  const PLANOS3 = [
    { id: 1, tipo: 'plano_despesas', dados: { nome: 'Aluguel', categoria: 'DESPESAS OPERACIONAIS' } },
    { id: 2, tipo: 'plano_despesas', dados: { nome: 'Outras Despesas Operacionais', categoria: 'DESPESAS OPERACIONAIS' } },
  ];
  // Lançamento manual já no app: mesmo código (123), empresa RA, valor 200 e vencimento a 1 dia do da planilha.
  const manual = { id: 'manual-77', updated_at: 'v0', dados: { item: `123 - ${SILVA} - aluguel novembro`, classificacao: 'DESPESAS', planoContas: 'Aluguel', valor: 200, empresaNome: 'RA', dataVencimento: '2026-11-04', status: 'pendente', origem: 'manual' } };
  const linhaNov = (id: string, valor = 200) => LN({ id, valor, historico: `Abatimento título: ${id}, Fornecedor: ${SILVA}`, codigoFornecedor: '123', fornecedor: SILVA, descricaoTitulo: 'ALUGUEL NOV' });
  const sim = async (db: any, valores: unknown[][]) => importarDespesasSisgp({ db, env: { [SEGREDO_GOOGLE]: await credencial() }, fetchFn: fakeGoogle(valores), agora: AGORA, mes: MES, config: config(), simular: true });
  const real = async (db: any, valores: unknown[][]) => importarDespesasSisgp({ db, env: { [SEGREDO_GOOGLE]: await credencial() }, fetchFn: fakeGoogle(valores), agora: AGORA, mes: MES, config: config() });

  it('lançamento manual igual vira possível duplicado: aparece na simulação e não é criado', async () => {
    const f = fakeDb({ movimentos: [structuredClone(manual)], catalogos: [...PLANOS3], bancos: BANCOS });
    const s = await sim(f.db, ABA3(linhaNov('811')));
    expect(s.seriam?.duplicados).toBe(1);
    expect(s.seriam?.valorDuplicados).toBe(200);
    expect(s.seriam?.criadas).toBe(0);
    const ra = s.porEmpresa?.find(e => e.empresa === 'RA');
    expect(ra).toMatchObject({ duplicados: 1, valorDuplicados: 200 });
    expect(ra?.listaDuplicados[0]).toMatchObject({ linhaId: expect.any(String), idEncontrado: 'manual-77' });
  });

  it('na importação real o possível duplicado vira pendência e nada é criado', async () => {
    const f = fakeDb({ movimentos: [structuredClone(manual)], catalogos: [...PLANOS3], bancos: BANCOS });
    const r = await real(f.db, ABA3(linhaNov('811')));
    expect(r.criadas).toBe(0);
    expect(r.pendencias.some(p => p.tipo === 'possivel_duplicado' && p.titulo === '811')).toBe(true);
    expect(doSisgp(f.tabelas)).toHaveLength(0);
    expect(f.tabelas.movimentos.filter(m => m.id === 'manual-77')).toHaveLength(1);
  });

  it('título já importado (mesmo id) continua "já existe", não "possível duplicado"', async () => {
    const f = fakeDb({ movimentos: [], catalogos: [...PLANOS3], bancos: BANCOS });
    const aba = ABA3(linhaNov('812'));
    expect((await real(f.db, aba)).criadas).toBe(1);
    const segunda = await sim(f.db, aba);
    expect(segunda.seriam?.duplicados).toBe(0);
    expect(segunda.seriam?.criadas).toBe(0);
    expect(segunda.seriam?.jaExistentes).toBe(1);
  });

  it('rodar a importação duas vezes não duplica (nem criado, nem possível duplicado)', async () => {
    const f = fakeDb({ movimentos: [structuredClone(manual)], catalogos: [...PLANOS3], bancos: BANCOS });
    const aba = ABA3(linhaNov('813'), linhaNov('814', 75));
    const primeira = await real(f.db, aba);
    const segunda = await real(f.db, aba);
    expect(primeira.criadas).toBe(1);   // só o de 75 (o de 200 casa com o manual)
    expect(segunda.criadas).toBe(0);
    expect(segunda.pagas).toBe(0);
    expect(doSisgp(f.tabelas).map(m => m.id)).toEqual(['sisgp-ra-814']);
    expect(f.tabelas.movimentos.filter(m => m.id === 'manual-77')).toHaveLength(1);
  });
});

// Casos de Novembro/2026: títulos com número diferente são despesas diferentes; Estornos é natureza de despesa e entra.
describe('despesas SISGP: casa pelo título/id SISGP; valor e data só com lançamento sem título', () => {
  const HDR = ['data', 'Grupo', 'filialMovimento', 'sangria', 'historico', 'natureza', 'valor', 'status', 'conta', 'tipoMovimento', 'usuário',
    'observacoes', 'Forma de Pagamento', 'id', 'descricaoTitulo', 'codigoFornecedor', 'fornecedor', 'naturezaTitulo', 'centroCusto', 'vencimentoTitulo', 'valorTitulo'];
  const LN = (p: { id: string; titulo?: string; data: string; grupo?: string; filial: string; valor: number; natureza?: string; codigo?: string; fornecedor?: string; descricao?: string; historico?: string }) => {
    const v: Record<string, unknown> = {
      data: p.data, Grupo: p.grupo ?? 'RA', filialMovimento: p.filial, sangria: 'FALSE',
      historico: p.historico ?? (p.titulo ? `Abatimento título: ${p.titulo}, Fornecedor: ${p.fornecedor ?? 'FORNECEDOR'}` : 'SAIDA DE CAIXA'),
      natureza: p.natureza ?? '', valor: p.valor, status: 'N', conta: 'CAIXA', tipoMovimento: 'D', usuário: 'LOJA', observacoes: '',
      'Forma de Pagamento': 'Dinheiro Sistema', id: p.id, descricaoTitulo: p.descricao ?? '', codigoFornecedor: p.codigo ?? '', fornecedor: p.fornecedor ?? '',
      naturezaTitulo: '', centroCusto: '', vencimentoTitulo: '', valorTitulo: '',
    };
    return HDR.map(h => v[h] ?? '');
  };
  const ABA4 = (...l: unknown[][]) => [HDR, ...l];
  const PLANOS4 = [
    { id: 1, tipo: 'plano_despesas', dados: { nome: 'Estornos', categoria: 'DESPESAS FINANCEIRAS' } },
    { id: 2, tipo: 'plano_despesas', dados: { nome: 'Uso e Consumo', categoria: 'OUTRAS DESPESAS OPERACIONAIS' } },
    { id: 3, tipo: 'plano_despesas', dados: { nome: 'Outras Despesas Operacionais', categoria: 'DESPESAS OPERACIONAIS' } },
  ];
  const sim = async (db: any, valores: unknown[][]) => importarDespesasSisgp({ db, env: { [SEGREDO_GOOGLE]: await credencial() }, fetchFn: fakeGoogle(valores), agora: AGORA, mes: MES, config: config(), simular: true });
  const real = async (db: any, valores: unknown[][]) => importarDespesasSisgp({ db, env: { [SEGREDO_GOOGLE]: await credencial() }, fetchFn: fakeGoogle(valores), agora: AGORA, mes: MES, config: config() });
  /** Saída do SISGP já criada por uma importação anterior (tem título e id do movimento). */
  const doSisgpPago = (id: string, p: { empresa: string; filial: string; valor: number; data: string; mov: string; codigo: string; titulo: string; plano?: string }) => ({
    id, updated_at: 'v0', dados: {
      id, item: `${p.codigo} - FORNECEDOR - DESPESA`, classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: p.plano ?? 'Uso e Consumo', valor: p.valor,
      empresaNome: p.empresa, filial: p.filial, banco: 'Dinheiro', dataVencimento: p.data, dataPagamento: p.data, status: 'conciliado',
      formaPagamento: 'Despesas de Lojas', sisgpIdMovimento: p.mov, lote: 'lote-despesas-sisgp-20261128143500',
      sisgp: { numeroTitulo: p.titulo, codigoFornecedor: p.codigo },
    },
  });
  /** Lançamento da planilha dos analistas: sem título, sem id SISGP. */
  const manual = (id: string, p: { filial: string; valor: number; data: string; codigo?: string; item?: string; empresa?: string; banco?: string }) => ({
    id, updated_at: 'v0', dados: {
      id, item: p.item ?? `${p.codigo ?? '999'} - BORRACHARIA - SERVIÇO`, classificacao: 'CUSTOS COM VEICULOS', planoContas: 'Manut. E Conservação de Veículos',
      valor: p.valor, empresaNome: p.empresa ?? 'RA', filial: p.filial, banco: p.banco ?? 'Dinheiro', dataVencimento: p.data, dataPagamento: p.data, status: 'conciliado',
      formaPagamento: 'Despesas de Lojas', lote: 'IMPORT-PLANILHA-1',
    },
  });

  const ESTORNO_464640 = { titulo: '464640', filial: 'Castanhal', natureza: 'Estornos', codigo: '134926', fornecedor: 'ANTONIO AUGUSTO LIMA PINHEIRO' };
  const pago464640 = (valor: number, data: string, mov: string) =>
    doSisgpPago('sisgp-ra-464640', { empresa: 'RA', filial: 'Filial - Castanhal', valor, data, mov, codigo: '134926', titulo: '464640', plano: 'Estornos' });
  const importarMes = async (db: any, valores: unknown[][], mes: { ano: number; mes: number }, simular = false) =>
    importarDespesasSisgp({ db, env: { [SEGREDO_GOOGLE]: await credencial() }, fetchFn: fakeGoogle(valores), agora: AGORA, mes, config: config(), simular });

  it('título 464640: pago por OUTRO movimento (5125933, R$ 160) do MESMO fornecedor e valor diferente → pendência, não cria outra baixa', async () => {
    const f = fakeDb({ movimentos: [pago464640(160, '2026-12-02', '5125933')], catalogos: [...PLANOS4], bancos: BANCOS });
    const aba = ABA4(LN({ ...ESTORNO_464640, id: '5123277', data: '30/11/2026', valor: 159.69 }));
    const s = await sim(f.db, aba);
    expect(s.seriam).toMatchObject({ criadas: 0, jaExistentes: 0, recuperadas: 0 });
    expect(s.pendencias).toEqual(expect.arrayContaining([expect.objectContaining({ tipo: 'pagamento_diferente', titulo: '464640', valor: 159.69,
      detalhe: 'título já pago com 160.00 (movimento 5125933), baixa 159.69' })]));
    const r = await real(f.db, aba);
    expect(r.criadas).toBe(0);
    expect(f.tabelas.movimentos.map(m => m.id)).toEqual(['sisgp-ra-464640']);   // não cria sisgp-ra-464640-5123277
    expect(f.tabelas.movimentos[0]).toMatchObject({ updated_at: 'v0', dados: { valor: 160 } });
  });

  it('título 464640 corrigido para a baixa de novembro: novembro = já existe; reimportar dezembro (5125933) = pendência, não recria', async () => {
    const f = fakeDb({ movimentos: [pago464640(159.69, '2026-11-30', '5123277')], catalogos: [...PLANOS4], bancos: BANCOS });
    const nov = await importarMes(f.db, ABA4(LN({ ...ESTORNO_464640, id: '5123277', data: '30/11/2026', valor: 159.69 })), { ano: 2026, mes: 11 });
    expect(nov).toMatchObject({ criadas: 0, jaExistentes: 1, totalPendencias: 0 });
    const dez = await importarMes(f.db, ABA4(LN({ ...ESTORNO_464640, id: '5125933', data: '02/12/2026', valor: 160 })), { ano: 2026, mes: 12 });
    expect(dez).toMatchObject({ criadas: 0, pagas: 0, jaExistentes: 0 });
    expect(dez.pendencias).toEqual([expect.objectContaining({ tipo: 'pagamento_diferente', titulo: '464640', valor: 160 })]);
    expect(f.tabelas.movimentos.map(m => m.id)).toEqual(['sisgp-ra-464640']);
    expect(f.tabelas.movimentos[0]).toMatchObject({ updated_at: 'v0', dados: { valor: 159.69, sisgpIdMovimento: '5123277' } });
  });

  it('pago por OUTRO movimento do MESMO fornecedor e MESMO valor → já existe', async () => {
    const f = fakeDb({ movimentos: [pago464640(160, '2026-11-28', '5120000')], catalogos: [...PLANOS4], bancos: BANCOS });
    const s = await sim(f.db, ABA4(LN({ ...ESTORNO_464640, id: '5123277', data: '30/11/2026', valor: 160 })));
    expect(s.seriam).toMatchObject({ criadas: 0, jaExistentes: 1 });
    expect(s.totalPendencias).toBe(0);
  });

  it('pago por OUTRO movimento de OUTRO fornecedor → outra baixa criada (Estornos entra) e reimportar não duplica', async () => {
    const f = fakeDb({ movimentos: [pago464640(160, '2026-12-02', '5125933')], catalogos: [...PLANOS4], bancos: BANCOS });
    const aba = ABA4(LN({ ...ESTORNO_464640, codigo: '777', fornecedor: 'OUTRO CLIENTE', id: '5123277', data: '30/11/2026', valor: 159.69 }));
    const s = await sim(f.db, aba);
    expect(s.seriam).toMatchObject({ criadas: 1, recuperadas: 1, valorRecuperadas: 159.69 });
    expect(s.porEmpresa?.find(e => e.empresa === 'RA')?.listaRecuperadas?.[0]).toMatchObject({
      idCriar: 'sisgp-ra-464640-5123277', idAntigo: 'sisgp-ra-464640', motivoAntigo: 'programacao_ja_paga', natureza: 'Estornos' });
    expect((await real(f.db, aba)).criadas).toBe(1);
    const novo = f.tabelas.movimentos.find(m => m.id === 'sisgp-ra-464640-5123277')!.dados;
    expect(novo).toMatchObject({ valor: 159.69, dataPagamento: '2026-11-30', sisgpIdMovimento: '5123277' });
    expect(novo.sisgp.naturezaOriginal).toBe('Estornos');
    const again = await real(f.db, aba);
    expect(again).toMatchObject({ criadas: 0, jaExistentes: 1 });
  });

  // Programação paga sem movimento registrado (importação da programação), como sisgp-ra-463942 no banco em 04/12/2026.
  const programacaoPaga = (id: string, p: { valor: number; codigo: string; filial: string; data: string }) => ({
    id, updated_at: 'v0', dados: {
      id, item: `${p.codigo} - STUDIO DE SERVICOS FOTOGRAFICOS LTDA - SUBSTITUIÇÃO DE BORRACHA DE CARIMBO`, classificacao: 'OUTRAS DESPESAS OPERACIONAIS',
      planoContas: 'Materiais de Escritório', valor: p.valor, empresaNome: 'RA', filial: p.filial, banco: 'Dinheiro', dataVencimento: p.data, dataPagamento: p.data,
      status: 'conciliado', formaPagamento: 'Dinheiro', origem: 'sisgp', lote: 'lote-sisgp-20261126094617', sisgp: { numeroTitulo: id.split('-').pop(), codigoFornecedor: p.codigo },
    },
  });

  it('5109497 (título 463942, SUPERMERCADO KELY 114247, R$ 87): título já pago para OUTRO fornecedor (260241, R$ 75) → outra saída, criada', async () => {
    const f = fakeDb({ movimentos: [programacaoPaga('sisgp-ra-463942', { valor: 75, codigo: '260241', filial: 'Filial - Castanhal', data: '2026-11-21' })], catalogos: [...PLANOS4], bancos: BANCOS });
    const aba = ABA4(LN({ id: '5109497', titulo: '463942', data: '21/11/2026', filial: 'Senador La Rocque', valor: 87, codigo: '114247', fornecedor: 'SUPERMERCADO KELY', natureza: 'Uso e Consumo' }));
    const s = await sim(f.db, aba);
    expect(s.seriam).toMatchObject({ criadas: 1, jaExistentes: 0, recuperadas: 1, valorRecuperadas: 87 });
    expect(s.porEmpresa?.find(e => e.empresa === 'RA')?.listaRecuperadas?.[0]).toMatchObject({ idCriar: 'sisgp-ra-463942-5109497', idAntigo: 'sisgp-ra-463942', motivoAntigo: 'programacao_ja_paga' });
    expect((await real(f.db, aba)).criadas).toBe(1);
    expect(f.tabelas.movimentos.find(m => m.id === 'sisgp-ra-463942-5109497')!.dados).toMatchObject({ valor: 87, sisgpIdMovimento: '5109497', dataPagamento: '2026-11-21' });
    expect(f.tabelas.movimentos.find(m => m.id === 'sisgp-ra-463942')).toMatchObject({ updated_at: 'v0', dados: { valor: 75 } });   // o existente não muda
    expect((await real(f.db, aba)).criadas).toBe(0);   // reimportar casa pelo id do movimento
  });

  it('título já pago sem movimento registrado, MESMO fornecedor e valor diferente → pendência "pagamento diferente" (não cria nem some)', async () => {
    const f = fakeDb({ movimentos: [programacaoPaga('sisgp-ra-463950', { valor: 75, codigo: '260241', filial: 'Filial - Castanhal', data: '2026-11-21' })], catalogos: [...PLANOS4], bancos: BANCOS });
    const s = await sim(f.db, ABA4(LN({ id: '5109500', titulo: '463950', data: '21/11/2026', filial: 'Castanhal', valor: 87, codigo: '260241', fornecedor: 'STUDIO' })));
    expect(s.seriam).toMatchObject({ criadas: 0, jaExistentes: 0 });
    expect(s.pendencias).toEqual(expect.arrayContaining([expect.objectContaining({ tipo: 'pagamento_diferente', titulo: '463950', valor: 87 })]));
  });

  it('título pago pelo MESMO movimento (ou sem movimento registrado) continua "já existe"', async () => {
    const f = fakeDb({ movimentos: [
      doSisgpPago('sisgp-ra-500', { empresa: 'RA', filial: 'Filial - Castanhal', valor: 50, data: '2026-11-10', mov: '7001', codigo: '1', titulo: '500' }),
      { id: 'sisgp-ra-501', updated_at: 'v0', dados: { classificacao: 'DESPESAS', planoContas: 'Uso e Consumo', valor: 40, empresaNome: 'RA', dataPagamento: '2026-11-04', status: 'conciliado' } },
    ], catalogos: [...PLANOS4], bancos: BANCOS });
    const s = await sim(f.db, ABA4(
      LN({ id: '7001', titulo: '500', data: '10/11/2026', filial: 'Castanhal', valor: 50 }),
      LN({ id: '7002', titulo: '501', data: '04/11/2026', filial: 'Castanhal', valor: 40 }),
    ));
    expect(s.seriam).toMatchObject({ criadas: 0, jaExistentes: 2, recuperadas: 0 });
    expect(s.porEmpresa?.find(e => e.empresa === 'RA')?.listaJaNoApp?.map(j => [j.linhaId, j.idEncontrado, j.motivo])).toEqual([
      ['7001', 'sisgp-ra-500', 'programacao_ja_paga'], ['7002', 'sisgp-ra-501', 'programacao_ja_paga']]);
  });

  it('5120507 (Bacabal, R$ 30, 28/11): não casa com saída de outro título nem com a planilha manual de outra filial → criada', async () => {
    const f = fakeDb({ movimentos: [
      doSisgpPago('sisgp-ra-464415', { empresa: 'RA', filial: 'Filial - Bacabal', valor: 30, data: '2026-11-27', mov: '5119664', codigo: '204444', titulo: '464415' }),
      manual('PLAN-importar_despesas_loja_nov_2026-Despesas-L24', { filial: 'Filial - Imperatriz', valor: 30, data: '2026-11-28', codigo: '184465' }),
    ], catalogos: [...PLANOS4], bancos: BANCOS });
    const s = await sim(f.db, ABA4(LN({ id: '5120507', titulo: '464500', data: '28/11/2026', filial: 'Bacabal', valor: 30, codigo: '204444', fornecedor: 'FRANGO ASSADO' })));
    expect(s.seriam).toMatchObject({ criadas: 1, jaExistentes: 0, recuperadas: 1 });
    // A regra antiga casava com a primeira saída de R$ 30 a ±1 dia (no banco, pela ordem do id: a planilha manual L24).
    const rec = s.porEmpresa?.find(e => e.empresa === 'RA')?.listaRecuperadas?.[0];
    expect(rec).toMatchObject({ idCriar: 'sisgp-ra-464500', motivoAntigo: 'saida_no_caixa' });
    expect(['PLAN-importar_despesas_loja_nov_2026-Despesas-L24', 'sisgp-ra-464415']).toContain(rec?.idAntigo);
  });

  it('planilha manual (sem título) da MESMA filial, mesmo valor, data ±1 e mesmo histórico → continua "já existe" (não duplica o lançamento dos analistas)', async () => {
    const f = fakeDb({ movimentos: [manual('PLAN-x-L9', { filial: 'Filial - Bacabal', valor: 30, data: '2026-11-27' })], catalogos: [...PLANOS4], bancos: BANCOS });
    const s = await sim(f.db, ABA4(LN({ id: '5120507', titulo: '464500', data: '28/11/2026', filial: 'Bacabal', valor: 30, codigo: '999', fornecedor: 'BORRACHARIA', descricao: 'SERVIÇO' })));
    expect(s.seriam).toMatchObject({ criadas: 0, jaExistentes: 1 });
    expect(s.porEmpresa?.[0]?.listaJaNoApp?.[0]).toMatchObject({ idEncontrado: 'PLAN-x-L9', motivo: 'saida_no_caixa', detalhe: 'valor, data, filial e histórico batem' });
  });

  it('linha sem título continua casando por valor, data, filial e histórico (com saída sem título)', async () => {
    const f = fakeDb({ movimentos: [manual('m-87', { filial: 'Filial - Senador La Roque', valor: 87, data: '2026-11-21' })], catalogos: [...PLANOS4], bancos: BANCOS });
    const s = await sim(f.db, ABA4(LN({ id: '5109497', data: '21/11/2026', filial: 'Senador La Roque', valor: 87, historico: 'BORRACHARIA - SERVIÇO' })));
    expect(s.seriam).toMatchObject({ criadas: 0, jaExistentes: 1 });
  });

  it('M2 464614 (R$ 11) e 464613 (R$ 20): mesmo código/valor que 464508 e 464505, mas títulos diferentes → criadas, não "possível duplicado"', async () => {
    const f = fakeDb({ movimentos: [
      doSisgpPago('sisgp-m2-464508', { empresa: 'M2', filial: 'Filial - Bragança', valor: 11, data: '2026-11-27', mov: '5118979', codigo: '141556', titulo: '464508' }),
      doSisgpPago('sisgp-m2-464505', { empresa: 'M2', filial: 'Filial - Bragança', valor: 20, data: '2026-11-27', mov: '5118936', codigo: '244186', titulo: '464505' }),
    ], catalogos: [...PLANOS4], bancos: BANCOS });
    const aba = ABA4(
      LN({ id: '5123001', titulo: '464614', grupo: 'M2', data: '30/11/2026', filial: 'Bragança', valor: 11, codigo: '141556', fornecedor: 'ÁGUA DA MATA', descricao: 'RECARGA DE GARRAFÃO' }),
      LN({ id: '5123002', titulo: '464613', grupo: 'M2', data: '30/11/2026', filial: 'Bragança', valor: 20, codigo: '244186', fornecedor: 'BANDEIRANTE MOB LTDA', descricao: 'IDA E VOLTA DO BANCO' }),
    );
    const s = await sim(f.db, aba);
    // Nem a comparação com títulos (comTitulo, só para a simulação) casa mais: datas a 3 dias (regra nova: ±1 dia).
    expect(s.seriam).toMatchObject({ criadas: 2, duplicados: 0, recuperadas: 0 });
    const r = await real(f.db, aba);
    expect(r.criadas).toBe(2);
    expect(r.pendencias.some(p => p.tipo === 'possivel_duplicado')).toBe(false);
  });

  it('possível duplicado continua valendo contra lançamento SEM título (mesmo código, valor, data ±1, filial e histórico)', async () => {
    const f = fakeDb({ movimentos: [manual('PLAN-L56', { filial: 'Filial - Castanhal', valor: 30, data: '2026-11-29', codigo: '555', banco: 'Banco X' })], catalogos: [...PLANOS4], bancos: BANCOS });
    // Banco X: fora do caixa, não casa no (b), só no possível duplicado.
    const s = await sim(f.db, ABA4(LN({ id: '5129209', titulo: '465082', data: '30/11/2026', filial: 'Castanhal', valor: 30, codigo: '555', fornecedor: 'BORRACHARIA', descricao: 'SERVIÇO' })));
    expect(s.seriam).toMatchObject({ criadas: 0, duplicados: 1, recuperadas: 0 });
  });

  it('a 4 dias (antes casava pelos ±5 dias) não é mais possível duplicado: cria', async () => {
    const f = fakeDb({ movimentos: [manual('PLAN-L56', { filial: 'Filial - Castanhal', valor: 30, data: '2026-11-26', codigo: '555', banco: 'Banco X' })], catalogos: [...PLANOS4], bancos: BANCOS });
    const s = await sim(f.db, ABA4(LN({ id: '5129209', titulo: '465082', data: '30/11/2026', filial: 'Castanhal', valor: 30, codigo: '555', fornecedor: 'BORRACHARIA', descricao: 'SERVIÇO' })));
    expect(s.seriam).toMatchObject({ criadas: 1, duplicados: 0 });
  });

  // Novas regras do possível duplicado (c.1) e da saída sem título no caixa (b): valor, data ±1 dia, filial e histórico.
  const CLARO = { codigo: '53351', fornecedor: 'CLARO S/A (PA)' };
  const claroApp = (id: string, data: string, telefone: string, banco = 'Banco X') =>
    manual(id, { filial: 'Filial - Castanhal', valor: 30, data, codigo: CLARO.codigo, banco, item: `53351 - CLARO S/A (PA) - CLARO S/A (PA) - RECARGA P/ ICLASS (${telefone})` });
  const claroLinha = (id: string, titulo: string, data: string, telefone: string) =>
    LN({ id, titulo, data, filial: 'Castanhal', valor: 30, ...CLARO, descricao: `CLARO S/A (PA) - RECARGA P/ ICLASS (${telefone})` });

  it('recarga Claro, mesmo valor, datas a 3 dias, telefones diferentes → NÃO é duplicado, cria', async () => {
    const f = fakeDb({ movimentos: [claroApp('PLAN-claro', '2026-11-27', '91986009143')], catalogos: [...PLANOS4], bancos: BANCOS });
    const s = await sim(f.db, ABA4(claroLinha('7101', '470001', '30/11/2026', '(91) 98111-2222')));
    expect(s.seriam).toMatchObject({ criadas: 1, duplicados: 0, jaExistentes: 0 });
  });

  it('recarga Claro no mesmo dia para outro telefone → cria; para o mesmo telefone (outro formato) → possível duplicado', async () => {
    const f = fakeDb({ movimentos: [claroApp('PLAN-claro', '2026-11-30', '91986009143')], catalogos: [...PLANOS4], bancos: BANCOS });
    expect((await sim(f.db, ABA4(claroLinha('7102', '470002', '30/11/2026', '(91) 98111-2222')))).seriam).toMatchObject({ criadas: 1, duplicados: 0 });
    expect((await sim(f.db, ABA4(claroLinha('7103', '470003', '30/11/2026', '(91) 98600-9143')))).seriam).toMatchObject({ criadas: 0, duplicados: 1 });
  });

  it('almoço de R$ 30 em dias consecutivos com descrição diferente → não duplica (nem no caixa, nem como possível duplicado)', async () => {
    const almoco = (banco: string) => manual(`PLAN-almoco-${banco}`, { filial: 'Filial - Marituba', valor: 30, data: '2026-11-20', codigo: '151235', banco,
      item: '151235 - CHURRASCARIA PARAIBANA - CHURRASCARIA PARAIBANA - CUSTO REFERENTE AO ALMOÇO DO COORDENADOR MARCOS' });
    const f = fakeDb({ movimentos: [almoco('Dinheiro'), almoco('Banco X')], catalogos: [...PLANOS4], bancos: BANCOS });
    const s = await sim(f.db, ABA4(LN({ id: '7201', titulo: '470101', data: '21/11/2026', filial: 'Marituba', valor: 30, codigo: '151235', fornecedor: 'CHURRASCARIA PARAIBANA',
      descricao: 'REFEIÇÃO DA EQUIPE DE INSTALAÇÃO NA OBRA DO CONDOMÍNIO' })));
    expect(s.seriam).toMatchObject({ criadas: 1, duplicados: 0, jaExistentes: 0 });
  });

  const AGUA = '32146 - CONSTRULOK SERVICOS E LOCACOES LTDA - REFERENTE A COMPRA DE AGUA MINERAL PARA A LOJA';
  const aguaLinha = (id: string, filial = 'Dom Eliseu', data = '30/11/2026') => LN({ id, titulo: '470200', grupo: 'VE', data, filial, valor: 10, codigo: '32146',
    fornecedor: 'CONSTRULOK SERVICOS E LOCACOES LTDA', descricao: 'REFERENTE A COMPRA DE ÁGUA MINERAL PARA A LOJA.' });
  const aguaApp = (banco: string, filial = 'Filial - Dom Eliseu', data = '2026-11-30') =>
    manual(`PLAN-agua-${banco}`, { empresa: 'VE', filial, valor: 10, data, codigo: '32146', banco, item: AGUA });

  it('água Construlok R$ 10, mesmo dia, mesma descrição e filial → possível duplicado (não cria), com o motivo no detalhe', async () => {
    const f = fakeDb({ movimentos: [aguaApp('Banco X')], catalogos: [...PLANOS4], bancos: BANCOS });
    const s = await sim(f.db, ABA4(aguaLinha('7301')));
    expect(s.seriam).toMatchObject({ criadas: 0, duplicados: 1 });
    expect(s.porEmpresa?.find(e => e.empresa === 'VE')?.listaDuplicados[0]).toMatchObject({ idEncontrado: 'PLAN-agua-Banco X', motivo: 'valor, data, filial e histórico batem' });
    const r = await real(f.db, ABA4(aguaLinha('7301')));
    expect(r.criadas).toBe(0);
    expect(r.pendencias).toEqual(expect.arrayContaining([expect.objectContaining({ tipo: 'possivel_duplicado', id: '7301',
      detalhe: 'lançamento PLAN-agua-Banco X (valor, data, filial e histórico batem)' })]));
    expect(doSisgp(f.tabelas)).toHaveLength(0);
  });

  it('água Construlok no caixa Dinheiro, mesmo dia, descrição e filial → "já existe" (saída sem título)', async () => {
    const f = fakeDb({ movimentos: [aguaApp('Dinheiro')], catalogos: [...PLANOS4], bancos: BANCOS });
    const s = await sim(f.db, ABA4(aguaLinha('7302')));
    expect(s.seriam).toMatchObject({ criadas: 0, jaExistentes: 1 });
  });

  it('mesmo valor e descrição, data ±1, filial diferente → NÃO duplica (caixa e possível duplicado)', async () => {
    const f = fakeDb({ movimentos: [aguaApp('Dinheiro', 'Filial - Paragominas', '2026-11-29'), aguaApp('Banco X', 'Filial - Paragominas', '2026-11-29')], catalogos: [...PLANOS4], bancos: BANCOS });
    const s = await sim(f.db, ABA4(aguaLinha('7303')));
    expect(s.seriam).toMatchObject({ criadas: 1, duplicados: 0, jaExistentes: 0 });
  });

  it('os 6 falsos positivos de 03 e 04/12 (contra a planilha de novembro) agora são criados', async () => {
    const plan = (l: string, p: { empresa: string; filial: string; valor: number; data: string; codigo: string; item: string }) =>
      manual(`PLAN-importar_despesas_loja_nov_2026-Despesas-${l}`, { ...p, banco: 'Dinheiro' });
    const f = fakeDb({ movimentos: [
      plan('L24-6hdy1o', { empresa: 'RA', filial: 'Filial - Imperatriz', valor: 30, data: '2026-11-28', codigo: '184465', item: '184465 - BORRACHARIA RIO GRANDE - SAÍDA REF. A SERVIÇO DE PNEU - PLACA: ROC6B45 R$ 30,00 - LANÇADO POR LOJA - OBS: PAGO POR LOJA' }),
      plan('L41-bh70sy', { empresa: 'RA', filial: 'Filial - Marituba', valor: 30, data: '2026-11-30', codigo: '151235', item: '151235 - CHURRASCARIA PARAIBANA - CHURRASCARIA PARAIBANA - CUSTO REFERENTE AO ALMOÇO DO COORDENADOR MARCOS' }),
      plan('L56-1ci4xn', { empresa: 'RA', filial: 'Filial - Castanhal', valor: 30, data: '2026-11-30', codigo: '53351', item: '53351 - CLARO S/A (PA) - CLARO S/A (PA) - RECARGA P/ ICLASS (91986009143)' }),
      plan('L35-gn6dlv', { empresa: 'ATALAIA', filial: 'Filial - Salinopolis', valor: 20, data: '2026-11-30', codigo: '18406', item: '18406 - CLARO S/A - CLARO S/A - RECARGA PARA O SUPORTE - (91) 98602-1066' }),
      plan('L33-65kxw1', { empresa: 'VE', filial: 'Filial - Dom Eliseu', valor: 10, data: '2026-11-30', codigo: '32146', item: `${AGUA} VALOR: 10,00 LANÇADO POR: LOJA PAGO POR LOJA` }),
      plan('L51-cxckrh', { empresa: 'RA', filial: 'Filial - Santa Izabel', valor: 30, data: '2026-11-30', codigo: '118383', item: '118383 - CHURRASCARIA E RESTAURANTE DO JORJAO - RESTAURANTE DO JORJAO- DESPESA COM UMA REFEIÇÃO PARA COORDENADOR WENDERLEY.' }),
    ], catalogos: [...PLANOS4], bancos: BANCOS });
    // Linhas de dezembro com a mesma descrição e filial (o pior caso): só a data já as separa.
    const aba = ABA4(
      LN({ id: '5128864', titulo: '464955', data: '03/12/2026', filial: 'Imperatriz', valor: 30, codigo: '184465', fornecedor: 'BORRACHARIA RIO GRANDE', descricao: 'SAÍDA REF. A SERVIÇO DE PNEU - PLACA: ROC6B45' }),
      LN({ id: '5128879', titulo: '465028', data: '03/12/2026', filial: 'Marituba', valor: 30, codigo: '151235', fornecedor: 'CHURRASCARIA PARAIBANA', descricao: 'CUSTO REFERENTE AO ALMOÇO DO COORDENADOR MARCOS' }),
      LN({ id: '5129209', titulo: '465082', data: '03/12/2026', filial: 'Castanhal', valor: 30, codigo: '53351', fornecedor: 'CLARO S/A (PA)', descricao: 'RECARGA P/ ICLASS (91986009143)' }),
      LN({ id: '5129258', titulo: '465086', grupo: 'ATALAIA', data: '03/12/2026', filial: 'Salinopolis', valor: 20, codigo: '18406', fornecedor: 'CLARO S/A', descricao: 'RECARGA PARA O SUPORTE - (91) 98602-1066' }),
      LN({ id: '5129827', titulo: '465089', grupo: 'VE', data: '04/12/2026', filial: 'Dom Eliseu', valor: 10, codigo: '32146', fornecedor: 'CONSTRULOK SERVICOS E LOCACOES LTDA', descricao: 'REFERENTE A COMPRA DE AGUA MINERAL PARA A LOJA' }),
      LN({ id: '5131160', titulo: '465316', data: '04/12/2026', filial: 'Santa Izabel', valor: 30, codigo: '118383', fornecedor: 'CHURRASCARIA E RESTAURANTE DO JORJAO', descricao: 'DESPESA COM UMA REFEIÇÃO PARA COORDENADOR WENDERLEY.' }),
    );
    const s = await importarMes(f.db, aba, { ano: 2026, mes: 12 }, true);
    expect(s.seriam).toMatchObject({ criadas: 6, duplicados: 0, jaExistentes: 0 });
    expect(s.pendencias.filter(p => p.tipo === 'possivel_duplicado')).toEqual([]);
  });
});

describe('historicoCompativel (função pura)', () => {
  it('igual, contido ou com palavras em comum ≥ 0,7 (sem acento, caixa ou pontuação)', () => {
    expect(historicoCompativel('Compra de água mineral.', 'COMPRA DE AGUA MINERAL')).toBe(true);
    expect(historicoCompativel('RECARGA PARA O SUPORTE', '18406 - CLARO S/A - RECARGA PARA O SUPORTE')).toBe(true);
    expect(historicoCompativel('123 - SILVA - ALUGUEL NOV', '123 - SILVA - aluguel novembro')).toBe(true);   // 3 de 4 palavras = 0,75
    expect(historicoCompativel('123 - SILVA - ALUGUEL NOV', '123 - SILVA - CONDOMINIO OUTUBRO')).toBe(false);   // 2 de 4 = 0,5
    expect(historicoCompativel('ALMOÇO DO COORDENADOR MARCOS', 'REFEIÇÃO DA EQUIPE DE INSTALAÇÃO')).toBe(false);
  });
  it('telefone, placa ou número de identificação diferente nos dois → não é a mesma despesa', () => {
    expect(historicoCompativel('RECARGA P/ ICLASS (91986009143)', 'RECARGA P/ ICLASS (91) 98111-2222')).toBe(false);
    expect(historicoCompativel('RECARGA P/ ICLASS (91986009143)', 'RECARGA P/ ICLASS (91) 98600-9143')).toBe(true);
    expect(historicoCompativel('SERVIÇO DE PNEU - PLACA: ROC6B45', 'SERVIÇO DE PNEU - PLACA ROC 6B45')).toBe(true);
    expect(historicoCompativel('SERVIÇO DE PNEU - PLACA: ROC6B45', 'SERVIÇO DE PNEU - PLACA: QDX1A23')).toBe(false);
    expect(historicoCompativel('PAGAMENTO NF 12345 MATERIAL', 'PAGAMENTO NF 67890 MATERIAL')).toBe(false);
    expect(historicoCompativel('32146 - AGUA MINERAL', '32146 - AGUA MINERAL PARA A LOJA')).toBe(true);   // mesmo código nos dois
  });
  it('texto vazio em um dos lados não decide', () => {
    expect(historicoCompativel('', 'QUALQUER')).toBe(true);
    expect(historicoCompativel('QUALQUER', undefined)).toBe(true);
  });
});

// Valor gravado como texto ("603") em 87 lançamentos do caixa SISGP (03/12/2026): a gravação sempre sai com número.
describe('despesas SISGP: valor gravado sempre como número', () => {
  const tiposDoValor = (t: Record<string, any[]>) => doSisgp(t).map(m => [m.id, typeof m.dados.valor, m.dados.valor, typeof m.dados.valorOriginal]);

  it('criação no Dinheiro com valor em texto na aba ("1.234,56", "603") grava número', async () => {
    const f = fakeDb({ movimentos: [], catalogos: [...PLANOS], bancos: BANCOS });
    const r = await rodar(f.db, ABA(linha({ titulo: '951', id: '1', valor: '1.234,56' }), linha({ titulo: '952', id: '2', valor: '603' })));
    expect(r.criadas).toBe(2);
    expect(tiposDoValor(f.tabelas)).toEqual([['sisgp-ra-951', 'number', 1234.56, 'number'], ['sisgp-ra-952', 'number', 603, 'number']]);
    expect(doSisgp(f.tabelas).every(m => m.dados.banco === 'Dinheiro' && m.dados.conciliadoPor === 'SISGP' && m.dados.origem === 'sisgp')).toBe(true);
  });

  it('regravar um lançamento que já está com valor em texto (troca de plano) corrige para número', async () => {
    const f = fakeDb({
      movimentos: [{ id: 'sisgp-ra-953', updated_at: 'v1', dados: { id: 'sisgp-ra-953', classificacao: 'DESPESAS', planoContas: 'Aluguel', item: '953 - JOSE', valor: '603', valorOriginal: '1.234,56',
        empresaNome: 'RA', banco: 'Dinheiro', status: 'conciliado', conciliadoPor: 'SISGP', origem: 'sisgp', dataPagamento: '2026-11-05', sisgp: { chaveEscolha: '953|JOSE' } } }],
      catalogos: [...PLANOS], bancos: BANCOS,
    });
    expect(await trocarPlanoDespesaSisgp(f.db, { id: 'sisgp-ra-953', versao: 'v1', plano: PLANOS[0]!.dados.nome, agora: AGORA })).toBe('ok');
    const d = f.tabelas.movimentos[0].dados;
    expect(d.valor).toBe(603);
    expect(d.valorOriginal).toBe(1234.56);
  });
});
