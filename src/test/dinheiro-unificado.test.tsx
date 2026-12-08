import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup, fireEvent, waitFor } from '@testing-library/react';
import type { ContaBancaria, Movimento } from '@/lib/types';
import type { XlsxSheetData } from '@/lib/xlsx-parser';

const sb = vi.hoisted(() => ({ excluirResposta: { excluida: false, lancamentos: 30 } as any, excluidos: [] as number[] }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getUser: async () => ({ data: { user: null } }) }, from: () => { const q: any = { select: () => q, eq: () => q, order: () => q, range: async () => ({ data: [], error: null }) }; return q; } } }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'adm@x.com' }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn(), excluirConta: 'excluirConta', salvarConta: 'salvarConta', marcarConciliacaoContas: 'marcarConciliacaoContas' }));
vi.mock('@tanstack/react-start', () => ({ useServerFn: (nome: string) => (nome === 'excluirConta' ? async ({ data }: any) => { sb.excluidos.push(data.id); return sb.excluirResposta; } : async () => ({})) }));

import { contaDoLancamento, contasDasTelas, contaPertenceEmpresa, definirEmpresasLiberadas } from '@/lib/utils';
import { filtroConta, resumoDiario } from '@/lib/calendar-utils';
import { CAMPOS, converterPlanilha, criarCasadorDeBancos } from '@/lib/importacao-planilha';
import { useStore } from '@/lib/store';
import { ContasBancarias } from '@/components/pages/contas-bancarias';

// Contas como estão no banco: Dinheiro ativo "Todas" (100) e os Dinheiro inativos por empresa (ATALAIA não tem).
const BANCOS: ContaBancaria[] = [
  { id: 100, nome: 'Dinheiro', tipo: 'caixa', empresaNome: 'Todas', saldoInicial: 0 },
  ...[[104, 'H3'], [108, 'IBL NET'], [112, 'LA'], [116, 'M2'], [120, 'ML NET'], [124, 'NET PARA'], [128, 'OLIVEIRA'], [132, 'RA'], [136, 'VE']]
    .map(([id, empresaNome]) => ({ id: id as number, nome: 'Dinheiro', tipo: 'caixa' as const, empresaNome: empresaNome as string, saldoInicial: 0, ativa: false })),
  { id: 13, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', saldoInicial: 0 },
];
// Quantidade de lançamentos "Dinheiro" por empresa no banco (conferido em 02/11/2026): 1.338 no total.
const POR_EMPRESA: Record<string, number> = { ATALAIA: 63, H3: 22, 'IBL NET': 207, LA: 30, M2: 58, 'ML NET': 74, 'NET PARA': 40, OLIVEIRA: 63, RA: 692, VE: 89 };
let n = 0;
const mov = (empresaNome: string, valor = 10, classificacao = 'OUTRAS DESPESAS OPERACIONAIS', dia = '2026-09-10'): Movimento =>
  ({ id: `d${++n}`, banco: 'Dinheiro', empresaNome, classificacao, valor, dataPagamento: dia, dataVencimento: dia, dataLancamento: dia, filial: '', status: 'pendente' } as Movimento);
const DINHEIRO = Object.entries(POR_EMPRESA).flatMap(([e, q]) => Array.from({ length: q }, () => mov(e)));

beforeEach(() => { cleanup(); definirEmpresasLiberadas(null); sb.excluidos = []; });

describe('ligação dos lançamentos "Dinheiro" à conta ativa (id 100)', () => {
  it('LA: os 30 lançamentos vão para a conta Dinheiro (Todas), nunca para a inativa da LA (112)', () => {
    const la = DINHEIRO.filter(m => m.empresaNome === 'LA');
    expect(la).toHaveLength(30);
    expect(new Set(la.map(m => contaDoLancamento(m, BANCOS)?.id))).toEqual(new Set([100]));
  });

  it('IBL NET: os 207 lançamentos vão para a conta Dinheiro (Todas), nunca para a inativa da IBL NET (108)', () => {
    const ibl = DINHEIRO.filter(m => m.empresaNome === 'IBL NET');
    expect(ibl).toHaveLength(207);
    expect(ibl.every(m => contaDoLancamento(m, BANCOS)?.id === 100)).toBe(true);
  });

  it('contagem por empresa na conta unificada soma o total de lançamentos "Dinheiro" (1.338)', () => {
    const porEmpresa: Record<string, number> = {};
    for (const m of DINHEIRO) if (contaDoLancamento(m, BANCOS)?.id === 100) porEmpresa[m.empresaNome!] = (porEmpresa[m.empresaNome!] ?? 0) + 1;
    expect(porEmpresa).toEqual(POR_EMPRESA);
    expect(Object.values(porEmpresa).reduce((a, b) => a + b, 0)).toBe(1338);
    // "CAIXA DINHEIRO" também é a conta Dinheiro
    expect(contaDoLancamento({ banco: 'CAIXA DINHEIRO', empresaNome: 'RA' }, BANCOS)?.id).toBe(100);
  });

  it('as telas listam só a conta ativa; a inativa só recebe ligação se não houver ativa de mesmo nome', () => {
    expect(contasDasTelas(BANCOS).map(b => b.id)).toEqual([100, 13]);
    expect(contasDasTelas(BANCOS.filter(b => contaPertenceEmpresa(b, 'LA'))).map(b => b.id)).toEqual([100]);
    const semAtiva = BANCOS.filter(b => b.id !== 100);
    expect(contaDoLancamento({ banco: 'Dinheiro', empresaNome: 'LA' }, semAtiva)?.id).toBe(112); // histórico da própria conta
  });

  it('filtro de empresa dentro do Dinheiro (Todas) mostra só a empresa escolhida', () => {
    expect(DINHEIRO.filter(filtroConta('Dinheiro', 'Todas', 'LA'))).toHaveLength(30);
    expect(DINHEIRO.filter(filtroConta('Dinheiro', 'Todas', 'IBL NET'))).toHaveLength(207);
    expect(DINHEIRO.filter(filtroConta('Dinheiro', 'Todas', 'LA')).every(m => m.empresaNome === 'LA')).toBe(true);
  });

  it('totais de entradas e saídas do Dinheiro (Todas) somam todas as empresas', () => {
    const movs = [...DINHEIRO, mov('RA', 500, 'RECEITAS'), mov('LA', 20, 'RECEITAS')];
    const r = resumoDiario(movs, { dataInicial: '2026-09-01', dataFinal: '2026-09-30', saldoInicial: 0, referencia: 'pagamento', filtro: filtroConta('Dinheiro', 'Todas', 'Todas') });
    const entradas = r.dias.reduce((a, d) => a + d.entradas, 0);
    const saidas = r.dias.reduce((a, d) => a + d.saidas, 0);
    expect([entradas, Math.round(saidas * 100) / 100]).toEqual([520, 13380]);
    const so = (e: string) => resumoDiario(movs, { dataInicial: '2026-09-01', dataFinal: '2026-09-30', saldoInicial: 0, referencia: 'pagamento', filtro: filtroConta('Dinheiro', 'Todas', e) }).dias.reduce((a, d) => a + d.saidas, 0);
    expect(Math.round(Object.keys(POR_EMPRESA).reduce((a, e) => a + so(e), 0) * 100) / 100).toBe(13380);
  });
});

describe('importação não escolhe conta inativa', () => {
  const CAB = Object.values(CAMPOS);
  const aba = (banco: string): XlsxSheetData => ({ nome: 'DEMAIS', cabecalhos: [...CAB, 'Grupo'], linhas: [{ ...Object.fromEntries([...CAB, 'Grupo'].map((c, j) => [c, ['10/09/2026', 'OUTRAS DESPESAS OPERACIONAIS', 'Diversos', 'x', 'PIX', banco, '09/2026', '', 10, '10/09/2026', 'LA'][j]])), __LINHA: 2 }] });

  it('"Dinheiro" da LA vai para a conta ativa Dinheiro (Todas), com a empresa LA no lançamento', () => {
    const [l] = converterPlanilha([aba('Dinheiro')], { lote: 'L', casarBanco: criarCasadorDeBancos(BANCOS) }).convertidas;
    expect(l.contaId).toBe(100);
    expect(l.movimento).toMatchObject({ banco: 'Dinheiro', empresaNome: 'LA' });
  });

  it('sem conta ativa, a linha fica pendente com aviso da conta inativa (nunca cai nela)', () => {
    const [l] = converterPlanilha([aba('Dinheiro')], { lote: 'L', casarBanco: criarCasadorDeBancos(BANCOS.filter(b => b.id !== 100)) }).convertidas;
    expect(l.pendencias).toEqual(['conta']);
    expect(l.contaId).toBeUndefined();
    expect(l.movimento.banco).toBe('');
    expect(l.motivoPendencia).toMatch(/a conta "Dinheiro" \(LA\) está inativa e não recebe lançamentos novos/);
  });
});

describe('tela Contas Bancárias', () => {
  it('conta inativa com histórico não é excluída, aparece com "Mostrar inativas" e a tela diz que continua no histórico', async () => {
    useStore.setState({ bancos: BANCOS as any, empresas: [{ id: 1, nome: 'LA' }] as any, empresaSelecionada: 'Todas' });
    render(<ContasBancarias />);
    const linhaLA = () => screen.getAllByRole('row').find(r => r.textContent?.includes('Dinheiro') && r.textContent?.includes('LA'));
    expect(linhaLA()).toBeTruthy();
    expect(within(linhaLA()!).getByText('Inativa')).toBeTruthy();
    fireEvent.click(within(linhaLA()!).getByTitle('Excluir'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Excluir' }));
    await waitFor(() => expect(screen.getByText(/tem/).textContent).toMatch(/não pode ser excluída/));
    expect(sb.excluidos).toEqual([112]);
    expect(screen.getByText(/Esta conta já está inativa: continua no histórico/)).toBeTruthy();
    // Desmarcando "Mostrar inativas", ela some da lista (o histórico não muda)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancelar' }));
    fireEvent.click(screen.getByLabelText('Mostrar inativas'));
    expect(linhaLA()).toBeUndefined();
  });

  it('conta ativa com histórico oferece "Inativar conta" e explica que continua no histórico', async () => {
    sb.excluirResposta = { excluida: false, lancamentos: 5 };
    useStore.setState({ bancos: BANCOS as any, empresas: [{ id: 1, nome: 'RA' }] as any, empresaSelecionada: 'Todas' });
    render(<ContasBancarias />);
    const linha = screen.getAllByRole('row').find(r => r.textContent?.includes('AÇAILÂNDIA'))!;
    fireEvent.click(within(linha).getByTitle('Excluir'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Excluir' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Inativar conta' })).toBeTruthy());
    expect(screen.getByText(/Inativar não apaga nada: a conta continua no histórico/)).toBeTruthy();
  });
});
