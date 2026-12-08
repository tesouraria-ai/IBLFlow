import { describe, it, expect } from 'vitest';
import {
  calcularPendencias, pendenciasDeLancamento, responsavelDe, fecharResolvidas, indicadores, escopoCobranca, filtrarPorEscopo,
  mensagemCobranca, visivelEm, faixaIdade, foraDaCobranca, type LancamentoCobranca, type PendenciaCobranca,
} from '@/lib/cobranca-baixas';

// Calendário de referência: 2026-01-02 é sexta; 03 sábado; 04 domingo; 05 segunda.
const SEX = '2026-01-02', SAB = '2026-01-03', DOM = '2026-01-04', SEG = '2026-01-05';
const base = (x: Partial<LancamentoCobranca> = {}): LancamentoCobranca => ({
  id: 'x', empresa: 'RA', filial: 'Filial - Açailândia', titulo: '9001', fornecedor: 'MERCADO', descricao: 'CONTA', valor: 150,
  classificacao: 'DESPESAS C/ IMÓVEIS', plano: 'Energia', banco: 'BB 1111-1', status: 'pendente', dataVencimento: '2025-12-20', dataPagamento: '',
  ...x,
});
const SISGP = (x: Partial<LancamentoCobranca> = {}) => base({ id: 'sisgp-ra-9001', ...x });
const IXC = (x: Partial<LancamentoCobranca> = {}) => base({ id: 'ixc-ibl-fn_apagar-510891', ...x });
const EXTRATO = (x: Partial<LancamentoCobranca> = {}) => base({ id: 'ext-1', origem: 'extrato', valor: -150, dataPagamento: '2025-12-20', status: 'conciliado', conciliadoCom: 'manual-9', ...x });

describe('tipos de pendência: cada um no caso certo e não fora dele', () => {
  it('a) falta baixar: pago no app e título PENDENTE na origem', () => {
    const l = SISGP({ dataPagamento: '2025-12-20', situacaoOrigem: 'PENDENTE' });
    expect(pendenciasDeLancamento(l, '2025-12-22').map(p => p.tipo)).toContain('falta_baixar');
    expect(pendenciasDeLancamento(SISGP({ dataPagamento: '2025-12-20', situacaoOrigem: 'PAGO' }), '2025-12-22').map(p => p.tipo)).not.toContain('falta_baixar');
  });
  it('b) falta lançar: débito do extrato conciliado como despesa, sem título SISGP/IXC', () => {
    expect(pendenciasDeLancamento(EXTRATO(), '2025-12-22').map(p => p.tipo)).toContain('falta_lancar');
    expect(pendenciasDeLancamento(EXTRATO({ conciliadoCom: 'sisgp-ra-9001' }), '2025-12-22').map(p => p.tipo)).not.toContain('falta_lancar');
    expect(pendenciasDeLancamento(EXTRATO({ valor: 150 }), '2025-12-22').map(p => p.tipo)).not.toContain('falta_lancar'); // crédito, não débito
  });
  it('c) vencido sem baixa foi removido: aberto no app e no sistema não gera pendência (vencido ou não)', () => {
    expect(pendenciasDeLancamento(SISGP({ situacaoOrigem: 'PENDENTE', dataVencimento: '2025-12-20' }), '2025-12-22')).toEqual([]);
    expect(pendenciasDeLancamento(SISGP({ situacaoOrigem: 'PENDENTE', dataVencimento: '2026-02-20' }), '2026-02-10')).toEqual([]);
  });
  it('d) falta corrigir: baixa da origem com valor ou data diferentes do pago no app; iguais não geram', () => {
    const pagoNoApp = { dataPagamento: '2025-12-20', valorPago: 150, valor: 150, situacaoOrigem: 'PAGO' };
    expect(pendenciasDeLancamento(SISGP({ ...pagoNoApp, baixaOrigem: { valor: 160, data: '2025-12-20' } }), '2025-12-22').map(p => p.tipo)).toContain('falta_corrigir');
    expect(pendenciasDeLancamento(SISGP({ ...pagoNoApp, baixaOrigem: { valor: 150.005, data: '2025-12-20' } }), '2025-12-22').map(p => p.tipo)).not.toContain('falta_corrigir');
    expect(pendenciasDeLancamento(SISGP({ ...pagoNoApp, baixaOrigem: { valor: 150, data: '2025-12-21' } }), '2025-12-22').map(p => p.tipo)).not.toContain('falta_corrigir'); // 1 dia: tolerado
    expect(pendenciasDeLancamento(SISGP({ ...pagoNoApp, baixaOrigem: { valor: 150, data: '2025-12-18' } }), '2025-12-22').map(p => p.tipo)).toContain('falta_corrigir'); // 2 dias: gera
  });
  it('e) falta cancelar: cancelado no app com título em aberto na origem', () => {
    expect(pendenciasDeLancamento(SISGP({ situacaoPagamento: 'cancelada', canceladoEm: '2025-12-20', situacaoOrigem: 'PENDENTE' }), '2025-12-22').map(p => p.tipo)).toContain('falta_cancelar');
    expect(pendenciasDeLancamento(SISGP({ situacaoPagamento: 'cancelada', canceladoEm: '2025-12-20', situacaoOrigem: 'CANCELADO' }), '2025-12-22').map(p => p.tipo)).not.toContain('falta_cancelar');
  });
});

describe('fora da lista: loja no caixa, frota; permuta entra', () => {
  it('despesa de loja paga no caixa Dinheiro não entra; a permuta entra', () => {
    const loja = SISGP({ banco: 'Dinheiro', usuarioSistema: 'LOJA', dataPagamento: '2025-12-20', situacaoOrigem: 'PENDENTE' });
    expect(foraDaCobranca(loja)).toBe(true);
    expect(pendenciasDeLancamento(loja, '2025-12-22')).toEqual([]);
    const permuta = { ...loja, descricao: '4300 - JOAO - Permuta aprovada' };
    expect(foraDaCobranca(permuta)).toBe(false);
    expect(pendenciasDeLancamento(permuta, '2025-12-22').map(p => p.tipo)).toContain('falta_baixar');
  });
  it('frota (DENISE) fica fora sempre, mesmo sem ser loja', () => {
    expect(pendenciasDeLancamento(SISGP({ usuarioSistema: 'DENISE', situacaoOrigem: 'PENDENTE', dataVencimento: '2025-12-20' }), '2025-12-22')).toEqual([]);
  });
});

describe('tolerância: 1 dia útil depois do fato (sábado conta; domingo e feriados do cadastro não)', () => {
  it('no mesmo dia não aparece; no dia seguinte útil (sábado), aparece', () => {
    expect(visivelEm(SEX, SEX)).toBe(false);
    expect(visivelEm(SEX, SAB)).toBe(true);
  });
  it('fato no sábado: o domingo não conta, a segunda sim', () => {
    expect(visivelEm(SAB, DOM)).toBe(false);
    expect(visivelEm(SAB, SEG)).toBe(true);
  });
  it('feriado do cadastro no sábado: fato na sexta só aparece depois de um dia útil de verdade', () => {
    expect(visivelEm(SEX, SAB, [SAB])).toBe(false);
    expect(visivelEm(SEX, SEG, [SAB])).toBe(true);
  });
});

describe('responsável: conciliadoPor, tabela, manual ou sem responsável', () => {
  const analistas = [{ usuario: 'ana@x', nomes: ['Ana Silva', 'ANA SILVA SISGP'] }];
  const atribuicoes = [{ usuario: 'bruno@x', empresas: ['RA'], sistema: 'IXC' as const }];
  it('falta baixar/corrigir: quem conciliou (conciliadoPor), casado com o analista pelo nome', () => {
    expect(responsavelDe({ tipo: 'falta_baixar', sistema: 'SISGP', empresa: 'RA', filial: 'F', conciliadoPor: 'ANA SILVA' }, analistas, atribuicoes))
      .toEqual({ usuario: 'ana@x', nome: 'ANA SILVA', fonte: 'conciliadoPor' });
  });
  it('demais tipos usam a tabela por empresa/filial/sistema', () => {
    expect(responsavelDe({ tipo: 'vencido_sem_baixa', sistema: 'IXC', empresa: 'RA', filial: 'F' }, analistas, atribuicoes)).toEqual({ usuario: 'bruno@x', fonte: 'tabela' });
  });
  it('sem conciliadoPor e sem tabela: sem responsável; com atribuição manual, a manual vale', () => {
    expect(responsavelDe({ tipo: 'vencido_sem_baixa', sistema: 'SISGP', empresa: 'LA', filial: 'F' }, analistas, atribuicoes)).toEqual({ fonte: 'sem' });
    expect(responsavelDe({ tipo: 'vencido_sem_baixa', sistema: 'SISGP', empresa: 'LA', filial: 'F' }, analistas, atribuicoes, 'ana@x')).toEqual({ usuario: 'ana@x', fonte: 'manual' });
  });
});

describe('recálculo: fechamento automático e atribuição manual mantida', () => {
  const analistas = [{ usuario: 'ana@x', nomes: ['Ana Silva'] }];
  it('a pendência que deixa de existir (sistema passou a mostrar a baixa) fecha com data, e nada some do histórico', () => {
    const hoje = '2026-01-10';
    const antes = calcularPendencias({ lancamentos: [SISGP({ dataPagamento: '2025-12-20', situacaoOrigem: 'PENDENTE' })], hoje, analistas, atribuicoes: [] });
    const hist1 = fecharResolvidas([], antes, '2026-01-10T08:00:00Z');
    expect(hist1).toHaveLength(1);
    const depois = calcularPendencias({ lancamentos: [SISGP({ dataPagamento: '2025-12-20', situacaoOrigem: 'PAGO' })], hoje, analistas, atribuicoes: [] });
    const hist2 = fecharResolvidas(hist1, depois, '2026-01-11T08:00:00Z');
    expect(hist2.find(r => r.chave === antes[0]!.chave)!.fechadaEm).toBe('2026-01-11T08:00:00Z');
    expect(hist2.length).toBe(hist1.length);
  });
  it('atribuição manual sobrevive ao recálculo', () => {
    const manuais = { [`falta_baixar|SISGP|sisgp-ra-9001`]: 'bruno@x' };
    const pend = calcularPendencias({ lancamentos: [SISGP({ dataPagamento: '2025-12-20', situacaoOrigem: 'PENDENTE' })], hoje: '2026-01-10', analistas, atribuicoes: [], manuais });
    expect(pend[0]!.responsavel).toEqual({ usuario: 'bruno@x', fonte: 'manual' });
  });
});

describe('analista só vê as suas; gestão vê tudo; liberação desligada: só admin', () => {
  const pend = [
    { chave: '1', responsavel: { usuario: 'ana@x', fonte: 'tabela' } },
    { chave: '2', responsavel: { usuario: 'bruno@x', fonte: 'tabela' } },
    { chave: '3', responsavel: { fonte: 'sem' } },
  ] as unknown as PendenciaCobranca[];
  it('analista (liberada) vê só as dele', () => {
    expect(filtrarPorEscopo(pend, escopoCobranca('analista', true), 'ana@x').map(p => p.chave)).toEqual(['1']);
  });
  it('aprovador e admin (liberada) veem tudo, inclusive sem responsável', () => {
    expect(filtrarPorEscopo(pend, escopoCobranca('aprovador', true), 'x').length).toBe(3);
    expect(filtrarPorEscopo(pend, escopoCobranca('admin', false), 'x').length).toBe(3);
  });
  it('liberação desligada: analista e aprovador não têm acesso (a tela e a URL, pela mesma regra)', () => {
    expect(escopoCobranca('analista', false)).toBe('nenhum');
    expect(escopoCobranca('aprovador', false)).toBe('nenhum');
    expect(filtrarPorEscopo(pend, escopoCobranca('analista', false), 'ana@x')).toEqual([]);
  });
});

describe('indicadores, faixas de idade e mensagem de cobrança', () => {
  it('faixas de cor: até 2, de 3 a 7, mais de 7', () => {
    expect([faixaIdade(0), faixaIdade(2), faixaIdade(3), faixaIdade(7), faixaIdade(8)]).toEqual(['ate2', 'ate2', 'de3a7', 'de3a7', 'mais7']);
  });
  it('mensagem agrupada por tipo, para o analista', () => {
    const lista = [
      { tipo: 'falta_baixar', empresa: 'RA', filial: 'F', titulo: '9001', evidenciaId: 'sisgp-ra-9001', fornecedor: 'MERCADO', dataFato: '2025-12-20', diasAtraso: 20 },
    ] as unknown as PendenciaCobranca[];
    const txt = mensagemCobranca('Ana', lista);
    expect(txt).toMatch(/Falta baixar \(1\)/);
    expect(txt).toMatch(/9001 · MERCADO · 20\/12\/2025 · 20 dia/);
  });
  it('indicadores: tempo médio de resolução e abertas por idade', () => {
    const hist = fecharResolvidas([], calcularPendencias({ lancamentos: [SISGP({ dataPagamento: '2025-12-20', situacaoOrigem: 'PENDENTE' })], hoje: '2026-01-10', analistas: [], atribuicoes: [] }), '2026-01-10T00:00:00Z');
    const fechado = fecharResolvidas(hist, [], '2026-01-13T00:00:00Z');
    const ind = indicadores(fechado, '2026-01-13T00:00:00Z');
    expect(ind.tempoMedioPorAnalista.sem).toBe(3);
    expect(ind.abertasPorIdade).toEqual({ ate2: 0, de3a7: 0, mais7: 0 });
  });
});

describe('falta corrigir: motivos com os dois lados (um por linha)', () => {
  const pagoNoApp = { dataPagamento: '2025-12-20', valorPago: 150, valor: 150, situacaoOrigem: 'PAGO', plano: 'Fornecedores' };
  it('plano do SISGP: natureza do sistema, plano do de-para e plano do app', () => {
    const [p] = pendenciasDeLancamento(SISGP({ ...pagoNoApp, baixaOrigem: { valor: 150, data: '2025-12-20' }, naturezaOrigem: 'PUBLICIDADE E PROPAGANDA', planoSistema: 'Publicidade e Propaganda (Marketing)' }), '2025-12-22');
    expect(p!.motivos).toEqual([expect.objectContaining({ campo: 'plano', texto: 'No SISGP: PUBLICIDADE E PROPAGANDA (plano Publicidade e Propaganda (Marketing)) · No app: Fornecedores' })]);
  });
  it('plano do IXC: plano do de-para com o id do plano no IXC', () => {
    const [p] = pendenciasDeLancamento(IXC({ ...pagoNoApp, situacaoOrigem: 'F', baixaOrigem: { valor: 150, data: '2025-12-20' }, planoOrigemId: '12', planoSistema: 'Serviços' }), '2025-12-22');
    expect(p!.motivos![0]!.texto).toBe('No IXC: Serviços (plano 12) · No app: Fornecedores');
  });
  it('valor: baixado no sistema e pago no app, em reais', () => {
    const [p] = pendenciasDeLancamento(SISGP({ ...pagoNoApp, baixaOrigem: { valor: 1160.5, data: '2025-12-20' } }), '2025-12-22');
    expect(p!.motivos!.find(m => m.campo === 'valor')!.texto).toBe('Baixado no sistema: R$ 1.160,50 · Pago no app: R$ 150,00');
  });
  it('data: dia/mês da baixa no sistema e do pagamento no app', () => {
    const [p] = pendenciasDeLancamento(SISGP({ ...pagoNoApp, baixaOrigem: { valor: 150, data: '2025-12-18' } }), '2025-12-22');
    expect(p!.motivos!.find(m => m.campo === 'data')!.texto).toBe('Baixa no sistema: 18/12 · Pagamento no app: 20/12');
  });
  it('mais de um motivo no mesmo título: um motivo por linha (a pendência é uma, com a lista)', () => {
    const pend = pendenciasDeLancamento(SISGP({ ...pagoNoApp, baixaOrigem: { valor: 160, data: '2025-12-18' }, planoSistema: 'Serviços', naturezaOrigem: 'SERVIÇOS' }), '2025-12-22');
    expect(pend).toHaveLength(1);
    expect(pend[0]!.motivos!.map(m => m.campo)).toEqual(['valor', 'data', 'plano']);
  });
  it('decisão "o app está certo": marca a pendência enquanto os dois planos forem os da decisão', () => {
    const l = SISGP({ ...pagoNoApp, baixaOrigem: { valor: 150, data: '2025-12-20' }, naturezaOrigem: 'X', planoSistema: 'Serviços', id: 'sisgp-ra-9001' });
    const decisoes = { 'sisgp-ra-9001': { planoApp: 'Fornecedores', planoSistema: 'Serviços', usuario: 'u-gestor', em: '2025-12-21T10:00:00Z' } };
    const com = calcularPendencias({ lancamentos: [l], hoje: '2025-12-22', analistas: [], atribuicoes: [], decisoesPlano: decisoes });
    expect(com[0]!.decisaoPlano).toEqual({ decisao: 'app_certo', usuario: 'u-gestor', em: '2025-12-21T10:00:00Z' });
    const mudou = calcularPendencias({ lancamentos: [{ ...l, planoSistema: 'Outro' }], hoje: '2025-12-22', analistas: [], atribuicoes: [], decisoesPlano: decisoes });
    expect(mudou[0]!.decisaoPlano).toBeUndefined();   // o sistema mudou: a decisão não vale mais
  });
});

describe('regra removida: "Vencido sem baixa" fecha com motivo e o histórico fica', () => {
  it('pendência aberta desse tipo, sem mais o tipo nas regras, fecha com "regra removida" e não some do histórico', () => {
    const antiga = { chave: 'vencido_sem_baixa|SISGP|sisgp-ra-1', abertaEm: '2026-11-01T10:00:00Z', pendencia: { chave: 'vencido_sem_baixa|SISGP|sisgp-ra-1', tipo: 'vencido_sem_baixa', sistema: 'SISGP', empresa: 'RA', filial: '', titulo: '1', fornecedor: 'F', valor: 1, dataFato: '2026-10-01', diasAtraso: 30, responsavel: { fonte: 'sem' }, evidenciaId: 'sisgp-ra-1' } } as any;
    const historico = fecharResolvidas([antiga], [], '2026-11-30T10:00:00Z');
    expect(historico).toEqual([expect.objectContaining({ chave: antiga.chave, abertaEm: '2026-11-01T10:00:00Z', fechadaEm: '2026-11-30T10:00:00Z', motivoFechamento: 'regra removida' })]);
  });
});
