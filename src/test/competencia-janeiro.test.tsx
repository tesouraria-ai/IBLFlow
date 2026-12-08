// Aceitação: Comparativo por COMPETÊNCIA com a planilha de janeiro/2026.
// A planilha simulada tem a mesma distribuição do banco (competência × mês do pagamento × receita/despesa):
//   competência 01/2026 pagas em 01: 6.547 despesas (R$ 11.448.822,34) e 9.473 receitas (R$ 10.825.691,04)
//   competência 01/2026 pagas em 02: 471 despesas (R$ 566.312,55) e 521 receitas (R$ 369.854,02)
//   competência 01/2026 pagas em 03: 10 receitas (R$ 66.286,45)
// mais 30 despesas de competência 12/2025 pagas em janeiro (não entram em janeiro) e 5 despesas com a coluna
// Competencia vazia pagas em janeiro (entram em janeiro pelo mês do pagamento). Formatos variados na coluna Competencia.
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen, fireEvent, within, act } from '@testing-library/react';
import { CAMPOS, converterPlanilha, criarCasadorDeBancos } from '@/lib/importacao-planilha';
import { calcularComparativo, pagoEmOutroMes, resumoPorCompetencia } from '@/lib/comparativo';
import { competenciaDaPlanilha } from '@/lib/importacao';
import { csvRelatorio } from '@/lib/relatorio-csv';
import type { ContaBancaria, Movimento } from '@/lib/types';
import { competenciaDe, ehReceita, valorLancamento } from '@/lib/utils';
import { temPagamento } from '@/lib/resumo-mes';
import { ehTransferenciaDoGrupo } from '@/lib/transferencias-grupo';

const mem = vi.hoisted(() => ({ atual: null as any }));
vi.mock('@/integrations/supabase/client', async () => {
  const { criarSupabaseMemoria } = await import('./supabase-memoria');
  mem.atual = criarSupabaseMemoria();
  return { supabase: new Proxy({}, { get: (_t, k) => mem.atual.supabase[k] }) };
});
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

import { useStore } from '@/lib/store';
import { Comparativo } from '@/components/pages/comparativo';

const BANCOS: ContaBancaria[] = [
  { id: 13, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', saldoInicial: 0 },
  { id: 14, nome: 'BALSAS / 12345-6', empresaNome: 'RA', saldoInicial: 0 },
];
const FORMATOS_JAN: unknown[] = ['2026-01', '01/2026', 46023, 'jan/26']; // 46023 = 01/01/2026 no Excel

type Grupo = { competencia: unknown[] | ''; mesPag: string; receita: boolean; qtd: number; total: number };
const GRUPOS: Grupo[] = [
  { competencia: FORMATOS_JAN, mesPag: '01', receita: false, qtd: 6547, total: 11448822.34 },
  { competencia: FORMATOS_JAN, mesPag: '01', receita: true, qtd: 9473, total: 10825691.04 },
  { competencia: FORMATOS_JAN, mesPag: '02', receita: false, qtd: 471, total: 566312.55 },
  { competencia: FORMATOS_JAN, mesPag: '02', receita: true, qtd: 521, total: 369854.02 },
  { competencia: FORMATOS_JAN, mesPag: '03', receita: true, qtd: 10, total: 66286.45 },
  { competencia: ['12/2025', '2025-12'], mesPag: '01', receita: false, qtd: 30, total: 45678.9 },
  { competencia: '', mesPag: '01', receita: false, qtd: 5, total: 1000 },
];

function planilhaJaneiro() {
  const linhas: Record<string, unknown>[] = [];
  let l = 2;
  for (const g of GRUPOS) {
    const base = Math.floor((g.total / g.qtd) * 100) / 100;
    for (let i = 0; i < g.qtd; i++) {
      const valor = i < g.qtd - 1 ? base : Math.round((g.total - base * (g.qtd - 1)) * 100) / 100;
      const dia = String(2 + (i % 26)).padStart(2, '0');
      const data = `${dia}/${g.mesPag}/2026`;
      // Um par de transferência entre contas do grupo (mesma data e valor): REPASSES ( D ) sai de Açailândia,
      // REPASSES ( C ) entra em Balsas, ambos de competência janeiro.
      const transferencia = g.mesPag === '01' && g.competencia === FORMATOS_JAN && i === 0;
      linhas.push({
        'Data De Vencimento': data, 'Data do Pagamento': data, Item: `item ${l}`, 'Forma de Pagamento': '', Filial: 'Filial - Açailândia', __LINHA: l,
        'Classificação': transferencia ? (g.receita ? 'REPASSES ( C )' : 'REPASSES ( D )') : g.receita ? (i % 3 === 0 ? 'RATEIOS (RECEITAS)' : 'RECEITAS') : 'CUSTOS TRABALHISTAS',
        'Plano de Contas': g.receita ? 'Mensalidades' : 'Salários',
        Banco: transferencia && g.receita ? 'BALSAS / 12345-6' : 'AÇAILÂNDIA / 21754-9',
        Competencia: g.competencia === '' ? '' : g.competencia[i % g.competencia.length],
        Valor: transferencia ? 1000 : valor,
      });
      l++;
    }
  }
  // Os dois lados da transferência têm o mesmo valor; o restante do grupo mantém o total (ajuste na 2ª linha).
  for (const receita of [false, true]) {
    const linhasGrupo = linhas.filter(x => x['Competencia'] !== '' && String(x['Data do Pagamento']).endsWith('/01/2026') && FORMATOS_JAN.includes(x['Competencia']) && (receita ? /RECEITA|\( C \)/.test(String(x['Classificação'])) : !/RECEITA|\( C \)/.test(String(x['Classificação']))));
    const g = GRUPOS[receita ? 1 : 0];
    const base = Math.floor((g.total / g.qtd) * 100) / 100;
    linhasGrupo[1]['Valor'] = Math.round((Number(linhasGrupo[1]['Valor']) + base - 1000) * 100) / 100;
  }
  return [{ nome: 'Janeiro', cabecalhos: Object.values(CAMPOS), linhas }];
}

const cent = (v: number) => Math.round(v * 100) / 100;
const abas = planilhaJaneiro();
const r = converterPlanilha(abas, { lote: 'IMPORT-PLANILHA-JAN', casarBanco: criarCasadorDeBancos(BANCOS) });
const movs: Movimento[] = r.convertidas.map(c => c.movimento);

// Soma "da planilha agrupada por Competencia", calculada direto das linhas (independente do importador).
function somaPlanilha(competencia: string, receita: boolean): number {
  let s = 0;
  for (const x of abas[0].linhas) {
    const comp = competenciaDaPlanilha(x['Competencia']) || `2026-${String(x['Data do Pagamento']).slice(3, 5)}`;
    const ehRec = /RECEITA|REPASSES \( C \)/.test(String(x['Classificação']));
    if (comp === competencia && ehRec === receita) s += Number(x['Valor']);
  }
  return cent(s);
}
const RECEITAS_JAN = 11261831.51; // 10.825.691,04 + 369.854,02 + 66.286,45
const DESPESAS_JAN = 12016134.89; // 11.448.822,34 + 566.312,55 + 1.000,00 (Competencia vazia, paga em janeiro)

describe('competência = coluna Competencia da planilha', () => {
  it('a importação grava a competência da coluna (vazia → mês do pagamento); nada descartado', () => {
    expect(r.descartadas).toEqual([]);
    expect(movs).toHaveLength(17057);
    const porComp = new Map<string, number>();
    for (const m of movs) porComp.set(m.competencia!, (porComp.get(m.competencia!) ?? 0) + 1);
    expect(Object.fromEntries(porComp)).toEqual({ '2026-01': 6547 + 9473 + 471 + 521 + 10 + 5, '2025-12': 30 });
  });

  it('a soma da planilha agrupada por Competencia confere com os números de janeiro', () => {
    expect(somaPlanilha('2026-01', true)).toBe(RECEITAS_JAN);
    expect(somaPlanilha('2026-01', false)).toBe(DESPESAS_JAN);
  });
});

describe('Comparativo por competência (janeiro/2026)', () => {
  const opcoes = { mesReferencia: '2026-01', filtro: () => true, separarTransferencias: false, mesPor: 'competencia' as const };

  it('receitas de competência 01/2026 = soma da planilha por Competencia', () => {
    const c = calcularComparativo(movs, { ...opcoes, tipo: 'receitas' });
    expect(c.totais[2]).toBe(somaPlanilha('2026-01', true));
    expect(c.totais[2]).toBe(RECEITAS_JAN);
    expect(c.pagosEmOutroMes[2]).toBe(521 + 10);
  });

  it('despesas de competência 01/2026 = soma da planilha por Competencia (dezembro pago em janeiro fica fora)', () => {
    const c = calcularComparativo(movs, { ...opcoes, tipo: 'despesas' });
    expect(c.totais[2]).toBe(somaPlanilha('2026-01', false));
    expect(c.totais[2]).toBe(DESPESAS_JAN);
    expect(c.totais[1]).toBe(45678.9); // competência 12/2025
  });

  it('pela data de pagamento os totais seriam outros (a regra de competência importa)', () => {
    const c = calcularComparativo(movs, { ...opcoes, tipo: 'despesas', mesPor: 'data' });
    expect(c.totais[2]).toBe(cent(11448822.34 + 45678.9 + 1000));
  });

  it('"Todas as contas": transferência entre contas fora do total; total + transferências = planilha', () => {
    for (const tipo of ['receitas', 'despesas'] as const) {
      const c = calcularComparativo(movs, { ...opcoes, tipo, separarTransferencias: true });
      expect(c.transferenciasForaDoTotal[2]).toBe(1000);
      expect(cent(c.totais[2] + c.transferenciasForaDoTotal[2])).toBe(tipo === 'receitas' ? RECEITAS_JAN : DESPESAS_JAN);
    }
  });

  it('filtro de conta continua valendo', () => {
    const soBalsas = calcularComparativo(movs, { ...opcoes, tipo: 'receitas', filtro: m => m.banco === 'BALSAS / 12345-6' });
    expect(soBalsas.totais[2]).toBe(1000);
  });

  it('calendário em lista da competência: entradas/saídas = totais; dias de fevereiro e março marcados', () => {
    const res = resumoPorCompetencia(movs, { competencia: '2026-01', referencia: 'pagamento', filtro: () => true, separarTransferencias: false });
    expect(res.entradas).toBe(RECEITAS_JAN);
    expect(res.saidas).toBe(DESPESAS_JAN);
    expect(res.pagosEmOutroMes).toHaveLength(471 + 521 + 10);
    expect(res.pagosEmOutroMes.filter(m => m.dataPagamento!.startsWith('2026-02'))).toHaveLength(992);
    expect(res.dias.filter(d => d.foraDoMes).every(d => d.data >= '2026-02-01')).toBe(true);
    expect(res.dias.find(d => d.data === '2026-02-02')!.pagosEmOutroMes).toBeGreaterThan(0);
    expect(res.dias.at(-1)!.acumulado).toBe(cent(RECEITAS_JAN - DESPESAS_JAN));
    // Pela data de lançamento os dias mudam, os totais não.
    const porLancamento = resumoPorCompetencia(movs, { competencia: '2026-01', referencia: 'lancamento', filtro: () => true, separarTransferencias: false });
    expect([porLancamento.entradas, porLancamento.saidas]).toEqual([RECEITAS_JAN, DESPESAS_JAN]);
  });

  it('CSV do relatório por competência: coluna "Pago em outro mês" e totais por competência', () => {
    const csv = csvRelatorio(movs, true);
    const linhas = csv.split('\n');
    expect(linhas[0]).toContain('Banco;Filial;Valor;Data de Pagamento;Mês do pagamento;Pago em outro mês');
    expect(linhas.filter(l => l.includes('"2026-02";"sim"'))).toHaveLength(992);
    const fmt = (v: number) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    expect(linhas).toContain(['"2026-01"', `"${fmt(RECEITAS_JAN)}"`, `"${fmt(DESPESAS_JAN)}"`, `"${fmt(cent(RECEITAS_JAN - DESPESAS_JAN))}"`, `"${471 + 521 + 10}"`].join(';'));
  });
});

describe('tela do Comparativo (janeiro/2026)', () => {
  beforeAll(() => {
    mem.atual.tabelas.movimentos = movs.map(m => ({ id: m.id, dados: m }));
    useStore.getState().limparCachePeriodos();
    useStore.setState({ bancos: BANCOS, empresas: [{ id: 4, nome: 'RA TELECOM', cnpj: '' }] as any, mesAno: '2026-01', empresaSelecionada: 'Todas', dataReferencia: 'pagamento', agregados: [] } as any);
  });

  it('busca por competência, mostra receitas e despesas da competência e os pagos em fevereiro com a marca', async () => {
    const rr = render(<Comparativo />);
    const fmt = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\s/g, ' ');
    const texto = (el: HTMLElement) => el.textContent!.replace(/\s/g, ' ');
    // Mesma regra da Visão Geral: só pagos, sem REPASSES (com ou sem par: aqui, os RATEIOS (RECEITAS), que a importação
    // grava como REPASSES ( C ), e o par de transferência), sem retiradas, depósitos e outras receitas.
    const pelaRegra = (receita: boolean) => Math.round(movs.filter(m => competenciaDe(m) === '2026-01' && temPagamento(m) && ehReceita(m) === receita && !ehTransferenciaDoGrupo(m))
      .reduce((t, m) => t + valorLancamento(m), 0) * 100) / 100;
    expect(pelaRegra(true)).toBeLessThan(RECEITAS_JAN);
    await vi.waitFor(() => expect(texto(screen.getByTestId('total-receitas-2026-01'))).toContain(fmt(pelaRegra(true))), { timeout: 10000 });
    expect(texto(screen.getByTestId('total-despesas-2026-01'))).toContain(fmt(pelaRegra(false)));
    expect(mem.atual.consultas.some((c: any) => c.filtros[0] === 'dados->>competencia=2026-01')).toBe(true);
    // Comparativo dia a dia (jan/2026 × dez/2025): os pagos em fevereiro seguem como dias 32, 33, … (32 = 01/02), com a
    // data real e a etiqueta "pago em outro mês".
    const cal = rr.getByRole('region', { name: 'Comparativo dia a dia' });
    await vi.waitFor(() => expect(cal.querySelector('[data-data="2026-02-02"]')).toBeTruthy(), { timeout: 10000 });
    const celula = cal.querySelector('[data-data="2026-02-02"]') as HTMLElement;
    expect(celula.closest('tr')!.getAttribute('data-linha')).toBe('dia-33');
    expect(within(celula).getByText('pago em outro mês')).toBeTruthy();
    expect(within(celula).getByText('seg 02/02')).toBeTruthy();
    expect(movs.filter(m => m.competencia === '2026-01' && pagoEmOutroMes(m)).length).toBe(1002);
    expect(movs.filter(m => m.competencia === '2025-12' && pagoEmOutroMes(m)).length).toBe(30); // dezembro pago em janeiro
  }, 30000);
});
