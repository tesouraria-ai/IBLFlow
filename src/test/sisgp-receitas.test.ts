import { describe, it, expect } from 'vitest';
import {
  dadosDaReceitaCaixa, ehLayoutReceitasCaixa, ehReceitaCaixaSisgp, empresaDaReceita, lerReceitasCaixa, planejarReceitasCaixa,
  somaBaldesReceitas, type ContextoReceitasCaixa, type LinhaReceitaCaixa,
} from '@/lib/sisgp-receitas';

const CABECALHOS = ['data', 'Grupo', 'filialMovimento', 'sangria', 'historico', 'natureza', 'valor', 'status', 'conta', 'tipoMovimento', 'usuário', 'observacoes', 'Forma de Pagamento', 'id'];
const FILIAIS = [
  { empresa: 'RA', filial: 'Filial - Açailândia' }, { empresa: 'RA', filial: 'Filial - Castanhal' },
  { empresa: 'VE', filial: 'Filial - Dom Eliseu' }, { empresa: 'LA', filial: 'Filial - Igarapé' },
];

const linha = (p: Partial<LinhaReceitaCaixa> = {}): LinhaReceitaCaixa => ({
  linha: 2, id: '1001', data: '2026-11-16', grupo: 'RA', filialMovimento: 'Açailândia', sangria: '', historico: 'VENDA CAIXA',
  natureza: '', valor: 100, status: 'A', conta: 'CAIXA 01', tipoMovimento: 'C', usuario: 'LOJA', observacoes: '', formaPagamento: 'DINHEIRO SISTEMA', ...p,
});
const ctx = (existentes: ContextoReceitasCaixa['existentes'] = []): ContextoReceitasCaixa => ({ filiais: FILIAIS, existentes });

describe('arquivo de receitas do caixa', () => {
  it('reconhece o layout pelos cabeçalhos (sem acento e maiúsculas) e não confunde com a programação de despesas', () => {
    expect(ehLayoutReceitasCaixa(CABECALHOS)).toBe(true);
    expect(ehLayoutReceitasCaixa(['dataVencimento', 'natureza', 'fornecedor_historico', 'valorOriginal', 'valorBaixa', 'dataBaixa', 'numeroTitulo', 'OBS'])).toBe(false);
  });

  it('lê as linhas: data dd/mm/aaaa ou serial, valor com vírgula, campos de texto aparados', () => {
    const [l] = lerReceitasCaixa([{ data: '16/11/2026', Grupo: ' RA ', filialMovimento: 'Castanhal', valor: '1.234,50', id: 77, 'Forma de Pagamento': 'DINHEIRO SISTEMA', tipoMovimento: 'C', status: 'A', historico: 'VENDA', usuário: 'LOJA' }]);
    expect(l).toMatchObject({ id: '77', data: '2026-11-16', grupo: 'RA', valor: 1234.5, formaPagamento: 'DINHEIRO SISTEMA' });
  });
});

describe('empresa da receita (coluna Grupo)', () => {
  it('empresas válidas', () => {
    for (const g of ['ATALAIA', 'H3', 'LA', 'M2', 'RA', 'VE']) expect(empresaDaReceita(g, 'Açailândia')).toBe(g);
  });
  it('OLIVEIRA e OUTROS com filial Castanhal viram RA; sem Castanhal não', () => {
    expect(empresaDaReceita('OLIVEIRA', 'Castanhal')).toBe('RA');
    expect(empresaDaReceita('OUTROS', 'CASTANHAL')).toBe('RA');
    expect(empresaDaReceita('OLIVEIRA', 'Açailândia')).toBeUndefined();
    expect(empresaDaReceita('OUTROS', '')).toBeUndefined();
  });
  it('outro grupo desconhecido não é empresa válida', () => {
    expect(empresaDaReceita('FOO', 'Açailândia')).toBeUndefined();
  });
});

describe('prévia: cada linha cai num balde e o total fecha', () => {
  const lidas = [
    linha({ id: '1', grupo: 'OLIVEIRA', filialMovimento: 'Castanhal', valor: 50 }),             // criar dinheiro, RA
    linha({ id: '2', grupo: 'RA', formaPagamento: 'DEPOSITO SISTEMA', valor: 200 }),            // criar depósito
    linha({ id: '3', grupo: 'IBL NET', valor: 10 }),                                            // ixc
    linha({ id: '4', grupo: 'ML NET', valor: 11 }),                                             // ixc
    linha({ id: '5', grupo: 'NET PARA', valor: 12 }),                                           // ixc
    linha({ id: '6', status: 'X', valor: 13 }),                                                 // cancelado
    linha({ id: '7', status: 'E', valor: 14 }),                                                 // estorno
    linha({ id: '8', tipoMovimento: 'D', valor: 15 }),                                          // não é crédito
    linha({ id: '9', grupo: 'FOO', valor: 16 }),                                                // não reconhecida
    linha({ id: '10', grupo: 'OLIVEIRA', filialMovimento: 'Açailândia', valor: 17 }),          // OLIVEIRA fora de Castanhal
    linha({ id: '11', formaPagamento: 'PIX', valor: 18 }),                                      // forma não tratada
    linha({ id: '12', valor: 0 }),                                                              // inválida (valor zero)
    linha({ id: '', valor: 19 }),                                                               // inválida (sem id)
    linha({ id: '13', data: '', valor: 20 }),                                                   // inválida (sem data)
    linha({ id: '14', grupo: 'VE', valor: 21, filialMovimento: 'Dom Eliseu' }),                // criar dinheiro, VE
  ];
  const p = planejarReceitasCaixa(lidas, ctx());

  it('o total de linhas lidas é o total de linhas do arquivo', () => {
    expect(p.lidas).toBe(lidas.length);
    expect(p.totais.lidas).toBe(lidas.length);
  });
  it('cada empresa fecha: a soma dos baldes é igual às linhas lidas', () => {
    for (const r of Object.values(p.porEmpresa)) expect(somaBaldesReceitas(r)).toBe(r.lidas);
    expect(somaBaldesReceitas(p.totais)).toBe(lidas.length);
  });
  it('contagens por balde', () => {
    // RA: a linha 1 (OLIVEIRA com Castanhal), a 10 (OLIVEIRA fora de Castanhal: RA em qualquer filial), a 2 (depósito) e a 11 (PIX).
    expect(p.porEmpresa.RA).toMatchObject({ criarDinheiro: 2, criarDeposito: 1, formaNaoTratada: 1 });
    expect(p.porEmpresa.OLIVEIRA).toBeUndefined();
    expect(p.porEmpresa['IBL NET']).toMatchObject({ ixc: 1 });
    expect(p.porEmpresa['ML NET']).toMatchObject({ ixc: 1 });
    expect(p.porEmpresa['NET PARA']).toMatchObject({ ixc: 1 });
    expect(p.totais).toMatchObject({ ixc: 3, cancelado: 2, naoCredito: 1, naoReconhecida: 1, formaNaoTratada: 1, invalida: 3, criarDinheiro: 3, criarDeposito: 1 });
    expect(p.porEmpresa.VE).toMatchObject({ criarDinheiro: 1 });
  });
  it('valores: a criar e o ignorado somam as linhas de cada balde', () => {
    expect(p.totais.valorCriar).toBe(50 + 200 + 17 + 21);
    expect(p.porEmpresa['IBL NET'].valorIgnorado).toBe(10);
    expect(p.totais.valorIgnorado).toBe(10 + 11 + 12 + 13 + 14 + 15 + 16 + 18 + 0 + 19 + 20);
  });
  it('criar: Dinheiro e Depósitos Sistema com o formato dos PLAN-rec existentes', () => {
    const dinheiro = p.criar.find(i => i.idPlanilha === '1')!;
    expect(dinheiro).toMatchObject({ id: 'sisgp-rec-1', empresa: 'RA', banco: 'Dinheiro', plano: 'Dinheiro', formaPagamento: 'Dinheiro Sistema', valor: 50, data: '2026-11-16', competencia: '2026-11' });
    const deposito = p.criar.find(i => i.idPlanilha === '2')!;
    expect(deposito).toMatchObject({ banco: 'Depósitos Sistema', plano: 'Depósitos', formaPagamento: 'Deposito Sistema' });
  });
  it('Castanhal (filial sem cadastro) grava o texto do arquivo e conta como filial sem casamento', () => {
    const castanhal = p.criar.find(i => i.idPlanilha === '1')!;
    expect(castanhal.filial).toBe('Filial - Castanhal'); // existe no cadastro de teste: casa
    expect(p.filiaisSemCadastro).toBe(0);
    const semCadastro = planejarReceitasCaixa([linha({ id: 'x', filialMovimento: 'Marabá', valor: 5 })], ctx());
    expect(semCadastro.criar[0]!.filial).toBe('Filial - Marabá');
    expect(semCadastro.filiaisSemCadastro).toBe(1);
  });
});

describe('duplicidade: já existe, um para um', () => {
  it('receita do mesmo banco, empresa, valor (±0,01) e data não é criada de novo', () => {
    const existente = { id: 'PLAN-REC-9', banco: 'Dinheiro', empresaNome: 'RA', dataPagamento: '2026-11-16', valor: 100.005 };
    const p = planejarReceitasCaixa([linha({ id: '1001', valor: 100 })], ctx([existente]));
    expect(p.criar).toHaveLength(0);
    expect(p.jaExiste).toEqual([expect.objectContaining({ existenteId: 'PLAN-REC-9', empresa: 'RA' })]);
    expect(p.porEmpresa.RA!.jaExiste).toBe(1);
  });
  it('cada lançamento existente casa com um só: duas linhas iguais e um existente → uma já existe, uma criada', () => {
    const existente = { id: 'PLAN-REC-9', banco: 'Dinheiro', empresaNome: 'RA', dataPagamento: '2026-11-16', valor: 100 };
    const p = planejarReceitasCaixa([linha({ id: 'a', valor: 100 }), linha({ id: 'b', valor: 100 })], ctx([existente]));
    expect(p.jaExiste).toHaveLength(1);
    expect(p.criar).toHaveLength(1);
    expect(somaBaldesReceitas(p.totais)).toBe(2);
  });
  it('outro banco, outra data ou outro valor não casa', () => {
    const outros = [
      { id: 'a', banco: 'Depósitos Sistema', empresaNome: 'RA', dataPagamento: '2026-11-16', valor: 100 },
      { id: 'b', banco: 'Dinheiro', empresaNome: 'RA', dataPagamento: '2026-11-17', valor: 100 },
      { id: 'c', banco: 'Dinheiro', empresaNome: 'RA', dataPagamento: '2026-11-16', valor: 100.5 },
    ];
    const p = planejarReceitasCaixa([linha({ id: '1001', valor: 100 })], ctx(outros));
    expect(p.criar).toHaveLength(1);
    expect(p.jaExiste).toHaveLength(0);
  });
  it('id repetido dentro do arquivo: a segunda linha é inválida (não cria duas vezes)', () => {
    const p = planejarReceitasCaixa([linha({ id: '5', valor: 10 }), linha({ id: '5', valor: 10 })], ctx());
    expect(p.criar).toHaveLength(1);
    expect(p.totais.invalida).toBe(1);
  });
  it('reimportar: a receita já gravada (id sisgp-rec-<id>) vira "já existe"', () => {
    const primeira = planejarReceitasCaixa([linha({ id: '77', valor: 42 })], ctx());
    const gravada = { id: primeira.criar[0]!.id, banco: 'Dinheiro', empresaNome: 'RA', dataPagamento: '2026-11-16', valor: 42 };
    const segunda = planejarReceitasCaixa([linha({ id: '77', valor: 42 })], ctx([gravada]));
    expect(segunda.criar).toHaveLength(0);
    expect(segunda.jaExiste[0]!.existenteId).toBe('sisgp-rec-77');
  });
});

describe('registro gravado', () => {
  it('conciliado com o caixa SISGP, na data às 12:00Z, com o id da planilha e a observação', () => {
    const [item] = planejarReceitasCaixa([linha({ id: '1001', observacoes: 'troco', valor: 99.08 })], ctx()).criar;
    const dados = dadosDaReceitaCaixa(item!, '2026-11-25T12:00:00Z', 'lote-sisgp-rec-x');
    expect(dados).toMatchObject({
      id: 'sisgp-rec-1001', classificacao: 'RECEITAS', planoContas: 'Dinheiro', item: 'VENDA CAIXA', banco: 'Dinheiro', formaPagamento: 'Dinheiro Sistema',
      dataPagamento: '2026-11-16', dataVencimento: '2026-11-16', dataLancamento: '2026-11-16', competencia: '2026-11', valor: 99.08,
      status: 'conciliado', origem: 'sisgp', conciliacaoManual: true, conciliadoCom: 'SISGP-CAIXA-REC-1001', conciliadoPor: 'SISGP',
      conciliadoEm: '2026-11-16T12:00:00.000Z', lote: 'lote-sisgp-rec-x', alteradoPor: 'SISGP',
    });
    expect((dados.sisgp as any).observacoes).toBe('troco');
    expect(ehReceitaCaixaSisgp(dados)).toBe(true);
    expect(ehReceitaCaixaSisgp({ ...dados, conciliadoCom: 'MANUAL-CAIXA-IXC-RA-1' })).toBe(false);
  });
});
