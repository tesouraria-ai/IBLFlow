import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, act } from '@testing-library/react';
import { toast } from 'sonner';

// Tela "Atualizar agora": botões por acesso (completa e modo mês), confirmação simples, espera pela resposta do servidor
// botões desabilitados durante a execução, "Já existe uma sincronização" com a hora.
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

  it('roda direto (sem simulação): mostra "Sincronizando..." com os botões travados até a resposta, e então o resumo, sem consultar o histórico em intervalos', async () => {
    let concluir!: (v: any) => void;
    sb.resultados.atualizarAgora = () => new Promise(ok => { concluir = ok; });
    render(<IxcSincronizacaoAdmin isAdmin />);
    await act(async () => {});
    const lerAntes = sb.chamadas.filter(([nome]) => nome === 'lerAgenda').length;
    await act(async () => { fireEvent.click(botao(/^Atualizar agora · IBL \/ NET PARA$/)); });
    expect(sb.chamadas.some(([nome]) => nome === 'simular')).toBe(false);
    expect(botao(/Sincronizando\.\.\./)).toBeTruthy();
    expect(botao(/Atualizar agora · ML NET/).disabled).toBe(true);
    expect(document.querySelector('[data-atualizando]')).toBeTruthy();
    expect(document.body.textContent).toContain('Sincronizando com o IXC... esta tela espera o resultado.');
    // enquanto a resposta não chega, não há consulta periódica ao histórico
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    expect(sb.chamadas.filter(([nome]) => nome === 'lerAgenda').length).toBe(lerAntes);
    expect(document.querySelector('[data-resultado-agora]')).toBeNull();
    // o servidor responde com o resultado da execução
    await act(async () => {
      concluir({ status: 'concluida', iniciadoEm: '2026-11-25T12:00:00.000Z', resumo: {
        inicio: '2026-11-25T12:00:01.000Z', status: 'ok', erro: null, criados: 2, atualizados: 1, pagos: 0, cancelados: 0, pendencias: 1, conflitos: 0, receitas: null,
      } });
    });
    const resultado = document.querySelector('[data-resultado-agora="ibl"]') as HTMLElement;
    expect(resultado.textContent).toContain('gravada: 2 criados · 1 atualizados · 0 pagos · 0 cancelados · 1 pendências · 0 conflitos');
    expect(botao(/^Atualizar agora · IBL \/ NET PARA$/).disabled).toBe(false);
    expect(document.querySelector('[data-atualizando]')).toBeNull();
    // "Ver pendências e conflitos" é a simulação (leitura), não uma gravação
    expect(resultado.querySelector('[data-ver-pendencias]')).toBeTruthy();
  });

  it('falha no servidor: mostra o erro e destrava os botões', async () => {
    sb.resultados.atualizarAgora = { status: 'erro', iniciadoEm: '2026-11-25T12:00:00.000Z', erro: 'Falha inesperada na sincronização. Veja o histórico.' };
    render(<IxcSincronizacaoAdmin isAdmin />);
    await act(async () => {});
    await act(async () => { fireEvent.click(botao(/^Atualizar agora · ML NET$/)); });
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/Falha inesperada/));
    expect(botao(/^Atualizar agora · ML NET$/).disabled).toBe(false);
    expect(document.querySelector('[data-atualizando]')).toBeNull();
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
