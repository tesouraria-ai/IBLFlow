import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Recebimentos automáticos (interruptor por acesso, padrão desligado). A execução agendada grava recebimentos com as
// mesmas regras da gravação manual: criar e atualizar valor; estorno só com título "A"; título "R" vira pendência;
// leitura incompleta, volume anormal, prazo ou erro não gravam recebimentos e não afetam as despesas.
const sf = vi.hoisted(() => ({ planoDoAcesso: vi.fn(), gravarOperacoes: vi.fn() }));
vi.mock('@/lib/ixc-sincronizacao.functions', async orig => ({
  ...(await orig<typeof import('@/lib/ixc-sincronizacao.functions')>()),
  planoDoAcesso: sf.planoDoAcesso,
  gravarOperacoes: sf.gravarOperacoes,
  comTrava: async (_db: unknown, _acesso: unknown, fn: () => Promise<unknown>) => fn(),
}));

import { RECURSO } from '@/lib/ixc-campos';
import { planejarSincronizacao, type EntradaPlano, type RegistroApp } from '@/lib/ixc-sincronizacao';
import { executarSincronizacaoAutomatica } from '@/lib/ixc-agenda.functions';
import { TIPO_AGENDA, TIPO_AGENDA_RECEITAS, TIPO_EXECUCAO, PRAZO_EXECUCAO_MS } from '@/lib/ixc-agenda';

const AGORA = () => '2026-11-25T12:00:00.000Z';
type Cfg = { despesas?: { automatica: boolean; pausada?: boolean }; receitas?: { automatica: boolean; pausada?: boolean } };
/** Banco simulado: configuração por tipo (padrão: despesas ligadas, recebimentos desligados) e os registros de execução. */
function bancoDe(cfg: Cfg = { despesas: { automatica: true } }) {
  const execucoes: any[] = [];
  const db = {
    from: () => {
      let tipo = ''; let op: 'select' | 'insert' = 'select';
      const q: any = {
        select: () => { op = 'select'; return q; },
        eq: (c: string, v: string) => { if (c === 'tipo') tipo = v; return q; },
        insert: async (linha: any) => { if (linha.tipo === TIPO_EXECUCAO) execucoes.push(linha.dados); return { error: null }; },
        then: (ok: any) => {
          const c = tipo === TIPO_AGENDA ? cfg.despesas : tipo === TIPO_AGENDA_RECEITAS ? cfg.receitas : undefined;
          const data = tipo === TIPO_EXECUCAO ? execucoes.map(d => ({ dados: d })) : c ? [{ dados: { automatica: c.automatica, pausada: c.pausada === true } }] : [];
          return Promise.resolve({ data, error: null }).then(ok);
        },
      };
      void op;
      return q;
    },
  };
  return { db, execucoes };
}
const ops = (...lista: any[]) => lista;
const baixaCriar = { tipo: 'criar', id: 'ixc-ibl-fn_areceber_baixas-1', recurso: RECURSO.baixas, ixcId: '1', descricao: 'Rec. x', valor: 30, versao: null, dados: { banco: 'CAIXA' } };
const baixaAtualizar = { tipo: 'atualizar', id: 'ixc-ibl-fn_areceber_baixas-2', recurso: RECURSO.baixas, ixcId: '2', descricao: 'Rec. y', valor: 40, versao: 'v1', dados: { banco: 'CAIXA' } };
const baixaCancelar = { tipo: 'cancelar', id: 'ixc-ibl-fn_areceber_baixas-3', recurso: RECURSO.baixas, ixcId: '3', descricao: 'Rec. z', valor: 50, versao: 'v2', dados: {} };
const despesaCriar = { tipo: 'criar', id: 'ixc-ibl-fn_apagar-9', recurso: RECURSO.apagar, ixcId: '9', descricao: 'Conta', valor: 100, versao: null, dados: { banco: 'BB' } };
const planoBase = (p: Record<string, unknown> = {}) => ({
  leitura: { modo: 'mes', periodo: null, lidos: 4 }, leituras: [], completo: true, completoBaixas: true, vinculoConcluido: true,
  operacoes: [], situacoes: [], pendencias: [], conflitos: [], diferencasInformativas: [], vinculo: undefined, ...p,
});
const gravadasCom = (recurso: string) => sf.gravarOperacoes.mock.calls.filter(c => (c[1] as any[]).some(o => o.recurso === recurso));
const rodar = (db: any, opcoes: Record<string, unknown> = {}) => executarSincronizacaoAutomatica(db, 'ibl', {} as any, vi.fn() as any, { agora: AGORA, modo: 'mes', ...opcoes });

beforeEach(() => {
  sf.planoDoAcesso.mockReset(); sf.gravarOperacoes.mockReset();
  sf.gravarOperacoes.mockImplementation(async (_db: unknown, lista: { id: string }[]) => ({ gravadas: lista.length, falhas: [] }));
});
afterEach(() => { vi.restoreAllMocks(); });

describe('interruptor dos recebimentos automáticos (padrão desligado)', () => {
  it('desligado: a leitura não traz recebimentos e nenhuma baixa é gravada', async () => {
    sf.planoDoAcesso.mockResolvedValue(planoBase({ operacoes: ops(despesaCriar, baixaCriar) }));
    const { db } = bancoDe({ despesas: { automatica: true } });
    const r = await rodar(db);
    expect(sf.planoDoAcesso.mock.calls[0]![7]).toBe(false);
    expect(gravadasCom(RECURSO.baixas)).toHaveLength(0);
    expect(r.receitas ?? null).toBeNull();
  });

  it('ligado: a leitura traz recebimentos e eles são gravados com as travas de recebimentos (despesas desligadas nessa parte)', async () => {
    sf.planoDoAcesso.mockResolvedValue(planoBase({ operacoes: ops(baixaCriar, baixaAtualizar) }));
    const { db } = bancoDe({ despesas: { automatica: false }, receitas: { automatica: true } });
    const r = await rodar(db);
    expect(sf.planoDoAcesso.mock.calls[0]![7]).toBe(true);
    const chamada = gravadasCom(RECURSO.baixas)[0]!;
    expect((chamada[1] as any[]).map(o => o.tipo)).toEqual(['criar', 'atualizar']);
    expect(chamada[3]).toEqual({ despesas: false, receitas: true });
    expect(r.receitas).toMatchObject({ status: 'ok', criados: 1, atualizados: 1, estornados: 0 });
  });

  it('pausado: não lê nem grava recebimentos, mesmo ligado', async () => {
    sf.planoDoAcesso.mockResolvedValue(planoBase({ operacoes: ops(baixaCriar) }));
    const { db } = bancoDe({ despesas: { automatica: true }, receitas: { automatica: true, pausada: true } });
    await rodar(db);
    expect(sf.planoDoAcesso.mock.calls[0]![7]).toBe(false);
    expect(gravadasCom(RECURSO.baixas)).toHaveLength(0);
  });
});

describe('estorno e pendências dos recebimentos (regras do planejador)', () => {
  const recebido = (i: number, idReceber: string): RegistroApp => ({ id: `r${i}`, updated_at: 'v0', dados: {
    dataLancamento: '2026-11-05', item: `Rec. cliente ${i}`, status: 'conciliado', origem: 'manual',
    ixc: { acesso: 'ibl', recurso: RECURSO.baixas, id: String(i), idReceber, documento: `D${i}` },
  } });
  const entrada = (p: Partial<EntradaPlano>): EntradaPlano => ({
    acesso: 'ibl', agora: '2026-11-22T10:00:00Z', titulos: [], titulosCompletos: true, baixas: [], baixasCompletas: true, errosLeitura: [],
    inicioReceitas: { 'IBL NET': '2026-11-01', 'NET PARA': '2026-11-01', 'ML NET': '2026-11-01' }, fornecedores: new Map(), planosIxc: new Map(),
    empresasApp: ['IBL NET', 'NET PARA'], planosApp: [], deParaPlanos: new Map(), bancosApp: [], existentes: [], candidatosVinculo: [],
    vinculoConcluido: true, receitasLidas: true, corteBaixas: '2026-11-01', ...p,
  } as EntradaPlano);

  it('título "A" (estornado no IXC): cancela o recebimento com a observação de estorno', () => {
    // base de 100 gravados: 1 estorno = 1%, dentro do limite de 2%
    const base = Array.from({ length: 100 }, (_, i) => recebido(i + 1, String(900 + i + 1)));
    const plano = planejarSincronizacao(entrada({ existentes: base, statusTitulos: { '901': 'A' } }));
    const cancelar = plano.operacoes.filter(o => o.recurso === RECURSO.baixas && o.tipo === 'cancelar');
    expect(cancelar).toHaveLength(1);
    expect(cancelar[0]!.dados).toMatchObject({ status: 'rejeitado', observacao: expect.stringMatching(/^estornado no IXC em /) });
  });

  it('título "R" (baixa alterada): pendência "conferir", nunca cancela sozinho', () => {
    const plano = planejarSincronizacao(entrada({ existentes: [recebido(1, '901')], statusTitulos: { '901': 'R' } }));
    expect(plano.operacoes.some(o => o.recurso === RECURSO.baixas && o.tipo === 'cancelar')).toBe(false);
    expect(plano.pendencias.map(p => p.motivo)).toContain('baixa alterada no IXC — conferir');
  });

  it('volume anormal: estornos acima de 2% dos gravados (ou de 20) → nenhum estorno, pendência "volume anormal"', () => {
    const gravados = Array.from({ length: 10 }, (_, i) => recebido(i + 1, String(900 + i + 1)));
    const plano = planejarSincronizacao(entrada({ existentes: gravados, statusTitulos: { '901': 'A', '902': 'A' } }));
    expect(plano.operacoes.some(o => o.recurso === RECURSO.baixas && o.tipo === 'cancelar')).toBe(false);
    expect(plano.pendencias.filter(p => p.motivo.startsWith('volume anormal'))).toHaveLength(2);
  });

  it('volume dentro do limite (2 de 100 = 2%): os estornos são gravados', () => {
    const gravados = Array.from({ length: 100 }, (_, i) => recebido(i + 1, String(900 + i + 1)));
    const plano = planejarSincronizacao(entrada({ existentes: gravados, statusTitulos: { '901': 'A', '902': 'A' } }));
    expect(plano.operacoes.filter(o => o.recurso === RECURSO.baixas && o.tipo === 'cancelar')).toHaveLength(2);
  });
});

describe('travas da execução agendada', () => {
  it('leitura de recebimentos incompleta: nenhuma baixa é gravada nesta execução, e avisa', async () => {
    sf.planoDoAcesso.mockResolvedValue(planoBase({ completoBaixas: false, operacoes: ops(despesaCriar, baixaCriar, baixaCancelar) }));
    const { db } = bancoDe({ despesas: { automatica: true }, receitas: { automatica: true } });
    const r = await rodar(db);
    expect(gravadasCom(RECURSO.baixas)).toHaveLength(0);
    expect(r.receitas).toMatchObject({ status: 'leitura_incompleta' });
    expect(sf.gravarOperacoes.mock.calls.some(c => (c[1] as any[]).some(o => o.recurso === RECURSO.apagar))).toBe(true); // despesas seguem
  });

  it('falha ao gravar recebimentos não desfaz nem impede as despesas da mesma execução', async () => {
    sf.planoDoAcesso.mockResolvedValue(planoBase({ operacoes: ops(despesaCriar, baixaCriar) }));
    sf.gravarOperacoes.mockImplementation(async (_db: unknown, lista: any[]) => {
      if (lista.some(o => o.recurso === RECURSO.baixas)) throw new Error('falha no servidor');
      return { gravadas: lista.length, falhas: [] };
    });
    const { db, execucoes } = bancoDe({ despesas: { automatica: true }, receitas: { automatica: true } });
    const r = await rodar(db);
    expect(r).toMatchObject({ status: 'ok', criados: 1 });                // despesas gravadas
    expect(r.receitas).toMatchObject({ status: 'erro_gravacao' });
    expect(execucoes[0]).toMatchObject({ status: 'ok', criados: 1 });
  });

  it('falha na leitura de recebimentos (erro no recurso) não afeta as despesas', async () => {
    sf.planoDoAcesso.mockResolvedValue(planoBase({
      operacoes: ops(despesaCriar),
      leituras: [{ recurso: RECURSO.baixas, papel: 'principal', resultado: 'erro', erro: 'tempo esgotado' }],
      completoBaixas: false,
    }));
    const { db } = bancoDe({ despesas: { automatica: true }, receitas: { automatica: true } });
    const r = await rodar(db);
    expect(r).toMatchObject({ status: 'ok', criados: 1 });
    expect(r.receitas).toMatchObject({ status: 'erro_leitura' });
    expect(gravadasCom(RECURSO.baixas)).toHaveLength(0);
  });

  it('prazo: a leitura de recebimentos recebe o limite de 240 s; se o prazo passou antes de gravar, ficam para a próxima', async () => {
    const t0 = 1_800_000_000_000;
    let chamada = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => (chamada++ === 0 ? t0 : t0 + PRAZO_EXECUCAO_MS + 10_000));
    sf.planoDoAcesso.mockResolvedValue(planoBase({ operacoes: ops(despesaCriar, baixaCriar) }));
    const { db, execucoes } = bancoDe({ despesas: { automatica: true }, receitas: { automatica: true } });
    const r = await rodar(db);
    expect(sf.planoDoAcesso.mock.calls[0]![9]).toMatchObject({ prazoRecebimentosMs: t0 + PRAZO_EXECUCAO_MS });
    expect(gravadasCom(RECURSO.baixas)).toHaveLength(0);
    expect(r.receitas).toMatchObject({ status: 'prazo' });
    expect(execucoes[0]!.tempos).toMatchObject({ totalMs: expect.any(Number) });
  });

  it('histórico: registra as contagens dos recebimentos e os tempos de cada parte', async () => {
    sf.planoDoAcesso.mockResolvedValue(planoBase({ operacoes: ops(despesaCriar, baixaCriar, baixaCancelar) }));
    const { db, execucoes } = bancoDe({ despesas: { automatica: true }, receitas: { automatica: true } });
    await rodar(db);
    expect(execucoes[0].receitas).toMatchObject({ status: 'ok', criados: 1, atualizados: 0, estornados: 1 });
    expect(execucoes[0].tempos).toMatchObject({ totalMs: expect.any(Number) });
  });
});
