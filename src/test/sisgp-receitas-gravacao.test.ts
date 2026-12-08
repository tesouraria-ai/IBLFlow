import { describe, it, expect, vi, beforeEach } from 'vitest';

// Banco simulado: inserts, deletes com as condições eq, e a busca (select) que devolve `lidos`. Versão atual = 'v-atual'.
const sb = vi.hoisted(() => ({ inserts: [] as any[], deletes: [] as any[], versaoAtual: 'v-atual', lidos: [] as any[], falhaEm: null as string | null, buscas: [] as string[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      select: (campos: string) => {
        sb.buscas.push(campos);
        const q: any = {};
        for (const m of ['eq', 'in', 'gte', 'lte']) q[m] = () => q;
        q.order = () => q;
        q.limit = async () => ({ data: sb.lidos, error: null }); q.gt = () => q;
        q.then = (ok: any, ko?: any) => Promise.resolve({ data: sb.lidos, error: null }).then(ok, ko);
        return q;
      },
      insert: async (linha: any) => {
        // Bloco (array) ou linha única: uma linha com a falha recusa a operação inteira, como o banco.
        const lista = Array.isArray(linha) ? linha : [linha];
        if (sb.falhaEm && lista.some(l => l.id === sb.falhaEm)) return { error: { message: 'recusado' } };
        sb.inserts.push(...lista); return { error: null };
      },
      update: () => { const q: any = {}; q.eq = () => q; q.select = async () => ({ data: [], error: null }); return q; },
      delete: () => {
        const q: any = { condicoes: {} as Record<string, unknown> };
        q.eq = (c: string, v: unknown) => { q.condicoes[c] = v; return q; };
        q.select = async () => {
          const casa = q.condicoes.updated_at === sb.versaoAtual;
          sb.deletes.push({ condicoes: q.condicoes, casou: casa });
          return { data: casa ? [{ id: q.condicoes.id }] : [], error: null };
        };
        return q;
      },
    }),
  },
}));

import { aplicarReceitasCaixa, carregarReceitasCaixaExistentes } from '@/lib/sisgp-receitas-gravacao';
import { desfazerLoteSisgp } from '@/lib/sisgp-gravacao';
import { lerReceitasCaixa, planejarReceitasCaixa, type ItemReceitaCaixa } from '@/lib/sisgp-receitas';

beforeEach(() => { sb.inserts = []; sb.deletes = []; sb.versaoAtual = 'v-atual'; sb.lidos = []; sb.falhaEm = null; sb.buscas = []; });

const FILIAIS = [{ empresa: 'RA', filial: 'Filial - Açailândia' }];
const linhas = (...ids: string[]) => lerReceitasCaixa(ids.map((id, i) => ({
  __LINHA: i + 2, data: '2026-11-16', Grupo: 'RA', filialMovimento: 'Açailândia', historico: `VENDA ${id}`, valor: 10 + i, status: 'A', tipoMovimento: 'C',
  'Forma de Pagamento': i % 2 ? 'DEPOSITO SISTEMA' : 'DINHEIRO SISTEMA', id,
})));

describe('gravação das receitas do caixa', () => {
  it('cria cada receita com o lote e o vínculo SISGP-CAIXA-REC; o lote é o mesmo para todas', async () => {
    const plano = planejarReceitasCaixa(linhas('1', '2'), { filiais: FILIAIS, existentes: [] });
    const r = await aplicarReceitasCaixa(plano.criar, '2026-11-25T12:00:00Z');
    expect(r.criadas).toBe(2);
    expect(r.falhas).toEqual([]);
    expect(sb.inserts.map(i => i.id)).toEqual(['sisgp-rec-1', 'sisgp-rec-2']);
    for (const i of sb.inserts) expect(i.dados).toMatchObject({ lote: r.lote, conciliadoCom: expect.stringMatching(/^SISGP-CAIXA-REC-/), status: 'conciliado' });
    expect(sb.inserts[1]!.dados).toMatchObject({ banco: 'Depósitos Sistema', conciliadoCom: 'SISGP-CAIXA-REC-2' });
  });

  it('uma falha não interrompe as outras e aparece na lista de falhas', async () => {
    const plano = planejarReceitasCaixa(linhas('1', '2', '3'), { filiais: FILIAIS, existentes: [] });
    sb.falhaEm = 'sisgp-rec-2';
    const r = await aplicarReceitasCaixa(plano.criar, '2026-11-25T12:00:00Z');
    expect(r.criadas).toBe(2);
    expect(r.falhas).toEqual([{ id: 'sisgp-rec-2', motivo: 'não foi possível criar' }]);
    expect(sb.inserts.map(i => i.id)).toEqual(['sisgp-rec-1', 'sisgp-rec-3']);
  });
});

describe('busca das receitas existentes: só o período, nos bancos de caixa', () => {
  it('lê o período e devolve banco, empresa, data e valor', async () => {
    sb.lidos = [{ id: 'PLAN-REC-9', dados: { banco: 'Dinheiro', empresaNome: 'RA', dataPagamento: '2026-11-16', valor: 100 } }];
    const r = await carregarReceitasCaixaExistentes('2026-11-16', '2026-11-25');
    expect(r).toEqual([{ id: 'PLAN-REC-9', banco: 'Dinheiro', empresaNome: 'RA', dataPagamento: '2026-11-16', valor: 100 }]);
    expect(sb.buscas).toHaveLength(1);
  });
});

describe('desfazer lote das receitas do caixa', () => {
  it('remove só as receitas do lote conciliadas com o caixa SISGP; as do analista e do extrato ficam', async () => {
    sb.lidos = [
      { id: 'sisgp-rec-1', updated_at: 'v-atual', dados: { lote: 'L', status: 'conciliado', dataPagamento: '2026-11-16', conciliadoPor: 'SISGP', conciliadoCom: 'SISGP-CAIXA-REC-1' } },
      { id: 'sisgp-rec-2', updated_at: 'v-atual', dados: { lote: 'L', status: 'conciliado', dataPagamento: '2026-11-16', conciliadoPor: 'Ana', conciliadoCom: 'MANUAL-CAIXA-9' } },
      { id: 'sisgp-rec-3', updated_at: 'v-atual', dados: { lote: 'L', status: 'conciliado', dataPagamento: '2026-11-16', conciliadoPor: 'SISGP', conciliadoCom: 'extrato-7' } },
    ];
    const r = await desfazerLoteSisgp('L');
    expect(r.removidas).toBe(1);
    expect(sb.deletes.map(d => d.condicoes.id)).toEqual(['sisgp-rec-1']);
    expect(r.falhas.map(f => f.id)).toEqual(['sisgp-rec-2', 'sisgp-rec-3']);
  });

  it('desfazer depois de gravar: o lote criado pela importação sai inteiro', async () => {
    const plano = planejarReceitasCaixa(linhas('1', '2'), { filiais: FILIAIS, existentes: [] });
    const { lote } = await aplicarReceitasCaixa(plano.criar, '2026-11-25T12:00:00Z');
    sb.lidos = sb.inserts.map(i => ({ id: i.id, updated_at: 'v-atual', dados: i.dados }));
    const r = await desfazerLoteSisgp(lote);
    expect(r.removidas).toBe(2);
    expect(sb.deletes.map(d => d.condicoes.id).sort()).toEqual(['sisgp-rec-1', 'sisgp-rec-2']);
  });
});

describe('reimportar o mesmo arquivo depois de gravar: nada de novo', () => {
  it('as receitas gravadas viram "já existe" e a prévia não cria de novo', async () => {
    const plano = planejarReceitasCaixa(linhas('1', '2'), { filiais: FILIAIS, existentes: [] });
    await aplicarReceitasCaixa(plano.criar, '2026-11-25T12:00:00Z');
    const existentes = sb.inserts.map(i => ({ id: i.id, banco: i.dados.banco, empresaNome: i.dados.empresaNome, dataPagamento: i.dados.dataPagamento, valor: i.dados.valor }));
    const segunda = planejarReceitasCaixa(linhas('1', '2'), { filiais: FILIAIS, existentes });
    expect(segunda.criar).toHaveLength(0);
    expect(segunda.jaExiste).toHaveLength(2);
    expect(segunda.totais.jaExiste).toBe(2);
  });
});
