import { describe, it, expect } from 'vitest';
import type { Movimento } from '@/lib/types';
import { calendarioDoResumo, diasDoResumo, resumirMes, resumoDoSql } from '@/lib/resumo-mes';
import { agregar, saldoAntesDe } from '@/lib/periodo';

const m = (x: Partial<Movimento>): Movimento => ({
  id: x.id ?? Math.random().toString(36).slice(2), item: 'x', classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'P', formaPagamento: '', banco: 'CONTA / 1-1',
  centroCusto: '', filial: '', valor: 100, dataLancamento: '', dataVencimento: '', dataPagamento: '', status: 'pendente', origem: 'manual', empresaNome: 'RA', ...x,
} as Movimento);
const RECEITA = 'RECEITAS';
// Novembro/2026: uma receita paga dia 05, uma despesa paga dia 10, uma despesa em aberto vencendo dia 10, uma receita em aberto vencendo dia 20.
const NOV = [
  m({ id: 'r-paga', classificacao: RECEITA, valor: 1000, dataLancamento: '2026-11-01', dataVencimento: '2026-11-03', dataPagamento: '2026-11-05' }),
  m({ id: 'd-paga', valor: 300, dataLancamento: '2026-11-02', dataVencimento: '2026-11-08', dataPagamento: '2026-11-10' }),
  m({ id: 'd-aberta', valor: 250, dataLancamento: '2026-11-02', dataVencimento: '2026-11-10' }),
  m({ id: 'r-aberta', classificacao: RECEITA, valor: 40, dataLancamento: '2026-11-03', dataVencimento: '2026-11-20' }),
];
const dia = (ds: ReturnType<typeof calendarioDoResumo>, d: number) => ds.find(x => x.dia === d)!;

describe('Calendário · modo "Pagamento" só com pagos', () => {
  const resumo = resumirMes(NOV, '2026-11', 'pagamento', 'pagamento');
  const cal = calendarioDoResumo(resumo, 2026, 11, { saldoAbertura: 0, soPagos: true });

  it('lançamento com data de pagamento entra no dia dessa data (não no vencimento)', () => {
    expect(dia(cal, 5).entradas).toBe(1000);
    expect(dia(cal, 3).entradas).toBe(0);  // vencimento da receita paga: nada
    expect(dia(cal, 10).saidas).toBe(300); // só a paga; a de 250 está em aberto
    expect(dia(cal, 8).saidas).toBe(0);
  });

  it('sem data de pagamento não altera entradas, saídas, resultado nem acumulado', () => {
    expect([dia(cal, 10).saidas, dia(cal, 10).saldoDia, dia(cal, 10).movimentos]).toEqual([300, -300, 1]);
    expect(dia(cal, 20)).toMatchObject({ entradas: 0, saidas: 0, saldoDia: 0, movimentos: 0 });
    expect(dia(cal, 30).saldoAcumulado).toBe(700); // 1000 − 300; sem −250 nem +40
    const totalE = cal.reduce((s, d) => s + d.entradas, 0); const totalS = cal.reduce((s, d) => s + d.saidas, 0);
    expect([totalE, totalS]).toEqual([1000, 300]);
  });

  it('em aberto aparece como indicador no vencimento, com quantidade e total, mas não soma', () => {
    expect(dia(cal, 10).emAberto).toEqual({ qtd: 1, entradas: 0, saidas: 250 });
    expect(dia(cal, 20).emAberto).toEqual({ qtd: 1, entradas: 40, saidas: 0 });
    expect(dia(cal, 5).emAberto).toBeUndefined();
    // conferência com planilha usa os mesmos dias (sem os em aberto)
    const conf = diasDoResumo(resumo, { dataInicial: '2026-11-01', dataFinal: '2026-11-30', saldoAbertura: 0, soPagos: true });
    expect(conf.find(d => d.data === '2026-11-10')).toMatchObject({ saidas: 300, resultado: -300, abertos: { qtd: 1, saidas: 250 } });
  });

  it('modo "Lançamento" não muda: todos entram na data de lançamento, sem indicador', () => {
    const r = resumirMes(NOV, '2026-11', 'lancamento', 'lancamento');
    const c = calendarioDoResumo(r, 2026, 11, { saldoAbertura: 0 });
    expect([dia(c, 1).entradas, dia(c, 2).saidas, dia(c, 3).entradas]).toEqual([1000, 550, 40]);
    expect(c.some(d => d.emAberto)).toBe(false);
    expect(dia(c, 30).saldoAcumulado).toBe(490);
  });

  it('acumulado do mês seguinte parte do fechamento só com pagos', () => {
    const ag = agregar(NOV);
    const abertura = saldoAntesDe(ag, '2026-12-01', 'pagamento');
    expect(abertura).toBe(dia(cal, 30).saldoAcumulado); // 700: fechamento de novembro só com pagos
    expect(saldoAntesDe(ag, '2026-12-01', 'lancamento')).toBe(490); // modo Lançamento: como antes
    // pago em dezembro de algo que venceu em novembro entra em dezembro
    const pagoDepois = agregar([...NOV.filter(x => x.id !== 'd-aberta'), { ...NOV[2], dataPagamento: '2026-12-02' }]);
    expect(saldoAntesDe(pagoDepois, '2026-12-01', 'pagamento')).toBe(700);
    expect(saldoAntesDe(pagoDepois, '2026-12-03', 'pagamento')).toBe(450);
  });

  it('função SQL antiga (sem os campos de em aberto): o resumo avisa que ainda não separa', () => {
    const antigo = resumoDoSql({ dias: [{ banco: 'B', empresa_nome: 'RA', filial: '', dia: '2026-11-10', receitas: 0, despesas: 550, qtd: 2 }], classes: [], candidatos: [], abertas: [] }, '2026-11', 'pagamento', 'pagamento');
    expect(antigo.separaAbertos).toBe(false);
    const novo = resumoDoSql({ dias: [{ banco: 'B', empresa_nome: 'RA', filial: '', dia: '2026-11-10', receitas: 0, despesas: 550, qtd: 2, receitas_abertas: 0, despesas_abertas: 250, qtd_abertos: 1 }], classes: [], candidatos: [], abertas: [] }, '2026-11', 'pagamento', 'pagamento');
    expect(novo.separaAbertos).toBe(true);
    expect(calendarioDoResumo(novo, 2026, 11, { saldoAbertura: 0, soPagos: true }).find(d => d.dia === 10)).toMatchObject({ saidas: 300, movimentos: 1, emAberto: { qtd: 1, saidas: 250 } });
  });
});
