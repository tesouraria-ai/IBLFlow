import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { contaDoLancamento, contaPertenceEmpresa, ehContaBancaria, movimentoPertenceEmpresa, saldoInicialNoContexto } from '@/lib/utils';
import { useEmpresaDaConta } from '@/components/filtro-empresa-conta';

// Depois do SQL 20261116090000: conta PagSeguro "Todas" (ativa) e as 9 "Pagbank" por empresa inativas.
const CONTAS = [
  { id: 144, nome: 'PagSeguro', empresaNome: 'Todas', tipo: 'caixa', saldoInicial: 0, ativa: true },
  { id: 101, nome: 'Pagbank', empresaNome: 'ATALAIA', tipo: 'caixa', saldoInicial: 0, ativa: false },
  { id: 105, nome: 'Pagbank', empresaNome: 'H3', tipo: 'caixa', saldoInicial: 0, ativa: false },
];
const MOVS = [
  { id: 'a', banco: 'PagSeguro', empresaNome: 'ATALAIA', valor: 10 },
  { id: 'b', banco: 'PagSeguro', empresaNome: 'H3', valor: 20 },
  { id: 'c', banco: 'PagSeguro', empresaNome: 'OLIVEIRA', valor: 30 },
];

describe('PagSeguro com acesso a todas as empresas', () => {
  it('a conta aparece em qualquer empresa do topo e não entra em "Saldos do dia" (é caixa)', () => {
    for (const e of ['Todas', 'ATALAIA', 'H3', 'OLIVEIRA', 'VE']) expect(contaPertenceEmpresa(CONTAS[0], e)).toBe(true);
    expect(ehContaBancaria(CONTAS[0])).toBe(false);
    expect(saldoInicialNoContexto({ ...CONTAS[0], saldoInicial: 50 }, 'H3')).toBe(0); // saldo inicial só no contexto "Todas"
  });

  it('cada lançamento cai na PagSeguro (nunca nas Pagbank inativas), mantendo a empresa', () => {
    for (const m of MOVS) expect(contaDoLancamento(m, CONTAS)?.id).toBe(144);
  });

  it('Conferência/Conciliação: filtro "Empresa do lançamento" da conta compartilhada', () => {
    const { result } = renderHook(() => useEmpresaDaConta(CONTAS[0], 'Todas'));
    expect(result.current.compartilhada).toBe(true);
    const doFiltro = () => MOVS.filter(m => movimentoPertenceEmpresa(m, result.current.empresa)).map(m => m.id);
    expect(doFiltro()).toEqual(['a', 'b', 'c']); // Todas
    act(() => result.current.setEmpresa('H3'));
    expect(doFiltro()).toEqual(['b']);
    act(() => result.current.setEmpresa('OLIVEIRA'));
    expect(doFiltro()).toEqual(['c']);
  });
});

describe('Indique e ganhe e Vendas Online com acesso a todas as empresas', () => {
  // Depois do SQL 20261117090000: contas "Todas" ativas; as por empresa inativas; lançamentos com o mesmo nome.
  const contas = [
    { id: 145, nome: 'Indique e ganhe', empresaNome: 'Todas', tipo: 'caixa', saldoInicial: 0, ativa: true },
    { id: 146, nome: 'Vendas Online', empresaNome: 'Todas', tipo: 'caixa', saldoInicial: 0, ativa: true },
    { id: 134, nome: 'Indique e ganhe', empresaNome: 'RA', tipo: 'caixa', saldoInicial: 0, ativa: false },
    { id: 118, nome: 'Indique e ganhe', empresaNome: 'M2', tipo: 'caixa', saldoInicial: 0, ativa: false },
    { id: 135, nome: 'Vendas Online', empresaNome: 'RA', tipo: 'caixa', saldoInicial: 0, ativa: false },
  ];
  const movs = [
    { id: 'i1', banco: 'Indique e ganhe', empresaNome: 'RA' }, { id: 'i2', banco: 'Indique e ganhe', empresaNome: 'M2' },
    { id: 'v1', banco: 'Vendas Online', empresaNome: 'RA' }, { id: 'v2', banco: 'Vendas Online', empresaNome: 'OLIVEIRA' },
  ];

  it('lançamentos existentes (sem mudar) caem na conta "Todas", com a empresa de cada um', () => {
    expect(movs.map(m => contaDoLancamento(m, contas)?.id)).toEqual([145, 145, 146, 146]);
    for (const e of ['ATALAIA', 'RA', 'M2', 'VE']) { expect(contaPertenceEmpresa(contas[0], e)).toBe(true); expect(contaPertenceEmpresa(contas[1], e)).toBe(true); }
    expect([ehContaBancaria(contas[0]), ehContaBancaria(contas[1])]).toEqual([false, false]);
  });

  it('filtro "Empresa do lançamento" separa por empresa', () => {
    const { result } = renderHook(() => useEmpresaDaConta(contas[0], 'Todas'));
    act(() => result.current.setEmpresa('M2'));
    expect(movs.filter(m => m.banco === 'Indique e ganhe' && movimentoPertenceEmpresa(m, result.current.empresa)).map(m => m.id)).toEqual(['i2']);
  });

  it('importação: MERCADO PAGO → Vendas Online "Todas", com a empresa da linha', async () => {
    const { contaPelaRegra } = await import('@/lib/regras-contas');
    expect(contaPelaRegra('MERCADO PAGO', 'OLIVEIRA', contas as any)).toMatchObject({ conta: { id: 146 } });
    expect(contaPelaRegra('MERCADO PAGO', 'RA', contas as any)).toMatchObject({ conta: { id: 146 } }); // a da RA está inativa
  });
});
