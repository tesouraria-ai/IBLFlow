// Comparativo de despesas: cada classificação se abre nos seus planos de contas. A soma dos planos precisa ser igual
// ao total da classificação em cada competência; o que não tiver plano aparece como "Sem plano definido".
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react';
import { calcularComparativo, linhasDePlanos, SEM_PLANO } from '@/lib/comparativo';
import { CARGAS_VAZIAS, comparativoDeResumos, resumirMes } from '@/lib/resumo-mes';
import type { Movimento } from '@/lib/types';

vi.mock('@/integrations/supabase/client', () => {
  // Só a situação da competência (meses_fechados) é lida; lançamentos nunca.
  const fechados: any = { select: () => fechados, order: () => fechados, then: (ok: any) => Promise.resolve({ data: [], error: null }).then(ok) };
  return { supabase: {
    from: (t: string) => { if (t === 'meses_fechados') return fechados; throw new Error('não deveria consultar ' + t); },
    rpc: async () => ({ data: null, error: { code: 'PGRST202' } }),
    auth: { getUser: async () => ({ data: { user: null } }) },
  } };
});
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
import { useStore, chaveCargas, chaveResumo } from '@/lib/store';
import { Comparativo } from '@/components/pages/comparativo';

let n = 0;
const mov = (competencia: string, classificacao: string, planoContas: string, valor: number, extra: Partial<Movimento> = {}): Movimento => {
  n++;
  const data = `${competencia}-${String(1 + (n % 27)).padStart(2, '0')}`;
  return { id: `m${n}`, dataLancamento: data, dataVencimento: data, dataPagamento: data, competencia, classificacao, planoContas, valor,
    banco: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia', item: '', formaPagamento: '', centroCusto: '', status: 'pendente', ...extra } as Movimento;
};
const MESES: [string, string, string] = ['2026-01', '2026-02', '2026-03'];
const movs: Movimento[] = [
  mov('2026-01', 'CUSTOS TRABALHISTAS', 'Salários', 1000), mov('2026-01', 'CUSTOS TRABALHISTAS', 'Salários', 500.5),
  mov('2026-01', 'CUSTOS TRABALHISTAS', 'Férias', 200), mov('2026-02', 'CUSTOS TRABALHISTAS', 'Salários', 1600),
  mov('2026-03', 'CUSTOS TRABALHISTAS', 'Salários', 1700), mov('2026-03', 'CUSTOS TRABALHISTAS', 'Férias', 2500),
  mov('2026-03', 'CUSTOS TRABALHISTAS', '', 33.33), // sem plano
  mov('2026-03', 'CUSTOS TRABALHISTAS', 'Férias', -0.01), // estorno
  mov('2026-01', 'DESPESAS FINANCEIRAS', 'Tarifas', 10), mov('2026-03', 'DESPESAS FINANCEIRAS', 'Juros', 99.9),
  // Transferência entre contas (fora do total na visão "Todas as contas"): sai da Açailândia, entra em Balsas.
  { ...mov('2026-03', 'REPASSES ( D )', 'Transferência', 300), dataPagamento: '2026-03-10', dataVencimento: '2026-03-10', dataLancamento: '2026-03-10' },
  { ...mov('2026-03', 'REPASSES ( C )', 'Transferência', 300, { banco: 'BALSAS / 12345-6' }), dataPagamento: '2026-03-10', dataVencimento: '2026-03-10', dataLancamento: '2026-03-10' },
  mov('2026-03', 'REPASSES ( D )', 'Aporte', 50),
];
const soma = (vs: number[]) => Math.round(vs.reduce((t, v) => t + v, 0) * 100) / 100;

function conferirSomas(linhas: { grupo: string; valores: number[]; planos?: { valores: number[] }[] }[]) {
  for (const l of linhas) {
    expect(l.planos?.length).toBeGreaterThan(0);
    for (let i = 0; i < 3; i++) expect(soma(l.planos!.map(p => p.valores[i]))).toBe(l.valores[i]);
  }
}

describe('agregação por classificação → plano de contas', () => {
  for (const separar of [false, true]) {
    it(`soma dos planos = total da classificação em cada competência (${separar ? 'todas as contas' : 'sem separar transferências'})`, () => {
      const c = calcularComparativo(movs, { mesReferencia: '2026-03', tipo: 'despesas', filtro: () => true, separarTransferencias: separar, mesPor: 'competencia' });
      conferirSomas(c.linhas);
      const r = comparativoDeResumos(MESES.map(m => resumirMes(movs, m, 'competencia', 'pagamento')), MESES, 'despesas', { filtro: () => true, separarTransferencias: separar });
      conferirSomas(r.linhas);
      expect(r.linhas.map(l => [l.grupo, l.valores, l.planos])).toEqual(c.linhas.map(l => [l.grupo, l.valores, l.planos]));
    });
  }

  it('planos em ordem do maior para o menor na competência mais recente; sem plano → "Sem plano definido"', () => {
    const c = calcularComparativo(movs, { mesReferencia: '2026-03', tipo: 'despesas', filtro: () => true, separarTransferencias: true, mesPor: 'competencia' });
    const custos = c.linhas.find(l => l.grupo === 'CUSTOS TRABALHISTAS')!;
    expect(custos.valores).toEqual([1700.5, 1600, 4233.32]);
    expect(custos.planos!.map(p => [p.plano, p.valores])).toEqual([
      ['Férias', [200, 0, 2499.99]],
      ['Salários', [1500.5, 1600, 1700]],
      [SEM_PLANO, [0, 0, 33.33]],
    ]);
    expect(custos.planos![1].variacoes).toEqual([6.6, 6.3]);
    // Transferência entre contas fica fora (como na linha principal); o aporte sem par continua.
    const repasses = c.linhas.find(l => l.grupo === 'REPASSES ( D )')!;
    expect(repasses.valores[2]).toBe(50);
    expect(repasses.planos!.map(p => p.plano)).toEqual(['Aporte']);
  });

  it('diferença entre a soma dos planos e o total vira "Sem plano definido" (nada é escondido)', () => {
    const planos = linhasDePlanos(new Map([['Salários', [100, 200, 300]], ['Férias', [10, 20, 30]]]), [110, 225, 329.5]);
    expect(planos.map(p => [p.plano, p.valores])).toEqual([['Salários', [100, 200, 300]], ['Férias', [10, 20, 30]], [SEM_PLANO, [0, 5, -0.5]]]);
    expect(soma(planos.map(p => p.valores[1]))).toBe(225);
  });

  it('receitas continuam por plano de contas, sem sublinhas', () => {
    const c = calcularComparativo([mov('2026-03', 'RECEITAS', 'Mensalidades', 10)], { mesReferencia: '2026-03', tipo: 'receitas', filtro: () => true, separarTransferencias: false });
    expect(c.linhas[0].planos).toBeUndefined();
  });
});

describe('tela: expandir e recolher os planos', () => {
  beforeEach(() => {
    cleanup();
    const resumos = Object.fromEntries(MESES.map(m => [chaveResumo('competencia', 'pagamento', m), { status: 'ok', resumo: resumirMes(movs, m, 'competencia', 'pagamento') }]));
    // Cargas extras do mês (transferências, em aberto, depósitos, base do abatimento, retiradas) já em cache, vazias.
    const cargas = Object.fromEntries(MESES.map(m => [chaveCargas(m), { status: 'ok', cargas: CARGAS_VAZIAS }]));
    useStore.setState({ mesAno: '2026-03', empresaSelecionada: 'Todas', dataReferencia: 'pagamento', agregados: [], resumos, cargas, empresas: [], bancos: [] } as any);
  });

  it('começa recolhido; seta com aria-expanded; clicar na linha também alterna; Expandir/Recolher todas', () => {
    render(<Comparativo />);
    fireEvent.click(screen.getByRole('button', { name: 'Despesas' }));
    const tabela = screen.getByRole('table', { name: 'Comparativo por classificação' });
    const seta = within(tabela).getByRole('button', { name: 'Expandir planos de CUSTOS TRABALHISTAS' });
    expect(seta.getAttribute('aria-expanded')).toBe('false');
    expect(tabela.querySelectorAll('[data-plano-de]')).toHaveLength(0);

    fireEvent.click(seta);
    expect(within(tabela).getByRole('button', { name: 'Recolher planos de CUSTOS TRABALHISTAS' }).getAttribute('aria-expanded')).toBe('true');
    const sub = [...tabela.querySelectorAll('[data-plano-de="CUSTOS TRABALHISTAS"]')];
    expect(sub.map(tr => tr.querySelector('td')!.textContent)).toEqual(['Férias', 'Salários', SEM_PLANO]);
    expect(sub[0].querySelectorAll('td')).toHaveLength(6); // mesmas colunas da linha principal
    expect(sub[0].textContent!.replace(/\s/g, ' ')).toContain('R$ 2.499,99');

    fireEvent.click(within(tabela).getByText('CUSTOS TRABALHISTAS')); // a linha inteira
    expect(tabela.querySelectorAll('[data-plano-de]')).toHaveLength(0);

    fireEvent.click(within(tabela).getByRole('button', { name: 'Expandir todas' }));
    expect(new Set([...tabela.querySelectorAll('[data-plano-de]')].map(tr => tr.getAttribute('data-plano-de')))).toEqual(new Set(['CUSTOS TRABALHISTAS', 'DESPESAS FINANCEIRAS'])); // REPASSES (com ou sem par, inclusive Aporte) nunca entram no Comparativo
    fireEvent.click(within(tabela).getByRole('button', { name: 'Recolher todas' }));
    expect(tabela.querySelectorAll('[data-plano-de]')).toHaveLength(0);
  });
});
