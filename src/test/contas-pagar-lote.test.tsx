import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup, fireEvent, waitFor } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

const sb = vi.hoisted(() => ({ movimentos: [] as any[], apagados: [] as string[], atividades: [] as any[], toasts: [] as string[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u-adm', user_metadata: { nome: 'Muriell' } } } }) },
    from: (t: string) => ({
      delete: () => ({ in: async (_c: string, ids: string[]) => { sb.apagados.push(...ids.map(id => `${t}:${id}`)); return { error: null }; }, eq: async () => ({ error: null }) }),
      insert: async (linhas: any) => { if (t === 'atividades') sb.atividades.push(...(Array.isArray(linhas) ? linhas : [linhas])); return { error: null }; },
    }),
  },
}));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x' }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
vi.mock('@/hooks/use-lancamentos-filtro', async () => { const { completosDe } = await import('./completos-mock'); return { useLancamentosDoFiltro: () => ({ movimentos: sb.movimentos, carregando: false, completos: completosDe(() => sb.movimentos) }) }; });
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-08-15T12:00:00-03:00') });  // calendário de Brasília = mês dos fixtures
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: (m: string) => sb.toasts.push(`ok: ${m}`), error: (m: string) => sb.toasts.push(`erro: ${m}`), info: () => {} } }));

import { excluirEmLote, resumoIgnorados, separarExclusaoEmLote, MOTIVO_VINCULO, SO_ADMIN_LOTE } from '@/lib/exclusao-lancamento';
import { alteracoesDePagamento, dataFutura } from '@/lib/pagamento';
import { vincularExtrato } from '@/lib/conciliacao-extrato';
import { useStore } from '@/lib/store';
import { ContasPagar } from '@/components/pages/contas-pagar';
import { guardarFiltrosContasPagar } from '@/lib/filtro-contas-pagar';

let n = 0;
const mov = (x: Partial<Movimento> & Record<string, unknown> = {}): Movimento => ({
  id: `m${++n}`, classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: `Despesa ${n}`, formaPagamento: 'Boleto',
  banco: 'AÇAILÂNDIA / 21754-9', centroCusto: '', competencia: '2026-08', filial: 'Filial - Açailândia', valor: 100,
  dataLancamento: '2026-08-20', dataVencimento: '2026-08-20', dataPagamento: '', status: 'pendente', origem: 'manual', empresaNome: 'RA', lote: 'MANUAL-1', ...x,
} as Movimento);

function abrir(movimentos: Movimento[]) {
  const atualizados: [string, any][] = [];
  sb.movimentos = movimentos;
  useStore.setState({
    mesAno: '2026-08', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoDespesas: [],
    updateMovimento: (id: string, u: any) => { atualizados.push([id, u]); sb.movimentos = sb.movimentos.map(m => (m.id === id ? { ...m, ...u } : m)); },
    removerMovimentosLocal: (ids: string[]) => { sb.movimentos = sb.movimentos.filter(m => !ids.includes(m.id)); },
  } as any);
  const r = render(<ContasPagar />);
  return { atualizados, r };
}

beforeEach(() => { cleanup(); guardarFiltrosContasPagar(null); n = 0; sb.apagados = []; sb.atividades = []; sb.toasts = []; Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1920 }); try { localStorage.clear(); } catch { /* */ } });

it('mantém selecionados ao trocar de página e adiciona os selecionados da página seguinte', async () => {
  const lista = Array.from({ length: 101 }, () => mov({ situacaoPagamento: 'valida' }));
  abrir(lista);
  fireEvent.click(screen.getByLabelText(`Selecionar ${lista[0].item}`));
  fireEvent.click(screen.getByRole('button', { name: 'Página 2' }));
  fireEvent.click(screen.getByLabelText(`Selecionar ${lista[100].item}`));
  fireEvent.click(screen.getByRole('button', { name: 'Página 1' }));
  expect((screen.getByLabelText(`Selecionar ${lista[0].item}`) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Pagar selecionados' }));
  const dialogo = await screen.findByRole('dialog', { name: 'Pagar' }); // lê os lançamentos completos ao abrir
  expect(within(dialogo).getByText(new RegExp(String(lista[100].item)))).toBeTruthy();
  expect(within(dialogo).getByText(new RegExp(String(lista[0].item) + ' ·'))).toBeTruthy();
}, 20000);

describe('exclusão em lote', () => {
  it('só o administrador; conciliados com vínculo ficam de fora (listados) e os demais são excluídos; auditoria por item e do lote', async () => {
    const manual1 = mov(); const manual2 = mov({ valor: 50 });
    const planilha = mov({ lote: 'IMPORT-PLANILHA-1' }); const extrato = mov({ origem: 'extrato', lote: 'LOTE-1' });
    const conciliado = mov({ status: 'conciliado', conciliadoCom: 'ext-9' }); const vinculado = mov({ vinculadoA: 'x' });
    const semBanco = mov({ status: 'conciliado', conciliadoCom: 'MANUAL-7' }); // "conciliado sem banco": não é vínculo
    const { excluir, ignorados } = separarExclusaoEmLote([manual1, planilha, conciliado, manual2, extrato, vinculado, semBanco], true);
    expect(excluir.map(m => m.id)).toEqual([manual1.id, planilha.id, manual2.id, extrato.id, semBanco.id]);
    expect(ignorados.map(i => [i.lancamento.id, i.motivo])).toEqual([[conciliado.id, MOTIVO_VINCULO], [vinculado.id, MOTIVO_VINCULO]]);
    expect(resumoIgnorados(ignorados)).toBe('2 conciliado(s)');
    // Fora do administrador: nada (a tela nem mostra o botão)
    expect(separarExclusaoEmLote([manual1, planilha], false).ignorados.map(i => i.motivo)).toEqual([SO_ADMIN_LOTE, SO_ADMIN_LOTE]);
    await expect(excluirEmLote([manual1, planilha], false, 'Linha importada em duplicidade')).rejects.toThrow(SO_ADMIN_LOTE);
    expect(sb.apagados).toEqual([]);
    const r = await excluirEmLote([manual1, planilha, conciliado, manual2], true, 'Linha importada em duplicidade');
    expect(r.excluidos).toEqual([manual1.id, planilha.id, manual2.id]);
    expect(r.mantidos.map(i => i.lancamento.id)).toEqual([conciliado.id]);
    expect(sb.apagados).toEqual([manual1.id, planilha.id, manual2.id].map(id => `movimentos:${id}`));
    const porItem = sb.atividades.filter(a => a.dados.lancamento);
    expect(porItem.map(a => a.dados.lancamento.id)).toEqual([manual1.id, planilha.id, manual2.id]); // auditoria por lançamento
    const lote = sb.atividades.find(a => a.dados.lote)!.dados;
    expect(lote).toMatchObject({ tipo: 'exclusao', quantidade: 3, motivo: 'Linha importada em duplicidade', lote: { excluidos: [manual1.id, planilha.id, manual2.id], total: 250, mantidos: [{ id: conciliado.id, motivo: MOTIVO_VINCULO, conciliadoCom: 'ext-9' }] } });
    expect(lote.descricao).toBe('Exclusão em lote: 3 lançamento(s), total 250,00; 1 mantido(s) (conciliados com vínculo)');
  });

  it('pela tela: seleciona todos os visíveis, AlertDialog com contagem e total, exclui e limpa a seleção', async () => {
    const lista = [mov({ valor: 100 }), mov({ valor: 50.5 }), mov({ lote: 'IMPORT-PLANILHA-1', valor: 999 })];
    const { r } = abrir(lista);
    fireEvent.click(screen.getByLabelText('Selecionar todos os visíveis'));
    const barra = screen.getByRole('toolbar', { name: 'Ações nos selecionados' });
    expect(barra.textContent).toContain('3 selecionado(s)');
    fireEvent.click(within(barra).getByRole('button', { name: 'Excluir selecionados' }));
    const dlg = await screen.findByRole('alertdialog');
    // Adm: o importado não conciliado entra no lote (com motivo obrigatório)
    expect(dlg.textContent).toContain('Excluir 3 lançamento(s)?');
    expect(dlg.textContent).toMatch(/Total: R\$\s*1\.149,50/);
    expect((within(dlg).getByRole('button', { name: 'Excluir' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dlg).getByLabelText('Motivo da exclusão'), { target: { value: 'Importação duplicada do mês' } });
    expect(document.body.contains(dlg)).toBe(true);                                  // portal no body, fora da tabela
    expect(document.querySelector('table[aria-label="Contas a pagar"]')!.contains(dlg)).toBe(false); // (com o diálogo aberto, o Radix esconde o resto da página do leitor de tela)
    fireEvent.click(within(dlg).getByRole('button', { name: 'Excluir' }));
    await waitFor(() => expect(sb.apagados).toHaveLength(3));
    r.rerender(<ContasPagar />);
    await waitFor(() => expect(screen.queryByRole('toolbar', { name: 'Ações nos selecionados' })).toBeNull());
    expect(sb.toasts.some(t => /3 lançamento\(s\) excluído\(s\)/.test(t))).toBe(true);
  });
});

describe('marcar como pago', () => {
  it('em lote com data retroativa: grava dataPagamento (e o envio à aprovação), mantém a competência e o status', () => {
    const a = mov({ competencia: '2026-08' }); const b = mov({ competencia: '2026-07' }); const e = mov({ origem: 'extrato', lote: 'LOTE-1' });
    const { atualizar, ignorados } = alteracoesDePagamento([a, b, e], '2026-08-15');
    expect(atualizar.map(x => x.id)).toEqual([a.id, b.id]);
    for (const x of atualizar) {
      expect(x.alteracoes).toMatchObject({ dataPagamento: '2026-08-15', marcadoPagamento: true });
      expect(x.alteracoes).not.toHaveProperty('competencia');
      expect(x.alteracoes).not.toHaveProperty('status');
    }
    expect(ignorados.map(m => m.id)).toEqual([e.id]);
    expect(() => alteracoesDePagamento([a], '15/08/2026')).toThrow(/data de pagamento válida/);
    expect(dataFutura('2026-08-15', new Date(2026, 10, 3))).toBe(false);
    expect(dataFutura('2026-12-01', new Date(2026, 10, 3))).toBe(true);
  });

  it('pela tela: "Marcar como pago" em lote com data de agosto registrada depois; competência não muda', async () => {
    const lista = [mov({ competencia: '2026-08' }), mov({ competencia: '2026-08' })];
    const { atualizados } = abrir(lista);
    fireEvent.click(screen.getByLabelText('Selecionar todos os visíveis'));
    fireEvent.click(screen.getByRole('button', { name: 'Marcar como pago' }));
    const dlg = await screen.findByRole('dialog');
    expect(dlg.textContent).toContain('Marcar 2 lançamentos como pagos');
    fireEvent.change(within(dlg).getByLabelText('Data de pagamento'), { target: { value: '2026-08-15' } });
    expect(dlg.textContent).toContain('15/08/2026');
    fireEvent.click(within(dlg).getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(atualizados).toHaveLength(2));
    expect(atualizados.map(([id]) => id)).toEqual([lista[0].id, lista[1].id]);
    expect(atualizados.every(([, u]) => u.dataPagamento === '2026-08-15' && u.marcadoPagamento === true)).toBe(true);
    expect(atualizados.every(([, u]) => !('competencia' in u) && !('status' in u))).toBe(true);
  });

  it('individual (pela barra da seleção): "Marcar como pago" abre a data (hoje por padrão), data futura só avisa; a data pode ser editada depois', async () => {
    const m = mov();
    const { atualizados, r } = abrir([m]);
    fireEvent.click(screen.getByLabelText(`Selecionar ${m.item}`));
    fireEvent.click(within(screen.getByRole('toolbar', { name: 'Ações nos selecionados' })).getByRole('button', { name: 'Marcar como pago' }));
    const dlg = await screen.findByRole('dialog');
    const hoje = new Date(); const iso = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-${String(hoje.getDate()).padStart(2, '0')}`;
    expect((within(dlg).getByLabelText('Data de pagamento') as HTMLInputElement).value).toBe(iso);
    fireEvent.change(within(dlg).getByLabelText('Data de pagamento'), { target: { value: '2099-01-01' } });
    expect(within(dlg).getByRole('status').textContent).toMatch(/posterior a hoje/);
    fireEvent.change(within(dlg).getByLabelText('Data de pagamento'), { target: { value: '2026-08-20' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(atualizados).toHaveLength(1));
    expect(atualizados[0][0]).toBe(m.id);
    expect(atualizados[0][1]).toMatchObject({ dataPagamento: '2026-08-20', marcadoPagamento: true });
    r.rerender(<ContasPagar />);
    fireEvent.click(screen.getByRole('button', { name: `Data de pagamento de ${m.item}` }));
    const dlg2 = await screen.findByRole('dialog');
    expect((within(dlg2).getByLabelText('Data de pagamento') as HTMLInputElement).value).toBe('2026-08-20');
    expect(dlg2.textContent).toContain('Alterar data de pagamento');
  });

  it('ao conciliar, a data de pagamento passa a ser a do extrato', () => {
    const interno = mov({ dataPagamento: '2026-08-15' });
    const extrato = mov({ origem: 'extrato', lote: 'LOTE-1', dataPagamento: '2026-08-18', item: 'PIX ENVIADO 123 - SAÍDA' });
    expect(vincularExtrato(interno, extrato).alteracoesInterno.dataPagamento).toBe('2026-08-18');
  });
});
