import { describe, expect, it } from 'vitest';
import { operacaoSalvarLembrancaTipoDespesa } from '@/lib/tipo-despesa.functions';
import { chaveTipoDespesa, gravarTipoEmLote, TIPO_CATALOGO_TIPO_DESPESA } from '@/lib/tipo-despesa';

const CHAVE = chaveTipoDespesa('c:123', 'Energia Elétrica');

/** Sessão de um analista (NÃO administrador): tem acesso ao app, mas não é admin. A RLS recusaria a gravação direta. */
function sessaoAnalista(acesso: boolean | 'erro' = true) {
  const chamadas: string[] = [];
  return {
    chamadas,
    supabase: {
      rpc: async (fn: string, args: Record<string, unknown>) => {
        chamadas.push(`rpc:${fn}`);
        if (fn === 'has_role') return { data: false, error: null }; // não admin
        if (fn === 'tem_acesso') return acesso === 'erro' ? { data: null, error: { message: 'falhou' } } : { data: acesso, error: null };
        return { data: null, error: { message: `rpc ${fn} inesperado ${JSON.stringify(args)}` } };
      },
      from: () => { chamadas.push('from(browser)'); throw new Error('o analista não deve gravar pelo navegador'); },
    },
  };
}

/** Cliente administrativo simulado: registra as gravações no catálogo. */
function admin(falhar = false) {
  const gravados: any[] = []; const apagados: any[] = [];
  const consulta = (resultado: unknown) => {
    const chain: any = {
      eq: () => chain,
      delete: () => { apagados.push(chain); return chain; },
      insert: (x: unknown) => { gravados.push(x); return chain; },
      then: (ok: any, err: any) => Promise.resolve(resultado).then(ok, err),
    };
    return chain;
  };
  return { gravados, apagados, from: () => consulta(falhar ? { error: { message: 'RLS' } } : { error: null }) };
}

describe('lembrança do tipo: gravada pelo servidor, para analista (não administrador)', () => {
  it('analista logado grava a lembrança pelo cliente administrativo; o navegador não grava', async () => {
    const sessao = sessaoAnalista();
    const db = admin();
    await expect(operacaoSalvarLembrancaTipoDespesa(sessao as any, db, { tipo: TIPO_CATALOGO_TIPO_DESPESA, chave: CHAVE, valor: 'fixa' })).resolves.toEqual({ ok: true });
    expect(db.gravados).toEqual([{ tipo: TIPO_CATALOGO_TIPO_DESPESA, posicao: 0, dados: { chave: CHAVE, tipoDespesa: 'fixa' } }]);
    expect(sessao.chamadas).not.toContain('from(browser)');
    expect(sessao.chamadas).toContain('rpc:tem_acesso');
  });

  it('sem acesso ao app: recusa e não grava', async () => {
    const db = admin();
    await expect(operacaoSalvarLembrancaTipoDespesa(sessaoAnalista(false) as any, db, { tipo: TIPO_CATALOGO_TIPO_DESPESA, chave: CHAVE, valor: 'fixa' })).rejects.toThrow(/Sem acesso/);
    await expect(operacaoSalvarLembrancaTipoDespesa(sessaoAnalista('erro') as any, db, { tipo: TIPO_CATALOGO_TIPO_DESPESA, chave: CHAVE, valor: 'fixa' })).rejects.toThrow(/Sem acesso/);
    expect(db.gravados).toEqual([]);
  });

  it('só aceita o tipo de catálogo permitido, chave de fornecedor + plano e valor fixa | variavel', async () => {
    const sessao = sessaoAnalista();
    const db = admin();
    const tenta = (entrada: unknown) => operacaoSalvarLembrancaTipoDespesa(sessao as any, db, entrada);
    await expect(tenta({ tipo: 'movimentos', chave: CHAVE, valor: 'fixa' })).rejects.toThrow();
    await expect(tenta({ tipo: TIPO_CATALOGO_TIPO_DESPESA, chave: CHAVE, valor: 'outra' })).rejects.toThrow();
    await expect(tenta({ tipo: TIPO_CATALOGO_TIPO_DESPESA, chave: 'sem barra', valor: 'fixa' })).rejects.toThrow();
    await expect(tenta({ tipo: TIPO_CATALOGO_TIPO_DESPESA, chave: CHAVE, valor: 'fixa', extra: 1 })).rejects.toThrow();
    expect(db.gravados).toEqual([]);
  });

  it('se o banco recusar, a operação informa a falha', async () => {
    await expect(operacaoSalvarLembrancaTipoDespesa(sessaoAnalista() as any, admin(true), { tipo: TIPO_CATALOGO_TIPO_DESPESA, chave: CHAVE, valor: 'variavel' })).rejects.toThrow(/Não foi possível/);
  });
});

describe('lote "Marcar fixa/variável": cada linha é esperada e as falhas são contadas', () => {
  /** Banco de movimentos: a linha `falha` recusa a gravação; as demais gravam. */
  const bancoMov = (falha: string[]) => {
    const updates: any[] = [];
    return {
      updates,
      from: (t: string) => ({
        update: (payload: any) => {
          const chain: any = {
            eq: (_c: string, id: string) => { chain.id = id; return chain; },
            select: async () => {
              updates.push({ tabela: t, id: chain.id, payload });
              return falha.includes(chain.id) ? { data: null, error: { message: 'mês fechado' } } : { data: [{ id: chain.id }], error: null };
            },
          };
          return chain;
        },
      }),
    };
  };
  const base = (id: string) => ({ id, item: `Conta ${id}`, planoContas: 'Energia', valor: 100, status: 'conciliado', dataPagamento: '2026-12-01', extra: 'preservado' });

  it('grava todas, conta as que falharam e não toca outros campos além do tipo', async () => {
    const db = bancoMov(['b']);
    const r = await gravarTipoEmLote(db as any, [base('a'), base('b'), base('c')], 'variavel', 'Ana', '2026-12-07T10:00:00Z', 2);
    expect(r.gravados.map(g => g.id)).toEqual(['a', 'c']);
    expect(r.falhas).toEqual(['b']);
    const payloadA = db.updates.find(u => u.id === 'a')!.payload;
    expect(payloadA.dados).toMatchObject({ item: 'Conta a', status: 'conciliado', dataPagamento: '2026-12-01', extra: 'preservado', tipoDespesa: 'variavel', tipoDespesaManual: true, tipoDespesaPor: 'Ana' });
    expect(payloadA.updated_at).toBe('2026-12-07T10:00:00Z');
  });

  it('exceção em uma linha conta como falha e as outras seguem', async () => {
    const db = { from: () => ({ update: () => ({ eq: () => ({ select: async () => { throw new Error('rede'); } }) }) }) };
    const r = await gravarTipoEmLote(db as any, [base('x')], 'fixa', null, '2026-12-07T10:00:00Z');
    expect(r).toEqual({ gravados: [], falhas: ['x'] });
  });
});
