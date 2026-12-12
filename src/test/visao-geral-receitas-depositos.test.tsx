import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';

// Resumo sintético do mês (mesmo formato do resumo do servidor); sem dados reais.
const sb = vi.hoisted(() => ({ resumos: {} as Record<string, any>, depositos: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({}), auth: { getUser: async () => ({ data: { user: null } }) } } }));
vi.mock('@/hooks/use-periodo', () => ({ useResumoMes: (_c: string, _r: string, mes: string) => ({ resumo: sb.resumos[mes], carregando: false }) }));
vi.mock('@/lib/resumo-mes', async (orig) => ({ ...(await orig<typeof import('@/lib/resumo-mes')>()), carregarTransferenciasDoMes: async () => [], carregarEmAbertoDoMes: async () => [], carregarReceitasForaDoMes: async () => sb.depositos }));
vi.mock('@/components/card-orcamento', () => ({ CardOrcamento: () => null }));

import { ehReceitaForaPaga, ehPlanoDepositos, resumirMes, resumoSemReceitasFora } from '@/lib/resumo-mes';
import { useStore } from '@/lib/store';
import { VisaoGeral } from '@/components/pages/visao-geral';

(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const conta = { banco: 'BB 1111-1', empresaNome: 'ALFA', filial: '' };
const mov = (id: string, campos: Record<string, any>): any => ({ id, ...conta, dataPagamento: '2026-10-05', status: 'pendente', ...campos });
const DEP = mov('d1', { classificacao: 'RECEITAS', planoContas: 'Depósitos', valor: 300 });
const DIN = mov('d2', { classificacao: 'RECEITAS', planoContas: 'Dinheiro', valor: 200 });
const DESP = mov('d3', { classificacao: 'DESPESAS ADMINISTRATIVAS', planoContas: 'Aluguel', valor: 120 });
const valorDoCard = (titulo: string) => document.querySelector(`[data-card-total="${titulo}"] p`)!.textContent!;
/** Categorias exibidas para o tipo (Receitas ou Despesas): seleciona o tipo no painel e lê a lista com os nomes. */
const barrasDoGrafico = (tipo: 'Receitas' | 'Despesas') => {
  const botao = [...document.querySelectorAll('[aria-label="Tipo de categoria"] button')].find(b => b.textContent === tipo) as HTMLButtonElement;
  if (botao.getAttribute('aria-pressed') !== 'true') fireEvent.click(botao);
  const lista = document.querySelector('[data-barras]')!;
  expect(lista.getAttribute('data-tipo-categorias')).toBe(tipo.toLowerCase());
  return (lista.getAttribute('data-barras') ?? '').split('|').filter(Boolean);
};

describe('plano Depósitos', () => {
  it('reconhece o plano com ou sem código e acento', () => {
    expect(ehPlanoDepositos('Depósitos')).toBe(true);
    expect(ehPlanoDepositos('1.1.4 – Depositos')).toBe(true);
    expect(ehPlanoDepositos('Dinheiro')).toBe(false);
    expect(ehPlanoDepositos('Depósitos judiciais')).toBe(false);
  });
  it('só depósito pago, de receita, fora de repasse', () => {
    expect(ehReceitaForaPaga(DEP)).toBe(true);
    expect(ehReceitaForaPaga({ ...DEP, dataPagamento: '' })).toBe(false);
    expect(ehReceitaForaPaga({ ...DEP, classificacao: 'REPASSES ( C )' })).toBe(false);
    expect(ehReceitaForaPaga({ ...DIN })).toBe(false);
  });
  it('tira Depósitos das classes e das receitas do dia; despesas não mudam', () => {
    const base = resumirMes([DEP, DIN, DESP], '2026-10', 'pagamento', 'pagamento');
    const r = resumoSemReceitasFora(base, [DEP])!;
    expect(r.classes.filter(c => c.receita).map(c => c.plano)).toEqual(['Dinheiro']);
    expect(r.dias.reduce((s, d) => s + d.receitas, 0)).toBe(200);
    expect(r.dias.reduce((s, d) => s + d.despesas, 0)).toBe(120);
  });
});

describe('Visão Geral · receitas sem Depósitos', () => {
  beforeEach(() => {
    useStore.setState({ cargas: {} } as any); // cargas do mês em cache: cada caso começa sem
    cleanup();
    // Depósitos e Dinheiro no mesmo dia e na mesma conta.
    sb.resumos = { '2026-10': { ...resumirMes([DEP, DIN, DESP], '2026-10', 'pagamento', 'pagamento'), separaAbertos: true } };
    sb.depositos = [DEP];
    useStore.setState({ mesAno: '2026-10', empresaSelecionada: 'Todas', modoCompetencia: false, atividades: [] } as any);
  });

  it('receita de Depósitos e de Dinheiro: card e gráfico só com Dinheiro; Resultado = Receitas − Despesas', async () => {
    render(<VisaoGeral onNavigate={() => {}} />);
    await waitFor(() => expect(valorDoCard('Receitas')).toMatch(/200,00/));
    expect(valorDoCard('Receitas')).not.toMatch(/500,00/);
    expect(valorDoCard('Despesas')).toMatch(/120,00/);
    expect(valorDoCard('Resultado')).toMatch(/80,00/);
    await waitFor(() => expect(barrasDoGrafico('Receitas')).toEqual(['Dinheiro']));
    await waitFor(() => expect(barrasDoGrafico('Despesas')).toEqual(['DESPESAS ADMINISTRATIVAS']));
    // Resumo por dia: o dia 05 e o Total do mês só com Dinheiro, igual ao card Receitas
    const rodape = [...document.querySelectorAll('tfoot tr')].find(t => t.textContent?.includes('Total do mês'))!;
    const celulas = [...rodape.querySelectorAll('td')].map(td => td.textContent);
    expect(celulas[1]).toBe(valorDoCard('Receitas'));
    expect(celulas[1]).toMatch(/200,00/);
    expect(celulas[2]).toMatch(/120,00/);
    const dia5 = [...document.querySelectorAll('tbody tr')].find(t => t.textContent?.startsWith('05/10'))!;
    expect(dia5.textContent).toMatch(/200,00/);
    expect(dia5.textContent).not.toMatch(/500,00/);
  });
});

describe('Visão Geral · receitas sem "Outras Receitas"', () => {
  it('card, gráfico e Resumo por dia sem Outras Receitas; Resultado = Receitas − Despesas', async () => {
    cleanup();
    const OUT = mov('o1', { classificacao: 'RECEITAS', planoContas: 'Outras Receitas', valor: 55 });
    sb.resumos = { '2026-10': { ...resumirMes([DIN, OUT, DESP], '2026-10', 'pagamento', 'pagamento'), separaAbertos: true } };
    sb.depositos = [OUT];
    useStore.setState({ mesAno: '2026-10', empresaSelecionada: 'Todas', modoCompetencia: false, atividades: [] } as any);
    render(<VisaoGeral onNavigate={() => {}} />);
    await waitFor(() => expect(valorDoCard('Receitas')).toMatch(/200,00/));
    expect(valorDoCard('Receitas')).not.toMatch(/255,00/);
    expect(valorDoCard('Resultado')).toMatch(/80,00/);
    await waitFor(() => expect(barrasDoGrafico('Receitas')).toEqual(['Dinheiro']));
    const rodape = [...document.querySelectorAll('tfoot tr')].find(t => t.textContent?.includes('Total do mês'))!;
    expect([...rodape.querySelectorAll('td')][1].textContent).toBe(valorDoCard('Receitas'));
    expect(ehReceitaForaPaga(OUT)).toBe(true);
  });
});
