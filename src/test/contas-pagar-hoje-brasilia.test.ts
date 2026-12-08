import { describe, it, expect } from 'vitest';
import { hojeBrasilia, diaAnterior } from '@/lib/filtro-pagamento';

describe('"hoje" é o dia de Brasília (não o dia UTC)', () => {
  it('às 22h de Brasília (01h UTC do dia seguinte) "hoje" continua sendo o dia de Brasília', () => {
    // 2026-12-02 22:00 em Brasília (UTC-3) = 2026-12-03 01:00 UTC
    expect(hojeBrasilia(new Date('2026-12-03T01:00:00Z'))).toBe('2026-12-02');
  });
  it('à 00h30 de Brasília já é o dia novo', () => {
    expect(hojeBrasilia(new Date('2026-12-03T03:30:00Z'))).toBe('2026-12-03');
  });
  it('ontem em virada de mês e de ano', () => {
    expect(diaAnterior('2026-12-01')).toBe('2026-11-30');
    expect(diaAnterior('2027-01-01')).toBe('2026-12-31');
    expect(diaAnterior('2028-03-01')).toBe('2028-02-29');
  });
});
