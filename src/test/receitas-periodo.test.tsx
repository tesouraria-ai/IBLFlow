import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ehMesInteiro, limitarAoMes, noPeriodo, periodoDoAtalho, periodoDoMes, textoPeriodo } from '@/lib/periodo-mes';
import { resumoPorTipo, resumoReceitasCompleto, resumoVisivel, TIPOS_PADRAO } from '@/lib/tipos-receita';

// Receitas sintéticas (sem dados reais do banco). Novembro/2026.
const r = (id: number, campos: Record<string, any>) => ({ id: String(id), classificacao: 'RECEITAS', valor: 100, empresaNome: 'ALFA', banco: 'BB 1234', filial: 'Filial A', item: 'RECEBIMENTO', planoContas: 'Outras Receitas', dataLancamento: '2026-11-01', dataPagamento: '2026-11-03', competencia: '2026-11', ...campos });
const RET_03 = r(1, { planoContas: 'Retorno', valor: 1000 });
const BOL_03 = r(2, { planoContas: 'Depósitos', item: 'DEP VIA BOLETO 1', valor: 7840 });  // maior que o Retorno do dia
const RET_05 = r(3, { planoContas: 'Retorno', valor: 900, dataPagamento: '2026-11-05' });
const BOL_05 = r(4, { planoContas: 'Depósitos', item: 'boleto 2', valor: 400, dataPagamento: '2026-11-05' });     // cabe no Retorno
const BOL_07 = r(5, { planoContas: 'Depósitos', item: 'BOLETO 3', valor: 5000, dataPagamento: '2026-11-07' });   // sem Retorno no dia
const PIX_07 = r(6, { item: 'PIX RECEBIDO', valor: 50, dataPagamento: '2026-11-07' });
const PIX_10 = r(7, { item: 'PIX RECEBIDO', valor: 70, dataPagamento: '2026-11-10' });
const RET_BETA_07 = r(8, { planoContas: 'Retorno', valor: 9000, empresaNome: 'BETA', dataPagamento: '2026-11-07' }); // Retorno de outra empresa
const PREVISTA = r(9, { item: 'PIX PREVISTO', valor: 30, dataPagamento: '', dataVencimento: '2026-11-04' });
const TODOS = [RET_03, BOL_03, RET_05, BOL_05, BOL_07, PIX_07, PIX_10, RET_BETA_07, PREVISTA];

describe('período dentro do mês', () => {
  it('limites, atalhos (Hoje, Ontem, Esta semana) e texto', () => {
    expect(periodoDoMes('2026-11')).toEqual({ de: '2026-11-01', ate: '2026-11-30' });
    expect(limitarAoMes({ de: '2026-10-20', ate: '2026-12-02' }, '2026-11')).toEqual(periodoDoMes('2026-11'));
    expect(limitarAoMes({ de: '2026-11-09', ate: '2026-11-03' }, '2026-11')).toEqual({ de: '2026-11-03', ate: '2026-11-09' });
    expect(periodoDoAtalho('hoje', '2026-11', '2026-11-13')).toEqual({ de: '2026-11-13', ate: '2026-11-13' });
    expect(periodoDoAtalho('ontem', '2026-11', '2026-11-13')).toEqual({ de: '2026-11-12', ate: '2026-11-12' });
    expect(periodoDoAtalho('semana', '2026-11', '2026-11-13')).toEqual({ de: '2026-11-09', ate: '2026-11-15' }); // seg a dom
    expect(periodoDoAtalho('semana', '2026-11', '2026-11-01')).toEqual({ de: '2026-11-01', ate: '2026-11-01' }); // semana de 26/10 a 01/11, recortada ao mês
    expect(periodoDoAtalho('ontem', '2026-11', '2026-11-01')).toBeNull();
    expect(periodoDoAtalho('hoje', '2026-10', '2026-11-13')).toBeNull();
    expect(textoPeriodo({ de: '2026-11-03', ate: '2026-11-07' })).toBe('03/11 a 07/11/2026');
    expect(textoPeriodo({ de: '2026-11-03', ate: '2026-11-03' })).toBe('03/11/2026');
    expect(ehMesInteiro(periodoDoMes('2026-11'), '2026-11')).toBe(true);
    expect(noPeriodo('2026-11-04', { de: '2026-11-03', ate: '2026-11-07' })).toBe(true);
    expect(noPeriodo('2026-11-08', { de: '2026-11-03', ate: '2026-11-07' })).toBe(false);
  });
});

describe('período no Resumo por tipo (com o abatimento distribuído)', () => {
  // Distribuição: BOL_03 (7.840) abate 1.000 em 03/11 e 900 em 05/11 (próximo dia com Retorno da ALFA); sobram 5.940.
  // BOL_05 (400) já não acha Retorno; BOL_07 (5.000) não tem Retorno da ALFA até 12/11 (o de 07/11 é da BETA).
  it('período: dias, Total e empresas só do período; descontos dos dias do período; conferência dos depósitos do período', () => {
    const p = { de: '2026-11-05', ate: '2026-11-07' };
    const res = resumoReceitasCompleto(TODOS, TIPOS_PADRAO, '2026-11', 'caixa', 'Todas', p);
    expect(res.dias.map(d => [d.data, d.valores.Retorno ?? 0])).toEqual([['2026-11-05', 0], ['2026-11-07', 9000]]);
    expect(res.abatido).toBe(900);
    expect(res.semRetorno.map(a => [a.dia, a.restante])).toEqual([['2026-11-05', 400], ['2026-11-07', 5000]]);
    const vis = resumoVisivel(res);
    expect(vis.total).toBe(9000 + 50);
    expect(vis.empresas.map(e => [e.empresa, e.total])).toEqual([['ALFA', 50], ['BETA', 9000]]);
    for (const d of res.dias) expect(d.valores.Retorno ?? 0).toBeGreaterThanOrEqual(0);
  });
  it('Competência: o dia é o do pagamento; sem pagamento, o vencimento', () => {
    const res = resumoPorTipo(TODOS, TIPOS_PADRAO, '2026-11', 'competencia', 'Todas', { de: '2026-11-04', ate: '2026-11-04' });
    expect(res.dias.map(d => [d.data, d.total])).toEqual([['2026-11-04', 30]]);
  });
});

// ---------- Tela ----------
const sb = vi.hoisted(() => ({ movs: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({}), auth: { getUser: async () => ({ data: { user: null } }) } } }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movs, carregando: false }) }));
vi.mock('@/hooks/use-base-abatimento', () => ({ useBaseAbatimento: () => [] }));
vi.mock('@/lib/tipos-receita', async (orig) => ({ ...(await orig<typeof import('@/lib/tipos-receita')>()), carregarTiposReceita: async () => ({ tipos: (await orig<typeof import('@/lib/tipos-receita')>()).TIPOS_PADRAO, padrao: true }) }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x', useNomeUsuario: () => 'Ana' }));
vi.mock('@/hooks/use-can-aprovar', () => ({ useCanAprovar: () => true, consultarPodeAprovar: async () => true, PAPEIS_APROVACAO: ['admin', 'aprovador'] }));
vi.mock('@/hooks/use-perfil-acoes', () => ({ usePerfilAcoes: () => ({ perfil: 'admin', cargo: null }) }));
vi.mock('@/hooks/use-decisoes-aprovacao', () => ({ useDecisoesAprovacao: () => [] }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));

import { useStore } from '@/lib/store';
import { Receitas } from '@/components/pages/receitas';

beforeEach(() => {
  cleanup();
  sb.movs = TODOS;
  useStore.setState({ mesAno: '2026-11', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', empresas: [], bancos: [], planoReceitas: [], planoDespesas: [] } as any);
});

describe('Receitas · filtro De/Até nas duas abas', () => {
  it('Lançamentos: lista e totais do período; o período continua ao trocar de aba; Resumo mostra o período no topo', async () => {
    render(<Receitas />);
    const exibidas = () => document.querySelector('[data-cartoes]')!.textContent!;
    expect(exibidas()).toMatch(/Receitas exibidas9/);
    fireEvent.change(screen.getByLabelText('Data inicial do período'), { target: { value: '2026-11-05' } });
    fireEvent.change(screen.getByLabelText('Data final do período'), { target: { value: '2026-11-07' } });
    // Caixa: pela data de pagamento (a prevista, sem pagamento, sai do período).
    expect(exibidas()).toMatch(/Receitas exibidas5/);
    expect(document.querySelector('[data-periodo-receitas]')!.textContent).toBe('05/11 a 07/11/2026');
    fireEvent.click(screen.getByRole('tab', { name: 'Resumo por tipo' }));
    expect((await screen.findByText(/^Período:/)).textContent).toBe('Período: 05/11 a 07/11/2026');
    expect((screen.getByLabelText('Data inicial do período') as HTMLInputElement).value).toBe('2026-11-05');
    const porDia = await screen.findByRole('table', { name: 'Receitas por dia e tipo' });
    expect(within(porDia).getAllByRole('row').filter(l => /^\d\d\/11/.test(l.textContent ?? '')).map(l => l.textContent!.slice(0, 5))).toEqual(['05/11', '07/11']); // 05/11: Retorno todo abatido (fica, com o original riscado)
    expect(document.querySelector('[data-sem-retorno]')!.textContent).toMatch(/07\/11.*ALFA.*5\.000,00/);
    fireEvent.click(screen.getByRole('button', { name: 'Mês inteiro' }));
    expect(screen.getByText(/^Período:/).textContent).toBe('Período: 01/11 a 30/11/2026');
    fireEvent.click(screen.getByRole('tab', { name: 'Lançamentos' }));
    expect(exibidas()).toMatch(/Receitas exibidas9/);
  });
});
