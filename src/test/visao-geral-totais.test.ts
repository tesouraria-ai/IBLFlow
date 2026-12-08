import { describe, expect, it } from 'vitest';
import { classesDoResumo, resumirMes, resumoSemTransferencias, resumoSoPagos } from '@/lib/resumo-mes';

// Dados sintéticos de outubro/2026 (visão Caixa).
const mov = (id: string, cl: string, plano: string, valor: number, pag = '2026-10-10', venc = '2026-10-10') => ({ id, banco: 'BB 1', empresaNome: 'M2', filial: '', classificacao: cl, planoContas: plano, valor, status: 'pendente', origem: 'manual', dataLancamento: venc, dataVencimento: venc, dataPagamento: pag }) as any;
const movs = [
  mov('r1', 'RECEITAS', 'Cartão', 1000), mov('r2', 'RECEITAS', 'Pix', 500), mov('r3', 'RECEITAS', 'Indique e Ganhe', 20),
  mov('ra', 'RECEITAS', 'Cartão', 999, ''), // receita sem data de pagamento: fora
  mov('d1', 'CUSTOS TRABALHISTAS', 'Salarios a Pagar', 300), mov('d2', 'RETIRADAS DOS SÓCIOS', 'Retirada Fulano', 200), mov('d3', 'PARCELAMENTOS', 'Parcelamento Federal', 50),
  mov('da', 'DESPESAS FINANCEIRAS', 'Tarifas Bancárias', 777, ''), // despesa em aberto: fora dos totais, entra nos alertas
  mov('t1', 'REPASSES ( C )', 'Repasse', 4000), mov('t2', 'REPASSES ( D )', 'Aporte', 3000), mov('t3', 'REPASSES (D)', 'Outro', 10),
  mov('s1', '', '', 55), // sem classificação: fora
];
const visao = () => {
  const bruto = resumirMes(movs, '2026-10', 'pagamento', 'pagamento');
  const semT = resumoSemTransferencias(bruto, movs)!;
  const pago = resumoSoPagos(semT, movs.filter(m => !m.dataPagamento))!;
  return { semT, rec: classesDoResumo(pago, 'receitas', {}), desp: classesDoResumo(pago, 'despesas', {}) };
};

describe('Visão Geral: totais de outubro/2026 (Caixa)', () => {
  it('Receitas = só RECEITAS pagas no mês, sem REPASSES', () => {
    const { rec } = visao();
    expect(rec.total).toBe(1520);
    expect([...rec.porGrupo.keys()].sort()).toEqual(['Cartão', 'Indique e Ganhe', 'Pix']);
  });
  it('Despesas = demais classificações pagas (com RETIRADAS DOS SÓCIOS), sem REPASSES nem sem classificação', () => {
    const { desp } = visao();
    expect(desp.total).toBe(550);
    expect([...desp.porGrupo.keys()].sort()).toEqual(['CUSTOS TRABALHISTAS', 'PARCELAMENTOS', 'RETIRADAS DOS SÓCIOS']);
    expect([...desp.porGrupo.keys()].some(k => k.startsWith('REPASSES'))).toBe(false);
  });
  it('Resultado = Receitas − Despesas, sem repasses', () => {
    const { rec, desp } = visao();
    expect(rec.total - desp.total).toBe(970);
  });
  it('alertas continuam com a despesa em aberto', () => {
    const { semT } = visao();
    expect(semT.abertas.reduce((s, a) => s + a.total, 0)).toBe(777);
  });
});
