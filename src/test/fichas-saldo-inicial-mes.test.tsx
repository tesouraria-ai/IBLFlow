import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup, waitFor, fireEvent } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

const sb = vi.hoisted(() => ({ tabelas: {} as Record<string, any[]>, upserts: [] as any[], inserts: [] as any[], deletes: [] as any[] }));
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
        update: () => ({ eq: async () => ({ error: null }) }), delete: () => { const filtros: Record<string, any> = {}; sb.deletes.push({ t, filtros }); const d: any = { eq: (c: string, v: any) => { filtros[c] = v; return d; }, then: (ok: any) => Promise.resolve({ error: null }).then(ok) }; return d; },
        then: (ok: any) => Promise.resolve({ data: (sb.tabelas[t] ?? []).slice(de, ate + 1), error: null }).then(ok),
      };
      return q;
    },
  },
}));
const admin = vi.hoisted(() => ({ valor: false }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => admin.valor, useUserEmail: () => 'x@x.com' }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));

import { quadroDoMes, saldoInicialDoMes, type Ficha, type FechamentoFicha, type LancamentoFicha } from '@/lib/fichas';
import { limparCacheRetiradas } from '@/lib/retiradas';
import { useStore } from '@/lib/store';
import { Fichas } from '@/components/pages/fichas';

// Dados sintéticos. Saldo de 31/08/2026 na ficha: Leonardo 1000.
const FICHAS: Ficha[] = [{ id: 1, nome: 'Leonardo Oliveira', saldoInicial: 1000, ativa: true }];
const lanc = (l: Partial<LancamentoFicha>): LancamentoFicha => ({ id: 1, data: '2026-09-10', competencia: '2026-09', tipo: 'credito', origemId: null, destinoId: 1, valor: 0, descricao: '', ...l });
const retirada = (valor: number, pagamento: string): Movimento => ({
  id: `r-${valor}-${pagamento}`, classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: 'Retirada Leonardo Oliveira', valor, dataPagamento: pagamento,
  dataVencimento: pagamento, dataLancamento: pagamento, competencia: pagamento.slice(0, 7), empresaNome: 'RA', banco: 'B', filial: '', item: 'retirada', formaPagamento: 'PIX', centroCusto: '', status: 'pendente',
} as Movimento);
// Set: +300 crédito, −100 retirada → saldo 1200. Out: +50, −20 → saldo 1230. Nov: −30.
const L = [lanc({ id: 1, valor: 300 }), lanc({ id: 2, valor: 50, competencia: '2026-10', data: '2026-10-05' })];
const M = [retirada(100, '2026-09-15'), retirada(20, '2026-10-15'), retirada(30, '2026-11-15')];
const A: any[] = [];

describe('saldo inicial por competência', () => {
  it('09/2026 parte do saldo de 31/08/2026 da ficha', () => {
    expect(quadroDoMes(FICHAS, L, A, M, '2026-09')[0]).toMatchObject({ saldoInicial: 1000, creditos: 300, retirado: 100, saldoMes: 1200 });
  });
  it('sem saldo gravado no mês: o saldo do mês anterior (encadeado)', () => {
    expect(quadroDoMes(FICHAS, L, A, M, '2026-10')[0]).toMatchObject({ saldoInicial: 1200, saldoMes: 1230 });
    expect(quadroDoMes(FICHAS, L, A, M, '2026-11')[0]).toMatchObject({ saldoInicial: 1230, saldoMes: 1200 });
  });
  it('valor gravado em um mês vale só para aquele mês (e o seguinte parte dele)', () => {
    const SI = [{ socioId: 1, competencia: '2026-10', valor: 5000 }];
    expect(quadroDoMes(FICHAS, L, A, M, '2026-09', [], SI)[0].saldoInicial).toBe(1000);
    expect(quadroDoMes(FICHAS, L, A, M, '2026-10', [], SI)[0]).toMatchObject({ saldoInicial: 5000, saldoMes: 5030 });
    expect(quadroDoMes(FICHAS, L, A, M, '2026-11', [], SI)[0].saldoInicial).toBe(5030);
  });
  it('mês anterior fechado: o próximo parte do saldo gravado no fechamento; o fechado mostra o gravado', () => {
    const F: FechamentoFicha[] = [{ socioId: 1, competencia: '2026-09', saldoInicial: 1000, creditos: 300, retirado: 90, disponivel: 1300, ajuste: 0, saldoMes: 1210, situacao: 'Ativa', fechadoEm: '2026-10-01T00:00:00Z', fechadoPor: 'u' }];
    expect(quadroDoMes(FICHAS, L, A, M, '2026-09', F)[0]).toMatchObject({ saldoMes: 1210, variacao: -10 });
    expect(saldoInicialDoMes(FICHAS[0], L, A, M, '2026-10', F)).toBe(1210);
  });
  it('marca o mês alterado e informa o valor calculado (que não é gravado)', () => {
    const SI = [{ socioId: 1, competencia: '2026-10', valor: 5000 }];
    expect(quadroDoMes(FICHAS, L, A, M, '2026-10', [], SI)[0]).toMatchObject({ saldoInicial: 5000, saldoInicialManual: true, saldoInicialCalculado: 1200 });
    const nov = quadroDoMes(FICHAS, L, A, M, '2026-11', [], SI)[0];
    expect(nov.saldoInicialManual).toBeFalsy();
    expect(nov.saldoInicialCalculado).toBe(5030);
  });
});

describe('tela Fichas · editar saldo inicial do mês', () => {
  beforeEach(() => {
    cleanup(); sb.upserts = []; sb.deletes = []; admin.valor = true; limparCacheRetiradas();
    sb.tabelas = {
      fichas_socios: [{ id: 1, nome: 'Leonardo Oliveira', saldo_inicial: 1000, ativa: true }],
      fichas_lancamentos: L.map(l => ({ id: l.id, data: l.data, competencia: l.competencia, tipo: l.tipo, ficha_origem_id: null, ficha_destino_id: 1, valor: l.valor, descricao: '' })),
      fichas_ajustes_mes: [], movimentos: M.map((d, i) => ({ id: i + 1, dados: d })), fichas_fechamentos: [], fichas_saldo_inicial: [], atividades: [],
    };
    useStore.setState({ mesAno: '2026-10' });
  });
  it('"Saldo inicial em 10/2026" grava em fichas_saldo_inicial só para o mês; o saldo de 31/08 da ficha não muda', async () => {
    render(<Fichas />);
    const tabela = await screen.findByRole('table', { name: 'Fichas dos sócios' });
    await waitFor(() => expect(within(tabela).getByText('Leonardo Oliveira').closest('tr')!.querySelector('[data-saldo-inicial]')!.textContent).toContain('1.200,00'));
    fireEvent.click(screen.getByRole('button', { name: 'Editar ficha de Leonardo Oliveira' }));
    expect(screen.getByText('Saldo inicial em 10/2026')).toBeTruthy();
    const campo = screen.getByLabelText('Saldo inicial') as HTMLInputElement;
    expect(campo.value).toBe('1.200,00');
    fireEvent.change(campo, { target: { value: '1500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(sb.upserts).toHaveLength(1));
    expect(sb.upserts[0]).toMatchObject({ t: 'fichas_saldo_inicial', linhas: { socio_id: 1, competencia: '2026-10', valor: 1500 }, opts: { onConflict: 'socio_id,competencia' } });
  });
  it('mês alterado mostra "alterado" e "Restaurar cálculo" remove só a alteração do mês', async () => {
    sb.tabelas.fichas_saldo_inicial = [{ id: 1, socio_id: 1, competencia: '2026-10', valor: 1500 }];
    render(<Fichas />);
    const tabela = await screen.findByRole('table', { name: 'Fichas dos sócios' });
    const linha = () => within(tabela).getByText('Leonardo Oliveira').closest('tr')!;
    await waitFor(() => expect(linha().querySelector('[data-saldo-inicial]')!.textContent).toContain('1.500,00'));
    expect(linha().querySelector('[data-saldo-inicial-manual]')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Editar ficha de Leonardo Oliveira' }));
    expect(screen.getByText(/^Calculado:/).textContent).toContain('1.200,00');
    fireEvent.click(screen.getByRole('button', { name: 'Restaurar cálculo' }));
    await waitFor(() => expect(sb.deletes).toHaveLength(1));
    expect(sb.deletes[0]).toMatchObject({ t: 'fichas_saldo_inicial', filtros: { socio_id: 1, competencia: '2026-10' } });
    expect(sb.upserts).toHaveLength(0);
  });
  it('mês sem alteração não mostra "Restaurar cálculo"', async () => {
    render(<Fichas />);
    await screen.findByRole('table', { name: 'Fichas dos sócios' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Editar ficha de Leonardo Oliveira' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Editar ficha de Leonardo Oliveira' }));
    expect(screen.queryByRole('button', { name: 'Restaurar cálculo' })).toBeNull();
  });
});
