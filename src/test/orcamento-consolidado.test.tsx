import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

const sb = vi.hoisted(() => ({ upserts: [] as any[], admin: true, linhas: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => {
  const from = (tabela: string) => {
    const q: any = {
      select: () => q, eq: () => q, order: () => q,
      upsert: async (linha: any, opcoes: any) => { sb.upserts.push({ tabela, linha, opcoes }); return { error: null }; },
      delete: () => q,
      then: (r: any) => Promise.resolve({ data: tabela === 'orcamento_mensal' ? sb.linhas : [], error: null }).then(r),
    };
    return q;
  };
  return { supabase: { from, rpc: async () => ({ data: sb.admin, error: null }), auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } } };
});
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => sb.admin, useNomeUsuario: () => 'Teste', useUserEmail: () => null }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: [], carregando: false }) }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }) }));

import { definirEmpresasLiberadas } from '@/lib/utils';
import { orcamentoConsolidado, saldoDoPlano, salvarOrcado, LINHA_RECEITA_ORCADA, type LinhaOrcamento } from '@/lib/orcamento';
import { TIPOS_PADRAO } from '@/lib/tipos-receita';
import { useStore } from '@/lib/store';
import { ConferenciaExecutado, Orcamento } from '@/components/pages/orcamento';
import { avisoSemPlano, executadoDoMes, montarLinhas, planosForaDaEstrutura, PLANO_VAZIO, semPlanoDoMes, totaisGerais } from '@/lib/orcamento';
import { pedirAbaOrcamento } from '@/lib/orcamento';

const d = (id: string, empresa: string, valor: number, extra: Record<string, any> = {}) => ({ id, classificacao: 'CUSTOS TRABALHISTAS', planoContas: 'Salarios a Pagar', item: id, empresaNome: empresa, valor, dataPagamento: '2026-10-10', dataLancamento: '2026-10-10', ...extra });
const todas = (linha: string, valor: number, tipo: 'despesa' | 'receita' = 'despesa'): LinhaOrcamento => ({ competencia: '2026-10', tipo, linha, empresa: 'Todas', grupo: 'CUSTOS TRABALHISTAS', valor });

beforeEach(() => { sb.upserts = []; sb.admin = true; sb.linhas = []; });
afterEach(() => { cleanup(); definirEmpresasLiberadas(null); });

describe('Orçamento consolidado', () => {
  it('soma o executado de todas as empresas liberadas para o usuário', () => {
    definirEmpresasLiberadas(['M2', 'ML NET']);
    const movs = [d('a', 'M2', 100), d('b', 'ML NET', 50), d('c', 'H3', 999), d('r', 'M2', 300, { classificacao: 'RECEITAS', planoContas: 'Cartão' }), d('r2', 'H3', 900, { classificacao: 'RECEITAS', planoContas: 'Cartão' })];
    const c = orcamentoConsolidado({ movimentos: movs, tipos: TIPOS_PADRAO, linhas: [todas('Salarios a Pagar', 120), todas(LINHA_RECEITA_ORCADA, 500, 'receita')], outras: [], catalogo: [], mes: '2026-10', modo: 'caixa' });
    const sal = c.grupos.flatMap(g => g.planos).find(p => p.plano === 'Salarios a Pagar')!;
    expect(sal.executado).toBe(150); // H3 não está liberada
    expect(sal.orcado).toBe(120);
    expect(saldoDoPlano(sal.orcado, sal.executado).situacao).toBe('extrapolado');
    expect(c.receita).toMatchObject({ orcada: 500, real: 300, diferenca: -200, situacao: 'abaixo' });
  });

  it('orçado zero conta como "Sem orçamento"', () => {
    const c = orcamentoConsolidado({ movimentos: [d('a', 'M2', 100)], tipos: TIPOS_PADRAO, linhas: [todas('Salarios a Pagar', 0)], outras: [], catalogo: [], mes: '2026-10', modo: 'caixa' });
    const p = c.grupos[0].planos[0];
    expect(saldoDoPlano(p.orcado, p.executado).situacao).toBe('sem_orcamento');
  });

  it('usuário não admin não grava orçado nem receita orçada', async () => {
    await expect(salvarOrcado(false, { competencia: '2026-10', tipo: 'despesa', linha: 'Salarios a Pagar', empresa: 'Todas', valor: 10 })).rejects.toThrow(/administrador/);
    await expect(salvarOrcado(false, { competencia: '2026-10', tipo: 'receita', linha: LINHA_RECEITA_ORCADA, empresa: 'Todas', valor: 10 })).rejects.toThrow(/administrador/);
    expect(sb.upserts).toHaveLength(0);
  });
});

describe('Tela Orçamento', () => {
  const abrir = async () => {
    useStore.setState({ mesAno: '2026-10', modoCompetencia: false, planoDespesas: [{ codigo: '1', nome: 'Salarios a Pagar', categoria: 'CUSTOS TRABALHISTAS', codigoCategoria: '' }], empresas: [{ id: 1, nome: 'M2' }] as any });
    pedirAbaOrcamento('ajustar');
    render(<Orcamento />);
    return waitFor(() => expect(screen.getByLabelText('Orçado de Salarios a Pagar')).toBeTruthy());
  };

  it('guias Orçamento e Ajustar orçamento, sem filtro de empresa', async () => {
    useStore.setState({ mesAno: '2026-10', planoDespesas: [] as any });
    render(<Orcamento />);
    expect(screen.getByRole('tab', { name: 'Orçamento' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tab', { name: 'Ajustar orçamento' })).toBeTruthy();
    expect(screen.queryByLabelText('Empresa do orçamento')).toBeNull();
  });

  it('orçado é gravado com empresa "Todas" (despesa e receita)', async () => {
    await abrir();
    await waitFor(() => expect((screen.getByLabelText('Orçado de Salarios a Pagar') as HTMLInputElement).disabled).toBe(false));
    const campo = screen.getByLabelText('Orçado de Salarios a Pagar');
    fireEvent.change(campo, { target: { value: '1500' } }); fireEvent.blur(campo);
    const receita = screen.getByRole('textbox', { name: 'Receita orçada' });
    fireEvent.change(receita, { target: { value: '9000' } }); fireEvent.blur(receita);
    await waitFor(() => expect(sb.upserts).toHaveLength(2));
    expect(sb.upserts[0]).toMatchObject({ tabela: 'orcamento_mensal', linha: { competencia: '2026-10', tipo: 'despesa', linha: 'Salarios a Pagar', empresa: 'Todas', valor: 1500 } });
    expect(sb.upserts[1].linha).toMatchObject({ tipo: 'receita', linha: LINHA_RECEITA_ORCADA, empresa: 'Todas', valor: 9000 });
  });

  it('não admin vê os campos desabilitados', async () => {
    sb.admin = false;
    await abrir();
    expect((screen.getByLabelText('Orçado de Salarios a Pagar') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('textbox', { name: 'Receita orçada' }) as HTMLInputElement).disabled).toBe(true);
  });
});

describe('Executado sempre por competência, com exclusões', () => {
  const e = (id: string, extra: Record<string, any>) => ({ id, classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Tarifas Bancárias', item: id, empresaNome: 'M2', valor: 10, competencia: '2026-09', dataLancamento: '2026-09-02', dataPagamento: '2026-09-02', ...extra });
  const total = (movs: any[]) => [...executadoDoMes(movs, '2026-09', 'competencia').values()].reduce((s, x) => s + x.valor, 0);

  it('mês de competência inclui despesa paga no mês seguinte; sem data de pagamento não entra', () => {
    const movs = [e('a', {}), e('b', { dataPagamento: '2026-10-03', valor: 25 }), e('c', { dataPagamento: '', valor: 999 }), e('d', { competencia: '2026-10', dataPagamento: '2026-09-30', valor: 7 })];
    expect(total(movs)).toBe(35);
  });
  it('transferência entre filiais não entra (pelo plano, mesmo sem a classificação REPASSES)', () => {
    expect(total([e('t1', { planoContas: 'Transferencias bancarias entre filiais' }), e('t2', { planoContas: 'TRANSFERÊNCIAS BANCÁRIAS ENTRE FILIAIS' }), e('t3', { planoContas: 'Repasse' }), e('t4', { classificacao: 'REPASSES ( D )', planoContas: 'Outro' })])).toBe(0);
  });
  it('retirada de sócio não entra', () => {
    expect(total([e('r1', { planoContas: 'Retirada Fulano' }), e('r2', { classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: 'Distribuição de Lucro' })])).toBe(0);
  });
  it('Pix, Vendas Online, PagBank (e demais receitas) não entram; Cartões de Credito de despesa entra', () => {
    const movs = ['Pix', 'Vendas Online', 'PagBank', 'Outras Receitas', 'Rendimento', 'Retorno', 'Cartão'].map((p, i) => e(`p${i}`, { planoContas: p }));
    expect(total(movs)).toBe(0);
    expect(total([e('cc', { planoContas: 'Cartões de Credito', valor: 33 })])).toBe(33);
  });
  it('plano vazio aparece em "Sem grupo definido" com o aviso', () => {
    const movs = [e('v1', { planoContas: '', classificacao: '', formaPagamento: 'SAÍDA', origem: 'extrato', valor: 50 }), e('v2', { planoContas: '', valor: 20 }), e('v3', { planoContas: '', classificacao: '', formaPagamento: 'ENTRADA', origem: 'extrato', valor: 999 })];
    const g = montarLinhas([], executadoDoMes(movs, '2026-09', 'competencia'), [], '2026-09');
    expect(planosForaDaEstrutura(g)).toEqual([expect.objectContaining({ plano: PLANO_VAZIO, executado: 70 })]);
    const sp = semPlanoDoMes(movs, '2026-09', 'competencia');
    expect(sp).toEqual({ qtd: 2, valor: 70 });
    expect(avisoSemPlano(sp.qtd, sp.valor)).toMatch(/^Existem 2 lançamentos sem plano no mês \(R\$\s?70,00\)$/);
  });
  it('total do rodapé soma os grupos (e mostra o analítico de 09/2026)', () => {
    const movs = [e('a', { valor: 100.1 }), e('b', { planoContas: 'Aluguel', valor: 200.2 }), e('c', { planoContas: 'Plano Novo', valor: 3 })];
    const g = montarLinhas([], executadoDoMes(movs, '2026-09', 'competencia'), [], '2026-09');
    const t = totaisGerais(g).executado;
    expect(t).toBe(303.3);
    render(<ConferenciaExecutado mes="2026-09" grupos={g} total={t} />);
    expect(screen.getByText('Total executado (competência 09/2026)')).toBeTruthy();
    expect(document.querySelector('[data-total-executado]')!.textContent).toBe(document.querySelector('[data-soma-grupos]')!.textContent!.replace(' ✓', ''));
    expect(document.querySelector('[data-analitico]')!.textContent).toMatch(/8\.917\.554,26/);
    expect(document.querySelector('[data-fora-total]')!.textContent).toMatch(/3,00/); // diferença ≠ 0: mostra fora da estrutura
  });
  it('botão Caixa / Competência não aparece na tela Orçamento', () => {
    useStore.setState({ mesAno: '2026-09', planoDespesas: [] as any });
    render(<Orcamento />);
    expect(screen.queryByRole('button', { name: 'Caixa' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Competência' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Caixa ou competência' })).toBeNull();
  });
});
