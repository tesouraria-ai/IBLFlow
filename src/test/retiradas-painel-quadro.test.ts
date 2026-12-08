import { describe, it, expect } from 'vitest';
import { painelFichasDoQuadro, quadroDoMes, type Ficha, type FechamentoFicha, type LancamentoFicha, type AjusteMes, type SaldoInicialMes } from '@/lib/fichas';
import type { Movimento } from '@/lib/types';

// Dados sintéticos. O painel de Retiradas usa o mesmo cálculo da tela Fichas (quadroDoMes).
const FICHAS: Ficha[] = [{ id: 1, nome: 'Leonardo Oliveira', saldoInicial: 100000, ativa: true }, { id: 2, nome: 'Marcia Maria', saldoInicial: 50000, ativa: true }];
const lanc = (l: Partial<LancamentoFicha>): LancamentoFicha => ({ id: 1, data: '2026-10-10', competencia: '2026-10', tipo: 'credito', origemId: null, destinoId: 1, valor: 0, descricao: '', ...l });
const retirada = (plano: string, valor: number, pagamento: string, competencia = pagamento ? pagamento.slice(0, 7) : '2026-10'): Movimento => ({
  id: `m-${plano}-${valor}-${pagamento}`, classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: plano, valor, dataPagamento: pagamento,
  dataVencimento: pagamento || `${competencia}-10`, dataLancamento: pagamento || `${competencia}-10`, competencia, empresaNome: 'RA', banco: 'B', filial: '',
  item: 'retirada', formaPagamento: 'PIX', centroCusto: '', status: 'pendente',
} as Movimento);

const LANCAMENTOS = [lanc({ id: 1, destinoId: 1, valor: 2000 }), lanc({ id: 2, tipo: 'transferencia', origemId: 1, destinoId: 2, valor: 500 })];
const MOVIMENTOS = [retirada('Retirada Leonardo Oliveira', 3000, '2026-10-05'), retirada('Retirada Leonardo Oliveira', 1000, '')]; // executada e a executar
const linha = (p: ReturnType<typeof painelFichasDoQuadro>, nome = 'Leonardo Oliveira') => p.find(x => x.nome === nome)!;

describe('painel de Retiradas usa o cálculo da tela Fichas', () => {
  it('saldo inicial alterado à mão no mês: o Saldo do mês usa o valor alterado', () => {
    const saldosIniciais: SaldoInicialMes[] = [{ socioId: 1, competencia: '2026-10', valor: 150000 }];
    const l = linha(painelFichasDoQuadro(FICHAS, LANCAMENTOS, [], MOVIMENTOS, '2026-10', [], saldosIniciais));
    expect(l.saldoInicial).toBe(150000);
    expect(l.saldoInicialManual).toBe(true);
    expect(l.saldoMes).toBe(151500); // 150000 + créditos 2000 − transferência enviada 500
  });

  it('sem alteração à mão, o saldo inicial é o do mês anterior (a ficha, até o primeiro mês)', () => {
    const l = linha(painelFichasDoQuadro(FICHAS, LANCAMENTOS, [], MOVIMENTOS, '2026-10'));
    expect(l.saldoInicial).toBe(100000);
    expect(l.saldoInicialManual).toBe(false);
  });

  it('Saldo do mês = saldo inicial + créditos do mês (créditos e transferências recebidas − enviadas)', () => {
    const l = linha(painelFichasDoQuadro(FICHAS, LANCAMENTOS, [], MOVIMENTOS, '2026-10'));
    expect(l.saldoMes).toBe(l.saldoInicial + 2000 - 500);
  });

  it('Saldo disponível = saldo do mês − já retirado + ajuste do mês', () => {
    const ajustes: AjusteMes[] = [{ fichaId: 1, competencia: '2026-10', ajuste: 700 }];
    const l = linha(painelFichasDoQuadro(FICHAS, LANCAMENTOS, ajustes, MOVIMENTOS, '2026-10'));
    expect(l.jaRetirado).toBe(3000);
    expect(l.ajuste).toBe(700);
    expect(l.disponivel).toBe(l.saldoMes - l.jaRetirado + l.ajuste);
    expect(l.disponivel).toBe(101500 - 3000 + 700);
  });

  it('a executar = retiradas sem pagamento do mês; após provisão = disponível − a executar', () => {
    const l = linha(painelFichasDoQuadro(FICHAS, LANCAMENTOS, [], MOVIMENTOS, '2026-10'));
    expect(l.aExecutar).toBe(1000);
    expect(l.aposProvisao).toBe(l.disponivel - 1000);
  });

  it('mês fechado: usa os valores gravados do fechamento (não o recálculo com os lançamentos de hoje)', () => {
    const fechamentos: FechamentoFicha[] = [{
      socioId: 1, competencia: '2026-10', saldoInicial: 90000, creditos: 1500, retirado: 2500, disponivel: 91500, ajuste: 100, saldoMes: 89100,
      situacao: 'Ativa', fechadoEm: '2026-11-02T10:00:00Z', fechadoPor: 'Admin',
    }];
    // Os lançamentos atuais mudaram (sem o crédito): o fechado não pode se mexer.
    const l = linha(painelFichasDoQuadro(FICHAS, [], [], MOVIMENTOS, '2026-10', fechamentos));
    expect(l.fechado).toBe(true);
    expect(l.saldoMes).toBe(91500);
    expect(l.jaRetirado).toBe(2500);
    expect(l.ajuste).toBe(100);
    expect(l.disponivel).toBe(89100);
  });

  it('os números batem com quadroDoMes, sócio a sócio', () => {
    const ajustes: AjusteMes[] = [{ fichaId: 2, competencia: '2026-10', ajuste: -50 }];
    const saldosIniciais: SaldoInicialMes[] = [{ socioId: 2, competencia: '2026-10', valor: 60000 }];
    const painel = painelFichasDoQuadro(FICHAS, LANCAMENTOS, ajustes, MOVIMENTOS, '2026-10', [], saldosIniciais);
    const quadro = quadroDoMes(FICHAS, LANCAMENTOS, ajustes, MOVIMENTOS, '2026-10', [], saldosIniciais);
    for (const q of quadro) {
      const p = linha(painel, q.ficha.nome);
      expect(p.saldoMes).toBe(q.disponivel);
      expect(p.jaRetirado).toBe(q.retirado);
      expect(p.disponivel).toBe(q.saldoMes);
      expect(p.ajuste).toBe(q.ajuste);
    }
  });
});
