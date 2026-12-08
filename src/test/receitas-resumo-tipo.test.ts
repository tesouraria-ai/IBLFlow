import { describe, expect, it } from 'vitest';
import { diasParaTabela, resumoPorTipo, SEM_TIPO, tipoDaReceita, TIPOS_PADRAO } from '@/lib/tipos-receita';

// Dados sintéticos (sem dados reais do banco).
const r = (id: number, campos: Record<string, any>) => ({ id: String(id), classificacao: 'RECEITAS', valor: 100, empresaNome: 'M2', banco: 'BANCO DO BRASIL 1234', item: 'RECEBIMENTO', planoContas: 'Outras Receitas', dataLancamento: '2026-10-05', ...campos });

describe('Tipos de receita: regras', () => {
  const casos: [string, Record<string, any>][] = [
    ['Retorno', { planoContas: 'Retorno' }],
    ['Cartão', { planoContas: 'Cartões de Credito' }],
    ['Cartão', { planoContas: 'Cartão', item: 'PIX QR CODE DINAMICO' }], // Cartão vem antes de PIX na ordem
    ['PIX', { item: 'PIX RECEBIDO REM: FULANO 31/10' }],
    ['Depósitos', { item: 'DEP DINHEIRO ATM 0001' }],
    ['Depósitos', { item: 'DEP CORBAN AG 12' }],
    ['Vendas online', { banco: 'MERCADO PAGO (IBL)' }],
    ['Vendas online', { banco: 'Vendas Online' }],
    ['Indique e ganhe', { banco: 'Indique e ganhe H3' }],
    ['PagSeguro', { banco: 'PagBank OLIVEIRA' }],
    ['PagSeguro', { banco: 'PAGSEGURO' }],
  ];
  it.each(casos)('%s', (tipo, campos) => { expect(tipoDaReceita(r(1, campos), TIPOS_PADRAO)).toBe(tipo); });
  it('padrão por plano igual ao SQL: Retorno = "Retorno"; Cartão = "Cartão" e "Cartões de Credito"', () => {
    expect(TIPOS_PADRAO.find(t => t.nome === 'Retorno')!.regra_valores).toEqual(['Retorno']);
    expect(TIPOS_PADRAO.find(t => t.nome === 'Cartão')!.regra_valores).toEqual(['Cartão', 'Cartões de Credito']);
    expect(tipoDaReceita(r(1, { planoContas: 'CARTOES DE CREDITO' }), TIPOS_PADRAO)).toBe('Cartão');
  });
  it('receita sem regra cai em "Sem tipo"', () => {
    expect(tipoDaReceita(r(1, { item: 'TED RECEBIDA', planoContas: 'Outras Receitas' }), TIPOS_PADRAO)).toBe(SEM_TIPO);
    const res = resumoPorTipo([r(1, { dataPagamento: '2026-10-02', item: 'TED RECEBIDA' })], TIPOS_PADRAO, '2026-10', 'caixa');
    expect(res.colunas.at(-1)).toBe(SEM_TIPO);
    expect(res.totais[SEM_TIPO]).toBe(100);
  });
});

describe('Resumo por tipo: totais e modos', () => {
  const movs = [
    r(1, { dataPagamento: '2026-10-02', planoContas: 'Retorno', valor: 10.1 }),
    r(2, { dataPagamento: '2026-10-02', item: 'PIX RECEBIDO', valor: 20.2 }),
    r(3, { dataPagamento: '2026-10-02', item: 'DEP DINHEIRO', valor: 30.3 }),
    r(4, { dataPagamento: '2026-10-15', banco: 'PagBank X', valor: 5, empresaNome: 'ML NET' }),
    r(5, { dataPagamento: '2026-10-15', classificacao: 'REPASSES ( C )', valor: 999 }), // transferência: fora
    r(6, { dataPagamento: '2026-10-20', classificacao: 'DESPESAS', valor: 999 }), // não é crédito: fora
    r(7, { dataPagamento: '2026-11-03', competencia: '2026-10', item: 'PIX RECEBIDO', valor: 40 }),
    r(8, { dataVencimento: '2026-10-25', competencia: '2026-10', planoContas: 'Cartão', valor: 7 }), // sem pagamento
  ];
  it('Total do dia = soma dos tipos do dia', () => {
    const res = resumoPorTipo(movs, TIPOS_PADRAO, '2026-10', 'caixa');
    const d2 = res.dias.find(d => d.data === '2026-10-02')!;
    expect(d2.total).toBe(60.6);
    expect(d2.total).toBeCloseTo(Object.values(d2.valores).reduce((s, v) => s + v, 0), 2);
    for (const d of res.dias) expect(d.total).toBeCloseTo(res.colunas.reduce((s, c) => s + (d.valores[c] ?? 0), 0), 2);
  });
  it('total geral do rodapé = soma das linhas (e dos totais por tipo)', () => {
    for (const modo of ['caixa', 'competencia'] as const) {
      const res = resumoPorTipo(movs, TIPOS_PADRAO, '2026-10', modo);
      expect(res.total).toBeCloseTo(res.dias.reduce((s, d) => s + d.total, 0), 2);
      expect(res.total).toBeCloseTo(Object.values(res.totais).reduce((s, v) => s + v, 0), 2);
      expect(res.total).toBeCloseTo(res.empresas.reduce((s, e) => s + e.total, 0), 2);
    }
  });
  it('Caixa: lançamento de 03/11 não entra em outubro; sem data de pagamento não entra', () => {
    const out = resumoPorTipo(movs, TIPOS_PADRAO, '2026-10', 'caixa');
    expect(out.dias.map(d => d.data)).not.toContain('2026-11-03');
    expect(out.dias.map(d => d.data)).not.toContain('2026-10-25');
    expect(out.total).toBe(65.6);
    expect(resumoPorTipo(movs, TIPOS_PADRAO, '2026-11', 'caixa').total).toBe(40);
  });
  it('Competência: lançamento de 03/11 com competência 10/2026 entra em outubro, marcado como próximo mês', () => {
    const res = resumoPorTipo(movs, TIPOS_PADRAO, '2026-10', 'competencia');
    const d = res.dias.find(x => x.data === '2026-11-03')!;
    expect(d.foraDoMes).toBe('proximo');
    expect(d.valores.PIX).toBe(40);
    expect(res.dias.find(x => x.data === '2026-10-25')?.valores['Cartão']).toBe(7); // sem pagamento: entra pela competência
    expect(res.total).toBe(65.6 + 40 + 7);
    const tabela = diasParaTabela(res, '2026-10');
    expect(tabela).toHaveLength(31 + 1);
    expect(tabela.at(-1)!.data).toBe('2026-11-03');
    expect(tabela.find(x => x.data === '2026-10-01')!.total).toBe(0); // dia sem movimento → "—" na tela
  });
  it('filtro de empresa e resumo por empresa', () => {
    const res = resumoPorTipo(movs, TIPOS_PADRAO, '2026-10', 'caixa');
    expect(res.empresas.map(e => e.empresa)).toEqual(['M2', 'ML NET']);
    expect(res.empresas.find(e => e.empresa === 'ML NET')!.valores.PagSeguro).toBe(5);
    expect(resumoPorTipo(movs, TIPOS_PADRAO, '2026-10', 'caixa', 'ML NET').total).toBe(5);
  });
});
