import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { conciliacaoDoMes, pendenciasCalendario } from '@/lib/pendencias-calendario';
import { resumirMes } from '@/lib/resumo-mes';
import { definirEmpresasLiberadas } from '@/lib/utils';

// Mês de novembro/2026, hoje = 12/11/2026 (o card e o aviso do Calendário usam a data de pagamento).
const HOJE = '2026-11-12';
let seq = 0;
const mov = (c: Record<string, unknown>) => ({
  id: `m${++seq}`, empresaNome: 'LA', filial: 'Filial - Teste', banco: 'BB teste', classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia',
  formaPagamento: 'Boleto', item: 'teste', valor: 100, origem: 'manual', status: 'pendente', dataVencimento: '2026-11-03', dataPagamento: '', competencia: '2026-11', ...c,
});
const resumo = (movs: any[]) => resumirMes(movs, '2026-11', 'pagamento', 'pagamento');
const roteiro = (abertos: number, pagosPendentes: number, pagosConciliados: number) => [
  ...Array.from({ length: abertos }, () => mov({ dataPagamento: '' })),
  ...Array.from({ length: pagosPendentes }, () => mov({ dataPagamento: '2026-11-05' })),
  ...Array.from({ length: pagosConciliados }, () => mov({ dataPagamento: '2026-11-06', status: 'conciliado' })),
];

beforeEach(() => { seq = 0; });
afterEach(() => { definirEmpresasLiberadas(null); });

describe('Visão Geral · card "Conciliação" (mesma regra do aviso do Calendário)', () => {
  it('500 em aberto + 8 pagos sem conciliar + 92 pagos conciliados → 8 pendentes e 92%', () => {
    const r = resumo(roteiro(500, 8, 92));
    expect(conciliacaoDoMes(r, HOJE)).toEqual({ pagos: 100, conciliadosPagos: 92, pendentes: 8, pct: 92 });
  });

  it('em aberto não mexe no número: o mesmo mês sem os 500 em aberto dá o mesmo card', () => {
    expect(conciliacaoDoMes(resumo(roteiro(500, 8, 92)), HOJE)).toEqual(conciliacaoDoMes(resumo(roteiro(0, 8, 92)), HOJE));
  });

  it('o número bate com o aviso do Calendário para o mesmo mês e empresa', () => {
    const r = resumo(roteiro(500, 8, 92));
    const aviso = pendenciasCalendario(r, HOJE, []).reduce((t, p) => t + p.quantidade, 0);
    expect(conciliacaoDoMes(r, HOJE).pendentes).toBe(aviso);
  });

  it('respeita o filtro de empresa da tela', () => {
    const movs = [...roteiro(500, 8, 92), mov({ empresaNome: 'OUTRA', dataPagamento: '2026-11-05' })];
    expect(conciliacaoDoMes(resumo(movs), HOJE, d => d.empresaNome === 'LA').pendentes).toBe(8);
    expect(conciliacaoDoMes(resumo(movs), HOJE).pendentes).toBe(9);
  });

  it('pagos depois de hoje não contam (como no aviso)', () => {
    const movs = [...roteiro(0, 8, 92), mov({ dataPagamento: '2026-11-20' })];
    expect(conciliacaoDoMes(resumo(movs), HOJE).pendentes).toBe(8);
  });

  it('sem pagos no mês: percentual nulo (o card mostra "—")', () => {
    expect(conciliacaoDoMes(resumo(roteiro(500, 0, 0)), HOJE)).toEqual({ pagos: 0, conciliadosPagos: 0, pendentes: 0, pct: null });
  });

  it('conta fora da conciliação sai da conta (como no aviso)', () => {
    const movs = [...roteiro(0, 8, 0), mov({ banco: 'CONTA FORA', dataPagamento: '2026-11-05' })];
    expect(conciliacaoDoMes(resumo(movs), HOJE, () => true, b => b === 'CONTA FORA').pendentes).toBe(8);
  });
});
