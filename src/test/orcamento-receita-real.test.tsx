import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { orcamentoConsolidado, receitaReal, resumoReceita, LINHA_RECEITA_ORCADA, type LinhaOrcamento } from '@/lib/orcamento';
import { resumoDasReceitas, TIPOS_PADRAO, type TipoReceita } from '@/lib/tipos-receita';

// Receitas sintéticas (sem dados reais do banco).
const TIPOS: TipoReceita[] = [...TIPOS_PADRAO, { nome: 'Outras Receitas', ordem: 8, regra_tipo: 'plano', regra_valores: ['Outras Receitas'] }];
const r = (id: string, campos: Record<string, any>) => ({ id, classificacao: 'RECEITAS', valor: 100, empresaNome: 'M2', banco: 'BB 1234', item: 'RECEBIMENTO', planoContas: 'Retorno', dataPagamento: '2026-10-05', competencia: '2026-10', ...campos });
const MOVS = [
  r('ret', { valor: 1000 }),
  r('car', { planoContas: 'Cartão', valor: 400, empresaNome: 'ML NET' }),
  r('pix', { item: 'PIX RECEBIDO', planoContas: 'Pix', valor: 60 }),
  r('dep', { planoContas: 'Depósitos', item: 'DEP DINHEIRO', valor: 5000 }), // fora
  r('bol', { planoContas: 'Depósitos', item: 'DEP via boleto', valor: 150 }), // fora, e abate o Retorno de 05/10 da M2
  r('out', { planoContas: 'Outras Receitas', valor: 777 }), // fora
  r('sem', { item: 'TED RECEBIDA', planoContas: 'Diversos', valor: 333 }), // Sem tipo: fora
  r('trf', { classificacao: 'REPASSES ( C )', valor: 9999 }), // transferência: fora
  r('nov', { planoContas: 'Cartão', valor: 50, dataPagamento: '2026-11-02', competencia: '2026-10' }), // Caixa: fora; Competência: entra
];
const ESPERADO = 1000 - 150 + 400 + 60; // 1310

const sb = vi.hoisted(() => ({ movs: [] as any[], tipos: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({}), auth: { getUser: async () => ({ data: { user: null } }) } } }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movs, carregando: false }) }));
vi.mock('@/lib/tipos-receita', async (orig) => ({ ...(await orig<typeof import('@/lib/tipos-receita')>()), carregarTiposReceita: async () => ({ tipos: sb.tipos, padrao: false }) }));

import { useStore } from '@/lib/store';
import { ResumoPorTipo } from '@/components/resumo-por-tipo';

const parse = (t: string | null) => Number(String(t).replace(/[^\d,-]/g, '').replace(',', '.'));
const linhaOrcada = (valor: number): LinhaOrcamento => ({ competencia: '2026-10', tipo: 'receita', linha: LINHA_RECEITA_ORCADA, empresa: 'Todas', grupo: null as any, valor });
beforeEach(() => { cleanup(); sb.movs = MOVS; sb.tipos = TIPOS; useStore.setState({ mesAno: '2026-10', empresaSelecionada: 'Todas', modoCompetencia: false, empresas: [] } as any); });

describe('Orçamento · Receita real = total da aba Receitas', () => {
  it('mesma função da aba: sem Depósitos, Sem tipo e Outras Receitas; Retorno abatido do boleto', () => {
    expect(receitaReal(MOVS, TIPOS, '2026-10', 'caixa')).toBe(ESPERADO);
    expect(receitaReal(MOVS, TIPOS, '2026-10', 'caixa')).toBe(resumoDasReceitas(MOVS, TIPOS, '2026-10', 'caixa').total);
    expect(receitaReal(MOVS, TIPOS, '2026-10', 'competencia')).toBe(ESPERADO + 50);
    // mesma empresa
    expect(receitaReal(MOVS, TIPOS, '2026-10', 'caixa', 'ML NET')).toBe(400);
    expect(receitaReal(MOVS, TIPOS, '2026-10', 'caixa', 'M2')).toBe(1000 - 150 + 60);
    // sem o boleto, o Retorno volta inteiro (o abatimento entra no total)
    expect(receitaReal(MOVS.filter(m => m.id !== 'bol'), TIPOS, '2026-10', 'caixa')).toBe(ESPERADO + 150);
  });

  it('bate com o rodapé do quadro "Receitas por dia e tipo" (Caixa e Competência)', async () => {
    for (const competencia of [false, true]) {
      cleanup();
      useStore.setState({ modoCompetencia: competencia } as any);
      render(<ResumoPorTipo />);
      const tabela = await screen.findByRole('table', { name: 'Receitas por dia e tipo' });
      const rodape = within(tabela).getAllByRole('row').at(-1)!;
      const total = parse([...rodape.querySelectorAll('td')].at(-1)!.textContent);
      expect(total).toBe(receitaReal(MOVS, TIPOS, '2026-10', competencia ? 'competencia' : 'caixa'));
    }
  });

  it('consolidado: Receita real no modo da aba; Receita total = real; Diferença = real − orçada', () => {
    const c = orcamentoConsolidado({ movimentos: MOVS, tipos: TIPOS, linhas: [linhaOrcada(2000)], outras: [{ competencia: '2026-10', empresa: 'Todas', descricao: 'x', valor: 300 } as any], catalogo: [], mes: '2026-10', modo: 'competencia', receita: { movimentos: MOVS, modo: 'caixa' } });
    expect(c.receita).toMatchObject({ orcada: 2000, real: ESPERADO, total: ESPERADO, outras: 300, diferenca: ESPERADO - 2000, situacao: 'abaixo' });
    expect(resumoReceita(2500, 2000, 999)).toMatchObject({ total: 2500, diferenca: 500, situacao: 'acima' });
  });
});
