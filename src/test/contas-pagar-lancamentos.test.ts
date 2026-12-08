import { describe, it, expect } from 'vitest';
import { buscarLancamentosDoFiltro, buscarComCache, buscarCompletos, buscarLancamentosLeves, entraNaChave, lancamentoLeve, CAMPOS_RAROS, FILTRO_SEM_VINCULO_EXTRATO, TAMANHO_PAGINA_LANCAMENTOS } from '@/lib/contas-pagar-lancamentos';

const SO_DESPESA = ['not dados->>classificacao ilike *RECEITA*', 'not dados->>classificacao ilike *REPASSES ( C )*'];

/** Banco simulado: registra os filtros de cada consulta e pagina por range, como o PostgREST. */
function bancoComLinhas(total: number) {
  const consultas: { filtros: string[]; faixa: [number, number] }[] = [];
  const linhas = Array.from({ length: total }, (_, i) => ({ id: String(i + 1).padStart(5, '0'), dados: { item: `L${i + 1}` } }));
  const db: any = {
    from: () => {
      const filtros: string[] = [];
      const q: any = {
        select: () => q,
        not: (c: string, op: string, v: unknown) => { filtros.push(`not ${c} ${op} ${v}`); return q; },
        or: (f: string) => { filtros.push(`or ${f}`); return q; },
        gte: (c: string, v: string) => { filtros.push(`gte ${c} ${v}`); return q; },
        lte: (c: string, v: string) => { filtros.push(`lte ${c} ${v}`); return q; },
        order: () => q,
        range: (a: number, b: number) => {
          consultas.push({ filtros: [...filtros], faixa: [a, b] });
          return Promise.resolve({ data: linhas.slice(a, b + 1), error: null });
        },
      };
      return q;
    },
  };
  return { db, consultas };
}

describe('leitura paginada pela chave', () => {
  it('pagina de 1000 em 1000 até a última página curta', async () => {
    const { db, consultas } = bancoComLinhas(TAMANHO_PAGINA_LANCAMENTOS + 3);
    const r = await buscarLancamentosDoFiltro(db, { campo: 'dataVencimento', tudo: false, de: '2026-12-01', ate: '2026-12-31' });
    expect(r).toHaveLength(TAMANHO_PAGINA_LANCAMENTOS + 3);
    expect(consultas.map(c => c.faixa)).toEqual([[0, 999], [1000, 1999]]);
    expect(consultas[0]!.filtros).toEqual(['gte dados->>dataVencimento 2026-12-01', 'lte dados->>dataVencimento 2026-12-31', ...SO_DESPESA]);
  });

  it('pela data de pagamento, com o intervalo do pagamento', async () => {
    const { db, consultas } = bancoComLinhas(2);
    await buscarLancamentosDoFiltro(db, { campo: 'dataPagamento', tudo: false, de: '2026-11-01', ate: '2026-11-30' });
    expect(consultas[0]!.filtros).toEqual(['gte dados->>dataPagamento 2026-11-01', 'lte dados->>dataPagamento 2026-11-30', ...SO_DESPESA]);
  });

  it('Tudo: sem intervalo, só com a data preenchida', async () => {
    const { db, consultas } = bancoComLinhas(1);
    await buscarLancamentosDoFiltro(db, { campo: 'dataVencimento', tudo: true });
    expect(consultas[0]!.filtros).toEqual(['not dados->>dataVencimento is null', ...SO_DESPESA]);
  });

  it('devolve as linhas com o id como texto', async () => {
    const { db } = bancoComLinhas(2);
    const r = await buscarLancamentosDoFiltro(db, { campo: 'dataVencimento', tudo: true });
    expect(r[0]).toEqual({ item: 'L1', id: '00001' });
  });
});

describe('leitura em paralelo com a contagem', () => {
  it('com a contagem da primeira página, pede as demais juntas e não repete ids', async () => {
    const total = TAMANHO_PAGINA_LANCAMENTOS * 3 + 5;
    const linhas = Array.from({ length: total }, (_, i) => ({ id: i + 1, dados: {} }));
    const faixas: [number, number][] = []; const contagens: boolean[] = [];
    let abertas = 0; let maxAbertas = 0;
    const db: any = { from: () => {
      let contar = false;
      const q: any = {
        select: (_c: string, o?: { count?: string }) => { contar = !!o?.count; return q; },
        not: () => q, gte: () => q, lte: () => q, order: () => q,
        range: async (a: number, b: number) => {
          faixas.push([a, b]); contagens.push(contar);
          abertas++; maxAbertas = Math.max(maxAbertas, abertas); await Promise.resolve(); abertas--;
          return { data: linhas.slice(a, b + 1), error: null, count: contar ? total : null };
        },
      };
      return q;
    } };
    const r = await buscarLancamentosDoFiltro(db, { campo: 'dataVencimento', tudo: false, de: '2026-12-01', ate: '2026-12-31' });
    expect(r).toHaveLength(total);
    expect(new Set(r.map(m => m.id)).size).toBe(total);
    expect(faixas).toEqual([[0, 999], [1000, 1999], [2000, 2999], [3000, 3999]]);
    expect(contagens).toEqual([true, false, false, false]); // só a primeira conta
    expect(maxAbertas).toBe(3); // as três seguintes ao mesmo tempo
  });
});

describe('cache por filtro e versão dos dados', () => {
  it('mesma chave e mesma versão não relê; versão nova relê', async () => {
    const { db, consultas } = bancoComLinhas(1);
    const chave = { campo: 'dataVencimento' as const, tudo: true };
    const versaoA = {}; const versaoB = {};
    await buscarComCache(db, chave, versaoA);
    await buscarComCache(db, chave, versaoA);
    expect(consultas).toHaveLength(2); // lista leve: campos comuns + campos raros
    await buscarComCache(db, chave, versaoB);
    expect(consultas).toHaveLength(4);
  });
});

describe('lista leve (só os campos da tela)', () => {
  /** Banco simulado que responde como o PostgREST a cada select: comuns (apelido = campo) ou raros (r0…, s0…). */
  function bancoLeve(linhas: { id: string; dados: any }[]) {
    const selects: { campos: string; filtros: string[] }[] = [];
    const db: any = {
      from: () => {
        let campos = ''; const filtros: string[] = [];
        const q: any = {
          select: (c: string) => { campos = c; return q; },
          not: (c: string, op: string, v: unknown) => { filtros.push(`not ${c} ${op} ${v}`); return q; },
          gte: () => q, lte: () => q, order: () => q,
          or: (f: string) => { filtros.push(`or ${f}`); return q; },
          range: () => {
            selects.push({ campos, filtros });
            const pedidos = campos.split(', ').map(x => x.split(':'));
            const raros = campos.includes('r0:');
            const data = linhas
              .filter(l => !raros || CAMPOS_RAROS.some(c => l.dados[c] !== undefined) || l.dados.sisgp !== undefined)
              .map(l => Object.fromEntries(pedidos.map(([apelido, caminho]) => {
                if (!caminho) return [apelido, l.id];
                const v = caminho.split('->').slice(1).reduce((o: any, k) => (o == null ? undefined : o[k]), l.dados);
                return [apelido, v === undefined ? null : v];
              })));
            return Promise.resolve({ data, error: null });
          },
        };
        return q;
      },
    };
    return { db, selects };
  }

  it('não pede o JSON inteiro; junta comuns e raros pelo id; campo ausente fica ausente; sisgp só com os selos', async () => {
    const { db, selects } = bancoLeve([
      { id: '1', dados: { item: 'A', valor: 10, classificacao: 'DESPESAS', conciliadoEm: 'x', historicoBanco: 'y', centroCusto: 'z' } },
      { id: '2', dados: { item: 'B', valor: 20, classificacao: 'DESPESAS', marcadoPagamento: true, historicoEnvio: [{ tipo: 'enviado' }],
        sisgp: { planoConferir: true, natureza: 'grande', extras: { lancadoPor: 'Ana', outro: 1 } } } },
    ]);
    const r = await buscarLancamentosLeves(db, { campo: 'dataVencimento', tudo: false, de: '2026-11-01', ate: '2026-11-30' });
    expect(selects.every(s => !/\bdados\b(?!->)/.test(s.campos))).toBe(true); // nunca "id, dados"
    expect(selects.every(s => s.filtros.includes(`or ${FILTRO_SEM_VINCULO_EXTRATO}`))).toBe(true);
    expect(r).toEqual([
      { id: '1', item: 'A', valor: 10, classificacao: 'DESPESAS' },
      { id: '2', item: 'B', valor: 20, classificacao: 'DESPESAS', marcadoPagamento: true, historicoEnvio: [{ tipo: 'enviado' }],
        sisgp: { planoConferir: true, extras: { lancadoPor: 'Ana' } } },
    ]);
  });

  it('lancamentoLeve recorta o lançamento completo no mesmo formato', () => {
    expect(lancamentoLeve({ id: 7, item: 'A', conciliadoPor: 'x', lote: 'L', sisgp: { valorEstimado: true, natureza: 'n' } }))
      .toEqual({ id: '7', item: 'A', lote: 'L', sisgp: { valorEstimado: true } });
  });

  it('entraNaChave segue os filtros do servidor (data, despesa, não pagos, vínculo do extrato)', () => {
    const c = { campo: 'dataVencimento' as const, tudo: false, de: '2026-11-01', ate: '2026-11-30' };
    const m = { dataVencimento: '2026-11-10', classificacao: 'DESPESAS FIXAS' };
    expect(entraNaChave(m, c)).toBe(true);
    expect(entraNaChave({ ...m, dataVencimento: '2026-12-01' }, c)).toBe(false);
    expect(entraNaChave({ ...m, classificacao: 'RECEITAS' }, c)).toBe(false);
    expect(entraNaChave({ ...m, classificacao: 'Repasses ( c )' }, c)).toBe(false);
    expect(entraNaChave({ dataVencimento: '2026-11-10' }, c)).toBe(false); // sem classificação
    expect(entraNaChave({ ...m, origem: 'extrato', vinculadoA: 'x' }, c)).toBe(false);
    const naoPagos = { campo: 'dataVencimento' as const, tudo: true, naoPagos: true as const };
    expect(entraNaChave(m, naoPagos)).toBe(true);
    expect(entraNaChave({ ...m, dataPagamento: '2026-11-11' }, naoPagos)).toBe(false);
    expect(entraNaChave({ ...m, dataPagamento: '' }, naoPagos)).toBe(true);
    expect(entraNaChave({ ...m, situacaoPagamento: 'cancelada' }, naoPagos)).toBe(false);
  });

  it('buscarCompletos lê id + dados em lotes de 200 ids', async () => {
    const lotes: string[][] = [];
    const db: any = { from: () => ({ select: (c: string) => ({ in: (_: string, ids: string[]) => { expect(c).toBe('id, dados'); lotes.push(ids); return Promise.resolve({ data: ids.map(id => ({ id, dados: { item: id } })), error: null }); } }) }) };
    const ids = Array.from({ length: 450 }, (_, i) => String(i));
    const r = await buscarCompletos(db, [...ids, '1']);
    expect(lotes.map(l => l.length)).toEqual([200, 200, 50]);
    expect(r.size).toBe(450);
    expect(r.get('3')).toEqual({ item: '3', id: '3' });
  });
});
