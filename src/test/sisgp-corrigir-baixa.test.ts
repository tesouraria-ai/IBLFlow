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
import { chaveDoTitulo, idSisgp, INICIO_SISGP_PADRAO, planejarProgramacaoSisgp, somaDosBaldes, type ContextoSisgp, type LinhaSisgp } from '@/lib/sisgp';

beforeEach(() => { sb.inserts = []; sb.updates = []; sb.versaoAtual = 'v-atual'; });

const AGORA = '2026-12-09T12:00:00.000Z';
const DESC = '4288 - ENERGIA EQUATORIAL - NF:465429 - Parcela 1/1';
const ctx = (movimentos: any[], candidatosExtrato: any[] = []): ContextoSisgp => montarContextoSisgp({
  bancos: [{ nome: 'RA BB / 1234-5', empresaNome: 'RA', filial: 'Matriz' }] as any, planos: [{ nome: 'Energia', categoria: 'DESPESAS C/ PESSOAL' }],
  catalogos: { contaPrincipal: {}, deParaNatureza: {}, escolhas: {}, escolhasBanco: {} }, movimentos, inicio: INICIO_SISGP_PADRAO, pagosDinheiro: null,
  candidatosExtrato: candidatosExtrato as any,
});

/** Título 465429 da RA: paga pela tesouraria no SISGP; a baixa muda (padrão: 09/12 por R$ 600,00). */
const linha = (extra: Partial<LinhaSisgp> = {}): LinhaSisgp => ({
  empresa: 'RA', linha: 9, numeroTitulo: '465429', status: 'PAGO', vencimento: '2026-12-08', valor: 6000, natureza: 'Energia',
  descricao: DESC, codigoFornecedor: '4288', emitente: 'Matriz', dataLancamento: '2026-12-01', centroCusto: '', bancoOrigem: '',
  dataBaixa: '2026-12-09', usuario: 'TESOURARIA', valorBaixa: 600, ...extra,
});

/** Lançamento sisgp-ra-465429 como o app guarda depois da baixa de 08/12 pela sincronização (R$ 6.000,00). */
const lancamento = (extra: Record<string, any> = {}, sisgpExtra: Record<string, any> = {}) => ({
  id: idSisgp('RA', '465429'), updated_at: 'v-atual', empresaNome: 'RA', item: DESC, planoContas: 'Energia', classificacao: 'DESPESAS C/ PESSOAL',
  banco: 'RA BB / 1234-5', valor: 6000, dataVencimento: '2026-12-08', competencia: '2026-12', filial: 'Matriz', status: 'pendente',
  dataPagamento: '2026-12-08', alteradoPor: 'SISGP', origem: 'sisgp',
  sisgp: { numeroTitulo: '465429', codigoFornecedor: '4288', chaveTitulo: chaveDoTitulo(DESC), situacaoOrigem: 'PAGO', ...sisgpExtra },
  ...extra,
});
/** Nenhuma escrita mexe na baixa (valor e data): a situação de origem pode ser gravada em silêncio, isso é o de sempre. */
const baixaNaoMudou = (valor: number, data: string) => sb.updates.every(u => u.dados.dados.valor === valor && u.dados.dados.dataPagamento === data);
const pagoPelaSync = { em: '2026-12-08T10:00:00.000Z', dataPagamento: '2026-12-08', valorBaixa: 6000, usuario: 'TESOURARIA' };

describe('Programação SISGP — baixa da sincronização que mudou no SISGP', () => {
  it('(a) pago pela sincronização com 6000; SISGP refez a baixa com 600 em outra data: atualiza valor e data e guarda o valor anterior', async () => {
    const p = planejarProgramacaoSisgp([linha()], ctx([lancamento({}, { pagoPelaSincronizacao: pagoPelaSync })]));
    expect(p.corrigirBaixa).toEqual([expect.objectContaining({ id: 'sisgp-ra-465429', versao: 'v-atual', dataPagamento: '2026-12-09', valorBaixa: 600 })]);
    expect(p.pendencias).toEqual([]);
    expect(p.totais).toMatchObject({ corrigirBaixa: 1, semAlteracao: 0, pagosDinheiroPendencia: 0 });
    expect(somaDosBaldes(p.totais)).toBe(p.totais.lidas);
    expect(acoesDoPlano(p)).toEqual([expect.objectContaining({ acao: 'corrigir_baixa', id: 'sisgp-ra-465429', valor: 600 })]);

    const r = await aplicarProgramacaoSisgp(p, AGORA, []);
    expect(r).toMatchObject({ baixasCorrigidas: 1, pagas: 0, falhas: [] });
    expect(sb.updates).toHaveLength(1);
    expect(sb.updates[0].condicoes).toMatchObject({ id: 'sisgp-ra-465429', updated_at: 'v-atual' });
    const d = sb.updates[0].dados.dados;
    expect(d).toMatchObject({ valor: 600, dataPagamento: '2026-12-09', alteradoPor: 'SISGP', alteradoEm: AGORA, banco: 'RA BB / 1234-5', item: DESC });
    expect(typeof d.valor).toBe('number');
    expect(d.sisgp.pagoPelaSincronizacao).toEqual({
      em: AGORA, dataPagamento: '2026-12-09', valorBaixa: 600, valorAnterior: 6000, usuario: 'TESOURARIA',
      baixaAnterior: { dataPagamento: '2026-12-08', valorBaixa: 6000 },
    });
  });

  it('(a2) o valor anterior da programação já guardado não é sobrescrito pela segunda correção', async () => {
    const atual = lancamento({ valor: 600, dataPagamento: '2026-12-08' }, { pagoPelaSincronizacao: { ...pagoPelaSync, valorBaixa: 600, valorAnterior: 6000 } });
    const p = planejarProgramacaoSisgp([linha()], ctx([atual]));
    expect(p.corrigirBaixa).toHaveLength(1);
    await aplicarProgramacaoSisgp(p, AGORA, []);
    const marca = sb.updates[0].dados.dados.sisgp.pagoPelaSincronizacao;
    expect(marca).toMatchObject({ valorAnterior: 6000, valorBaixa: 600, dataPagamento: '2026-12-09' });
  });

  it('(b) conciliado no app: só pendência, nada muda', async () => {
    const atual = lancamento({ status: 'conciliado', conciliadoCom: 'EXTRATO-1' }, { pagoPelaSincronizacao: pagoPelaSync });
    const p = planejarProgramacaoSisgp([linha()], ctx([atual]));
    expect(p.corrigirBaixa).toEqual([]);
    expect(p.pendencias).toEqual([expect.objectContaining({ numeroTitulo: '465429', motivo: expect.stringContaining('já pago no app com data ou valor diferentes') })]);
    expect(somaDosBaldes(p.totais)).toBe(p.totais.lidas);
    const r = await aplicarProgramacaoSisgp(p, AGORA, []);
    expect(r).toMatchObject({ baixasCorrigidas: 0 });
    expect(baixaNaoMudou(6000, '2026-12-08')).toBe(true);
  });

  it('(c) alterado pelo analista: só pendência, nada muda', async () => {
    const atual = lancamento({ alteradoPor: 'analista@x' }, { pagoPelaSincronizacao: pagoPelaSync });
    const p = planejarProgramacaoSisgp([linha()], ctx([atual]));
    expect(p.corrigirBaixa).toEqual([]);
    expect(p.pendencias).toEqual([expect.objectContaining({ motivo: expect.stringContaining('já pago no app com data ou valor diferentes') })]);
    expect(somaDosBaldes(p.totais)).toBe(p.totais.lidas);
    await aplicarProgramacaoSisgp(p, AGORA, []);
    expect(baixaNaoMudou(6000, '2026-12-08')).toBe(true);
  });

  it('(d) enviado ao banco: só pendência, nada muda', async () => {
    const atual = lancamento({ marcadoPagamento: true }, { pagoPelaSincronizacao: pagoPelaSync });
    const p = planejarProgramacaoSisgp([linha()], ctx([atual]));
    expect(p.corrigirBaixa).toEqual([]);
    expect(p.pendencias).toEqual([expect.objectContaining({ motivo: expect.stringContaining('já pago no app com data ou valor diferentes') })]);
    expect(somaDosBaldes(p.totais)).toBe(p.totais.lidas);
    await aplicarProgramacaoSisgp(p, AGORA, []);
    expect(baixaNaoMudou(6000, '2026-12-08')).toBe(true);
  });

  it('(d2) selecionado/válido para pagamento: só pendência, nada muda', async () => {
    const atual = lancamento({ situacaoPagamento: 'valida' }, { pagoPelaSincronizacao: pagoPelaSync });
    const p = planejarProgramacaoSisgp([linha()], ctx([atual]));
    expect(p.corrigirBaixa).toEqual([]);
    expect(p.pendencias).toHaveLength(1);
    expect(somaDosBaldes(p.totais)).toBe(p.totais.lidas);
  });

  it('(e) baixa igual à do app: semAlteracao, sem correção nem pendência', async () => {
    const atual = lancamento({ dataPagamento: '2026-12-09', valor: 600 }, { pagoPelaSincronizacao: { ...pagoPelaSync, dataPagamento: '2026-12-09', valorBaixa: 600 } });
    const p = planejarProgramacaoSisgp([linha()], ctx([atual]));
    expect(p.corrigirBaixa).toEqual([]);
    expect(p.pendencias).toEqual([]);
    expect(p.totais).toMatchObject({ semAlteracao: 1, corrigirBaixa: 0 });
    expect(somaDosBaldes(p.totais)).toBe(p.totais.lidas);
    const r = await aplicarProgramacaoSisgp(p, AGORA, []);
    expect(r.baixasCorrigidas).toBe(0);
    expect(baixaNaoMudou(600, '2026-12-09')).toBe(true);
  });

  it('(f) valorOriginal guardado acompanha a baixa nova', async () => {
    const atual = lancamento({ valorOriginal: 6000 }, { pagoPelaSincronizacao: pagoPelaSync });
    const p = planejarProgramacaoSisgp([linha()], ctx([atual]));
    await aplicarProgramacaoSisgp(p, AGORA, []);
    expect(sb.updates[0].dados.dados).toMatchObject({ valor: 600, valorOriginal: 600 });
  });

  it('descrição nova do SISGP junto com a baixa corrigida: uma só escrita, com item e baixa', async () => {
    const descNova = '4288 - ENERGIA EQUATORIAL NOVA - NF:465429 - Parcela 1/1';
    const atual = lancamento({}, { pagoPelaSincronizacao: pagoPelaSync });
    const p = planejarProgramacaoSisgp([linha({ descricao: descNova })], ctx([atual]));
    expect(p.atualizarDescricao).toEqual([]);
    expect(p.corrigirBaixa[0]).toMatchObject({ descricao: descNova, codigoFornecedor: '4288' });
    const r = await aplicarProgramacaoSisgp(p, AGORA, []);
    expect(r).toMatchObject({ baixasCorrigidas: 1, falhas: [] });
    expect(sb.updates).toHaveLength(1);
    expect(sb.updates[0].dados.dados).toMatchObject({ item: descNova, valor: 600, dataPagamento: '2026-12-09' });
  });

  it('baixa corrigida que casa com a saída do extrato na mesma rodada: entra no par (linha conciliada junto)', async () => {
    const saida = { id: 'ext-1', updated_at: 'v-atual', dados: { origem: 'extrato', formaPagamento: 'SAIDA', valor: 600, dataPagamento: '2026-12-09', dataLancamento: '2026-12-09',
      item: 'PAGTO ELETRON', empresaNome: 'RA', status: 'pendente', banco: 'RA BB / 1234-5' } };
    const atual = lancamento({}, { pagoPelaSincronizacao: pagoPelaSync });
    const p = planejarProgramacaoSisgp([linha()], ctx([atual], [saida]));
    expect(p.corrigirBaixa[0]!.par).toMatchObject({ linhaId: 'ext-1', bancoSaida: 'RA BB / 1234-5', pagamento: '2026-12-09' });
    const r = await aplicarProgramacaoSisgp(p, AGORA, []);
    expect(r).toMatchObject({ baixasCorrigidas: 1, falhas: [] });
    expect(sb.updates.map(u => u.condicoes.id)).toEqual(['ext-1', 'sisgp-ra-465429']);
    expect(sb.updates[1].dados.dados).toMatchObject({ valor: 600, dataPagamento: '2026-12-09', banco: 'RA BB / 1234-5' });
  });

  it('(g) somaDosBaldes = linhas lidas em todos os casos (cada linha cai em um só balde)', () => {
    const casos: [string, Record<string, any>, Partial<LinhaSisgp>][] = [
      ['corrigir', { pagoPelaSincronizacao: pagoPelaSync }, {}],
      ['conciliado', { status: 'conciliado', conciliadoCom: 'EXTRATO-1' }, {}],
      ['analista', { alteradoPor: 'analista@x' }, {}],
      ['enviado', { marcadoPagamento: true }, {}],
      ['igual', { dataPagamento: '2026-12-09', valor: 600 }, {}],
    ];
    for (const [nome, extra] of casos) {
      const sync = nome === 'igual' ? { pagoPelaSincronizacao: { ...pagoPelaSync, dataPagamento: '2026-12-09', valorBaixa: 600 } } : { pagoPelaSincronizacao: pagoPelaSync };
      const p = planejarProgramacaoSisgp([linha(), linha({ numeroTitulo: '999001', empresa: 'RA' })], ctx([lancamento(extra, sync.pagoPelaSincronizacao ? sync : {})]));
      expect(somaDosBaldes(p.totais), nome).toBe(p.totais.lidas);
      expect(p.totais.lidas, nome).toBe(2);
    }
  });
});
