import { describe, it, expect, vi, beforeEach } from 'vitest';

// A execução automática (endpoint /api/ixc/sincronizar-agendado e pg_cron) NUNCA lê nem grava recebimentos, mesmo com a
// trava da gravação manual ligada (GRAVACAO_IXC.receitas = true). Estes testes travam isso.
const sf = vi.hoisted(() => ({ planoDoAcesso: vi.fn(), gravarOperacoes: vi.fn() }));
vi.mock('@/lib/ixc-sincronizacao.functions', async orig => ({
  ...(await orig<typeof import('@/lib/ixc-sincronizacao.functions')>()),
  planoDoAcesso: sf.planoDoAcesso,
  gravarOperacoes: sf.gravarOperacoes,
  comTrava: async (_db: unknown, _acesso: unknown, fn: () => Promise<unknown>) => fn(),
}));

import { GRAVACAO_IXC } from '@/lib/ixc-sincronizacao';
import { RECURSO } from '@/lib/ixc-campos';
import { executarSincronizacaoAutomatica, TRAVAS_AGENDA } from '@/lib/ixc-agenda.functions';
import { TIPO_AGENDA } from '@/lib/ixc-agenda';

// Banco simulado: a configuração das DESPESAS diz "ligada"; a dos recebimentos não existe (padrão desligado).
const db = {
  from: () => {
    let tipo = '';
    const q: any = {
      select: () => q, eq: (c: string, v: string) => { if (c === 'tipo') tipo = v; return q; },
      insert: async () => ({ error: null }),
      then: (ok: any) => Promise.resolve({ data: tipo === TIPO_AGENDA ? [{ dados: { automatica: true, pausada: false } }] : [], error: null }).then(ok),
    };
    return q;
  },
};

const plano = () => ({
  leitura: { modo: 'mes', periodo: null, lidos: 2 },
  leituras: [],
  completoBaixas: false,
  vinculoConcluido: true,
  completo: true,
  pendencias: [],
  conflitos: [],
  diferencasInformativas: [],
  vinculo: undefined,
  situacoes: [],
  operacoes: [
    { id: 'd1', recurso: RECURSO.apagar, tipo: 'criar', ixcId: '1', descricao: 'Despesa', dados: { banco: 'BB' } },
    { id: 'r1', recurso: RECURSO.baixas, tipo: 'criar', ixcId: '2', descricao: 'Recebimento em dinheiro', dados: { banco: 'CAIXA' } },
  ],
});

describe('execução automática do IXC não grava recebimentos', () => {
  beforeEach(() => {
    sf.planoDoAcesso.mockReset();
    sf.gravarOperacoes.mockReset();
    sf.planoDoAcesso.mockResolvedValue(plano());
    sf.gravarOperacoes.mockImplementation(async (_db: unknown, ops: { id: string }[]) => ({ gravadas: ops.length, falhas: [] }));
  });

  it('a trava da gravação manual está ligada, mas a da execução automática não libera recebimentos', () => {
    expect(GRAVACAO_IXC.receitas).toBe(true);
    expect(TRAVAS_AGENDA).toEqual({ despesas: true, receitas: false });
  });

  it('a leitura automática não traz recebimentos (comRecebimentos = false)', async () => {
    await executarSincronizacaoAutomatica(db as any, 'ibl', {} as any, vi.fn() as any, { agora: () => '2026-11-25T12:00:00.000Z', modo: 'mes' });
    expect(sf.planoDoAcesso).toHaveBeenCalledTimes(1);
    const args = sf.planoDoAcesso.mock.calls[0]!;
    expect(args[6]).toBe('mes');
    expect(args[7]).toBe(false);
  });

  it('a gravação automática recebe só despesas, mesmo com um recebimento no plano, e com as travas da agenda', async () => {
    const r = await executarSincronizacaoAutomatica(db as any, 'ibl', {} as any, vi.fn() as any, { agora: () => '2026-11-25T12:00:00.000Z', modo: 'mes' });
    expect(sf.gravarOperacoes).toHaveBeenCalledTimes(1);
    const [, ops, , travas] = sf.gravarOperacoes.mock.calls[0]!;
    expect((ops as { recurso: string }[]).map(o => o.recurso)).toEqual([RECURSO.apagar]);
    expect(travas).toEqual({ despesas: true, receitas: false });
    expect(r.status).toBe('ok');
    expect(r.criados).toBe(1);
  });

  it('um recebimento nunca chega ao gravador, mesmo que a leitura o devolvesse', async () => {
    sf.planoDoAcesso.mockResolvedValue({ ...plano(), operacoes: plano().operacoes.filter(o => o.recurso === RECURSO.baixas) });
    await executarSincronizacaoAutomatica(db as any, 'mlnet', {} as any, vi.fn() as any, { agora: () => '2026-11-25T12:00:00.000Z', modo: 'completa' });
    const ops = (sf.gravarOperacoes.mock.calls[0]?.[1] ?? []) as unknown[];
    expect(ops).toEqual([]);
  });
});
