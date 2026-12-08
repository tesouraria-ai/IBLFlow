import { describe, expect, it } from 'vitest';
import { calendarioDoResumo, resumirMes, statusDoDia } from '@/lib/resumo-mes';
import { calcularCalendario } from '@/lib/calendar-utils';

// Dados sintéticos: dia 20/09/2026 com pagos conciliados e 2 em aberto (R$ 38.649,43).
const mov = (id: string, c: Record<string, any>): any => ({ id, banco: 'BB 1', empresaNome: 'M2', filial: '', classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'X', origem: 'manual', valor: 100, dataLancamento: '2026-09-20', dataVencimento: '2026-09-20', dataPagamento: '2026-09-20', status: 'conciliado', ...c });
const base = [
  mov('p1', {}), mov('p2', { valor: 250, banco: 'Dinheiro' }),
  mov('a1', { dataPagamento: '', status: 'pendente', valor: 30000 }), mov('a2', { dataPagamento: '', status: 'pendente', valor: 8649.43 }),
];
const dia20 = (movs: any[], soPagos: boolean) => calendarioDoResumo(resumirMes(movs, '2026-09', 'pagamento', 'pagamento'), 2026, 9, { soPagos }).find(d => d.data === '2026-09-20')!;

describe('Calendário: status do dia só pelos pagos', () => {
  it('20/09/2026: pagos conciliados + 2 em aberto (R$ 38.649,43) → verde, em aberto só informativo', () => {
    const d = dia20(base, true);
    expect(d.status).toBe('conciliado');
    expect(d.emAberto).toEqual({ qtd: 2, entradas: 0, saidas: 38649.43 });
    expect(d.saidas).toBe(350); // saldo do dia sem os em aberto (sem mudança)
  });
  it('em aberto que consta "conciliado" (sem data) não estraga o verde; nos outros modos também não', () => {
    expect(dia20([...base, mov('a3', { dataPagamento: '' })], true).status).toBe('conciliado');
    expect(dia20(base, false).status).toBe('conciliado');
    expect(calcularCalendario(base, 2026, 9, 0).find(d => d.data === '2026-09-20')!.status).toBe('conciliado');
  });
  it('um pago de conta bancária ainda não conciliado → amarelo (parcial); nenhum conciliado → pendente de conciliação', () => {
    expect(dia20([...base, mov('p3', { status: 'pendente' })], true).status).toBe('parcial');
    expect(dia20([mov('p4', { status: 'pendente' }), mov('a1', { dataPagamento: '', status: 'pendente' })], true).status).toBe('pendente');
  });
  it('dia só com em aberto: sem movimento (não muda a cor)', () => {
    expect(dia20([mov('a1', { dataPagamento: '', status: 'pendente' })], true).status).toBe('sem_movimento');
    expect(statusDoDia({ data: '2026-09-20', qtd: 2, conciliados: 0, divergentes: 0, abertosStatus: { qtd: 2 } }, '2026-11-05', false)).toBe('sem_movimento');
  });
});
