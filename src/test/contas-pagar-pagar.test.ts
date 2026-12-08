import { describe, expect, it } from 'vitest';
import { contaSugerida, ehCaixaDinheiro, pagarNoBanco, pagarNoCaixa, semContaParaPagamento } from '@/lib/pagamento';
import { montarLinhas, statusPrincipal } from '@/lib/aprovacoes';
import { CAMPOS, converterPlanilha, criarCasadorDeBancos, MOTIVO_PAGAMENTO_SEM_CONTA } from '@/lib/importacao-planilha';
import type { ContaBancaria, Movimento } from '@/lib/types';

// Dados sintéticos.
const BANCOS: ContaBancaria[] = [
  { id: 1, nome: 'DOM ELISEU / 29270-2', tipo: 'banco', empresaNome: 'VE', filial: 'Filial - VE', saldoInicial: 0 },
  { id: 2, nome: 'AÇAILÂNDIA / 21754-9', tipo: 'banco', empresaNome: 'RA', filial: 'Filial - Açailândia', saldoInicial: 0 },
  { id: 3, nome: 'MARABÁ / 28463-7', tipo: 'banco', empresaNome: 'RA', filial: 'Filial - Marabá', saldoInicial: 0 },
  { id: 9, nome: 'Dinheiro', tipo: 'caixa', empresaNome: 'Todas', saldoInicial: 0 },
];
const mov = (x: Partial<Movimento>): Movimento => ({ id: 'm1', classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia', item: 'Conta de luz', formaPagamento: 'Boleto', banco: '', centroCusto: '', filial: '', valor: 100, dataLancamento: '2026-11-10', dataVencimento: '2026-11-10', dataPagamento: '', status: 'pendente', origem: 'manual', empresaNome: 'VE', ...x });

describe('Importação: conta obrigatória só com data de pagamento', () => {
  const linha = (pagamento: string, l: number) => ({ [CAMPOS.vencimento]: '10/11/2026', [CAMPOS.classificacao]: 'OUTRAS DESPESAS OPERACIONAIS', [CAMPOS.plano]: 'Energia', [CAMPOS.item]: `linha ${l}`, [CAMPOS.forma]: '', [CAMPOS.banco]: '', [CAMPOS.competencia]: '', [CAMPOS.filial]: 'Filial - VE', [CAMPOS.valor]: 100, [CAMPOS.pagamento]: pagamento, Grupo: 'VE', __LINHA: l });
  const r = converterPlanilha([{ nome: 'Nov', cabecalhos: [...Object.values(CAMPOS), 'Grupo'], linhas: [linha('', 2), linha('10/11/2026', 3)] }], { lote: 'L', casarBanco: criarCasadorDeBancos(BANCOS), empresas: ['VE', 'RA'] });
  it('sem conta e sem data de pagamento: entra', () => {
    expect(r.convertidas.map(c => [c.movimento.item, c.movimento.banco, c.pendencias])).toEqual([['linha 2', '', []]]);
  });
  it('com data de pagamento e sem conta: recusada com o motivo; as demais seguem', () => {
    expect(r.descartadas.map(d => [d.item, d.detalhe])).toEqual([['linha 3', MOTIVO_PAGAMENTO_SEM_CONTA]]);
    expect(MOTIVO_PAGAMENTO_SEM_CONTA).toBe('Data de pagamento sem conta bancária');
  });
});

describe('"Pagar"', () => {
  it('empresa com uma única conta bancária: pré-selecionada; vai para a Aprovação como "Enviado ao banco"', () => {
    const m = mov({});
    const conta = contaSugerida(m, BANCOS);
    expect(conta?.id).toBe(1);
    const pago = { ...m, ...pagarNoBanco(m, conta, 'Ana', new Date('2026-11-05T12:00:00Z')) } as Movimento;
    expect(pago).toMatchObject({ banco: 'DOM ELISEU / 29270-2', marcadoPagamento: true, marcadoPagamentoPor: 'Ana' });
    expect(montarLinhas([pago], []).map(l => l.id)).toEqual(['m1']);
    expect(statusPrincipal(pago, [], '2026-11-05').status).toBe('enviado');
  });
  it('mais de uma conta: a da filial; sem correspondência, exige a escolha (bloqueia)', () => {
    expect(contaSugerida(mov({ empresaNome: 'RA', filial: 'Filial - Marabá' }), BANCOS)?.id).toBe(3);
    const semFilial = mov({ empresaNome: 'RA', filial: 'Filial - Outra' });
    expect(contaSugerida(semFilial, BANCOS)).toBeUndefined();
    expect(() => pagarNoBanco(semFilial, undefined, 'Ana')).toThrow(/Selecione a conta bancária/);
  });
  it('caixa Dinheiro: pago e conciliado na data informada, sem aprovação', () => {
    const m = mov({ banco: 'Dinheiro' });
    expect(ehCaixaDinheiro(BANCOS[3])).toBe(true);
    const pago = { ...m, ...pagarNoCaixa('2026-11-05', 'Ana', new Date('2026-11-05T12:00:00Z')) } as Movimento;
    expect(pago).toMatchObject({ dataPagamento: '2026-11-05', status: 'conciliado', conciliadoPor: 'Ana' });
    expect(pago.marcadoPagamento).toBeFalsy();
    expect(montarLinhas([pago], [])).toEqual([]); // não aparece na Aprovação
    expect(statusPrincipal(pago, [], '2026-11-05').status).toBe('conciliado');
  });
  it('conta já definida que não é Dinheiro (ex.: PagSeguro) continua a mesma', () => {
    const pag = { id: 7, nome: 'PagSeguro', tipo: 'caixa', empresaNome: 'Todas', saldoInicial: 0 } as ContaBancaria;
    expect(contaSugerida(mov({ banco: 'PagSeguro' }), [...BANCOS, pag])?.id).toBe(7);
  });
  it('data de pagamento exige conta: lançamento sem conta não recebe a data', () => {
    expect(semContaParaPagamento([mov({}), mov({ id: 'm2', banco: 'Dinheiro' })]).map(m => m.id)).toEqual(['m1']);
  });
});
