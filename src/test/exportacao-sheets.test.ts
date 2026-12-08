import { describe, it, expect } from 'vitest';
import {
  grupoParaPlanilha, LARGURA_ABA, blocoDaAba, CABECALHO_EM_ABERTO, CABECALHO_LANCAMENTOS, CABECALHO_RECEITAS_IXC, competenciaDoMes, dataBR, dentroDaJanela, lerConfigExportacao,
  linhaReceitaIxc,
  linhaLancamento, mesDeReferencia, nomePlanilha, quantidadeDaAba, separarParaExportacao, valorBR, CONFIG_PADRAO, ehReceitaIxcCaixa,
  type LancamentoLido,
} from '@/lib/exportacao-sheets';

const NOV: { ano: number; mes: number } = { ano: 2026, mes: 11 };
const ixcId = (n: string) => `ixc-ibl-fn_areceber_baixas-${n}`;

const pago = (id: string, extra: Record<string, unknown> = {}): LancamentoLido => ({
  id, dados: { competencia: '2026-11', dataVencimento: '2026-11-10', dataPagamento: '2026-11-12', valor: 100, banco: 'Bradesco 123', classificacao: 'DESPESAS', planoContas: 'Energia', item: 'CONTA', formaPagamento: 'Transferência', filial: 'Filial - Açailândia', empresaNome: 'RA', status: 'pago', ...extra },
});
const aberto = (id: string, extra: Record<string, unknown> = {}): LancamentoLido => ({
  id, dados: { competencia: '2026-11', dataVencimento: '2026-11-20', valor: 50.5, banco: 'Bradesco 123', classificacao: 'DESPESAS', planoContas: 'Água', item: 'ÁGUA', centroCusto: 'ADM', empresaNome: 'RA', ...extra },
});

describe('mês de referência e nomes', () => {
  it('mês atual em São Paulo: 01/12 01h UTC ainda é 30/11 em São Paulo', () => {
    expect(mesDeReferencia(new Date('2026-12-01T01:00:00Z'))).toEqual({ ano: 2026, mes: 11 });
    expect(mesDeReferencia(new Date('2026-12-01T03:00:00Z'))).toEqual({ ano: 2026, mes: 12 });
  });
  it('nome da planilha: base com {MÊS} e {ANO} + sufixo (APP)', () => {
    expect(nomePlanilha('ORÇAMENTO {MÊS} {ANO} - ANALITICO', NOV, ' (APP)')).toBe('ORÇAMENTO NOVEMBRO 2026 - ANALITICO (APP)');
    expect(nomePlanilha('ORÇAMENTO {MÊS} {ANO} - ANALITICO', { ano: 2026, mes: 3 }, '')).toBe('ORÇAMENTO MARÇO 2026 - ANALITICO');
    expect(competenciaDoMes(NOV)).toBe('2026-11');
  });
});

describe('formatos de data e valor', () => {
  it('data ISO → dd/mm/aaaa; sem data → vazio', () => {
    expect(dataBR('2026-11-05')).toBe('05/11/2026');
    expect(dataBR('2026-11-05 10:00:00')).toBe('05/11/2026');
    expect(dataBR('')).toBe('');
    expect(dataBR(null)).toBe('');
  });
  it('valor com vírgula decimal, duas casas; sinal preservado; sem número → vazio', () => {
    expect(valorBR(106.85)).toBe('106,85');
    expect(valorBR(-0.2)).toBe('-0,20');
    expect(valorBR(1234.5)).toBe('1234,50');
    expect(valorBR(undefined)).toBe('');
  });
});

describe('separação: pago, em aberto, retiradas', () => {
  it('pago do mês (com data de pagamento) vai para ANALITICO; em aberto (sem pagamento) para Em aberto', () => {
    const sep = separarParaExportacao([pago('1'), aberto('2')], NOV);
    expect(sep.analitico.map(d => d.id)).toEqual(['1']);
    expect(sep.emAberto.map(d => d.id)).toEqual(['2']);
  });
  it('competência de outro mês fica de fora; sem competência, vale o vencimento', () => {
    const outro = pago('3', { competencia: '2026-10' });
    const semComp = aberto('4', { competencia: undefined, dataVencimento: '2026-11-03' });
    const sep = separarParaExportacao([outro, semComp], NOV);
    expect(sep.analitico).toHaveLength(0);
    expect(sep.emAberto.map(d => d.id)).toEqual(['4']);
  });
  it('cancelado e rejeitado ficam de fora de todas as abas', () => {
    const sep = separarParaExportacao([pago('5', { situacaoPagamento: 'cancelada' }), aberto('6', { status: 'rejeitado' })], NOV);
    expect(sep.analitico).toHaveLength(0);
    expect(sep.emAberto).toHaveLength(0);
    expect(sep.retiradas).toHaveLength(0);
  });
  it('RETIRADAS: pagas e em aberto cuja classificação contém RETIRADA', () => {
    const sep = separarParaExportacao([
      pago('7', { classificacao: 'RETIRADA DE SÓCIOS' }), aberto('8', { classificacao: 'retirada gasolina' }), aberto('9', { classificacao: 'DESPESAS' }),
    ], NOV);
    expect(sep.retiradas.map(d => d.id).sort()).toEqual(['7', '8']);
    expect(sep.analitico.map(d => d.id)).toContain('7');
    expect(sep.emAberto.map(d => d.id)).toContain('8');
  });
  it('a mesma linha em duas consultas não entra duas vezes', () => {
    const sep = separarParaExportacao([pago('10'), pago('10')], NOV);
    expect(sep.analitico).toHaveLength(1);
  });
});

describe('receitas do caixa: ANALITICO sem caixa, receitas IXC com o formato da aba DADOS', () => {
  const caixaIxc = (n: string, extra: Record<string, unknown> = {}): LancamentoLido => ({
    id: ixcId(n), dados: { competencia: '2026-11', dataVencimento: '2026-11-03', dataPagamento: '2026-11-03', valor: 80, banco: 'Dinheiro', classificacao: 'RECEITAS', planoContas: 'Dinheiro', item: 'VENDA BALCÃO', formaPagamento: 'DINHEIRO SISTEMA', filial: 'Filial - Igarapé', empresaNome: 'IBL NET', ixc: { documento: 'DOC-77' }, ...extra },
  });
  it('receita do caixa NÃO entra no ANALITICO, mas entra em Receitas IXC quando é do IXC', () => {
    const sep = separarParaExportacao([caixaIxc('1')], NOV);
    expect(sep.analitico).toHaveLength(0);
    expect(sep.receitasIxc.map(d => d.id)).toEqual([ixcId('1')]);
  });
  it('critério: receita de caixa (RECEITAS, Dinheiro/Depósitos) das empresas IXC, de qualquer origem; ER DE ABREU conta como IBL NET', () => {
    expect(ehReceitaIxcCaixa({ classificacao: 'RECEITAS', banco: 'Dinheiro', empresaNome: 'IBL NET' })).toBe(true);
    expect(ehReceitaIxcCaixa({ classificacao: 'RECEITAS', banco: 'Depósitos Sistema', empresaNome: 'ML NET' })).toBe(true);
    expect(ehReceitaIxcCaixa({ classificacao: 'RECEITAS', banco: 'Dinheiro', empresaNome: 'NET PARA' })).toBe(true);
    expect(ehReceitaIxcCaixa({ classificacao: 'RECEITAS', banco: 'Dinheiro', empresaNome: 'ER DE ABREU' })).toBe(true);
    expect(ehReceitaIxcCaixa({ classificacao: 'RECEITAS', banco: 'Dinheiro', empresaNome: 'RA' })).toBe(false);
    expect(ehReceitaIxcCaixa({ classificacao: 'DESPESAS', banco: 'Dinheiro', empresaNome: 'IBL NET' })).toBe(false);
    expect(ehReceitaIxcCaixa({ classificacao: 'RECEITAS', banco: 'Bradesco', empresaNome: 'IBL NET' })).toBe(false);
  });
  it('planilha: receita de caixa sem id do IXC também entra; id = id do lançamento no app', () => {
    const sep = separarParaExportacao([{ id: 'PLAN-REC-7', dados: { competencia: '2026-11', dataVencimento: '2026-11-04', dataPagamento: '2026-11-04', valor: 33, banco: 'Depósitos Sistema', classificacao: 'RECEITAS', planoContas: 'Depósitos', item: 'DEPÓSITO LOJA', formaPagamento: 'DEPOSITO SISTEMA', filial: 'Filial - Paragominas (IBL)', empresaNome: 'ER DE ABREU', status: 'pago' } }], NOV);
    expect(sep.receitasIxc.map(d => d.id)).toEqual(['PLAN-REC-7']);
    expect(linhaReceitaIxc(sep.receitasIxc[0]!)).toEqual(['04/11/2026', 'IBL NET', 'Paragominas (IBL)', false, 'DEPÓSITO LOJA', '', '33,00', 'N', 'Depósitos Sistema', 'C', '', 'Deposito Sistema', 'PLAN-REC-7']);
  });
  it('abas de lançamentos mantêm "Filial - " (ANALITICO, Em aberto, RETIRADAS)', () => {
    const base = { dataVencimento: '2026-11-10', dataPagamento: '2026-11-12', valor: 100, banco: 'Bradesco 123', classificacao: 'DESPESAS', planoContas: 'Energia', item: 'CONTA', formaPagamento: 'Transferência', empresaNome: 'RA' };
    expect(linhaLancamento({ ...base, filial: 'Filial - Bragança' }, 'lancamentos')[6]).toBe('Filial - Bragança');
    expect(linhaLancamento({ ...base, filial: 'Bragança' }, 'lancamentos')[6]).toBe('Filial - Bragança');
    expect(linhaLancamento({ ...base, filial: 'Bragança' }, 'em_aberto')[6]).toBe('Filial - Bragança');
    expect(linhaLancamento({ ...base, filial: '' }, 'lancamentos')[6]).toBe('');
  });
  it('Receitas IXC mantêm a filial sem prefixo (aba DADOS: "Açailândia")', () => {
    expect(linhaReceitaIxc({ dataPagamento: '2026-11-03', empresaNome: 'RA', filial: 'Filial - Açailândia', item: 'VENDA', valor: 1, banco: 'Dinheiro', formaPagamento: 'DINHEIRO SISTEMA', id: 'x' })[2]).toBe('Açailândia');
    expect(linhaReceitaIxc({ dataPagamento: '2026-11-03', empresaNome: 'RA', filial: 'Bragança', item: 'VENDA', valor: 1, banco: 'Dinheiro', formaPagamento: 'DINHEIRO SISTEMA', id: 'x' })[2]).toBe('Bragança');
  });
  it('linha de Receitas IXC: sangria FALSE, status N, conta do caixa, forma e id (documento IXC)', () => {
    const linha = linhaReceitaIxc({ dataPagamento: '2026-11-03', empresaNome: 'IBL NET', filial: 'Filial - Igarapé', item: 'VENDA BALCÃO', valor: 80, banco: 'Dinheiro', formaPagamento: 'DINHEIRO SISTEMA', ixc: { documento: 'DOC-77' } });
    expect(linha).toEqual(['03/11/2026', 'IBL NET', 'Igarapé', false, 'VENDA BALCÃO', '', '80,00', 'N', 'CAIXA DINHEIRO GERAL', 'C', '', 'Dinheiro Sistema', 'DOC-77']);
    const dep = linhaReceitaIxc({ dataPagamento: '2026-11-04', empresaNome: 'NET PARA', filial: 'Filial - X', item: 'DEP', valor: 10, banco: 'Depósitos Sistema', formaPagamento: 'DEPOSITO SISTEMA', id: 'fallback' });
    expect(dep[8]).toBe('Depósitos Sistema');
    expect(dep[11]).toBe('Deposito Sistema');
    expect(dep[12]).toBe('fallback');
  });
});

describe('cabeçalhos e blocos das abas', () => {
  it('ANALITICO, Em aberto e RETIRADAS usam os cabeçalhos exatos (Em aberto termina em Centro)', () => {
    expect(CABECALHO_LANCAMENTOS).toEqual(['Data De Vencimento', 'Classificação', 'Plano de Contas', 'Descrição', 'Forma de Pagamento', 'Banco', 'Filial', 'Valor', 'Data do Pagamento', 'Grupo']);
    expect(CABECALHO_EM_ABERTO[9]).toBe('Centro');
    expect(CABECALHO_RECEITAS_IXC).toEqual(['data', 'Grupo', 'filialMovimento', 'sangria', 'historico', 'natureza', 'valor', 'status', 'conta', 'tipoMovimento', 'observacoes', 'Forma de Pagamento', 'id']);
    expect(CABECALHO_RECEITAS_IXC).toHaveLength(13);
    expect(CABECALHO_RECEITAS_IXC[11]).toBe('Forma de Pagamento'); // coluna L
    expect(CABECALHO_RECEITAS_IXC).not.toContain('usuário');
  });
  it('bloco: cabeçalho + uma linha por lançamento; Em aberto com o centro; ANALITICO com o grupo', () => {
    const sep = separarParaExportacao([pago('1'), aberto('2')], NOV);
    const analitico = blocoDaAba('ANALITICO', sep);
    expect(analitico[1]).toEqual(['10/11/2026', 'DESPESAS', 'Energia', 'CONTA', 'Transferência', 'Bradesco 123', 'Filial - Açailândia', '100,00', '12/11/2026', 'RA']);
    const emAberto = blocoDaAba('Em aberto', sep);
    expect(emAberto[1]![9]).toBe('ADM');
    expect(quantidadeDaAba('ANALITICO', sep)).toBe(1);
    expect(quantidadeDaAba('Em aberto', sep)).toBe(1);
  });
  it('sem lançamentos: só o cabeçalho (o excedente antigo é limpo depois)', () => {
    expect(blocoDaAba('RETIRADAS', separarParaExportacao([], NOV))).toEqual([[...CABECALHO_LANCAMENTOS]]);
  });
});

describe('configuração e janela de horário', () => {
  it('padrões: desligada, janela 07:00–19:00, nome com o sufixo (APP) no fluxo', () => {
    expect(CONFIG_PADRAO).toMatchObject({ ativo: false, janela: { inicio: '07:00', fim: '19:00' } });
    expect(lerConfigExportacao(null)).toMatchObject({ ativo: false, emails: [] });
    expect(lerConfigExportacao({ ativo: true, emails: ['a@b.com', 3 as any] })).toMatchObject({ ativo: true, emails: ['a@b.com'] });
  });
  it('dentro da janela (São Paulo): 07:00 e 19:00 incluídos, 06:59 e 19:01 fora', () => {
    const j = { inicio: '07:00', fim: '19:00' };
    expect(dentroDaJanela(new Date('2026-11-25T10:00:00Z'), j)).toBe(true); // 07:00 BRT
    expect(dentroDaJanela(new Date('2026-11-25T22:00:00Z'), j)).toBe(true); // 19:00 BRT
    expect(dentroDaJanela(new Date('2026-11-25T09:59:00Z'), j)).toBe(false); // 06:59 BRT
    expect(dentroDaJanela(new Date('2026-11-25T01:00:00Z'), j)).toBe(false); // 22:00 BRT do dia anterior
  });
});

describe('colunas de escrita e nomes de grupo', () => {
  it('larguras: A:J para ANALITICO, Em aberto e RETIRADAS; A:M para Receitas IXC', () => {
    expect(LARGURA_ABA).toEqual({ ANALITICO: 10, 'Em aberto': 10, RETIRADAS: 10, 'Receitas IXC': 13 });
  });
  it('OLIVEIRA vira RA; ER DE ABREU vira IBL NET; as demais ficam com o nome do app', () => {
    expect(grupoParaPlanilha('OLIVEIRA')).toBe('RA');
    expect(grupoParaPlanilha('ER DE ABREU')).toBe('IBL NET');
    expect(grupoParaPlanilha('Er de Abreu')).toBe('IBL NET');
    for (const g of ['RA', 'LA', 'M2', 'H3', 'VE', 'ATALAIA', 'ML NET', 'IBL NET', 'NET PARA']) expect(grupoParaPlanilha(g)).toBe(g);
  });
  it('Grupo do ANALITICO e Centro do Em aberto passam pelo mesmo mapeamento', () => {
    const sep = separarParaExportacao([pago('1', { empresaNome: 'OLIVEIRA' }), aberto('2', { centroCusto: 'ER DE ABREU' })], NOV);
    expect(blocoDaAba('ANALITICO', sep)[1]![9]).toBe('RA');
    expect(blocoDaAba('Em aberto', sep)[1]![9]).toBe('IBL NET');
  });
});

describe('competência do ANALITICO', () => {
  it('paga nos primeiros dias do mês seguinte com competência do mês: entra', () => {
    const sep = separarParaExportacao([pago('1', { dataPagamento: '2026-12-02' })], NOV);
    expect(sep.analitico.map(d => d.id)).toEqual(['1']);
  });
  it('competência anterior paga no dia 03 do mês: não entra', () => {
    const sep = separarParaExportacao([pago('2', { competencia: '2026-10', dataVencimento: '2026-10-28', dataPagamento: '2026-11-03' })], NOV);
    expect(sep.analitico).toHaveLength(0);
  });
  it('todas as classificações entram (receita comum e despesa), exceto as receitas de caixa', () => {
    const sep = separarParaExportacao([
      pago('3', { classificacao: 'RECEITAS', banco: 'Bradesco', planoContas: 'Pix' }),
      pago('4', { classificacao: 'DESPESAS', banco: 'Bradesco' }),
      pago('5', { classificacao: 'RECEITAS', banco: 'Dinheiro', planoContas: 'Dinheiro' }),
    ], NOV);
    expect(sep.analitico.map(d => d.id).sort()).toEqual(['3', '4']);
  });
});

describe('linhas-espelho do extrato e valor zero ficam de fora', () => {
  it('linha-espelho (extrato, valor 0, vinculada) fica fora; o lançamento vinculado entra com o valor', () => {
    const espelho = { id: 'mwutnxfctdflwt326', dados: { origem: 'extrato', competencia: '2026-11', dataVencimento: '2026-11-23', dataPagamento: '2026-11-23', valor: 0, valorOriginal: 2274.58, vinculadoA: 'PLAN-Gusta-Nov-L212', banco: 'Bradesco', classificacao: 'DESPESAS', planoContas: 'Frete', item: 'CASTANHAL', empresaNome: 'RA' } };
    const vinculado = pago('PLAN-Gusta-Nov-L212', { valor: 2274.58, item: 'CASTANHAL', origem: 'manual' });
    const sep = separarParaExportacao([espelho, vinculado], NOV);
    expect(sep.analitico.map(d => d.id)).toEqual(['PLAN-Gusta-Nov-L212']);
    expect(blocoDaAba('ANALITICO', sep)[1]![7]).toBe('2274,58');
  });
  it('mesclado (mescladoEm) de extrato também fica fora, mesmo com valor diferente de zero', () => {
    const sep = separarParaExportacao([pago('1', { origem: 'extrato', mescladoEm: '2026-11-25T10:00:00Z', valor: 50 })], NOV);
    expect(sep.analitico).toHaveLength(0);
  });
  it('nenhuma linha com valor zero é exportada, nem em Em aberto nem em RETIRADAS', () => {
    const sep = separarParaExportacao([pago('2', { valor: 0 }), aberto('3', { valor: '0', classificacao: 'RETIRADA' }), aberto('4', { valor: 10 })], NOV);
    expect(sep.analitico).toHaveLength(0);
    expect(sep.emAberto.map(d => d.id)).toEqual(['4']);
    expect(sep.retiradas).toHaveLength(0);
  });
  it('extrato sem vínculo e com valor é lançamento normal (não é espelho)', () => {
    const sep = separarParaExportacao([pago('5', { origem: 'extrato', valor: 40 })], NOV);
    expect(sep.analitico.map(d => d.id)).toEqual(['5']);
  });
});

describe('Receitas IXC com todo o caixa das empresas IXC (novembro/2026)', () => {
  // Volumes e somas de novembro/2026 (centavos exatos): IBL NET 2.836 / R$ 127.531,10; ML NET 921 / R$ 80.728,00;
  // NET PARA 414 / R$ 29.643,50. Cada grupo recebe a mistura de origens (sincronização IXC e planilha).
  const grupos: [string, string, number, number][] = [
    ['IBL NET', 'Paragominas (IBL)', 2836, 12753110],
    ['ML NET', 'Capanema', 921, 8072800],
    ['NET PARA', 'Paragominas', 414, 2964350],
  ];
  const lancamentosDoGrupo = (empresa: string, filial: string, n: number, centavos: number): LancamentoLido[] => {
    const base = Math.floor(centavos / n);
    const ultimo = centavos - base * (n - 1);
    return Array.from({ length: n }, (_, i) => ({
      id: i % 3 === 0 ? `PLAN-REC-${empresa}-${i}` : `ixc-ibl-fn_areceber_baixas-${empresa}-${i}`,
      dados: {
        competencia: '2026-11', dataVencimento: '2026-11-05', dataPagamento: '2026-11-05', valor: (i === n - 1 ? ultimo : base) / 100,
        banco: i % 2 ? 'Depósitos Sistema' : 'Dinheiro', classificacao: 'RECEITAS', planoContas: 'Dinheiro', item: `VENDA ${i}`,
        formaPagamento: i % 2 ? 'DEPOSITO SISTEMA' : 'DINHEIRO SISTEMA', filial: `Filial - ${filial}`, empresaNome: empresa, status: 'pago',
        ixc: i % 3 === 0 ? undefined : { documento: `DOC-${i}` },
      },
    }));
  };

  it('IBL NET 2.836 (R$ 127.531,10), ML NET 921 (R$ 80.728,00), NET PARA 414 (R$ 29.643,50), de qualquer origem', () => {
    const lidos = grupos.flatMap(([e, f, n, c]) => lancamentosDoGrupo(e, f, n, c));
    // fora da aba: outra empresa, outro banco e receita cancelada
    lidos.push({ id: 'PLAN-RA-1', dados: { competencia: '2026-11', dataVencimento: '2026-11-05', dataPagamento: '2026-11-05', valor: 10, banco: 'Dinheiro', classificacao: 'RECEITAS', item: 'RA', empresaNome: 'RA', status: 'pago' } });
    lidos.push({ id: 'PLAN-IBL-X', dados: { competencia: '2026-11', dataVencimento: '2026-11-05', dataPagamento: '2026-11-05', valor: 10, banco: 'Dinheiro', classificacao: 'RECEITAS', item: 'CANCELADO', empresaNome: 'IBL NET', status: 'rejeitado' } });
    const sep = separarParaExportacao(lidos, NOV);
    const porGrupo = new Map<string, { n: number; c: number }>();
    for (const d of sep.receitasIxc) {
      const linha = linhaReceitaIxc(d);
      const g = String(linha[1]);
      const atual = porGrupo.get(g) ?? { n: 0, c: 0 };
      atual.n++; atual.c += Math.round(Number(String(linha[6]).replace(',', '.')) * 100);
      porGrupo.set(g, atual);
    }
    expect(porGrupo.get('IBL NET')).toEqual({ n: 2836, c: 12753110 });
    expect(porGrupo.get('ML NET')).toEqual({ n: 921, c: 8072800 });
    expect(porGrupo.get('NET PARA')).toEqual({ n: 414, c: 2964350 });
    expect(porGrupo.has('RA')).toBe(false);
    expect(sep.receitasIxc).toHaveLength(2836 + 921 + 414);
  });

  it('planilha: id = id do lançamento e forma pelo banco; IXC: documento IXC', () => {
    const sep = separarParaExportacao(lancamentosDoGrupo('ML NET', 'Capanema', 2, 1000), NOV);
    const porId = Object.fromEntries(sep.receitasIxc.map(d => [d.id, linhaReceitaIxc(d)]));
    expect(porId['PLAN-REC-ML NET-0']![12]).toBe('PLAN-REC-ML NET-0');
    expect(porId['ixc-ibl-fn_areceber_baixas-ML NET-1']![12]).toBe('DOC-1');
    expect(porId['PLAN-REC-ML NET-0']![11]).toBe('Dinheiro Sistema'); // banco Dinheiro
    expect(porId['ixc-ibl-fn_areceber_baixas-ML NET-1']![11]).toBe('Deposito Sistema'); // Depósitos Sistema
  });

  it('ER DE ABREU entra como IBL NET (grupo da linha na planilha)', () => {
    const sep = separarParaExportacao([{ id: 'PLAN-REC-9', dados: { competencia: '2026-11', dataVencimento: '2026-11-05', dataPagamento: '2026-11-05', valor: 5, banco: 'Dinheiro', classificacao: 'RECEITAS', item: 'X', empresaNome: 'ER DE ABREU', status: 'pago' } }], NOV);
    expect(linhaReceitaIxc(sep.receitasIxc[0]!)[1]).toBe('IBL NET');
  });
});
