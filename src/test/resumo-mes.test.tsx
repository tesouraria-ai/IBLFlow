// O resumo do mês (servidor ou cálculo local) precisa dar EXATAMENTE os mesmos números das telas calculadas com os
// lançamentos: Calendário (dias, status, transferências), Comparativo (competência) e calendário em lista.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act } from '@testing-library/react';
import { calcularCalendario, filtroConta } from '@/lib/calendar-utils';
import { calcularComparativo, resumoPorCompetencia } from '@/lib/comparativo';
import { calendarioDoResumo, comparativoDeResumos, diasDoResumo, resumirMes, resumoDoSql, type ResumoMes } from '@/lib/resumo-mes';
import { dataDeReferencia } from '@/lib/calendar-utils';
import { competenciaDe } from '@/lib/utils';
import type { Movimento } from '@/lib/types';

const mem = vi.hoisted(() => ({ atual: null as any, rpc: null as null | ((nome: string, args: any) => any) }));
vi.mock('@/integrations/supabase/client', async () => {
  const { criarSupabaseMemoria } = await import('./supabase-memoria');
  mem.atual = criarSupabaseMemoria({ maxLinhas: 1000, rpc: (n, a) => (mem.rpc ? mem.rpc(n, a) : { data: null, error: { code: 'PGRST202' } }) });
  return { supabase: new Proxy({}, { get: (_t, k) => mem.atual.supabase[k] }) };
});
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
import { buscarMovimentosDoDia, useStore } from '@/lib/store';

const CONTAS = ['AÇAILÂNDIA / 21754-9', 'BALSAS / 12345-6', 'Dinheiro', 'IMPERATRIZ / 55555-1'];
const EMPRESAS = ['RA', 'RA', 'IBL NET', ''];
const CLASSES = ['RECEITAS', 'REPASSES ( C )', 'REPASSES ( D )', 'CUSTOS TRABALHISTAS', 'DESPESAS FINANCEIRAS', ''];
function gerar(n: number): Movimento[] {
  let x = 42;
  const r = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
  const out: Movimento[] = [];
  for (let i = 0; i < n; i++) {
    const c = Math.floor(r() * CONTAS.length);
    const mesPag = ['2025-12', '2026-01', '2026-01', '2026-01', '2026-02'][Math.floor(r() * 5)];
    const dia = String(1 + Math.floor(r() * 28)).padStart(2, '0');
    const pag = r() < 0.1 ? '' : `${mesPag}-${dia}`;
    const lanc = `2026-01-${String(1 + Math.floor(r() * 28)).padStart(2, '0')}`;
    const comp = r() < 0.15 ? '' : r() < 0.3 ? '2025-12' : '2026-01';
    const cl = CLASSES[Math.floor(r() * CLASSES.length)];
    const valor = [10, 25.5, 100, 0.01, -0.01, 333.33][Math.floor(r() * 6)];
    out.push({ id: `m${String(i).padStart(5, '0')}`, banco: CONTAS[c], empresaNome: EMPRESAS[c], filial: `Filial - ${['Açailândia', 'Balsas', 'Timon'][i % 3]}`,
      dataPagamento: pag, dataVencimento: `2026-01-${dia}`, dataLancamento: lanc, competencia: comp, classificacao: cl, planoContas: `Plano ${i % 4}`,
      valor, status: (['pendente', 'conciliado', 'divergente', 'pendente'] as const)[i % 4], origem: i % 9 === 0 ? 'extrato' : 'manual',
      item: '', formaPagamento: '', centroCusto: '' } as Movimento);
  }
  // Pares de transferência entre contas (mesmo dia e valor).
  for (let i = 0; i < 20; i++) {
    const data = `2026-01-${String(3 + i).padStart(2, '0')}`;
    const base = { dataPagamento: data, dataVencimento: data, dataLancamento: data, competencia: '2026-01', planoContas: 'Transferência', status: 'pendente' as const, item: '', formaPagamento: '', centroCusto: '', filial: 'Filial - Açailândia' };
    out.push({ ...base, id: `t${i}d`, banco: CONTAS[0], empresaNome: 'RA', classificacao: 'REPASSES ( D )', valor: 1000 + i } as Movimento);
    out.push({ ...base, id: `t${i}c`, banco: CONTAS[1], empresaNome: 'RA', classificacao: 'REPASSES ( C )', valor: 1000 + i } as Movimento);
  }
  return out;
}
const movs = gerar(3000);
const FILTROS: [string, (m: Movimento) => boolean, boolean][] = [
  ['todas as contas, todas as empresas', filtroConta(undefined, 'Todas', 'Todas'), true],
  ['todas as contas da RA', filtroConta(undefined, 'Todas', 'RA'), true],
  ['uma conta', filtroConta(CONTAS[0], 'Todas', 'RA'), false],
  ['conta + filial', filtroConta(CONTAS[1], 'Filial - Balsas', 'Todas'), false],
];

describe('resumo do mês = cálculo com os lançamentos', () => {
  for (const referencia of ['pagamento', 'lancamento'] as const) {
    for (const [nome, filtro, separar] of FILTROS) {
      it(`Calendário (${referencia}, ${nome})`, () => {
        const doMes = movs.filter(m => dataDeReferencia(m, referencia).startsWith('2026-01'));
        const esperado = calcularCalendario(doMes, 2026, 1, 500, undefined, 'Todas', 'Todas', referencia, separar).map(d => d);
        // calcularCalendario recebe o filtro por parâmetros; aplicamos o mesmo filtro antes para comparar.
        const esperadoFiltrado = calcularCalendario(doMes.filter(filtro), 2026, 1, 500, undefined, 'Todas', 'Todas', referencia, separar);
        const obtido = calendarioDoResumo(resumirMes(movs, '2026-01', referencia, referencia), 2026, 1, { filtro, saldoAbertura: 500, separarTransferencias: separar });
        expect(obtido).toEqual(esperadoFiltrado);
        expect(esperado.length).toBe(31);
      });
    }
  }

  for (const [nome, filtro, separar] of FILTROS) {
    it(`Comparativo por competência (${nome})`, () => {
      const resumos = ['2025-11', '2025-12', '2026-01'].map(m => resumirMes(movs, m, 'competencia', 'pagamento'));
      for (const tipo of ['receitas', 'despesas'] as const) {
        const obtido = comparativoDeResumos(resumos, ['2025-11', '2025-12', '2026-01'], tipo, { filtro, separarTransferencias: separar });
        // Regra: as transferências se formam dentro da MESMA competência (os dois lados do repasse).
        ['2025-11', '2025-12', '2026-01'].forEach((mes, i) => {
          const esperado = calcularComparativo(movs.filter(m => competenciaDe(m) === mes), { mesReferencia: mes, tipo, filtro, separarTransferencias: separar, mesPor: 'competencia' });
          expect(obtido.totais[i]).toBe(esperado.totais[2]);
          expect(obtido.transferenciasForaDoTotal[i]).toBe(esperado.transferenciasForaDoTotal[2]);
          expect(obtido.quantidades[i]).toBe(esperado.quantidades[2]);
          expect(new Map(obtido.linhas.filter(l => Math.abs(l.valores[i]) >= 0.005).map(l => [l.grupo, l.valores[i]])))
            .toEqual(new Map(esperado.linhas.filter(l => Math.abs(l.valores[2]) >= 0.005).map(l => [l.grupo, l.valores[2]])));
        });
      }
    });

    it(`calendário em lista da competência (${nome})`, () => {
      for (const referencia of ['pagamento', 'lancamento'] as const) {
        const esperado = resumoPorCompetencia(movs, { competencia: '2026-01', referencia, filtro, separarTransferencias: separar });
        const obtido = diasDoResumo(resumirMes(movs, '2026-01', 'competencia', referencia), { filtro, separarTransferencias: separar });
        expect(obtido.map(d => [d.data, d.entradas, d.saidas, d.transferencias, d.acumulado])).toEqual(esperado.dias.map(d => [d.data, d.entradas, d.saidas, d.transferencias, d.acumulado]));
      }
    });
  }

  it('o resumo é pequeno: algumas centenas de linhas para milhares de lançamentos', () => {
    const r = resumirMes(movs, '2026-01', 'pagamento', 'pagamento');
    expect(r.dias.length + r.classes.length + r.candidatos.length + r.abertas.length).toBeLessThan(movs.length / 2);
  });

  it('JSON da função SQL vira o mesmo resumo', () => {
    const r = resumirMes(movs, '2026-01', 'competencia', 'pagamento');
    const snake = {
      dias: r.dias.map(d => ({ banco: d.banco, empresa_nome: d.empresaNome, filial: d.filial, dia: d.dia, receitas: d.receitas, despesas: d.despesas, qtd: d.qtd, conciliados: d.conciliados, divergentes: d.divergentes, pendentes: d.pendentes, outro_mes: d.outroMes,
        receitas_abertas: d.receitasAbertas, despesas_abertas: d.despesasAbertas, qtd_abertos: d.qtdAbertos, conciliados_abertos: d.conciliadosAbertos })), // função nova (20261118090000); conciliados_abertos é opcional
      classes: r.classes.map(c => ({ banco: c.banco, empresa_nome: c.empresaNome, filial: c.filial, receita: c.receita, classificacao: c.classificacao, plano: c.plano, total: c.total, qtd: c.qtd, outro_mes: c.outroMes })),
      candidatos: r.candidatos.map(c => ({ id: c.id, banco: c.banco, empresa_nome: c.empresaNome, filial: c.filial, dia: c.dia, sentido: c.sentido, valor: c.valor, classificacao: c.classificacao, plano: c.plano, pago: c.pago })),
      abertas: r.abertas.map(a => ({ banco: a.banco, empresa_nome: a.empresaNome, filial: a.filial, vencimento: a.vencimento, total: a.total, qtd: a.qtd })),
    };
    expect(resumoDoSql(snake, '2026-01', 'competencia', 'pagamento')).toEqual(r);
  });
});

describe('consultas ao trocar de mês', () => {
  beforeEach(() => {
    mem.atual.tabelas.movimentos = movs.map(m => ({ id: m.id, dados: m }));
    mem.atual.consultas.length = 0;
    mem.rpc = null;
    useStore.getState().limparCachePeriodos();
  });

  it('sem a função do banco: lê só as colunas mínimas, lotes grandes e páginas em paralelo (servidor limitado a 1.000)', async () => {
    mem.atual.tabelas.movimentos = gerar(4500).map(m => ({ id: m.id, dados: { ...m, dataPagamento: '2026-01-10' } }));
    await act(async () => { await useStore.getState().carregarResumo('pagamento', 'pagamento', '2026-01'); });
    const lidas = mem.atual.consultas.filter((c: any) => c.tabela === 'movimentos' && c.filtros[0] === 'dados->>dataPagamento>=2026-01-01');
    expect(lidas.map((c: any) => [c.de, c.ate])).toEqual([[0, 4999], [1000, 1999], [2000, 2999], [3000, 3999], [4000, 4999]]);
    expect(lidas.every((c: any) => !c.colunas.includes(' dados,') && c.colunas.includes('banco:dados->>banco'))).toBe(true);
    const r = useStore.getState().resumos['resumo:pagamento:pagamento:2026-01'].resumo!;
    expect(r.dias.reduce((t, d) => t + d.qtd, 0)).toBe(4540);
  });

  it('com a função do banco: uma chamada por mês; voltar a um mês em cache não consulta; no máximo 3 meses', async () => {
    mem.rpc = (_n, a) => ({ data: { dias: [{ banco: 'X', empresa_nome: 'RA', filial: '', dia: `${a._mes}-05`, receitas: 1, despesas: 0, qtd: 1, conciliados: 0, divergentes: 0, pendentes: 1, outro_mes: 0 }], classes: [], candidatos: [], abertas: [] }, error: null });
    const ir = async (mes: string) => act(async () => { await useStore.getState().carregarResumo('pagamento', 'pagamento', mes); });
    await ir('2026-01'); await ir('2026-02'); await ir('2026-01'); await ir('2026-03'); await ir('2026-04');
    const chamadas = mem.atual.consultas.filter((c: any) => c.tabela === 'rpc:resumo_mes_movimentos').map((c: any) => JSON.parse(c.filtros[0])._mes);
    expect(chamadas).toEqual(['2026-01', '2026-02', '2026-03', '2026-04']);
    expect(mem.atual.consultas.filter((c: any) => c.tabela === 'movimentos')).toEqual([]); // nenhum lançamento baixado
    expect(Object.keys(useStore.getState().resumos).filter(k => useStore.getState().resumos[k].status === 'ok')).toHaveLength(3);
  });

  it('lista do dia: só o dia, com filtro no servidor', async () => {
    const dia = await buscarMovimentosDoDia('2026-01-10', 'pagamento');
    expect(dia.length).toBeGreaterThan(0);
    expect(dia.every(m => dataDeReferencia(m, 'pagamento') === '2026-01-10')).toBe(true);
    expect(dia.length).toBe(movs.filter(m => dataDeReferencia(m, 'pagamento') === '2026-01-10').length);
    const lidas = mem.atual.consultas.filter((c: any) => c.tabela === 'movimentos');
    expect(lidas.every((c: any) => c.filtros.some((f: string) => f.includes('2026-01-10')))).toBe(true);
  });
});

export type { ResumoMes };
