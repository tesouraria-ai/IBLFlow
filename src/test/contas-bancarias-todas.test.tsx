import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup, fireEvent, waitFor } from '@testing-library/react';
import type { ContaBancaria } from '@/lib/types';

vi.mock('@/integrations/supabase/auth-middleware', () => ({ requireSupabaseAuth: {} }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getUser: async () => ({ data: { user: null } }) }, from: () => ({}) } }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'adm@x.com' }));

const CONTAS = [
  { id: 1, nome: 'Dinheiro', tipo: 'caixa', empresaNome: 'TODAS', filial: '', saldoInicial: 250.5 },
  { id: 2, nome: 'AÇAILÂNDIA / 21754-9', tipo: 'banco', empresaNome: 'RA', filial: 'Açailândia', saldoInicial: 10 },
  { id: 3, nome: 'IBL / 1234-5', tipo: 'banco', empresaNome: 'IBL NET', filial: '', saldoInicial: 0 },
] as ContaBancaria[];

type Chamada = { id?: number; nome: string; empresaNome: string; filial: string; saldoInicial: number; tipo: string; ativa: boolean };

async function montar() {
  vi.resetModules();
  const chamadas: Chamada[] = [];
  vi.doMock('@/lib/admin.functions', () => ({ excluirConta: 'excluirConta', salvarConta: 'salvarConta', marcarConciliacaoContas: 'marcarConciliacaoContas', importarDadosIniciais: vi.fn() }));
  vi.doMock('@tanstack/react-start', () => ({
    useServerFn: (nome: string) => async ({ data }: any) => {
      if (nome !== 'salvarConta') return { excluida: false, lancamentos: 0 };
      chamadas.push(data);
      return { ...data, id: data.id ?? 99 };
    },
  }));
  const { useStore } = await import('@/lib/store');
  const { ContasBancarias } = await import('@/components/pages/contas-bancarias');
  useStore.setState({ bancos: CONTAS.map(c => ({ ...c })) as any, empresas: [{ id: 1, nome: 'RA' }, { id: 2, nome: 'IBL NET' }] as any, empresaSelecionada: 'Todas' });
  render(<ContasBancarias />);
  return { chamadas, useStore };
}

const linha = (texto: string) => screen.getAllByRole('row').find(r => r.textContent?.includes(texto));

beforeEach(() => { cleanup(); });

describe('Contas Bancárias: conta de todas as empresas (TODAS)', () => {
  it('cadastrar conta com empresa TODAS grava empresaNome "TODAS" e filial vazia, com o saldo digitado', async () => {
    const { chamadas, useStore } = await montar();
    fireEvent.click(screen.getByRole('button', { name: /Nova conta/ }));
    const dlg = screen.getByRole('dialog', { name: 'Nova conta' });
    const empresa = within(dlg).getByLabelText('Empresa') as HTMLSelectElement;
    const opcoes = [...empresa.options].map(o => [o.value, o.textContent]);
    expect(opcoes[1]).toEqual(['TODAS', 'Todas as empresas (todas as filiais)']);
    // filial digitada antes é descartada ao escolher TODAS
    fireEvent.change(empresa, { target: { value: 'RA' } });
    fireEvent.change(within(dlg).getByLabelText('Filial'), { target: { value: 'Açailândia' } });
    fireEvent.change(empresa, { target: { value: 'TODAS' } });
    fireEvent.change(within(dlg).getByPlaceholderText(/RONDON/), { target: { value: 'Ficha Sócio' } });
    fireEvent.change(within(dlg).getByLabelText('Saldo inicial'), { target: { value: '1500.75' } });
    fireEvent.click(within(dlg).getByRole('button', { name: /Salvar/ }));
    await waitFor(() => expect(chamadas).toHaveLength(1));
    expect(chamadas[0]).toMatchObject({ nome: 'Ficha Sócio', empresaNome: 'TODAS', filial: '', saldoInicial: 1500.75 });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const nova = useStore.getState().bancos.find((b: any) => b.nome === 'Ficha Sócio');
    expect(nova).toMatchObject({ empresaNome: 'TODAS', filial: '' });
  });

  it('campo Filial fica vazio e desabilitado ("Todas as filiais") quando a empresa é TODAS', async () => {
    await montar();
    fireEvent.click(screen.getByRole('button', { name: /Nova conta/ }));
    const dlg = screen.getByRole('dialog');
    const empresa = within(dlg).getByLabelText('Empresa');
    fireEvent.change(empresa, { target: { value: 'RA' } });
    expect((within(dlg).getByLabelText('Filial') as HTMLInputElement).disabled).toBe(false);
    fireEvent.change(empresa, { target: { value: 'TODAS' } });
    const filial = within(dlg).getByLabelText('Filial') as HTMLInputElement;
    expect(filial.disabled).toBe(true);
    expect(filial.value).toBe('');
    expect(filial.placeholder).toBe('Todas as filiais');
  });

  it('editar conta TODAS e trocar para uma empresa específica mantém nome e saldo', async () => {
    const { chamadas } = await montar();
    fireEvent.click(within(linha('Dinheiro')!).getByTitle('Editar'));
    const dlg = screen.getByRole('dialog', { name: 'Editar conta' });
    const empresa = within(dlg).getByLabelText('Empresa') as HTMLSelectElement;
    expect(empresa.value).toBe('TODAS');
    expect((within(dlg).getByLabelText('Filial') as HTMLInputElement).disabled).toBe(true);
    fireEvent.change(empresa, { target: { value: 'IBL NET' } });
    expect((within(dlg).getByPlaceholderText(/RONDON/) as HTMLInputElement).value).toBe('Dinheiro');
    expect((within(dlg).getByLabelText('Saldo inicial') as HTMLInputElement).value).toBe('250,50');
    expect((within(dlg).getByLabelText('Filial') as HTMLInputElement).disabled).toBe(false);
    fireEvent.click(within(dlg).getByRole('button', { name: /Salvar/ }));
    await waitFor(() => expect(chamadas).toHaveLength(1));
    expect(chamadas[0]).toMatchObject({ id: 1, nome: 'Dinheiro', empresaNome: 'IBL NET', saldoInicial: 250.5 });
  });

  it('lista mostra "Todas as empresas" / "Todas as filiais" e a conta aparece em qualquer filtro de empresa', async () => {
    await montar();
    const l = linha('Dinheiro')!;
    expect(l.textContent).toContain('Todas as empresas');
    expect(l.textContent).toContain('Todas as filiais');
    const filtro = screen.getByLabelText('Filtrar por empresa');
    expect([...(filtro as HTMLSelectElement).options].filter(o => o.textContent === 'Todas as empresas')).toHaveLength(1);
    fireEvent.change(filtro, { target: { value: 'RA' } });
    expect(linha('Dinheiro')).toBeTruthy();
    expect(linha('AÇAILÂNDIA')).toBeTruthy();
    expect(linha('IBL /')).toBeUndefined();
    fireEvent.change(filtro, { target: { value: 'IBL NET' } });
    expect(linha('Dinheiro')).toBeTruthy();
    expect(linha('AÇAILÂNDIA')).toBeUndefined();
  });
});

describe('salvarConta no servidor aceita TODAS', () => {
  it('grava empresaNome "TODAS" e filial vazia sem exigir empresa cadastrada', async () => {
    vi.resetModules();
    vi.doUnmock('@/lib/admin.functions');
    vi.doUnmock('@tanstack/react-start');
    const inseridos: any[] = [];
    const supabase = {
      rpc: async () => ({ data: true, error: null }),
      from: (t: string) => {
        const q: any = {
          select: () => q,
          insert: (linha: any) => { inseridos.push({ t, linha }); return Promise.resolve({ error: null }); },
          then: (ok: any) => Promise.resolve({ data: t === 'bancos' ? [{ id: 7, dados: { nome: 'X', empresaNome: 'RA' } }] : [], error: null }).then(ok),
        };
        return q;
      },
    };
    vi.doMock('@tanstack/react-start', () => {
      const criar = () => {
        const b: any = { _v: (x: any) => x, middleware: () => b, inputValidator: (v: any) => { b._v = v; return b; }, handler: (h: any) => (arg: any) => h({ data: b._v(arg.data), context: arg.context }) };
        return b;
      };
      return { createServerFn: criar, createMiddleware: () => ({ server: () => ({}) }) };
    });
    const { salvarConta } = await import('@/lib/admin.functions');
    const ctx = { supabase, userId: 'u1', claims: {} };
    const r: any = await (salvarConta as any)({ data: { nome: 'Ficha Sócio', empresaNome: 'todas', filial: 'Qualquer', saldoInicial: 12.345, tipo: 'caixa', ativa: true }, context: ctx });
    expect(r).toMatchObject({ id: 8, nome: 'Ficha Sócio', empresaNome: 'TODAS', filial: '', saldoInicial: 12.35 });
    expect(inseridos.map(i => i.t)).toEqual(['bancos']);
  });
});
