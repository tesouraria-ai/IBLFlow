import { describe, it, expect, vi, beforeEach } from 'vitest';

// Banco simulado: update casa com a versão atual ('v-atual'); guarda o que foi gravado.
const sb = vi.hoisted(() => ({ inserts: [] as any[], updates: [] as any[], versaoAtual: 'v-atual' }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      select: () => {
        const q: any = {};
        q.eq = () => q;
        q.then = (ok: any, ko?: any) => Promise.resolve({ data: [], error: null }).then(ok, ko);
        return q;
      },
      insert: async (linha: any) => { sb.inserts.push(linha); return { error: null }; },
      update: (dados: any) => {
        const q: any = { condicoes: {} as Record<string, unknown> };
        q.eq = (c: string, v: unknown) => { q.condicoes[c] = v; return q; };
        q.select = async () => {
          const casa = q.condicoes.updated_at === sb.versaoAtual;
          sb.updates.push({ dados, condicoes: q.condicoes, casou: casa });
          return { data: casa ? [{ id: q.condicoes.id }] : [], error: null };
        };
        return q;
      },
    }),
  },
}));

import { aplicarProgramacaoSisgp, montarContextoSisgp } from '@/lib/sisgp-gravacao';
import { acoesDoPlano } from '@/lib/programacao-sisgp-run';
import {
  chaveDoTitulo, idSisgp, INICIO_SISGP_PADRAO, planejarProgramacaoSisgp, sisgpComDescricao, somaDosBaldes, type ContextoSisgp, type LinhaSisgp,
} from '@/lib/sisgp';

beforeEach(() => { sb.inserts = []; sb.updates = []; sb.versaoAtual = 'v-atual'; });

const AGORA = '2026-12-06T12:00:00.000Z';
const ctx = (movimentos: any[]): ContextoSisgp => montarContextoSisgp({
  bancos: [{ nome: 'RA BB / 1234-5', empresaNome: 'RA', filial: 'Matriz' }] as any, planos: [{ nome: 'Salários', categoria: 'DESPESAS C/ PESSOAL' }],
  catalogos: { contaPrincipal: {}, deParaNatureza: {}, escolhas: {}, escolhasBanco: {} }, movimentos, inicio: INICIO_SISGP_PADRAO, pagosDinheiro: null,
});

// Título 443089 da RA: no SISGP a descrição passou de Fibra X para RA Telecomunicações (pago pela tesouraria).
const DESC_ANTIGA = '172560 - FIBRA X TELECOM LTDA - PAGAMENTO SALARIO REF ## 11/2026';
const DESC_NOVA = 'RA TELECOMUNICAÇÕES LTDA - PAGAMENTO SALARIO REF 11/2026';
const linha443089 = (extra: Partial<LinhaSisgp> = {}): LinhaSisgp => ({
  empresa: 'RA', linha: 7, numeroTitulo: '443089', status: 'PAGO', vencimento: '2026-12-05', valor: 203569.98, natureza: 'Salários',
  descricao: DESC_NOVA, codigoFornecedor: '', emitente: 'Matriz', dataLancamento: '2026-11-28', centroCusto: '', bancoOrigem: '',
  dataBaixa: '2026-12-05', usuario: 'TESOURARIA', valorBaixa: 203569.98, ...extra,
});

/** Lançamento sisgp-ra-443089 como o app guarda: item antigo, plano/banco/classificação escolhidos pelo analista. */
const lancamento = (extra: Record<string, any> = {}, sisgpExtra: Record<string, any> = {}) => ({
  id: idSisgp('RA', '443089'), updated_at: 'v-atual', empresaNome: 'RA', item: DESC_ANTIGA, planoContas: 'Salários', classificacao: 'DESPESAS C/ PESSOAL',
  banco: 'RA BB / 1234-5', valor: 203569.98, dataVencimento: '2026-12-05', competencia: '2026-12', filial: 'Matriz', status: 'pendente', dataPagamento: '',
  alteradoPor: 'analista@x', origem: 'sisgp',
  sisgp: { numeroTitulo: '443089', codigoFornecedor: '172560', chaveTitulo: chaveDoTitulo(DESC_ANTIGA), situacaoOrigem: 'PAGO', planoOrigem: 'escolhido pelo analista', bancoOrigem: 'escolhido pelo analista', ...sisgpExtra },
  ...extra,
});
const pagoPelaSync = { em: '2026-12-05T10:00:00.000Z', dataPagamento: '2026-12-05', valorBaixa: 203569.98, valorAnterior: 203569.98, usuario: 'TESOURARIA' };

describe('Programação SISGP — pago pela tesouraria leva a descrição do SISGP', () => {
  it('443089: plano.pagar leva a descrição nova; a gravação troca o item (Fibra X → RA Telecomunicações) e mantém valor, data e escolhas', async () => {
    const p = planejarProgramacaoSisgp([linha443089()], ctx([lancamento()]));
    expect(p.pagar).toHaveLength(1);
    expect(p.pagar[0]).toMatchObject({ id: 'sisgp-ra-443089', descricao: DESC_NOVA, codigoFornecedor: '', dataPagamento: '2026-12-05', valorBaixa: 203569.98 });
    expect(p.atualizarDescricao).toEqual([]);
    expect(somaDosBaldes(p.totais)).toBe(1);

    const r = await aplicarProgramacaoSisgp(p, AGORA, []);
    expect(r).toMatchObject({ pagas: 1, descricoes: 0, falhas: [] });
    expect(sb.updates).toHaveLength(1);
    const d = sb.updates[0].dados.dados;
    expect(d).toMatchObject({
      item: DESC_NOVA, dataPagamento: '2026-12-05', valor: 203569.98, status: 'pendente',
      planoContas: 'Salários', classificacao: 'DESPESAS C/ PESSOAL', banco: 'RA BB / 1234-5', alteradoPor: 'analista@x',
    });
    expect(d.sisgp).toMatchObject({
      numeroTitulo: '443089', codigoFornecedor: '', chaveTitulo: chaveDoTitulo(DESC_NOVA), planoOrigem: 'escolhido pelo analista', bancoOrigem: 'escolhido pelo analista',
      pagoPelaSincronizacao: expect.objectContaining({ dataPagamento: '2026-12-05', valorBaixa: 203569.98, usuario: 'TESOURARIA' }),
    });
    expect(d.sisgp.chaveTitulo).not.toBe(chaveDoTitulo(DESC_ANTIGA));
    expect(sb.updates[0].condicoes).toMatchObject({ id: 'sisgp-ra-443089', updated_at: 'v-atual' });
  });

  it('pagar com outro valor de baixa: grava o item novo e o valor/data da baixa, com o valor anterior guardado', async () => {
    const desc = '4288 - ENERGIA EQUATORIAL NOVA - NF:991 - Parcela 1/1';
    const p = planejarProgramacaoSisgp([linha443089({ descricao: desc, codigoFornecedor: '4288', valorBaixa: 200000, dataBaixa: '2026-12-04' })], ctx([lancamento()]));
    await aplicarProgramacaoSisgp(p, AGORA, []);
    const d = sb.updates[0].dados.dados;
    expect(d).toMatchObject({ item: desc, valor: 200000, dataPagamento: '2026-12-04' });
    expect(typeof d.valor).toBe('number');
    expect(d.sisgp).toMatchObject({ codigoFornecedor: '4288', chaveTitulo: 'NF991', pagoPelaSincronizacao: expect.objectContaining({ valorAnterior: 203569.98, valorBaixa: 200000 }) });
  });

  it('pagar com a mesma descrição: o item e os campos derivados não mudam', async () => {
    const p = planejarProgramacaoSisgp([linha443089({ descricao: DESC_ANTIGA, codigoFornecedor: '172560' })], ctx([lancamento()]));
    await aplicarProgramacaoSisgp(p, AGORA, []);
    const d = sb.updates[0].dados.dados;
    expect(d.item).toBe(DESC_ANTIGA);
    expect(d.sisgp).toMatchObject({ codigoFornecedor: '172560', chaveTitulo: chaveDoTitulo(DESC_ANTIGA) });
  });

  it('já pago pela sincronização e não conciliado: recebe só o item novo (valor, data, banco e status ficam)', async () => {
    const atual = lancamento({ dataPagamento: '2026-12-05', status: 'pendente' }, { pagoPelaSincronizacao: pagoPelaSync });
    const p = planejarProgramacaoSisgp([linha443089()], ctx([atual]));
    expect(p.pagar).toEqual([]);
    expect(p.atualizarDescricao).toEqual([expect.objectContaining({ id: 'sisgp-ra-443089', descricao: DESC_NOVA, versao: 'v-atual' })]);
    expect(p.totais).toMatchObject({ semAlteracao: 1, pendencias: 0 });
    expect(somaDosBaldes(p.totais)).toBe(1);
    expect(acoesDoPlano(p)).toEqual([expect.objectContaining({ acao: 'atualizar_descricao', id: 'sisgp-ra-443089', fornecedor: DESC_NOVA })]);

    const r = await aplicarProgramacaoSisgp(p, AGORA, []);
    expect(r).toMatchObject({ descricoes: 1, pagas: 0, falhas: [] });
    expect(sb.updates).toHaveLength(1);
    const d = sb.updates[0].dados.dados;
    const { item, sisgp, ...resto } = d;
    const { item: _i, sisgp: _s, updated_at: _u, ...restoAntes } = atual as any;
    expect(item).toBe(DESC_NOVA);
    expect(resto).toEqual(restoAntes);
    // Além do item: só os campos derivados (e a situação de origem da leitura, que vai junto com toda escrita).
    expect(sisgp).toEqual({ ...atual.sisgp, codigoFornecedor: '', chaveTitulo: chaveDoTitulo(DESC_NOVA), baixaOrigem: { data: '2026-12-05', valor: 203569.98, usuario: 'TESOURARIA' } });
  });

  it('pago pela sincronização com data/valor diferentes: item novo e a pendência de divergência continua', () => {
    const atual = lancamento({ dataPagamento: '2026-12-03', valor: 1000 }, { pagoPelaSincronizacao: pagoPelaSync });
    const p = planejarProgramacaoSisgp([linha443089()], ctx([atual]));
    expect(p.atualizarDescricao).toHaveLength(1);
    expect(p.pendencias).toEqual([expect.objectContaining({ numeroTitulo: '443089', motivo: expect.stringContaining('já pago no app com data ou valor diferentes') })]);
  });

  it('conciliado não muda (status conciliado ou conciliadoCom)', async () => {
    for (const extra of [{ status: 'conciliado' }, { conciliadoCom: 'EXTRATO-1' }]) {
      const atual = lancamento({ dataPagamento: '2026-12-05', ...extra }, { pagoPelaSincronizacao: pagoPelaSync });
      const p = planejarProgramacaoSisgp([linha443089()], ctx([atual]));
      expect(p.atualizarDescricao).toEqual([]);
      expect(p.pagar).toEqual([]);
      sb.updates = [];
      const r = await aplicarProgramacaoSisgp(p, AGORA, []);
      expect(r.descricoes).toBe(0);
      expect(sb.updates.filter(u => u.dados.dados.item !== DESC_ANTIGA)).toEqual([]);
    }
  });

  it('pago por outro caminho (sem pagoPelaSincronizacao) ou cancelado: não muda o item', () => {
    const outro = lancamento({ dataPagamento: '2026-12-05' });
    expect(planejarProgramacaoSisgp([linha443089()], ctx([outro])).atualizarDescricao).toEqual([]);
    const cancelado = lancamento({ situacaoPagamento: 'cancelada' }, { pagoPelaSincronizacao: pagoPelaSync });
    expect(planejarProgramacaoSisgp([linha443089()], ctx([cancelado])).atualizarDescricao).toEqual([]);
  });

  it('pago pela sincronização com a mesma descrição (espaços/quebras não contam): nenhuma gravação', async () => {
    const atual = lancamento({ dataPagamento: '2026-12-05', item: DESC_NOVA }, { pagoPelaSincronizacao: pagoPelaSync });
    const p = planejarProgramacaoSisgp([linha443089({ descricao: `${DESC_NOVA.replace(' - ', ' -\n ')}  ` })], ctx([atual]));
    expect(p.atualizarDescricao).toEqual([]);
    const r = await aplicarProgramacaoSisgp(p, AGORA, []);
    expect(r).toMatchObject({ descricoes: 0, pagas: 0 });
    expect(sb.updates.filter(u => u.condicoes.id === 'sisgp-ra-443089' && u.dados.dados.item !== DESC_NOVA)).toEqual([]);
  });

  it('versão mudou no meio: não sobrescreve (falha visível)', async () => {
    const atual = lancamento({ dataPagamento: '2026-12-05' }, { pagoPelaSincronizacao: pagoPelaSync });
    const p = planejarProgramacaoSisgp([linha443089()], ctx([atual]));
    sb.versaoAtual = 'outra';
    const r = await aplicarProgramacaoSisgp(p, AGORA, []);
    expect(r.descricoes).toBe(0);
    expect(r.falhas).toEqual([{ id: 'sisgp-ra-443089', motivo: 'alterado no meio: descrição não atualizada' }]);
  });

  it('sisgpComDescricao: fornecedor, chaveFornecedor e chaveEscolha só quando já existem; o resto fica', () => {
    const desc = '4288 - ENERGIA EQUATORIAL - NF:12 - Parcela 1/1';
    expect(sisgpComDescricao({ numeroTitulo: '1', planoOrigem: 'escolhido pelo analista' }, desc)).toEqual({ numeroTitulo: '1', planoOrigem: 'escolhido pelo analista', codigoFornecedor: '4288', chaveTitulo: 'NF12' });
    expect(sisgpComDescricao({ fornecedor: 'X', chaveFornecedor: 'nome:X', chaveEscolha: 'nome:X|CONTRATO X' }, desc))
      .toMatchObject({ fornecedor: 'ENERGIA EQUATORIAL', chaveFornecedor: '4288', chaveEscolha: '4288|NF12' });
  });
});

describe('caminho "atualizar" (título PENDENTE): só a descrição mudou', () => {
  // Valor, vencimento, plano e banco iguais aos que o SISGP sugeriria: só a descrição difere.
  const soDescricao = (extra: Record<string, any>, sisgpExtra: Record<string, any> = {}) => {
    const linhaPendente = linha443089({ status: 'PENDENTE', usuario: '', dataBaixa: '', valorBaixa: null });
    const antes = planejarProgramacaoSisgp([{ ...linhaPendente, descricao: DESC_ANTIGA }], ctx([])).criar[0]!;
    const pendente = lancamento({ planoContas: antes.plano, banco: antes.banco, ...extra }, { situacaoOrigem: 'PENDENTE', baixaOrigem: null, extras: antes.sisgp.extras, ...sisgpExtra });
    return { linhaPendente, pendente };
  };

  it('não tratado pelo analista (alteradoPor SISGP ou vazio): grava só o item e os derivados; listado no histórico', async () => {
    for (const alteradoPor of ['SISGP', '', undefined]) {
      sb.updates = [];
      const { linhaPendente, pendente } = soDescricao({ alteradoPor });
      const p = planejarProgramacaoSisgp([linhaPendente], ctx([pendente]));
      expect(p.atualizar).toEqual([]);
      expect(p.atualizarDescricao).toEqual([expect.objectContaining({ id: 'sisgp-ra-443089', descricao: DESC_NOVA })]);
      expect(p.extras).toEqual([]);
      expect(p.totais.semAlteracao).toBe(1);
      expect(somaDosBaldes(p.totais)).toBe(1);
      expect(acoesDoPlano(p)).toEqual([expect.objectContaining({ acao: 'atualizar_descricao', fornecedor: DESC_NOVA })]);

      const r = await aplicarProgramacaoSisgp(p, AGORA, []);
      expect(r).toMatchObject({ descricoes: 1, atualizadas: 0, falhas: [] });
      expect(sb.updates).toHaveLength(1);
      const { item, sisgp, ...resto } = sb.updates[0].dados.dados;
      const { item: _i, sisgp: _s, updated_at: _u, ...restoAntes } = pendente as any;
      expect(item).toBe(DESC_NOVA);
      expect(resto).toEqual(restoAntes); // plano, banco, classificação, valor, datas e status iguais
      expect(sisgp).toEqual({ ...pendente.sisgp, codigoFornecedor: '', chaveTitulo: chaveDoTitulo(DESC_NOVA) });
    }
  });

  it('não tratado com as colunas extras também mudadas: uma gravação só, com item e extras', async () => {
    const { linhaPendente, pendente } = soDescricao({ alteradoPor: 'SISGP' }, { extras: { idTitulo: 'velho' } });
    const p = planejarProgramacaoSisgp([linhaPendente], ctx([pendente]));
    expect(p.extras).toEqual([]);
    await aplicarProgramacaoSisgp(p, AGORA, []);
    expect(sb.updates).toHaveLength(1);
    expect(sb.updates[0].dados.dados).toMatchObject({ item: DESC_NOVA, sisgp: { extras: expect.objectContaining({ idTitulo: '' }) } });
  });

  it('tratado pelo analista: não muda (sem gravação do item)', async () => {
    const { linhaPendente, pendente } = soDescricao({ alteradoPor: 'analista@x' });
    const p = planejarProgramacaoSisgp([linhaPendente], ctx([pendente]));
    expect(p.atualizar).toEqual([]);
    expect(p.atualizarDescricao).toEqual([]);
    expect(p.totais.semAlteracao).toBe(1);
    const r = await aplicarProgramacaoSisgp(p, AGORA, []);
    expect(r.descricoes).toBe(0);
    expect(sb.updates.filter(u => u.dados.dados.item !== DESC_ANTIGA)).toEqual([]);
  });

  it('descrição igual (espaços e quebras de linha não contam): sem gravação', async () => {
    const { linhaPendente, pendente } = soDescricao({ alteradoPor: 'SISGP', item: DESC_NOVA });
    const p = planejarProgramacaoSisgp([{ ...linhaPendente, descricao: ` ${DESC_NOVA.replace(' - ', ' -\n  ')} ` }], ctx([pendente]));
    expect(p.atualizarDescricao).toEqual([]);
    await aplicarProgramacaoSisgp(p, AGORA, []);
    expect(sb.updates).toEqual([]);
  });

  it('quando outra coisa muda (ex.: valor), o "atualizar" grava também o item novo', async () => {
    const linhaPendente = linha443089({ status: 'PENDENTE', usuario: '', dataBaixa: '', valorBaixa: null, valor: 210000 });
    const antes = planejarProgramacaoSisgp([{ ...linhaPendente, descricao: DESC_ANTIGA }], ctx([])).criar[0]!;
    const pendente = lancamento({ alteradoPor: 'SISGP', planoContas: antes.plano, banco: antes.banco }, { situacaoOrigem: 'PENDENTE', baixaOrigem: null, valorGravado: 203569.98 });
    const p = planejarProgramacaoSisgp([linhaPendente], ctx([pendente]));
    expect(p.atualizar).toHaveLength(1);
    await aplicarProgramacaoSisgp(p, AGORA, []);
    expect(sb.updates[0].dados.dados).toMatchObject({ item: DESC_NOVA, valor: 210000 });
  });
});

describe('pagar com par do extrato de outra conta', () => {
  it('contaPagamento e pagoPelaSincronizacao ficam juntos no sisgp; despesa na conta da saída', async () => {
    const bancos = [{ nome: 'RA BB / 1234-5', empresaNome: 'RA', filial: 'Matriz' }, { nome: 'RA ITAU / 999-1', empresaNome: 'RA', filial: 'Matriz' }];
    const saida = { id: 'ext-1', updated_at: 'v-atual', dados: { origem: 'extrato', formaPagamento: 'SAIDA', valor: 203569.98, dataPagamento: '2026-12-05', dataLancamento: '2026-12-05',
      item: 'PAGTO ELETRON', empresaNome: 'RA', status: 'pendente', banco: 'RA ITAU / 999-1' } };
    const c = montarContextoSisgp({ bancos: bancos as any, planos: [{ nome: 'Salários', categoria: 'DESPESAS C/ PESSOAL' }],
      catalogos: { contaPrincipal: {}, deParaNatureza: {}, escolhas: {}, escolhasBanco: {} }, movimentos: [lancamento()], inicio: INICIO_SISGP_PADRAO, pagosDinheiro: null, candidatosExtrato: [saida as any] });
    const p = planejarProgramacaoSisgp([linha443089()], c);
    expect(p.pagar).toEqual([expect.objectContaining({ par: expect.objectContaining({ linhaId: 'ext-1', bancoSaida: 'RA ITAU / 999-1', contaPagamento: 'RA BB / 1234-5' }) })]);
    const r = await aplicarProgramacaoSisgp(p, AGORA, []);
    expect(r).toMatchObject({ pagas: 1, falhas: [] });
    const despesa = sb.updates.find(u => u.condicoes.id === 'sisgp-ra-443089')!.dados.dados;
    expect(despesa).toMatchObject({ banco: 'RA ITAU / 999-1', status: 'conciliado', item: DESC_NOVA });
    expect(despesa.sisgp).toMatchObject({
      contaPagamento: 'RA BB / 1234-5', codigoFornecedor: '', chaveTitulo: chaveDoTitulo(DESC_NOVA),
      pagoPelaSincronizacao: expect.objectContaining({ dataPagamento: '2026-12-05', valorBaixa: 203569.98, usuario: 'TESOURARIA' }),
    });
  });

  it('já pago pela sincronização, aguardando o extrato, com descrição nova: o par leva o item (uma gravação só)', async () => {
    const atual = lancamento({ dataPagamento: '2026-12-05' }, { pagoPelaSincronizacao: pagoPelaSync });
    const saida = { id: 'ext-2', updated_at: 'v-atual', dados: { origem: 'extrato', formaPagamento: 'SAIDA', valor: 203569.98, dataPagamento: '2026-12-05', dataLancamento: '2026-12-05',
      item: 'PAGTO ELETRON', empresaNome: 'RA', status: 'pendente', banco: 'RA BB / 1234-5' } };
    const c = montarContextoSisgp({ bancos: [{ nome: 'RA BB / 1234-5', empresaNome: 'RA', filial: 'Matriz' }] as any, planos: [{ nome: 'Salários', categoria: 'DESPESAS C/ PESSOAL' }],
      catalogos: { contaPrincipal: {}, deParaNatureza: {}, escolhas: {}, escolhasBanco: {} }, movimentos: [atual], inicio: INICIO_SISGP_PADRAO, pagosDinheiro: null, candidatosExtrato: [saida as any] });
    const p = planejarProgramacaoSisgp([linha443089()], c);
    expect(p.atualizarDescricao).toEqual([]);
    expect(p.pares).toEqual([expect.objectContaining({ id: 'sisgp-ra-443089', descricao: DESC_NOVA })]);
    const r = await aplicarProgramacaoSisgp(p, AGORA, []);
    expect(r).toMatchObject({ atualizadas: 1, descricoes: 1, falhas: [] });
    const gravacoes = sb.updates.filter(u => u.condicoes.id === 'sisgp-ra-443089');
    expect(gravacoes).toHaveLength(1);
    expect(gravacoes[0].dados.dados).toMatchObject({ item: DESC_NOVA, status: 'conciliado', valor: 203569.98, dataPagamento: '2026-12-05', sisgp: { pagoPelaSincronizacao: expect.anything() } });
  });
});
