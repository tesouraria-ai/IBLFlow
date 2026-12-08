import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

// Supabase simulado: tabela fechamento_historico existe ou não (sem dados reais).
const sb = vi.hoisted(() => ({ existe: true, linhas: [] as any[], gravados: [] as any[], temDados: false }));
vi.mock('@/integrations/supabase/client', () => {
  const ausente = { code: '42P01', message: 'relation "public.fechamento_historico" does not exist' };
  const historico = () => {
    const q: any = {};
    q.select = () => q; q.order = () => q; q.eq = async () => ({ error: sb.existe ? null : ausente });
    q.then = (ok: any) => Promise.resolve(sb.existe ? { data: sb.linhas, error: null } : { data: null, error: ausente }).then(ok);
    q.insert = async (l: any) => { sb.gravados.push(l); return { error: sb.existe ? null : ausente }; };
    q.update = (l: any) => ({ eq: async () => { sb.gravados.push(l); return { error: null }; } });
    q.delete = () => ({ eq: async () => ({ error: null }) });
    return q;
  };
  const movimentos = () => { const q: any = {}; q.select = () => q; q.eq = async () => ({ count: sb.temDados ? 10 : 0, error: null }); return q; };
  return { supabase: { from: (t: string) => (t === 'fechamento_historico' ? historico() : movimentos()), auth: { getUser: async () => ({ data: { user: null } }) } } };
});
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: () => {}, warning: () => {} } }));

import { historicoPorMes, carregarHistorico, salvarHistorico, validarHistorico, type LinhaHistorico } from '@/lib/fechamento-historico';
import { comparativoMensal } from '@/lib/fechamento';
import { FechamentoHistoricoAdmin } from '@/components/fechamento-historico-admin';

const JAN_JUL: LinhaHistorico[] = [
  ['2026-01', 8544988.67, 8258988.73], ['2026-02', 8064883.93, 7916425.69], ['2026-03', 9306429.16, 7277218.45], ['2026-04', 9806496.79, 9427462.74],
  ['2026-05', 10041494.41, 9065532.71], ['2026-06', 9963088.22, 9350774.92], ['2026-07', 10122175.9, 9615479.26],
].map(([competencia, receita, despesa]) => ({ competencia: competencia as string, empresa: null, receita: receita as number, despesa: despesa as number }));

beforeEach(() => { cleanup(); sb.existe = true; sb.linhas = []; sb.gravados = []; sb.temDados = false; });

describe('comparativo mensal com totais históricos', () => {
  it('meses sem dados no app usam a tabela; meses com dados usam o app (o app prevalece); meses depois do fechamento ficam de fora', () => {
    const hist = historicoPorMes([...JAN_JUL, { competencia: '2026-09', empresa: null, receita: 1, despesa: 1 }, { competencia: '2026-12', empresa: null, receita: 5, despesa: 5 }], 'receita');
    const c = comparativoMensal('2026-10', { '2026-09': [{ empresa: 'RA', total: 9000 }], '2026-10': [{ empresa: 'RA', total: 9651470.53 }] }, hist);
    expect(c.totais).toEqual({ '2026-01': 8544988.67, '2026-02': 8064883.93, '2026-03': 9306429.16, '2026-04': 9806496.79, '2026-05': 10041494.41, '2026-06': 9963088.22, '2026-07': 10122175.9, '2026-09': 9000, '2026-10': 9651470.53 });
    expect(c.fontes['2026-01']).toBe('historico');
    expect(c.fontes['2026-09']).toBe('app');
    expect(c.totais['2026-12']).toBeUndefined();
    expect(c.empresas).toEqual(['RA']);   // o total do grupo não vira uma "empresa"
  });
  it('despesas jan–jul somam 60.911.882,50; por empresa: total = soma das empresas quando não há linha do grupo', () => {
    const d = historicoPorMes(JAN_JUL, 'despesa');
    expect(Math.round(Object.values(d).reduce((s, x) => s + x.total, 0) * 100) / 100).toBe(60911882.5);
    const e = historicoPorMes([{ competencia: '2026-03', empresa: 'RA', receita: 10, despesa: 4 }, { competencia: '2026-03', empresa: 'LA', receita: 5, despesa: 1 }], 'receita');
    expect(e['2026-03']).toEqual({ total: 15, porEmpresa: [{ empresa: 'RA', total: 10 }, { empresa: 'LA', total: 5 }] });
  });
  it('validação e gravação só do administrador; tabela ausente avisa a migração pendente', async () => {
    expect(validarHistorico({ competencia: '2026-13', empresa: null, receita: 1, despesa: 1 })).toMatch(/competência/);
    expect(validarHistorico({ competencia: '2026-01', empresa: null, receita: -1, despesa: 1 })).toMatch(/negativas/);
    await expect(salvarHistorico(false, JAN_JUL[0]!)).rejects.toThrow('Somente o administrador');
    sb.existe = false;
    expect(await carregarHistorico()).toEqual({ linhas: [], disponivel: false });
    await expect(salvarHistorico(true, JAN_JUL[0]!)).rejects.toThrow('migração 20261114090000');
  });
});

describe('Configurações · Fechamento: totais históricos', () => {
  it('sem a tabela: aviso da migração pendente', async () => {
    sb.existe = false;
    render(<FechamentoHistoricoAdmin isAdmin />);
    expect((await screen.findByRole('status')).textContent).toContain('migração 20261114090000');
  });
  it('lista, total do grupo, lançamento de um mês e aviso quando o mês já tem dados no app', async () => {
    sb.linhas = JAN_JUL.map((l, i) => ({ id: i + 1, ...l }));
    render(<FechamentoHistoricoAdmin isAdmin />);
    const tabela = await screen.findByRole('table', { name: 'Totais históricos do fechamento' });
    expect(tabela.querySelectorAll('tbody tr')).toHaveLength(7);
    expect(tabela.querySelector('tfoot')!.textContent).toMatch(/65\.849\.557,08.*60\.911\.882,50/);
    sb.temDados = true;
    fireEvent.change(screen.getByLabelText('Competência do total histórico'), { target: { value: '2026-09' } });
    await waitFor(() => expect(document.querySelector('[data-aviso-dados-app]')!.textContent).toContain('09/2026 já tem lançamentos no app'));
    fireEvent.change(screen.getByLabelText('Receita do mês'), { target: { value: '1.234,56' } });
    fireEvent.change(screen.getByLabelText('Despesa do mês'), { target: { value: '789,00' } });
    fireEvent.click(screen.getByRole('button', { name: /Lançar total/ }));
    await waitFor(() => expect(sb.gravados).toHaveLength(1));
    expect(sb.gravados[0]).toMatchObject({ competencia: '2026-09', empresa: null, receita: 1234.56, despesa: 789 });
  });
  it('usuário comum não vê os totais', () => {
    render(<FechamentoHistoricoAdmin isAdmin={false} />);
    expect(screen.getByText(/Somente o administrador/)).toBeTruthy();
  });
});
