import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup, waitFor, fireEvent } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

const sb = vi.hoisted(() => ({ tabelas: {} as Record<string, any[]>, upserts: [] as any[], inserts: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u-adm', email: 'adm@x.com', user_metadata: { nome: 'Muriell' } } } }) },
    from: (t: string) => {
      let de = 0; let ate = 999;
      const q: any = {
        select: () => q, order: () => q, ilike: () => q, eq: () => q, in: () => q, gte: () => q, lte: () => q,
        range: (a: number, b: number) => { de = a; ate = b; return q; }, limit: (n: number) => { de = 0; ate = n - 1; return q; }, gt: () => q,
        upsert: async (linhas: any[], opts: any) => { sb.upserts.push({ t, linhas, opts }); return { error: null }; },
        insert: async (linha: any) => { sb.inserts.push({ t, linha }); return { error: null }; },
        update: () => ({ eq: async () => ({ error: null }) }), delete: () => ({ eq: async () => ({ error: null }) }),
        then: (ok: any) => Promise.resolve({ data: (sb.tabelas[t] ?? []).slice(de, ate + 1), error: null }).then(ok),
      };
      return q;
    },
  },
}));
const admin = vi.hoisted(() => ({ valor: false }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => admin.valor, useUserEmail: () => 'x@x.com' }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));

import { quadroDoMes, totaisDoHistorico, type Ficha, type FechamentoFicha, type LancamentoFicha } from '@/lib/fichas';
import { limparCacheRetiradas } from '@/lib/retiradas';
import { useStore } from '@/lib/store';
import { Fichas } from '@/components/pages/fichas';

const FICHAS: Ficha[] = [{ id: 1, nome: 'Leonardo Oliveira', saldoInicial: 1000, ativa: true }, { id: 2, nome: 'Marcia Maria', saldoInicial: 500, ativa: true }];
const lanc = (l: Partial<LancamentoFicha>): LancamentoFicha => ({ id: 1, data: '2026-10-10', competencia: '2026-10', tipo: 'credito', origemId: null, destinoId: 1, valor: 0, descricao: '', ...l });
const retirada = (plano: string, valor: number, pagamento: string, competencia = pagamento.slice(0, 7)): Movimento => ({
  id: `m-${plano}-${valor}-${pagamento}`, classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: plano, valor, dataPagamento: pagamento,
  dataVencimento: pagamento, dataLancamento: pagamento, competencia, empresaNome: 'RA', banco: 'B', filial: '', item: 'retirada', formaPagamento: 'PIX', centroCusto: '', status: 'pendente',
} as Movimento);
// Outubro: Leonardo recebe 300 de crédito, manda 100 à Marcia, retira 250; ajuste +20. Setembro tem crédito que NÃO entra em outubro.
const L = [lanc({ id: 1, destinoId: 1, valor: 300 }), lanc({ id: 2, tipo: 'transferencia', origemId: 1, destinoId: 2, valor: 100 }), lanc({ id: 3, destinoId: 1, valor: 999, competencia: '2026-09' })];
const A = [{ fichaId: 1, competencia: '2026-10', ajuste: 20 }];
const M = [retirada('Retirada Leonardo Oliveira', 250, '2026-10-05'), retirada('Retirada Leonardo Oliveira', 40, '2026-09-05')];
// Saldo inicial gravado para outubro (por competência): os testes de outubro olham só o próprio mês.
const SI = [{ socioId: 1, competencia: '2026-10', valor: 1000 }, { socioId: 2, competencia: '2026-10', valor: 500 }];
const fech = (x: Partial<FechamentoFicha>): FechamentoFicha => ({ socioId: 1, competencia: '2026-10', saldoInicial: 1000, creditos: 200, retirado: 250, disponivel: 1200, ajuste: 20, saldoMes: 970, situacao: 'Ativa', fechadoEm: '2026-11-01T12:00:00Z', fechadoPor: 'u-adm', ...x });

describe('quadro do mês', () => {
  it('disponível = inicial + créditos + recebidas − enviadas; saldo do mês = disponível − retirado + ajuste; só o próprio mês', () => {
    const [leo, marcia] = quadroDoMes(FICHAS, L, A, M, '2026-10', [], SI);
    expect(leo).toMatchObject({ saldoInicial: 1000, creditos: 200, disponivel: 1200, retirado: 250, ajuste: 20, saldoMes: 970, situacao: 'Ativa' });
    expect(leo.saldoMes).toBe(leo.disponivel - leo.retirado + leo.ajuste);
    expect(marcia).toMatchObject({ saldoInicial: 500, creditos: 100, disponivel: 600, retirado: 0, saldoMes: 600 });
    expect(leo.variacao).toBeUndefined();
    // saldo negativo
    expect(quadroDoMes(FICHAS, [], [], [retirada('Retirada Marcia Maria', 800, '2026-10-02')], '2026-10', [], SI)[1]).toMatchObject({ saldoMes: -300, situacao: 'Saldo negativo' });
  });

  it('mês fechado mostra os valores gravados (não recalculados) e a variação quando o atual difere', () => {
    const gravado = fech({ retirado: 100, saldoMes: 1120, disponivel: 1200 }); // gravado antes de uma retirada de 150
    const [leo, marcia] = quadroDoMes(FICHAS, L, A, M, '2026-10', [gravado], SI);
    expect(leo).toMatchObject({ retirado: 100, saldoMes: 1120, variacao: -150 });
    expect(leo.atual.saldoMes).toBe(970);
    // sócio sem fechamento no mês: cálculo atual, sem variação
    expect(marcia.fechamento).toBeUndefined();
    expect(marcia).toMatchObject({ saldoMes: 600 });
    expect(marcia.variacao).toBeUndefined();
    // gravado igual ao atual: sem variação
    expect(quadroDoMes(FICHAS, L, A, M, '2026-10', [fech({})], SI)[0].variacao).toBeUndefined();
  });
});

describe('coluna Créditos e total do histórico', () => {
  it('créditos por sócio = créditos + transferências recebidas − enviadas; disponível = saldo inicial + créditos', () => {
    const L2 = [...L, lanc({ id: 4, tipo: 'transferencia', origemId: 2, destinoId: 1, valor: 30 })];
    const [leo, marcia] = quadroDoMes(FICHAS, L2, A, M, '2026-10', [], SI);
    expect(leo.creditos).toBe(300 + 30 - 100);
    expect(marcia.creditos).toBe(100 - 30);
    expect(leo.disponivel).toBe(leo.saldoInicial + leo.creditos);
    expect(marcia.disponivel).toBe(marcia.saldoInicial + marcia.creditos);
  });

  it('mês fechado mostra o créditos gravado e a variação de créditos', () => {
    const [leo] = quadroDoMes(FICHAS, L, A, M, '2026-10', [fech({ creditos: 150, disponivel: 1150, saldoMes: 920 })], SI);
    expect(leo.creditos).toBe(150);
    expect(leo.atual.creditos).toBe(200);
    expect(leo).toMatchObject({ variacaoCreditos: 50, variacao: 50 });
  });

  it('total do histórico respeita o filtro de sócio e de mês (créditos e débitos separados)', () => {
    const todos = totaisDoHistorico(L, M, FICHAS, {});
    expect(todos).toMatchObject({ exibido: 300 + 100 + 999, quantidade: 3 });
    const leoOut = totaisDoHistorico(L, M, FICHAS, { socioId: 1, mes: '2026-10' });
    expect(leoOut).toMatchObject({ exibido: 400, quantidade: 2, creditos: 300, enviadas: 100, retiradas: 250, debitos: 350 });
    const marciaOut = totaisDoHistorico(L, M, FICHAS, { socioId: 2, mes: '2026-10' });
    expect(marciaOut).toMatchObject({ exibido: 100, creditos: 100, enviadas: 0, retiradas: 0, debitos: 0 });
    const leoSet = totaisDoHistorico(L, M, FICHAS, { socioId: 1, mes: '2026-09' });
    expect(leoSet).toMatchObject({ exibido: 999, creditos: 999, retiradas: 40, debitos: 40 });
  });
});

describe('tela Fichas · fechamento', () => {
  beforeEach(() => {
    cleanup(); sb.upserts = []; sb.inserts = []; admin.valor = false; limparCacheRetiradas();
    sb.tabelas = {
      fichas_socios: FICHAS.map(f => ({ id: f.id, nome: f.nome, saldo_inicial: f.saldoInicial, ativa: true })),
      fichas_lancamentos: L.map(l => ({ id: l.id, data: l.data, competencia: l.competencia, tipo: l.tipo, ficha_origem_id: l.origemId, ficha_destino_id: l.destinoId, valor: l.valor, descricao: '' })),
      fichas_ajustes_mes: [{ ficha_id: 1, competencia: '2026-10', ajuste: 20 }],
      movimentos: M.map((d, i) => ({ id: i + 1, dados: d })),
      fichas_fechamentos: [],
      fichas_saldo_inicial: SI.map(x => ({ socio_id: x.socioId, competencia: x.competencia, valor: x.valor })),
      atividades: [],
    };
    useStore.setState({ mesAno: '2026-10' });
  });

  it('colunas na ordem pedida; usuário não admin vê o quadro mas não o botão Fechar mês', async () => {
    render(<Fichas />);
    const tabela = await screen.findByRole('table', { name: 'Fichas dos sócios' });
    await waitFor(() => expect(within(tabela).getByText('Leonardo Oliveira').closest('tr')!.querySelector('[data-saldo]')!.textContent).toContain('970,00'));
    expect([...tabela.querySelectorAll('thead th')].map(th => th.textContent)).toEqual(['Sócio', 'Saldo inicial', 'Créditos', 'Retirado', 'Saldo disponível', 'Ajuste', 'Saldo do mês', 'Situação', '']); // '' = coluna "Imprimir ficha" / "Baixar Excel"
    expect(screen.queryByRole('button', { name: /Fechar mês|Atualizar fechamento/ })).toBeNull();
    expect(tabela.className).toContain('table-fixed');
    expect(within(tabela).getByText('Leonardo Oliveira').closest('tr')!.querySelector('[data-creditos]')!.textContent).toContain('200,00');
    expect(tabela.querySelector('[data-total-creditos]')!.textContent).toContain('300,00'); // 200 + 100
    // histórico: total geral e com filtros
    const hist = screen.getByRole('table', { name: 'Histórico de lançamentos das fichas' });
    expect(hist.querySelector('[data-total-exibido]')!.textContent).toContain('1.399,00');
    fireEvent.change(screen.getByLabelText('Filtrar por sócio'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Filtrar por mês'), { target: { value: '2026-10' } });
    await waitFor(() => expect(hist.querySelector('[data-total-exibido]')!.textContent).toContain('400,00'));
    expect(hist.querySelector('[data-total-creditos-historico]')!.textContent).toContain('300,00');
    expect(hist.querySelector('[data-total-debitos-historico]')!.textContent).toContain('350,00');
  });

  it('admin fecha o mês: grava uma linha por sócio (créditos = créditos + recebidas − enviadas) e registra quem fechou', async () => {
    admin.valor = true;
    render(<Fichas />);
    await waitFor(() => expect(screen.getByRole('table', { name: 'Fichas dos sócios' }).textContent).toContain('970,00'));
    fireEvent.click(screen.getByRole('button', { name: 'Fechar mês' }));
    await waitFor(() => expect(sb.upserts).toHaveLength(1));
    const { linhas, opts } = sb.upserts[0];
    expect(opts).toEqual({ onConflict: 'socio_id,competencia' });
    expect(linhas.map((l: any) => [l.socio_id, l.competencia, l.saldo_inicial, l.creditos, l.retirado, l.disponivel, l.ajuste, l.saldo_mes, l.situacao, l.fechado_por]))
      .toEqual([[1, '2026-10', 1000, 200, 250, 1200, 20, 970, 'Ativa', 'u-adm'], [2, '2026-10', 500, 100, 0, 600, 0, 600, 'Ativa', 'u-adm']]);
    expect(sb.inserts[0]).toMatchObject({ t: 'atividades', linha: { dados: { origem: 'fichas_fechamento', competencia: '2026-10', usuario: 'Muriell' } } });
  });

  it('mês fechado: "Fechado em … por …", valores gravados, variação e botão "Atualizar fechamento" com confirmação', async () => {
    admin.valor = true;
    sb.tabelas.fichas_fechamentos = [{ socio_id: 1, competencia: '2026-10', saldo_inicial: 1000, creditos: 200, retirado: 100, disponivel: 1200, ajuste: 20, saldo_mes: 1120, situacao: 'Ativa', fechado_em: '2026-11-01T12:00:00Z', fechado_por: 'u-adm' }];
    sb.tabelas.atividades = [{ dados: { origem: 'fichas_fechamento', competencia: '2026-10', usuario: 'Muriell', quando: '2026-11-01T12:00:00Z' } }];
    render(<Fichas />);
    const tabela = await screen.findByRole('table', { name: 'Fichas dos sócios' });
    await waitFor(() => expect(screen.getByText(/Fechado em 01\/11\/2026 por Muriell/)).toBeTruthy());
    const leo = within(tabela).getByText('Leonardo Oliveira').closest('tr')!;
    expect(leo.querySelector('[data-saldo]')!.textContent).toContain('1.120,00');     // gravado
    expect(leo.querySelector('[data-retirado]')!.textContent).toContain('100,00');
    expect(leo.querySelector('[data-creditos]')!.textContent).toContain('200,00');      // créditos gravado
    expect(leo.querySelector('[data-variacao]')!.textContent).toMatch(/-\s*R\$\s*150,00|R\$\s*-\s*150,00/); // atual 970 − gravado 1.120
    const marcia = within(tabela).getByText('Marcia Maria').closest('tr')!;            // sem fechamento: cálculo atual, sem variação
    expect([marcia.querySelector('[data-saldo]')!.textContent, marcia.querySelector('[data-variacao]')!.textContent]).toEqual([expect.stringContaining('600,00'), '—']);
    expect([...tabela.querySelectorAll('thead th')].map(th => th.textContent)).toContain('Variação desde o fechamento');
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar fechamento' }));
    const dlg = await screen.findByRole('alertdialog');
    expect(sb.upserts).toHaveLength(0); // só depois de confirmar
    fireEvent.click(within(dlg).getByRole('button', { name: 'Atualizar fechamento' }));
    await waitFor(() => expect(sb.upserts).toHaveLength(1));
    expect(sb.upserts[0].linhas[0]).toMatchObject({ socio_id: 1, saldo_mes: 970, retirado: 250 }); // grava o cálculo atual
  });
});
