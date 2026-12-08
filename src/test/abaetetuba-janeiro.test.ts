import { describe, it, expect, vi } from 'vitest';
import { conferirComPlanilha, filtroConta, resumoDiario, transferenciasInternas } from '@/lib/calendar-utils';
import { lerPlanilhaConferencia, referenciaDaPlanilha } from '@/components/conferencia-planilha';
import { CAMPOS } from '@/lib/importacao-planilha';
import type { ContaBancaria, Movimento } from '@/lib/types';

// Valores conferidos no banco para ABAETETUBA / 24863-0, janeiro/2026 (data de pagamento).
const ABAETE = 'ABAETETUBA / 24863-0';
const ACAI = 'AÇAILÂNDIA / 21754-9';
const BANCOS: ContaBancaria[] = [
  { id: 23, nome: ABAETE, empresaNome: 'RA', saldoInicial: 22802.31 },
  { id: 13, nome: ACAI, empresaNome: 'RA', saldoInicial: 0 },
];
let n = 0;
const mov = (banco: string, data: string, classificacao: string, valor: number, item = classificacao): Movimento => ({
  id: `m${++n}`, banco, dataLancamento: data, dataVencimento: data, dataPagamento: data, classificacao, valor, item, empresaNome: 'RA',
  planoContas: '', formaPagamento: '', centroCusto: '', filial: '', status: 'pendente',
});
const MOVS: Movimento[] = [
  mov(ABAETE, '2026-01-02', 'RECEITAS', 786.78), mov(ABAETE, '2026-01-02', 'DESPESAS FINANCEIRAS', 35.67),
  mov(ABAETE, '2026-01-05', 'RECEITAS', 2027.61), mov(ABAETE, '2026-01-05', 'DESPESAS FINANCEIRAS', 21.52, 'TARIFA BANCARIA LIQUIDACAO QRCODE PIX'),
  mov(ABAETE, '2026-01-05', 'REPASSES ( D )', 22802.31, 'TRANSF CC PARA CC PJ RA TELECOMUNICACOES LTDA'),
  mov(ACAI, '2026-01-05', 'REPASSES ( C )', 22802.31, 'TRANSF CC PARA CC PJ RA TELECOMUNICACOES LTDA. - SALDO 12/2025 - ABAETUBA'),
  mov(ABAETE, '2026-01-06', 'RECEITAS', 669.28), mov(ABAETE, '2026-01-06', 'DESPESAS FINANCEIRAS', 5.8), mov(ABAETE, '2026-01-06', 'DESPESAS FINANCEIRAS', 5.8),
];
const JAN = { dataInicial: '2026-01-01', dataFinal: '2026-01-31' };

describe('Abaetetuba, janeiro/2026 — visão da conta', () => {
  const { saldoAbertura, dias } = resumoDiario(MOVS, { ...JAN, saldoInicial: 22802.31, filtro: filtroConta(ABAETE) });
  it('saldo de abertura 22.802,31', () => expect(saldoAbertura).toBe(22802.31));
  it('dia 2: entradas 786,78; saídas 35,67; acumulado 23.553,42', () => expect(dias[1]).toMatchObject({ entradas: 786.78, saidas: 35.67, acumulado: 23553.42 }));
  it('dia 5: a transferência de 22.802,31 entra nas saídas (22.823,83) e o acumulado fica 2.757,20', () =>
    expect(dias[4]).toMatchObject({ entradas: 2027.61, saidas: 22823.83, acumulado: 2757.2, transferencias: 0 }));
  it('dia 6: saídas 11,60 (as duas linhas)', () => expect(dias[5].saidas).toBe(11.6));
});

describe('visão "Todas as contas": transferências entre contas do grupo', () => {
  it('o par REPASSES ( D ) / ( C ) é identificado; repasse sem par continua contando', () => {
    const externo = mov(ACAI, '2026-01-05', 'REPASSES ( C )', 999.49, 'TRANSF CC PARA CC OLIVEIRA ABREU');
    const ids = transferenciasInternas([...MOVS, externo]);
    expect(ids.size).toBe(2);
    expect(ids.has(externo.id)).toBe(false);
  });
  it('fica fora de entradas/saídas do dia, em linha separada, sem mudar resultado e acumulado', () => {
    const grupo = resumoDiario(MOVS, { ...JAN, saldoInicial: 22802.31, filtro: filtroConta(undefined, 'Todas', 'RA'), separarTransferencias: true });
    const somado = resumoDiario(MOVS, { ...JAN, saldoInicial: 22802.31, filtro: filtroConta(undefined, 'Todas', 'RA') });
    expect(grupo.dias[4]).toMatchObject({ entradas: 2027.61, saidas: 21.52, transferencias: 22802.31 });
    expect(grupo.dias[4].resultado).toBe(somado.dias[4].resultado);
    expect(grupo.dias[4].acumulado).toBe(somado.dias[4].acumulado);
  });
});

describe('conferência com a planilha da Programação', () => {
  const linha = (venc: string, cl: string, item: string, banco: string, valor: string, pag: string, l: number) =>
    ({ 'Data De Vencimento': venc, 'Classificação': cl, 'Plano de Contas': '', Item: item, 'Forma de Pagamento': '', Banco: banco, Competencia: '', Filial: '', Valor: valor, 'Data do Pagamento': pag, __LINHA: l });
  const planilha = (sem6 = false) => [{
    nome: 'Janeiro', cabecalhos: Object.values(CAMPOS), linhas: [
      linha('02/01/2026', 'RECEITAS', 'PIX', ABAETE, '786,78', '02/01/2026', 2),
      linha('02/01/2026', 'DESPESAS FINANCEIRAS', 'TARIFA', ABAETE, '35,67', '02/01/2026', 3),
      linha('05/01/2026', 'RECEITAS', 'PIX', ABAETE, '2.027,61', '05/01/2026', 4),
      linha('05/01/2026', 'DESPESAS FINANCEIRAS', 'TARIFA', ABAETE, '21,52', '05/01/2026', 5),
      linha('05/01/2026', 'REPASSES ( D )', 'TRANSF CC PARA CC PJ', ABAETE, '22.802,31', '05/01/2026', 6),
      linha('05/01/2026', 'REPASSES ( C )', 'TRANSF - SALDO ABAETUBA', ACAI, '22.802,31', '05/01/2026', 7),
      linha('06/01/2026', 'RECEITAS', 'PIX', ABAETE, '669,28', '06/01/2026', 8),
      linha('06/01/2026', 'DESPESAS FINANCEIRAS', 'TARIFA', ABAETE, '5,80', '06/01/2026', 9),
      ...(sem6 ? [] : [linha('06/01/2026', 'DESPESAS FINANCEIRAS', 'TARIFA', ABAETE, '5,80', '06/01/2026', 10)]),
    ],
  }];
  const opcoes = { ano: 2026, mes: 1, saldoAbertura: 22802.31, referencia: 'pagamento' as const, filtro: filtroConta(ABAETE), separarTransferencias: false };
  const app = resumoDiario(MOVS, { ...JAN, saldoInicial: 22802.31, filtro: filtroConta(ABAETE) }).dias;

  it('lê o formato da Programação e bate com o app dia a dia', () => {
    const lida = lerPlanilhaConferencia(planilha(), BANCOS);
    expect(lida.formato).toBe('programacao');
    const ref = referenciaDaPlanilha(lida, opcoes);
    expect(ref[4]).toMatchObject({ entradas: 2027.61, saidas: 22823.83, acumulado: 2757.2 });
    expect(conferirComPlanilha(app, ref).every(d => d.ok)).toBe(true);
  });

  it('acusa a diferença quando falta uma linha (dia 6)', () => {
    const ref = referenciaDaPlanilha(lerPlanilhaConferencia(planilha(true), BANCOS), opcoes);
    const dia6 = conferirComPlanilha(app, ref).find(d => d.data === '2026-01-06')!;
    expect(dia6.ok).toBe(false);
    expect(dia6.diferencas.saidas).toBe(5.8);
    // A diferença segue no acumulado dos dias seguintes, mas só o dia 6 é marcado.
    const conferencia = conferirComPlanilha(app, ref);
    expect(conferencia.filter(d => !d.ok).map(d => d.data)).toEqual(['2026-01-06']);
    expect(conferencia.find(d => d.data === '2026-01-20')!.diferencas.acumulado).toBe(-5.8); // app − planilha
  });

  it('planilha sem colunas reconhecidas não é lida (sem falso "todos os dias batem")', () => {
    const lida = lerPlanilhaConferencia([{ nome: 'X', cabecalhos: ['Coluna A', 'Valor total'], linhas: [{ 'Coluna A': 'x', 'Valor total': 10 }] }], BANCOS);
    expect(lida).toEqual({ formato: null, colunas: ['Coluna A', 'Valor total'] });
    expect(referenciaDaPlanilha(lida, opcoes)).toEqual([]);
  });

  it('conta sem linhas na planilha resulta em total zero (a tela mostra "Não consegui ler")', () => {
    const ref = referenciaDaPlanilha(lerPlanilhaConferencia(planilha(), BANCOS), { ...opcoes, filtro: filtroConta('MARABÁ / 28463-7') });
    expect(ref.reduce((s, r) => s + (r.entradas ?? 0) + (r.saidas ?? 0), 0)).toBe(0);
  });
});

describe('carga dos lançamentos (paginação)', () => {
  it('ordena por uma chave única e nunca perde nem repete lançamentos com o mesmo created_at', async () => {
    // 2.500 linhas do mês com o MESMO created_at (como uma importação). Sem id na ordem o "banco" devolve páginas
    // sobrepostas; com id no fim da ordem, páginas estáveis. Só o mês do topo é lido.
    const { criarSupabaseMemoria } = await import('./supabase-memoria');
    const mem = criarSupabaseMemoria({ paginaInstavelSemId: true });
    mem.tabelas.movimentos = Array.from({ length: 2500 }, (_, i) => ({ id: `id${String(i).padStart(5, '0')}`, created_at: '2026-10-30T23:40:48Z', dados: { valor: 1, dataPagamento: '2026-10-15', classificacao: 'RECEITAS' } }));
    vi.resetModules();
    vi.doMock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));
    vi.doMock('@/integrations/supabase/client', () => ({ supabase: mem.supabase }));
    const { useStore } = await import('@/lib/store');
    useStore.setState({ mesAno: '2026-10' } as any);
    await useStore.getState().loadSeedData();
    await useStore.getState().carregarPeriodo('pagamento', '2026-10');
    const ids = useStore.getState().periodos['pagamento:2026-10'].movimentos.map(m => m.id);
    expect(ids.length).toBe(2500);
    expect(new Set(ids).size).toBe(2500);
    vi.doUnmock('@/integrations/supabase/client');
    vi.doUnmock('@/lib/admin.functions');
  });
});
