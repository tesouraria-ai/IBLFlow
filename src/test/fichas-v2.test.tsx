import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import type { ContaBancaria, Movimento } from '@/lib/types';
import type { XlsxSheetData } from '@/lib/xlsx-parser';

const sb = vi.hoisted(() => ({ tabelas: {} as Record<string, any[]>, inseridos: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u-admin' } } }) },
    from: (t: string) => {
      const q: any = {
        select: () => q, order: () => q, ilike: () => q, eq: () => q, range: () => q,
        insert: (linhas: any) => { sb.inseridos.push({ t, linhas }); return Promise.resolve({ error: null }); },
        upsert: (linha: any) => { sb.inseridos.push({ t, linhas: linha }); return Promise.resolve({ error: null }); },
        then: (ok: any) => Promise.resolve({ data: sb.tabelas[t] ?? [], error: null }).then(ok),
      };
      return q;
    },
  },
}));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x@x.com' }));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));

import { criarLancamento, gravarCreditosDeFicha, painelFichas, salvarAjuste, saldosDoMes, ultimosMeses, type Ficha, type LancamentoFicha } from '@/lib/fichas';
import { SeletorCompetencia } from '@/components/pages/fichas';
import { aplicarEscolhas, converterPlanilha, creditosDeFicha, criarCasadorDeBancos, CAMPOS } from '@/lib/importacao-planilha';
import { filtroConta } from '@/lib/calendar-utils';
import { contaDeTodasEmpresas, contaPertenceEmpresa, contasSemDuplicarInativas, saldoInicialNoContexto } from '@/lib/utils';
import { bancosDaEmpresa } from '@/lib/opcoes-edicao';
import { ehContaFicha, socioIndicado, SOCIOS } from '@/lib/socios';

const FICHAS: Ficha[] = SOCIOS.map((nome, i) => ({ id: i + 1, nome, saldoInicial: [300000, 100000, 50000, 50000, 200000, 6583.5, 6583.5, 13559.58][i], ativa: true }));
const id = (nome: string) => FICHAS.find(f => f.nome === nome)!.id;
const saldo = (mes: string, l: LancamentoFicha[] = [], a: any[] = [], m: Movimento[] = []) => Object.fromEntries(saldosDoMes(FICHAS, l, a, m, mes).map(s => [s.ficha.nome, s.saldo]));
const lanc = (x: Partial<LancamentoFicha>): LancamentoFicha => ({ id: 1, data: '2026-09-10', competencia: '2026-09', tipo: 'credito', origemId: null, destinoId: 1, valor: 0, descricao: '', ...x });
const mov = (x: Partial<Movimento>): Movimento => ({ id: `m${Math.random()}`, classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: '', valor: 0, dataPagamento: '', dataVencimento: '2026-10-10',
  dataLancamento: '2026-10-10', competencia: '2026-10', empresaNome: 'RA', banco: 'AÇAILÂNDIA / 21754-9', filial: '', item: '', formaPagamento: '', centroCusto: '', status: 'pendente', ...x } as Movimento);

beforeEach(() => { cleanup(); sb.tabelas = {}; sb.inseridos = []; });
afterEach(() => { vi.useRealTimers(); });

describe('competência em lista', () => {
  it('12 meses a partir do mês atual, do mais recente ao mais antigo, no formato AAAA-MM', () => {
    const meses = ultimosMeses(12, new Date(2026, 10, 2));
    expect(meses).toHaveLength(12);
    expect(meses[0]).toBe('2026-11');
    expect(meses[11]).toBe('2025-12');
    expect(meses.every(m => /^\d{4}-\d{2}$/.test(m))).toBe(true);
    expect([...meses].sort().reverse()).toEqual(meses);
  });

  it('o seletor mostra os 12 meses (nov/2026 → dez/2025) e mantém um valor antigo já gravado', () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 10, 2, 12));
    render(<SeletorCompetencia value="2026-11" onChange={() => {}} rotulo="Competência" />);
    const opcoes = within(screen.getByLabelText('Competência')).getAllByRole('option').map(o => (o as HTMLOptionElement).value);
    expect(opcoes[0]).toBe('2026-11'); expect(opcoes[11]).toBe('2025-12'); expect(opcoes).toHaveLength(12);
    cleanup();
    render(<SeletorCompetencia value="2025-06" onChange={() => {}} rotulo="Competência" />);
    expect(within(screen.getByLabelText('Competência')).getAllByRole('option')).toHaveLength(13);
  });
});

describe('saldo por competência', () => {
  const L = [
    lanc({ id: 1, tipo: 'credito', destinoId: id('Edgar Ribeiro'), valor: 5000, competencia: '2026-09' }),
    lanc({ id: 2, tipo: 'transferencia', origemId: id('Leonardo Oliveira'), destinoId: id('Victor Oliveira'), valor: 20000, competencia: '2026-10' }),
    lanc({ id: 3, tipo: 'credito', destinoId: id('Marcia Maria'), valor: 700, competencia: '2026-11' }),
  ];
  const M = [
    // classificação "Retirada <nome>", paga pelo banco: debita a ficha
    mov({ classificacao: 'Retirada Victor Oliveira', planoContas: 'Outros', valor: 3000, dataPagamento: '2026-10-15' }),
    // plano "Retirada <nome>"
    mov({ planoContas: 'Retirada Edgar Ribeiro', valor: 1000, dataPagamento: '2026-09-20', competencia: '2026-09' }),
    // a executar: não debita
    mov({ planoContas: 'Retirada Edgar Ribeiro', valor: 400, dataPagamento: '', competencia: '2026-10' }),
  ];
  const A = [{ fichaId: id('Marcos Abreu'), competencia: '2026-10', ajuste: 440.42 }];

  it('setembro, outubro e novembro', () => {
    expect(saldo('2026-09', L, A, M)).toMatchObject({ 'Edgar Ribeiro': 204000, 'Leonardo Oliveira': 300000, 'Victor Oliveira': 50000, 'Marcos Abreu': 13559.58 });
    expect(saldo('2026-10', L, A, M)).toMatchObject({ 'Edgar Ribeiro': 204000, 'Leonardo Oliveira': 280000, 'Victor Oliveira': 67000, 'Marcos Abreu': 14000, 'Marcia Maria': 50000 });
    expect(saldo('2026-11', L, A, M)).toMatchObject({ 'Leonardo Oliveira': 280000, 'Victor Oliveira': 67000, 'Marcos Abreu': 13559.58, 'Marcia Maria': 50700 });
  });

  it('calculado e ajuste aparecem separados; o ajuste é só do mês', () => {
    const out = saldosDoMes(FICHAS, L, A, M, '2026-10').find(s => s.ficha.nome === 'Marcos Abreu')!;
    expect([out.calculado, out.ajuste, out.saldo]).toEqual([13559.58, 440.42, 14000]);
  });
});

describe('disponível após provisão', () => {
  it('saldo do mês − já retirado = disponível; disponível − a executar = após provisão', () => {
    const M = [
      mov({ planoContas: 'Retirada Rodolfo Fiaschi Ricciardi', valor: 5000, dataPagamento: '2026-10-05' }),
      mov({ planoContas: 'Retirada Rodolfo Fiaschi Ricciardi', valor: 1000, dataPagamento: '2026-09-30', competencia: '2026-09' }), // mês anterior
      mov({ planoContas: 'Retirada Rodolfo Fiaschi Ricciardi', valor: 800, dataPagamento: '' }),
      mov({ planoContas: 'Retirada Rodolfo Fiaschi Ricciardi', valor: 999, dataPagamento: '', competencia: '2026-11' }), // provisão de outro mês
    ];
    const linha = painelFichas(saldosDoMes(FICHAS, [], [], M, '2026-10')).find(l => l.nome === 'Rodolfo Fiaschi Ricciardi')!;
    // saldo do mês = 6.583,50 − 1.000 (setembro) = 5.583,50 antes das retiradas de outubro
    expect(linha).toEqual({ nome: 'Rodolfo Fiaschi Ricciardi', saldoMes: 5583.5, jaRetirado: 5000, disponivel: 583.5, aExecutar: 800, aposProvisao: -216.5 });
    expect(linha.disponivel).toBe(Math.round((linha.saldoMes - linha.jaRetirado) * 100) / 100);
    expect(linha.aposProvisao).toBe(Math.round((linha.disponivel - linha.aExecutar) * 100) / 100);
  });
});

describe('contas "Todas" (Dinheiro e Ficha Sócio)', () => {
  const BANCOS: ContaBancaria[] = [
    { id: 100, nome: 'Dinheiro', tipo: 'caixa', empresaNome: 'Todas', saldoInicial: 1000 },
    { id: 104, nome: 'Dinheiro', tipo: 'caixa', empresaNome: 'RA', saldoInicial: 50, ativa: false },
    { id: 108, nome: 'Dinheiro', tipo: 'caixa', empresaNome: 'IBL NET', saldoInicial: 60, ativa: false },
    { id: 143, nome: 'Ficha Sócio', tipo: 'ficha', empresaNome: 'Todas', saldoInicial: 0 },
    { id: 13, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', saldoInicial: 0 },
    { id: 2, nome: 'IMPERATRIZ / 5153-5', empresaNome: 'IBL NET', saldoInicial: 0 },
  ];

  it('aparecem em todos os contextos de empresa; os "Dinheiro" inativos não', () => {
    expect(contaDeTodasEmpresas(BANCOS[0])).toBe(true);
    for (const e of ['RA', 'IBL NET', 'M2', 'Todas']) {
      expect(contaPertenceEmpresa(BANCOS[0], e)).toBe(true);
      expect(contaPertenceEmpresa(BANCOS[3], e)).toBe(true);
    }
    expect(contaPertenceEmpresa(BANCOS[5], 'RA')).toBe(false);
    expect(bancosDaEmpresa(BANCOS, 'RA').map(b => b.id).sort((a, b) => a - b)).toEqual([13, 100, 143]);
    expect(contasSemDuplicarInativas(BANCOS).map(b => b.id)).toEqual([100, 143, 13, 2]);
  });

  it('entradas e saídas filtradas pela empresa do lançamento, não pela da conta', () => {
    const movs = [
      mov({ banco: 'Dinheiro', empresaNome: 'RA', classificacao: 'RECEITAS', valor: 100, dataPagamento: '2026-10-01' }),
      mov({ banco: 'Dinheiro', empresaNome: 'IBL NET', classificacao: 'DESPESAS', valor: 40, dataPagamento: '2026-10-01' }),
      mov({ banco: 'CAIXA DINHEIRO', empresaNome: 'RA', classificacao: 'DESPESAS', valor: 7, dataPagamento: '2026-10-02' }),
      mov({ banco: 'Ficha Sócio', empresaNome: 'M2', classificacao: 'DESPESAS', valor: 900, dataPagamento: '2026-10-03' }),
    ];
    const ids = (banco: string, empresa: string) => movs.filter(filtroConta(banco, 'Todas', empresa)).map(m => m.valor);
    expect(ids('Dinheiro', 'Todas')).toEqual([100, 40, 7]);
    expect(ids('Dinheiro', 'RA')).toEqual([100, 7]);
    expect(ids('Dinheiro', 'IBL NET')).toEqual([40]);
    expect(ids('Ficha Sócio', 'M2')).toEqual([900]);
    expect(ids('Ficha Sócio', 'RA')).toEqual([]);
  });

  it('saldo inicial da conta "Todas" só entra no contexto "Todas" (não é somado em cada empresa)', () => {
    expect(saldoInicialNoContexto(BANCOS[0], 'Todas')).toBe(1000);
    expect(saldoInicialNoContexto(BANCOS[0], 'RA')).toBe(0);
    expect(saldoInicialNoContexto(BANCOS[4], 'RA')).toBe(0 + BANCOS[4].saldoInicial);
  });

  it('importação: "CAIXA DINHEIRO" casa com o Dinheiro de todas as empresas e o lançamento fica na empresa da linha', () => {
    const casar = criarCasadorDeBancos(BANCOS);
    expect(casar('CAIXA DINHEIRO', 'RA')?.conta.id).toBe(100);
    expect(casar('Dinheiro', 'IBL NET')?.conta.id).toBe(100);
    const r = converterPlanilha([aba('RA', [linha('CAIXA DINHEIRO', 'Material', 'Compra', 50)])], { lote: 'IMPORT-T', casarBanco: casar });
    expect(r.convertidas[0].movimento).toMatchObject({ banco: 'Dinheiro', empresaNome: 'RA' });
  });

  // ---- Import de Ficha Sócio ----
  const CAB = Object.values(CAMPOS);
  function aba(nome: string, linhas: (string | number)[][], cab: string[] = CAB): XlsxSheetData {
    return { nome, cabecalhos: cab, linhas: linhas.map((l, i) => ({ ...Object.fromEntries(cab.map((c, j) => [c, l[j] ?? ''])), __LINHA: i + 2 })) };
  }
  function linha(banco: string, plano: string, item: string, valor: number, extra: string[] = []) {
    return ['15/10/2026', 'DESPESAS ADMINISTRATIVAS', plano, item, 'PIX', banco, '10/2026', 'Filial - Açailândia', valor, '15/10/2026', ...extra];
  }

  it('Ficha Sócio: despesa na empresa de origem + crédito na ficha do sócio indicado (conta 143, sem conta nova)', async () => {
    const casar = criarCasadorDeBancos(BANCOS);
    const r = converterPlanilha([aba('RA', [
      linha('FICHA SÓCIO', 'Aluguel', 'Aluguel pago por Edgar Ribeiro', 2500),
      linha('Ficha Socio', 'Aluguel', 'sem nome do sócio', 300), // (plano "Retirada" seria retirada: sem crédito)
    ])], { lote: 'IMPORT-T', casarBanco: casar });
    const [comSocio, semSocio] = r.convertidas;
    expect(comSocio.movimento).toMatchObject({ banco: 'Ficha Sócio', empresaNome: 'RA', classificacao: 'DESPESAS ADMINISTRATIVAS', valor: 2500, competencia: '2026-10', dataPagamento: '2026-10-15' });
    expect(comSocio.tipo).toBe('despesa');
    expect(comSocio.socio).toBe('Edgar Ribeiro');
    expect(comSocio.pendencias).toEqual([]);
    expect(semSocio.pendencias).toEqual(['socio']);

    // O operador escolhe o sócio da segunda linha
    const resolvidas = aplicarEscolhas(r.convertidas, BANCOS, { [semSocio.movimento.id]: { socio: 'Marcos Abreu' } }, {});
    expect(resolvidas[1].pendencias).toEqual([]);
    const { creditos } = creditosDeFicha(resolvidas);
    expect(creditos.map(c => [c.socio, c.valor, c.competencia])).toEqual([['Edgar Ribeiro', 2500, '2026-10'], ['Marcos Abreu', 300, '2026-10']]);

    // Gravação: crédito em fichas_lancamentos (criado_por = usuário logado); repetidos são ignorados
    sb.tabelas.fichas_lancamentos = [{ descricao: `x [ref:${creditos[1].chave}]` }];
    const g = await gravarCreditosDeFicha(creditos, FICHAS, true);
    expect(g).toEqual({ gravados: 1, repetidos: 1, semFicha: [] });
    expect(sb.inseridos[0].t).toBe('fichas_lancamentos');
    expect(sb.inseridos[0].linhas[0]).toMatchObject({ tipo: 'credito', ficha_origem_id: null, ficha_destino_id: id('Edgar Ribeiro'), valor: 2500, competencia: '2026-10', criado_por: 'u-admin' });
    await expect(gravarCreditosDeFicha(creditos, FICHAS, false)).rejects.toThrow(/administrador/);
  });

  it('coluna Grupo "Ficha Sócio" usa a conta Ficha Sócio e a empresa da aba; coluna Sócio indica o sócio', () => {
    const casar = criarCasadorDeBancos(BANCOS);
    const r = converterPlanilha([aba('RA', [linha('', 'Aluguel', 'aluguel', 100, ['Ficha Sócio', 'Victor'])], [...CAB, 'Grupo', 'Sócio'])], { lote: 'IMPORT-T', casarBanco: casar });
    expect(r.convertidas[0].movimento).toMatchObject({ banco: 'Ficha Sócio', empresaNome: 'RA' });
    expect(r.convertidas[0].socio).toBe('Victor Oliveira');
  });

  it('sócio pelo texto: nome completo, dois nomes ou primeiro nome único; "Edgar" sozinho é ambíguo', () => {
    expect(socioIndicado(['Retirada Edgar Ribeiro'])).toBe('Edgar Ribeiro');
    expect(socioIndicado(['pago por EDGAR OLIVEIRA'])).toBe('Edgar Oliveira Abreu');
    expect(socioIndicado(['Otávio'])).toBe('Otavio Socorro Alves Santa Rosa');
    expect(socioIndicado(['Edgar'])).toBeUndefined();
    expect(socioIndicado(['Leonardo e Victor'])).toBeUndefined();
    expect(ehContaFicha('FICHA SÓCIO')).toBe(true);
    expect(ehContaFicha({ nome: 'x', tipo: 'ficha' })).toBe(true);
  });
});

describe('gravação nas fichas com o usuário logado', () => {
  it('nova operação grava criado_por; ajuste grava alterado_por e alterado_em', async () => {
    await criarLancamento({ tipo: 'transferencia', origemId: 1, destinoId: 2, data: '2026-11-02', competencia: '2026-11', valor: 10, descricao: 't' }, true);
    await salvarAjuste(3, '2026-11', -5, true);
    expect(sb.inseridos[0].linhas).toMatchObject({ tipo: 'transferencia', ficha_origem_id: 1, ficha_destino_id: 2, criado_por: 'u-admin' });
    expect(sb.inseridos[1].linhas).toMatchObject({ ficha_id: 3, competencia: '2026-11', ajuste: -5, alterado_por: 'u-admin' });
    expect(typeof sb.inseridos[1].linhas.alterado_em).toBe('string');
  });
});
