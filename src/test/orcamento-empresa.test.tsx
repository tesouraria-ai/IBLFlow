import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

// Dados sintéticos: duas empresas (M2 e ML NET), orçado gravado para o grupo ("Todas").
const sb = vi.hoisted(() => ({ linhas: [] as any[], movs: [] as any[], outras: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => {
  const from = (tabela: string) => {
    const q: any = {
      select: () => q, eq: () => q, order: () => q, delete: () => q, upsert: async () => ({ error: null }),
      then: (r: any) => Promise.resolve({ data: tabela === 'orcamento_mensal' ? sb.linhas : tabela === 'receitas_outras_mensal' ? sb.outras : [], error: null }).then(r),
    };
    return q;
  };
  return { supabase: { from, rpc: async () => ({ data: true, error: null }), auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } } };
});
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useNomeUsuario: () => 'Teste', useUserEmail: () => null }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movs, carregando: false }) }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }) }));

import { LINHA_RECEITA_ORCADA, orcamentoConsolidado, type LinhaOrcamento, type OutraReceita } from '@/lib/orcamento';
import { TIPOS_PADRAO } from '@/lib/tipos-receita';
import { useStore } from '@/lib/store';
import { Orcamento } from '@/components/pages/orcamento';

const MES = '2026-10';
const d = (id: string, empresa: string, valor: number, extra: Record<string, any> = {}) => ({ id, classificacao: 'CUSTOS TRABALHISTAS', planoContas: 'Salarios a Pagar', item: id, empresaNome: empresa, valor, competencia: MES, dataPagamento: '2026-10-10', dataLancamento: '2026-10-10', ...extra });
const todas = (linha: string, valor: number, tipo: 'despesa' | 'receita' = 'despesa'): LinhaOrcamento => ({ competencia: MES, tipo, linha, empresa: 'Todas', grupo: 'CUSTOS TRABALHISTAS', valor });
const MOVS = [
  d('a', 'M2', 100), d('b', 'ML NET', 50),
  d('sp1', 'M2', 7, { planoContas: '' }), d('sp2', 'ML NET', 3, { planoContas: '' }), // sem plano
  d('r1', 'M2', 300, { classificacao: 'RECEITAS', planoContas: 'Cartão' }), d('r2', 'ML NET', 200, { classificacao: 'RECEITAS', planoContas: 'Cartão' }),
];
// Outras receitas: uma por empresa e uma lançada para o grupo ("Todas").
const OUTRAS: OutraReceita[] = [
  { id: 1, competencia: MES, empresa: 'M2', descricao: 'Aluguel de torre', valor: 40 },
  { id: 2, competencia: MES, empresa: 'ML NET', descricao: 'Venda de sucata', valor: 25 },
  { id: 3, competencia: MES, empresa: 'Todas', descricao: 'Reembolso do grupo', valor: 10 },
];
const ORCADO = [todas('Salarios a Pagar', 120), todas(LINHA_RECEITA_ORCADA, 1000, 'receita')];
const txt = (e: Element | null | undefined) => (e?.textContent ?? '').replace(/\s/g, ' ');

beforeEach(() => {
  sb.linhas = ORCADO; sb.movs = MOVS; sb.outras = OUTRAS;
  useStore.setState({ mesAno: MES, empresaSelecionada: 'Todas', empresas: [], planoDespesas: [], modoCompetencia: true } as any);
});
afterEach(() => cleanup());

const consolidado = (empresa?: string) => orcamentoConsolidado({ movimentos: MOVS, tipos: TIPOS_PADRAO, linhas: ORCADO, outras: OUTRAS, catalogo: [], mes: MES, modo: 'competencia', todasAsEmpresas: true, empresa });

describe('Orçamento · filtro por empresa (cálculo)', () => {
  it('Executado, sem plano e Receita real só da empresa; orçado e receita orçada do grupo', () => {
    const c = consolidado('M2');
    const sal = c.grupos.flatMap(g => g.planos).find(p => p.plano === 'Salarios a Pagar')!;
    expect(sal).toMatchObject({ orcado: 120, executado: 100 });
    expect(c.semPlano).toEqual({ qtd: 1, valor: 7 });
    expect(c.receita).toMatchObject({ orcada: 1000, real: 300 });
    // Outras receitas: só as da empresa (a lançada para "Todas" fica fora); não entram na receita total
    expect(c.receita.outras).toBe(40);
    expect(c.receita.total).toBe(300);
    expect(consolidado('ML NET').receita.outras).toBe(25);
  });

  it('sem empresa (Todas): igual a hoje', () => {
    const c = consolidado();
    expect(c.grupos.flatMap(g => g.planos).find(p => p.plano === 'Salarios a Pagar')).toMatchObject({ orcado: 120, executado: 150 });
    expect(c.semPlano).toEqual({ qtd: 2, valor: 10 });
    expect(c.receita).toMatchObject({ orcada: 1000, real: 500, outras: 75 }); // todas, inclusive a do grupo
    expect(consolidado('Todas')).toEqual(c);
  });
});

// Espera maior: com a suíte inteira rodando em paralelo, a tela pode levar mais de 1 s para montar (falha intermitente).
const ESPERA = { timeout: 10_000 };
const abrir = async () => { render(<Orcamento />); return screen.findByRole('table', { name: 'Orçamento por plano' }, ESPERA); };

describe('Orçamento · filtro por empresa (tela)', { timeout: 20_000 }, () => {
  it('empresa filtrada: subtítulo, cabeçalhos "Orçado (grupo)" e "Executado (M2)", aviso âmbar e valores', async () => {
    useStore.setState({ empresaSelecionada: 'M2' } as any);
    const t = await abrir();
    expect(txt(document.querySelector('[data-subtitulo-orcamento]'))).toMatch(/^Executado: M2 · Orçado: grupo inteiro \(todas as empresas\)/);
    expect([...t.querySelectorAll('thead th')].map(txt)).toEqual(['Plano de contas', 'Orçado (grupo)', 'Executado (M2)', 'Saldo', '% executado', 'Situação']);
    expect(txt(document.querySelector('[data-aviso-empresa]'))).toMatch(/Saldo e % executado comparam o executado de M2 com o orçado do grupo inteiro/);
    const sal = t.querySelector('tr[data-plano="Salarios a Pagar"]')!;
    expect([...sal.querySelectorAll('td')].slice(1, 4).map(txt)).toEqual(['R$ 120,00', 'R$ 100,00', 'R$ 20,00']);
    expect(txt(document.querySelector('[data-sem-plano]'))).toMatch(/Existem 1 lançamentos sem plano no mês \(R\$ 7,00\)/);
    expect(txt(document.querySelector('[data-card-receita="Receita real"]'))).toMatch(/R\$ 300,00.*M2/);
    expect(txt(document.querySelector('[data-card-receita="Receita orçada"]'))).toMatch(/R\$ 1\.000,00.*grupo inteiro/);
    // As outras receitas chegam numa leitura própria (assíncrona): espera o cartão, mesma expectativa.
    await waitFor(() => expect(txt(document.querySelector('[data-card-receita="Outras receitas"]'))).toBe('Outras receitasR$ 40,00não entra na receita · M2'), ESPERA);
    expect(txt(document.querySelector('[data-conferencia]'))).toMatch(/Total executado \(competência 10\/2026 · M2\)/);
  });

  it('o analítico abre já filtrado na empresa do topo', async () => {
    useStore.setState({ empresaSelecionada: 'M2' } as any);
    await abrir();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Analítico de Salarios a Pagar' })); });
    expect((screen.getByLabelText('Empresa do analítico') as HTMLSelectElement).value).toBe('M2');
    const linhas = [...document.querySelectorAll('[aria-label="Analítico do executado"] tbody tr')].map(txt);
    expect(linhas.some(l => l.includes('ML NET'))).toBe(false);
    expect(linhas.some(l => l.includes('M2'))).toBe(true);
  });

  it('com "Todas": cabeçalhos, subtítulo e analítico como hoje, sem aviso', async () => {
    const t = await abrir();
    expect(txt(document.querySelector('[data-subtitulo-orcamento]'))).toMatch(/^Consolidado de todas as empresas/);
    expect([...t.querySelectorAll('thead th')].map(txt)).toEqual(['Plano de contas', 'Orçado', 'Executado', 'Saldo', '% executado', 'Situação']);
    expect(document.querySelector('[data-aviso-empresa]')).toBeNull();
    await waitFor(() => expect(txt(document.querySelector('[data-card-receita="Outras receitas"]'))).toBe('Outras receitasR$ 75,00não entra na receita'), ESPERA);
    expect([...t.querySelector('tr[data-plano="Salarios a Pagar"]')!.querySelectorAll('td')].slice(1, 3).map(txt)).toEqual(['R$ 120,00', 'R$ 150,00']);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Analítico de Salarios a Pagar' })); });
    expect((screen.getByLabelText('Empresa do analítico') as HTMLSelectElement).value).toBe('Todas');
  });
});
