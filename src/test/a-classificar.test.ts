import { describe, it, expect } from 'vitest';
import { executarGravarLinhasExtrato } from '@/lib/extrato-gravacao.functions';
import { marcarSemClassificacao, atualizacaoComClassificacao, aprovacaoBloqueadaSemClassificacao, aClassificarDe, classificacaoExibida, ROTULO_A_CLASSIFICAR } from '@/lib/a-classificar';
import { linhaLancamento } from '@/lib/exportacao-sheets';
import { csvRelatorio } from '@/lib/relatorio-csv';
import { aprovarSoExtrato } from '@/lib/conciliacao-extrato';

const CONTA = 'AUGUSTO CORREA / 26809-7';
/** Banco simulado: só o necessário para a gravação do extrato (existentes no período, contas e upsert). */
function fakeDb() {
  const linhas = new Map<string, any>();
  const from = (tabela: string) => {
    const f: { padrao?: string; de?: string; ate?: string; ultimo?: string } = {};
    const q: any = {
      select: () => q, order: () => q,
      ilike: (_c: string, v: string) => { f.padrao = v; return q; },
      gte: (_c: string, v: string) => { f.de = v; return q; },
      lte: (_c: string, v: string) => { f.ate = v; return q; },
      gt: (_c: string, v: string) => { f.ultimo = v; return q; },
      limit: async (n: number) => {
        if (tabela !== 'movimentos') return { data: [], error: null };
        const re = new RegExp(`^${String(f.padrao).replace(/\\([%_\\])/g, '$1').replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`, 'i');
        const lista = [...linhas.values()].filter(d => re.test(String(d.banco)) && String(d.dataPagamento) >= f.de! && String(d.dataPagamento) <= f.ate!);
        const ordenada = lista.sort((x, y) => String(x.id).localeCompare(String(y.id))).filter(d => !f.ultimo || String(d.id) > String(f.ultimo));
        return { data: ordenada.slice(0, n).map(d => ({ id: d.id, dados: d })), error: null };
      },
      upsert: async (rows: any[]) => { for (const r of rows) if (!linhas.has(r.id)) linhas.set(r.id, { ...r.dados, id: r.id }); return { error: null }; },
      then: (ok: any, ko: any) => Promise.resolve({ data: [], error: null }).then(ok, ko),
    };
    return q;
  };
  return { db: { from, auth: { getUser: async () => ({ data: { user: { email: 'analista@teste' } } }) } }, linhas };
}

const extrato = (id: string, extra: Record<string, unknown> = {}) => ({
  id, origem: 'extrato', banco: CONTA, dataPagamento: '2026-11-10', dataLancamento: '2026-11-10', dataVencimento: '2026-11-10',
  valor: -50, item: `LANCAMENTO TESTE ${id}`, documentoBanco: { documento: `D${id}` }, ...extra,
});

describe('regra "a classificar" (pura)', () => {
  it('sem classificação ganha a marca; com classificação não', () => {
    expect(marcarSemClassificacao({ id: '1', classificacao: '' })).toMatchObject({ aClassificar: true, classificacao: '', planoContas: '' });
    expect(marcarSemClassificacao({ id: '2', classificacao: 'DESPESAS' })).not.toHaveProperty('aClassificar');
  });
  it('escolher classificação tira a marca; atualização sem classificação não mexe', () => {
    expect(atualizacaoComClassificacao({ classificacao: 'DESPESAS', planoContas: 'Energia' })).toMatchObject({ aClassificar: false });
    expect(atualizacaoComClassificacao({ valor: 10 } as any)).not.toHaveProperty('aClassificar');
  });
  it('aprovar sozinha uma linha de extrato sem classificação é bloqueado; pares e classificadas não', () => {
    expect(aprovacaoBloqueadaSemClassificacao({ origem: 'extrato', classificacao: '', aClassificar: true })).toBe(true);
    expect(aprovacaoBloqueadaSemClassificacao({ origem: 'extrato', classificacao: 'DESPESAS' })).toBe(false);
    expect(aprovacaoBloqueadaSemClassificacao({ origem: 'manual', classificacao: '' })).toBe(false);
    expect(aClassificarDe({ aClassificar: true, classificacao: '' })).toBe(true);
    expect(aClassificarDe({ aClassificar: true, classificacao: 'DESPESAS' })).toBe(false);
    expect(classificacaoExibida({ classificacao: '' })).toBe(ROTULO_A_CLASSIFICAR);
  });
  it('a aprovação de extrato ainda exige classificação e plano no serviço', () => {
    expect(() => aprovarSoExtrato(extrato('9') as any, '', '', [])).toThrow(/Escolha a classificação/);
  });
});

describe('envio do extrato: classificadas + sem classificação', () => {
  it('envia todas; as sem classificação ficam marcadas "a classificar"; as classificadas não', async () => {
    const f = fakeDb();
    const linhas = [
      extrato('a1', { classificacao: 'DESPESAS', planoContas: 'Energia' }),
      extrato('a2', { classificacao: 'DESPESAS', planoContas: 'Energia' }),
      extrato('a3', { classificacao: '', planoContas: '' }),
      extrato('a4', { classificacao: '', planoContas: '' }),
    ];
    const r = await executarGravarLinhasExtrato(f.db, { linhas });
    expect(r.gravadas.sort()).toEqual(['a1', 'a2', 'a3', 'a4']);
    expect(f.linhas.get('a1')).toMatchObject({ classificacao: 'DESPESAS', planoContas: 'Energia' });
    expect(f.linhas.get('a1')).not.toHaveProperty('aClassificar');
    expect(f.linhas.get('a3')).toMatchObject({ classificacao: '', planoContas: '', aClassificar: true });
    expect(f.linhas.get('a4')).toMatchObject({ aClassificar: true });
  });
});

describe('exportação e relatório mostram "A CLASSIFICAR"', () => {
  it('ANALITICO: lançamento sem classificação sai com "A CLASSIFICAR"; com classificação, a própria', () => {
    const base = { dataVencimento: '2026-11-10', dataPagamento: '2026-11-12', valor: 100, banco: 'Bradesco 123', planoContas: '', item: 'X', formaPagamento: '', filial: 'Filial - Bragança', empresaNome: 'RA' };
    expect(linhaLancamento({ ...base, classificacao: '', aClassificar: true }, 'lancamentos')[1]).toBe('A CLASSIFICAR');
    expect(linhaLancamento({ ...base, classificacao: 'DESPESAS' }, 'lancamentos')[1]).toBe('DESPESAS');
  });
  it('relatório CSV: a linha sem classificação aparece com "A CLASSIFICAR" e continua nos totais do extrato', () => {
    const m = { id: 'x', dataLancamento: '2026-11-10', dataVencimento: '2026-11-10', dataPagamento: '2026-11-10', valor: -50, banco: CONTA,
      origem: 'extrato', classificacao: '', aClassificar: true, fluxo: 'SAÍDA', item: 'X', status: 'conciliado' };
    const csv = csvRelatorio([m], false);
    expect(csv).toContain('A CLASSIFICAR');
  });
});
