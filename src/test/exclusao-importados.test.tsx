import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup, fireEvent, waitFor } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

// Banco simulado: linhas de movimentos (para a saída da conciliação), exclusões, atualizações e atividades.
const sb = vi.hoisted(() => ({
  isAdmin: true, apagados: [] as string[], atualizados: [] as { id: string; dados: any }[], atividades: [] as any[], movimentos: [] as any[],
  banco: [] as any[], contagem: null as number | null,
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u-1', phone: '5599900000000', user_metadata: { nome: 'Usuário Teste' } } } }) },
    from: (t: string) => ({
      delete: () => ({
        eq: async (_c: string, id: string) => { if (sb.contagem === 0) return { error: null, count: 0 }; sb.apagados.push(`${t}:${id}`); return { error: null, count: 1 }; },
        in: async (_c: string, ids: string[]) => { if (sb.contagem === 0) return { error: null, count: 0 }; for (const id of ids) sb.apagados.push(`${t}:${id}`); return { error: null, count: ids.length }; },
      }),
      insert: async (linha: any) => { if (t === 'atividades') sb.atividades.push(...(Array.isArray(linha) ? linha : [linha])); return { error: null }; },
      update: (v: any) => ({ eq: async (_c: string, id: string) => { sb.atualizados.push({ id, dados: v.dados }); return { error: null }; } }),
      select: () => ({
        or: async (filtro: string) => {
          // Interpreta os filtros usados (vinculadoA / conciliadoCom / id) sobre o banco simulado.
          const condicoes = filtro.split(',').map(f => { const m = f.match(/^(?:dados->>)?(\w+)\.eq\.(.*)$/)!; return [m[1], m[2]] as const; });
          const data = sb.banco.filter(r => condicoes.some(([c, v]) => String(c === 'id' ? r.id : r[c] ?? '') === v)).map(r => ({ id: r.id, dados: r }));
          return { data, error: null };
        },
        eq: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }) }),
        in: async () => ({ data: [], error: null }), // decisões de aprovação (Contas a Pagar do administrador)
      }),
    }),
  },
}));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => sb.isAdmin, useUserEmail: () => 'x' }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
vi.mock('@/hooks/use-lancamentos-filtro', async () => { const { completosDe } = await import('./completos-mock'); return { useLancamentosDoFiltro: () => ({ movimentos: sb.movimentos, carregando: false, completos: completosDe(() => sb.movimentos) }) }; });
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-09-15T12:00:00-03:00') });  // calendário de Brasília = mês dos fixtures
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));

import {
  AVISO_BANCO_NEGOU, AVISO_IMPORTADO_CONCILIADO, AVISO_MOTIVO, avisoExclusaoConciliado, excluirEmLote, excluirLancamento, MOTIVO_VINCULO, podeExcluir, saidaDaConciliacao,
} from '@/lib/exclusao-lancamento';
import { useStore } from '@/lib/store';
import { ContasPagar } from '@/components/pages/contas-pagar';
import { Receitas } from '@/components/pages/receitas';

// Lançamentos sintéticos (sem dados reais).
const mov = (x: Partial<Movimento> & Record<string, unknown>): Movimento => ({
  id: 'i1', classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: 'Linha importada', formaPagamento: 'Boleto', banco: 'CASTANHAL / 32334-9',
  centroCusto: '', competencia: '2026-09', filial: 'Filial - Castanhal', valor: 150, dataLancamento: '2026-09-10', dataVencimento: '2026-09-10', dataPagamento: '2026-09-10',
  status: 'pendente', origem: 'planilha', empresaNome: 'OLIVEIRA', lote: 'IMPORT-PLANILHA-1', ...x,
} as Movimento);
const NAO_CONCILIADO = mov({ id: 'imp-1', item: 'Importado pendente' });
const SEM_PAGAMENTO = mov({ id: 'imp-2', item: 'Importado sem pagamento', dataPagamento: '', status: 'conciliado', conciliadoCom: 'MANUAL-9' });
const CONCILIADO = mov({ id: 'imp-3', item: 'Importado conciliado', status: 'conciliado', conciliadoCom: 'ext-7' });
/** Item do extrato vinculado ao CONCILIADO (1:1): valor 0, com o original guardado. */
const EXTRATO_DO_PAR = mov({ id: 'ext-7', origem: 'extrato', lote: 'LOTE-1', item: 'PAGTO ELETRON COBRANCA 4100', status: 'conciliado', conciliadoCom: 'imp-3', vinculadoA: 'imp-3', valor: 0, valorOriginal: 150, mescladoEm: '2026-09-11T10:00:00Z' });
const MOTIVO = 'Linha importada em duplicidade na planilha';

function abrirContasPagar(lista: Movimento[]) {
  sb.movimentos = lista;
  useStore.setState({ mesAno: '2026-09', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoDespesas: [], removerMovimentosLocal: (ids: string[]) => { sb.movimentos = sb.movimentos.filter(m => !ids.includes(m.id)); }, aplicarMovimentos: () => {} } as any);
  return render(<ContasPagar />);
}
const linhaDe = (texto: string) => screen.getByText(texto).closest('tr')!;
const botaoExcluir = (texto: string) => within(linhaDe(texto)).queryByRole('button', { name: 'Excluir lançamento' });
async function confirmarComMotivo(texto: string, motivo = MOTIVO) {
  fireEvent.click(botaoExcluir(texto)!);
  const dlg = await screen.findByRole('alertdialog');
  const excluir = within(dlg).getByRole('button', { name: 'Excluir' }) as HTMLButtonElement;
  expect(excluir.disabled).toBe(true); // sem motivo
  fireEvent.change(within(dlg).getByLabelText('Motivo da exclusão'), { target: { value: motivo } });
  return { dlg, excluir };
}

beforeEach(() => {
  cleanup(); sb.isAdmin = false; sb.apagados = []; sb.atualizados = []; sb.atividades = []; sb.banco = []; sb.contagem = null;
  try { localStorage.clear(); } catch { /* */ }
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 });
});

describe('regras', () => {
  it('analista: não conciliado ou sem data de pagamento pode; conciliado com data não. Adm: qualquer importado', () => {
    expect(podeExcluir(NAO_CONCILIADO)).toEqual({ ok: true, importado: true, conciliado: false });
    expect(podeExcluir(SEM_PAGAMENTO)).toEqual({ ok: true, importado: true, conciliado: false });
    expect(podeExcluir(CONCILIADO)).toEqual({ ok: false, motivo: AVISO_IMPORTADO_CONCILIADO });
    expect(podeExcluir(mov({ vinculadoA: 'p1', origem: 'extrato', lote: 'LOTE-1' })).ok).toBe(false); // vínculo com o extrato
    expect(podeExcluir(CONCILIADO, { isAdmin: true })).toEqual({ ok: true, importado: true, conciliado: true });
    expect(avisoExclusaoConciliado(CONCILIADO)).toBe('Este lançamento está conciliado. Ao excluir, ele sai da conciliação ext-7. Confirme.');
  });
});

describe('analista', () => {
  it('exclui importado não conciliado, com motivo; grava o registro', async () => {
    abrirContasPagar([NAO_CONCILIADO]);
    const { dlg, excluir } = await confirmarComMotivo('Importado pendente', 'curto');
    expect(excluir.disabled).toBe(true); // menos de 10 caracteres
    fireEvent.change(within(dlg).getByLabelText('Motivo da exclusão'), { target: { value: MOTIVO } });
    fireEvent.click(excluir);
    await waitFor(() => expect(sb.apagados).toEqual(['movimentos:imp-1']));
    await waitFor(() => expect(sb.atividades).toHaveLength(1));
    const a = sb.atividades[0].dados;
    expect(a).toMatchObject({ tipo: 'exclusao', usuarioId: 'u-1', usuario: 'Usuário Teste', motivo: MOTIVO, importado: true, conciliado: false });
    expect(a.excluido).toMatchObject({ id: 'imp-1', item: 'Importado pendente', valor: 150, data: '2026-09-10', banco: 'CASTANHAL / 32334-9', plano: 'Energia', classificacao: 'OUTRAS DESPESAS OPERACIONAIS', status: 'pendente', conciliadoCom: '' });
    expect(new Date(a.quando).getTime()).toBeGreaterThan(0);
  });

  it('exclui importado sem data de pagamento (registro diz que estava conciliado)', async () => {
    await excluirLancamento(SEM_PAGAMENTO, false, MOTIVO);
    expect(sb.apagados).toEqual(['movimentos:imp-2']);
    expect(sb.atividades[0].dados).toMatchObject({ conciliado: true, excluido: { id: 'imp-2', status: 'conciliado', conciliadoCom: 'MANUAL-9', dataPagamento: '' } });
  });

  it('não vê o botão em importado conciliado com data de pagamento (Contas a Pagar e Receitas)', async () => {
    abrirContasPagar([NAO_CONCILIADO, CONCILIADO]);
    expect(botaoExcluir('Importado pendente')).toBeTruthy();
    expect(botaoExcluir('Importado conciliado')).toBeNull();
    await expect(excluirLancamento(CONCILIADO, false, MOTIVO)).rejects.toThrow(AVISO_IMPORTADO_CONCILIADO);
    cleanup();
    sb.movimentos = [mov({ id: 'rec-1', classificacao: 'RECEITAS', planoContas: 'Cartão', item: 'Receita conciliada', status: 'conciliado', conciliadoCom: 'ext-8' }),
      mov({ id: 'rec-2', classificacao: 'RECEITAS', planoContas: 'Cartão', item: 'Receita pendente' })];
    useStore.setState({ empresaSelecionada: 'Todas', mesAno: '2026-09', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoReceitas: [] } as any);
    render(<Receitas />);
    expect(botaoExcluir('Receita conciliada')).toBeNull();
    expect(botaoExcluir('Receita pendente')).toBeTruthy();
    expect(sb.apagados).toEqual([]);
  });

  it('sem motivo a exclusão não acontece', async () => {
    await expect(excluirLancamento(NAO_CONCILIADO, false, '')).rejects.toThrow(AVISO_MOTIVO);
    await expect(excluirLancamento(NAO_CONCILIADO, true, '   curto   ')).rejects.toThrow(AVISO_MOTIVO);
    expect(sb.apagados).toEqual([]);
    expect(sb.atividades).toEqual([]);
  });

  it('lote: o analista não vê "Excluir selecionados"; o administrador exclui os demais e o conciliado com vínculo fica, listado no aviso', async () => {
    const OUTRO = mov({ id: 'imp-4', item: 'Outro importado', valor: 49.5 });
    const r = abrirContasPagar([NAO_CONCILIADO, OUTRO, CONCILIADO]);
    fireEvent.click(screen.getByLabelText('Selecionar todos os visíveis'));
    expect(within(screen.getByRole('toolbar', { name: 'Ações nos selecionados' })).queryByRole('button', { name: 'Excluir selecionados' })).toBeNull();
    await expect(excluirEmLote([NAO_CONCILIADO, OUTRO], false, MOTIVO)).rejects.toThrow(/Somente o administrador/);
    r.unmount();
    sb.isAdmin = true;
    abrirContasPagar([NAO_CONCILIADO, OUTRO, CONCILIADO]);
    fireEvent.click(screen.getByLabelText('Selecionar todos os visíveis'));
    fireEvent.click(within(screen.getByRole('toolbar', { name: 'Ações nos selecionados' })).getByRole('button', { name: 'Excluir selecionados' }));
    const dlg = await screen.findByRole('alertdialog');
    expect(within(dlg).getByRole('heading').textContent).toMatch(/^Excluir 2 lançamento\(s\)\?/);
    expect(dlg.querySelector('[data-total-excluir]')!.textContent).toMatch(/R\$\s*199,50/);                     // 150 + 49,50, sem o conciliado
    const lista = within(dlg).getByRole('list', { name: 'Lançamentos que não serão excluídos' });
    expect(lista.textContent).toContain('Importado conciliado');
    expect(lista.textContent).toContain('conciliação ext-7');
    expect(lista.textContent).toContain(MOTIVO_VINCULO);
    fireEvent.change(within(dlg).getByLabelText('Motivo da exclusão'), { target: { value: MOTIVO } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Excluir' }));
    await waitFor(() => expect(sb.apagados).toEqual(['movimentos:imp-1', 'movimentos:imp-4']));
    expect(sb.movimentos.map(m => m.id)).toEqual(['imp-3']);                                                   // o conciliado ficou
    expect(sb.atividades.find(a => a.dados.lote)?.dados.lote.mantidos).toEqual([{ id: 'imp-3', motivo: MOTIVO_VINCULO, conciliadoCom: 'ext-7' }]);
  });

  it('se o banco recusar (regra de acesso), avisa e não grava o registro', async () => {
    sb.contagem = 0;
    await expect(excluirLancamento(NAO_CONCILIADO, false, MOTIVO)).rejects.toThrow(AVISO_BANCO_NEGOU);
    expect(sb.atividades).toEqual([]);
  });
});

describe('administrador', () => {
  beforeEach(() => { sb.isAdmin = true; });

  it('exclui importado conciliado, com aviso e motivo; só ele sai da conciliação (o item do extrato volta a pendente)', async () => {
    sb.banco = [CONCILIADO, EXTRATO_DO_PAR];
    abrirContasPagar([CONCILIADO]);
    const { dlg, excluir } = await confirmarComMotivo('Importado conciliado');
    expect(within(dlg).getByText(avisoExclusaoConciliado(CONCILIADO))).toBeTruthy();
    fireEvent.click(excluir);
    await waitFor(() => expect(sb.apagados).toEqual(['movimentos:imp-3']));
    await waitFor(() => expect(sb.atividades).toHaveLength(1));
    // O item do extrato não é apagado: volta a pendente com o valor original, sem o vínculo
    expect(sb.atualizados).toHaveLength(1);
    expect(sb.atualizados[0].id).toBe('ext-7');
    expect(sb.atualizados[0].dados).toMatchObject({ status: 'pendente', valor: 150 });
    expect(sb.atualizados[0].dados).not.toHaveProperty('vinculadoA');
    expect(sb.atualizados[0].dados).not.toHaveProperty('conciliadoCom');
    expect(sb.atividades[0].dados).toMatchObject({ motivo: MOTIVO, importado: true, conciliado: true, saiuDaConciliacao: { conciliacao: 'ext-7', ajustes: [{ id: 'ext-7', acao: 'pendente' }] } });
  });

  it('conciliação em grupo: o item do extrato passa para outro lançamento do grupo; o resto não muda', () => {
    const a = mov({ id: 'g-a', status: 'conciliado', conciliadoCom: 'GRUPO-1' });
    const b = mov({ id: 'g-b', status: 'conciliado', conciliadoCom: 'GRUPO-1' });
    const e = mov({ id: 'g-e', origem: 'extrato', lote: 'LOTE-1', status: 'conciliado', conciliadoCom: 'GRUPO-1', vinculadoA: 'g-a', valor: 0, valorOriginal: 300 });
    expect(saidaDaConciliacao(a as any, [b, e] as any)).toEqual([{ id: 'g-e', campos: { vinculadoA: 'g-b' }, acao: 'novo_vinculo' }]);
    expect(saidaDaConciliacao(b as any, [a, e] as any)).toEqual([]); // não é a âncora: nada muda
  });

  it('excluir o item do extrato 1:1: o lançamento interno volta a pendente', () => {
    const r = saidaDaConciliacao(EXTRATO_DO_PAR as any, [CONCILIADO] as any);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ id: 'imp-3', acao: 'pendente', campos: { status: 'pendente', conciliadoCom: undefined } });
  });
});
