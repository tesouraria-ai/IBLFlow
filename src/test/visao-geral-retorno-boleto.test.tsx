import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';

// Resumo sintético (mesmo formato do servidor) e depósitos do mês; sem dados reais.
const sb = vi.hoisted(() => ({ resumos: {} as Record<string, any>, depositos: [] as any[], base: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({}), auth: { getUser: async () => ({ data: { user: null } }) } } }));
vi.mock('@/hooks/use-periodo', () => ({ useResumoMes: (_c: string, _r: string, mes: string) => ({ resumo: sb.resumos[mes], carregando: false }) }));
vi.mock('@/lib/resumo-mes', async (orig) => ({ ...(await orig<typeof import('@/lib/resumo-mes')>()), carregarTransferenciasDoMes: async () => [], carregarEmAbertoDoMes: async () => [], carregarReceitasForaDoMes: async () => sb.depositos, carregarBaseDoAbatimento: async () => sb.base }));
vi.mock('@/components/card-orcamento', () => ({ CardOrcamento: () => null }));
// Base do abatimento (Retorno e depósitos via boleto das bordas do mês): a leitura carregarBaseDoAbatimento (acima).

import { resumirMes } from '@/lib/resumo-mes';
import { useStore } from '@/lib/store';
import { VisaoGeral } from '@/components/pages/visao-geral';
import { OBS_RETORNO_ABATIDO } from '@/lib/abatimento-retorno';

(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const conta = { banco: 'BB 1111-1', empresaNome: 'ALFA', filial: '' };
const mov = (id: string, campos: Record<string, any>): any => ({ id, ...conta, dataPagamento: '2026-10-10', status: 'pendente', classificacao: 'RECEITAS', ...campos });
const RET = mov('r1', { planoContas: 'Retorno', valor: 1000 });
const DIN = mov('r2', { planoContas: 'Dinheiro', valor: 200, dataPagamento: '2026-10-11' });
const BOL = mov('d1', { planoContas: 'Depósitos', item: 'DEP BOLETO 77', valor: 150 });
const DEP = mov('d2', { planoContas: 'Depósitos', item: 'DEP DINHEIRO', valor: 90 });
const DESP = mov('x1', { classificacao: 'DESPESAS ADMINISTRATIVAS', planoContas: 'Aluguel', valor: 100 });

const valorDoCard = (titulo: string) => document.querySelector(`[data-card-total="${titulo}"] p`)!.textContent!;
/** Categorias exibidas para o tipo (Receitas ou Despesas): seleciona o tipo no painel e lê a lista com os nomes. */
const barras = (tipo: 'Receitas' | 'Despesas') => {
  const botao = [...document.querySelectorAll('[aria-label="Tipo de categoria"] button')].find(b => b.textContent === tipo) as HTMLButtonElement;
  if (botao.getAttribute('aria-pressed') !== 'true') fireEvent.click(botao);
  return (document.querySelector('[data-barras]')!.getAttribute('data-barras') ?? '').split('|');
};

beforeEach(() => {
    useStore.setState({ cargas: {} } as any); // cargas do mês em cache: cada caso começa sem
  cleanup();
  sb.resumos = { '2026-10': { ...resumirMes([RET, DIN, BOL, DEP, DESP], '2026-10', 'pagamento', 'pagamento'), separaAbertos: true } };
  sb.depositos = [BOL, DEP];
  sb.base = [RET, BOL];
  useStore.setState({ mesAno: '2026-10', empresaSelecionada: 'Todas', modoCompetencia: false, atividades: [] } as any);
});

describe('Visão Geral · Retorno abatido dos depósitos via boleto', () => {
  it('card, gráficos, Resumo por dia e Resultado com o Retorno abatido; total do mês = card', async () => {
    render(<VisaoGeral onNavigate={() => {}} />);
    // Receitas = Retorno 1000 − boleto 150 + Dinheiro 200 = 1050 (Depósitos fora, sem voltar a somar)
    await waitFor(() => expect(valorDoCard('Receitas')).toMatch(/1\.050,00/));
    expect(valorDoCard('Resultado')).toMatch(/950,00/);
    await waitFor(() => expect(barras('Receitas')).toEqual(['Retorno', 'Dinheiro']));
    const rodape = [...document.querySelectorAll('tfoot tr')].find(t => t.textContent?.includes('Total do mês'))!;
    expect([...rodape.querySelectorAll('td')][1].textContent).toBe(valorDoCard('Receitas'));
    const dia = (d: string) => [...document.querySelectorAll('tbody tr')].find(t => t.textContent?.startsWith(d))!;
    expect(dia('10/10').querySelectorAll('td')[1].textContent).toMatch(/850,00/); // só Retorno abatido no dia 10
    expect(dia('11/10').querySelectorAll('td')[1].textContent).toMatch(/200,00/);
    expect(document.querySelector('[data-obs-retorno]')!.textContent).toContain(OBS_RETORNO_ABATIDO);
  });

  it('sem depósito com BOLETO: Retorno inteiro e sem observação', async () => {
    sb.resumos = { '2026-10': { ...resumirMes([RET, DIN, DEP, DESP], '2026-10', 'pagamento', 'pagamento'), separaAbertos: true } };
    sb.depositos = [DEP];
    sb.base = [RET];
    render(<VisaoGeral onNavigate={() => {}} />);
    await waitFor(() => expect(valorDoCard('Receitas')).toMatch(/1\.200,00/));
    expect(document.querySelector('[data-obs-retorno]')).toBeNull();
  });
});
