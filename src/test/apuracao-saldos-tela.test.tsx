import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup, waitFor, fireEvent } from '@testing-library/react';

const sb = vi.hoisted(() => ({ tabelas: {} as Record<string, any[]>, upserts: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u-adm', email: 'adm@x.com' } } }) },
    rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function (sem função no banco simulado)' } }),
    from: (t: string) => {
      let de = 0; let ate = 999;
      const q: any = {
        select: () => q, order: () => q, ilike: () => q, eq: () => q, in: () => q, gte: () => q, lte: () => q, lt: () => q, or: () => q, not: () => q, is: () => q, filter: () => q, limit: () => q,
        range: (a: number, b: number) => { de = a; ate = b; return q; },
        maybeSingle: async () => ({ data: null, error: null }),
        upsert: async (linhas: any, opts: any) => { sb.upserts.push({ t, linhas, opts }); return { error: null }; },
        insert: async () => ({ error: null }),
        then: (ok: any) => Promise.resolve({ data: (sb.tabelas[t] ?? []).slice(de, ate + 1), error: null, count: 0 }).then(ok),
      };
      return q;
    },
  },
}));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'adm@x.com' }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));

import { useStore } from '@/lib/store';
import { ApuracaoSaldos } from '@/components/pages/apuracao-saldos';

describe('tela Apuração de Saldos', () => {
  beforeEach(() => {
    cleanup(); sb.upserts = [];
    sb.tabelas = { fichas_socios: [], fichas_lancamentos: [], fichas_ajustes_mes: [], fichas_fechamentos: [], fichas_saldo_inicial: [], atividades: [], movimentos: [], apuracao_saldos_manuais: [], apuracao_saldos_fechamentos: [],
      // Caixa Dinheiro da ALFA informado no mês (entra nas entradas da competência).
      apuracao_saldos_contas: [{ empresa: 'ALFA', conta: 'Dinheiro', competencia: '2026-11', saldo_informado: 1000, observacao: '' }] };
    useStore.setState({
      mesAno: '2026-11', empresas: [{ id: 1, nome: 'ALFA', cnpj: '' }, { id: 2, nome: 'BETA', cnpj: '' }],
      bancos: [{ id: 1, nome: 'BB 1234-5', empresaNome: 'ALFA', saldoInicial: 1000, tipo: 'banco' }, { id: 100, nome: 'Dinheiro', tipo: 'caixa', saldoInicial: 0, empresaNome: 'Todas' }],
      agregados: [], carregarAgregados: async () => {}, resumos: {},
    } as any);
  });
  it('aba por empresa: entradas/saídas e saldo do mês; "Fechar mês" e .xlsx só na aba; fechar grava a empresa da aba (e o bloco do grupo)', async () => {
    render(<ApuracaoSaldos />);
    // Resumo: sem tabelas de empresa, sem Fechar mês e sem .xlsx
    await screen.findByRole('tabpanel', { name: 'Resumo por empresa' });
    expect(screen.queryByRole('button', { name: /Fechar mês/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Exportar \.xlsx/ })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'ALFA' }));
    const alfa = await screen.findByRole('region', { name: 'Apuração ALFA' });
    expect(screen.queryByRole('region', { name: 'Apuração BETA' })).toBeNull();
    // Dinheiro (saldo informado 1000): campo manual na própria linha de ENTRADAS (não há bloco de saldos separado)
    // Entradas = saldo final da conta BB (sem informado: o calculado, saldo inicial 1000) + Dinheiro 1000
    await waitFor(() => expect(alfa.querySelector('[data-total="entrada"]')!.textContent).toContain('2.000,00'));
    expect(within(within(alfa).getByRole('table', { name: 'ENTRADAS ALFA' })).getByLabelText('Valor de Dinheiro')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Exportar \.xlsx/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Fechar mês/ }));
    await waitFor(() => expect(sb.upserts.some(u => u.t === 'apuracao_saldos_fechamentos')).toBe(true));
    const f = sb.upserts.find(u => u.t === 'apuracao_saldos_fechamentos');
    expect(f.opts).toEqual({ onConflict: 'empresa,competencia' });
    expect(f.linhas.map((l: any) => l.empresa)).toEqual(['ALFA', 'GRUPO (fichas dos sócios)']);
    expect(f.linhas[0]).toMatchObject({ competencia: '2026-11', total: 2000, fechado_por: 'u-adm' });
  });
  it('caixa Dinheiro: campo manual na aba; grava em apuracao_saldos_contas pelo botão Salvar (o registro antigo não é mais usado)', async () => {
    render(<ApuracaoSaldos />);
    fireEvent.click(await screen.findByRole('tab', { name: 'ALFA' }));
    await screen.findByRole('region', { name: 'Apuração ALFA' });
    const campo = () => within(screen.getByRole('region', { name: 'Apuração ALFA' })).getByLabelText('Valor de Dinheiro') as HTMLInputElement;
    await waitFor(() => expect(campo().disabled).toBe(false)); // habilitado depois de ler os saldos gravados do mês
    fireEvent.change(campo(), { target: { value: '250' } });
    expect(sb.upserts).toEqual([]); // nada antes de Salvar
    fireEvent.click(within(screen.getByRole('region', { name: 'Apuração ALFA' })).getByRole('button', { name: 'Salvar saldos de ALFA' }));
    await waitFor(() => expect(sb.upserts.some(u => u.t === 'apuracao_saldos_contas')).toBe(true));
    expect(sb.upserts.some(u => u.t === 'apuracao_saldos_manuais')).toBe(false);
    expect(sb.upserts.find(u => u.t === 'apuracao_saldos_contas')).toMatchObject({ linhas: [{ empresa: 'ALFA', conta: 'Dinheiro', competencia: '2026-11', saldo_informado: 250, saldo_calculado: 250 }], opts: { onConflict: 'empresa,conta,competencia' } });
  });
});
