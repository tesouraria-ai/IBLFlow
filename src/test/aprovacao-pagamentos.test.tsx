import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup, fireEvent, waitFor } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

const sb = vi.hoisted(() => ({ movimentos: [] as any[], eventos: [] as any[], inseridos: [] as any[], papel: 'admin' as 'admin' | 'aprovador' | 'user', toasts: [] as string[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u-adm', user_metadata: { nome: 'Muriell' } } } }) },
    // has_role real fica no banco; aqui responde pelo papel do usuário do teste
    rpc: async (fn: string, args: any) => (fn === 'has_role' ? { data: args._role === sb.papel, error: null } : { data: null, error: { message: 'rpc' } }),
    from: (t: string) => {
      let de = 0; let ate = 999;
      const q: any = {
        select: () => q, eq: () => q, gte: () => q, lte: () => q, order: () => q, in: () => q,
        range: (a: number, b: number) => { de = a; ate = b; return q; }, limit: (n: number) => { de = 0; ate = n - 1; return q; }, gt: () => q,
        insert: async (linhas: any[]) => { sb.inseridos.push(...linhas); sb.eventos.push(...linhas.map((l, i) => ({ ...l, id: sb.eventos.length + i + 1, criado_em: '2026-11-03T15:00:00Z' }))); return { error: null }; },
        then: (ok: any) => Promise.resolve({ data: t === 'movimentos' ? sb.movimentos.slice(de, ate + 1).map(m => ({ id: m.id, dados: m })) : sb.eventos, error: null }).then(ok),
      };
      return q;
    },
  },
}));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => sb.papel === 'admin', useUserEmail: () => 'x' }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: (m: string) => sb.toasts.push(`ok: ${m}`), error: (m: string) => sb.toasts.push(`erro: ${m}`) } }));

import { alteracoesDesde, dadosParaPagamento, decisoes, gravarDecisoes, filtrarAprovacoes, fotografia, linhasExportacao, montarLinhas, SemPermissaoAprovacao, statusEfetivo, totaisAprovacao, type EventoAprovacao, type FiltrosAprovacao } from '@/lib/aprovacoes';
import { gerarXlsx } from '@/lib/xlsx-writer';
import { lerXlsx } from '@/lib/xlsx-parser';
import { useStore } from '@/lib/store';
import { AprovacaoPagamentos } from '@/components/pages/aprovacao-pagamentos';
import { MENU_PADRAO, menuEmGrupos } from '@/lib/menu';
import { consultarPodeAprovar, useCanAprovar } from '@/hooks/use-can-aprovar';
import { renderHook } from '@testing-library/react';

let n = 0;
const mov = (x: Partial<Movimento> & Record<string, unknown> = {}): Movimento => ({
  id: `p${++n}`, classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: `Fornecedor ${n} - NF 1`, formaPagamento: 'Boleto',
  banco: 'AÇAILÂNDIA / 21754-9', centroCusto: '', competencia: '2026-11', filial: 'Filial - Açailândia', valor: 100,
  dataLancamento: '2026-11-10', dataVencimento: '2026-11-10', dataPagamento: '', status: 'pendente', origem: 'manual', empresaNome: 'RA', lote: 'MANUAL-1',
  marcadoPagamento: true, marcadoPagamentoPor: 'Jhonatan', marcadoPagamentoEm: '2026-11-03T10:00:00Z', ...x,
} as Movimento);
const evento = (m: Movimento, status: 'aprovado' | 'recusado', criadoEm = '2026-11-03T12:00:00Z', motivo?: string): EventoAprovacao => ({ movimentoId: String(m.id), status, motivo, fotografia: fotografia(m), usuarioNome: 'Muriell', criadoEm });
const F = (x: Partial<FiltrosAprovacao> = {}): FiltrosAprovacao => ({ empresa: 'Todas', conta: 'Todas', vencDe: '', vencAte: '', pagDe: '', pagAte: '', status: 'todos', busca: '', ...x });

beforeEach(() => { cleanup(); n = 0; sb.eventos = []; sb.inseridos = []; sb.papel = 'admin'; sb.toasts = []; });

describe('lista e filtros', () => {
  it('entram só os "Enviado ao banco" (mesmo campo de Contas a Pagar); filtro por empresa e conta', () => {
    const ra = mov({ valor: 100 }); const ra2 = mov({ banco: 'MARABÁ / 28463-7', valor: 50 });
    const ibl = mov({ empresaNome: 'IBL NET', banco: 'IMPERATRIZ / 5153-5', valor: 70 }); const naoEnviado = mov({ marcadoPagamento: false });
    const linhas = montarLinhas([ra, ra2, ibl, naoEnviado], []);
    expect(linhas.map(l => l.id)).toEqual([ra.id, ra2.id, ibl.id]);
    expect(filtrarAprovacoes(linhas, F({ empresa: 'RA' })).map(l => l.id)).toEqual([ra.id, ra2.id]);
    expect(filtrarAprovacoes(linhas, F({ empresa: 'RA', conta: 'MARABÁ / 28463-7' })).map(l => l.id)).toEqual([ra2.id]);
    expect(filtrarAprovacoes(linhas, F({ busca: '70,00' })).map(l => l.id)).toEqual([ibl.id]);
    expect(filtrarAprovacoes(linhas, F({ busca: ra2.id })).map(l => l.id)).toEqual([ra2.id]);
    expect(filtrarAprovacoes(linhas, F({ status: 'pendente' }))).toHaveLength(3);
  });

  it('totais por status, por empresa e por conta', () => {
    const a = mov({ valor: 100 }); const b = mov({ valor: 50, banco: 'MARABÁ / 28463-7' }); const c = mov({ valor: 70, empresaNome: 'IBL NET', banco: 'IMPERATRIZ / 5153-5' });
    const t = totaisAprovacao(montarLinhas([a, b, c], [evento(a, 'aprovado')]));
    expect([t.total, t.pendente, t.aprovado]).toEqual([{ qtd: 3, valor: 220 }, { qtd: 2, valor: 120 }, { qtd: 1, valor: 100 }]);
    expect(t.porEmpresa.map(e => [e.nome, e.total.valor, e.pendente.valor, e.aprovado.valor])).toEqual([['IBL NET', 70, 70, 0], ['RA', 150, 50, 100]]);
    expect(t.porConta.map(e => [e.nome, e.total.valor])).toEqual([['AÇAILÂNDIA / 21754-9', 100], ['IMPERATRIZ / 5153-5', 70], ['MARABÁ / 28463-7', 50]]);
  });

  it('dados para pagamento: código de barras, Pix e favorecido', () => {
    const d = dadosParaPagamento('168381 - SENIOR CONTABILIDADE - COD. BARRA: 75691.43451 01013.345678 90123.456789 1 99990001268783');
    expect(d.favorecido).toBe('SENIOR CONTABILIDADE');
    expect(d.codigoBarras).toBe('75691434510101334567890123456789199990001268783');
    expect(dadosParaPagamento('CAJU - COMISSÃO COD PIX: 00020101021226990014br.gov.bcb.pix2577pix.bpp.com.br').pix).toMatch(/^000201/);
  });
});

describe('aprovação', () => {
  it('alteração depois da aprovação volta para pendente (valor, vencimento, conta ou dados para pagamento)', () => {
    const m = mov({ valor: 100 });
    const ev = [evento(m, 'aprovado')];
    expect(statusEfetivo(m, ev).status).toBe('aprovado');
    for (const [campo, rotulo] of [[{ valor: 120 }, 'valor'], [{ dataVencimento: '2026-11-20' }, 'vencimento'], [{ banco: 'MARABÁ / 28463-7' }, 'conta'], [{ item: 'Fornecedor - COD. BARRA: 75691.43451 01013.345678 90123.456789 1 99990001268783' }, 'dados para pagamento']] as const) {
      const alterado = { ...m, ...campo } as Movimento;
      expect(statusEfetivo(alterado, ev)).toMatchObject({ status: 'pendente', alterado: [rotulo] });
    }
    expect(alteracoesDesde({ ...m, classificacao: 'OUTRA' } as Movimento, ev[0].fotografia)).toEqual([]); // não é campo de aprovação
    expect(alteracoesDesde({ ...m, item: 'Fornecedor - NF 1 (descrição revisada)' } as Movimento, ev[0].fotografia)).toEqual([]); // só descrição
    // decisão mais recente vale
    expect(statusEfetivo(m, [evento(m, 'aprovado', '2026-11-03T12:00:00Z'), evento(m, 'recusado', '2026-11-03T13:00:00Z', 'duplicado')]).status).toBe('recusado');
  });

  it('recusa exige motivo; só quem pode aprovar (admin/aprovador) decide; aprovação não grava nada em dados do lançamento', () => {
    const linhas = montarLinhas([mov()], []);
    expect(() => decisoes(linhas, 'recusado', '', true, { id: 'u', nome: 'M' })).toThrow(/escreva o motivo/);
    expect(() => decisoes(linhas, 'recusado', '   ', true, { id: 'u', nome: 'M' })).toThrow(/escreva o motivo/);
    expect(() => decisoes(linhas, 'aprovado', undefined, false, { id: 'u', nome: 'M' })).toThrow(SemPermissaoAprovacao);
    const [r] = decisoes(linhas, 'recusado', 'boleto vencido', true, { id: 'u', nome: 'M' }, new Date('2026-11-03T12:00:00Z'));
    expect(r).toMatchObject({ movimento_id: linhas[0].id, status: 'recusado', motivo: 'boleto vencido', usuario_id: 'u', usuario_nome: 'M', fotografia: { valor: 100, dataVencimento: '2026-11-10' } });
  });

  it('pela tela: aprovação em lote com confirmação (quantidade e total) e recusa com motivo obrigatório', async () => {
    sb.movimentos = [mov({ valor: 100 }), mov({ valor: 50.5 })];
    useStore.setState({ mesAno: '2026-11', empresas: [{ id: 1, nome: 'RA' }] as any, bancos: [], empresaSelecionada: 'Todas' } as any);
    render(<AprovacaoPagamentos />);
    const tabela = await screen.findByRole('table', { name: 'Pagamentos para aprovação' });
    await waitFor(() => expect(within(tabela).getAllByRole('row')).toHaveLength(3));
    fireEvent.click(within(tabela).getByLabelText('Selecionar todos'));
    fireEvent.click(screen.getByRole('button', { name: 'Aprovar selecionados' }));
    const dlg = await screen.findByRole('alertdialog');
    expect(dlg.textContent).toContain('Aprovar 2 pagamento(s)?');
    expect(dlg.textContent).toMatch(/Total: R\$\s*150,50/);
    fireEvent.click(within(dlg).getByRole('button', { name: 'Aprovar' }));
    await waitFor(() => expect(sb.inseridos).toHaveLength(2));
    expect(sb.inseridos.every(r => r.status === 'aprovado' && r.usuario_id === 'u-adm')).toBe(true);
    // recarregou: os dois estão aprovados (filtro padrão = pendente → lista vazia)
    await waitFor(() => expect(screen.getByText('Nenhum pagamento com estes filtros.')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Status de aprovação'), { target: { value: 'aprovado' } });
    const t2 = screen.getByRole('table', { name: 'Pagamentos para aprovação' });
    await waitFor(() => expect(within(t2).getAllByRole('row')).toHaveLength(3));
    fireEvent.click(within(t2).getAllByRole('row')[1]);
    const det = await screen.findByRole('dialog');
    expect(within(det).getByRole('list', { name: 'Histórico de aprovação' }).textContent).toMatch(/Enviado ao banco por Jhonatan.*Aprovado por Muriell/s);
    fireEvent.click(within(det).getByRole('button', { name: 'Recusar' }));
    const rec = await screen.findByRole('dialog', { name: /Recusar 1 pagamento/ });
    expect((within(rec).getByRole('button', { name: 'Recusar' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(rec).getByLabelText('Motivo da recusa'), { target: { value: 'valor errado' } });
    fireEvent.click(within(rec).getByRole('button', { name: 'Recusar' }));
    await waitFor(() => expect(sb.inseridos).toHaveLength(3));
    expect(sb.inseridos[2]).toMatchObject({ status: 'recusado', motivo: 'valor errado' });
  });

  it('useCanAprovar: admin e aprovador podem; usuário comum não', async () => {
    for (const [papel, esperado] of [['admin', true], ['aprovador', true], ['user', false]] as const) {
      sb.papel = papel;
      expect(await consultarPodeAprovar()).toBe(esperado);
      const { result, unmount } = renderHook(() => useCanAprovar());
      await waitFor(() => expect(result.current).toBe(esperado));
      unmount();
    }
  });

  it('gravarDecisoes confere de novo o papel no banco: usuário comum não grava nem se a tela disser que pode', async () => {
    const linhas = montarLinhas([mov()], []);
    sb.papel = 'user';
    await expect(gravarDecisoes(linhas, 'aprovado', undefined, true)).rejects.toThrow(SemPermissaoAprovacao);
    await expect(gravarDecisoes(linhas, 'aprovado', undefined, false)).rejects.toThrow(SemPermissaoAprovacao);
    expect(sb.inseridos).toEqual([]);
    sb.papel = 'aprovador';
    expect(await gravarDecisoes(linhas, 'aprovado', undefined, true)).toBe(1);
    expect(sb.inseridos[0]).toMatchObject({ status: 'aprovado', usuario_id: 'u-adm' });
  });

  it('aprovador vê seleção e botões e aprova pela tela', async () => {
    sb.papel = 'aprovador';
    sb.movimentos = [mov({ valor: 80 })];
    useStore.setState({ mesAno: '2026-11', empresas: [], bancos: [], empresaSelecionada: 'Todas' } as any);
    render(<AprovacaoPagamentos />);
    const tabela = await screen.findByRole('table', { name: 'Pagamentos para aprovação' });
    await waitFor(() => expect(within(tabela).getByLabelText('Selecionar todos')).toBeTruthy());
    expect(screen.queryByText(/Somente o administrador ou o aprovador/)).toBeNull();
    fireEvent.click(within(tabela).getAllByRole('row')[1]);
    const det = await screen.findByRole('dialog');
    expect(within(det).getByRole('button', { name: 'Recusar' })).toBeTruthy();
    fireEvent.click(within(det).getByRole('button', { name: 'Aprovar' }));
    await waitFor(() => expect(sb.inseridos).toHaveLength(1));
    expect(sb.inseridos[0]).toMatchObject({ status: 'aprovado', usuario_id: 'u-adm' });
  });

  it('usuário comum só visualiza (sem seleção nem botões de aprovação)', async () => {
    sb.papel = 'user';
    sb.movimentos = [mov()];
    useStore.setState({ mesAno: '2026-11', empresas: [], bancos: [], empresaSelecionada: 'Todas' } as any);
    render(<AprovacaoPagamentos />);
    const tabela = await screen.findByRole('table', { name: 'Pagamentos para aprovação' });
    await waitFor(() => expect(within(tabela).getAllByRole('row')).toHaveLength(2));
    expect(within(tabela).queryByLabelText('Selecionar todos')).toBeNull();
    fireEvent.click(within(tabela).getAllByRole('row')[1]);
    const det = await screen.findByRole('dialog');
    expect(within(det).queryByRole('button', { name: 'Aprovar' })).toBeNull();
    expect(within(det).queryByRole('button', { name: 'Recusar' })).toBeNull();
    expect(screen.getByText(/Somente o administrador ou o aprovador aprova ou recusa/)).toBeTruthy();
  });
});

describe('exportação e menu', () => {
  it('XLSX com os totais no final (lido de volta pelo leitor do app)', async () => {
    const a = mov({ valor: 100 }); const b = mov({ valor: 50 });
    const dados = linhasExportacao(montarLinhas([a, b], [evento(a, 'aprovado')]));
    expect(dados.at(-1)).toContain('Total geral');
    const bytes = gerarXlsx(dados, 'Aprovação');
    const abas = await lerXlsx({ name: 'x.xlsx', arrayBuffer: async () => bytes.buffer } as any);
    expect(abas[0].linhas).toHaveLength(2 + 4);
    expect(abas[0].linhas.at(-1)!['Valor']).toBe(150);
    expect(String(abas[0].linhas.at(-1)!['Vencimento'])).toBe('Total geral');
  });

  it('menu: "Aprovação de pagamentos" no grupo Operar', () => {
    expect(menuEmGrupos([...MENU_PADRAO]).find(g => g.grupo === 'Operar')!.itens.map(i => i.id)).toContain('aprovacao-pagamentos');
  });
});
