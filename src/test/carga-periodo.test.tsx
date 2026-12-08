import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, cleanup, act, waitFor } from '@testing-library/react';

const mem = vi.hoisted(() => ({ atual: null as unknown as ReturnType<typeof import('./supabase-memoria').criarSupabaseMemoria> }));
vi.mock('@/integrations/supabase/client', async () => {
  const { criarSupabaseMemoria: criar } = await import('./supabase-memoria');
  mem.atual = criar();
  return { supabase: new Proxy({}, { get: (_t, k) => (mem.atual.supabase as any)[k] }) };
});
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));

import { useStore } from '@/lib/store';
import { useMovimentosDoPeriodo } from '@/hooks/use-periodo';
import { agregar, agregadoDaLinhaSql, juntarAgregados, saldoAntesDe, saldoConciliadoDaConta } from '@/lib/periodo';
import { filtroConta, limitesDoMes, resumoDiario } from '@/lib/calendar-utils';
import { saldoAtualCalculado } from '@/lib/utils';
import type { Movimento } from '@/lib/types';

const CONTA = 'AÇAILÂNDIA / 21754-9';
let n = 0;
function mov(data: string, valor: number, extra: Partial<Movimento> = {}): Movimento {
  n++;
  return { id: `m${String(n).padStart(5, '0')}`, dataLancamento: data, dataVencimento: data, dataPagamento: data, competencia: data.slice(0, 7),
    classificacao: valor >= 0 ? 'RECEITAS' : 'CUSTOS TRABALHISTAS', valor: Math.abs(valor), banco: CONTA, empresaNome: 'RA', filial: 'Filial - Açailândia',
    item: '', planoContas: '', formaPagamento: '', centroCusto: '', status: 'pendente', ...extra } as Movimento;
}
function gravarNoBanco(movs: Movimento[]) { mem.atual.tabelas.movimentos = movs.map(m => ({ id: m.id, dados: m })); }
const consultasDeMovimentos = () => mem.atual.consultas.filter(c => c.tabela === 'movimentos');

let historico: Movimento[] = [];
beforeEach(() => {
  cleanup();
  n = 0;
  historico = [
    mov('2026-01-05', 1000), mov('2026-01-20', -300), mov('2026-02-03', 500), mov('2026-02-10', -50, { status: 'conciliado' }),
    mov('2026-03-02', 200), mov('2026-03-15', -80), mov('2026-04-01', 10),
    // pago em março, competência fevereiro
    mov('2026-03-05', 70, { competencia: '2026-02' }),
    // sem data de pagamento: entra pelo vencimento
    mov('2026-03-09', -40, { dataPagamento: '' }),
    // sem classificação: não conta no saldo do calendário
    mov('2026-02-15', 999, { classificacao: '' }),
  ];
  gravarNoBanco(historico);
  mem.atual.tabelas.bancos = [{ id: '13', dados: { nome: CONTA, empresaNome: 'RA', saldoInicial: 100 } }];
  mem.atual.tabelas.catalogos = [];
  mem.atual.consultas.length = 0;
  useStore.getState().limparCachePeriodos();
  useStore.setState({ mesAno: '2026-03', modoCompetencia: false, dataReferencia: 'pagamento', loaded: false } as any);
});

describe('carga por período', () => {
  it('ao abrir não baixa lançamentos; a lista do mês vem com filtro no servidor, em lotes de 5.000', async () => {
    await act(async () => { await useStore.getState().loadSeedData(); });
    expect(consultasDeMovimentos().filter(c => !c.cabeca && c.colunas === 'id, dados')).toEqual([]);
    await act(async () => { await useStore.getState().carregarPeriodo('pagamento', '2026-03'); });
    const s = useStore.getState();
    expect(s.movimentos.map(m => m.dataVencimento).sort()).toEqual(['2026-03-02', '2026-03-05', '2026-03-09', '2026-03-15']);
    const lidas = consultasDeMovimentos().filter(c => !c.cabeca && c.colunas === 'id, dados');
    expect(lidas.length).toBeGreaterThan(0);
    // Toda leitura completa de lançamentos tem filtro (mês, ou campo vazio/nulo para a regra de data seguinte).
    expect(lidas.every(c => c.filtros.length > 0)).toBe(true);
    expect(lidas[0].filtros).toEqual(['dados->>dataPagamento>=2026-03-01', 'dados->>dataPagamento<2026-04-01']);
    expect(lidas.every(c => c.ate - c.de + 1 === 5000)).toBe(true);
  });

  it('trocar de mês busca só o mês novo; voltar não refaz a consulta; guarda no máximo 3 meses', async () => {
    await act(async () => { await useStore.getState().loadSeedData(); });
    await act(async () => { await useStore.getState().carregarPeriodo('pagamento', '2026-03'); });
    await act(async () => { await useStore.getState().aguardarSaldosAnteriores(); });
    const lerMes = (mes: string) => consultasDeMovimentos().filter(c => c.filtros[0] === `dados->>dataPagamento>=${mes}-01`).length;
    await act(async () => { useStore.getState().setMesAno('2026-02'); await useStore.getState().carregarPeriodo('pagamento', '2026-02'); });
    expect(useStore.getState().movimentos.map(m => m.dataPagamento).sort()).toEqual(['2026-02-03', '2026-02-10', '2026-02-15']);
    expect(lerMes('2026-02')).toBe(1);
    await act(async () => { useStore.getState().setMesAno('2026-03'); await useStore.getState().carregarPeriodo('pagamento', '2026-03'); });
    expect(lerMes('2026-03')).toBe(1); // já estava em memória
    await act(async () => { useStore.getState().setMesAno('2026-01'); await useStore.getState().carregarPeriodo('pagamento', '2026-01'); });
    await act(async () => { useStore.getState().setMesAno('2026-04'); await useStore.getState().carregarPeriodo('pagamento', '2026-04'); });
    const chaves = Object.keys(useStore.getState().periodos).sort();
    expect(chaves).toHaveLength(3);
    expect(chaves).toEqual(['pagamento:2026-01', 'pagamento:2026-03', 'pagamento:2026-04']); // o mais antigo em uso (fev) saiu
  });

  it('visão Competência busca pelo campo competência', async () => {
    useStore.setState({ modoCompetencia: true } as any);
    await act(async () => { await useStore.getState().loadSeedData(); });
    await act(async () => { await useStore.getState().carregarPeriodo('competencia', '2026-03'); });
    expect(consultasDeMovimentos().some(c => c.filtros[0] === 'dados->>competencia=2026-03')).toBe(true);
    expect(useStore.getState().movimentos.every(m => m.competencia === '2026-03')).toBe(true);
    expect(useStore.getState().movimentos.some(m => m.dataPagamento === '2026-03-05')).toBe(false); // competência fevereiro
  });

  it('trocar de aba (montar a tela de novo) não refaz a consulta se o período não mudou', async () => {
    await act(async () => { await useStore.getState().loadSeedData(); });
    function Tela() { const { movimentos } = useMovimentosDoPeriodo('pagamento', ['2026-03']); return <p>{movimentos.length}</p>; }
    const r0 = render(<Tela />); await waitFor(() => expect(r0.container.textContent).toBe('4')); cleanup();
    const antes = consultasDeMovimentos().length;
    for (let i = 0; i < 3; i++) { const r = render(<Tela />); await waitFor(() => expect(r.container.textContent).toBe('4')); cleanup(); }
    expect(consultasDeMovimentos().length).toBe(antes);
  });

  it('meses em uso por uma tela aberta não saem do cache', async () => {
    await act(async () => { await useStore.getState().loadSeedData(); });
    function Tela() { const { movimentos } = useMovimentosDoPeriodo('pagamento', ['2026-01', '2026-02']); return <p>{movimentos.length}</p>; }
    await act(async () => { await useStore.getState().carregarPeriodo('pagamento', '2026-03'); });
    const r = render(<Tela />);
    await waitFor(() => expect(r.container.textContent).toBe('5'));
    await act(async () => { await useStore.getState().carregarPeriodo('pagamento', '2026-04'); });
    await act(async () => { await useStore.getState().carregarPeriodo('pagamento', '2025-12'); });
    const chaves = Object.keys(useStore.getState().periodos);
    expect(chaves).toEqual(expect.arrayContaining(['pagamento:2026-01', 'pagamento:2026-02', 'pagamento:2026-03']));
  });
});

describe('saldos anteriores sem o histórico (agregados)', () => {
  const filtro = filtroConta(CONTA, 'Todas', 'RA');

  it('saldo de abertura e acumulado do mês iguais ao cálculo com o histórico inteiro', () => {
    const { dataInicial, dataFinal } = limitesDoMes(2026, 3);
    for (const referencia of ['pagamento', 'lancamento'] as const) {
      const completo = resumoDiario(historico, { dataInicial, dataFinal, saldoInicial: 100, referencia, filtro });
      const doMes = historico.filter(m => (referencia === 'pagamento' ? (m.dataPagamento || m.dataVencimento) : m.dataLancamento).startsWith('2026-03'));
      const anterior = saldoAntesDe(agregar(historico), dataInicial, referencia, filtro);
      const porPeriodo = resumoDiario(doMes, { dataInicial, dataFinal, saldoInicial: 100 + anterior, referencia, filtro });
      expect(porPeriodo.saldoAbertura).toBe(completo.saldoAbertura);
      expect(porPeriodo.dias.map(d => d.acumulado)).toEqual(completo.dias.map(d => d.acumulado));
    }
    expect(saldoAntesDe(agregar(historico), '2026-03-01', 'pagamento', filtro)).toBe(1150); // 1000 − 300 + 500 − 50 (o sem classificação não conta)
  });

  it('saldo conciliado igual ao saldoAtualCalculado', () => {
    const conta = { nome: CONTA, saldoInicial: 100 };
    expect(saldoConciliadoDaConta(conta, agregar(historico))).toEqual(saldoAtualCalculado(conta, historico));
  });

  it('linhas da função SQL (snake_case) viram os mesmos agregados', () => {
    const js = agregar(historico);
    const sql = js.map(a => ({ banco: a.banco, empresa_nome: a.empresaNome, filial: a.filial, data_pagamento: a.dataPagamento, data_lancamento: a.dataLancamento,
      conciliado: a.conciliado, conta_no_saldo: a.contaNoSaldo, pago: a.pago, valor: String(a.valor), valor_saldo: String(a.valorSaldo), quantidade: a.quantidade }));
    expect(sql.map(agregadoDaLinhaSql)).toEqual(js);
  });

  it('juntar agregados de partes = agregar tudo de uma vez; somar e subtrair a mesma linha zera', () => {
    const tudo = agregar(historico);
    const partes = juntarAgregados(agregar(historico.slice(0, 4)), agregar(historico.slice(4)));
    const ordenar = (l: typeof tudo) => [...l].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    expect(ordenar(partes)).toEqual(ordenar(tudo));
    expect(juntarAgregados(agregar([historico[0]]), agregar([historico[0]], -1))).toEqual([]);
  });

  it('tenta a função do banco (uma chamada) e, se ela ainda não existir, lê só as colunas necessárias', async () => {
    await act(async () => { await useStore.getState().loadSeedData(); });
    await act(async () => { await useStore.getState().aguardarSaldosAnteriores(); });
    expect(mem.atual.consultas.some(c => c.tabela === 'rpc:resumo_saldos_movimentos')).toBe(true);
    const leiturasResumo = consultasDeMovimentos().filter(c => c.colunas.includes('banco:dados->>banco'));
    expect(leiturasResumo.length).toBeGreaterThan(0);
    expect(leiturasResumo.every(c => !c.colunas.includes(' dados,') && !c.colunas.endsWith(' dados'))).toBe(true);
    expect(saldoAntesDe(useStore.getState().agregados, '2026-03-01', 'pagamento', filtro)).toBe(1150);
  });
});

describe('importação e edição atualizam só o período (sem recarregar o histórico)', () => {
  it('lote gravado entra no mês em memória e no saldo anterior; nenhuma releitura de lançamentos', async () => {
    await act(async () => { await useStore.getState().loadSeedData(); });
    await act(async () => { await useStore.getState().carregarPeriodo('pagamento', '2026-03'); });
    await act(async () => { await useStore.getState().aguardarSaldosAnteriores(); });
    const leiturasAntes = consultasDeMovimentos().length;
    const fromOriginal = mem.atual.supabase.from;
    (mem.atual.supabase as any).from = (t: string) => t === 'movimentos' ? { upsert: async () => ({ error: null }), update: () => ({ eq: () => ({ then: () => {} }) }) } : fromOriginal(t);
    const novos = [mov('2026-03-20', 500), mov('2026-02-25', -100), mov('2026-07-01', 1)];
    await act(async () => { await useStore.getState().gravarMovimentosLote(novos); });
    const s = useStore.getState();
    expect(s.movimentos.map(m => m.id)).toContain(novos[0].id); // março (em memória)
    expect(s.movimentos.map(m => m.id)).not.toContain(novos[1].id); // fevereiro não é o mês exibido
    expect(saldoAntesDe(s.agregados, '2026-03-01', 'pagamento', filtroConta(CONTA, 'Todas', 'RA'))).toBe(1050); // 1150 − 100
    // Edição que muda o lançamento de mês: sai de março e corrige o saldo anterior.
    act(() => { useStore.getState().updateMovimento(novos[0].id, { dataPagamento: '2026-02-28' }); });
    expect(useStore.getState().movimentos.map(m => m.id)).not.toContain(novos[0].id);
    expect(saldoAntesDe(useStore.getState().agregados, '2026-03-01', 'pagamento', filtroConta(CONTA, 'Todas', 'RA'))).toBe(1550);
    expect(consultasDeMovimentos().length).toBe(leiturasAntes);
    (mem.atual.supabase as any).from = fromOriginal;
  });
});
