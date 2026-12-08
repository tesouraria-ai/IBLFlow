import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup, waitFor, fireEvent } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

// Banco simulado por tabela; toda gravação fica registrada em sb.escritas.
const sb = vi.hoisted(() => ({ tabelas: {} as Record<string, any[]>, escritas: [] as string[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: null } }) },
    from: (t: string) => {
      let de = 0; let ate = 999;
      const escrever = (op: string) => () => { sb.escritas.push(`${op} ${t}`); return { eq: () => Promise.resolve({ error: null }), then: (ok: any) => Promise.resolve({ error: null }).then(ok) }; };
      const q: any = {
        select: () => q, order: () => q, ilike: () => q, eq: () => q,
        range: (a: number, b: number) => { de = a; ate = b; return q; }, limit: (n: number) => { de = 0; ate = n - 1; return q; }, gt: () => q,
        insert: escrever('insert'), update: escrever('update'), delete: escrever('delete'), upsert: escrever('upsert'),
        then: (ok: any) => Promise.resolve({ data: (sb.tabelas[t] ?? []).slice(de, ate + 1), error: null }).then(ok),
      };
      return q;
    },
  },
}));
const admin = vi.hoisted(() => ({ valor: false }));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => admin.valor, useUserEmail: () => 'x@x.com' }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));

import {
  atualizarLancamento, conferirNomes, criarLancamento, excluirLancamento, painelFichas, salvarAjuste, saldosDoMes, SemPermissao,
  validarOperacao, type Ficha, type LancamentoFicha,
} from '@/lib/fichas';
import { SOCIOS, limparCacheRetiradas } from '@/lib/retiradas';
import { useStore } from '@/lib/store';
import { Fichas } from '@/components/pages/fichas';

// As 8 fichas como estão gravadas em fichas_socios (31/08/2026).
const FICHAS_DO_BANCO = [
  { id: 1, nome: 'Leonardo Oliveira', saldo_inicial: 300000 }, { id: 2, nome: 'Edgar Oliveira Abreu', saldo_inicial: 100000 },
  { id: 3, nome: 'Victor Oliveira', saldo_inicial: 50000 }, { id: 4, nome: 'Marcia Maria', saldo_inicial: 50000 },
  { id: 5, nome: 'Marcos Abreu', saldo_inicial: 13559.58 }, { id: 6, nome: 'Edgar Ribeiro', saldo_inicial: 200000 },
  { id: 7, nome: 'Otavio Socorro Alves Santa Rosa', saldo_inicial: 6583.5 }, { id: 8, nome: 'Rodolfo Fiaschi Ricciardi', saldo_inicial: 6583.5 },
].map(f => ({ ...f, ativa: true }));
const FICHAS: Ficha[] = FICHAS_DO_BANCO.map(f => ({ id: f.id, nome: f.nome, saldoInicial: f.saldo_inicial, ativa: true }));
const saldoDe = (s: ReturnType<typeof saldosDoMes>, id: number) => s.find(x => x.ficha.id === id)!.saldo;
const soma = (s: ReturnType<typeof saldosDoMes>) => Math.round(s.reduce((t, x) => t + x.saldo, 0) * 100) / 100;
const lanc = (l: Partial<LancamentoFicha>): LancamentoFicha => ({ id: 1, data: '2026-09-10', competencia: '2026-09', tipo: 'credito', origemId: null, destinoId: 1, valor: 0, descricao: '', ...l });
const retirada = (plano: string, valor: number, pagamento: string, competencia = pagamento.slice(0, 7) || '2026-10'): Movimento => ({
  id: `m-${plano}-${valor}-${pagamento}`, classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: plano, valor, dataPagamento: pagamento,
  dataVencimento: pagamento || `${competencia}-10`, dataLancamento: pagamento || `${competencia}-10`, competencia, empresaNome: 'RA',
  banco: 'AÇAILÂNDIA / 21754-9', filial: 'Filial - Açailândia', item: 'retirada', formaPagamento: 'PIX', centroCusto: '', status: 'pendente',
} as Movimento);

beforeEach(() => { cleanup(); sb.escritas = []; sb.tabelas = {}; admin.valor = false; limparCacheRetiradas(); });

describe('saldo das fichas', () => {
  it('transferência não altera a soma total das fichas', () => {
    const antes = saldosDoMes(FICHAS, [], [], [], '2026-09');
    const depois = saldosDoMes(FICHAS, [lanc({ tipo: 'transferencia', origemId: 1, destinoId: 5, valor: 25000 })], [], [], '2026-09');
    expect(soma(depois)).toBe(soma(antes));
    expect(saldoDe(depois, 1)).toBe(275000);
    expect(saldoDe(depois, 5)).toBe(38559.58);
  });

  it('crédito aumenta só a ficha de destino', () => {
    const antes = saldosDoMes(FICHAS, [], [], [], '2026-09');
    const depois = saldosDoMes(FICHAS, [lanc({ tipo: 'credito', destinoId: 3, valor: 1234.56 })], [], [], '2026-09');
    for (const f of FICHAS) expect(saldoDe(depois, f.id)).toBe(Math.round((saldoDe(antes, f.id) + (f.id === 3 ? 1234.56 : 0)) * 100) / 100);
    // competência posterior ao mês não entra
    expect(saldoDe(saldosDoMes(FICHAS, [lanc({ destinoId: 3, valor: 10, competencia: '2026-10' })], [], [], '2026-09'), 3)).toBe(50000);
  });

  it('retirada executada reduz o saldo do sócio no mês e não altera nenhuma conta bancária', async () => {
    const contas = [{ id: 13, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', saldoInicial: 338601.29 }];
    useStore.setState({ bancos: contas as any });
    const copiaContas = JSON.stringify(useStore.getState().bancos);
    const movs = [
      retirada('Retirada Leonardo Oliveira', 10000, '2026-10-05'),
      retirada('Retirada Leonardo Oliveira', 3000, ''),                 // a executar: não reduz o saldo
      retirada('Retirada Leonardo Oliveira', 999, '2026-08-20'),        // antes do saldo inicial de 31/08: não entra
      retirada('Retirada Leonardo Oliveira', 500, '2026-11-02'),        // depois do fim de outubro
      retirada('Retirada Leonardo Oliveira Filho', 700, '2026-10-06'),  // nome diferente: não é desta ficha
    ];
    const copiaMovs = JSON.stringify(movs);
    const set = saldosDoMes(FICHAS, [], [], movs, '2026-09');
    const out = saldosDoMes(FICHAS, [], [], movs, '2026-10');
    expect(saldoDe(set, 1)).toBe(300000);
    expect(saldoDe(out, 1)).toBe(290000);
    expect(out.filter(s => s.ficha.id !== 1).every(s => s.saldo === s.ficha.saldoInicial)).toBe(true);
    expect(saldoDe(saldosDoMes(FICHAS, [], [], movs, '2026-11'), 1)).toBe(289500);
    // Painel: saldo do mês 300.000, já retirado 10.000, disponível 290.000, a executar 3.000, após provisão 287.000
    expect(painelFichas(out)[0]).toEqual({ nome: 'Leonardo Oliveira', saldoMes: 300000, jaRetirado: 10000, disponivel: 290000, aExecutar: 3000, aposProvisao: 287000 });
    expect(JSON.stringify(useStore.getState().bancos)).toBe(copiaContas);
    expect(JSON.stringify(movs)).toBe(copiaMovs);
    expect(sb.escritas).toEqual([]);
  });

  it('ajuste do mês altera só o mês selecionado', () => {
    const ajustes = [{ fichaId: 2, competencia: '2026-10', ajuste: -1500 }];
    const out = saldosDoMes(FICHAS, [], ajustes, [], '2026-10');
    const s2 = out.find(s => s.ficha.id === 2)!;
    expect([s2.calculado, s2.ajuste, s2.saldo]).toEqual([100000, -1500, 98500]);
    expect(saldoDe(saldosDoMes(FICHAS, [], ajustes, [], '2026-09'), 2)).toBe(100000);
    expect(saldoDe(saldosDoMes(FICHAS, [], ajustes, [], '2026-11'), 2)).toBe(100000);
    expect(out.filter(s => s.ficha.id !== 2).every(s => s.ajuste === 0)).toBe(true);
  });

  it('painel destaca disponível após provisão negativo', () => {
    const out = saldosDoMes(FICHAS, [], [], [retirada('Retirada Marcos Abreu', 13000, '2026-10-01'), retirada('Retirada Marcos Abreu', 1000, '')], '2026-10');
    const marcos = painelFichas(out).find(l => l.nome === 'Marcos Abreu')!;
    expect(marcos.disponivel).toBe(559.58);
    expect(marcos.aposProvisao).toBe(-440.42);
  });

  it('valida a operação: valor positivo, origem diferente do destino, competência válida', () => {
    const base = { data: '2026-09-10', competencia: '2026-09', valor: 10, descricao: '' };
    expect(validarOperacao({ ...base, tipo: 'credito', destinoId: 1 })).toEqual([]);
    expect(validarOperacao({ ...base, tipo: 'transferencia', origemId: 1, destinoId: 1 })).toContain('A origem deve ser diferente do destino.');
    expect(validarOperacao({ ...base, tipo: 'transferencia', destinoId: 2 })).toContain('Escolha a ficha de origem.');
    expect(validarOperacao({ ...base, tipo: 'credito', destinoId: 1, valor: -5 })).toContain('Informe um valor válido');
    expect(validarOperacao({ ...base, tipo: 'credito', destinoId: 1, competencia: '09/2026' })).toEqual([]); // MM/AAAA é aceito e gravado como AAAA-MM
    expect(validarOperacao({ ...base, tipo: 'credito', destinoId: 1, competencia: '13/2026' })).toContain('Competência inválida (use AAAA-MM ou MM/AAAA).');
  });
});

describe('nomes das fichas', () => {
  it('os 8 nomes das fichas batem com os 8 nomes da lista de retiradas', () => {
    expect(FICHAS.map(f => f.nome).sort()).toEqual([...SOCIOS].sort());
    expect(conferirNomes(FICHAS, SOCIOS)).toEqual({ faltamNasFichas: [], foraDaLista: [] });
    expect(conferirNomes([...FICHAS.slice(1), { nome: 'Fulano' }], SOCIOS)).toEqual({ faltamNasFichas: ['Leonardo Oliveira'], foraDaLista: ['Fulano'] });
  });
});

describe('permissão', () => {
  const op = { tipo: 'credito' as const, destinoId: 1, data: '2026-09-10', competencia: '2026-09', valor: 100, descricao: 'x' };

  it('usuário comum não consegue criar nem alterar lançamentos (nem ajustes)', async () => {
    await expect(criarLancamento(op, false)).rejects.toBeInstanceOf(SemPermissao);
    await expect(atualizarLancamento(1, op, false)).rejects.toBeInstanceOf(SemPermissao);
    await expect(excluirLancamento(1, false)).rejects.toBeInstanceOf(SemPermissao);
    await expect(salvarAjuste(1, '2026-09', 10, false)).rejects.toBeInstanceOf(SemPermissao);
    expect(sb.escritas).toEqual([]);
  });

  it('administrador grava', async () => {
    await criarLancamento(op, true);
    await salvarAjuste(1, '2026-09', 10, true);
    expect(sb.escritas).toEqual(['insert fichas_lancamentos', 'upsert fichas_ajustes_mes']);
  });

  it('tela: usuário comum vê as fichas, sem "Nova operação", edição, exclusão nem campo de ajuste', async () => {
    sb.tabelas = {
      fichas_socios: FICHAS_DO_BANCO,
      fichas_lancamentos: [{ id: 7, data: '2026-09-15', competencia: '2026-09', tipo: 'credito', ficha_origem_id: null, ficha_destino_id: 4, valor: 500, descricao: 'aporte' }],
      fichas_ajustes_mes: [],
    };
    useStore.setState({ mesAno: '2026-09' });
    render(<Fichas />);
    const tabela = await screen.findByRole('table', { name: 'Fichas dos sócios' });
    await waitFor(() => expect(within(tabela).getAllByRole('row')).toHaveLength(1 + 8 + 1));
    expect(within(tabela).getByText('Marcia Maria').closest('tr')!.querySelector('[data-saldo]')!.textContent).toContain('50.500,00');
    expect(screen.queryByRole('button', { name: /Nova operação/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Editar lançamento' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Excluir lançamento' })).toBeNull();
    expect(screen.queryByLabelText(/Ajuste do mês de/)).toBeNull();
    expect(screen.getByRole('table', { name: 'Histórico de lançamentos das fichas' }).textContent).toContain('aporte');
  });

  it('tela: administrador lança uma transferência', async () => {
    admin.valor = true;
    sb.tabelas = { fichas_socios: FICHAS_DO_BANCO, fichas_lancamentos: [], fichas_ajustes_mes: [] };
    useStore.setState({ mesAno: '2026-09' });
    render(<Fichas />);
    await within(await screen.findByRole('table', { name: 'Fichas dos sócios' })).findByText('Leonardo Oliveira');
    fireEvent.click(screen.getByRole('button', { name: /Nova operação/ }));
    const dlg = screen.getByRole('dialog', { name: 'Nova operação' });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Transferência' }));
    fireEvent.change(within(dlg).getByLabelText('Ficha de origem'), { target: { value: '1' } });
    fireEvent.change(within(dlg).getByLabelText('Ficha de destino'), { target: { value: '1' } });
    fireEvent.change(within(dlg).getByLabelText('Valor'), { target: { value: '100' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Salvar' }));
    expect(within(dlg).getByText('A origem deve ser diferente do destino.')).toBeTruthy();
    expect(sb.escritas).toEqual([]);
    fireEvent.change(within(dlg).getByLabelText('Ficha de destino'), { target: { value: '2' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(sb.escritas).toEqual(['insert fichas_lancamentos']));
  });
});

describe('painel Retiradas', () => {
  it('mostra a seção "Fichas dos sócios" acima da matriz e destaca em vermelho o disponível após provisão negativo', async () => {
    const { Retiradas } = await import('@/components/pages/retiradas');
    sb.tabelas = {
      fichas_socios: FICHAS_DO_BANCO, fichas_lancamentos: [], fichas_ajustes_mes: [],
      movimentos: [retirada('Retirada Marcos Abreu', 13000, '2026-10-01'), retirada('Retirada Marcos Abreu', 1000, '')].map((d, i) => ({ id: i + 1, dados: d })),
    };
    useStore.setState({ mesAno: '2026-10' });
    render(<Retiradas />);
    const tabela = await screen.findByRole('table', { name: 'Saldo das fichas no mês' });
    await waitFor(() => expect(within(tabela).getByText('Marcos Abreu')).toBeTruthy());
    const linha = within(tabela).getByText('Marcos Abreu').closest('tr')!;
    expect(linha.textContent).toContain('13.559,58');   // saldo do mês
    expect(linha.textContent).toContain('559,58');      // disponível
    const apos = linha.querySelector('[data-apos-provisao]')!;
    expect(apos.getAttribute('data-apos-provisao')).toBe('negativo');
    expect(apos.className).toContain('text-red-600');
    expect(within(tabela).getByText('Leonardo Oliveira').closest('tr')!.querySelector('[data-apos-provisao]')!.getAttribute('data-apos-provisao')).toBe('ok');
    // acima da matriz
    const matriz = screen.getByRole('table', { name: 'Total de retiradas por centro e sócio' });
    expect(tabela.compareDocumentPosition(matriz) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
