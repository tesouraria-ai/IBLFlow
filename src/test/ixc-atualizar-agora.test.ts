import { describe, it, expect, vi, beforeEach } from 'vitest';

// "Atualizar agora" (admin): a MESMA execução da agendada, sem prévia, em segundo plano. Respeita os interruptores
// (despesas e recebimentos), a pausa e a trava do acesso; registra origem e autor. Banco simulado em memória.
const sf = vi.hoisted(() => ({ planoDoAcesso: vi.fn(), gravarOperacoes: vi.fn() }));
vi.mock('@/lib/ixc-sincronizacao.functions', async orig => ({
  ...(await orig<typeof import('@/lib/ixc-sincronizacao.functions')>()),
  planoDoAcesso: sf.planoDoAcesso,
  gravarOperacoes: sf.gravarOperacoes,
}));

import { RECURSO } from '@/lib/ixc-campos';
import { exigirAdminAgenda, executarSincronizacaoAutomatica, iniciarAtualizacaoAgora } from '@/lib/ixc-agenda.functions';
import { ORIGEM_MANUAL, TEXTO_STATUS, TIPO_AGENDA, TIPO_AGENDA_RECEITAS, TIPO_EXECUCAO, resumoAtualizacaoAgora, type RegistroExecucao } from '@/lib/ixc-agenda';
import { idTrava } from '@/lib/ixc-sincronizacao.functions';

type Linha = { id?: string; tipo: string; dados: any; posicao?: number };
/** Tabela catalogos em memória: insert (com id opcional, id duplicado falha), select/eq, maybeSingle, delete, update. */
function banco(inicial: Linha[] = []) {
  const linhas: Linha[] = structuredClone(inicial);
  let seq = 0;
  const from = () => {
    const filtros: ((l: Linha) => boolean)[] = []; let op: 'select' | 'insert' | 'delete' | 'update' = 'select'; let payload: any; let unico = false;
    const q: any = {
      select: () => q,
      eq: (c: string, v: any) => { filtros.push(l => c === 'tipo' ? l.tipo === v : c === 'id' ? l.id === v : c === 'dados->>acesso' ? String(l.dados?.acesso ?? '') === String(v) : false); return q; },
      insert: (p: any) => { op = 'insert'; payload = p; return q; },
      delete: () => { op = 'delete'; return q; },
      update: (p: any) => { op = 'update'; payload = p; return q; },
      maybeSingle: () => { unico = true; return q; },
      then: (ok: any, ko: any) => Promise.resolve(executar()).then(ok, ko),
    };
    const executar = () => {
      const alvo = linhas.filter(l => filtros.every(f => f(l)));
      if (op === 'insert') {
        if (payload.id && linhas.some(l => l.id === payload.id)) return { data: null, error: { code: '23505', message: 'duplicate key' } };
        linhas.push(structuredClone({ ...payload, id: payload.id ?? `id-${++seq}` }));
        return { data: null, error: null };
      }
      if (op === 'delete') { for (const l of alvo) linhas.splice(linhas.indexOf(l), 1); return { data: null, error: null }; }
      if (op === 'update') { for (const l of alvo) l.dados = structuredClone(payload.dados); return { data: null, error: null }; }
      const data = alvo.map(l => structuredClone(l));
      return { data: unico ? data[0] ?? null : data, error: null };
    };
    return q;
  };
  return { db: { from, rpc: async () => ({ data: true, error: null }) } as any, linhas };
}
const cfg = (tipo: string, acesso: string, automatica: boolean, pausada = false): Linha => ({ tipo, dados: { acesso, automatica, pausada } });
const travaDe = (acesso: 'ibl' | 'mlnet', inicio: string): Linha => ({ id: idTrava(acesso), tipo: 'ixc_trava', dados: { acesso, inicio } });
const planoBase = (p: Record<string, unknown> = {}) => ({
  leitura: { modo: 'mes', periodo: null, lidos: 0 }, leituras: [], completo: true, completoBaixas: true, vinculoConcluido: true,
  operacoes: [], situacoes: [], pendencias: [], conflitos: [], diferencasInformativas: [], vinculo: undefined, ...p,
});
const despesaCriar = { tipo: 'criar', id: 'ixc-ibl-fn_apagar-9', recurso: RECURSO.apagar, ixcId: '9', descricao: 'Conta', valor: 100, versao: null, dados: { banco: 'BB' } };
const baixaCriar = { tipo: 'criar', id: 'ixc-ibl-fn_areceber_baixas-1', recurso: RECURSO.baixas, ixcId: '1', descricao: 'Rec. x', valor: 30, versao: null, dados: { banco: 'CAIXA' } };
const ADMIN = 'admin-1';
const ENV = {} as any;
const BUSCAR = vi.fn() as any;

let b: ReturnType<typeof banco>;
beforeEach(() => {
  sf.planoDoAcesso.mockReset(); sf.gravarOperacoes.mockReset();
  sf.planoDoAcesso.mockResolvedValue(planoBase());
  sf.gravarOperacoes.mockImplementation(async (_db: unknown, lista: { id: string }[]) => ({ gravadas: lista.length, falhas: [] }));
});

/** Espera uma condição (a execução roda em segundo plano). */
async function esperar(cond: () => boolean) { for (let i = 0; i < 400 && !cond(); i++) await new Promise(r => setTimeout(r, 2)); }
const registros = () => b.linhas.filter(l => l.tipo === TIPO_EXECUCAO).map(l => l.dados as RegistroExecucao);
const travaLiberada = () => !b.linhas.some(l => l.tipo === 'ixc_trava');

describe('"Atualizar agora": regras da execução', () => {
  it('chama a mesma rotina da automática, com origem manual, o autor e a trava já adquirida; não exige prévia', async () => {
    b = banco([cfg(TIPO_AGENDA, 'ibl', true)]);
    const executar = vi.fn(async () => ({ status: 'ok', criados: 0, atualizados: 0, pagos: 0, cancelados: 0, pendencias: 0, conflitos: 0, erro: null, receitas: null }) as any);
    const r = await iniciarAtualizacaoAgora(b.db, 'ibl', 'mes', ADMIN, ENV, BUSCAR, { executar });
    expect(r.status).toBe('concluida');
    expect(r.iniciadoEm).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(executar).toHaveBeenCalledWith(b.db, 'ibl', ENV, BUSCAR, expect.objectContaining({ modo: 'mes', origem: ORIGEM_MANUAL, iniciadoPor: ADMIN, travaAdquirida: true }));
    expect(sf.planoDoAcesso).not.toHaveBeenCalled(); // nada foi lido antes de iniciar: nenhuma simulação anterior é exigida
  });

  it('com as duas chaves desligadas ou com o acesso pausado, não inicia e não trava', async () => {
    b = banco([cfg(TIPO_AGENDA, 'ibl', false)]);
    const executar = vi.fn();
    expect(await iniciarAtualizacaoAgora(b.db, 'ibl', 'completa', ADMIN, ENV, BUSCAR, { executar })).toEqual({ status: 'desligada', iniciadoEm: null });
    b = banco([cfg(TIPO_AGENDA, 'ibl', true, true)]);
    expect(await iniciarAtualizacaoAgora(b.db, 'ibl', 'completa', ADMIN, ENV, BUSCAR, { executar })).toEqual({ status: 'pausada', iniciadoEm: null });
    expect(executar).not.toHaveBeenCalled();
    expect(b.linhas.some(l => l.tipo === 'ixc_trava')).toBe(false);
  });

  it('interruptor de despesas desligado e de recebimentos ligado: a execução real não grava despesas, só recebimentos', async () => {
    b = banco([cfg(TIPO_AGENDA, 'ibl', false), cfg(TIPO_AGENDA_RECEITAS, 'ibl', true)]);
    sf.planoDoAcesso.mockResolvedValue(planoBase({ operacoes: [despesaCriar, baixaCriar] }));
    const r = await iniciarAtualizacaoAgora(b.db, 'ibl', 'completa', ADMIN, ENV, BUSCAR);
    expect(r.status).toBe('concluida');
    expect(registros()).toHaveLength(1);
    expect(travaLiberada()).toBe(true);
    const gravadas = sf.gravarOperacoes.mock.calls.flatMap(c => c[1] as { recurso: string }[]);
    expect(gravadas.some(o => o.recurso === RECURSO.baixas)).toBe(true);
    expect(gravadas.some(o => o.recurso === RECURSO.apagar)).toBe(false);
  });

  it('despesas ligadas: grava criar com o autor da agenda (IXC automático) e registra a origem manual', async () => {
    b = banco([cfg(TIPO_AGENDA, 'ibl', true)]);
    sf.planoDoAcesso.mockResolvedValue(planoBase({ operacoes: [despesaCriar] }));
    const r = await iniciarAtualizacaoAgora(b.db, 'ibl', 'completa', ADMIN, ENV, BUSCAR);
    const gravadas = sf.gravarOperacoes.mock.calls.flatMap(c => c[1] as any[]);
    expect(gravadas.find(o => o.id === despesaCriar.id)?.dados?.alteradoPor).toBe('IXC (automático)');
    expect(registros()[0]).toMatchObject({ status: 'ok', criados: 1, origem: ORIGEM_MANUAL, iniciadoPor: ADMIN });
    expect(r).toMatchObject({ status: 'concluida', resumo: { status: 'ok', criados: 1 } }); // o botão recebe o resultado
  });

  it('a resposta só sai depois que a execução terminou (o botão espera; nada fica em segundo plano)', async () => {
    b = banco([cfg(TIPO_AGENDA, 'ibl', true)]);
    let terminou = false;
    const executar = vi.fn(async () => { await new Promise(r => setTimeout(r, 30)); terminou = true; return { status: 'ok', criados: 0, atualizados: 0, pagos: 0, cancelados: 0, pendencias: 0, conflitos: 0, erro: null, receitas: null } as any; });
    const r = await iniciarAtualizacaoAgora(b.db, 'ibl', 'completa', ADMIN, ENV, BUSCAR, { executar });
    expect(terminou).toBe(true);
    expect(r.status).toBe('concluida');
    expect(travaLiberada()).toBe(true);
  });

  it('trava ocupada: não inicia outra execução do acesso e informa desde quando está em andamento', async () => {
    const desde = new Date(Date.now() - 60_000).toISOString(); // trava de um minuto atrás (válida: menos de 15 min)
    b = banco([cfg(TIPO_AGENDA, 'ibl', true), travaDe('ibl', desde)]);
    const executar = vi.fn();
    const r = await iniciarAtualizacaoAgora(b.db, 'ibl', 'completa', ADMIN, ENV, BUSCAR, { executar });
    expect(r).toEqual({ status: 'ja_rodando', iniciadoEm: null, desde });
    expect(executar).not.toHaveBeenCalled();
    expect(b.linhas.some(l => l.tipo === 'ixc_trava')).toBe(true); // a trava de quem estava rodando não é mexida
  });

  it('trava vencida (mais de 15 min) não bloqueia: é substituída e a execução inicia', async () => {
    b = banco([cfg(TIPO_AGENDA, 'ibl', true), travaDe('ibl', '2026-11-25T12:00:00.000Z')]);
    const executar = vi.fn(async () => ({ status: 'ok', criados: 0, atualizados: 0, pagos: 0, cancelados: 0, pendencias: 0, conflitos: 0, erro: null, receitas: null }) as any);
    const r = await iniciarAtualizacaoAgora(b.db, 'ibl', 'completa', ADMIN, ENV, BUSCAR, { executar });
    expect(r.status).toBe('concluida');
    expect(executar).toHaveBeenCalledTimes(1);
  });

  it('duas chamadas ao mesmo tempo: só uma executa; a segunda sai na hora com "já rodando"', async () => {
    b = banco([cfg(TIPO_AGENDA, 'ibl', true)]);
    let liberar!: () => void;
    const executar = vi.fn(() => new Promise<any>(ok => { liberar = () => ok({ status: 'ok', criados: 0, atualizados: 0, pagos: 0, cancelados: 0, pendencias: 0, conflitos: 0, erro: null, receitas: null }); }));
    const primeira = iniciarAtualizacaoAgora(b.db, 'ibl', 'completa', ADMIN, ENV, BUSCAR, { executar });
    await esperar(() => executar.mock.calls.length === 1);
    const segunda = await iniciarAtualizacaoAgora(b.db, 'ibl', 'completa', ADMIN, ENV, BUSCAR, { executar });
    expect(segunda.status).toBe('ja_rodando');
    liberar();
    expect((await primeira).status).toBe('concluida');
    expect(executar).toHaveBeenCalledTimes(1);
  });

  it('falha inesperada: grava registro com status "erro" (origem e autor), devolve erro e libera a trava', async () => {
    b = banco([cfg(TIPO_AGENDA, 'ibl', true)]);
    const executar = vi.fn(async () => { throw new Error('boom'); });
    const r = await iniciarAtualizacaoAgora(b.db, 'ibl', 'completa', ADMIN, ENV, BUSCAR, { executar });
    expect(r.status).toBe('erro');
    expect(registros()[0]).toMatchObject({ acesso: 'ibl', status: 'erro', erro: 'Falha inesperada', origem: ORIGEM_MANUAL, iniciadoPor: ADMIN });
    expect(travaLiberada()).toBe(true);
  });

  it('falha ao gravar o registro de erro: a trava é liberada mesmo assim e a resposta sai', async () => {
    const base = banco([cfg(TIPO_AGENDA, 'ibl', true)]);
    const from = base.db.from;
    const comFalhaNoRegistro = { ...base.db, from: (t: string) => {
      const q = from(t); const insert = q.insert;
      q.insert = (p: any) => (p.tipo === TIPO_EXECUCAO ? { then: (ok: any, ko: any) => Promise.reject(new Error('sem registro')).then(ok, ko) } : insert(p));
      return q;
    } };
    b = { ...base, db: comFalhaNoRegistro as any };
    const executar = vi.fn(async () => { throw new Error('boom'); });
    const r = await iniciarAtualizacaoAgora(comFalhaNoRegistro as any, 'ibl', 'completa', ADMIN, ENV, BUSCAR, { executar });
    expect(r.status).toBe('erro');
    expect(travaLiberada()).toBe(true);
  });

  it('o registro sai com origem manual, o autor e um início que não é anterior ao que o botão recebeu', async () => {
    b = banco([cfg(TIPO_AGENDA, 'ibl', true)]);
    const r = await iniciarAtualizacaoAgora(b.db, 'ibl', 'mes', ADMIN, ENV, BUSCAR);
    const reg = registros()[0]!;
    expect(reg.origem).toBe(ORIGEM_MANUAL);
    expect(reg.iniciadoPor).toBe(ADMIN);
    expect(reg.modo).toBe('mes');
    expect(reg.inicio >= (r as { iniciadoEm: string }).iniciadoEm).toBe(true);
    expect(travaLiberada()).toBe(true);
  });

  it('a agendada continua sem origem (registro igual ao de antes)', async () => {
    b = banco([cfg(TIPO_AGENDA, 'ibl', true)]);
    await executarSincronizacaoAutomatica(b.db, 'ibl', ENV, BUSCAR, { modo: 'completa' });
    expect(registros()[0]!.origem).toBeUndefined();
    expect(registros()[0]!.iniciadoPor).toBeUndefined();
  });
});

describe('"Atualizar agora": só administrador', () => {
  it('recusa quem não é admin e aceita o admin', async () => {
    const naoAdmin = { supabase: { rpc: async () => ({ data: false, error: null }) }, userId: 'u' };
    const admin = { supabase: { rpc: async () => ({ data: true, error: null }) }, userId: 'a' };
    await expect(exigirAdminAgenda(naoAdmin)).rejects.toThrow(/Apenas o administrador/);
    await expect(exigirAdminAgenda(admin)).resolves.toBeUndefined();
  });
});

describe('resumo da atualização', () => {
  const base: RegistroExecucao = { acesso: 'ibl', inicio: '2026-11-25T12:00:00.000Z', fim: '2026-11-25T12:01:00.000Z', status: 'ok', modo: 'completa', periodo: null, lidos: 3,
    criados: 2, atualizados: 1, pagos: 0, cancelados: 0, pendencias: 1, conflitos: 0, informativas: 0, erro: null, origem: ORIGEM_MANUAL, iniciadoPor: ADMIN };
  it('mostra o que foi gravado, pendências e conflitos, e os recebimentos quando ligados', () => {
    const txt = resumoAtualizacaoAgora({ ...base, receitas: { status: 'ok', criados: 1, atualizados: 0, estornados: 0, pendencias: 0, erro: null } });
    expect(txt).toBe('Atualização agora (25/11 09:00) gravada: 2 criados · 1 atualizados · 0 pagos · 0 cancelados · 1 pendências · 0 conflitos · recebimentos: 1 criados, 0 atualizados, 0 estornados, 0 pendências');
  });
  it('sem gravação: diz o motivo', () => {
    expect(resumoAtualizacaoAgora({ ...base, status: 'erro_ixc', erro: 'Falha na leitura do IXC' })).toBe(`Atualização agora (25/11 09:00): ${TEXTO_STATUS.erro_ixc} · Falha na leitura do IXC`);
  });
});
