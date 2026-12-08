import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup, waitFor, fireEvent } from '@testing-library/react';
import type { Movimento } from '@/lib/types';

const sb = vi.hoisted(() => ({ tabelas: {} as Record<string, any[]> }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: null } }) },
    from: (t: string) => {
      let de = 0; let ate = 999;
      const q: any = {
        select: () => q, order: () => q, ilike: () => q, eq: () => q,
        range: (a: number, b: number) => { de = a; ate = b; return q; }, limit: (n: number) => { de = 0; ate = n - 1; return q; }, gt: () => q,
        then: (ok: any) => Promise.resolve({ data: (sb.tabelas[t] ?? []).slice(de, ate + 1), error: null }).then(ok),
      };
      return q;
    },
  },
}));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => false, useUserEmail: () => 'x@x.com' }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));

import { competenciaDoLancamento, exibirCompetencia, mesmaCompetencia, normalizarCompetencia } from '@/lib/competencia';
import { painelFichas, saldosDoMes, type Ficha, type LancamentoFicha } from '@/lib/fichas';
import { filtrarAnalitico, limparCacheRetiradas, montarMatriz, retiradasDoPeriodo } from '@/lib/retiradas';
import { useStore } from '@/lib/store';
import { Fichas } from '@/components/pages/fichas';
import { Retiradas } from '@/components/pages/retiradas';

// ---- Dados de 09/2026 como estão no banco (competência "2026-09", status "pendente", todas com data de pagamento) ----
let n = 0;
const ret = (socio: string, valor: number, pagamento: string, banco = 'AÇAILÂNDIA / 21754-9', empresaNome = 'RA', competencia = '2026-09'): Movimento => ({
  id: `r${++n}`, classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: `Retirada ${socio}`, valor, dataPagamento: pagamento,
  dataVencimento: pagamento || '2026-09-30', dataLancamento: pagamento || '2026-09-30', competencia, empresaNome, banco,
  filial: '', item: 'retirada', formaPagamento: 'PIX', centroCusto: '', status: 'pendente',
} as Movimento);
const LEONARDO: [number, string, string, string][] = [
  [2284.6, '2026-09-02', 'AUGUSTO CORREA / 26809-7', 'LA'], [1080, '2026-09-04', 'ATALAIA / 38827-0', 'ATALAIA'],
  [1844.32, '2026-09-04', 'AUGUSTO CORREA / 26809-7', 'LA'], [500, '2026-09-04', 'AUGUSTO CORREA / 26809-7', 'LA'],
  [4331.47, '2026-09-09', 'AÇAILÂNDIA / 21754-9', 'RA'], [3260.48, '2026-09-10', 'BRAGANÇA / 38370-8', 'M2'],
  [39925.15, '2026-09-10', 'AÇAILÂNDIA / 21754-9', 'RA'], [1462.04, '2026-09-11', 'PARAGOMINAS (IBL) / 14455-0', 'IBL NET'],
  [24983.74, '2026-09-11', 'AUGUSTO CORREA / 26809-7', 'LA'], [300.66, '2026-09-11', 'SANTA IZABEL / 28397-5', 'RA'],
  [3000, '2026-09-11', 'SANTA IZABEL / 28397-5', 'RA'], [4197.41, '2026-09-11', 'AUGUSTO CORREA / 26809-7', 'LA'],
  [7500, '2026-09-11', 'AÇAILÂNDIA / 21754-9', 'RA'], [1350, '2026-09-15', 'AÇAILÂNDIA / 21754-9', 'RA'],
  [5666.66, '2026-09-15', 'IMPERATRIZ / 40983-9', 'RA'], [1433.82, '2026-09-17', 'DOM ELISEU / 29270-2', 'VE'],
  [12009.4, '2026-09-22', 'CASTANHAL / 32334-9', 'OLIVEIRA'],      // Castanhal: continua "Retirada Leonardo Oliveira"
  [433.59, '2026-09-29', 'BRAGANÇA / 38370-8', 'M2'], [1433.82, '2026-09-30', 'Ficha Sócio', 'OLIVEIRA'],
  [146693, '2026-09-30', 'AÇAILÂNDIA / 21754-9', 'RA'],
  [13368, '2026-10-01', 'CAPANEMA / 32441-8', 'ML NET'],            // Capanema: retirada do Leonardo, competência 09 paga em 01/10
  [8105, '2026-10-01', 'AUGUSTO CORREA / 26809-7', 'LA'],
];
const SETEMBRO: Movimento[] = [
  ...LEONARDO.map(([v, p, b, e]) => ret('Leonardo Oliveira', v, p, b, e)),
  ...[20000, 20000, 15000, 15000, 15000, 10000, 10000, 8728.45].map(v => ret('Edgar Oliveira Abreu', v, '2026-09-12')), // 8 = 113.728,45
  ...Array.from({ length: 17 }, (_, i) => ret('Edgar Ribeiro', i < 16 ? 3000 : 4063.16, '2026-09-14')),               // 17 = 52.063,16
  ...Array.from({ length: 12 }, (_, i) => ret('Victor Oliveira', i < 11 ? 3500 : 4718.81, '2026-09-18')),             // 12 = 43.218,81
  ret('Marcia Maria', 4234.91, '2026-09-20'),
  ret('Marcos Abreu', 10000, '2026-09-21', 'CAPANEMA / 32441-8', 'ML NET'), ret('Marcos Abreu', 3559.58, '2026-10-01', 'CAPANEMA / 32441-8', 'ML NET'),
];
const FICHAS_DB = [
  [1, 'Leonardo Oliveira', 300000], [2, 'Edgar Oliveira Abreu', 100000], [3, 'Victor Oliveira', 50000], [4, 'Marcia Maria', 50000],
  [5, 'Marcos Abreu', 13559.58], [6, 'Edgar Ribeiro', 200000], [7, 'Otavio Socorro Alves Santa Rosa', 6583.5], [8, 'Rodolfo Fiaschi Ricciardi', 6583.5],
].map(([id, nome, saldo_inicial]) => ({ id, nome, saldo_inicial, ativa: true }));
const FICHAS: Ficha[] = FICHAS_DB.map(f => ({ id: f.id as number, nome: f.nome as string, saldoInicial: f.saldo_inicial as number, ativa: true }));
// Créditos de 09/2026 já sem os errados (o de R$ 7.500 "APENAS EXECUÇÃO" removido)
const CREDITOS_DB = [[2, 4500], [3, 2250], [6, 1500]].map(([id, valor]) => ({ id, data: '2026-09-15', competencia: '2026-09', tipo: 'credito', ficha_origem_id: null, ficha_destino_id: 6, valor, descricao: 'aluguel' }));
const CREDITOS: LancamentoFicha[] = CREDITOS_DB.map(c => ({ id: c.id, data: c.data, competencia: c.competencia, tipo: 'credito', origemId: null, destinoId: 6, valor: c.valor, descricao: '' }));
const ESPERADO: Record<string, number> = {
  'Leonardo Oliveira': 14836.84, 'Edgar Oliveira Abreu': -13728.45, 'Edgar Ribeiro': 156186.84, 'Victor Oliveira': 6781.19,
  'Marcia Maria': 45765.09, 'Marcos Abreu': 0, 'Otavio Socorro Alves Santa Rosa': 6583.5, 'Rodolfo Fiaschi Ricciardi': 6583.5,
};
const soma = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100;

beforeEach(() => { cleanup(); limparCacheRetiradas(); sb.tabelas = {}; });

describe('competência em formato único (src/lib/competencia.ts)', () => {
  it('aceita AAAA-MM e MM/AAAA e compara sempre em AAAA-MM', () => {
    expect(normalizarCompetencia('2026-09')).toBe('2026-09');
    expect(normalizarCompetencia('09/2026')).toBe('2026-09');
    expect(normalizarCompetencia('9/2026')).toBe('2026-09');
    expect(normalizarCompetencia('2026/9')).toBe('2026-09');
    expect(normalizarCompetencia('2026-09-30')).toBe('2026-09');
    expect(normalizarCompetencia('13/2026')).toBe('');
    expect(exibirCompetencia('2026-09')).toBe('09/2026');
    expect(mesmaCompetencia('09/2026', '2026-09')).toBe(true);
    expect(competenciaDoLancamento({ competencia: '09/2026', dataPagamento: '2026-10-01' })).toBe('2026-09');
    expect(competenciaDoLancamento({ dataPagamento: '2026-10-01' })).toBe('2026-10');
  });
});

describe('retiradas de 09/2026 por competência', () => {
  it.each(['2026-09', '09/2026'])('seletor "%s": as 22 retiradas do Leonardo somam 285.163,16 (matriz e analítico)', mes => {
    const linhas = retiradasDoPeriodo(SETEMBRO, mes);
    const leo = filtrarAnalitico(linhas, { busca: '', socio: 'Leonardo Oliveira', centro: '', situacao: 'todas', de: '', ate: '' });
    expect(leo).toHaveLength(22);
    expect(soma(leo.map(l => l.valor))).toBe(285163.16);
    const matriz = montarMatriz(linhas, 'todas');
    expect(matriz.porSocio['Leonardo Oliveira']).toEqual({ executado: 285163.16, aExecutar: 0 });
    expect(matriz.total.executado).toBe(511968.07);
    expect(linhas).toHaveLength(SETEMBRO.length);
  });

  it('competência 09 paga em 01/10 entra em 09 (não em 10); o status "pendente" não importa', () => {
    const capanema = ret('Leonardo Oliveira', 13368, '2026-10-01', 'CAPANEMA / 32441-8', 'ML NET');
    expect(capanema.status).toBe('pendente');
    expect(retiradasDoPeriodo([capanema], '09/2026')[0].situacao).toBe('Executada');
    expect(retiradasDoPeriodo([capanema], '2026-10')).toEqual([]);
    const s9 = saldosDoMes(FICHAS, [], [], [capanema], '2026-09').find(s => s.ficha.id === 1)!;
    expect([s9.retiradoNoMes, s9.saldo]).toEqual([13368, 286632]);
  });

  it('sem data de pagamento aparece em "A executar" (matriz e painel), sem reduzir o saldo', () => {
    const prov = ret('Victor Oliveira', 1000, '');
    const linhas = retiradasDoPeriodo([prov], '2026-09');
    expect(linhas[0].situacao).toBe('A executar');
    expect(montarMatriz(linhas, 'todas').porSocio['Victor Oliveira']).toEqual({ executado: 0, aExecutar: 1000 });
    const p = painelFichas(saldosDoMes(FICHAS, [], [], [prov], '2026-09')).find(l => l.nome === 'Victor Oliveira')!;
    expect(p).toMatchObject({ saldoMes: 50000, jaRetirado: 0, aExecutar: 1000, aposProvisao: 49000 });
  });

  it.each(['2026-09', '09/2026'])('saldos de "%s": valores esperados por sócio e total 223.008,51', mes => {
    const s = saldosDoMes(FICHAS, CREDITOS, [], SETEMBRO, mes);
    expect(Object.fromEntries(s.map(x => [x.ficha.nome, x.saldo]))).toEqual(ESPERADO);
    expect(soma(s.map(x => x.saldo))).toBe(223008.51);
    expect(soma(s.map(x => x.retiradoNoMes))).toBe(511968.07);
    const leo = painelFichas(s).find(l => l.nome === 'Leonardo Oliveira')!;
    expect(leo).toEqual({ nome: 'Leonardo Oliveira', saldoMes: 300000, jaRetirado: 285163.16, disponivel: 14836.84, aExecutar: 0, aposProvisao: 14836.84 });
    const edgar = painelFichas(s).find(l => l.nome === 'Edgar Oliveira Abreu')!;
    expect(edgar.disponivel).toBe(-13728.45); // negativo, sem limitar a zero
  });
});

describe('telas Fichas e Retiradas em 09/2026', () => {
  const dadosDoBanco = () => {
    sb.tabelas = {
      fichas_socios: FICHAS_DB, fichas_lancamentos: CREDITOS_DB, fichas_ajustes_mes: [],
      movimentos: SETEMBRO.map((d, i) => ({ id: i + 1, dados: d })),
    };
  };

  it('Fichas com a competência "09/2026": saldos esperados; Edgar Oliveira negativo em vermelho', async () => {
    dadosDoBanco();
    useStore.setState({ mesAno: '09/2026' });
    render(<Fichas />);
    const tabela = await screen.findByRole('table', { name: 'Fichas dos sócios' });
    await waitFor(() => expect(within(tabela).getByText('Leonardo Oliveira').closest('tr')!.querySelector('[data-saldo]')!.textContent).toContain('14.836,84'));
    const edgar = within(tabela).getByText('Edgar Oliveira Abreu').closest('tr')!.querySelector('[data-saldo]')!;
    expect(edgar.textContent).toMatch(/-\s*R\$\s*13\.728,45|R\$\s*-\s*13\.728,45/);
    expect(edgar.className).toContain('text-red-600');
    expect(tabela.querySelector('[data-total-fichas]')!.textContent).toContain('223.008,51');
    expect(screen.queryByText(/pagas de 01\/09/)).toBeNull();
    expect(screen.getByText(/Só o próprio mês \(por competência\)/)).toBeTruthy();
  });

  it('Retiradas com a competência "2026-09": painel, matriz e analítico mostram as 22 linhas do Leonardo (285.163,16)', async () => {
    dadosDoBanco();
    useStore.setState({ mesAno: '2026-09' });
    render(<Retiradas />);
    const matriz = await screen.findByRole('table', { name: 'Total de retiradas por centro e sócio' });
    await waitFor(() => expect(matriz.querySelector('[data-total-socio="Leonardo Oliveira"]')!.textContent).toContain('285.163,16'));
    expect(matriz.querySelector('[data-total-geral]')!.textContent).toContain('511.968,07');
    const painel = screen.getByRole('table', { name: 'Saldo das fichas no mês' });
    await waitFor(() => expect(within(painel).getByText('Leonardo Oliveira').closest('tr')!.textContent).toContain('285.163,16'));
    expect(within(painel).getByText('Edgar Oliveira Abreu').closest('tr')!.querySelector('[data-apos-provisao]')!.getAttribute('data-apos-provisao')).toBe('negativo');
    fireEvent.change(screen.getByLabelText('Sócio'), { target: { value: 'Leonardo Oliveira' } });
    const analitico = screen.getByRole('table', { name: 'Analítico de retiradas' });
    expect(analitico.querySelectorAll('tbody tr[data-situacao="Executada"]')).toHaveLength(22);
    expect(screen.queryByText('Nenhuma retirada no período.')).toBeNull();
  });
});
