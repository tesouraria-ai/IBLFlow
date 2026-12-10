import { describe, it, expect } from 'vitest';
import {
  CONTA_PRINCIPAL_PADRAO, DE_PARA_NATUREZA_PADRAO, INICIO_SISGP_PADRAO, codigoFornecedor, idSisgp, mudancasAposValidacao, planejarProgramacaoSisgp,
  type ContextoSisgp, type LinhaSisgp,
} from '@/lib/sisgp';
import { aplicarProgramacaoSisgp } from '@/lib/sisgp-gravacao';
import { acoesDoPlano } from '@/lib/programacao-sisgp-run';
import { avisoSisgpAposValidacao, historicoSisgpDoLancamento, textoMudancaSisgp, ORIGEM_HISTORICO_SISGP } from '@/lib/sisgp-alteracoes';

// Lançamento já validado ou selecionado para pagamento: o SISGP é a fonte. Valor, vencimento e descrição sobem como
// "atualizar" (com o antes e o depois no histórico); a situação não muda. Os bloqueios das outras situações seguem iguais.

const PLANOS = ['Energia', 'Aluguel', 'Honorários'].map(nome => ({ nome, categoria: 'CATEGORIA' }));
const ctx = (movimentos: any[] = []): ContextoSisgp => ({
  inicio: INICIO_SISGP_PADRAO, contaPrincipal: CONTA_PRINCIPAL_PADRAO, deParaNatureza: DE_PARA_NATUREZA_PADRAO, planos: PLANOS,
  filiais: [{ empresa: 'RA', filial: 'Filial - Açailândia' }], contas: [], escolhas: {}, movimentos,
});

const DESCRICAO = '4288 - ENERGIA EQUATORIAL - Parcela 1/3';
const linha = (p: Partial<LinhaSisgp> & { numeroTitulo: string }): LinhaSisgp => {
  const descricao = p.descricao ?? DESCRICAO;
  return {
    empresa: 'RA', linha: 2, status: 'PENDENTE', vencimento: '2026-12-10', valor: 500, natureza: 'Energia', descricao, codigoFornecedor: codigoFornecedor(descricao),
    emitente: 'Filial - Açailândia', dataLancamento: '2026-11-20', centroCusto: '', bancoOrigem: '', dataBaixa: '', ...p,
  };
};

/** Lançamento do app já gravado pela programação (id sisgp-<empresa>-<título>), como o carregamento entrega. */
const mov = (numero: string, extra: Record<string, unknown> = {}) => ({
  id: idSisgp('RA', numero), updated_at: 'v9', empresaNome: 'RA', item: DESCRICAO, planoContas: 'Energia', competencia: '2026-12',
  dataVencimento: '2026-12-10', valor: 500, banco: 'AÇAILÂNDIA / 21754-9', classificacao: 'DESPESAS', origem: 'sisgp', status: 'pendente',
  alteradoPor: 'SISGP', ...extra,
});

describe('válido ou selecionado: o SISGP sobe sozinho', () => {
  it('válido + valor mudou → atualiza e registra o antes e o depois; plano e situação ficam', () => {
    const v = mov('61', { situacaoPagamento: 'valida', situacaoPagamentoPor: 'Ana' });
    const p = planejarProgramacaoSisgp([linha({ numeroTitulo: '61', valor: 650 })], ctx([v]));
    expect(p.pendencias).toEqual([]);
    expect(p.atualizar).toHaveLength(1);
    const a = p.atualizar[0]!;
    expect(a).toMatchObject({ id: idSisgp('RA', '61'), versao: 'v9' });
    expect(a.item.valor).toBe(650);
    expect(a.item.plano).toBe('Energia');
    expect(a.aposValidacao).toEqual({ situacao: 'valida', campos: { valor: { de: 500, para: 650 } } });
  });

  it('válido e analista que já tratou: o valor do SISGP também sobe (o validado não fica para trás)', () => {
    const v = mov('62', { situacaoPagamento: 'valida', alteradoPor: 'Ana', alteradoEm: '2026-12-01' });
    const p = planejarProgramacaoSisgp([linha({ numeroTitulo: '62', valor: 650 })], ctx([v]));
    expect(p.pendencias).toEqual([]);
    expect(p.atualizar).toHaveLength(1);
    expect(p.atualizar[0]!.aposValidacao!.campos.valor).toEqual({ de: 500, para: 650 });
  });

  it('selecionado + vencimento mudou → atualiza; a situação continua "selecionada"', () => {
    const s = mov('63', { situacaoPagamento: 'selecionada' });
    const p = planejarProgramacaoSisgp([linha({ numeroTitulo: '63', vencimento: '2026-12-20' })], ctx([s]));
    expect(p.pendencias).toEqual([]);
    expect(p.atualizar).toHaveLength(1);
    expect(p.atualizar[0]!.item.vencimento).toBe('2026-12-20');
    expect(p.atualizar[0]!.aposValidacao).toEqual({ situacao: 'selecionada', campos: { dataVencimento: { de: '2026-12-10', para: '2026-12-20' } } });
  });

  it('válido + descrição mudou → atualiza com a descrição nova e o antes no histórico', () => {
    const v = mov('64', { situacaoPagamento: 'valida' });
    const p = planejarProgramacaoSisgp([linha({ numeroTitulo: '64', descricao: '4288 - ENERGIA EQUATORIAL NOVA - Parcela 1/3' })], ctx([v]));
    expect(p.pendencias).toEqual([]);
    expect(p.atualizar).toHaveLength(1);
    expect(p.atualizar[0]!.aposValidacao!.campos.item).toEqual({ de: DESCRICAO, para: '4288 - ENERGIA EQUATORIAL NOVA - Parcela 1/3' });
  });

  it('válido e nada mudou → sem alteração e sem histórico', () => {
    const v = mov('65', { situacaoPagamento: 'valida' });
    const p = planejarProgramacaoSisgp([linha({ numeroTitulo: '65' })], ctx([v]));
    expect(p.atualizar).toHaveLength(0);
    expect(p.pendencias).toEqual([]);
    expect(p.totais.semAlteracao).toBe(1);
  });

  it('válido sem valor no SISGP: não usa estimativa e mantém o valor do lançamento', () => {
    const v = mov('66', { situacaoPagamento: 'valida', valor: 700 });
    const p = planejarProgramacaoSisgp([linha({ numeroTitulo: '66', valor: 0 })], ctx([v]));
    expect(p.atualizar).toHaveLength(0);
    expect(p.totais.semAlteracao).toBe(1);
    expect(p.pendencias).toEqual([]);
  });

  it('válido enviado ao banco: o bloqueio de envio segue (pendência, sem alterar)', () => {
    const v = mov('67', { situacaoPagamento: 'valida', marcadoPagamento: true });
    const p = planejarProgramacaoSisgp([linha({ numeroTitulo: '67', valor: 650 })], ctx([v]));
    expect(p.atualizar).toHaveLength(0);
    expect(p.pendencias.map(x => x.motivo)).toEqual(['mudou no SISGP — conferir (lançamento enviado ao banco: não alterado)']);
  });
});

describe('bloqueios que continuam como estavam', () => {
  it('pago no app com data ou valor diferentes → pendência, não altera', () => {
    const pago = mov('70', { situacaoPagamento: 'valida', dataPagamento: '2026-12-05', valor: 650 });
    const p = planejarProgramacaoSisgp([linha({ numeroTitulo: '70', status: 'PAGO', usuario: 'TESOURARIA', dataBaixa: '2026-12-05', valorBaixa: 700 })], ctx([pago]));
    expect(p.atualizar).toHaveLength(0);
    expect(p.pendencias.map(x => x.motivo).join(' | ')).toContain('já pago no app com data ou valor diferentes');
  });

  it('título conciliado no app não muda com o SISGP', () => {
    const c = mov('71', { situacaoPagamento: 'valida', status: 'conciliado', conciliadoCom: 'CONC-9', dataPagamento: '2026-12-05' });
    const p = planejarProgramacaoSisgp([linha({ numeroTitulo: '71', valor: 650 })], ctx([c]));
    expect(p.atualizar).toHaveLength(0);
    expect(p.criar).toHaveLength(0);
  });

  it('baixa estornada no SISGP mas conciliado no app → pendência', () => {
    const c = mov('72', { situacaoPagamento: 'valida', dataPagamento: '2026-12-05', status: 'conciliado', conciliadoCom: 'CONC-9', sisgp: { pagoPelaSincronizacao: { em: '2026-12-05T12:00:00Z' } } });
    const p = planejarProgramacaoSisgp([linha({ numeroTitulo: '72', valor: 650 })], ctx([c]));
    expect(p.atualizar).toHaveLength(0);
    expect(p.pendencias.map(x => x.motivo)).toEqual(['baixa estornada no SISGP, mas conciliado no app — conferir']);
  });

  it('possível duplicado (mesmo título no app, sem o id da programação) → pendência, não cria', () => {
    const outro = { id: 'lanc-avulso-1', updated_at: 'v1', empresaNome: 'RA', item: '4288 - ENERGIA EQUATORIAL - Parcela 2/3', planoContas: 'Energia', competencia: '2026-12',
      dataVencimento: '2026-12-10', valor: 650, banco: 'AÇAILÂNDIA / 21754-9', classificacao: 'DESPESAS', origem: 'manual', status: 'pendente' };
    const p = planejarProgramacaoSisgp([linha({ numeroTitulo: '73', valor: 650 })], ctx([outro]));
    expect(p.criar).toHaveLength(0);
    expect(p.pendencias.map(x => x.motivo).join(' | ')).toContain('possível duplicado');
  });
});

describe('registro da mudança e relatório', () => {
  it('mudancasAposValidacao: só os campos que mudaram, com a situação', () => {
    expect(mudancasAposValidacao({ valor: 500, dataVencimento: '2026-12-10', item: DESCRICAO, situacaoPagamento: 'valida' }, 500, '2026-12-10', DESCRICAO)).toBeUndefined();
    expect(mudancasAposValidacao({ valor: 500, dataVencimento: '2026-12-10', item: DESCRICAO, situacaoPagamento: 'selecionada' }, 650, '2026-12-20', DESCRICAO))
      .toEqual({ situacao: 'selecionada', campos: { valor: { de: 500, para: 650 }, dataVencimento: { de: '2026-12-10', para: '2026-12-20' } } });
  });

  it('gravação: grava historicoAlteracoes (origem programacao-sisgp, com data/hora), e a situação continua', async () => {
    const v = mov('61', { situacaoPagamento: 'valida', situacaoPagamentoPor: 'Ana', historicoAlteracoes: [{ em: '2026-11-01T10:00:00Z', origem: 'outra', campos: {} }] });
    const p = planejarProgramacaoSisgp([linha({ numeroTitulo: '61', valor: 650 })], ctx([v]));
    const gravados: any[] = [];
    const chain: any = { eq: () => chain, select: async () => ({ data: [{ id: 1 }], error: null }) };
    const cliente = { from: () => ({ update: (x: any) => { gravados.push(x); return chain; }, insert: async () => ({ error: null }), delete: () => chain }), rpc: async () => ({ data: null, error: null }) };
    const agora = '2026-12-05T12:00:00.000Z';
    const r = await aplicarProgramacaoSisgp(p, agora, [], cliente as any, { esperar: async () => {} });
    expect(r.falhas).toEqual([]);
    const dados = gravados.find(g => g.dados?.valor === 650)!.dados;
    expect(dados.valor).toBe(650);
    expect(dados.situacaoPagamento).toBe('valida');
    expect(dados.situacaoPagamentoPor).toBe('Ana');
    expect(dados.historicoAlteracoes).toHaveLength(2);
    expect(dados.historicoAlteracoes[0]).toEqual({ em: '2026-11-01T10:00:00Z', origem: 'outra', campos: {} });
    expect(dados.historicoAlteracoes[1]).toEqual({ em: agora, origem: ORIGEM_HISTORICO_SISGP, situacao: 'valida', campos: { valor: { de: 500, para: 650 } } });
  });

  it('gravação sem situação válida/selecionada não grava histórico', async () => {
    const p = planejarProgramacaoSisgp([linha({ numeroTitulo: '74', valor: 650 })], ctx([mov('74')]));
    const gravados: any[] = [];
    const chain: any = { eq: () => chain, select: async () => ({ data: [{ id: 1 }], error: null }) };
    const cliente = { from: () => ({ update: (x: any) => { gravados.push(x); return chain; }, insert: async () => ({ error: null }), delete: () => chain }), rpc: async () => ({ data: null, error: null }) };
    await aplicarProgramacaoSisgp(p, '2026-12-05T12:00:00.000Z', [], cliente as any, { esperar: async () => {} });
    const dados = gravados.find(g => g.dados?.valor === 650)!.dados;
    expect(dados).not.toHaveProperty('historicoAlteracoes');
  });

  it('relatório: a ação "atualizar" leva o antes e o depois; não entra em pendências', () => {
    const v = mov('61', { situacaoPagamento: 'valida' });
    const p = planejarProgramacaoSisgp([linha({ numeroTitulo: '61', valor: 650 })], ctx([v]));
    const acoes = acoesDoPlano(p);
    const atual = acoes.find(a => a.acao === 'atualizar')!;
    expect(atual.valor).toBe(650);
    expect(atual.aposValidacao).toEqual({ situacao: 'valida', campos: { valor: { de: 500, para: 650 } } });
    expect(textoMudancaSisgp(atual.aposValidacao!.campos)).toMatch(/valor .*500,00.*→.*650,00/);
    expect(p.pendencias).toEqual([]);
  });

  it('aviso visível: aparece quando há registro da importação no histórico, e some sem ele', () => {
    const com = { historicoAlteracoes: [{ em: '2026-12-05T12:00:00.000Z', origem: ORIGEM_HISTORICO_SISGP, situacao: 'valida', campos: { valor: { de: 500, para: 650 } } }] };
    expect(avisoSisgpAposValidacao(com)?.titulo).toBe('Alterado pelo SISGP após validação');
    expect(avisoSisgpAposValidacao(com)?.detalhes[0]).toContain('500,00');
    expect(historicoSisgpDoLancamento({ historicoAlteracoes: [{ origem: 'outra', campos: {} }] })).toEqual([]);
    expect(avisoSisgpAposValidacao({})).toBeNull();
  });
});
