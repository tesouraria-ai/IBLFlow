import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { resumoPorTipo, resumoVisivel, TIPOS_PADRAO, type TipoReceita } from '@/lib/tipos-receita';
import { ehPlanoForaDasReceitas } from '@/lib/abatimento-retorno';

// Configuração com o tipo "Outras Receitas" (como no banco) e receitas sintéticas.
const TIPOS: TipoReceita[] = [...TIPOS_PADRAO, { nome: 'Outras Receitas', ordem: 8, regra_tipo: 'plano', regra_valores: ['Outras Receitas'] }];
const r = (id: number, campos: Record<string, any>) => ({ id: String(id), classificacao: 'RECEITAS', valor: 100, empresaNome: 'ALFA', banco: 'BB 1234', item: 'RECEBIMENTO', planoContas: 'Retorno', dataPagamento: '2026-10-01', competencia: '2026-10', ...campos });
const MOVS = [
  r(1, { valor: 250 }),
  r(2, { item: 'PIX RECEBIDO', planoContas: 'Pix', valor: 40 }),
  r(3, { planoContas: 'Outras Receitas', item: 'RENTAB APLIC', valor: 999 }),
  r(4, { planoContas: 'Outras Receitas', valor: 77, dataPagamento: '2026-10-02' }), // dia só com Outras Receitas: não aparece
  r(5, { valor: 10, dataPagamento: undefined, dataVencimento: '2026-10-03' }), // Competência: sem pagamento, no vencimento
];

const sb = vi.hoisted(() => ({ movs: [] as any[], tipos: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({}), auth: { getUser: async () => ({ data: { user: null } }) } } }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movs, carregando: false }) }));
vi.mock('@/lib/tipos-receita', async (orig) => ({ ...(await orig<typeof import('@/lib/tipos-receita')>()), carregarTiposReceita: async () => ({ tipos: sb.tipos, padrao: false }) }));

import { useStore } from '@/lib/store';
import { ResumoPorTipo } from '@/components/resumo-por-tipo';

const parse = (t: string | null) => (t === '—' ? 0 : Number(String(t).replace(/[^\d,-]/g, '').replace(',', '.')));
beforeEach(() => { cleanup(); sb.movs = MOVS; sb.tipos = TIPOS; useStore.setState({ mesAno: '2026-10', empresaSelecionada: 'Todas', modoCompetencia: false, empresas: [] } as any); });

describe('Receitas por dia: sem a coluna "Outras Receitas"', () => {
  it('regra de tipo mantida; só a exibição esconde a coluna, nos dois modos', () => {
    for (const modo of ['caixa', 'competencia'] as const) {
      const completo = resumoPorTipo(MOVS, TIPOS, '2026-10', modo);
      expect(completo.colunas).toContain('Outras Receitas'); // a classificação continua
      const v = resumoVisivel(completo);
      expect(v.colunas).not.toContain('Outras Receitas');
      expect(v.dias.find(d => d.data === '2026-10-01')!.total).toBe(290);
      expect(v.dias.map(d => d.data)).not.toContain('2026-10-02');
      for (const d of v.dias) expect(d.total).toBeCloseTo(v.colunas.reduce((s, c) => s + (d.valores[c] ?? 0), 0), 2);
    }
    expect(ehPlanoForaDasReceitas('1.1.9 – Outras Receitas')).toBe(true);
  });

  it('tela, Caixa e Competência: sem a coluna; Total do dia e rodapé = soma das colunas visíveis', async () => {
    render(<ResumoPorTipo />);
    for (const competencia of [false, true]) {
      act(() => { useStore.setState({ modoCompetencia: competencia } as any); });
      const tabela = await screen.findByRole('table', { name: 'Receitas por dia e tipo' });
      const cab = within(tabela).getAllByRole('columnheader').map(th => th.textContent);
      expect(cab).not.toContain('Outras Receitas');
      const linhas = within(tabela).getAllByRole('row').slice(1);
      expect(linhas.some(l => l.textContent?.startsWith('02/10'))).toBe(false);
      for (const l of linhas) {
        const cel = [...l.querySelectorAll('td')].slice(1).map(td => parse(td.textContent));
        const total = cel.pop()!;
        expect(total).toBeCloseTo(cel.reduce((s, x) => s + x, 0), 2);
      }
      const dia1 = linhas.find(l => l.textContent?.startsWith('01/10'))!;
      expect(parse([...dia1.querySelectorAll('td')].at(-1)!.textContent)).toBe(290);
      expect(linhas.some(l => l.textContent?.startsWith('03/10'))).toBe(competencia);
      expect(within(screen.getByRole('table', { name: 'Receitas por empresa e tipo' })).getAllByRole('columnheader').map(th => th.textContent)).not.toContain('Outras Receitas');
    }
  });
});
