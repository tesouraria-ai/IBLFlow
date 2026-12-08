import { describe, expect, it } from 'vitest';
import { classesDoResumo, diasDoResumo, resumirMes, resumoSemTransferencias } from '@/lib/resumo-mes';
import { ehTransferenciaDoGrupo } from '@/lib/transferencias-grupo';
import { noLadoInterno } from '@/lib/conciliacao-regras';
import { paresSugeridos } from '@/lib/conciliacao-extrato';
import { entraNoResumo } from '@/lib/tipos-receita';
import { executadoDoMes } from '@/lib/orcamento';

// Dados sintéticos.
const mov = (id: string, c: Record<string, any>): any => ({ id, banco: 'BB 1', empresaNome: 'M2', filial: 'Centro', status: 'pendente', origem: 'manual', valor: 100, dataLancamento: '2026-10-05', dataVencimento: '2026-10-05', dataPagamento: '2026-10-05', ...c });
const normais = [
  mov('r1', { classificacao: 'RECEITAS', planoContas: 'Cartão', valor: 1000 }),
  mov('d1', { classificacao: 'CUSTOS TRABALHISTAS', planoContas: 'Salarios a Pagar', valor: 400 }),
  mov('d2', { classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Tarifas Bancárias', valor: 50, dataPagamento: '', dataVencimento: '2026-10-01' }),
];
const transf = [
  mov('t1', { classificacao: 'REPASSES ( D )', planoContas: 'Transferencias bancarias entre filiais', valor: 5000 }),
  mov('t2', { classificacao: 'REPASSES ( C )', planoContas: 'Transferencias bancarias entre filiais', valor: 5000, banco: 'BB 2' }),
  mov('t3', { classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Repasse', valor: 700 }), // plano Repasse com outra classificação
  mov('t4', { classificacao: 'RECEITAS', planoContas: 'TRANSFERÊNCIAS BANCÁRIAS ENTRE FILIAIS', valor: 300 }),
  mov('t5', { classificacao: 'REPASSES ( D )', planoContas: 'Aporte', valor: 80, dataPagamento: '', dataVencimento: '2026-10-01' }), // em aberto
];
const visao = (movs: any[]) => {
  const bruto = resumirMes(movs, '2026-10', 'pagamento', 'pagamento');
  const r = resumoSemTransferencias(bruto, movs)!;
  const rec = classesDoResumo(r, 'receitas', {}); const desp = classesDoResumo(r, 'despesas', {});
  return { r, rec, desp, resultado: rec.total - desp.total };
};

describe('Visão Geral sem transferências entre contas do grupo', () => {
  it('identifica pelo plano ou pela classificação, sem acento e sem maiúsculas', () => {
    expect(transf.every(ehTransferenciaDoGrupo)).toBe(true);
    expect(ehTransferenciaDoGrupo({ classificacao: 'repasses (c)', planoContas: '' })).toBe(true);
    expect(normais.some(ehTransferenciaDoGrupo)).toBe(false);
  });
  it('transferência não entra em Receitas nem em Despesas', () => {
    const { rec, desp } = visao([...normais, ...transf]);
    expect(rec.total).toBe(1000);
    expect(desp.total).toBe(450);
  });
  it('não aparece em "Despesas por classificação" nem em "Receitas por plano de contas"', () => {
    const { rec, desp } = visao([...normais, ...transf]);
    expect([...desp.porGrupo.keys()].sort()).toEqual(['CUSTOS TRABALHISTAS', 'DESPESAS FINANCEIRAS']);
    expect(desp.porGrupo.get('DESPESAS FINANCEIRAS')).toBe(50); // o "Repasse" com classificação de despesa saiu
    expect([...rec.porGrupo.keys()]).toEqual(['Cartão']);
  });
  it('resultado, gráfico diário e alertas não mudam com transferências', () => {
    const sem = visao(normais); const com = visao([...normais, ...transf]);
    expect(com.resultado).toBe(sem.resultado);
    expect(diasDoResumo(com.r, {})).toEqual(diasDoResumo(sem.r, {}));
    expect(com.r.abertas).toEqual(sem.r.abertas); // vencidos / vencendo / próximos 7 dias
    const qtd = (r: any) => r.dias.reduce((s: number, d: any) => s + d.qtd, 0);
    expect(qtd(com.r)).toBe(qtd(sem.r)); // conciliação: contagem sem transferências
  });
  it('Resumo por tipo e Orçamento também deixam de fora', () => {
    expect(entraNoResumo(transf[3])).toBe(false);
    expect([...executadoDoMes(transf, '2026-10', 'caixa').values()]).toEqual([]);
  });
  it('transferência continua disponível na conciliação', () => {
    expect(noLadoInterno(transf[0])).toBe(true);
    const extrato = mov('e1', { origem: 'extrato', formaPagamento: 'SAÍDA', classificacao: '', planoContas: '', item: 'TRANSF ENVIADA', valor: 5000 });
    expect(paresSugeridos([transf[0], extrato]).map(p => [p.extratoId, p.internoId])).toEqual([['e1', 't1']]);
  });
});
