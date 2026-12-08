import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup, fireEvent, waitFor } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

const sb = vi.hoisted(() => ({ movimentos: [] as any[], toasts: [] as string[] }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getUser: async () => ({ data: { user: null } }) }, from: () => ({ insert: () => ({ then: () => {} }), update: () => ({ eq: () => ({ then: () => {} }) }) }) } }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x' }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
vi.mock('@/hooks/use-lancamentos-filtro', async () => { const { completosDe } = await import('./completos-mock'); return { useLancamentosDoFiltro: () => ({ movimentos: sb.movimentos, carregando: false, completos: completosDe(() => sb.movimentos) }) }; });
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-09-15T12:00:00-03:00') });  // calendário de Brasília = mês dos fixtures
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: (m: string) => sb.toasts.push(`ok: ${m}`), error: (m: string) => sb.toasts.push(`erro: ${m}`), warning: (m: string) => sb.toasts.push(`aviso: ${m}`) } }));

import { competenciaAoMudarVencimento, opcoesCompetencia } from '@/lib/competencia';
import { useStore } from '@/lib/store';
import { NovoLancamentoDialog } from '@/components/pages/novo-lancamento-dialog';
import { ContasPagar } from '@/components/pages/contas-pagar';

const PLANOS = [{ codigo: '2.7.1', nome: 'Energia', categoria: 'OUTRAS DESPESAS OPERACIONAIS', codigoCategoria: '2.7' }];
const BANCOS = [{ id: 13, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia', saldoInicial: 0 }];
const mov = (x: Partial<Movimento> & Record<string, unknown>): Movimento => ({
  id: 'm-1', classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: 'Energia da filial', formaPagamento: 'Boleto',
  banco: 'AÇAILÂNDIA / 21754-9', centroCusto: '', competencia: '2026-09', filial: 'Filial - Açailândia', valor: 100,
  dataLancamento: '2026-09-10', dataVencimento: '2026-09-10', dataPagamento: '', status: 'pendente', origem: 'manual', empresaNome: 'RA', lote: 'MANUAL-1', ...x,
} as Movimento);

beforeEach(() => {
  cleanup(); sb.toasts = [];
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 });
  try { localStorage.clear(); } catch { /* */ }
});

describe('regras da competência', () => {
  it('lista: próximos 2 meses e últimos 12 (do mais recente ao mais antigo), em AAAA-MM', () => {
    const l = opcoesCompetencia(undefined, new Date(2026, 10, 3));
    expect(l).toHaveLength(14);
    expect([l[0], l[1], l[2], l[13]]).toEqual(['2027-01', '2026-12', '2026-11', '2025-12']);
    expect(opcoesCompetencia('2024-05', new Date(2026, 10, 3))[0]).toBe('2024-05'); // valor antigo não se perde
  });

  it('vencimento preenche a competência até a escolha manual; depois a manual prevalece', () => {
    expect(competenciaAoMudarVencimento({ competencia: '2026-11', manual: false }, '2026-12-05')).toEqual({ competencia: '2026-12', manual: false });
    expect(competenciaAoMudarVencimento({ competencia: '2026-10', manual: true }, '2026-12-05')).toEqual({ competencia: '2026-10', manual: true });
  });
});

describe('Novo Lançamento', () => {
  function abrir() {
    const adicionados: Movimento[] = [];
    useStore.setState({ empresas: [{ id: 1, nome: 'RA' }] as any, bancos: BANCOS as any, planoDespesas: PLANOS as any, planoReceitas: [], empresaSelecionada: 'RA', addMovimentos: (m: Movimento[]) => adicionados.push(...m) } as any);
    render(<NovoLancamentoDialog tipo="despesa" onClose={() => {}} />);
    return adicionados;
  }
  const preencherResto = () => {
    const sel = (rotulo: RegExp, valor: string) => fireEvent.change(screen.getByText(rotulo).closest('label')!.querySelector('select,textarea,input')!, { target: { value: valor } });
    sel(/Filial da despesa/, 'Filial - Açailândia');
    sel(/Classificação · Plano \*/, 'OUTRAS DESPESAS OPERACIONAIS\u0001Energia'); // campo único Classificação · Plano
    sel(/Descrição/, 'Conta de energia');
    sel(/Forma de pagamento/, 'Boleto');
    sel(/Banco ou caixa/, 'AÇAILÂNDIA / 21754-9');
    sel(/Valor \*/, '150,00');
  };

  it('vencimento preenche a competência (MM/AAAA na tela, AAAA-MM gravado); salva com dados.competencia', () => {
    const adicionados = abrir();
    fireEvent.change(screen.getByLabelText('Vencimento'), { target: { value: '2026-12-05' } });
    const comp = screen.getByLabelText('Competência') as HTMLSelectElement;
    expect(comp.value).toBe('2026-12');
    expect(comp.selectedOptions[0].textContent).toBe('12/2026');
    preencherResto();
    fireEvent.click(screen.getByRole('button', { name: 'Salvar lançamento' }));
    expect(adicionados).toHaveLength(1);
    expect(adicionados[0]).toMatchObject({ competencia: '2026-12', dataVencimento: '2026-12-05', origem: 'manual' });
  });

  it('competência escolhida à mão não muda ao alterar o vencimento; "usar mês do vencimento" volta ao automático', () => {
    const adicionados = abrir();
    fireEvent.change(screen.getByLabelText('Vencimento'), { target: { value: '2026-11-10' } });
    fireEvent.change(screen.getByLabelText('Competência'), { target: { value: '2026-10' } });
    fireEvent.change(screen.getByLabelText('Vencimento'), { target: { value: '2026-12-05' } });
    expect((screen.getByLabelText('Competência') as HTMLSelectElement).value).toBe('2026-10');
    fireEvent.click(screen.getByRole('button', { name: /Usar mês do vencimento \(12\/2026\)/ }));
    expect((screen.getByLabelText('Competência') as HTMLSelectElement).value).toBe('2026-12');
    expect(adicionados).toEqual([]);
  });

  it('competência é obrigatória: não salva sem ela', () => {
    const adicionados = abrir();
    preencherResto();
    fireEvent.change(screen.getByLabelText('Competência'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar lançamento' }));
    expect(screen.getByText('Informe a competência.')).toBeTruthy();
    expect(adicionados).toEqual([]);
  });
});

describe('Contas a Pagar: ID e edição', () => {
  function abrir(movimentos: Movimento[]) {
    const atualizados: [string, any][] = [];
    sb.movimentos = movimentos;
    useStore.setState({ mesAno: '2026-09', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: BANCOS as any, planoDespesas: PLANOS as any, updateMovimento: (id: string, u: any) => atualizados.push([id, u]) } as any);
    render(<ContasPagar />);
    return atualizados;
  }

  it('mostra o ID (movimentos.id) discreto e copia com um clique', async () => {
    const escrever = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: escrever } });
    abrir([mov({ id: 'PLAN-programacao_set-RA-L1742', lote: 'IMPORT-PLANILHA-1' })]);
    const id = document.querySelector('[data-id-lancamento]')!;
    expect(id.textContent).toContain('ID PLAN-programacao_set-RA-L1742');
    expect(id.className).toMatch(/text-\[10px\].*text-muted-foreground/);
    fireEvent.click(screen.getByRole('button', { name: 'Copiar ID PLAN-programacao_set-RA-L1742' }));
    await waitFor(() => expect(escrever).toHaveBeenCalledWith('PLAN-programacao_set-RA-L1742'));
    await waitFor(() => expect(sb.toasts).toContain('ok: ID copiado'));
  });

  it('edição (lápis) de lançamento manual: vencimento recalcula a competência; manual prevalece; grava AAAA-MM', async () => {
    const atualizados = abrir([mov({})]);
    fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
    // A edição abre o diálogo compartilhado "Editar lançamento" (não é mais na linha da tabela).
    const tabela = await screen.findByRole('dialog', { name: 'Editar lançamento' }); // lê o lançamento completo ao abrir
    fireEvent.change(within(tabela).getByLabelText('Vencimento'), { target: { value: '2026-10-15' } });
    expect((within(tabela).getByLabelText('Competência') as HTMLSelectElement).value).toBe('2026-10');
    fireEvent.change(within(tabela).getByLabelText('Competência'), { target: { value: '2026-09' } });
    fireEvent.change(within(tabela).getByLabelText('Vencimento'), { target: { value: '2026-11-20' } });
    expect((within(tabela).getByLabelText('Competência') as HTMLSelectElement).value).toBe('2026-09');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(atualizados).toHaveLength(1);
    expect(atualizados[0][1]).toMatchObject({ competencia: '2026-09', dataVencimento: '2026-11-20' });
    expect(atualizados[0][1]).not.toHaveProperty('competenciaManual');
  });

  it('edição sem competência não salva; lançamento importado pendente tem vencimento editável', async () => {
    const atualizados = abrir([mov({ lote: 'IMPORT-PLANILHA-1' })]);
    fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
    // A edição abre o diálogo compartilhado "Editar lançamento" (não é mais na linha da tabela).
    const tabela = await screen.findByRole('dialog', { name: 'Editar lançamento' }); // lê o lançamento completo ao abrir
    // Regra nova: importado e pendente (sem pagamento, não conciliado) tem o vencimento editável; a competência acompanha
    // o vencimento (salvo se escolhida à mão). A gravação só de dataVencimento está em vencimento-edicao.test.tsx.
    const vencimento = within(tabela).getByLabelText('Vencimento') as HTMLInputElement;
    expect(vencimento.disabled).toBe(false);
    fireEvent.change(vencimento, { target: { value: '2026-10-15' } });
    expect((within(tabela).getByLabelText('Competência') as HTMLSelectElement).value).toBe('2026-10');
    fireEvent.change(within(tabela).getByLabelText('Competência'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(atualizados).toEqual([]);
    // No diálogo, a competência é campo obrigatório do formulário: o próprio navegador barra o envio (campo vazio).
    expect((within(tabela).getByLabelText('Competência') as HTMLSelectElement).validity.valueMissing).toBe(true);
  });
});
