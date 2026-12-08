import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { resumoEmpresasVisivel, resumoPorTipo, resumoVisivel, SEM_TIPO, TIPOS_PADRAO } from '@/lib/tipos-receita';

// Receitas sintéticas (sem dados reais do banco).
const r = (id: number, campos: Record<string, any>) => ({ id: String(id), classificacao: 'RECEITAS', valor: 100, empresaNome: 'ALFA', banco: 'BB 1234', item: 'RECEBIMENTO', planoContas: 'Outras Receitas', dataPagamento: '2026-10-02', ...campos });
const MOVS = [
  r(1, { planoContas: 'Retorno', valor: 10 }),
  r(2, { item: 'PIX RECEBIDO', valor: 20 }),
  r(3, { item: 'DEP DINHEIRO', valor: 300 }), // Depósitos: fora do quadro
  r(4, { item: 'TED RECEBIDA', valor: 400 }), // Sem tipo: fora do quadro
  r(5, { planoContas: 'Cartão', valor: 5, empresaNome: 'BETA' }),
  r(6, { item: 'TED RECEBIDA', valor: 50, empresaNome: 'GAMA' }), // só Sem tipo: empresa não aparece
  r(7, { item: 'DEP DINHEIRO', valor: 80, dataPagamento: '2026-10-09' }), // dia só com Depósitos: não aparece
  r(8, { item: 'TED RECEBIDA', valor: 70, dataPagamento: '2026-10-10' }), // dia só com Sem tipo: não aparece
  r(9, { item: 'PIX RECEBIDO', valor: 15, dataPagamento: '2026-10-12' }),
];

const sb = vi.hoisted(() => ({ movs: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({}), auth: { getUser: async () => ({ data: { user: null } }) } } }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movs, carregando: false }) }));
vi.mock('@/lib/tipos-receita', async (orig) => ({ ...(await orig<typeof import('@/lib/tipos-receita')>()), carregarTiposReceita: async () => ({ tipos: (await orig<typeof import('@/lib/tipos-receita')>()).TIPOS_PADRAO, padrao: true }) }));

import { useStore } from '@/lib/store';
import { ResumoPorTipo } from '@/components/resumo-por-tipo';

beforeEach(() => { cleanup(); sb.movs = MOVS; useStore.setState({ mesAno: '2026-10', empresaSelecionada: 'Todas', modoCompetencia: false, empresas: [] } as any); });

describe('Resumo por empresa: sem "Sem tipo" e sem "Depósitos"', () => {
  it('helper: colunas visíveis e totais só delas', () => {
    const v = resumoEmpresasVisivel(resumoPorTipo(MOVS, TIPOS_PADRAO, '2026-10', 'caixa'));
    expect(v.colunas).not.toContain(SEM_TIPO);
    expect(v.colunas).not.toContain('Depósitos');
    expect(v.empresas.map(e => [e.empresa, e.total])).toEqual([['ALFA', 45], ['BETA', 5]]);
    expect(v.total).toBe(50);
    for (const e of v.empresas) expect(e.total).toBeCloseTo(v.colunas.reduce((s, c) => s + (e.valores[c] ?? 0), 0), 2);
  });

  it('tela: o quadro não mostra as colunas e o total da linha é a soma das colunas visíveis', async () => {
    render(<ResumoPorTipo />);
    const tabela = await screen.findByRole('table', { name: 'Receitas por empresa e tipo' });
    const cab = within(tabela).getAllByRole('columnheader').map(th => th.textContent);
    expect(cab).not.toContain(SEM_TIPO);
    expect(cab).not.toContain('Depósitos');
    expect(cab.at(-1)).toBe('Total');
    const parse = (t: string | null) => (t === '—' ? 0 : Number(String(t).replace(/[^\d,-]/g, '').replace(',', '.')));
    const linhas = within(tabela).getAllByRole('row').slice(1);
    const nomes = linhas.map(l => l.querySelector('td')?.textContent);
    expect(nomes).toEqual(['ALFA', 'BETA', 'Total']);
    for (const l of linhas) {
      const cel = [...l.querySelectorAll('td')].slice(1).map(td => parse(td.textContent));
      const total = cel.pop()!;
      expect(total).toBeCloseTo(cel.reduce((s, v) => s + v, 0), 2);
    }
    expect(parse(linhas.at(-1)!.querySelectorAll('td')[cab.length - 1].textContent)).toBe(50);
  });
});

describe('Receitas por dia e tipo: sem "Sem tipo" e sem "Depósitos"', () => {
  it('helper: dias só com colunas ocultas saem; total do dia = soma das colunas visíveis', () => {
    const v = resumoVisivel(resumoPorTipo(MOVS, TIPOS_PADRAO, '2026-10', 'caixa'));
    expect(v.colunas).not.toContain(SEM_TIPO);
    expect(v.colunas).not.toContain('Depósitos');
    expect(v.dias.map(d => [d.data, d.total])).toEqual([['2026-10-02', 35], ['2026-10-12', 15]]);
    expect(v.total).toBe(50);
    expect(v.total).toBeCloseTo(Object.values(v.totais).reduce((s, x) => s + x, 0), 2);
  });

  it('tela: sem as colunas, sem linhas vazias, e cada linha (e o rodapé) soma as colunas visíveis', async () => {
    render(<ResumoPorTipo />);
    const tabela = await screen.findByRole('table', { name: 'Receitas por dia e tipo' });
    const cab = within(tabela).getAllByRole('columnheader').map(th => th.textContent);
    expect(cab).not.toContain(SEM_TIPO);
    expect(cab).not.toContain('Depósitos');
    expect(cab.at(-1)).toBe('Total do dia');
    const parse = (t: string | null) => (t === '—' ? 0 : Number(String(t).replace(/[^\d,-]/g, '').replace(',', '.')));
    const linhas = within(tabela).getAllByRole('row').slice(1);
    expect(linhas.map(l => l.querySelector('td')?.textContent?.slice(0, 5))).toEqual(['02/10', '12/10', 'Total']);
    for (const l of linhas) {
      const cel = [...l.querySelectorAll('td')].slice(1).map(td => parse(td.textContent));
      const total = cel.pop()!;
      expect(total).toBeGreaterThan(0);
      expect(total).toBeCloseTo(cel.reduce((s, x) => s + x, 0), 2);
    }
  });
});
