import { describe, it, expect } from 'vitest';
import { sentidoDoLancamento, temSentidoDoExtrato } from '@/lib/utils';
import { tipoDoMovimento } from '@/lib/calendar-utils';
import { resumirMes } from '@/lib/resumo-mes';
import { planoHerdado } from '@/lib/conciliacao-extrato';

// Linha do extrato: o sentido é a coluna de fluxo (formaPagamento ENTRADA/SAÍDA), nunca a classificação (C1).
const extrato = (forma: string, classificacao: string, extra: Record<string, unknown> = {}): any => ({
  id: `e-${forma}-${classificacao}`, origem: 'extrato', formaPagamento: forma, classificacao, planoContas: '',
  valor: 100, dataPagamento: '2026-01-05', dataVencimento: '2026-01-05', dataLancamento: '2026-01-05', competencia: '2026-01',
  banco: 'CONTA TESTE / 1-1', empresaNome: 'EMPRESA TESTE', filial: 'Filial - Teste', status: 'pendente', ...extra,
});

describe('C1: sentido da linha do extrato pela coluna de fluxo', () => {
  it('ENTRADA com classificação de despesa conta como entrada', () => {
    const m = extrato('ENTRADA', 'DESPESAS ADMINISTRATIVAS');
    expect(sentidoDoLancamento(m)).toBe('entrada');
    expect(tipoDoMovimento(m)).toBe('entrada');
  });

  it('SAÍDA com classificação de receita conta como saída (acento e caixa tolerados)', () => {
    expect(sentidoDoLancamento(extrato('SAÍDA', 'RECEITAS'))).toBe('saida');
    expect(sentidoDoLancamento(extrato('Saida', 'RECEITAS'))).toBe('saida');
    expect(tipoDoMovimento(extrato('SAÍDA', 'RECEITAS'))).toBe('saida');
  });

  it('lançamento que não é do extrato segue a classificação (sem regressão)', () => {
    expect(sentidoDoLancamento({ origem: 'manual', formaPagamento: 'SAÍDA', classificacao: 'RECEITAS' })).toBe('entrada');
    expect(sentidoDoLancamento({ origem: 'manual', classificacao: 'DESPESAS ADMINISTRATIVAS' })).toBe('saida');
  });
});

describe('C2/C3: linha de extrato sem classificação entra pelo sentido certo', () => {
  it('ENTRADA sem classificação conta como entrada nos totais do mês; SAÍDA sem classificação, como saída', () => {
    const movs = [extrato('ENTRADA', ''), extrato('SAÍDA', '', { valor: 40, id: 'saida-sem-cl' })];
    const r = resumirMes(movs as any, '2026-01', 'pagamento', 'pagamento');
    const dia = r.dias.filter(d => d.dia === '2026-01-05');
    expect(dia.reduce((s, d) => s + d.receitas, 0)).toBe(100);
    expect(dia.reduce((s, d) => s + d.despesas, 0)).toBe(40);
  });

  it('linha sem classificação e sem fluxo (extrato sem ENTRADA/SAÍDA) não entra nos totais', () => {
    expect(temSentidoDoExtrato(extrato('', ''))).toBe(false);
    const r = resumirMes([extrato('', '')] as any, '2026-01', 'pagamento', 'pagamento');
    expect(r.dias.filter(d => d.dia === '2026-01-05').reduce((s, d) => s + d.receitas + d.despesas, 0)).toBe(0);
    expect(tipoDoMovimento(extrato('', ''))).toBeNull();
  });
});

describe('C4: herança do plano e da classificação ao conciliar', () => {
  const interno = { planoContas: 'Energia Elétrica', classificacao: 'DESPESAS ADMINISTRATIVAS' };

  it('linha sem plano nem classificação herda os dois do lançamento', () => {
    expect(planoHerdado(extrato('SAÍDA', ''), interno as any)).toEqual({ planoContas: 'Energia Elétrica', classificacao: 'DESPESAS ADMINISTRATIVAS' });
  });

  it('linha com plano e sem classificação herda só a classificação', () => {
    expect(planoHerdado(extrato('SAÍDA', '', { planoContas: 'Outro plano' }), interno as any)).toEqual({ classificacao: 'DESPESAS ADMINISTRATIVAS' });
  });

  it('linha que já tem classificação e plano não herda nada; sem lançamento, nada', () => {
    expect(planoHerdado(extrato('SAÍDA', 'DESPESAS', { planoContas: 'X' }), interno as any)).toEqual({});
    expect(planoHerdado(extrato('SAÍDA', ''), undefined)).toEqual({});
  });
});
