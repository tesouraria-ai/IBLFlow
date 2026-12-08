import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

// Card "Conciliação" da Visão Geral: usa o resumo BRUTO do mês (com as transferências entre contas do grupo pendentes),
// como o aviso do Calendário. Os demais cards continuam sem transferências.
vi.mock('@/integrations/supabase/client', () => {
  const q: any = {};
  for (const op of ['select', 'order', 'gte', 'lt', 'lte', 'is', 'or', 'in', 'limit', 'range', 'eq']) q[op] = () => q;
  q.then = (ok: any) => Promise.resolve({ data: [], count: 0, error: null }).then(ok);
  return {
    supabase: {
      from: () => q,
      rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'sem função no teste' } }),
      auth: { getUser: async () => ({ data: { user: null } }) },
      channel: () => ({ on() { return this; }, subscribe() { return this; } }), removeChannel: () => {},
    },
  };
});
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
vi.mock('@/components/card-orcamento', () => ({ CardOrcamento: () => null }));
(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

import { chaveCargas, chaveResumo, useStore } from '@/lib/store';
import { resumirMes } from '@/lib/resumo-mes';
import { conciliacaoDoMes } from '@/lib/pendencias-calendario';
import { VisaoGeral } from '@/components/pages/visao-geral';

const MES = '2026-11';
const base = { banco: 'BB 1234-5', filial: 'Filial - X', empresaNome: 'ALFA', competencia: MES, valor: 100, status: 'pendente', origem: 'manual', formaPagamento: 'Boleto', centroCusto: '' };
// 8 transferências entre contas do grupo, pendentes, pagas em dias já passados (03 a 10/11).
const transferencias = Array.from({ length: 8 }, (_, i) => ({
  ...base, id: `t${i}`, item: `Transferência ${i}`, classificacao: i % 2 ? 'REPASSES ( D )' : 'REPASSES ( C )',
  planoContas: 'Transferencias bancarias entre filiais', valor: 50 + i, dataPagamento: `2026-11-0${3 + (i % 4)}`, dataVencimento: `2026-11-0${3 + (i % 4)}`, dataLancamento: `2026-11-0${3 + (i % 4)}`,
}));
// 2 receitas comuns conciliadas no mesmo dia.
const receitas = [1, 2].map(i => ({ ...base, id: `r${i}`, item: `Receita ${i}`, classificacao: 'RECEITAS', planoContas: 'Pix', status: 'conciliado', dataPagamento: '2026-11-05', dataVencimento: '2026-11-05', dataLancamento: '2026-11-05' }));
const todos: any[] = [...transferencias, ...receitas];

describe('Visão Geral · card "Conciliação" com o resumo bruto (transferências pendentes entram)', () => {
  beforeEach(() => {
    cleanup();
    const bruto = resumirMes(todos as any, MES, 'pagamento', 'pagamento');
    const brutoCompetencia = resumirMes(todos as any, MES, 'competencia', 'pagamento');
    useStore.setState({
      mesAno: MES, empresaSelecionada: 'Todas', dataReferencia: 'pagamento', empresas: [{ nome: 'ALFA' }] as any, bancos: [] as any,
      agregados: [], movimentos: [] as any,
      resumos: {
        [chaveResumo('pagamento', 'pagamento', MES)]: { status: 'ok', resumo: bruto },
        [chaveResumo('competencia', 'pagamento', MES)]: { status: 'ok', resumo: brutoCompetencia },
      },
      cargas: { [chaveCargas(MES)]: { status: 'ok', cargas: { transferencias: transferencias, emAberto: [], receitasFora: [], baseAbatimento: [], retiradas: [] } } },
    } as any);
  });

  it('o card conta as 8 transferências pendentes e bate com o aviso do Calendário (mesmo resumo bruto)', () => {
    render(<VisaoGeral onNavigate={() => {}} />);
    // Aviso do Calendário: conciliacaoDoMes sobre o resumo bruto do mês.
    const calendario = conciliacaoDoMes(resumirMes(todos as any, MES, 'pagamento', 'pagamento'), '2026-11-25');
    expect(calendario.pendentes).toBe(8);
    expect(calendario.pct).toBe(20); // 2 conciliadas de 10 pagas
    // Bloco do card "Conciliação" na tela (título + valor + subtítulo).
    let card: HTMLElement = screen.getByText('Conciliação');
    for (let i = 0; i < 4 && card.parentElement; i++) card = card.parentElement;
    expect(card.textContent).toContain(`${calendario.pct}%`);
    expect(card.textContent).toContain(`${calendario.pendentes} pendentes`);
  });
});
