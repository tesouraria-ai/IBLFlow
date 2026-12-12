import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  executarCopiarLote, executarResumo, lerConfigMigracao, tabelaPermitida, urlExport, validarLote, TABELAS_MIGRACAO,
  LIMITE_LOTE, LIMITE_MAXIMO_ORIGEM, CABECALHO_TOKEN, type ConfigMigracao, type DepsMigracao, type TabelaMigracao,
} from '@/lib/migracao-dados';

const TOKEN = 'segredo-teste-123';
const ORIGEM = 'https://conciliaflow.exemplo.app';
const config: ConfigMigracao = { ativa: true, token: TOKEN, origemUrl: ORIGEM };
const admin = { supabase: { rpc: async () => ({ data: true, error: null }) }, userId: 'adm-1' };
const naoAdmin = { supabase: { rpc: async () => ({ data: false, error: null }) }, userId: 'user-1' };

type Linha = Record<string, unknown>;

// ---- Origem simulada: mesmo formato do handler real (src/lib/migracao-export.ts no ConciliaFlow, PR #18).
// Cursor simples = valor da chave como texto; composto = base64url de um array JSON com os valores.
// proximoCursor só quando a página vem cheia; total = linhas exportadas (catalogos filtrado); limite máx. 1000.
const CHAVES: Record<string, string[]> = {
  bancos: ['id'], catalogos: ['id'], configuracao_menu: ['id'], feriados: ['data', 'nome'], grupos_acesso: ['id'],
  meses_fechados: ['competencia'], tipos_receita: ['id'], fichas_socios: ['id'], fichas_ajustes_mes: ['ficha_id', 'competencia'],
  fichas_fechamentos: ['id'], fichas_lancamentos: ['id'], fichas_saldo_inicial: ['id'], apuracao_saldos_contas: ['id'],
  apuracao_saldos_fechamentos: ['id'], apuracao_saldos_manuais: ['id'], fechamento_resumo_linhas: ['id'],
  orcamento_mensal: ['id'], receitas_outras_mensal: ['id'], movimentos: ['id'],
  saldos_grupos: ['banco', 'empresa_nome', 'filial', 'data_pagamento', 'data_lancamento', 'conciliado', 'conta_no_saldo', 'pago'],
  aprovacoes_pagamento: ['id'], atividades: ['id'], atividades_perfis: ['perfil'], demandas: ['id'], demandas_atribuicoes: ['id'], auditoria: ['id'],
};

const b64u = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deb64u = (s: string): string | null => {
  try {
    const base = s.replace(/-/g, '+').replace(/_/g, '/');
    return new TextDecoder().decode(Uint8Array.from(atob(base + '='.repeat((4 - (base.length % 4)) % 4)), c => c.charCodeAt(0)));
  } catch { return null; }
};
const codificar = (chave: string[], l: Linha) => (chave.length === 1 ? String(l[chave[0]!]) : b64u(JSON.stringify(chave.map(c => l[c]))));
function decodificar(chave: string[], cursor: string): unknown[] | null {
  if (chave.length === 1) return [cursor];
  const t = deb64u(cursor);
  if (t === null) return null;
  try {
    const v = JSON.parse(t);
    return Array.isArray(v) && v.length === chave.length ? v : null;
  } catch { return null; }
}
/** Comparação como no banco: número numérico, booleano false < true, texto por ordem de caracteres. */
function cmp(a: unknown, b: unknown): number {
  if (typeof a === 'boolean') return Number(a) - Number(b === true || b === 'true');
  if (typeof a === 'number') return a - Number(b);
  const x = String(a), y = String(b);
  return x < y ? -1 : x > y ? 1 : 0;
}
const cmpTupla = (a: unknown[], b: unknown[]) => { for (let i = 0; i < a.length; i++) { const d = cmp(a[i], b[i]); if (d) return d; } return 0; };

function paginaOrigem(tabela: string, dados: Record<string, Linha[]>, cursor: string | null, limite: number) {
  const chave = CHAVES[tabela]!;
  const todas = (dados[tabela] ?? [])
    .filter(l => tabela !== 'catalogos' || (l.tipo !== 'empresas' && !/(_execucao|_backup)$/.test(String(l.tipo))))
    .sort((a, b) => cmpTupla(chave.map(c => a[c]), chave.map(c => b[c])));
  let depois = todas;
  if (cursor !== null) {
    const v = decodificar(chave, cursor);
    if (!v) return null;
    depois = todas.filter(l => cmpTupla(chave.map(c => l[c]), v) > 0);
  }
  const linhas = depois.slice(0, limite);
  const proximoCursor = linhas.length === limite ? codificar(chave, linhas[linhas.length - 1]!) : null;
  return { tabela, linhas, proximoCursor, total: todas.length };
}

function origemSimulada(dados: Record<string, Linha[]>, opcoes: { tokenEsperado?: string; status?: number; semTotal?: boolean } = {}) {
  const chamadas: { url: string; token: string | null; cursor: string | null; limite: number }[] = [];
  const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    const token = new Headers(init?.headers).get(CABECALHO_TOKEN);
    const cursor = u.searchParams.get('cursor');
    const limite = Number(u.searchParams.get('limite'));
    chamadas.push({ url: String(url), token, cursor, limite });
    if (opcoes.status) return new Response('erro', { status: opcoes.status });
    if (token !== (opcoes.tokenEsperado ?? TOKEN)) return new Response('negado', { status: 401 });
    const tabela = u.searchParams.get('tabela') ?? '';
    if (!CHAVES[tabela]) return new Response('fora', { status: 400 });
    if (!Number.isInteger(limite) || limite < 1) return new Response('limite', { status: 400 });
    const pagina = paginaOrigem(tabela, dados, cursor, Math.min(limite, 1000));
    if (!pagina) return new Response(JSON.stringify({ erro: 'Cursor inválido.' }), { status: 400 });
    const corpo = opcoes.semTotal ? { ...pagina, total: undefined } : pagina;
    return new Response(JSON.stringify(corpo), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  return { fetchFn: fetchFn as unknown as typeof fetch, chamadas, fetchMock: fetchFn };
}

/** Banco local simulado: upsert por chave (sem delete); contagem exata com os filtros de catalogos. */
function bancoSimulado() {
  const tabelas: Record<string, Map<string, Linha>> = {};
  const metodos = new Set<string>();
  const cliente = {
    from: (nome: string) => {
      tabelas[nome] ??= new Map();
      const mapa = tabelas[nome];
      return {
        select: (_c: string, _o: unknown) => {
          metodos.add('select');
          const filtros: ((r: Linha) => boolean)[] = [];
          const q: any = {
            neq: (c: string, v: unknown) => { filtros.push(r => r[c] !== null && String(r[c]) !== String(v)); return q; },
            not: (c: string, op: string, v: string) => {
              if (op !== 'match') throw new Error('operador não previsto');
              const re = new RegExp(v); filtros.push(r => !re.test(String(r[c]))); return q;
            },
            then: (ok: (r: unknown) => void, ko: (e: unknown) => void) => Promise.resolve({ count: [...mapa.values()].filter(r => filtros.every(f => f(r))).length, error: null }).then(ok, ko),
          };
          return q;
        },
        upsert: async (linhas: Linha[], opcoes: { onConflict: string }) => {
          metodos.add('upsert');
          const chave = opcoes.onConflict.split(',');
          for (const l of linhas) mapa.set(JSON.stringify(chave.map(c => l[c])), structuredClone(l));
          return { error: null };
        },
      };
    },
  };
  return { cliente, tabelas, metodos };
}

const linhasBancos = (n: number): Linha[] => Array.from({ length: n }, (_, i) => ({
  id: `b-${String(i).padStart(4, '0')}`, created_at: '2026-10-01T08:00:00.123+00:00', updated_at: '2026-11-01T10:00:00+00:00',
  dados: { nome: `Conta ${i}`, saldoInicial: i * 10, filhos: [1, 2], ativa: true },
}));

const deps = (dados: Record<string, Linha[]>, opcoes?: Parameters<typeof origemSimulada>[1]) => {
  const origem = origemSimulada(dados, opcoes);
  const banco = bancoSimulado();
  return { origem, banco, deps: { config, fetchFn: origem.fetchFn, cliente: banco.cliente } satisfies DepsMigracao };
};

/** Copia todas as páginas, passando o cursor exatamente como a origem devolveu. */
async function copiarTudo(tabela: string, d: DepsMigracao) {
  let cursor: string | null = null; let lotes = 0; let gravadas = 0;
  do {
    const r = await executarCopiarLote(admin, { tabela, cursor }, d);
    expect(r.gravadas).toBeLessThanOrEqual(LIMITE_LOTE);
    gravadas += r.gravadas; cursor = r.proximoCursor; lotes++;
    if (lotes > 1000) throw new Error('loop');
  } while (cursor);
  return { lotes, gravadas };
}

afterEach(() => { vi.restoreAllMocks(); });

describe('acesso e configuração', () => {
  it('não administrador é recusado e nada é buscado na origem', async () => {
    const { origem, deps: d } = deps({ bancos: linhasBancos(2) });
    await expect(executarResumo(naoAdmin, d)).rejects.toThrow(/Apenas o administrador/);
    await expect(executarCopiarLote(naoAdmin, { tabela: 'bancos' }, d)).rejects.toThrow(/Apenas o administrador/);
    expect(origem.fetchMock).not.toHaveBeenCalled();
  });

  it('MIGRACAO_ATIVA diferente de "sim" é recusado (inclusive "SIM")', async () => {
    for (const valor of ['não', 'SIM', 'true', '', undefined]) {
      expect(lerConfigMigracao({ MIGRACAO_ATIVA: valor, MIGRACAO_TOKEN: TOKEN, MIGRACAO_ORIGEM_URL: ORIGEM }).ativa).toBe(false);
    }
    const { origem, deps: d } = deps({ bancos: linhasBancos(2) });
    const desligada = { ...d, config: { ...config, ativa: false } };
    await expect(executarResumo(admin, desligada)).rejects.toThrow(/desligada/);
    await expect(executarCopiarLote(admin, { tabela: 'bancos' }, desligada)).rejects.toThrow(/desligada/);
    expect(origem.fetchMock).not.toHaveBeenCalled();
  });

  it('origem sem https é recusada (o token não sai em texto claro)', () => {
    expect(() => urlExport('http://exemplo.app', 'bancos', 1)).toThrow(/https/);
  });

  it('configuração sem token ou sem endereço é recusada ao usar', async () => {
    const { deps: d } = deps({ bancos: linhasBancos(1) });
    await expect(executarResumo(admin, { ...d, config: { ...config, token: '' } })).rejects.toThrow(/faltam/);
  });

  it('limite máximo: nenhuma página pede mais de 1000 à origem', () => {
    expect(LIMITE_MAXIMO_ORIGEM).toBe(1000);
    expect(LIMITE_LOTE).toBeLessThanOrEqual(LIMITE_MAXIMO_ORIGEM);
    expect(new URL(urlExport(ORIGEM, 'bancos', 5000)).searchParams.get('limite')).toBe('1000');
    expect(new URL(urlExport(ORIGEM, 'bancos', 500)).searchParams.get('limite')).toBe('500');
  });
});

describe('resumo', () => {
  it('total da origem (limite 1, com o token) e total local de cada tabela', async () => {
    const { origem, banco, deps: d } = deps({ bancos: linhasBancos(3), feriados: [{ data: '2026-01-01', nome: 'Ano Novo', tipo: 'nacional' }] });
    banco.cliente.from('bancos').upsert([{ id: 'b-0000' }], { onConflict: 'id' });
    const r = await executarResumo(admin, d);
    expect(r.tabelas.find(t => t.tabela === 'bancos')).toMatchObject({ origem: 3, local: 1, diferenca: 2, copiavel: true });
    expect(r.tabelas.find(t => t.tabela === 'feriados')).toMatchObject({ origem: 1, local: 0, copiavel: true });
    expect(r.tabelas.find(t => t.tabela === 'saldos_grupos')).toMatchObject({ copiavel: true, origem: 0 });
    expect(r.tabelas).toHaveLength(TABELAS_MIGRACAO.length);
    expect(origem.chamadas.every(c => c.limite === 1)).toBe(true);
    expect(origem.chamadas.every(c => c.token === TOKEN)).toBe(true);
  });

  it('uma tabela com erro na origem não derruba as outras e a mensagem não tem o token', async () => {
    const { deps: d } = deps({ bancos: linhasBancos(2) });
    const r = await executarResumo(admin, { ...d, fetchFn: vi.fn(async () => new Response('x', { status: 500 })) as unknown as typeof fetch });
    expect(r.tabelas[0]!.erro).toMatch(/HTTP 500/);
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });

  it('resposta da origem sem total é tratada como inválida', async () => {
    const { deps: d } = deps({ bancos: linhasBancos(2) }, { semTotal: true });
    const r = await executarResumo(admin, d);
    expect(r.tabelas[0]!.erro).toMatch(/inválida/);
  });

  it('catalogos: o total da origem e a contagem local usam o mesmo critério (só tipos do app)', async () => {
    const catalogos: Linha[] = [
      { id: 'c1', tipo: 'empresas', posicao: 0, dados: {}, created_at: 'x' },
      { id: 'c2', tipo: 'cobranca_execucao', posicao: 0, dados: {}, created_at: 'x' },
      { id: 'c3', tipo: 'receitas_backup', posicao: 0, dados: {}, created_at: 'x' },
      { id: 'c4', tipo: 'ixc_config', posicao: 0, dados: { ativo: true }, created_at: 'x' },
      { id: 'c5', tipo: 'exportacao_config', posicao: 0, dados: {}, created_at: 'x' },
    ];
    const { banco, deps: d } = deps({ catalogos });
    // Local tem as mesmas linhas, inclusive as que a origem não exporta (empresas, execuções, backups).
    for (const l of catalogos) banco.cliente.from('catalogos').upsert([l], { onConflict: 'id' });
    const antes = await executarResumo(admin, d);
    expect(antes.tabelas.find(t => t.tabela === 'catalogos')).toMatchObject({ origem: 2, local: 2, diferenca: 0 });
    await copiarTudo('catalogos', d);
    const depois = await executarResumo(admin, d);
    expect(depois.tabelas.find(t => t.tabela === 'catalogos')).toMatchObject({ origem: 2, local: 2, diferenca: 0 });
  });
});

describe('copiar lote', () => {
  it('tabela fora da lista é recusada e nada é buscado', async () => {
    const { origem, deps: d } = deps({ bancos: linhasBancos(1) });
    await expect(executarCopiarLote(admin, { tabela: 'usuarios_secretos' }, d)).rejects.toThrow(/fora da lista/);
    await expect(executarCopiarLote(admin, { tabela: 'user_roles' }, d)).rejects.toThrow(/fora da lista/);
    expect(() => tabelaPermitida('pg_catalog')).toThrow(/fora da lista/);
    expect(origem.fetchMock).not.toHaveBeenCalled();
  });

  it('saldos_grupos é copiada com a chave de 8 colunas', async () => {
    const linha = { banco: 'Itaú', empresa_nome: 'ALFA', filial: 'F1', data_pagamento: '2026-11-02', data_lancamento: '2026-11-01', conciliado: false, conta_no_saldo: true, pago: false, valor: 10, valor_saldo: 4, quantidade: 2 };
    const { banco, deps: d } = deps({ saldos_grupos: [linha] });
    const r = await executarCopiarLote(admin, { tabela: 'saldos_grupos' }, d);
    expect(r.gravadas).toBe(1);
    expect(banco.tabelas.saldos_grupos!.get(JSON.stringify([linha.banco, linha.empresa_nome, linha.filial, linha.data_pagamento, linha.data_lancamento, false, true, false]))).toEqual(linha);
  });

  it('saldos_grupos com banco "" e filial "" é copiada e gravada com a chave de 8 colunas', async () => {
    const linha = { banco: '', empresa_nome: 'ALFA', filial: '', data_pagamento: '2026-11-02', data_lancamento: '2026-11-01', conciliado: false, conta_no_saldo: true, pago: false, valor: 10, valor_saldo: 4, quantidade: 2 };
    const { banco, deps: d } = deps({ saldos_grupos: [linha] });
    const r = await executarCopiarLote(admin, { tabela: 'saldos_grupos' }, d);
    expect(r.gravadas).toBe(1);
    expect(banco.tabelas.saldos_grupos!.get(JSON.stringify(['', 'ALFA', '', '2026-11-02', '2026-11-01', false, true, false]))).toEqual(linha);
  });

  it('saldos_grupos com empresa_nome "" continua recusada e nada é gravado', async () => {
    const linha = { banco: 'Itaú', empresa_nome: '', filial: 'F1', data_pagamento: '2026-11-02', data_lancamento: '2026-11-01', conciliado: false, conta_no_saldo: true, pago: false };
    const { banco, deps: d } = deps({ saldos_grupos: [linha] });
    await expect(executarCopiarLote(admin, { tabela: 'saldos_grupos' }, d)).rejects.toThrow(/sem a chave/);
    expect(banco.metodos.has('upsert')).toBe(false);
  });

  it('bancos com id "" continua recusada (a exceção é só para banco/filial de saldos_grupos)', async () => {
    const { banco, deps: d } = deps({ bancos: [{ id: '', dados: {} }] });
    await expect(executarCopiarLote(admin, { tabela: 'bancos' }, d)).rejects.toThrow(/sem a chave/);
    expect(banco.metodos.has('upsert')).toBe(false);
  });

  it('fora de saldos_grupos, "" em banco ou filial continua recusado', () => {
    const tab: TabelaMigracao = { nome: 'movimentos', chave: ['banco', 'filial'] };
    expect(() => validarLote(tab, [{ banco: '', filial: 'F1' }])).toThrow(/sem a chave/);
    expect(() => validarLote(tab, [{ banco: 'B', filial: '' }])).toThrow(/sem a chave/);
  });

  it('preserva ids, created_at, updated_at e jsonb exatamente como vieram da origem', async () => {
    const dados = { bancos: linhasBancos(3) };
    const { banco, deps: d } = deps(dados);
    const r = await executarCopiarLote(admin, { tabela: 'bancos' }, d);
    expect(r).toEqual({ gravadas: 3, proximoCursor: null, totalLocal: 3 });
    for (const original of dados.bancos!) expect(banco.tabelas.bancos!.get(JSON.stringify([original.id]))).toEqual(original);
  });

  it('cursor simples: 1.200 linhas em três lotes, cada cursor passado exatamente como veio', async () => {
    const { origem, banco, deps: d } = deps({ bancos: linhasBancos(1200) });
    const { lotes, gravadas } = await copiarTudo('bancos', d);
    expect(lotes).toBe(3);
    expect(gravadas).toBe(1200);
    expect(banco.tabelas.bancos!.size).toBe(1200);
    const cursores = origem.chamadas.filter(c => c.cursor !== null).map(c => c.cursor);
    expect(cursores).toEqual(['b-0499', 'b-0999']);
  });

  it('cursor simples numérico (fichas_socios): 1.100 linhas, sem repetir nem pular', async () => {
    const fichas_socios = Array.from({ length: 1100 }, (_, i) => ({ id: i + 1, nome: `Sócio ${i}`, ativa: true, saldo_inicial: i, criado_em: '2026-01-01' }));
    const { banco, deps: d } = deps({ fichas_socios });
    const { lotes } = await copiarTudo('fichas_socios', d);
    expect(lotes).toBe(3);
    expect(banco.tabelas.fichas_socios!.size).toBe(1100);
  });

  it('chave composta (feriados: data, nome): mesma data com nomes diferentes, 1.200 linhas', async () => {
    const feriados: Linha[] = Array.from({ length: 1200 }, (_, i) => ({ data: `2026-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`, nome: `Feriado ${String(i).padStart(4, '0')}`, tipo: 'nacional' }));
    feriados.push({ data: '2026-02-16', nome: 'Carnaval', tipo: 'ponto_facultativo' }, { data: '2026-02-16', nome: 'Carnaval (segunda)', tipo: 'ponto_facultativo' });
    const { banco, deps: d } = deps({ feriados });
    const { gravadas } = await copiarTudo('feriados', d);
    expect(gravadas).toBe(1202);
    expect(banco.tabelas.feriados!.size).toBe(1202);
  });

  it('chave composta (fichas_ajustes_mes: ficha_id, competencia)', async () => {
    const linhas: Linha[] = [];
    for (let f = 1; f <= 300; f++) for (const c of ['2026-09', '2026-10', '2026-11', '2026-12']) linhas.push({ ficha_id: f, competencia: c, ajuste: f, alterado_em: 'x', alterado_por: null });
    const { banco, deps: d } = deps({ fichas_ajustes_mes: linhas });
    const { gravadas } = await copiarTudo('fichas_ajustes_mes', d);
    expect(gravadas).toBe(1200);
    expect(banco.tabelas.fichas_ajustes_mes!.size).toBe(1200);
  });

  it('chave composta de 8 colunas com booleanos (saldos_grupos): 1.200 linhas, sem perder nem repetir', async () => {
    const linhas: Linha[] = [];
    for (const banco of ['Itaú', 'Bra"sil', 'Sic,redi']) for (const pago of [true, false]) for (const conc of [true, false]) for (let d = 1; d <= 100; d++) {
      linhas.push({ banco, empresa_nome: 'ALFA', filial: 'F1', data_pagamento: `2026-11-${String(d).padStart(2, '0')}`, data_lancamento: '2026-11-01', conciliado: conc, conta_no_saldo: !conc, pago, valor: d, valor_saldo: 5, quantidade: 1 });
    }
    expect(linhas).toHaveLength(1200);
    const { banco, deps: d } = deps({ saldos_grupos: linhas });
    const { lotes, gravadas } = await copiarTudo('saldos_grupos', d);
    expect(lotes).toBe(3);
    expect(gravadas).toBe(1200);
    expect(banco.tabelas.saldos_grupos!.size).toBe(1200);
    for (const l of linhas) {
      const chave = JSON.stringify([l.banco, l.empresa_nome, l.filial, l.data_pagamento, l.data_lancamento, l.conciliado, l.conta_no_saldo, l.pago]);
      expect(banco.tabelas.saldos_grupos!.get(chave)).toEqual(l);
    }
  });

  it('a origem recusa um cursor que não é válido para a chave: o lote falha sem gravar', async () => {
    const { banco, deps: d } = deps({ saldos_grupos: [] });
    await expect(executarCopiarLote(admin, { tabela: 'saldos_grupos', cursor: 'não-é-base64' }, d)).rejects.toThrow(/HTTP 400/);
    expect(banco.metodos.has('upsert')).toBe(false);
  });

  it('idempotente: copiar duas vezes não duplica nem altera o resultado', async () => {
    const { banco, deps: d } = deps({ bancos: linhasBancos(5) });
    await executarCopiarLote(admin, { tabela: 'bancos' }, d);
    const primeira = structuredClone([...banco.tabelas.bancos!.entries()]);
    const r2 = await executarCopiarLote(admin, { tabela: 'bancos' }, d);
    expect(r2.totalLocal).toBe(5);
    expect([...banco.tabelas.bancos!.entries()]).toEqual(primeira);
  });

  it('nunca apaga nem faz DDL: o banco só recebe select (contagem) e upsert', async () => {
    const { banco, deps: d } = deps({ bancos: linhasBancos(2) });
    expect('delete' in (banco.cliente.from('bancos') as object)).toBe(false);
    await executarCopiarLote(admin, { tabela: 'bancos' }, d);
    expect([...banco.metodos].sort()).toEqual(['select', 'upsert']);
  });

  it('linha sem a chave primária: nada é gravado', async () => {
    const { banco, deps: d } = deps({ bancos: [{ id: 'b-1', dados: {} }, { dados: {} }] });
    await expect(executarCopiarLote(admin, { tabela: 'bancos' }, d)).rejects.toThrow(/sem a chave/);
    expect(banco.metodos.has('upsert')).toBe(false);
  });

  it('validação da chave aceita false e 0 (valores válidos em chave composta)', () => {
    const tab: TabelaMigracao = { nome: 'saldos_grupos', chave: ['conciliado', 'quantidade'] };
    expect(() => validarLote(tab, [{ conciliado: false, quantidade: 0 }])).not.toThrow();
    expect(() => validarLote(tab, [{ conciliado: false }])).toThrow(/sem a chave/);
  });

  it('origem com token errado: erro legível, sem o token nem o corpo da resposta', async () => {
    const { deps: d } = deps({ bancos: linhasBancos(1) }, { tokenEsperado: 'outro' });
    let mensagemErro = '';
    try { await executarCopiarLote(admin, { tabela: 'bancos' }, d); } catch (e) { mensagemErro = (e as Error).message; }
    expect(mensagemErro).toMatch(/HTTP 401/);
    expect(mensagemErro).not.toContain(TOKEN);
  });

  it('nenhum log contém o token nem o conteúdo das linhas', async () => {
    const espioes = ['log', 'info', 'warn', 'error'].map(m => vi.spyOn(console, m as 'log').mockImplementation(() => {}));
    const { deps: d } = deps({ bancos: linhasBancos(2), saldos_grupos: [{ banco: 'SEGREDO-LINHA', empresa_nome: 'e', filial: 'f', data_pagamento: '2026-01-01', data_lancamento: '2026-01-01', conciliado: true, conta_no_saldo: true, pago: true }] });
    await executarCopiarLote(admin, { tabela: 'bancos' }, d);
    await executarCopiarLote(admin, { tabela: 'saldos_grupos' }, d);
    await executarResumo(admin, d);
    const escrito = JSON.stringify(espioes.flatMap(e => e.mock.calls));
    expect(escrito).not.toContain(TOKEN);
    expect(escrito).not.toContain('Conta 0');
    expect(escrito).not.toContain('SEGREDO-LINHA');
  });
});

describe('atividades e demandas: cópia sem alteração', () => {
  const dadosNovos = () => ({
    atividades: [
      { id: 'at-1', nome: 'Atividade A', created_by: 'user-origem-1', dados: { passos: [{ ordem: 1, texto: 'Ligar' }], ativo: true } },
      { id: 'at-2', nome: 'Atividade B', created_by: null, dados: null },
    ],
    atividades_perfis: [{ perfil: 'admin', atividades: ['at-1', 'at-2'], criado_por: 'user-origem-2' }],
    demandas: [
      { id: 'dm-1', titulo: 'Demanda 1', usuario_id: 'user-origem-3', concluida_por: 'user-origem-4', dados: { anexos: [{ nome: 'a.pdf' }] } },
    ],
    demandas_atribuicoes: [{ id: 'da-1', demanda_id: 'dm-1', usuario_id: 'user-origem-5', criado_por: 'user-origem-1' }],
  });

  it('copia as quatro tabelas com o upsert por chave, sem alterar os IDs de usuário nem o JSON de dados', async () => {
    const dados = dadosNovos();
    const { deps: d, banco } = deps(dados);
    for (const tabela of ['atividades', 'atividades_perfis', 'demandas', 'demandas_atribuicoes']) await copiarTudo(tabela, d);
    expect(banco.tabelas.atividades!.get(JSON.stringify(['at-1']))).toEqual(dados.atividades[0]);
    expect(banco.tabelas.atividades!.get(JSON.stringify(['at-2']))).toEqual(dados.atividades[1]);
    expect(banco.tabelas.atividades_perfis!.get(JSON.stringify(['admin']))).toEqual(dados.atividades_perfis[0]);
    expect(banco.tabelas.demandas!.get(JSON.stringify(['dm-1']))).toEqual(dados.demandas[0]);
    expect(banco.tabelas.demandas_atribuicoes!.get(JSON.stringify(['da-1']))).toEqual(dados.demandas_atribuicoes[0]);
    expect(banco.tabelas.demandas!.get(JSON.stringify(['dm-1']))!.concluida_por).toBe('user-origem-4');
    expect(banco.tabelas.atividades!.get(JSON.stringify(['at-1']))!.dados).toEqual({ passos: [{ ordem: 1, texto: 'Ligar' }], ativo: true });
  });

  it('linha sem a chave é recusada (validarLote) e nada é apagado no banco', async () => {
    const tab = TABELAS_MIGRACAO.find(t => t.nome === 'atividades_perfis')!;
    expect(() => validarLote(tab, [{ atividades: [] }])).toThrow(/Linha sem a chave/);
    const { deps: d, banco } = deps({ atividades: [{ id: 'at-1', nome: 'X', created_by: null, dados: null }] });
    await copiarTudo('atividades', d);
    expect('delete' in (banco.cliente.from('atividades') as object)).toBe(false);
    expect(banco.tabelas.atividades!.size).toBe(1);
  });
});

describe('ordem de carga e lista', () => {
  it('a lista tem as 26 tabelas da exportação, incluindo atividades e demandas; sem as de vínculo de usuário', () => {
    const nomes = TABELAS_MIGRACAO.map(t => t.nome);
    expect(nomes.slice().sort()).toEqual(Object.keys(CHAVES).sort());
    expect(nomes).toHaveLength(26);
    for (const proibida of ['user_roles', 'usuarios_grupos', 'usuarios_cargos', 'notificacoes_lidas']) expect(nomes).not.toContain(proibida);
  });

  it('atividades, atividades_perfis, demandas e demandas_atribuicoes têm as chaves pedidas', () => {
    const chave = (n: string) => TABELAS_MIGRACAO.find(t => t.nome === n)!.chave;
    expect(chave('atividades')).toEqual(['id']);
    expect(chave('atividades_perfis')).toEqual(['perfil']);
    expect(chave('demandas')).toEqual(['id']);
    expect(chave('demandas_atribuicoes')).toEqual(['id']);
  });

  it('demandas vem antes de demandas_atribuicoes, e as quatro ficam depois de aprovacoes_pagamento e antes de auditoria', () => {
    const ordem = TABELAS_MIGRACAO.map(t => t.nome);
    const i = (n: string) => ordem.indexOf(n);
    expect(i('atividades')).toBeGreaterThan(i('aprovacoes_pagamento'));
    expect(i('atividades_perfis')).toBe(i('atividades') + 1);
    expect(i('demandas')).toBeLessThan(i('demandas_atribuicoes'));
    expect(i('demandas')).toBeGreaterThan(i('atividades_perfis'));
    expect(i('demandas_atribuicoes')).toBeLessThan(i('auditoria'));
    expect(ordem[ordem.length - 1]).toBe('auditoria');
  });

  it('chaves conferidas: feriados (data, nome), meses_fechados, fichas_ajustes_mes, saldos_grupos (8 colunas)', () => {
    const chave = (n: string) => TABELAS_MIGRACAO.find(t => t.nome === n)!.chave;
    expect(chave('feriados')).toEqual(['data', 'nome']);
    expect(chave('meses_fechados')).toEqual(['competencia']);
    expect(chave('fichas_ajustes_mes')).toEqual(['ficha_id', 'competencia']);
    expect(chave('saldos_grupos')).toHaveLength(8);
    for (const t of TABELAS_MIGRACAO) expect(t.chave.length).toBeGreaterThan(0);
  });

  it('pais antes dos filhos; saldos_grupos logo depois de movimentos; auditoria por último', () => {
    const ordem = TABELAS_MIGRACAO.map(t => t.nome);
    const antes = (a: string, b: string) => expect(ordem.indexOf(a)).toBeLessThan(ordem.indexOf(b));
    antes('fichas_socios', 'fichas_ajustes_mes');
    antes('fichas_socios', 'fichas_lancamentos');
    antes('fichas_socios', 'fichas_saldo_inicial');
    antes('movimentos', 'saldos_grupos');
    antes('saldos_grupos', 'aprovacoes_pagamento');
    antes('movimentos', 'aprovacoes_pagamento');
    expect(ordem.indexOf('saldos_grupos')).toBe(ordem.indexOf('movimentos') + 1);
    expect(ordem[ordem.length - 1]).toBe('auditoria');
    expect(new Set(ordem).size).toBe(ordem.length);
  });
});
