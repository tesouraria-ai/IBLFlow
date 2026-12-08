import { describe, it, expect, vi, afterEach } from 'vitest';
import { aplicarTema, lerTema, salvarTema, temaEscuro, SCRIPT_TEMA_INICIAL, CHAVE_TEMA } from '@/lib/tema';
import { compararNomesConta, ordenarContasBancarias } from '@/lib/utils';
import { calcularComparativo, csvComparativo, somarMeses, variacaoPercentual } from '@/lib/comparativo';
import { filtroConta } from '@/lib/calendar-utils';
import type { Movimento } from '@/lib/types';

const sistema = (escuro: boolean) => vi.spyOn(window, 'matchMedia').mockImplementation((q: string) => ({ matches: escuro && q.includes('dark'), media: q, addEventListener: () => {}, removeEventListener: () => {} }) as any);

describe('tema claro/escuro', () => {
  afterEach(() => { vi.restoreAllMocks(); try { localStorage.clear(); } catch { /* */ } document.documentElement.classList.remove('dark'); });

  it('padrão segue o sistema operacional', () => {
    sistema(true);
    expect(lerTema()).toBe('sistema');
    expect(temaEscuro('sistema')).toBe(true);
    aplicarTema('sistema');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });

  it('a escolha fica no localStorage e vence o sistema', () => {
    sistema(true);
    salvarTema('claro');
    expect(localStorage.getItem(CHAVE_TEMA)).toBe('claro');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    salvarTema('sistema');
    expect(localStorage.getItem(CHAVE_TEMA)).toBeNull();
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('localStorage bloqueado não quebra (try/catch)', () => {
    sistema(false);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('bloqueado'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('bloqueado'); });
    expect(lerTema()).toBe('sistema');
    expect(() => salvarTema('escuro')).not.toThrow();
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('o script inicial aplica o tema salvo antes da primeira pintura', () => {
    sistema(false);
    localStorage.setItem(CHAVE_TEMA, 'escuro');
    new Function(SCRIPT_TEMA_INICIAL)();
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });
});

describe('ordem alfabética das contas', () => {
  it('empresa e depois a conta, ignorando acentos e maiúsculas; Dinheiro e PagBank no fim', () => {
    const contas = [
      { id: 1, nome: 'BALSAS / 38356-2', empresaNome: 'RA' }, { id: 2, nome: 'Pagbank', empresaNome: 'RA', tipo: 'caixa' },
      { id: 3, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA' }, { id: 4, nome: 'ABAETETUBA / 24863-0', empresaNome: 'RA' },
      { id: 5, nome: 'Pagbank', empresaNome: 'IBL NET', tipo: 'caixa' }, { id: 6, nome: 'CAPANEMA / 32441-8', empresaNome: 'ML NET' },
      { id: 7, nome: 'Dinheiro', empresaNome: 'RA', tipo: 'caixa' }, { id: 8, nome: 'IGARAPE-AÇU / 25660-9', empresaNome: 'RA' },
    ];
    expect(ordenarContasBancarias(contas).map(c => c.id)).toEqual([6, 4, 3, 1, 8, 7, 5, 2]);
    expect(compararNomesConta('açailândia', 'ABAETETUBA')).toBeGreaterThan(0);
    expect(compararNomesConta('SÃO MIGUEL', 'SANTA MARIA')).toBeGreaterThan(0);
  });
});

describe('comparativo de 3 meses', () => {
  const ACAI = 'AÇAILÂNDIA / 21754-9', ABAE = 'ABAETETUBA / 24863-0';
  let n = 0;
  const m = (banco: string, data: string, classificacao: string, valor: number, plano = ''): Movimento => ({
    id: `c${++n}`, banco, dataLancamento: '2025-10-01', dataVencimento: data, dataPagamento: data, classificacao, planoContas: plano, valor, item: '', empresaNome: 'RA',
    formaPagamento: '', centroCusto: '', filial: '', status: 'pendente',
  });
  const MOVS = [
    m(ACAI, '2025-11-10', 'DESPESAS FINANCEIRAS', 100), m(ACAI, '2025-12-10', 'DESPESAS FINANCEIRAS', 150), m(ACAI, '2026-01-10', 'DESPESAS FINANCEIRAS', 120),
    m(ACAI, '2026-01-12', 'CUSTOS TRABALHISTAS', 500), m(ACAI, '2025-12-20', 'CUSTOS TRABALHISTAS', 400),
    m(ACAI, '2026-01-08', 'RECEITAS', 1000, 'Pix'), m(ACAI, '2025-12-08', 'RECEITAS', 800, 'Pix'), m(ACAI, '2026-01-08', 'REPASSES ( C )', 50, 'Repasse'),
    // transferência entre contas da empresa em janeiro: sai de Abaetetuba, entra em Açailândia
    m(ABAE, '2026-01-05', 'REPASSES ( D )', 22802.31), m(ACAI, '2026-01-05', 'REPASSES ( C )', 22802.31, 'Transferencias bancarias entre filiais'),
    m(ACAI, '2025-10-30', 'DESPESAS FINANCEIRAS', 999), // fora da janela (outubro)
  ];

  it('mês de referência e os dois anteriores (virada de ano)', () => {
    expect(somarMeses('2026-01', -2)).toBe('2025-11');
    expect(somarMeses('2026-01', -1)).toBe('2025-12');
    expect(variacaoPercentual(150, 120)).toBe(-20);
    expect(variacaoPercentual(0, 10)).toBeNull();
  });

  it('despesas por classificação, com totais e variação; todas as contas exclui as transferências do grupo', () => {
    const c = calcularComparativo(MOVS, { mesReferencia: '2026-01', tipo: 'despesas', filtro: filtroConta(undefined, 'Todas', 'RA'), separarTransferencias: true });
    expect(c.meses).toEqual(['2025-11', '2025-12', '2026-01']);
    expect(c.totais).toEqual([100, 550, 620]);
    expect(c.variacoes).toEqual([450, 12.7]);
    expect(c.linhas.map(l => [l.grupo, l.valores])).toEqual([['CUSTOS TRABALHISTAS', [0, 400, 500]], ['DESPESAS FINANCEIRAS', [100, 150, 120]]]);
    expect(c.transferenciasForaDoTotal).toEqual([0, 0, 22802.31]);
  });

  it('uma conta: a transferência que sai dela entra no total', () => {
    const c = calcularComparativo(MOVS, { mesReferencia: '2026-01', tipo: 'despesas', filtro: filtroConta(ABAE, 'Todas', 'RA'), separarTransferencias: false });
    expect(c.totais).toEqual([0, 0, 22802.31]);
    expect(c.linhas[0].grupo).toBe('REPASSES ( D )');
  });

  it('receitas por plano de contas e CSV', () => {
    const c = calcularComparativo(MOVS, { mesReferencia: '2026-01', tipo: 'receitas', filtro: filtroConta(ACAI, 'Todas', 'RA'), separarTransferencias: false });
    expect(c.linhas.map(l => [l.grupo, l.valores])).toEqual([['Transferencias bancarias entre filiais', [0, 0, 22802.31]], ['Pix', [0, 800, 1000]], ['Repasse', [0, 0, 50]]]);
    const csv = csvComparativo(c, 'receitas', x => x);
    expect(csv.split('\n')[0]).toContain('"Plano de contas";"2025-11";"2025-12";"2026-01"');
    expect(csv).toContain('"Pix";"0,00";"800,00";"1.000,00";"";"25%"');
  });
});
