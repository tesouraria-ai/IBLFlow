import { describe, it, expect, vi, beforeEach } from 'vitest';
import { criarAgrupador, definirAplicador, entregarEventos, type EventoMovimento } from '@/lib/tempo-real';

// Dados sintéticos. Uma rajada de eventos de tempo real vira uma entrega (uma recarga), não uma por evento.
const evento = (i: number): EventoMovimento => ({ tipo: 'salvar', id: `m-${i}`, mov: { id: `m-${i}`, valor: i } as any });
beforeEach(() => { vi.useFakeTimers(); definirAplicador(null); });

describe('rajada de eventos de tempo real', () => {
  it('500 eventos seguidos chegam numa entrega só, depois do silêncio', () => {
    const entregas: EventoMovimento[][] = [];
    const ag = criarAgrupador(l => entregas.push(l), 300, { silencioMs: 2500, esperaMaximaMs: 10000 });
    for (let i = 0; i < 500; i++) ag.adicionar(evento(i));
    vi.advanceTimersByTime(2400);
    expect(entregas).toHaveLength(0);                 // ainda dentro do silêncio
    vi.advanceTimersByTime(200);
    expect(entregas).toHaveLength(1);
    expect(entregas[0]).toHaveLength(500);
  });

  it('eventos espaçados de 100 ms não disparam uma entrega por evento: a espera máxima limita as entregas', () => {
    const entregas: EventoMovimento[][] = [];
    const ag = criarAgrupador(l => entregas.push(l), 300, { silencioMs: 2500, esperaMaximaMs: 10000 });
    for (let i = 0; i < 500; i++) { ag.adicionar(evento(i)); vi.advanceTimersByTime(100); }
    vi.advanceTimersByTime(3000);
    expect(entregas.length).toBeLessThanOrEqual(7);   // 50 s de rajada / 10 s de espera máxima
    expect(entregas.reduce((s, l) => s + l.length, 0)).toBe(500);
  });

  it('a tela recebe a rajada e recarrega (aplica no cache) uma vez só', () => {
    const aplicador = vi.fn();
    definirAplicador(aplicador);
    const ag = criarAgrupador(entregarEventos, 300, { silencioMs: 2500, esperaMaximaMs: 10000 });
    for (let i = 0; i < 500; i++) ag.adicionar(evento(i));
    vi.advanceTimersByTime(2500);
    expect(aplicador).toHaveBeenCalledTimes(1);
    expect(aplicador.mock.calls[0]![0]).toHaveLength(500);
  });

  it('sem a opção de silêncio, o comportamento antigo continua (janela de 300 ms)', () => {
    const entregas: EventoMovimento[][] = [];
    const ag = criarAgrupador(l => entregas.push(l), 300);
    ag.adicionar(evento(1));
    vi.advanceTimersByTime(299);
    expect(entregas).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(entregas).toHaveLength(1);
  });
});
