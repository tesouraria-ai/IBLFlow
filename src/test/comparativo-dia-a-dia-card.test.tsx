import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ComparativoDiaADia } from '@/components/comparativo-dia-a-dia';

// Card "Comparativo dia a dia" com lançamentos brutos (o card lê os mesmos hooks da aba Orçamento). Os lançamentos
// abaixo reproduzem os dias de nov/2026 e out/2026 usados nas expectativas (Resultado por dia, Antes e dias 32+).
const sb = vi.hoisted(() => ({ movs: {} as Record<string, any[]> }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: (_c: string, meses: string[]) => ({ movimentos: sb.movs[meses[0]!] ?? [], carregando: false }) }));
vi.mock('@/hooks/use-totais-mes', () => ({ useCargasDoMes: () => ({ cargas: { baseAbatimento: [] }, carregando: false }) }));
vi.mock('@/components/resumo-por-tipo', async () => {
  const { TIPOS_PADRAO } = await vi.importActual<typeof import('@/lib/tipos-receita')>('@/lib/tipos-receita');
  return { useTiposReceita: () => ({ tipos: TIPOS_PADRAO, padrao: true, carregando: false }) };
});

const base = { banco: 'CONTA TESTE / 1-1', filial: 'Filial - Teste', empresaNome: 'EMPRESA TESTE', status: 'aprovado', situacaoPagamento: 'paga' };
const rec = (id: string, valor: number, pag: string, comp: string) => ({ ...base, id, valor, classificacao: 'RECEITA', planoContas: 'Retorno', dataPagamento: pag, dataVencimento: pag, dataLancamento: pag, competencia: comp });
const des = (id: string, valor: number, pag: string, comp: string) => ({ ...base, id, valor, classificacao: 'DESPESAS ADMINISTRATIVAS', planoContas: 'Energia', dataPagamento: pag, dataVencimento: pag, dataLancamento: pag, competencia: comp });
const NOV = [des('n1', 40, '2026-09-20', '2026-11'), rec('n2', 1000, '2026-11-01', '2026-11'), des('n3', 200, '2026-11-01', '2026-11'), rec('n4', 300, '2026-11-05', '2026-11'),
  des('n5', 150, '2026-11-30', '2026-11'), des('n6', 75, '2026-12-01', '2026-11'), rec('n7', 20, '2026-12-03', '2026-11')];
const OUT = [rec('o1', 800, '2026-10-01', '2026-10'), des('o2', 100, '2026-10-01', '2026-10'), des('o3', 50, '2026-10-05', '2026-10'),
  rec('o4', 120, '2026-10-31', '2026-10'), des('o5', 30, '2026-11-01', '2026-10')];

describe('card "Comparativo dia a dia"', () => {
  beforeEach(() => { cleanup(); localStorage.clear(); sb.movs = { '2026-11': NOV, '2026-10': OUT }; });
  const abrir = () => render(<ComparativoDiaADia mesA="2026-11" setMesA={() => {}} mesB="2026-10" setMesB={() => {}} meses={['2026-11', '2026-10']} filtro={() => true} />);

  it('colunas Dia | nov | out | Diferença (A − B); valor com a data e o dia da semana; 31/11 com "—"; Resultado é a métrica padrão', () => {
    abrir();
    const tabela = screen.getByRole('table', { name: 'Comparativo dia a dia' });
    expect([...tabela.querySelectorAll('thead tr:first-child th')].map(th => th.textContent)).toEqual(['Dia', 'nov/2026', 'out/2026', 'Diferença (A − B)']);
    expect(screen.getByRole('button', { name: 'Resultado' }).getAttribute('aria-pressed')).toBe('true');
    const dia1 = tabela.querySelector('[data-linha="dia-1"]')!;
    expect(dia1.querySelector('[data-data="2026-11-01"]')!.textContent).toContain('dom 01/11');
    expect(dia1.querySelector('[data-data="2026-11-01"]')!.textContent).toContain('800,00');
    expect(tabela.querySelector('[data-linha="dia-31"] [data-sem-dia]')!.textContent).toBe('—');
    // dia 32 com a etiqueta discreta; "Antes" no topo
    expect(within(tabela.querySelector('[data-linha="dia-32"]') as HTMLElement).getAllByText('pago em outro mês')).toHaveLength(2);
    expect(tabela.querySelector('tbody tr')!.getAttribute('data-linha')).toBe('antes-0');
  });

  it('acumulado sempre visível ao lado do valor do dia; diferença do dia e acumulada; sem o botão "Acumulado"', () => {
    abrir();
    expect(screen.queryByRole('button', { name: 'Acumulado' })).toBeNull();
    expect(screen.getAllByRole('button').filter(b => b.getAttribute('aria-pressed') !== null).map(b => b.textContent)).toEqual(['Resultado', 'Entradas', 'Saídas']);
    const tabela = screen.getByRole('table', { name: 'Comparativo dia a dia' });
    expect([...tabela.querySelectorAll('thead tr:nth-child(2) th')].map(th => th.textContent)).toEqual(['do dia', 'acumulado', 'do dia', 'acumulado', 'do dia', 'acumulada']);
    const d5 = tabela.querySelector('[data-linha="dia-5"]')!;
    expect(d5.querySelector('[data-acumulado="a"]')!.textContent).toContain('1.060,00'); // −40 + 800 + 300
    expect(d5.querySelector('[data-acumulado="b"]')!.textContent).toContain('650,00');   // 700 − 50
    expect(d5.querySelector('[data-diferenca="acumulada"]')!.textContent).toContain('410,00');
    const total = tabela.querySelector('[data-total]')!;
    expect(total.querySelector('[data-acumulado="a"]')!.textContent).toContain('855,00'); // = total do mês
    expect(total.querySelector('[data-acumulado="b"]')!.textContent).toContain('740,00');
  });

  it('Saídas: menor é melhor (gastou mais no dia → vermelho)', () => {
    abrir();
    fireEvent.click(screen.getByRole('button', { name: 'Saídas' }));
    const tabela = screen.getByRole('table', { name: 'Comparativo dia a dia' });
    const difDia1 = tabela.querySelector('[data-linha="dia-1"] [data-diferenca="dia"]')!;
    expect(difDia1.textContent).toContain('100,00'); // 200 − 100
    expect(difDia1.className).toMatch(/text-red/);
  });

  it('sem rolagem horizontal: tabela de largura fixa dentro de um contêiner só com rolagem vertical', () => {
    abrir();
    const tabela = screen.getByRole('table', { name: 'Comparativo dia a dia' });
    expect(tabela.className).toMatch(/table-fixed/);
    expect(tabela.parentElement!.className).toMatch(/overflow-y-auto/);
    expect(tabela.parentElement!.className).toMatch(/overflow-x-hidden/);
  });
});
