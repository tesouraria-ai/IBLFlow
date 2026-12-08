import { describe, it, expect } from 'vitest';
import { ehReceitaRelatorio, compararRecebimentos, gruposParaRegra, resumoComparacao, termosReceitaValidos, EXCLUSOES_RECEITA_PADRAO } from '@/lib/ixc-sincronizacao';

// Linhas de fn_areceber_baixas (fn_movim_finan): tipo D por padrão; contas: 5 = caixa, 9 = banco, 240 sem cadastro.
const linha = (id: string, p: Record<string, string> = {}) => ({ id, documento: 'D1', data: '2026-11-20', tipo_recebimento: 'D', conta_: '5', filial_id: '1', historico: 'Rec. Venda', id_receber: '900', id_pagar: '0', credito: '10.00', debito: '0.00', ...p });
const CONTAS = new Map([['5', { nome: 'CAIXA LOJA', tipo: 'C' }], ['9', { nome: 'BB 9999', tipo: 'B' }]]);
const PERIODO = { de: '2026-11-01', ate: null };

describe('regra A (relatório da tesouraria)', () => {
  it('"Rec." com juros no mesmo documento: os juros ficam fora, o recebimento soma só o resto', () => {
    const baixas = [linha('1', { documento: 'J', credito: '20.00' }), linha('2', { documento: 'J', historico: 'Rec. Juros recebidos', credito: '5.00' })];
    const cmp = compararRecebimentos(baixas, CONTAS, EXCLUSOES_RECEITA_PADRAO, PERIODO);
    expect(cmp.A.grupos).toHaveLength(1);
    expect(cmp.A.grupos[0]!.valor).toBe(20);
    expect(cmp.B.grupos[0]!.valor).toBe(25); // a regra B não olha o histórico: soma os juros
    expect(cmp.valorDiferente).toBe(1);
  });
  it('"Pag." fica fora (com ou sem "Rec." no histórico)', () => {
    expect(ehReceitaRelatorio(linha('1', { historico: 'Pag. Fornecedor' }), EXCLUSOES_RECEITA_PADRAO)).toBe(false);
    expect(ehReceitaRelatorio(linha('2', { historico: 'Rec. Pag. boleto' }), EXCLUSOES_RECEITA_PADRAO)).toBe(false);
  });
  it('"FECHAMENTO DE CAIXA" fica fora, sem diferenciar maiúsculas e acentos', () => {
    expect(ehReceitaRelatorio(linha('1', { historico: 'Rec. FECHAMENTO DE CAIXA' }), EXCLUSOES_RECEITA_PADRAO)).toBe(false);
    expect(ehReceitaRelatorio(linha('2', { historico: 'rec. Fechamento de Caixá' }), EXCLUSOES_RECEITA_PADRAO)).toBe(false);
    expect(ehReceitaRelatorio(linha('3', { historico: 'Rec. Sangria caixa' }), EXCLUSOES_RECEITA_PADRAO)).toBe(false);
  });
  it('precisa de "Rec." e de tipo D; sem isso não é receita pela regra A', () => {
    expect(ehReceitaRelatorio(linha('1', { historico: 'Recebimento' }), EXCLUSOES_RECEITA_PADRAO)).toBe(false);
    expect(ehReceitaRelatorio(linha('2', { tipo_recebimento: 'B' }), EXCLUSOES_RECEITA_PADRAO)).toBe(false);
    expect(ehReceitaRelatorio(linha('3'), EXCLUSOES_RECEITA_PADRAO)).toBe(true);
  });
  it('termo novo adicionado à lista passa a excluir; sem ele, a linha entra', () => {
    const l = linha('1', { historico: 'Rec. Taxa de cartão' });
    expect(ehReceitaRelatorio(l, EXCLUSOES_RECEITA_PADRAO)).toBe(true);
    expect(ehReceitaRelatorio(l, [...EXCLUSOES_RECEITA_PADRAO, 'taxa de cartão'])).toBe(false);
    expect(ehReceitaRelatorio(l, [...EXCLUSOES_RECEITA_PADRAO, '  TAXA   DE CARTAO '])).toBe(false);
  });
  it('lista de termos: aparada, sem repetir (acento/maiúscula) e sem vazios', () => {
    expect(termosReceitaValidos(['  Juros  pagos ', 'JUROS PAGOS', '', 'Deposito', 'depósito', 'Sangria'])).toEqual(['Juros pagos', 'Deposito', 'Sangria']);
  });
});

describe('comparação A × B (divergências, fora de caixa eliminado, totais)', () => {
  const baixas = [
    linha('a', { documento: 'X', credito: '10.00' }),                                  // A e B
    linha('b', { documento: 'Y', conta_: '9', historico: 'Rec. Pix', credito: '40.00' }), // só na A (banco)
    linha('c', { documento: 'Z', historico: 'Recebimento', credito: '7.00' }),           // só na B (sem "Rec.")
    linha('d', { documento: 'W', conta_: '240', historico: 'Rec. FECHAMENTO DE CAIXA', credito: '3.00' }), // fora, excluída
    linha('e', { documento: 'V', conta_: '9', historico: 'Rec. Juros recebidos', credito: '2.00' }),       // fora, excluída
    linha('f', { documento: 'U', conta_: '240', historico: 'Rec. Venda', credito: '6.00' }),              // fora, não excluída
  ];
  it('só na A e só na B, com quantidade e total; fora de caixa e quanto as exclusões eliminam', () => {
    const cmp = compararRecebimentos(baixas, CONTAS, EXCLUSOES_RECEITA_PADRAO, PERIODO);
    const r = resumoComparacao(cmp, 'B', CONTAS);
    // a regra A não olha a conta: a linha f (conta 240, "Rec. Venda", não excluída) entra nela
    expect(r.A).toMatchObject({ quantidade: 3, total: 56 });
    expect(r.B).toMatchObject({ quantidade: 2, total: 17 });
    expect(r.soA).toMatchObject({ quantidade: 2, total: 46 });
    expect(r.soA.exemplo).toEqual([
      { id: 'b', data: '2026-11-20', conta: '9', credito: '40.00', historico: 'Rec. Pix', documento: 'Y' },
      { id: 'f', data: '2026-11-20', conta: '240', credito: '6.00', historico: 'Rec. Venda', documento: 'U' },
    ]);
    expect(r.soB).toMatchObject({ quantidade: 1, total: 7 });
    expect(r.valorDiferente).toBe(0);
    // fora de caixa com valor: b (40, banco), d (3), e (2), f (6); as exclusões eliminam d e e
    expect(r.foraDeCaixa).toEqual({ linhas: 4, valor: 51 });
    expect(r.foraExcluidas).toEqual({ linhas: 2, valor: 5 });
    expect(r.A.porFilial).toEqual([{ filial: '1', quantidade: 3, valor: 56, credito: 56 }]);
    expect(r.B.porConta.map(c => c.contaIxc)).toEqual(['5']);
  });
  it('exemplo de cada lado tem no máximo 10 linhas', () => {
    const muitas = Array.from({ length: 12 }, (_, i) => linha(`n${i}`, { documento: `N${i}`, conta_: '9', historico: 'Rec. Pix', credito: '1.00' }));
    const r = resumoComparacao(compararRecebimentos(muitas, CONTAS, EXCLUSOES_RECEITA_PADRAO, PERIODO), 'B', CONTAS);
    expect(r.soA.quantidade).toBe(12);
    expect(r.soA.exemplo).toHaveLength(10);
  });
  it('período da comparação: só o intervalo fechado conta (ex.: 19/11 a 22/11)', () => {
    const lista = [linha('1', { data: '2026-11-18', documento: 'P1', credito: '5.00' }), linha('2', { data: '2026-11-19', documento: 'P2', credito: '6.00' }), linha('3', { data: '2026-11-22', documento: 'P3', credito: '7.00' }), linha('4', { data: '2026-11-23', documento: 'P4', credito: '8.00' })];
    const cmp = compararRecebimentos(lista, CONTAS, EXCLUSOES_RECEITA_PADRAO, { de: '2026-11-19', ate: '2026-11-22' });
    expect(cmp.B.grupos.map(g => g.valor)).toEqual([6, 7]);
    expect(cmp.A.grupos.map(g => g.valor)).toEqual([6, 7]);
  });
  it('mesmo documento, data e conta somam crédito; crédito 0 não conta', () => {
    const cmp = compararRecebimentos([linha('1', { documento: 'G', credito: '20.00' }), linha('2', { documento: 'G', credito: '49.80' }), linha('3', { documento: 'G', credito: '30.10' }), linha('4', { documento: 'G', credito: '0.00' })], CONTAS, EXCLUSOES_RECEITA_PADRAO, PERIODO);
    expect(cmp.A.grupos).toHaveLength(1);
    expect(cmp.A.grupos[0]!.valor).toBe(99.9);
  });
});

describe('regra escolhida: quem entra em "seriam criados"', () => {
  const baixas = [
    linha('a', { documento: 'X', credito: '10.00' }),
    linha('b', { documento: 'Y', conta_: '9', historico: 'Rec. Pix', credito: '40.00' }),
    linha('c', { documento: 'Z', historico: 'Recebimento', credito: '7.00' }),
  ];
  const cmp = compararRecebimentos(baixas, CONTAS, EXCLUSOES_RECEITA_PADRAO, PERIODO);
  it('A = só o relatório; B = conta caixa; AB = caixa que as duas concordam', () => {
    expect(gruposParaRegra(cmp, 'A').map(g => g.documento)).toEqual(['X', 'Y']);
    expect(gruposParaRegra(cmp, 'B').map(g => g.documento)).toEqual(['X', 'Z']);
    expect(gruposParaRegra(cmp, 'AB').map(g => g.documento)).toEqual(['X']);
  });
  it('AB é linha a linha: o juros (excluído) sai e o recebimento de 20 entra, com o valor da linha que sobra', () => {
    const c2 = compararRecebimentos([linha('1', { documento: 'J', credito: '20.00' }), linha('2', { documento: 'J', historico: 'Rec. Juros recebidos', credito: '5.00' })], CONTAS, EXCLUSOES_RECEITA_PADRAO, PERIODO);
    expect(gruposParaRegra(c2, 'AB')).toEqual([expect.objectContaining({ documento: 'J', valor: 20 })]);
    expect(gruposParaRegra(c2, 'B')[0]!.valor).toBe(25);
  });
});

import { salvarExclusoesReceita, salvarRegraReceita } from '@/lib/ixc-sincronizacao.functions';
/** Banco falso mínimo para a configuração: lê/atualiza/insere em catalogos filtrando por tipo e acesso. */
function bancoConfig() {
  const linhas: { id: string; tipo: string; dados: Record<string, unknown> }[] = [];
  let n = 0;
  const db: any = {
    from: () => {
      const filtros: { tipo?: string; acesso?: string } = {};
      const q: any = {
        select: () => q,
        eq(col: string, v: string) { if (col === 'tipo') filtros.tipo = v; if (col === 'dados->>acesso') filtros.acesso = v; return q; },
        then(res: (v: unknown) => unknown) {
          return Promise.resolve(res({ data: linhas.filter(l => l.tipo === filtros.tipo && (!filtros.acesso || l.dados.acesso === filtros.acesso)), error: null }));
        },
        insert: async (row: any) => { linhas.push({ id: `c${++n}`, tipo: row.tipo, dados: row.dados }); return { error: null }; },
        update: (vals: any) => ({ eq: async (_c: string, id: string) => { const l = linhas.find(x => x.id === id); if (l) l.dados = vals.dados; return { error: null }; } }),
      };
      return q;
    },
  };
  return { db, linhas };
}
describe('configuração da regra e das exclusões (por acesso, só admin pela rota)', () => {
  it('salva a lista limpa por acesso e não mistura ML com IBL; atualiza em vez de duplicar', async () => {
    const { db, linhas } = bancoConfig();
    expect(await salvarExclusoesReceita(db, 'mlnet', ['  Taxa  ', 'taxa', 'Sangria'])).toEqual(['Taxa', 'Sangria']);
    await salvarExclusoesReceita(db, 'mlnet', ['Só ML']);
    await salvarExclusoesReceita(db, 'ibl', ['Outra']);
    expect(linhas.filter(l => l.tipo === 'ixc_receita_exclusao')).toHaveLength(2);
    expect(linhas.find(l => l.dados.acesso === 'mlnet')!.dados).toEqual({ acesso: 'mlnet', termos: ['Só ML'] });
    expect(linhas.find(l => l.dados.acesso === 'ibl')!.dados).toEqual({ acesso: 'ibl', termos: ['Outra'] });
  });
  it('a regra é uma de A, B ou AB; outra coisa é recusada e nada é gravado', async () => {
    const { db, linhas } = bancoConfig();
    expect(await salvarRegraReceita(db, 'ibl', 'AB')).toBe('AB');
    await expect(salvarRegraReceita(db, 'ibl', 'C' as any)).rejects.toThrow('Regra inválida.');
    expect(linhas.filter(l => l.tipo === 'ixc_receita_regra')).toEqual([expect.objectContaining({ dados: { acesso: 'ibl', regra: 'AB' } })]);
  });
});
