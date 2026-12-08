import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import { comparativoReceitasPeriodo, csvReceitasPeriodo, datasDoPeriodo, linhasPlanilhaReceitas, proximoDiaUtil, receitasDoPeriodo, tituloComparativoReceitas } from '@/lib/comparativo-receitas-periodo';

const TIPOS = ['Retorno', 'Cartão', 'PIX', 'Dinheiro', 'Outras Receitas'].map((nome, i) => ({ nome, ordem: i + 1, regra_tipo: 'plano' as const, regra_valores: [nome] }));
let n = 0;
const rec = (empresaNome: string, competencia: string, dataPagamento: string, valor: number, x: Record<string, unknown> = {}) => ({
  id: `r${++n}`, empresaNome, competencia, dataPagamento, valor, classificacao: 'RECEITAS', planoContas: 'Cartão', item: 'Venda', banco: 'CONTA TESTE / 1-1', filial: 'Filial - Teste', status: 'conciliado', origem: 'manual', ...x,
});
const retorno = (empresaNome: string, competencia: string, dataPagamento: string, valor: number) => rec(empresaNome, competencia, dataPagamento, valor, { planoContas: 'Retorno', item: 'LIQUIDACAO COBRANCA' });

describe('próximo dia útil e datas do período', () => {
  it('sexta → segunda; sábado e domingo pulados; feriado da lista pulado', () => {
    expect(proximoDiaUtil('2026-11-18')).toBe('2026-11-19'); // quarta → quinta
    expect(proximoDiaUtil('2026-11-20')).toBe('2026-11-23'); // sexta → segunda
    expect(proximoDiaUtil('2026-10-18')).toBe('2026-10-19'); // domingo → segunda
    expect(proximoDiaUtil('2026-11-19', ['2026-11-20'])).toBe('2026-11-23');
  });
  it('dias além do fim do mês viram o último dia; "Ao dia" 30 em novembro → retorno em 01/12', () => {
    expect(datasDoPeriodo({ mes: '2026-11', deDia: 1, ateDia: 31, incluirRetorno: true })).toEqual({ inicio: '2026-11-01', fim: '2026-11-30', dataRetorno: '2026-12-01' });
    expect(datasDoPeriodo({ mes: '2026-11', deDia: 1, ateDia: 18, incluirRetorno: false }).dataRetorno).toBeNull();
  });
});

describe('receitas do período por competência', () => {
  const movsNov = () => [
    rec('RA', '2026-11', '2026-11-03', 1000),
    rec('RA', '2026-11', '2026-11-19', 500),                    // depois do período (não é Retorno): fora
    retorno('RA', '2026-11', '2026-11-19', 300),                 // Retorno D+1 da mesma competência: entra com a opção
    retorno('RA', '2026-10', '2026-11-19', 999),                 // Retorno D+1 de OUTRA competência: fora
    retorno('RA', '2026-10', '2026-11-01', 777),                 // Retorno do dia 1 da competência anterior: fora (competência)
    rec('IBL NET', '2026-11', '2026-11-10', 200),
    rec('NET PARA', '2026-11', '2026-11-10', 50),
    retorno('NET PARA', '2026-11', '2026-11-19', 20),
    rec('RA', '2026-11', '2026-11-05', 400, { classificacao: 'REPASSES ( C )', planoContas: 'Repasse' }), // repasse: fora
    rec('RA', '2026-11', '2026-11-05', 80, { planoContas: 'Outras Receitas' }),                           // Outras Receitas: fora
    rec('RA', '2026-11', '2026-11-05', 90, { status: 'rejeitado' }),                                      // rejeitada: fora
  ];

  it('soma só o pago entre os dias, da competência; Retorno D+1 separado; IBL NET e NET PARA em linhas próprias, na ordem do Fechamento', () => {
    const r = receitasDoPeriodo(movsNov(), [], TIPOS, { mes: '2026-11', deDia: 1, ateDia: 18, incluirRetorno: true });
    expect(r.dataRetorno).toBe('2026-11-19');
    expect(r.porEmpresa).toEqual([
      { empresa: 'RA', total: 1300, retorno: 300 },
      { empresa: 'IBL NET', total: 200, retorno: 0 },
      { empresa: 'NET PARA', total: 70, retorno: 20 },
    ]);
    expect([r.total, r.retorno]).toEqual([1570, 320]);
  });

  it('sem a opção, o Retorno D+1 não entra', () => {
    const r = receitasDoPeriodo(movsNov(), [], TIPOS, { mes: '2026-11', deDia: 1, ateDia: 18, incluirRetorno: false });
    expect([r.total, r.retorno, r.dataRetorno]).toEqual([1250, 0, null]);
  });

  it('Retorno já abatido dos depósitos via boleto (como na Visão Geral)', () => {
    const movs = [retorno('RA', '2026-11', '2026-11-03', 1000), rec('RA', '2026-11', '2026-11-03', 250, { planoContas: 'Depósitos', item: 'DEPOSITO BOLETO 123' })];
    expect(receitasDoPeriodo(movs, [], TIPOS, { mes: '2026-11', deDia: 1, ateDia: 18, incluirRetorno: false }).porEmpresa).toEqual([{ empresa: 'RA', total: 750, retorno: 0 }]);
  });
});

describe('comparativo, título e planilha', () => {
  const a = receitasDoPeriodo([rec('RA', '2026-10', '2026-10-05', 1000), retorno('RA', '2026-10', '2026-10-19', 100), rec('IBL NET', '2026-10', '2026-10-05', 500)], [], TIPOS, { mes: '2026-10', deDia: 1, ateDia: 18, incluirRetorno: true });
  const b = receitasDoPeriodo([rec('RA', '2026-11', '2026-11-05', 1200), rec('IBL NET', '2026-11', '2026-11-05', 400)], [], TIPOS, { mes: '2026-11', deDia: 1, ateDia: 18, incluirRetorno: true });
  it('diferença B − A em valor e %; linha TOTAL', () => {
    const c = comparativoReceitasPeriodo(a, b);
    expect(c.linhas.map(l => [l.empresa, l.a?.total, l.b?.total, l.diferenca, l.pct])).toEqual([['RA', 1100, 1200, 100, 9.09], ['IBL NET', 500, 400, -100, -20]]);
    expect([c.total.a?.total, c.total.b?.total, c.total.diferenca, c.total.a?.retorno]).toEqual([1600, 1600, 0, 100]);
  });
  it('título "Comparativo receitas 01 a 18 – com retorno do dia 19"; colunas com total e retorno separados', () => {
    expect(tituloComparativoReceitas(a)).toBe('Comparativo receitas 01 a 18 – com retorno do dia 19');
    const l = linhasPlanilhaReceitas(a, b);
    expect(l[1]).toEqual(['Empresa', 'out/2026 total', 'out/2026 retorno (19/10)', 'nov/2026 total', 'nov/2026 retorno (19/11)', 'Diferença (B − A)', 'Diferença %']);
    expect(l.at(-1)).toEqual(['TOTAL', 1600, 100, 1600, 0, 0, 0]);
    expect(csvReceitasPeriodo(a, b).split('\n')[2]).toBe('RA;1100,00;100,00;1200,00;0,00;100,00;9,09');
  });
});

// ---------- Card na tela ----------
const sb = vi.hoisted(() => ({ porMes: {} as Record<string, any[]> }));
vi.mock('@/lib/store', async orig => ({ ...(await orig<typeof import('@/lib/store')>()), buscarCompetenciaLeve: async (mes: string) => sb.porMes[mes] ?? [] }));
vi.mock('@/hooks/use-base-abatimento', () => ({ useBaseAbatimento: () => [] }));
vi.mock('@/components/resumo-por-tipo', () => ({ useTiposReceita: () => ({ tipos: TIPOS }) }));
import { ComparativoReceitasPeriodo } from '@/components/comparativo-receitas-periodo';

describe('card "Comparativo de receitas por período"', () => {
  beforeEach(() => {
    cleanup(); localStorage.clear();
    sb.porMes = {
      '2026-10': [rec('RA', '2026-10', '2026-10-05', 1000), retorno('RA', '2026-10', '2026-10-19', 100), rec('IBL NET', '2026-10', '2026-10-05', 500), rec('NET PARA', '2026-10', '2026-10-05', 60)],
      '2026-11': [rec('RA', '2026-11', '2026-11-05', 1200), rec('IBL NET', '2026-11', '2026-11-05', 400), rec('NET PARA', '2026-11', '2026-11-05', 70)],
    };
  });
  it('Empresa | out | nov | Diferença; retorno D+1 abaixo do valor; TOTAL; diferença negativa em vermelho; título', async () => {
    render(<ComparativoReceitasPeriodo mesInicialA="2026-10" mesInicialB="2026-11" meses={['2026-11', '2026-10']} />);
    // nada carrega antes do "Calcular" (a carga das duas competências é grande)
    expect(screen.queryByRole('table', { name: 'Receitas por empresa no período' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Calcular comparativo' }));
    const tabela = screen.getByRole('table', { name: 'Receitas por empresa no período' });
    await waitFor(() => expect(tabela.querySelector('[data-empresa="RA"]')).toBeTruthy());
    expect([...tabela.querySelectorAll('tbody tr')].map(tr => tr.getAttribute('data-empresa'))).toEqual(['RA', 'IBL NET', 'NET PARA']);
    const ra = tabela.querySelector('[data-empresa="RA"]') as HTMLElement;
    expect(ra.textContent).toContain('1.100,00');
    expect(within(ra).getByText(/retorno 19\/10: R\$\s*100,00/)).toBeTruthy();
    expect(tabela.querySelector('[data-empresa="IBL NET"] [data-diferenca]')!.className).toMatch(/text-red/);
    expect(tabela.querySelectorAll('[data-empresa="IBL NET"] [data-retorno]')).toHaveLength(0); // sem retorno: sem a linha
    const total = tabela.querySelector('[data-total]') as HTMLElement;
    expect(total.textContent).toContain('TOTAL');
    expect(total.textContent).toContain('1.660,00');
    expect(within(total).getByText(/retorno 19\/10/)).toBeTruthy();
    expect(screen.getByText(/Comparativo receitas 01 a 18 – com retorno do dia 19/)).toBeTruthy();
    // desmarcar a opção tira o retorno
    fireEvent.click(screen.getByLabelText('Incluir retorno D+1'));
    expect(ra.textContent).toContain('1.000,00');
    expect(tabela.querySelectorAll('[data-retorno]')).toHaveLength(0);
  });
});
