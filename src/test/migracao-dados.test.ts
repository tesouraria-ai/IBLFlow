import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  executarCopiarLote, executarResumo, lerConfigMigracao, tabelaPermitida, urlExport, TABELAS_MIGRACAO, LIMITE_LOTE, CABECALHO_TOKEN,
  type ConfigMigracao, type DepsMigracao,
} from '@/lib/migracao-dados';

const TOKEN = 'segredo-teste-123';
const ORIGEM = 'https://conciliaflow.exemplo.app';
const config: ConfigMigracao = { ativa: true, token: TOKEN, origemUrl: ORIGEM };
const admin = { supabase: { rpc: async () => ({ data: true, error: null }) }, userId: 'adm-1' };
const naoAdmin = { supabase: { rpc: async () => ({ data: false, error: null }) }, userId: 'user-1' };

/** Origem simulada: dados por tabela, paginados por cursor (índice), com checagem do token. */
function origemSimulada(dados: Record<string, Record<string, unknown>[]>, opcoes: { status?: number; tokenEsperado?: string } = {}) {
  const chamadas: { url: string; token: string | null }[] = [];
  const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    const token = new Headers(init?.headers).get(CABECALHO_TOKEN);
    chamadas.push({ url: String(url), token });
    if (opcoes.status) return new Response(JSON.stringify({ erro: 'nao deve aparecer' }), { status: opcoes.status });
    if (token !== (opcoes.tokenEsperado ?? TOKEN)) return new Response('negado', { status: 401 });
    const tabela = u.searchParams.get('tabela') ?? '';
    const limite = Number(u.searchParams.get('limite'));
    const inicio = Number(u.searchParams.get('cursor') ?? 0);
    const todas = dados[tabela] ?? [];
    const linhas = todas.slice(inicio, inicio + limite);
    const prox = inicio + limite < todas.length ? String(inicio + limite) : null;
    return new Response(JSON.stringify({ total: todas.length, linhas, proximoCursor: prox }), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  return { fetchFn: fetchFn as unknown as typeof fetch, chamadas, fetchMock: fetchFn };
}

/** Banco local simulado: upsert por chave (sem delete), count exato. */
function bancoSimulado() {
  const tabelas: Record<string, Map<string, Record<string, unknown>>> = {};
  const metodos = new Set<string>();
  const cliente = {
    from: (nome: string) => {
      tabelas[nome] ??= new Map();
      const mapa = tabelas[nome];
      return {
        select: (_c: string, _o: unknown) => ({ then: (ok: (r: unknown) => void) => ok({ count: mapa.size, error: null }) }),
        upsert: async (linhas: Record<string, unknown>[], opcoes: { onConflict: string }) => {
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

const linhasBancos = (n: number) => Array.from({ length: n }, (_, i) => ({
  id: `b-${i}`, updated_at: '2026-11-01T10:00:00+00:00', dados: { nome: `Conta ${i}`, saldoInicial: i * 10, filhos: [1, 2], ativa: true },
}));

const deps = (dados: Record<string, Record<string, unknown>[]>, opcoes?: Parameters<typeof origemSimulada>[1]) => {
  const origem = origemSimulada(dados, opcoes);
  const banco = bancoSimulado();
  return { origem, banco, deps: { config, fetchFn: origem.fetchFn, cliente: banco.cliente } satisfies DepsMigracao };
};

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
});

describe('resumo', () => {
  it('mostra o total da origem (limite 1, com o token no cabeçalho) e o total local de cada tabela', async () => {
    const { origem, banco, deps: d } = deps({ bancos: linhasBancos(3), catalogos: [{ id: 'c1', tipo: 'empresas', created_at: 'x', dados: {}, posicao: 1 }] });
    banco.cliente.from('bancos').upsert([{ id: 'b-0' }], { onConflict: 'id' });
    const r = await executarResumo(admin, d);
    const bancos = r.tabelas.find(t => t.tabela === 'bancos')!;
    expect(bancos).toMatchObject({ origem: 3, local: 1, diferenca: 2, copiavel: true });
    expect(r.tabelas.find(t => t.tabela === 'saldos_grupos')).toMatchObject({ copiavel: false });
    expect(r.tabelas).toHaveLength(TABELAS_MIGRACAO.length);
    expect(origem.chamadas.every(c => c.url.includes('limite=1'))).toBe(true);
    expect(origem.chamadas.every(c => c.token === TOKEN)).toBe(true);
  });

  it('uma tabela com erro na origem não derruba as outras e a mensagem não tem o token', async () => {
    const { deps: d } = deps({ bancos: linhasBancos(2) });
    const r = await executarResumo(admin, { ...d, fetchFn: vi.fn(async () => new Response('x', { status: 500 })) as unknown as typeof fetch });
    expect(r.tabelas[0].erro).toMatch(/HTTP 500/);
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });
});

describe('copiar lote', () => {
  it('tabela fora da lista é recusada', async () => {
    const { origem, deps: d } = deps({ bancos: linhasBancos(1) });
    await expect(executarCopiarLote(admin, { tabela: 'usuarios_secretos' }, d)).rejects.toThrow(/fora da lista/);
    expect(() => tabelaPermitida('pg_catalog')).toThrow(/fora da lista/);
    expect(origem.fetchMock).not.toHaveBeenCalled();
  });

  it('saldos_grupos (sem chave definida) não é copiada', async () => {
    const { origem, deps: d } = deps({ saldos_grupos: [{ banco: 'x' }] });
    await expect(executarCopiarLote(admin, { tabela: 'saldos_grupos' }, d)).rejects.toThrow(/não tem chave/);
    expect(origem.fetchMock).not.toHaveBeenCalled();
  });

  it('preserva ids, created_at, updated_at e jsonb exatamente como vieram da origem', async () => {
    const dados = { bancos: linhasBancos(3) };
    const { banco, deps: d } = deps(dados);
    const r = await executarCopiarLote(admin, { tabela: 'bancos' }, d);
    expect(r).toEqual({ gravadas: 3, proximoCursor: null, totalLocal: 3 });
    for (const original of dados.bancos) {
      expect(banco.tabelas.bancos.get(JSON.stringify([original.id]))).toEqual(original);
    }
  });

  it('lotes de até 500 com cursor: 1.200 linhas em três chamadas, sem repetir nem pular', async () => {
    const { banco, deps: d } = deps({ bancos: linhasBancos(1200) });
    let cursor: string | null = null; let lotes = 0; let gravadas = 0;
    do {
      const r = await executarCopiarLote(admin, { tabela: 'bancos', cursor }, d);
      expect(r.gravadas).toBeLessThanOrEqual(LIMITE_LOTE);
      gravadas += r.gravadas; cursor = r.proximoCursor; lotes++;
    } while (cursor);
    expect(lotes).toBe(3);
    expect(gravadas).toBe(1200);
    expect(banco.tabelas.bancos.size).toBe(1200);
  });

  it('idempotente: copiar duas vezes não duplica nem altera o resultado', async () => {
    const { banco, deps: d } = deps({ bancos: linhasBancos(5) });
    await executarCopiarLote(admin, { tabela: 'bancos' }, d);
    const primeira = structuredClone([...banco.tabelas.bancos.entries()]);
    const r2 = await executarCopiarLote(admin, { tabela: 'bancos' }, d);
    expect(r2.totalLocal).toBe(5);
    expect([...banco.tabelas.bancos.entries()]).toEqual(primeira);
  });

  it('nunca apaga: o banco simulado não tem delete e o fluxo completo passa sem chamá-lo', async () => {
    const { banco, deps: d } = deps({ bancos: linhasBancos(2) });
    expect('delete' in (banco.cliente.from('bancos') as object)).toBe(false);
    await executarCopiarLote(admin, { tabela: 'bancos' }, d);
    expect([...banco.metodos]).toEqual(['upsert']);
  });

  it('linha sem a chave primária: nada é gravado', async () => {
    const { banco, deps: d } = deps({ bancos: [{ id: 'b-1', dados: {} }, { dados: {} }] });
    await expect(executarCopiarLote(admin, { tabela: 'bancos' }, d)).rejects.toThrow(/sem a chave/);
    expect(banco.metodos.has('upsert')).toBe(false);
  });

  it('origem com token errado: erro legível, sem o token nem o corpo da resposta', async () => {
    const { deps: d } = deps({ bancos: linhasBancos(1) }, { tokenEsperado: 'outro' });
    let mensagemErro = '';
    try { await executarCopiarLote(admin, { tabela: 'bancos' }, d); } catch (e) { mensagemErro = (e as Error).message; }
    expect(mensagemErro).toMatch(/HTTP 401/);
    expect(mensagemErro).not.toContain(TOKEN);
  });

  it('nenhum log contém o token nem o conteúdo das linhas', async () => {
    const espiões = ['log', 'info', 'warn', 'error'].map(m => vi.spyOn(console, m as 'log').mockImplementation(() => {}));
    const { deps: d } = deps({ bancos: linhasBancos(2) });
    await executarCopiarLote(admin, { tabela: 'bancos' }, d);
    await executarResumo(admin, d);
    const escrito = JSON.stringify(espiões.flatMap(e => e.mock.calls));
    expect(escrito).not.toContain(TOKEN);
    expect(escrito).not.toContain('Conta 0');
  });
});

describe('ordem de carga', () => {
  it('pais antes dos filhos: fichas_socios antes das fichas_*; movimentos antes de aprovacoes_pagamento; auditoria por último', () => {
    const ordem = TABELAS_MIGRACAO.map(t => t.nome);
    const antes = (a: string, b: string) => expect(ordem.indexOf(a)).toBeLessThan(ordem.indexOf(b));
    antes('fichas_socios', 'fichas_ajustes_mes');
    antes('fichas_socios', 'fichas_lancamentos');
    antes('fichas_socios', 'fichas_saldo_inicial');
    antes('movimentos', 'aprovacoes_pagamento');
    expect(ordem[ordem.length - 1]).toBe('auditoria');
    expect(new Set(ordem).size).toBe(ordem.length);
  });
});
