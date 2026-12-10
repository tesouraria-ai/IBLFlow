import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, act } from '@testing-library/react';
import { toast } from 'sonner';

// Tela "Atualizar agora": botões por acesso (completa e modo mês), confirmação simples, acompanhamento do histórico
// (a cada 5 s, no máximo 10 min), botões desabilitados durante a execução, "Já existe uma sincronização" com a hora.
const sb = vi.hoisted(() => ({ resultados: {} as Record<string, any>, chamadas: [] as any[] }));
vi.mock('@tanstack/react-start', () => {
  const cadeia = () => { const c: any = { validar: (d: any) => d }; c.middleware = () => c; c.inputValidator = (v: any) => { c.validar = v; return c; }; c.handler = (h: any) => Object.assign((a: any) => h({ ...a, data: c.validar(a.data) }), { handler: h }); return c; };
  return {
    createServerFn: cadeia,
    useServerFn: (fn: any) => async (a: any) => {
      sb.chamadas.push([fn.nome, a]);
      const v = sb.resultados[fn.nome];
      return typeof v === 'function' ? v(a) : v;
    },
  };
});
vi.mock('@/integrations/supabase/auth-middleware', () => ({ requireSupabaseAuth: {} }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

import { IxcSincronizacaoAdmin } from '@/components/ixc-sincronizacao-admin';
import { atualizarAgoraIxc, lerAgendaIxc } from '@/lib/ixc-agenda.functions';
import { ORIGEM_MANUAL } from '@/lib/ixc-agenda';

(atualizarAgoraIxc as any).nome = 'atualizarAgora';
(lerAgendaIxc as any).nome = 'lerAgenda';

const agendaVazia = () => ({ acessos: [
  { acesso: 'ibl', automatica: true, pausada: false, receitasAutomaticas: { automatica: false, pausada: false }, historico: [] },
  { acesso: 'mlnet', automatica: true, pausada: false, receitasAutomaticas: { automatica: false, pausada: false }, historico: [] },
] });
const registroManual = (inicio: string) => ({
  acesso: 'ibl', inicio, fim: inicio, em: '2026-11-25T09:00:05-03:00', status: 'ok', modo: 'completa', periodo: null, lidos: 3,
  criados: 2, atualizados: 1, pagos: 0, cancelados: 0, pendencias: 1, conflitos: 0, informativas: 0, erro: null, origem: ORIGEM_MANUAL, iniciadoPor: 'admin-1',
});
const botao = (texto: RegExp) => [...document.querySelectorAll('button')].find(b => texto.test(b.textContent ?? '')) as HTMLButtonElement;

beforeEach(() => {
  sb.chamadas.length = 0;
  sb.resultados = { lerAgenda: agendaVazia };
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.mocked(toast.error).mockClear();
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('botões "Atualizar agora"', () => {
  it('aparecem na mesma linha dos Simular, completos e em modo mês, com os Simular mantidos', async () => {
    render(<IxcSincronizacaoAdmin isAdmin />);
    await act(async () => {});
    expect(botao(/^Atualizar agora · IBL \/ NET PARA$/)).toBeTruthy();
    expect(botao(/^Atualizar agora · ML NET$/)).toBeTruthy();
    expect(botao(/^Atualizar agora · modo mês · IBL \/ NET PARA$/)).toBeTruthy();
    expect(botao(/^Atualizar agora · modo mês · ML NET$/)).toBeTruthy();
    expect(document.querySelector('[data-atualizar-agora-linha]')).toBeTruthy();
    expect(document.querySelector('[data-simular-linha]')!.querySelector('[aria-label="Simular IXC IBL / NET PARA"]')).toBeTruthy();
    expect(document.querySelector('[aria-label="Simular modo mês IBL / NET PARA"]')).toBeTruthy();
  });

  it('sem confirmação, nada é enviado ao servidor', async () => {
    vi.mocked(window.confirm).mockReturnValue(false);
    render(<IxcSincronizacaoAdmin isAdmin />);
    await act(async () => {});
    fireEvent.click(botao(/^Atualizar agora · ML NET$/));
    await act(async () => {});
    expect(sb.chamadas.some(([nome]) => nome === 'atualizarAgora')).toBe(false);
  });

  it('roda direto (sem simulação), mostra "Sincronizando..." com os botões travados e, ao aparecer o registro, o resumo', async () => {
    vi.useFakeTimers();
    const inicio = '2026-11-25T12:00:01.000Z';
    let historico: any[] = [];
    sb.resultados.atualizarAgora = { status: 'iniciada', iniciadoEm: '2026-11-25T12:00:00.000Z' };
    sb.resultados.lerAgenda = () => ({ acessos: [
      { acesso: 'ibl', automatica: true, pausada: false, receitasAutomaticas: { automatica: false, pausada: false }, historico },
      { acesso: 'mlnet', automatica: true, pausada: false, receitasAutomaticas: { automatica: false, pausada: false }, historico: [] },
    ] });
    render(<IxcSincronizacaoAdmin isAdmin />);
    await act(async () => {});
    await act(async () => { fireEvent.click(botao(/^Atualizar agora · IBL \/ NET PARA$/)); });
    expect(sb.chamadas.some(([nome]) => nome === 'simular')).toBe(false);
    expect(botao(/Sincronizando\.\.\./)).toBeTruthy();
    expect(botao(/Atualizar agora · ML NET/).disabled).toBe(true);
    expect(document.querySelector('[data-atualizando]')).toBeTruthy();
    // primeira consulta do histórico (5 s) ainda sem o registro: segue acompanhando
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(document.querySelector('[data-resultado-agora]')).toBeNull();
    historico = [registroManual(inicio)];
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    const resultado = document.querySelector('[data-resultado-agora="ibl"]') as HTMLElement;
    expect(resultado.textContent).toContain('gravada: 2 criados · 1 atualizados · 0 pagos · 0 cancelados · 1 pendências · 0 conflitos');
    expect(botao(/^Atualizar agora · IBL \/ NET PARA$/).disabled).toBe(false);
    expect(document.querySelector('[data-atualizando]')).toBeNull();
    // "Ver pendências e conflitos" é a simulação (leitura), não uma gravação
    expect(resultado.querySelector('[data-ver-pendencias]')).toBeTruthy();
  });

  it('trava ocupada: avisa "Já existe uma sincronização em andamento" com a hora de início', async () => {
    sb.resultados.atualizarAgora = { status: 'ja_rodando', iniciadoEm: null, desde: '2026-11-25T12:00:00.000Z' };
    render(<IxcSincronizacaoAdmin isAdmin />);
    await act(async () => {});
    await act(async () => { fireEvent.click(botao(/^Atualizar agora · ML NET$/)); });
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/^Já existe uma sincronização em andamento desde 25\/11 09:00\./));
    expect(botao(/^Atualizar agora · ML NET$/).disabled).toBe(false);
  });

  it('acesso com a chave desligada: não roda e explica', async () => {
    sb.resultados.atualizarAgora = { status: 'desligada', iniciadoEm: null };
    render(<IxcSincronizacaoAdmin isAdmin />);
    await act(async () => {});
    await act(async () => { fireEvent.click(botao(/^Atualizar agora · ML NET$/)); });
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/desligada/));
    expect(sb.chamadas.filter(([nome]) => nome === 'atualizarAgora')).toHaveLength(1);
  });

  it('não é a prévia: nenhuma chamada de simulação acontece antes ou depois de atualizar', async () => {
    sb.resultados.atualizarAgora = { status: 'desligada', iniciadoEm: null };
    render(<IxcSincronizacaoAdmin isAdmin />);
    await act(async () => {});
    await act(async () => { fireEvent.click(botao(/^Atualizar agora · IBL \/ NET PARA$/)); });
    expect(sb.chamadas.map(([nome]) => nome)).not.toContain('simular');
  });
});
