import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CACHE_PAINEL_MS, LIMITE_ANTERIOR_PAINEL_MS, RETENTATIVA_PAINEL_MS, criarCachePainel,
  obterStatusPainel, montarStatusPainel, tratarPainelStatus, comRetentativaPainel,
  type StatusPainel, type LeiturasPainel,
} from '@/lib/painel-status';
import { CARGAS_VAZIAS, resumirMes, carregarTransferenciasDoMes, carregarEmAbertoDoMes, carregarReceitasForaDoMes, carregarBaseDoAbatimento, carregarRetiradasDoMes } from '@/lib/resumo-mes';
import type { CriterioPeriodo } from '@/lib/periodo';

vi.mock('@/lib/resumo-mes', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/resumo-mes')>(),
  carregarTransferenciasDoMes: vi.fn(async () => []),
  carregarEmAbertoDoMes: vi.fn(async () => []),
  carregarReceitasForaDoMes: vi.fn(async () => []),
  carregarBaseDoAbatimento: vi.fn(async () => []),
  carregarRetiradasDoMes: vi.fn(async () => []),
}));

const inicio = Date.parse('2026-11-29T19:00:00Z');
const base = (): StatusPainel => ({
  mes: '2026-11', atualizado_em: '2026-11-29T16:00:00-03:00', calculado_em: '2026-11-29T16:00:00-03:00',
  cache: false, desatualizado: false, resultado: { receitas: 1000, despesas: 300, retiradas: 200, resultado: 500 },
  conciliacao: { total: 10, conciliados: 8, pendentes: 2, percentual: 80 }, sincronizacoes: [], alertas: [],
  extras: { aprovacoes_pendentes: 3, contas_pagar_vencidas: 0, contas_pagar_hoje: 0 }, falhas: [],
});
const leituraBase: LeiturasPainel = {
  resumo: async (_db, mes, criterio) => resumirMes([], mes, criterio, 'pagamento'),
  cargas: async () => CARGAS_VAZIAS, contas: async () => [], execucoes: async () => [], aprovacoesPendentes: async () => 0,
};
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

describe('cache do painel por mês', () => {
  it('sete chamadas simultâneas aguardam a mesma Promise e fazem um cálculo', async () => {
    const cache = criarCachePainel();
    let finalizar: (s: StatusPainel) => void = () => {};
    const calcular = vi.fn(() => new Promise<StatusPainel>(resolve => { finalizar = resolve; }));
    const promises = Array.from({ length: 7 }, () => obterStatusPainel('2026-11', calcular, () => new Date(inicio), cache));
    expect(promises.every(p => p === promises[0])).toBe(true);
    await Promise.resolve();
    expect(calcular).toHaveBeenCalledTimes(1);
    finalizar(base());
    expect((await Promise.all(promises)).every(s => s.resultado?.resultado === 500)).toBe(true);
  });
  it('expira exatamente após três minutos contados do fim do cálculo', async () => {
    expect(CACHE_PAINEL_MS).toBe(180_000);
    let t = inicio;
    const cache = criarCachePainel();
    const calcular = vi.fn(async () => { t += 10_000; return base(); });
    const chamar = () => obterStatusPainel('2026-11', calcular, () => new Date(t), cache);
    const primeiro = await chamar();
    expect(primeiro.calculado_em).toBe('2026-11-29T16:00:10-03:00');
    t += CACHE_PAINEL_MS - 1;
    expect((await chamar()).cache).toBe(true);
    expect(calcular).toHaveBeenCalledTimes(1);
    t += 1;
    expect((await chamar()).cache).toBe(false);
    expect(calcular).toHaveBeenCalledTimes(2);
  });
  it('uma falha parcial preserva os valores anteriores e informa a etapa sem renovar sua idade', async () => {
    let t = inicio;
    const cache = criarCachePainel();
    const falhas = [{ etapa: 'resumo_competencia', motivo: '57014 canceling statement due to statement timeout' }];
    const calcular = vi.fn(async () => t === inicio ? base() : { ...base(), resultado: null, falhas });
    const chamar = () => obterStatusPainel('2026-11', calcular, () => new Date(t), cache);
    await chamar();
    t += CACHE_PAINEL_MS;
    const antigo = await chamar();
    expect(antigo).toMatchObject({ desatualizado: true, cache: true, falhas, calculado_em: base().calculado_em, resultado: base().resultado });
    expect(LIMITE_ANTERIOR_PAINEL_MS).toBe(1_800_000);
    t = inicio + LIMITE_ANTERIOR_PAINEL_MS;
    expect((await chamar()).resultado).toBeNull();
    expect((await chamar()).desatualizado).toBe(false);
  });
  it('meses diferentes nunca compartilham totais', async () => {
    const cache = criarCachePainel();
    const novembro = vi.fn(async () => base());
    const outubro = vi.fn(async () => ({ ...base(), mes: '2026-10', resultado: { receitas: 1, despesas: 0, retiradas: 0, resultado: 1 } }));
    await obterStatusPainel('2026-11', novembro, () => new Date(inicio), cache);
    expect((await obterStatusPainel('2026-10', outubro, () => new Date(inicio), cache)).resultado?.resultado).toBe(1);
    expect(outubro).toHaveBeenCalledTimes(1);
  });
  it('uma rejeição inesperada também usa o anterior e libera o single-flight', async () => {
    let t = inicio;
    const cache = criarCachePainel();
    await obterStatusPainel('2026-11', async () => base(), () => new Date(t), cache);
    t += CACHE_PAINEL_MS;
    const erro = vi.fn(async () => { throw new Error('erro inesperado'); });
    const r = await obterStatusPainel('2026-11', erro, () => new Date(t), cache);
    expect(r).toMatchObject({ resultado: base().resultado, desatualizado: true, falhas: [{ etapa: 'calculo', motivo: 'erro inesperado' }] });
    const sucesso = vi.fn(async () => base());
    expect((await obterStatusPainel('2026-11', sucesso, () => new Date(t), cache)).desatualizado).toBe(false);
    expect(sucesso).toHaveBeenCalledTimes(1);
  });
});

describe('retentativa 57014', () => {
  it('espera um segundo e tenta novamente uma única vez', async () => {
    vi.useFakeTimers();
    expect(RETENTATIVA_PAINEL_MS).toBe(1000);
    const ler = vi.fn().mockRejectedValueOnce({ code: '57014' }).mockResolvedValue(42);
    const r = comRetentativaPainel(ler);
    await vi.advanceTimersByTimeAsync(999);
    expect(ler).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await r).toBe(42);
    expect(ler).toHaveBeenCalledTimes(2);
  });
  it('não repete erros de permissão', async () => {
    const ler = vi.fn().mockRejectedValue({ code: '42501' });
    await expect(comRetentativaPainel(ler)).rejects.toEqual({ code: '42501' });
    expect(ler).toHaveBeenCalledTimes(1);
  });
  it('limita a duas tentativas também quando o erro do banco vira Error', async () => {
    vi.useFakeTimers();
    const ler = vi.fn().mockRejectedValue(new Error('57014 canceling statement due to statement timeout'));
    const r = expect(comRetentativaPainel(ler)).rejects.toThrow('57014');
    await vi.advanceTimersByTimeAsync(1000);
    await r;
    expect(ler).toHaveBeenCalledTimes(2);
  });
});

describe('leituras e campos do painel', () => {
  it('serializa competência, pagamento, cargas e aprovações mantendo as leves independentes', async () => {
    const ordem: string[] = [];
    let ativos = 0; let maximo = 0;
    const pesada = async <T,>(etapa: string, v: T) => { ordem.push(etapa); ativos++; maximo = Math.max(maximo, ativos); await Promise.resolve(); ativos--; return v; };
    await montarStatusPainel({} as any, '2026-11', new Date(inicio), {
      ...leituraBase,
      resumo: (_db, mes, criterio) => pesada(criterio, resumirMes([], mes, criterio, 'pagamento')),
      cargas: () => pesada('cargas', CARGAS_VAZIAS), aprovacoesPendentes: () => pesada('aprovacoes', 0),
    });
    expect(ordem).toEqual(['competencia', 'pagamento', 'cargas', 'aprovacoes']);
    expect(maximo).toBe(1);
  });
  it('as cinco cargas padrão também são sequenciais', async () => {
    const ordem: number[] = []; let ativos = 0; let maximo = 0;
    [carregarTransferenciasDoMes, carregarEmAbertoDoMes, carregarReceitasForaDoMes, carregarBaseDoAbatimento, carregarRetiradasDoMes].forEach((ler, i) => {
      vi.mocked(ler).mockImplementationOnce(async () => { ordem.push(i); ativos++; maximo = Math.max(maximo, ativos); await Promise.resolve(); ativos--; return []; });
    });
    const { cargas: _cargas, ...leves } = leituraBase;
    await montarStatusPainel({} as any, '2026-11', new Date(inicio), leves);
    expect(ordem).toEqual([0, 1, 2, 3, 4]); expect(maximo).toBe(1);
  });
  it('URLs campo= concorrentes e posteriores usam o mesmo cálculo, inclusive texto', async () => {
    const resumo = vi.fn(leituraBase.resumo);
    const deps = { env: { PAINEL_TOKEN: 'token-teste' }, db: {} as any, cachePainel: criarCachePainel(), agora: () => new Date(inicio), leituras: { ...leituraBase, resumo }, log: () => {} };
    const chamar = (campo: string) => tratarPainelStatus(new Request(`https://app.exemplo/api/painel/status?token=token-teste&campo=${campo}`), deps);
    const respostas = await Promise.all(['receitas', 'despesas', 'retiradas', 'resultado', 'pendentes', 'percentual', 'aprovacoes_pendentes'].map(chamar));
    expect(respostas.every(r => r.status === 200)).toBe(true);
    expect(resumo).toHaveBeenCalledTimes(2); // Um único cálculo com os dois critérios, não 14 RPCs.
    expect((await (await chamar('resultado')).json()).cache).toBe(true);
    expect(await (await chamar('resultado&formato=texto')).text()).toBe('0');
    expect(resumo).toHaveBeenCalledTimes(2);
  });
  it('campo= retorna 200 com o anterior após falha, sem trocar competência por pagamento', async () => {
    let t = inicio; let falhar = false;
    const resumos = vi.fn(async (_db: unknown, mes: string, criterio: CriterioPeriodo) => { if (falhar && criterio === 'competencia') throw new Error('falha competencia'); return resumirMes([], mes, criterio, 'pagamento'); });
    const deps = { env: { PAINEL_TOKEN: 'token-teste' }, db: {} as any, cachePainel: criarCachePainel(), agora: () => new Date(t), leituras: { ...leituraBase, resumo: resumos }, log: () => {} };
    const chamar = () => tratarPainelStatus(new Request('https://app.exemplo/api/painel/status?token=token-teste&campo=resultado'), deps);
    await chamar(); t += CACHE_PAINEL_MS; falhar = true;
    const r = await chamar(); expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ valor: 0, cache: true, desatualizado: true, calculado_em: '2026-11-29T16:00:00-03:00', falhas: [{ etapa: 'resumo_competencia', motivo: 'falha competencia' }] });
    expect(resumos.mock.calls.map(c => c[2])).toEqual(['competencia', 'pagamento', 'competencia', 'pagamento']);
  });
  it('falha total usa o anterior por menos de 30 minutos e depois retorna 503', async () => {
    let t = inicio;
    const deps = { env: { PAINEL_TOKEN: 'token-teste' }, db: {} as any, cachePainel: criarCachePainel(), agora: () => new Date(t), leituras: leituraBase, log: () => {} };
    const chamar = () => tratarPainelStatus(new Request('https://app.exemplo/api/painel/status?token=token-teste'), deps);
    await chamar();
    const boom = async () => { throw new Error('banco indisponivel'); };
    deps.leituras = { resumo: boom, cargas: boom, contas: boom, execucoes: boom, aprovacoesPendentes: boom };
    t += CACHE_PAINEL_MS;
    const r = await chamar(); expect(r.status).toBe(200);
    const j = await r.json(); expect(j.desatualizado).toBe(true); expect(j.falhas.length).toBeGreaterThan(5);
    t = inicio + LIMITE_ANTERIOR_PAINEL_MS;
    expect((await chamar()).status).toBe(503);
  });
});