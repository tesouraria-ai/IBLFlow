import { describe, it, expect, vi } from 'vitest';

// Dados sintéticos. Banco falso: paginação, filtros usados pela cobrança (eq, not is null, in, or gte) e escrita.

import { calcularPendencias } from '@/lib/cobranca-baixas';
import { corrigirPlanoNoAppCobranca, registrarDecisaoPlanoCobranca, carregarDecisoesPlano, atualizarPendenciasCobranca, atribuirPendenciaCobranca, carregarCadastroCompleto, executarAtualizacaoCobranca, gravarCadastroCobranca, gravarLiberacaoCobranca, leituraIxcValida, leituraSisgpValida, type LeituraSistema } from '@/lib/cobranca-baixas-run';
import { tratarCobrancaBaixasAgendada } from '@/lib/cobranca-baixas-endpoint';
import { HEADER_TOKEN_EXPORTACAO, SEGREDO_EXPORTACAO } from '@/lib/exportacao-sheets-endpoint';
import { CONFIG_PADRAO } from '@/lib/exportacao-sheets';

type Linha = { id: number | string; dados: any; tipo?: string };
type Filtro = (r: Linha) => boolean;

const valorDe = (r: Linha, col: string): unknown => {
  if (col === 'id') return r.id;
  if (col === 'updated_at') return (r as any).updated_at;
  const caminho = col.replace(/^dados->>?/, '').replace('->>', '->').split('->');
  return caminho.reduce<any>((o, k) => (o == null ? undefined : o[k]), r.dados);
};

// Ids de catalogos são UUID no banco real: o fake usa UUID para pegar conversões para número.
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function bancoFalso(inicial: { movimentos?: Linha[]; catalogos?: { tipo: string; dados: any }[] }, falhas: { insert?: string; update?: string } = {}) {
  const tabelas: Record<string, Linha[]> = {
    movimentos: (inicial.movimentos ?? []).map(m => ({ id: m.id, dados: m.dados })),
    catalogos: (inicial.catalogos ?? []).map((c, i) => ({ id: uuid(i + 1), tipo: c.tipo, dados: c.dados })),
  };
  const gravacoes: { inserts: number; updates: number; lidos: number; apagados?: number } = { inserts: 0, updates: 0, lidos: 0 };
  let proximo = 5000;
  const db: any = {
    tabelas, gravacoes,
    from(t: string) {
      const st: { op: 'select' | 'insert' | 'update' | 'delete'; filtros: Filtro[]; dados: any; faixa?: [number, number] } = { op: 'select', filtros: [], dados: null };
      const run = () => {
        const linhas = tabelas[t] ?? [];
        if (st.op === 'insert') {
          const lista = Array.isArray(st.dados) ? st.dados : [st.dados];
          if (falhas.insert && t === 'catalogos') return { data: null, error: { code: falhas.insert, message: 'valor bruto do banco: segredo-123' } };
          for (const v of lista) { linhas.push({ id: uuid(proximo++), tipo: v.tipo, dados: v.dados }); gravacoes.inserts++; }
          return { data: null, error: null };
        }
        if (st.op === 'delete') {
          const apagar = linhas.filter(r => st.filtros.every(f => f(r)));
          for (const r of apagar) linhas.splice(linhas.indexOf(r), 1);
          gravacoes.apagados = (gravacoes.apagados ?? 0) + apagar.length;
          return { data: null, error: null };
        }
        if (st.op === 'update') {
          if (falhas.update) return { data: null, error: { code: falhas.update, message: 'valor bruto do banco: segredo-123' } };
          const alvo = linhas.filter(r => st.filtros.every(f => f(r)));
          for (const r of alvo) { r.dados = st.dados.dados; gravacoes.updates++; }
          return { data: alvo, error: null };
        }
        let rows = linhas.filter(r => st.filtros.every(f => f(r)));
        gravacoes.lidos += rows.length;
        if (st.faixa) rows = rows.slice(st.faixa[0], st.faixa[1] + 1);
        return { data: rows.map(r => ({ id: r.id, dados: r.dados, ...((r as any).updated_at !== undefined ? { updated_at: (r as any).updated_at } : {}) })), error: null };
      };
      const cadeia: any = {
        select() { return cadeia; },
        eq(c: string, v: unknown) {
          st.filtros.push(r => (c === 'tipo' ? r.tipo === v : c === 'id' ? String(r.id) === String(v) : valorDe(r, c) === v));
          return cadeia;
        },
        not(c: string) { st.filtros.push(r => valorDe(r, c) != null); return cadeia; },
        in(c: string, lista: unknown[]) { st.filtros.push(r => lista.map(String).includes(String(valorDe(r, c)))); return cadeia; },
        or(texto: string) {
          const condicoes = texto.split(',').map(p => { const [c, v] = p.split('.gte.'); return { c: c!, v: v! }; });
          st.filtros.push(r => condicoes.some(({ c, v }) => { const x = valorDe(r, c); return x != null && String(x) >= v; }));
          return cadeia;
        },
        order() { return cadeia; }, limit() { return cadeia; },
        range(de: number, ate: number) { st.faixa = [de, ate]; return cadeia; },
        insert(v: any) { st.op = 'insert'; st.dados = v; return cadeia; },
        update(d: any) { st.op = 'update'; st.dados = d; return cadeia; },
        delete() { st.op = 'delete'; return cadeia; },
        then(ok: any, err: any) { return Promise.resolve(run()).then(ok, err); },
      };
      return cadeia;
    },
  };
  return db;
}

const AGORA = new Date('2026-11-28T15:00:00Z');
const LEITURA_OK: LeituraSistema = { sistema: 'SISGP', valida: true, ultima: AGORA.toISOString(), motivo: '' };
const IXC_OK: LeituraSistema = { sistema: 'IXC', valida: true, ultima: AGORA.toISOString(), motivo: '' };

/** Histórico das leituras: SISGP ligada ok e IXC completa ok (ou velhas, para testar a suspensão). */
const historico = (velha = false) => {
  const em = velha ? '2026-11-20T10:00:00Z' : '2026-11-28T12:00:00Z';
  return [
    { tipo: 'programacao_sisgp_execucao', dados: { modo: 'ligada', status: 'ok', em } },
    { tipo: 'ixc_sync_execucao', dados: { acesso: 'ibl', modo: 'completa', status: 'ok', inicio: em, fim: em } },
  ];
};

const sisgp = (numero: string, s: Record<string, unknown> = {}, d: Record<string, unknown> = {}) => ({
  id: `sisgp-alfa-${numero}`, dados: {
    empresaNome: 'ALFA', filial: 'Filial - X', classificacao: 'DESPESAS', planoContas: 'Fornecedores', item: `Fornecedor ${numero}`,
    valor: 150, dataVencimento: '2026-11-10', dataPagamento: '', status: 'pendente',
    sisgp: { numeroTitulo: numero, naturezaOriginal: 'PUBLICIDADE E PROPAGANDA', situacaoOrigem: 'PENDENTE', ...s }, ...d,
  },
});
const pago = (numero: string, s: Record<string, unknown> = {}, d: Record<string, unknown> = {}) => sisgp(numero,
  { situacaoOrigem: 'PAGO', baixaOrigem: { valor: 150, data: '2026-11-20', usuario: 'TESOURARIA' }, ...s },
  { dataPagamento: '2026-11-20', status: 'conciliado', conciliadoCom: 'extrato-1', ...d });

const rodar = (db: any, extra: Record<string, unknown> = {}) => atualizarPendenciasCobranca({ db, agora: AGORA, ...extra });
const pendencias = (db: any) => db.tabelas.catalogos.filter((r: any) => r.tipo === 'cobranca_pendencia').map((r: any) => r.dados);
const abertas = (db: any) => pendencias(db).filter((r: any) => !r.fechadaEm);

describe('leitura válida (define se os tipos de origem valem)', () => {
  it('SISGP: sem leitura ligada, ou só simulação, não é válida; ligada ok dentro de 36 h vale', () => {
    expect(leituraSisgpValida([], AGORA).valida).toBe(false);
    expect(leituraSisgpValida([{ modo: 'simulacao', status: 'simulacao', em: AGORA.toISOString() }], AGORA).valida).toBe(false);
    expect(leituraSisgpValida([{ modo: 'ligada', status: 'parcial', em: new Date(AGORA.getTime() - 10 * 3600_000).toISOString() }], AGORA).valida).toBe(true);
    expect(leituraSisgpValida([{ modo: 'ligada', status: 'ok', em: new Date(AGORA.getTime() - 40 * 3600_000).toISOString() }], AGORA).valida).toBe(false);
  });

  it('IXC: só sincronização completa com status ok; acesso sem histórico não suspende', () => {
    const base = { inicio: '', fim: AGORA.toISOString(), status: 'ok' as const, criados: 0, atualizados: 0, pagos: 0, cancelados: 0, pendencias: 0, conflitos: 0, informativas: 0, erro: null, periodo: null, lidos: 0 };
    expect(leituraIxcValida([{ ...base, acesso: 'ibl' as const, modo: 'mes' as const }], AGORA).valida).toBe(false);
    expect(leituraIxcValida([{ ...base, acesso: 'ibl' as const, modo: 'completa' as const }], AGORA).valida).toBe(true);
  });
});

describe('falta corrigir: plano, valor e data (depois do de-para)', () => {
  it('plano da natureza SISGP: o de-para padrão converte a natureza antes de comparar', async () => {
    // "PUBLICIDADE E PROPAGANDA" → "Publicidade e Propaganda (Marketing)": diferente de "Fornecedores" → corrige
    const db = bancoFalso({ movimentos: [pago('200')], catalogos: historico() });
    await rodar(db);
    expect(abertas(db).map((r: any) => r.pendencia.tipo)).toEqual(['falta_corrigir']);
  });

  it('natureza sem de-para: não gera pendência de plano (nunca compara o nome cru)', async () => {
    const db = bancoFalso({ movimentos: [pago('201', { naturezaOriginal: 'NATUREZA SEM DE-PARA' })], catalogos: historico() });
    await rodar(db);
    expect(abertas(db)).toEqual([]);
  });

  it('plano marcado "a conferir" no app: não entra na comparação de plano', async () => {
    const db = bancoFalso({ movimentos: [pago('202', { planoConferir: true })], catalogos: historico() });
    await rodar(db);
    expect(abertas(db)).toEqual([]);
  });

  it('IXC: plano convertido pelo de-para (ixc.plano → planoContas); sem de-para ou "pelaDescricao": nada', async () => {
    const ixc = (id: string, plano: string | undefined, planoContas: string) => ({
      id, dados: { empresaNome: 'ALFA', filial: 'Filial - X', classificacao: 'DESPESAS', planoContas, item: 'Fornecedor IXC', valor: 90,
        dataVencimento: '2026-11-10', dataPagamento: '2026-11-20', status: 'conciliado', conciliadoCom: 'extrato-2',
        ixc: { acesso: 'ibl', documento: id, situacao: 'F', ...(plano ? { plano } : {}), baixaOrigem: { valor: 90, data: '2026-11-20' } } },
    });
    const catalogos = [...historico(), { tipo: 'de_para_plano_ixc', dados: { acesso: 'ibl', planoIxc: '12', planoContas: 'Serviços', classificacao: 'DESPESAS' } },
      { tipo: 'de_para_plano_ixc', dados: { acesso: 'ibl', planoIxc: '13', pelaDescricao: true } }];
    const db = bancoFalso({ movimentos: [ixc('ixc-ibl-1-1-1', '12', 'Outro'), ixc('ixc-ibl-1-1-2', '13', 'Outro'), ixc('ixc-ibl-1-1-3', '99', 'Outro'), ixc('ixc-ibl-1-1-4', undefined, 'Outro')], catalogos });
    await rodar(db);
    const tipos = abertas(db).map((r: any) => `${r.pendencia.evidenciaId}:${r.pendencia.tipo}`);
    expect(tipos).toEqual(['ixc-ibl-1-1-1:falta_corrigir']);
  });

  it('valor: tolerância de R$ 0,01 (diferença de 0,004 não gera; de 0,50 gera)', async () => {
    const naTolerancia = bancoFalso({ movimentos: [pago('210', { naturezaOriginal: 'NATUREZA SEM DE-PARA', baixaOrigem: { valor: 150.004, data: '2026-11-20', usuario: 'TESOURARIA' } })], catalogos: historico() });
    await rodar(naTolerancia);
    expect(abertas(naTolerancia)).toEqual([]);
    const fora = bancoFalso({ movimentos: [pago('211', { naturezaOriginal: 'NATUREZA SEM DE-PARA', baixaOrigem: { valor: 150.5, data: '2026-11-20', usuario: 'TESOURARIA' } })], catalogos: historico() });
    await rodar(fora);
    expect(abertas(fora).map((r: any) => r.pendencia.tipo)).toEqual(['falta_corrigir']);
  });

  it('data: diferença de 1 dia não gera; de 2 dias gera', async () => {
    const um = bancoFalso({ movimentos: [pago('220', { naturezaOriginal: 'NATUREZA SEM DE-PARA' }, { dataPagamento: '2026-11-21' })], catalogos: historico() });
    await rodar(um);
    expect(abertas(um)).toEqual([]);
    const dois = bancoFalso({ movimentos: [pago('221', { naturezaOriginal: 'NATUREZA SEM DE-PARA' }, { dataPagamento: '2026-11-22' })], catalogos: historico() });
    await rodar(dois);
    expect(abertas(dois).map((r: any) => r.pendencia.tipo)).toEqual(['falta_corrigir']);
  });
});

describe('leitura, suspensão e fechamento', () => {
  it('títulos SISGP com leitura desatualizada não geram tipos de origem (nem "falta baixar")', async () => {
    const db = bancoFalso({ movimentos: [sisgp('300', {}, { dataPagamento: '2026-11-20', status: 'conciliado', conciliadoCom: 'x' })], catalogos: historico(true) });
    await rodar(db);
    expect(abertas(db)).toEqual([]);
  });

  it('com leitura válida: falta baixar aparece; ao virar PAGO na origem, fecha com data de resolução', async () => {
    const db = bancoFalso({ movimentos: [sisgp('301', { naturezaOriginal: 'NATUREZA SEM DE-PARA' }, { dataPagamento: '2026-11-20', status: 'conciliado', conciliadoCom: 'x' })], catalogos: historico() });
    const r1 = await rodar(db);
    expect(r1.novas).toBe(1);
    expect(abertas(db).map((r: any) => r.pendencia.tipo)).toEqual(['falta_baixar']);
    db.tabelas.movimentos[0].dados.sisgp.situacaoOrigem = 'PAGO';
    db.tabelas.movimentos[0].dados.sisgp.baixaOrigem = { valor: 150, data: '2026-11-20', usuario: 'TESOURARIA' };
    const depois = new Date('2026-11-29T15:00:00Z');
    const r2 = await atualizarPendenciasCobranca({ db, agora: depois });
    expect(r2.fechadas).toBe(1);
    expect(abertas(db)).toEqual([]);
    expect(pendencias(db)[0].fechadaEm).toBe(depois.toISOString());
  });

  it('pendência aberta de sistema suspenso é mantida (não fecha por falta de leitura)', async () => {
    const db = bancoFalso({ movimentos: [sisgp('302', {}, { dataPagamento: '2026-11-20', status: 'conciliado', conciliadoCom: 'x' })], catalogos: historico() });
    await rodar(db);
    db.tabelas.catalogos = db.tabelas.catalogos.map((c: any) => (c.tipo === 'programacao_sisgp_execucao' ? { ...c, dados: { modo: 'ligada', status: 'ok', em: '2026-11-20T10:00:00Z' } } : c));
    const r = await rodar(db);
    expect(r.fechadas).toBe(0);
    expect(r.mantidasPorSuspensao).toBe(1);
    expect(abertas(db)).toHaveLength(1);
  });

  it('idempotente: rodar de novo sem mudança não grava nada', async () => {
    const db = bancoFalso({ movimentos: [sisgp('303', {}, { dataPagamento: '2026-11-20', status: 'conciliado', conciliadoCom: 'x' })], catalogos: historico() });
    await rodar(db);
    const antes = db.gravacoes.inserts + db.gravacoes.updates;
    const r = await rodar(db);
    expect(r.novas).toBe(0);
    expect(db.gravacoes.inserts + db.gravacoes.updates).toBe(antes);
  });
});

describe('carga seletiva (só o necessário)', () => {
  it('carrega títulos com situação gravada, movimentos recentes e pendências abertas; o resto não', async () => {
    const movimentos = [
      sisgp('400', {}, { dataPagamento: '2026-05-12', status: 'conciliado', conciliadoCom: 'x' }),           // situação gravada (antiga): entra
      sisgp('401', { situacaoOrigem: undefined }, { dataPagamento: '2026-11-20', status: 'conciliado', conciliadoCom: 'x' }), // recente: entra
      { id: 'sisgp-alfa-402', dados: { empresaNome: 'ALFA', classificacao: 'DESPESAS', planoContas: 'X', valor: 10, dataVencimento: '2026-05-01', dataPagamento: '2026-05-12', status: 'conciliado', sisgp: { numeroTitulo: '402' } } }, // antigo e sem situação: fora
    ];
    const db = bancoFalso({ movimentos, catalogos: historico() });
    const r = await rodar(db);
    expect(r.lidos).toBe(2);
  });
});

describe('execução agendada: registro com tempos e sem títulos', () => {
  it('grava uma execução com a medição de cada etapa e nenhum nome de fornecedor', async () => {
    const db = bancoFalso({ movimentos: [sisgp('500', {}, { dataPagamento: '2026-11-20', status: 'conciliado', conciliadoCom: 'x', item: 'FORNECEDOR SECRETO' })], catalogos: historico() });
    const r: any = await executarAtualizacaoCobranca({ db, agora: AGORA });
    expect(r.status).toBe('ok');
    for (const k of ['leituras', 'carregar', 'planejar', 'gravar', 'total']) expect(typeof r.tempos[k]).toBe('number');
    const exec = db.tabelas.catalogos.find((c: any) => c.tipo === 'cobranca_execucao');
    expect(exec).toBeDefined();
    expect(JSON.stringify(exec.dados)).not.toContain('FORNECEDOR SECRETO');
  });
});

describe('endpoint agendado da cobrança', () => {
  const env = { [SEGREDO_EXPORTACAO]: 'segredo-agenda' };
  const dbConfig = (ativo: boolean) => ({ from: () => {
    const q: any = {};
    for (const m of ['select', 'eq', 'limit', 'order']) q[m] = () => q;
    q.then = (ok: any, ko: any) => Promise.resolve({ data: [{ dados: { ...CONFIG_PADRAO, ativo } }], error: null }).then(ok, ko);
    return q;
  } });
  const req = (token: string | null) => new Request('https://app.exemplo/api/sheets/cobranca-baixas-agendado', { method: 'POST', headers: token === null ? {} : { [HEADER_TOKEN_EXPORTACAO]: token } });
  const DENTRO = new Date('2026-11-25T15:00:00Z');
  const FORA = new Date('2026-11-26T03:00:00Z');

  it('token inválido: 401; exportação desligada ou fora da janela: não recalcula', async () => {
    expect((await tratarCobrancaBaixasAgendada(req('errado'), { env, db: dbConfig(true), agora: () => DENTRO })).status).toBe(401);
    expect(await (await tratarCobrancaBaixasAgendada(req('segredo-agenda'), { env, db: dbConfig(false), agora: () => DENTRO })).json()).toEqual({ status: 'desligada' });
    expect(await (await tratarCobrancaBaixasAgendada(req('segredo-agenda'), { env, db: dbConfig(true), agora: () => FORA })).json()).toEqual({ status: 'fora_da_janela' });
  });
});

describe('cadastro: analistas, atribuição por tabela e atribuição manual', () => {
  const analistas = { tipo: 'cobranca_analista', dados: { usuario: 'u-ana', nome: 'Ana', nomes: ['ANA SILVA'] } };
  const atribuicao = { tipo: 'cobranca_atribuicao', dados: { usuario: 'u-ana', empresas: ['ALFA'] } };

  it('a tabela de atribuição põe o responsável da pendência (sem conciliadoPor)', async () => {
    const db = bancoFalso({ movimentos: [sisgp('600', {}, { dataPagamento: '2026-11-20', status: 'conciliado', conciliadoCom: 'x' })], catalogos: [...historico(), analistas, atribuicao] });
    await rodar(db);
    expect(abertas(db)[0].pendencia.responsavel).toEqual({ usuario: 'u-ana', fonte: 'tabela' });
  });

  it('atribuição manual vence a tabela, é mostrada na hora e sobrevive ao recálculo', async () => {
    const db = bancoFalso({ movimentos: [sisgp('601', {}, { dataPagamento: '2026-11-20', status: 'conciliado', conciliadoCom: 'x' })], catalogos: [...historico(), analistas, atribuicao,
      { tipo: 'cobranca_analista', dados: { usuario: 'u-bia', nomes: ['BIA'] } }] });
    await rodar(db);
    const chave = abertas(db)[0].pendencia.chave;
    await atribuirPendenciaCobranca(db, chave, 'u-bia');
    expect(abertas(db)[0].pendencia.responsavel).toEqual({ usuario: 'u-bia', fonte: 'manual' });
    await rodar(db);
    expect(abertas(db)[0].pendencia.responsavel).toEqual({ usuario: 'u-bia', fonte: 'manual' });
    await atribuirPendenciaCobranca(db, chave, null);
    await rodar(db);
    expect(abertas(db)[0].pendencia.responsavel).toEqual({ usuario: 'u-ana', fonte: 'tabela' });
  });

  it('cadastro inválido não grava nada (nenhuma linha escrita, nenhuma apagada)', async () => {
    const db = bancoFalso({ catalogos: [analistas] });
    const antes = db.tabelas.catalogos.length;
    await expect(gravarCadastroCobranca(db, { analistas: [{ usuario: 'u-ana', nomes: ['ANA SILVA'] }, { usuario: 'u-x', nomes: ['ana silva'] }], atribuicoes: [], feriados: [] })).rejects.toThrow();
    expect(db.tabelas.catalogos.length).toBe(antes);
    expect(db.gravacoes.apagados ?? 0).toBe(0);
  });

  it('cadastro válido substitui o anterior e volta com a liberação', async () => {
    const db = bancoFalso({ catalogos: [analistas] });
    await gravarCadastroCobranca(db, { analistas: [{ usuario: 'u-bia', nome: 'Bia', nomes: ['BIA'] }], atribuicoes: [{ usuario: 'u-bia', empresas: ['ALFA'], sistema: 'IXC' }], feriados: ['2026-12-25', '2026-12-25'], liberadaParaAnalistas: true });
    const cad = await carregarCadastroCompleto(db);
    expect(cad.analistas).toEqual([{ usuario: 'u-bia', nome: 'Bia', nomes: ['BIA'] }]);
    expect(cad.atribuicoes).toEqual([{ usuario: 'u-bia', empresas: ['ALFA'], sistema: 'IXC' }]);
    expect(cad.feriados).toEqual(['2026-12-25']);
    expect(cad.liberadaParaAnalistas).toBe(true);
  });
});

describe('liberação para analistas (desligada por padrão)', () => {
  it('sem configuração gravada, a liberação está desligada; ligar e desligar grava e volta', async () => {
    const db = bancoFalso({ catalogos: [] });
    expect((await carregarCadastroCompleto(db)).liberadaParaAnalistas).toBe(false);
    await gravarLiberacaoCobranca(db, true);
    expect((await carregarCadastroCompleto(db)).liberadaParaAnalistas).toBe(true);
    await gravarLiberacaoCobranca(db, false);
    expect((await carregarCadastroCompleto(db)).liberadaParaAnalistas).toBe(false);
  });

  it('gravar o cadastro não mexe na liberação (quando não é informada)', async () => {
    const db = bancoFalso({ catalogos: [] });
    await gravarLiberacaoCobranca(db, true);
    await gravarCadastroCobranca(db, { analistas: [], atribuicoes: [], feriados: ['2026-12-25'] });
    expect((await carregarCadastroCompleto(db)).liberadaParaAnalistas).toBe(true);
  });
});

describe('rodada: várias empresas, itens malformados com aviso e erro com etapa', () => {
  const empresas = (...nomes: string[]) => nomes.map(nome => ({ tipo: 'empresas', dados: { nome, cnpj: '' } }));
  const analistaAna = { tipo: 'cobranca_analista', dados: { usuario: 'u-ana', nomes: ['ANA SILVA'] } };
  // Título pago no app com o SISGP ainda PENDENTE: gera "falta baixar" para o analista da empresa.
  const titulo = (numero: string, empresa: string) => sisgp(numero, { naturezaOriginal: 'NATUREZA SEM DE-PARA' }, { empresaNome: empresa, dataPagamento: '2026-11-20', status: 'conciliado', conciliadoCom: 'x' });

  it('atribuição com várias empresas casa cada uma; empresa sem atribuição fica sem responsável', async () => {
    const db = bancoFalso({ movimentos: [titulo('800', 'ALFA'), titulo('801', 'BETA'), titulo('802', 'GAMA')],
      catalogos: [...historico(), analistaAna, { tipo: 'cobranca_atribuicao', dados: { usuario: 'u-ana', empresas: ['ALFA', 'BETA'] } }, ...empresas('ALFA', 'BETA', 'GAMA')] });
    const r = await atualizarPendenciasCobranca({ db, agora: AGORA });
    const resp = Object.fromEntries(abertas(db).map((x: any) => [x.pendencia.empresa, x.pendencia.responsavel.usuario]));
    expect(resp).toEqual({ ALFA: 'u-ana', BETA: 'u-ana', GAMA: undefined });
    expect(r.avisos).toEqual([]);
  });

  it('atribuição antiga com texto "LA, ALFA," casa pelo alias e pela empresa', async () => {
    const db = bancoFalso({ movimentos: [titulo('810', 'ALFA')],
      catalogos: [...historico(), analistaAna, { tipo: 'cobranca_atribuicao', dados: { usuario: 'u-ana', empresa: 'LA, ALFA,' } }, ...empresas('LA TELECOM', 'ALFA')] });
    const r = await atualizarPendenciasCobranca({ db, agora: AGORA });
    expect(abertas(db)[0].pendencia.responsavel.usuario).toBe('u-ana');
    expect(r.avisos.join(' ')).not.toMatch(/não está cadastrada/);
  });

  it('empresa desconhecida na atribuição gera aviso e a rodada termina sem erro', async () => {
    const db = bancoFalso({ movimentos: [titulo('820', 'ALFA')],
      catalogos: [...historico(), analistaAna, { tipo: 'cobranca_atribuicao', dados: { usuario: 'u-ana', empresas: ['ZETA'] } }, ...empresas('ALFA')] });
    const dados: any = await executarAtualizacaoCobranca({ db, agora: AGORA });
    expect(dados.status).toBe('ok');
    expect(dados.avisos.join(' ')).toMatch(/Empresa "ZETA" não está cadastrada/);
  });

  it('item malformado (analista, atribuição, registro, lançamento) é pulado com aviso; o resto segue', async () => {
    const db = bancoFalso({ movimentos: [titulo('830', 'ALFA')],
      catalogos: [...historico(), analistaAna,
        { tipo: 'cobranca_analista', dados: { usuario: 'u-x' } },                         // sem nomes
        { tipo: 'cobranca_atribuicao', dados: { usuario: 'u-ana', empresas: [] } },       // sem empresa
        { tipo: 'cobranca_atribuicao', dados: { usuario: 'u-ana', empresas: ['ALFA'], sistema: 'XYZ' } }, // sistema inválido
        { tipo: 'cobranca_pendencia', dados: { foo: 1 } },                              // registro sem pendência
        ...empresas('ALFA')] });
    const dados: any = await executarAtualizacaoCobranca({ db, agora: AGORA });
    expect(dados.status).toBe('ok');
    expect(dados.avisos.length).toBeGreaterThanOrEqual(4);
    expect(dados.avisos.join(' ')).toMatch(/Analista ignorado/);
    expect(dados.avisos.join(' ')).toMatch(/sem empresa/);
    expect(dados.avisos.join(' ')).toMatch(/sistema inválido/);
    expect(dados.avisos.join(' ')).toMatch(/Registro de pendência .* ignorado/);
    expect(abertas(db).filter((x: any) => x.pendencia)).toHaveLength(1);   // o título válido segue sendo cobrado
  });

  it('lançamento que não pode ser calculado é pulado com aviso (sem derrubar a rodada)', () => {
    const avisos: string[] = [];
    const ok = { id: 'sisgp-alfa-1', empresa: 'ALFA', filial: '', titulo: '1', fornecedor: '', descricao: '', valor: 10, classificacao: 'DESPESAS', plano: '', banco: '', status: 'conciliado', dataVencimento: '2026-11-10', dataPagamento: '2026-11-20', situacaoOrigem: 'PENDENTE' } as any;
    const pendencias = calcularPendencias({ lancamentos: [null as any, ok], hoje: '2026-11-28', analistas: [], atribuicoes: [], avisos });
    expect(pendencias.map(p => p.tipo)).toEqual(['falta_baixar']);
    expect(avisos.join(' ')).toMatch(/Lançamento \? ignorado/);
  });

  it('falha real de gravação vai para o histórico com a etapa, código e mensagem segura (sem o texto do banco)', async () => {
    const db = bancoFalso({ movimentos: [titulo('840', 'ALFA')], catalogos: [...historico(), analistaAna, ...empresas('ALFA')] }, { update: '22P02' });
    const primeira: any = await executarAtualizacaoCobranca({ db, agora: AGORA });
    expect(primeira.status).toBe('ok');                       // primeira rodada só insere
    db.tabelas.movimentos[0].dados.sisgp.situacaoOrigem = 'PAGO';   // fecha a pendência: precisa de atualização
    db.tabelas.movimentos[0].dados.sisgp.baixaOrigem = { valor: 150, data: '2026-11-20', usuario: 'TESOURARIA' };
    const segunda: any = await executarAtualizacaoCobranca({ db, agora: AGORA });
    expect(segunda.status).toBe('erro');
    expect(segunda.etapa).toBe('gravar');
    expect(segunda.codigo).toBe('22P02');
    expect(segunda.erroSeguro).toBe('Falha ao gravar as pendências no banco.');
    const gravado = db.tabelas.catalogos.filter((c: any) => c.tipo === 'cobranca_execucao').pop();
    expect(gravado.dados.status).toBe('erro');
    expect(gravado.dados.etapa).toBe('gravar');
    expect(JSON.stringify(gravado.dados)).not.toContain('segredo-123');
    expect(gravado.dados.tempos.gravar).toBeGreaterThanOrEqual(0);
  });

  it('ids de catálogo (UUID) funcionam na atualização: a pendência fecha quando a origem muda', async () => {
    const db = bancoFalso({ movimentos: [titulo('850', 'ALFA')], catalogos: [...historico(), analistaAna, ...empresas('ALFA')] });
    await executarAtualizacaoCobranca({ db, agora: AGORA });
    db.tabelas.movimentos[0].dados.sisgp.situacaoOrigem = 'PAGO';
    db.tabelas.movimentos[0].dados.sisgp.baixaOrigem = { valor: 150, data: '2026-11-20', usuario: 'TESOURARIA' };
    const dados: any = await executarAtualizacaoCobranca({ db, agora: AGORA });
    expect(dados.status).toBe('ok');
    expect(dados.fechadas).toBe(1);
    expect(abertas(db)).toEqual([]);
  });
});

describe('plano: "O sistema está certo — corrigir no app" troca o plano e fecha; "O app está certo" fica registrado', () => {
  const pendenciaPlano = (id: string) => ({ tipo: 'cobranca_pendencia', dados: { chave: `falta_corrigir|SISGP|${id}`, abertaEm: '2026-11-20T10:00:00Z', pendencia: {
    chave: `falta_corrigir|SISGP|${id}`, tipo: 'falta_corrigir', sistema: 'SISGP', empresa: 'ALFA', filial: '', titulo: '900', fornecedor: 'F', valor: 150,
    dataFato: '2026-11-20', diasAtraso: 8, responsavel: { usuario: 'u-ana', fonte: 'tabela' }, evidenciaId: id,
    motivos: [{ campo: 'plano', texto: 'No SISGP: PUBLICIDADE E PROPAGANDA (plano Publicidade e Propaganda (Marketing)) · No app: Fornecedores', planoSistema: 'Publicidade e Propaganda (Marketing)', planoApp: 'Fornecedores' }] } } });

  it('corrigir no app troca o plano do lançamento pelo do sistema, fecha a pendência e registra quem decidiu', async () => {
    const db = bancoFalso({ movimentos: [{ id: 'sisgp-alfa-900', dados: { empresaNome: 'ALFA', planoContas: 'Fornecedores', item: 'F', valor: 150 } }], catalogos: [pendenciaPlano('sisgp-alfa-900')] });
    db.tabelas.movimentos[0].updated_at = 'v1';
    const r = await corrigirPlanoNoAppCobranca(db, 'falta_corrigir|SISGP|sisgp-alfa-900', 'u-gestor', new Date('2026-11-30T12:00:00Z'));
    expect(r.planoNovo).toBe('Publicidade e Propaganda (Marketing)');
    expect(db.tabelas.movimentos[0].dados.planoContas).toBe('Publicidade e Propaganda (Marketing)');
    const reg = db.tabelas.catalogos.find((c: any) => c.tipo === 'cobranca_pendencia').dados;
    expect(reg.fechadaEm).toBe('2026-11-30T12:00:00.000Z');
    expect(reg.motivoFechamento).toBe('corrigido no app por u-gestor');
    const dec = db.tabelas.catalogos.find((c: any) => c.tipo === 'cobranca_decisao_plano');
    expect(dec.dados).toMatchObject({ evidenciaId: 'sisgp-alfa-900', decisao: 'sistema_certo', planoApp: 'Fornecedores', usuario: 'u-gestor' });
  });

  it('"O app está certo" grava a decisão (quem e quando); a pendência segue aberta com a marca', async () => {
    const db = bancoFalso({ movimentos: [], catalogos: [pendenciaPlano('sisgp-alfa-901')] });
    await registrarDecisaoPlanoCobranca(db, 'falta_corrigir|SISGP|sisgp-alfa-901', 'u-gestor', new Date('2026-11-30T12:00:00Z'));
    const decisoes = await carregarDecisoesPlano(db);
    expect(decisoes['sisgp-alfa-901']).toMatchObject({ usuario: 'u-gestor', planoApp: 'Fornecedores', planoSistema: 'Publicidade e Propaganda (Marketing)' });
    // uma decisão nova substitui a anterior
    await registrarDecisaoPlanoCobranca(db, 'falta_corrigir|SISGP|sisgp-alfa-901', 'u-outro', new Date('2026-12-01T12:00:00Z'));
    expect(db.tabelas.catalogos.filter((c: any) => c.tipo === 'cobranca_decisao_plano')).toHaveLength(1);
    expect((await carregarDecisoesPlano(db))['sisgp-alfa-901'].usuario).toBe('u-outro');
  });

  it('pendência sem motivo de plano não é corrigida no app (nada gravado)', async () => {
    const semPlano = { tipo: 'cobranca_pendencia', dados: { chave: 'falta_corrigir|SISGP|x', abertaEm: '2026-11-20', pendencia: { chave: 'falta_corrigir|SISGP|x', tipo: 'falta_corrigir', sistema: 'SISGP', evidenciaId: 'x', motivos: [{ campo: 'valor', texto: 'Baixado no sistema: R$ 1,00 · Pago no app: R$ 2,00' }] } } };
    const db = bancoFalso({ movimentos: [], catalogos: [semPlano] });
    await expect(corrigirPlanoNoAppCobranca(db, 'falta_corrigir|SISGP|x', 'u', new Date())).rejects.toThrow('Pendência de plano não encontrada');
  });
});
