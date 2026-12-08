// Comparativo × Visão Geral: Receitas e Despesas iguais para a mesma competência e filtro; e a Visão Geral sem
// nenhuma mudança de valor depois da troca para a regra compartilhada (resumosDosTotais / totaisDoResumo).
// Dados sintéticos (sem dados reais), com todos os casos da regra: retiradas, repasses com e sem par, transferências
// entre filiais, aporte, depósitos (com e sem BOLETO, abatendo o Retorno), outras receitas, em aberto e cancelada.
import { describe, expect, it, vi } from 'vitest';
import {
  classesDoResumo, comparativoDeResumos, foraDosTotais, resumirMes, resumoSemReceitasFora, resumoSemTransferencias, resumoSoPagos,
  resumosDosTotais, separarRetiradas, temPagamento, totaisDoResumo, type CargasDoMes, type ResumoMes,
} from '@/lib/resumo-mes';
import { ehPlanoForaDasReceitas, ehRetorno } from '@/lib/abatimento-retorno';
import { ehPlanoAporte, ehTransferenciaDoGrupo } from '@/lib/transferencias-grupo';
import { movimentoPertenceEmpresa } from '@/lib/utils';
import { filtroConta } from '@/lib/calendar-utils';
import type { Movimento } from '@/lib/types';

const MESES = ['2026-09', '2026-10', '2026-11'] as const;
const EMPRESAS = ['Todas', 'RA', 'IBL NET'];
const CONTAS = { RA: { banco: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia' }, 'IBL NET': { banco: 'IBL / 14455-0', empresaNome: 'IBL NET', filial: 'Filial - Tailândia' } } as const;
let n = 0;
const mov = (mes: string, empresa: keyof typeof CONTAS, classificacao: string, planoContas: string, valor: number, x: Partial<Movimento> & Record<string, any> = {}): Movimento => {
  const dia = `${mes}-${String(5 + (n % 20)).padStart(2, '0')}`; n++;
  return { id: `s${n}`, ...CONTAS[empresa], classificacao, planoContas, valor, competencia: mes, dataLancamento: dia, dataVencimento: dia, dataPagamento: dia, item: '', status: 'pendente', origem: 'manual', ...x } as Movimento;
};
const doMes = (mes: string, f: number): Movimento[] => (['RA', 'IBL NET'] as const).flatMap(e => [
  mov(mes, e, 'RECEITAS', 'Cartão', 1000 * f),
  mov(mes, e, 'RECEITAS', 'Retorno', 800 * f, { dataPagamento: `${mes}-10` }),
  mov(mes, e, 'RECEITAS', 'Depósitos', 150 * f, { item: 'DEP BOLETO 123', dataPagamento: `${mes}-10` }),   // abate o Retorno
  mov(mes, e, 'RECEITAS', 'Depósitos', 90 * f, { item: 'DEP DINHEIRO' }),
  mov(mes, e, 'RECEITAS', 'Outras Receitas', 60 * f),
  mov(mes, e, 'RECEITAS', 'Cartão', 70 * f, { dataPagamento: '' }),                                         // em aberto
  mov(mes, e, 'OUTRAS DESPESAS OPERACIONAIS', 'Energia', 300 * f),
  mov(mes, e, 'OUTRAS DESPESAS OPERACIONAIS', 'Energia', 40 * f, { dataPagamento: '' }),                   // em aberto
  mov(mes, e, 'OUTRAS DESPESAS OPERACIONAIS', 'Água', 25 * f, { situacaoPagamento: 'cancelada' }),         // cancelada
  mov(mes, e, 'RETIRADAS DOS SÓCIOS', 'Retirada Ana Teste', 200 * f),
  mov(mes, e, 'RETIRADAS DOS SÓCIOS', 'Retirada Ana Teste', 55 * f, { dataPagamento: '' }),               // a executar
  mov(mes, e, 'REPASSES ( D )', 'Transferencias bancarias entre filiais', 500 * f, { dataPagamento: `${mes}-12` }),
  mov(mes, e === 'RA' ? 'IBL NET' : 'RA', 'REPASSES ( C )', 'Transferencias bancarias entre filiais', 500 * f, { dataPagamento: `${mes}-12` }),
  mov(mes, e, 'REPASSES ( C )', 'Repasse', 120 * f),                                                        // repasse sem par
  mov(mes, e, 'REPASSES ( C )', 'Aporte', 42 * f),                                                          // aporte (catálogo: REPASSES)
]);
const TODOS: Movimento[] = MESES.flatMap((m, i) => doMes(m, i + 1));

const cargas = (todos: Movimento[]): CargasDoMes => ({
  transferencias: todos.filter(ehTransferenciaDoGrupo), emAberto: todos.filter(m => !temPagamento(m)),
  receitasFora: todos.filter(m => ehPlanoForaDasReceitas(m.planoContas)),
  baseAbatimento: todos.filter(m => ehRetorno(m.planoContas) || (ehPlanoForaDasReceitas(m.planoContas) && /BOLETO/i.test(String(m.item)))),
  retiradas: todos.filter(m => /retirada/i.test(String(m.classificacao))),
});
const bruto = (todos: Movimento[], mes: string, criterio: 'competencia' | 'pagamento'): ResumoMes => ({ ...resumirMes(todos, mes, criterio, 'pagamento'), separaAbertos: true });

/** A Visão Geral ANTES da mudança: cópia literal do encadeamento que visao-geral.tsx fazia. */
function visaoGeralAntiga(r: ResumoMes, c: CargasDoMes, empresa: string) {
  const resumo = resumoSemTransferencias(r, c.transferencias);
  const resumoPago = resumoSemReceitasFora(resumoSoPagos(resumo, c.emAberto), c.receitasFora, c.baseAbatimento);
  const filtro = (m: any) => movimentoPertenceEmpresa(m, empresa);
  const rec = classesDoResumo(resumoPago, 'receitas', { filtro }); const desp = classesDoResumo(resumoPago, 'despesas', { filtro });
  const { despesas, retiradas } = separarRetiradas(desp.porGrupo, desp.total);
  return { receitas: rec.total, despesas, retiradas, resultado: Math.round((rec.total - despesas - retiradas) * 100) / 100 };
}

describe('Visão Geral: nenhum valor muda com a regra compartilhada', () => {
  it('set, out e nov/2026; Todas, RA e IBL NET; competência e caixa: Receitas, Despesas e Retiradas iguais à fórmula anterior; Resultado = Receitas − Despesas − Retiradas', () => {
    const c = cargas(TODOS);
    const lado: string[] = [];
    for (const criterio of ['competencia', 'pagamento'] as const) for (const mes of MESES) for (const empresa of EMPRESAS) {
      const antes = visaoGeralAntiga(bruto(TODOS, mes, criterio), c, empresa);
      const t = totaisDoResumo(resumosDosTotais(bruto(TODOS, mes, criterio), c).resumoPago, (m: any) => movimentoPertenceEmpresa(m, empresa));
      const depois = { receitas: t.receitas, despesas: t.despesas, retiradas: t.retiradas, resultado: t.resultado };
      expect(depois, `${criterio} ${mes} ${empresa}`).toEqual(antes);
      lado.push(`${criterio} ${mes} ${empresa}`);
    }
    expect(lado).toHaveLength(18);
  });
});

describe('Comparativo = Visão Geral (mesma competência e filtro)', () => {
  const c = cargas(TODOS);
  const pagos = MESES.map(m => resumosDosTotais(bruto(TODOS, m, 'competencia'), c).resumoPago);
  it.each(EMPRESAS)('empresa %s: Receitas e Despesas dos 3 meses iguais aos cards da Visão Geral', empresa => {
    const filtro = filtroConta(undefined, 'Todas', empresa);
    const rec = comparativoDeResumos(pagos, [...MESES], 'receitas', { filtro, semRetiradas: true });
    const desp = comparativoDeResumos(pagos, [...MESES], 'despesas', { filtro, semRetiradas: true });
    MESES.forEach((mes, i) => {
      const vg = totaisDoResumo(pagos[i], (m: any) => movimentoPertenceEmpresa(m, empresa));
      expect([rec.totais[i], desp.totais[i]], mes).toEqual([vg.receitas, vg.despesas]);
    });
    // nenhuma linha de retirada, repasse, transferência, aporte, depósitos ou outras receitas
    const grupos = [...rec.linhas, ...desp.linhas].map(l => l.grupo.toUpperCase());
    for (const fora of ['RETIRADA', 'REPASSES', 'TRANSFERENCIAS', 'APORTE', 'DEPÓSITOS', 'OUTRAS RECEITAS']) expect(grupos.some(g => g.includes(fora)), fora).toBe(false);
  });
  it('com uma conta escolhida, a mesma regra (repasses e transferências também saem)', () => {
    const filtro = filtroConta(CONTAS.RA.banco, 'Todas', 'RA');
    const desp = comparativoDeResumos(pagos, [...MESES], 'despesas', { filtro, semRetiradas: true });
    expect(desp.totais).toEqual([300, 600, 900]);
    expect(comparativoDeResumos(pagos, [...MESES], 'receitas', { filtro, semRetiradas: true }).totais).toEqual([1000 + 800 - 150, 2 * (1000 + 800 - 150), 3 * (1000 + 800 - 150)]);
  });
  it('fora dos totais (conferência): retiradas, repasses/transferências, depósitos, aporte e outras receitas, só pagos', () => {
    const f = foraDosTotais(bruto(TODOS, '2026-10', 'competencia'), c, filtroConta(undefined, 'Todas', 'Todas'));
    expect(f).toEqual({ retiradas: 800, repasses: { entradas: 2 * (1000 + 240), saidas: 2000 }, aporte: { entradas: 168, saidas: 0 }, depositos: 960, outrasReceitas: 240 });
  });
});

describe('Aporte: plano pelo nome exato', () => {
  it('"Aporte" / "APORTE" / "Apórte" casam; "Aporte de capital" não', () => {
    expect(['Aporte', 'APORTE', ' aporte ', 'Apórte'].every(ehPlanoAporte)).toBe(true);
    expect(ehPlanoAporte('Aporte de capital')).toBe(false);
    expect(ehTransferenciaDoGrupo({ classificacao: 'RECEITAS', planoContas: 'Aporte' })).toBe(true);
    expect(ehTransferenciaDoGrupo({ classificacao: 'RECEITAS', planoContas: 'Aporte de capital' })).toBe(false);
  });
  it('Aporte lançado como RECEITAS sai das receitas da Visão Geral e do Comparativo', () => {
    const aporte = mov('2026-11', 'RA', 'RECEITAS', 'Aporte', 5000);
    const todos = [...TODOS, aporte];
    const pago = resumosDosTotais(bruto(todos, '2026-11', 'competencia'), cargas(todos)).resumoPago;
    const semAporte = resumosDosTotais(bruto(TODOS, '2026-11', 'competencia'), cargas(TODOS)).resumoPago;
    expect(totaisDoResumo(pago).receitas).toBe(totaisDoResumo(semAporte).receitas);
  });
});

// ---------- Tela: totais, nota e "Fora dos totais" ----------
vi.mock('@/integrations/supabase/client', () => {
  const fechados: any = { select: () => fechados, order: () => fechados, then: (ok: any) => Promise.resolve({ data: [], error: null }).then(ok) };
  return { supabase: { from: (t: string) => { if (t === 'meses_fechados') return fechados; throw new Error('não deveria consultar ' + t); }, rpc: async () => ({ data: null, error: { code: 'PGRST202' } }), auth: { getUser: async () => ({ data: { user: null } }) } } };
});
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
import { render, screen } from '@testing-library/react';
import { chaveCargas, chaveResumo, useStore } from '@/lib/store';
import { Comparativo } from '@/components/pages/comparativo';

describe('tela Comparativo', () => {
  it('Totais por competência = Visão Geral; nota com a regra; tabela "Fora dos totais"; resumo e cargas do mesmo cache por mês', () => {
    const c = cargas(TODOS);
    const resumos = Object.fromEntries(MESES.map(m => [chaveResumo('competencia', 'pagamento', m), { status: 'ok', resumo: bruto(TODOS, m, 'competencia') }]));
    const todasCargas = Object.fromEntries(MESES.map(m => [chaveCargas(m), { status: 'ok', cargas: c }]));
    useStore.setState({ mesAno: '2026-11', empresaSelecionada: 'Todas', dataReferencia: 'pagamento', agregados: [], resumos, cargas: todasCargas, empresas: [], bancos: [] } as any);
    render(<Comparativo />);
    for (const [i, mes] of MESES.entries()) {
      const vg = totaisDoResumo(resumosDosTotais(bruto(TODOS, mes, 'competencia'), c).resumoPago);
      const txt = (id: string) => screen.getByTestId(id).textContent!.replace(/\s/g, ' ');
      expect(txt(`total-receitas-${mes}`)).toContain(vg.receitas.toLocaleString('pt-BR', { minimumFractionDigits: 2 }));
      expect(txt(`total-despesas-${mes}`)).toContain(vg.despesas.toLocaleString('pt-BR', { minimumFractionDigits: 2 }));
      expect(i).toBeLessThan(3);
    }
    expect(screen.getByText(/Mesmas receitas e despesas da Visão Geral/)).toBeTruthy();
    expect(screen.queryByText(/sem transferências entre contas · com transferências/)).toBeNull();
    const fora = document.querySelector('[data-fora-dos-totais]')!;
    expect([...fora.querySelectorAll('[data-fora]')].map(tr => tr.getAttribute('data-fora'))).toEqual(['Retiradas dos sócios', 'Repasses / transferências entre filiais', 'Depósitos', 'Aporte', 'Outras receitas']);
    expect(fora.querySelector('[data-fora="Retiradas dos sócios"]')!.textContent).toMatch(/400,00.*800,00.*1\.200,00/);
  });
});
