import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';

// Resumos sintéticos por mês (o mesmo formato do resumo do servidor).
const sb = vi.hoisted(() => ({ resumos: {} as Record<string, any> }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({}), auth: { getUser: async () => ({ data: { user: null } }) } } }));
vi.mock('@/hooks/use-periodo', () => ({ useResumoMes: (_c: string, _r: string, mes: string) => ({ resumo: sb.resumos[mes], carregando: false }) }));
vi.mock('@/lib/resumo-mes', async (orig) => ({ ...(await orig<typeof import('@/lib/resumo-mes')>()), carregarTransferenciasDoMes: async () => [], carregarEmAbertoDoMes: async () => [] }));
vi.mock('@/components/card-orcamento', () => ({ CardOrcamento: () => null }));

import { resultadoDasTotais, separarRetiradas } from '@/lib/resumo-mes';
import { useStore } from '@/lib/store';
import { VisaoGeral } from '@/components/pages/visao-geral';

// jsdom não tem ResizeObserver (os gráficos usam).
(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const conta = { banco: 'BB 1111-1', empresaNome: 'ALFA', filial: '' };
const classe = (receita: boolean, classificacao: string, total: number) => ({ ...conta, receita, classificacao, plano: 'Plano', total, qtd: 1, outroMes: 0 });
const resumo = (mes: string, classes: any[]) => ({ mes, criterio: 'pagamento', referencia: 'pagamento', dias: [], classes, candidatos: [], abertas: [], separaAbertos: true });
const valorDoCard = (titulo: string) => document.querySelector(`[data-card-total="${titulo}"] p`)!.textContent!;

describe('separarRetiradas', () => {
  it('tira RETIRADAS DOS SÓCIOS das despesas; sem retirada, nada muda', () => {
    expect(separarRetiradas(new Map([['DESPESAS ADMINISTRATIVAS', 100], ['RETIRADAS DOS SÓCIOS', 50]]), 150)).toEqual({ despesas: 100, retiradas: 50 });
    expect(separarRetiradas(new Map([['DESPESAS ADMINISTRATIVAS', 100]]), 100)).toEqual({ despesas: 100, retiradas: 0 });
  });
});

describe('Resultado = Receitas − Despesas − Retiradas (regra única)', () => {
  it('receitas 100, despesas 60, retiradas 30 → 10; com retiradas 50 → −10', () => {
    expect(resultadoDasTotais(100, 60, 30)).toBe(10);
    expect(resultadoDasTotais(100, 60, 50)).toBe(-10);
  });
});

describe('Visão Geral · Resultado: cor e dica', () => {
  beforeEach(() => {
    useStore.setState({ cargas: {} } as any);
    cleanup();
    useStore.setState({ mesAno: '2026-10', empresaSelecionada: 'Todas', modoCompetencia: false, atividades: [] } as any);
  });
  const tela = (retirada: number) => {
    sb.resumos = { '2026-10': resumo('2026-10', [classe(true, 'RECEITAS', 100), classe(false, 'DESPESAS ADMINISTRATIVAS', 60), classe(false, 'RETIRADAS DOS SÓCIOS', retirada)]) };
    render(<VisaoGeral onNavigate={() => {}} />);
  };
  const card = () => document.querySelector('[data-card-total="Resultado"]') as HTMLElement;

  it('receitas 100, despesas 60, retiradas 30 → Resultado 10,00 em verde, com a dica da fórmula', async () => {
    tela(30);
    await waitFor(() => expect(valorDoCard('Resultado')).toMatch(/10,00/));
    expect(card().querySelector('p')!.className).toContain('text-positivo');
    expect(card().getAttribute('title')).toBe('Receitas − Despesas − Retiradas');
  });

  it('com retiradas 50 → Resultado −10,00 em vermelho', async () => {
    tela(50);
    await waitFor(() => expect(valorDoCard('Resultado')).toMatch(/10,00/));
    expect(valorDoCard('Resultado')).toMatch(/-|−/);
    expect(card().querySelector('p')!.className).toContain('text-negativo');
  });
});

describe('Visão Geral · cards Receitas / Despesas / Retiradas / Resultado', () => {
  beforeEach(() => {
    useStore.setState({ cargas: {} } as any); // cargas do mês em cache: cada caso começa sem
    cleanup();
    sb.resumos = {
      '2026-10': resumo('2026-10', [classe(true, 'RECEITAS', 1000), classe(false, 'DESPESAS ADMINISTRATIVAS', 100), classe(false, 'RETIRADAS DOS SÓCIOS', 50)]),
      '2026-11': resumo('2026-11', [classe(true, 'RECEITAS', 400), classe(false, 'DESPESAS ADMINISTRATIVAS', 30)]),
    };
    useStore.setState({ mesAno: '2026-10', empresaSelecionada: 'Todas', modoCompetencia: false, atividades: [] } as any);
  });

  it('despesa 100 e retirada 50: Despesas = 100, Retiradas = 50, Resultado = receitas − despesa − retirada = 850 (4 cards, na ordem)', async () => {
    render(<VisaoGeral onNavigate={() => {}} />);
    await waitFor(() => expect(valorDoCard('Despesas')).toMatch(/100,00/));
    expect([...document.querySelectorAll('[data-cards-totais] [data-card-total]')].map(c => c.getAttribute('data-card-total'))).toEqual(['Resultado', 'Receitas', 'Despesas', 'Retiradas']); // herói (Resultado) e os três totais ao lado
    expect(valorDoCard('Receitas')).toMatch(/1\.000,00/);
    expect(valorDoCard('Retiradas')).toMatch(/50,00/);
    expect(valorDoCard('Resultado')).toMatch(/850,00/);
  });

  it('sem retirada: Retiradas = 0 e Despesas/Resultado como antes; mudar o mês atualiza os 4 cards juntos', async () => {
    render(<VisaoGeral onNavigate={() => {}} />);
    await waitFor(() => expect(valorDoCard('Retiradas')).toMatch(/50,00/));
    act(() => { useStore.setState({ mesAno: '2026-11' } as any); });
    await waitFor(() => expect(valorDoCard('Receitas')).toMatch(/400,00/));
    expect(valorDoCard('Despesas')).toMatch(/30,00/);
    expect(valorDoCard('Retiradas')).toMatch(/0,00/);
    expect(valorDoCard('Retiradas')).not.toMatch(/50,00/);
    expect(valorDoCard('Resultado')).toMatch(/370,00/);
  });
});
