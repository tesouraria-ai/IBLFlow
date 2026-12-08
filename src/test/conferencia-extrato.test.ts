import { describe, expect, it, vi } from 'vitest';
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({}), auth: { getUser: async () => ({ data: { user: null } }) } } }));

import { abasDaConferencia, compararPorDia, detalheDoDia, extratoComSituacao, lancamentosDoAppParaConferir, linhasDoExtrato, parearLancamentos, rowsDoExtratoXlsx, totaisDoMes, type DiaApp } from '@/lib/conferencia-extrato';
import { gerarXlsxAbas } from '@/lib/xlsx-writer';

// Dados sintéticos: conta fictícia, outubro/2026, corte em 31/10 (extrato gerado em 01/11).
const MES = '2026-10'; const CONTA = 'BB 1111-1';
const LIM = { dataInicial: '2026-10-01', dataFinal: '2026-10-31' };
const row = (data: string, item: string, valor: number, fluxo: 'ENTRADA' | 'SAÍDA') => ({ dataLancamento: data, item, valor: String(valor), fluxo });
const ler = (rows: any[], corte = '2026-10-31') => linhasDoExtrato(rows, { mes: MES, corte });
const app = (...d: DiaApp[]) => d;
const situacoes = (dias: ReturnType<typeof compararPorDia>) => Object.fromEntries(dias.filter(d => d.situacao !== 'Bate').map(d => [d.data, d.situacao]));
const mov = (id: string, c: Record<string, any> = {}): any => ({ id, origem: 'manual', status: 'pendente', banco: CONTA, classificacao: 'DESPESAS ADMINISTRATIVAS', planoContas: 'Material', item: `Pagamento ${id}`, valor: 100, dataPagamento: '2026-10-05', dataLancamento: '2026-10-05', ...c });

describe('Conferência do extrato · por dia', () => {
  const rows = [row('05/10/2026', 'PIX RECEBIDO CLIENTE A', 100, 'ENTRADA'), row('06/10/2026', 'PAGTO ELETRON COBRANCA 4100', 40, 'SAÍDA')];
  it('extrato simples batendo com o app: todos os dias "Bate"', () => {
    const dias = compararPorDia(ler(rows), app({ data: '2026-10-05', entradas: 100, saidas: 0 }, { data: '2026-10-06', entradas: 0, saidas: 40 }), { ...LIM, saldoAbertura: 1000 });
    expect(dias).toHaveLength(31);
    expect(dias.every(d => d.situacao === 'Bate')).toBe(true);
    expect(dias.find(d => d.data === '2026-10-06')!.extrato).toMatchObject({ entradas: 0, saidas: 40, resultado: -40, acumulado: 1060 });
    expect(totaisDoMes(dias).extrato).toMatchObject({ entradas: 100, saidas: 40, resultado: 60 });
  });
  it('um dia com diferença de valor: "Diverge" só nesse dia', () => {
    const dias = compararPorDia(ler(rows), app({ data: '2026-10-05', entradas: 90, saidas: 0 }, { data: '2026-10-06', entradas: 0, saidas: 40 }), { ...LIM, saldoAbertura: 0 });
    expect(situacoes(dias)).toEqual({ '2026-10-05': 'Diverge' });
    expect(dias.find(d => d.data === '2026-10-05')!.dif).toEqual({ entradas: 10, saidas: 0, resultado: 10 });
  });
  it('liquidação de cobrança do dia 05 entra no dia 05 no resumo por dia (sem D-1)', () => {
    const l = ler([row('05/10/2026', 'LIQUIDACAO DE COBRANCA VALOR DISPONIVEL 778899', 10412.5, 'ENTRADA')]);
    expect(l[0]).toMatchObject({ data: '2026-10-05', dataPareamento: '2026-10-04' }); // D-1 só para o pareamento
    const dias = compararPorDia(l, app({ data: '2026-10-05', entradas: 10412.5, saidas: 0 }), { ...LIM, saldoAbertura: 0 });
    expect(dias.every(d => d.situacao === 'Bate')).toBe(true);
    expect(dias.find(d => d.data === '2026-10-05')!.extrato.entradas).toBe(10412.5);
    expect(dias.find(d => d.data === '2026-10-04')!.extrato.entradas).toBe(0); // antes: caía aqui e o dia 04 ficava "Só no extrato"
  });
  it('liquidação de cobrança do dia 01: fica no dia 01 (a referência D-1 do mês anterior não importa no resumo)', () => {
    const dias = compararPorDia(ler([row('01/10/2026', 'LIQUIDACAO DE COBRANCA 1', 30, 'ENTRADA')]), app({ data: '2026-10-01', entradas: 30, saidas: 0 }), { ...LIM, saldoAbertura: 0 });
    expect(dias.every(d => d.situacao === 'Bate')).toBe(true);
  });
  it('regressão: 01/10 com créditos de 21.245,02 bate com o app quando o extrato é só do dia 01/10', () => {
    const l = ler([
      row('01/10/2026', 'LIQUIDACAO DE COBRANCA VALOR DISPONIVEL 1001', 12000.02, 'ENTRADA'),
      row('01/10/2026', 'PIX RECEBIDO REM: CLIENTE X', 9245, 'ENTRADA'),
    ]);
    const dias = compararPorDia(l, app({ data: '2026-10-01', entradas: 21245.02, saidas: 0 }), { ...LIM, saldoAbertura: 0 });
    expect(dias.find(d => d.data === '2026-10-01')).toMatchObject({ extrato: { entradas: 21245.02 }, app: { entradas: 21245.02 }, situacao: 'Bate' });
    expect(dias.find(d => d.data === '2026-09-30')).toBeUndefined();
    expect(dias.every(d => d.situacao === 'Bate')).toBe(true);
  });
  it('linha depois do corte: informativa, fora do total do dia', () => {
    const l = ler([...rows, row('25/10/2026', 'PIX RECEBIDO CLIENTE B', 70, 'ENTRADA')], '2026-10-20');
    expect(l[2].informativa).toBe(true);
    const dias = compararPorDia(l, app({ data: '2026-10-05', entradas: 100, saidas: 0 }, { data: '2026-10-06', entradas: 0, saidas: 40 }), { ...LIM, saldoAbertura: 0 });
    expect(dias.every(d => d.situacao === 'Bate')).toBe(true);
    expect(dias.find(d => d.data === '2026-10-25')!.extrato).toMatchObject({ entradas: 0, informativas: 70 });
    expect(totaisDoMes(dias).extrato).toMatchObject({ entradas: 100, informativas: 70 });
  });
  it('dia só no extrato e dia só no app; linha de outro mês ignorada', () => {
    const l = ler([...rows, row('10/10/2026', 'TARIFA PACOTE', 12.5, 'SAÍDA'), row('02/11/2026', 'PIX RECEBIDO', 9, 'ENTRADA')]);
    expect(l.filter(x => x.foraDoMes)).toHaveLength(1);
    const dias = compararPorDia(l, app({ data: '2026-10-05', entradas: 100, saidas: 0 }, { data: '2026-10-06', entradas: 0, saidas: 40 }, { data: '2026-10-15', entradas: 0, saidas: 30 }), { ...LIM, saldoAbertura: 0 });
    expect(situacoes(dias)).toEqual({ '2026-10-10': 'Só no extrato', '2026-10-15': 'Só no app' });
  });
  it('XLSX do extrato (Data, Histórico, Crédito, Débito) vira as mesmas linhas', () => {
    const r = rowsDoExtratoXlsx([{ nome: 'Extrato', cabecalhos: ['Data', 'Histórico', 'Crédito', 'Débito'], linhas: [
      { Data: '05/10/2026', 'Histórico': 'PIX RECEBIDO', 'Crédito': 100, 'Débito': '' }, { Data: '06/10/2026', 'Histórico': 'TARIFA', 'Crédito': '', 'Débito': 40 }, { Data: '06/10/2026', 'Histórico': 'SALDO DO DIA', 'Crédito': '', 'Débito': '' },
    ] }]);
    expect(ler(r).map(l => [l.data, l.sentido, l.valor])).toEqual([['2026-10-05', 'entrada', 100], ['2026-10-06', 'saida', 40]]);
  });
});

describe('Conferência do extrato · pareamento um a um', () => {
  it('pareamento simples: igual no extrato e no app, sem sobras', () => {
    const p = parearLancamentos(ler([row('05/10/2026', 'PAGTO FORNECEDOR', 100, 'SAÍDA')]), [mov('a1')]);
    expect([p.pares.length, p.soExtrato.length, p.soApp.length]).toEqual([1, 0, 0]);
  });
  it('lançamento no app 1 dia depois do extrato: pareia (2 dias não)', () => {
    expect(parearLancamentos(ler([row('05/10/2026', 'PAGTO', 100, 'SAÍDA')]), [mov('a1', { dataPagamento: '2026-10-06' })]).pares).toHaveLength(1);
    expect(parearLancamentos(ler([row('05/10/2026', 'PAGTO', 100, 'SAÍDA')]), [mov('a1', { dataPagamento: '2026-10-07' })]).pares).toHaveLength(0);
  });
  it('liquidação de cobrança pareia com a venda do dia anterior (referência D-1, tolerância de 1 dia)', () => {
    const l = ler([row('05/10/2026', 'LIQUIDACAO DE COBRANCA VALOR DISPONIVEL 1', 250, 'ENTRADA')]);
    const venda = (id: string, data: string) => mov(id, { classificacao: 'RECEITAS', planoContas: 'Boleto', item: 'Vendas boleto', valor: 250, dataPagamento: data, dataLancamento: data });
    expect(parearLancamentos(l, [venda('v4', '2026-10-04')]).pares.map(p => p.lancamento.id)).toEqual(['v4']);
    expect(parearLancamentos(l, [venda('v3', '2026-10-03')]).pares).toHaveLength(1); // 2 dias da operação, 1 da referência D-1
    expect(parearLancamentos(l, [venda('v2', '2026-10-02')]).pares).toHaveLength(0);
  });
  it('mesmo valor e sentido diferente não pareia', () => {
    expect(parearLancamentos(ler([row('05/10/2026', 'PIX', 100, 'ENTRADA')]), [mov('a1')]).pares).toHaveLength(0);
  });
  it('dois lançamentos de mesmo valor: cada um pareia com um só (descrição mais parecida, depois a data)', () => {
    const l = ler([row('05/10/2026', 'PAGTO ENERGIA EQUATORIAL', 100, 'SAÍDA'), row('05/10/2026', 'PAGTO ALUGUEL IMOBILIARIA', 100, 'SAÍDA')]);
    const p = parearLancamentos(l, [mov('aluguel', { item: 'Aluguel imobiliaria centro' }), mov('energia', { item: 'Energia Equatorial outubro' })]);
    expect(p.pares.map(x => [x.linha.descricao, x.lancamento.id])).toEqual([['PAGTO ENERGIA EQUATORIAL', 'energia'], ['PAGTO ALUGUEL IMOBILIARIA', 'aluguel']]);
    expect([p.soExtrato.length, p.soApp.length]).toEqual([0, 0]);
    const tres = parearLancamentos(ler([row('05/10/2026', 'X', 100, 'SAÍDA'), row('05/10/2026', 'X', 100, 'SAÍDA')]), [mov('u1'), mov('u2'), mov('u3')]);
    expect([tres.pares.length, new Set(tres.pares.map(x => x.lancamento.id)).size, tres.soApp.length]).toEqual([2, 2, 1]);
  });
  it('linha só no extrato e lançamento só no app aparecem nas listas certas, ordenadas e com os campos', () => {
    const l = ler([row('12/10/2026', 'TARIFA PACOTE', 12.5, 'SAÍDA'), row('05/10/2026', 'PAGTO', 100, 'SAÍDA')]);
    const p = parearLancamentos(l, [mov('a1'), mov('b2', { valor: 80, dataPagamento: '2026-10-09', item: 'Internet', classificacao: 'DESPESAS ADMINISTRATIVAS', planoContas: 'Internet', status: 'conciliado' })]);
    expect(p.soExtrato.map(x => [x.data, x.descricao, x.sentido, x.valor])).toEqual([['2026-10-12', 'TARIFA PACOTE', 'saida', 12.5]]);
    expect(p.soApp).toEqual([{ id: 'b2', data: '2026-10-09', item: 'Internet', classificacao: 'DESPESAS ADMINISTRATIVAS', plano: 'Internet', sentido: 'saida', valor: 80, status: 'conciliado' }]);
  });
  it('lado do app: só desta conta, pagos ou conciliados; outra conta, em aberto e vínculo de extrato ficam fora do "Só no app"', () => {
    const candidatos = lancamentosDoAppParaConferir([
      mov('ok'), mov('outra', { banco: 'SICREDI 2222-2' }), mov('aberto', { dataPagamento: '' }), mov('vinc', { origem: 'extrato', vinculadoA: 'ok' }), mov('nov', { dataPagamento: '2026-11-02' }),
    ], CONTA, LIM);
    expect(candidatos.map(m => m.id)).toEqual(['ok']);
    expect(parearLancamentos([], candidatos).soApp.map(a => a.id)).toEqual(['ok']);
  });
});

describe('Conferência do extrato · detalhe do dia', () => {
  it('lista as linhas do extrato do dia (pela data da operação) com a situação e os lançamentos do app sem par', () => {
    const l = ler([row('01/10/2026', 'PAGTO FORNECEDOR', 100, 'SAÍDA'), row('01/10/2026', 'TARIFA COBRANCA', 555.91, 'SAÍDA'), row('02/10/2026', 'PIX', 5, 'ENTRADA')]);
    const p = parearLancamentos(l, [mov('a1', { dataPagamento: '2026-10-01' }), mov('b2', { valor: 40, dataPagamento: '2026-10-01', item: 'Outro' })]);
    const d = detalheDoDia('2026-10-01', l, p);
    expect(d.extrato.map(x => [x.descricao, x.encontrado])).toEqual([['PAGTO FORNECEDOR', true], ['TARIFA COBRANCA', false]]);
    expect(d.semParExtrato).toBe(-555.91);
    expect(d.soApp.map(a => a.id)).toEqual(['b2']);
    expect(d.semParApp).toBe(-40);
  });
});

describe('Conferência do extrato · exportação', () => {
  it('XLSX com três abas e extrato original com "Situação no app"', () => {
    const l = ler([row('05/10/2026', 'PAGTO', 100, 'SAÍDA'), row('06/10/2026', 'TARIFA', 5, 'SAÍDA'), row('02/11/2026', 'PIX', 9, 'ENTRADA')]);
    const p = parearLancamentos(l, [mov('a1')]);
    const dias = compararPorDia(l, app({ data: '2026-10-05', entradas: 0, saidas: 100 }), { ...LIM, saldoAbertura: 0 });
    const abas = abasDaConferencia(dias, p);
    expect(abas.map(a => a.nome)).toEqual(['Resumo por dia', 'Só no extrato', 'Só no app']);
    expect(abas[1].linhas).toEqual([['Data', 'Descrição', 'Sentido', 'Valor'], ['06/10/2026', 'TARIFA', 'Saída', 5], ['Total', '', '', 5]]);
    expect(abas[0].linhas.at(-1)!.slice(0, 7)).toEqual(['Total', 0, 0, 0, 105, 100, 5]);
    expect(extratoComSituacao(l, p).map(r => r[4])).toEqual(['Situação no app', 'Encontrado', 'Não encontrado', 'Fora do mês (ignorada)']);
    const xml = new TextDecoder().decode(gerarXlsxAbas(abas));
    for (const n of ['Resumo por dia', 'Só no extrato', 'Só no app']) expect(xml).toContain(`name="${n}"`);
    expect(xml).toContain('xl/worksheets/sheet3.xml');
  });
});
