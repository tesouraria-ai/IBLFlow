import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const from = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: (...a: any[]) => from(...a), auth: { getUser: async () => ({ data: { user: null } }) } } }));

import {
  avisoForaDaEstrutura, ESTRUTURA_ORCAMENTO, GRUPO_FORA_DA_ESTRUTURA, naEstrutura, planosForaDaEstrutura,
  executadoDoMes, LINHA_RECEITA_ORCADA, montarLinhas, planosExtrapolados, receitaReal, resumoReceita, saldoDoPlano, salvarOrcado,
  salvarOutraReceita, excluirOutraReceita, valorOrcado, type LinhaOrcamento,
} from '@/lib/orcamento';
import { TIPOS_PADRAO } from '@/lib/tipos-receita';
import { ConteudoCardOrcamento } from '@/components/card-orcamento';

// Dados sintéticos.
const d = (id: number, c: Record<string, any>) => ({ id: String(id), classificacao: 'CUSTOS TRABALHISTAS', planoContas: 'Salários', valor: 100, empresaNome: 'M2', dataLancamento: '2026-10-01', ...c });
const orc = (linha: string, valor: number, extra: Partial<LinhaOrcamento> = {}): LinhaOrcamento => ({ competencia: '2026-10', tipo: 'despesa', linha, grupo: 'CUSTOS TRABALHISTAS', empresa: 'Todas', valor, ...extra });

describe('Orçamento: executado', () => {
  const movs = [
    d(1, { dataPagamento: '2026-10-05', valor: 100 }),
    d(2, { dataPagamento: '2026-10-20', valor: 50 }),
    d(3, { dataVencimento: '2026-10-25', valor: 999 }), // não paga
    d(4, { dataPagamento: '2026-11-03', competencia: '2026-10', valor: 30 }), // paga em novembro, competência outubro
    d(5, { dataPagamento: '2026-10-06', classificacao: 'REPASSES ( D )', planoContas: 'Aporte', valor: 999 }),
    d(6, { dataPagamento: '2026-10-06', classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: 'Retirada Fulano', valor: 999 }),
    d(7, { dataPagamento: '2026-10-06', classificacao: 'RECEITAS', planoContas: 'Retorno', valor: 999 }),
    d(8, { dataPagamento: '2026-10-07', classificacao: 'CUSTOS DOS PRODUTOS E INSU.', planoContas: 'Materiais', valor: 40, empresaNome: 'ML NET' }),
  ];
  it('soma só despesas pagas no período (fora REPASSES, retiradas e receitas)', () => {
    const caixa = executadoDoMes(movs, '2026-10', 'caixa');
    expect([...caixa.values()].map(e => [e.plano, e.valor])).toEqual([['Salários', 150], ['Materiais', 40]]);
    const comp = executadoDoMes(movs, '2026-10', 'competencia');
    expect(comp.get('SALARIOS')!.valor).toBe(180); // inclui a paga em 03/11 com competência 10/2026; a não paga fica fora
    expect(executadoDoMes(movs, '2026-10', 'caixa', 'ML NET').get('MATERIAIS')!.valor).toBe(40);
    expect(executadoDoMes(movs, '2026-10', 'caixa', 'ML NET').has('SALARIOS')).toBe(false);
  });
  it('fora da estrutura vai para "Sem grupo definido", no fim', () => {
    const g = montarLinhas([], executadoDoMes(movs, '2026-10', 'caixa'), [orc('Salários', 120)], '2026-10');
    expect(g.at(-1)!.grupo).toBe(GRUPO_FORA_DA_ESTRUTURA);
    expect(g.at(-1)).toMatchObject({ orcado: 120, executado: 190 }); // Salários (150) e Materiais (40) não estão na estrutura
  });
});

describe('Orçamento: estrutura do plano de contas', () => {
  const mov = (id: string, plano: string, valor: number) => d(Number(id), { planoContas: plano, valor, dataPagamento: '2026-10-05' });
  it('os grupos aparecem na ordem da estrutura', () => {
    const g = montarLinhas([], new Map(), [], '2026-10');
    expect(g.map(x => x.grupo)).toEqual(ESTRUTURA_ORCAMENTO.map(x => x.grupo));
    expect(g.map(x => x.grupo)).toEqual(['CUSTO COM MATERIAS E INSUMOS', 'CUSTOS TRABALHISTAS', 'CUSTOS C/ ENCARGOS TRABALHISTAS', 'DESPESAS FINANCEIRAS', 'DESPESAS TRIBUTÁRIAS', 'PARCELAMENTOS', 'CUSTOS OPERACIONAIS', 'DESPESAS COM VEICULOS', 'OUTRAS DESPESAS OPERACIONAIS', 'DESPESAS C/ IMÓVEIS', 'DESPESAS FILIAIS']);
    expect(g[0].planos.map(p => p.plano)).toEqual(['Material de Instalação e Manutenção', 'Material Rota / Backbone', 'Maquinas e Equipamentos', 'Material Suporte Tecnico', 'Uniformes', 'EPI', 'Outras Despesas Supply']);
  });
  it('plano fora da estrutura aparece em "Sem grupo definido" com o aviso', () => {
    const g = montarLinhas([], executadoDoMes([mov('1', 'Manutenção de Rota', 80), mov('2', 'Tarifas Bancárias', 10)], '2026-10', 'caixa'), [], '2026-10');
    const fora = planosForaDaEstrutura(g);
    expect(fora.map(p => [p.plano, p.executado])).toEqual([['Manutenção de Rota', 80]]);
    expect(g.at(-1)!.grupo).toBe('Sem grupo definido');
    expect(avisoForaDaEstrutura(fora.length)).toBe('Existem 1 planos fora da estrutura do orçamento.');
    expect(planosForaDaEstrutura(montarLinhas([], executadoDoMes([mov('2', 'Tarifas Bancárias', 10)], '2026-10', 'caixa'), [], '2026-10'))).toEqual([]);
  });
  it('subtotal por grupo soma os planos do grupo', () => {
    const exec = executadoDoMes([mov('1', 'Tarifas Bancárias', 10.5), mov('2', 'Juros e Multas', 4.25), mov('3', 'Aluguel', 1000)], '2026-10', 'caixa');
    const g = montarLinhas([], exec, [orc('Tarifas Bancárias', 20), orc('Estornos', 5)], '2026-10');
    const fin = g.find(x => x.grupo === 'DESPESAS FINANCEIRAS')!;
    expect(fin.executado).toBe(14.75);
    expect(fin.orcado).toBe(25);
    expect(fin.executado).toBe(fin.planos.reduce((s, p) => s + p.executado, 0));
    expect(g.find(x => x.grupo === 'DESPESAS C/ IMÓVEIS')!.executado).toBe(1000);
  });
  it('comparação de nome ignora acento e maiúsculas', () => {
    const exec = executadoDoMes([mov('1', 'SALARIOS A PAGAR', 100), mov('2', '13º a Pagar', 50), mov('3', 'manute\u00e7\u00e3o maquinas e equip.', 30), mov('4', 'cartoes de credito', 7)], '2026-10', 'caixa');
    const g = montarLinhas([], exec, [orc('salários a pagar', 90)], '2026-10');
    const trab = g.find(x => x.grupo === 'CUSTOS TRABALHISTAS')!;
    expect(trab.planos.find(p => p.plano === 'Salarios a Pagar')).toMatchObject({ executado: 100, orcado: 90 });
    expect(trab.planos.find(p => p.plano === '13º à Pagar')!.executado).toBe(50);
    expect(g.find(x => x.grupo === 'OUTRAS DESPESAS OPERACIONAIS')!.planos[0]).toMatchObject({ plano: 'Manutenção Maquinas e Equip.', executado: 0 });
    expect(g.find(x => x.grupo === 'DESPESAS FINANCEIRAS')!.planos.find(p => p.plano === 'Cartões de Credito')!.executado).toBe(7);
    // o nome antigo com erro de digitação (sem o "n") não é o da estrutura: fica fora, com aviso
    expect(planosForaDaEstrutura(g).map(p => [p.plano, p.executado])).toEqual([['manute\u00e7\u00e3o maquinas e equip.', 30]]);
    expect(naEstrutura('MANUTENCAO MAQUINAS E EQUIP.')).toEqual({ plano: 'Manutenção Maquinas e Equip.', grupo: 'OUTRAS DESPESAS OPERACIONAIS' });
    expect(naEstrutura('CARTÕES DE CRÉDITO')).toEqual({ plano: 'Cartões de Credito', grupo: 'DESPESAS FINANCEIRAS' });
  });
});

describe('Orçamento: saldo', () => {
  it('saldo = orçado − executado; negativo é "Extrapolado"', () => {
    expect(saldoDoPlano(200, 150)).toMatchObject({ saldo: 50, pct: 75, situacao: 'dentro' });
    expect(saldoDoPlano(100, 150)).toMatchObject({ saldo: -50, pct: 150, situacao: 'extrapolado' });
  });
  it('plano sem orçado não é extrapolado', () => {
    expect(saldoDoPlano(undefined, 150)).toEqual({ executado: 150, situacao: 'sem_orcamento' });
    expect(saldoDoPlano(0, 150).situacao).toBe('sem_orcamento');
  });
  it('orçado de Todas: a linha Todas; sem ela, a soma das empresas', () => {
    const linhas = [orc('X', 10, { empresa: 'M2' }), orc('X', 5, { empresa: 'ML NET' })];
    expect(valorOrcado(linhas, '2026-10', 'despesa', 'X')).toBe(15);
    expect(valorOrcado([...linhas, orc('X', 40)], '2026-10', 'despesa', 'X')).toBe(40);
    expect(valorOrcado(linhas, '2026-10', 'despesa', 'X', 'M2')).toBe(10);
    expect(valorOrcado(linhas, '2026-10', 'despesa', 'Y')).toBeUndefined();
  });
});

describe('Orçamento: card da Visão Geral', () => {
  const grupos = [{ grupo: 'G', orcado: 0, executado: 0, planos: [
    ...Array.from({ length: 7 }, (_, i) => ({ plano: `P${i}`, grupo: 'G', orcado: 100, executado: 110 + i * 10 })),
    { plano: 'Dentro', grupo: 'G', orcado: 100, executado: 50 },
    { plano: 'Sem', grupo: 'G', executado: 500 },
  ] }];
  it('lista só os extrapolados, até 5 (maior excesso primeiro)', () => {
    const r = planosExtrapolados(grupos, 5);
    expect(r.total).toBe(7);
    expect(r.itens.map(i => i.plano)).toEqual(['P6', 'P5', 'P4', 'P3', 'P2']);
    render(<ConteudoCardOrcamento mes="2026-10" extrapolados={r.itens} total={r.total} receita={null} onVerTodos={() => {}} />);
    expect(screen.getByText('Planos que extrapolaram em 10/2026')).toBeTruthy();
    expect(document.querySelectorAll('[data-extrapolado]')).toHaveLength(5);
    expect(screen.getByText('Ver todos (7)')).toBeTruthy();
  });
  it('sem extrapolação e sem orçamento de receita', () => {
    render(<ConteudoCardOrcamento mes="2026-10" extrapolados={[]} total={0} receita={resumoReceita(500, undefined, 0)} onVerTodos={() => {}} />);
    expect(screen.getByText('Nenhum plano extrapolou este mês')).toBeTruthy();
    expect(screen.getByText('Sem orçamento de receita')).toBeTruthy();
  });
  it('receita abaixo do orçado aparece no card', () => {
    render(<ConteudoCardOrcamento mes="2026-10" extrapolados={[]} total={0} receita={resumoReceita(800, 1000, 300)} onVerTodos={() => {}} />);
    expect(screen.getByText(/Receita abaixo do orçado em R\$\s?200,00/)).toBeTruthy();
  });
});

describe('Orçamento: receita', () => {
  const receitas = [
    { id: 'r1', classificacao: 'RECEITAS', planoContas: 'Cartão', item: 'X', valor: 700, empresaNome: 'M2', dataPagamento: '2026-10-03' },
    { id: 'r2', classificacao: 'RECEITAS', planoContas: 'Retorno', item: 'Y', valor: 300, empresaNome: 'M2', dataPagamento: '2026-10-04' },
    { id: 'r3', classificacao: 'REPASSES ( C )', planoContas: 'Transf', item: 'Z', valor: 5000, empresaNome: 'M2', dataPagamento: '2026-10-04' },
  ];
  it('receita real vem do Resumo por tipo (lançamentos), não de campo digitado', () => {
    expect(receitaReal(receitas, TIPOS_PADRAO, '2026-10', 'caixa')).toBe(1000);
    const linhas = [orc(LINHA_RECEITA_ORCADA, 1200, { tipo: 'receita' })];
    const r = resumoReceita(receitaReal(receitas, TIPOS_PADRAO, '2026-10', 'caixa'), valorOrcado(linhas, '2026-10', 'receita', LINHA_RECEITA_ORCADA), 0);
    expect(r.real).toBe(1000);
    expect(r.orcada).toBe(1200);
  });
  it('diferença = real − orçada; outras receitas não entram (total = real)', () => {
    const r = resumoReceita(1000, 1200, 500);
    expect(r.diferenca).toBe(-200);
    expect(r.total).toBe(1000);
    expect(r.outras).toBe(500);
    expect(r.situacao).toBe('abaixo');
    expect(resumoReceita(1300, 1200, 0).situacao).toBe('acima');
  });
  it('mês sem receita orçada: "Sem orçamento de receita", sem diferença', () => {
    const r = resumoReceita(1000, undefined, 100);
    expect(r.situacao).toBe('sem_orcamento');
    expect(r.diferenca).toBeUndefined();
    expect(r.total).toBe(1000);
  });
});

describe('Orçamento: só admin grava', () => {
  beforeEach(() => from.mockReset());
  it('usuário não admin não grava orçado nem outras receitas', async () => {
    await expect(salvarOrcado(false, { competencia: '2026-10', tipo: 'despesa', linha: 'Salários', empresa: 'Todas', valor: 10 })).rejects.toThrow(/administrador/);
    await expect(salvarOrcado(false, { competencia: '2026-10', tipo: 'receita', linha: LINHA_RECEITA_ORCADA, empresa: 'Todas', valor: 10 })).rejects.toThrow(/administrador/);
    await expect(salvarOutraReceita(false, { competencia: '2026-10', empresa: 'M2', descricao: 'Aluguel recebido', valor: 10 })).rejects.toThrow(/administrador/);
    await expect(excluirOutraReceita(false, 1)).rejects.toThrow(/administrador/);
    expect(from).not.toHaveBeenCalled();
  });
  it('admin grava com upsert na chave competência + tipo + linha + empresa', async () => {
    const upsert = vi.fn(async () => ({ error: null }));
    from.mockReturnValue({ upsert });
    await salvarOrcado(true, { competencia: '2026-10', tipo: 'despesa', linha: 'Salários', grupo: 'CUSTOS TRABALHISTAS', empresa: 'M2', valor: 10 });
    expect(from).toHaveBeenCalledWith('orcamento_mensal');
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ competencia: '2026-10', tipo: 'despesa', linha: 'Salários', empresa: 'M2', valor: 10 }), { onConflict: 'competencia,tipo,linha,empresa' });
  });
});
