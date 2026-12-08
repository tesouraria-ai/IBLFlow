import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup, fireEvent, waitFor } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

const sb = vi.hoisted(() => ({ isAdmin: true, apagados: [] as string[], atividades: [] as any[], movimentos: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u-adm', phone: '5599974007824', user_metadata: { nome: 'Muriell' } } } }) },
    from: (t: string) => ({
      delete: () => ({ eq: async (_c: string, id: string) => { sb.apagados.push(`${t}:${id}`); return { error: null }; } }),
      insert: async (linha: any) => { if (t === 'atividades') sb.atividades.push(linha); return { error: null }; },
      select: () => ({ eq: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }) }) }),
    }),
  },
}));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => sb.isAdmin, useUserEmail: () => 'x' }));
vi.mock('@/hooks/use-periodo', () => ({ useMovimentosDoPeriodo: () => ({ movimentos: sb.movimentos, carregando: false }) }));
vi.mock('@/hooks/use-lancamentos-filtro', async () => { const { completosDe } = await import('./completos-mock'); return { useLancamentosDoFiltro: () => ({ movimentos: sb.movimentos, carregando: false, completos: completosDe(() => sb.movimentos) }) }; });
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-09-15T12:00:00-03:00') });  // calendário de Brasília = mês dos fixtures
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));

import { AVISO_CONCILIADO, AVISO_IMPORTADO_CONCILIADO, CONFIRMACAO, excluirLancamento, podeExcluir } from '@/lib/exclusao-lancamento';
import { colunasPadrao, larguraDisponivel, larguraMinima } from '@/lib/colunas';
import { useStore } from '@/lib/store';
import { ContasPagar, COLUNAS_PAGAR } from '@/components/pages/contas-pagar';

const mov = (x: Partial<Movimento> & Record<string, unknown>): Movimento => ({
  id: 'm1', classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: 'Conta de energia de setembro da filial Castanhal com texto longo para quebrar linha',
  formaPagamento: 'Boleto', banco: 'CASTANHAL / 32334-9', centroCusto: '', competencia: '2026-09', filial: 'Filial - Castanhal', valor: 150,
  dataLancamento: '2026-09-10', dataVencimento: '2026-09-10', dataPagamento: '', status: 'pendente', origem: 'manual', empresaNome: 'OLIVEIRA', lote: 'MANUAL-1', ...x,
} as Movimento);
const MANUAL = mov({ id: 'manual-1' });
const PLANILHA = mov({ id: 'PLAN-programacao_set-RA-L10', lote: 'IMPORT-PLANILHA-1', item: 'Linha da planilha' });
const EXTRATO = mov({ id: 'ext-1', origem: 'extrato', lote: 'LOTE-1', item: 'Tarifa do extrato' });
const CONCILIADO = mov({ id: 'manual-2', status: 'conciliado', conciliadoCom: 'ext-9', item: 'Manual conciliado com o extrato' });

function larguraJanela(px: number) { Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: px }); }
function abrirTela(movimentos: Movimento[]) {
  sb.movimentos = movimentos;
  useStore.setState({ mesAno: '2026-09', empresaSelecionada: 'Todas', modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoDespesas: [], removerMovimentosLocal: (ids: string[]) => { sb.movimentos = sb.movimentos.filter(m => !ids.includes(m.id)); } } as any);
  return render(<ContasPagar />);
}
const linhaDe = (texto: string) => screen.getByText(texto).closest('tr')!;

beforeEach(() => { cleanup(); sb.isAdmin = true; sb.apagados = []; sb.atividades = []; try { localStorage.clear(); } catch { /* */ } larguraJanela(1920); });

describe('excluir lançamento', () => {
  it('regras: manual pode; importado não conciliado pode (com motivo); manual conciliado com extrato não; "conciliado sem banco" pode', () => {
    expect(podeExcluir(MANUAL)).toEqual({ ok: true, importado: false, conciliado: false });
    expect(podeExcluir(PLANILHA)).toEqual({ ok: true, importado: true, conciliado: false });
    expect(podeExcluir(EXTRATO)).toEqual({ ok: true, importado: true, conciliado: false });
    expect(podeExcluir(CONCILIADO)).toEqual({ ok: false, motivo: AVISO_CONCILIADO });
    expect(podeExcluir(mov({ status: 'conciliado', conciliadoCom: 'MANUAL-123' }))).toEqual({ ok: true, importado: false, conciliado: false });
  });

  it('lançamento manual: confirma ("Excluir este lançamento? …") e exclui; grava a auditoria (quem, quando, dados)', async () => {
    abrirTela([MANUAL]);
    fireEvent.click(within(linhaDe(MANUAL.item)).getByRole('button', { name: 'Excluir lançamento' }));
    const dlg = await screen.findByRole('alertdialog'); // AlertDialog (portal no body), título = confirmação
    expect(within(dlg).getByText(CONFIRMACAO)).toBeTruthy();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Excluir' }));
    await waitFor(() => expect(sb.apagados).toEqual(['movimentos:manual-1']));
    await waitFor(() => expect(sb.atividades).toHaveLength(1));
    const a = sb.atividades[0].dados;
    expect(a).toMatchObject({ tipo: 'exclusao', usuarioId: 'u-adm', usuario: 'Muriell', status: 'Excluído' });
    expect(a.lancamento).toMatchObject({ id: 'manual-1', valor: 150, item: MANUAL.item, banco: MANUAL.banco });
    expect(new Date(a.quando).getTime()).toBeGreaterThan(0);
  });

  it('lançamento da importação conciliado com data de pagamento: analista não vê o botão e não exclui', async () => {
    sb.isAdmin = false;
    const conciliado = mov({ id: 'PLAN-c', lote: 'IMPORT-PLANILHA-1', item: 'Linha da planilha conciliada', status: 'conciliado', conciliadoCom: 'ext-1', dataPagamento: '2026-09-10' });
    abrirTela([conciliado]);
    expect(within(linhaDe('Linha da planilha conciliada')).queryByRole('button', { name: 'Excluir lançamento' })).toBeNull();
    await expect(excluirLancamento(conciliado, false, 'motivo suficiente aqui')).rejects.toThrow(AVISO_IMPORTADO_CONCILIADO);
    expect(sb.apagados).toEqual([]);
  });

  it('lançamento conciliado com o extrato: pede para desfazer a conciliação antes', async () => {
    abrirTela([CONCILIADO]);
    fireEvent.click(within(linhaDe(CONCILIADO.item)).getByRole('button', { name: 'Excluir lançamento' }));
    expect(within(screen.getByRole('alertdialog')).getByText(AVISO_CONCILIADO)).toBeTruthy();
    await expect(excluirLancamento(CONCILIADO, true)).rejects.toThrow(/desfaça a conciliação/);
    expect(sb.apagados).toEqual([]);
  });

  it('não-admin não exclui (como no banco); a exclusão fica só na linha da tabela, não no diálogo de edição', async () => {
    await expect(excluirLancamento(MANUAL, false)).rejects.toThrow(/Somente o administrador/);
    abrirTela([MANUAL]);
    expect(within(linhaDe(MANUAL.item)).getByRole('button', { name: 'Excluir lançamento' })).toBeTruthy();
    fireEvent.click(within(linhaDe(MANUAL.item)).getByRole('button', { name: 'Editar' }));
    expect(within(await screen.findByRole('dialog', { name: 'Editar lançamento' })).queryByRole('button', { name: 'Excluir lançamento' })).toBeNull();
  });
});

describe('layout sem rolagem horizontal', () => {
  it.each([1280, 1920])('em %ipx a tabela cabe na largura útil (sem largura fixa de 1500px)', largura => {
    larguraJanela(largura);
    abrirTela([MANUAL]);
    const tabela = screen.getByRole('table', { name: 'Contas a pagar' });
    const minimo = parseInt(tabela.style.minWidth, 10);
    expect(minimo).toBeLessThanOrEqual(larguraDisponivel(largura));
    expect(tabela.className).not.toMatch(/min-w-\[1500px\]/);
    const visiveis = colunasPadrao(COLUNAS_PAGAR, larguraDisponivel(largura));
    expect(minimo).toBe(larguraMinima(COLUNAS_PAGAR, visiveis));
    const cabecalhos = [...tabela.querySelectorAll('th')].map(th => th.getAttribute('data-coluna'));
    // 1920px: tudo cabe; só "Origem da aprovação", "Resumo do fechamento" e "Tipo" ficam fora do padrão (ocultas, disponíveis no seletor). Filial visível.
    if (largura === 1920) { expect(cabecalhos).toHaveLength(COLUNAS_PAGAR.length - 3); expect(cabecalhos).toContain('filial'); expect(cabecalhos).not.toContain('origem'); expect(cabecalhos).not.toContain('resumo'); expect(cabecalhos).not.toContain('tipo'); }
    else expect(cabecalhos).not.toContain('forma');                                       // secundárias ocultas
    expect(tabela.querySelector('thead')!.className).toContain('sticky');                 // cabeçalho fixo
    expect(tabela.className).toContain('table-fixed');                                    // largura fixa por coluna
    expect(tabela.querySelector('[data-descricao]')!.className).toContain('line-clamp-2');  // descrição: no máximo 2 linhas
  });

  it('largura estreita: só Vencimento, Descrição, Valor, Status e Ações (fixadas à direita); o resto no detalhe', () => {
    larguraJanela(800);
    abrirTela([MANUAL]);
    const tabela = screen.getByRole('table', { name: 'Contas a pagar' });
    expect([...tabela.querySelectorAll('th')].map(th => th.getAttribute('data-coluna'))).toEqual(['vencimento', 'descricao', 'valor', 'status', 'acoes']);
    const acoes = tabela.querySelector('th[data-coluna="acoes"]')!;
    expect(acoes.className).toContain('sticky right-0');
    expect(tabela.querySelector('td[data-acoes]')!.className).toContain('sticky right-0');
    expect(within(tabela.querySelector('td[data-acoes]') as HTMLElement).getByRole('button', { name: 'Editar' })).toBeTruthy();
    expect(within(tabela.querySelector('td[data-acoes]') as HTMLElement).getByRole('button', { name: 'Excluir lançamento' })).toBeTruthy();
  });

  it('"Colunas" permite escolher (1280px) e salva no navegador', () => {
    larguraJanela(1280);
    abrirTela([MANUAL]);
    const tabela = screen.getByRole('table', { name: 'Contas a pagar' });
    expect(tabela.querySelector('th[data-coluna="filial"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Colunas/ }));
    fireEvent.click(screen.getByLabelText('Mostrar Filial')); // aparece mesmo sem caber (sem bloqueio por largura)
    expect(tabela.querySelector('th[data-coluna="filial"]')).toBeTruthy();
    expect(JSON.parse(localStorage.getItem('cf-colunas:contas-pagar')!).visiveis).toContain('filial');
  });

  it('cartões de resumo quebram em linhas (grade automática, valores sem corte)', () => {
    abrirTela([MANUAL]);
    const cartoes = document.querySelector('[data-cartoes]')!;
    expect(cartoes.className).toContain('auto-fit');
    const valor = cartoes.querySelector('[data-valor-cartao]')!.className;
    expect(valor).toContain('whitespace-normal');          // pode quebrar entre "R$" e o número…
    expect(valor).toContain('[word-break:keep-all]');      // …nunca no meio do número
    expect(valor).not.toContain('truncate');
    expect(valor).toMatch(/clamp\(/);                      // fonte se ajusta à largura do card
  });
});
