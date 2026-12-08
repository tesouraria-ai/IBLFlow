import { describe, it, expect } from 'vitest';
import { dataDoRelatorio, passaNoRelatorio, type FiltrosRelatorio } from '@/lib/relatorio-ordem';

const base = (c: Record<string, unknown>) => ({
  id: String(Math.random()), empresaNome: 'LA', filial: 'Filial - Teste', banco: 'BB teste', classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Energia',
  formaPagamento: 'Boleto', item: 'teste', valor: 100, origem: 'manual', status: 'pendente', dataVencimento: '2026-11-10', dataPagamento: '', dataLancamento: '2026-11-01', ...c,
}) as any;
const filtros = (c: Partial<FiltrosRelatorio> = {}): FiltrosRelatorio => ({
  dataReferencia: 'pagamento', dataInicial: '2026-11-01', dataFinal: '2026-11-30', competenciaInicial: '', competenciaFinal: '', tipo: 'despesas', empresas: [], filial: 'Todas', contaFiltro: 'Todas',
  classificacoes: [], planos: [], situacao: 'Todos', ...c,
});

describe('Relatórios · várias empresas (A1)', () => {
  it('duas empresas marcadas: entram os lançamentos das duas, e a terceira fica de fora', () => {
    const la = base({ empresaNome: 'LA', dataPagamento: '2026-11-05', status: 'conciliado' });
    const ra = base({ empresaNome: 'RA', dataPagamento: '2026-11-06', status: 'conciliado', filial: 'Filial - Açailândia', banco: 'RA banco' });
    const outra = base({ empresaNome: 'OUTRA', dataPagamento: '2026-11-07', status: 'conciliado' });
    const f = filtros({ empresas: ['LA', 'RA'] });
    expect([la, ra, outra].filter(m => passaNoRelatorio(m, f))).toEqual([la, ra]);
  });
  it('nenhuma marcada = todas as empresas liberadas (não filtra por empresa)', () => {
    expect(passaNoRelatorio(base({ dataPagamento: '2026-11-05', status: 'conciliado' }), filtros())).toBe(true);
  });
});

describe('Relatórios · em aberto pelo vencimento (A2)', () => {
  it('despesa em aberto com vencimento no período aparece em "Em aberto", com a data do vencimento', () => {
    const aberta = base({ dataVencimento: '2026-11-12', dataPagamento: '' });
    expect(passaNoRelatorio(aberta, filtros({ situacao: 'Em aberto' }))).toBe(true);
    expect(dataDoRelatorio(aberta, 'pagamento')).toBe('2026-11-12');
    expect(dataDoRelatorio(aberta, 'lancamento')).toBe('2026-11-12');
  });
  it('pago continua pela data de referência (pagamento ou lançamento)', () => {
    const paga = base({ dataVencimento: '2026-10-20', dataPagamento: '2026-11-05', status: 'conciliado' });
    expect(dataDoRelatorio(paga, 'pagamento')).toBe('2026-11-05');
    expect(dataDoRelatorio(paga, 'lancamento')).toBe('2026-11-01');
    expect(passaNoRelatorio(paga, filtros({ situacao: 'Em aberto' }))).toBe(false);
    expect(passaNoRelatorio(paga, filtros({ situacao: 'Pagas' }))).toBe(true);
  });
  it('em aberto com vencimento fora do período: fora', () => {
    expect(passaNoRelatorio(base({ dataVencimento: '2026-12-02' }), filtros({ situacao: 'Em aberto' }))).toBe(false);
  });
  it('cancelada e rejeitada nunca são "Em aberto"', () => {
    expect(passaNoRelatorio(base({ dataVencimento: '2026-11-12', situacaoPagamento: 'cancelada' }), filtros({ situacao: 'Em aberto' }))).toBe(false);
    expect(passaNoRelatorio(base({ dataVencimento: '2026-11-12', status: 'rejeitado' }), filtros({ situacao: 'Em aberto' }))).toBe(false);
  });
});
