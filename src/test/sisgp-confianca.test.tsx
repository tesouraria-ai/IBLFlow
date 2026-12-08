// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';

// Banco simulado (só para salvar escolhas e propagar): catálogos e lançamentos do SISGP.
const sb = vi.hoisted(() => ({ catalogos: [] as any[], movimentos: [] as any[], updates: [] as any[], versaoAtual: 'v-atual' }));
vi.mock('@/integrations/supabase/client', () => {
  const catalogos = {
    insert: async (linha: any) => { sb.catalogos.push(linha); return { error: null }; },
    delete: () => { const q: any = {}; q.eq = () => q; q.then = (ok: any) => ok({ error: null }); return q; },
  };
  const movimentos = {
    select: () => { const q: any = {}; for (const m of ['like', 'eq', 'gte', 'in']) q[m] = () => q; q.then = (ok: any) => ok({ data: sb.movimentos, error: null }); return q; },
    update: (dados: any) => {
      const q: any = { condicoes: {} as Record<string, unknown> };
      q.eq = (c: string, v: unknown) => { q.condicoes[c] = v; return q; };
      q.select = async () => { const casa = q.condicoes.updated_at === sb.versaoAtual; sb.updates.push({ dados, condicoes: q.condicoes, casou: casa }); return { data: casa ? [{ id: q.condicoes.id }] : [], error: null }; };
      return q;
    },
  };
  return { supabase: { from: (t: string) => (t === 'catalogos' ? catalogos : movimentos) } };
});

import { aoEscolherPlanoSisgp, salvarEscolhasSisgp, montarContextoSisgp } from '@/lib/sisgp-gravacao';
import { RevisaoSisgp } from '@/components/revisao-sisgp';
import {
  aplicarRevisao, alvosDaRevisao, chaveEscolha, escolhasDaRevisao, planejarProgramacaoSisgp, type ContextoSisgp, type LinhaSisgp, type PlanoProgramacao,
} from '@/lib/sisgp';

beforeEach(() => { sb.catalogos = []; sb.movimentos = []; sb.updates = []; sb.versaoAtual = 'v-atual'; });

const PLANOS = [
  'Honorários', 'Água', 'Plano de Saude', 'Plano Odontologico', 'Limpeza e Conservação', 'Maquinas e Equipamentos',
  'Material de Instalação e Manutenção', 'Material Rota / Backbone', 'Material Suporte Tecnico', 'EPI', 'Energia',
  'Outras Despesas Operacionais', 'Publicidade e Propaganda (Marketing)', 'Aluguel Posteamento', 'Vale Transporte',
].map(nome => ({ nome, categoria: 'CATEGORIA' }));
const BANCOS = [{ nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia' }];

const ctx = (movimentos: any[] = [], extra: Partial<ContextoSisgp> = {}): ContextoSisgp => ({
  ...montarContextoSisgp({
    bancos: BANCOS as any, planos: PLANOS, catalogos: { contaPrincipal: {}, deParaNatureza: {}, escolhas: {}, escolhasBanco: {} }, movimentos, inicio: '2026-12-01',
  }),
  ...extra,
});

const linha = (numero: string, descricao: string, extra: Partial<LinhaSisgp> = {}): LinhaSisgp => ({
  empresa: 'RA', linha: Number(numero) % 1000, numeroTitulo: numero, status: 'PENDENTE', vencimento: '2026-12-10', valor: 500, natureza: '',
  descricao, codigoFornecedor: descricao.match(/^\s*(\d+)\s*-/)?.[1] ?? '', emitente: 'Filial - Açailândia', dataLancamento: '', centroCusto: '', bancoOrigem: '', dataBaixa: '', ...extra,
});

const planoDe = (p: PlanoProgramacao, numero: string) => [...p.criar, ...p.atualizar.map(a => a.item)].find(i => i.numeroTitulo === numero)!;

describe('nenhum título sai sem plano: regras novas por palavra', () => {
  const LINHAS: [string, string, string, string][] = [
    // numero, descrição, plano esperado, confiança esperada
    ['4636', '4636 - FIBER PALMAS - INSTALACAO CFOA; PARAFUSO OLHAL - NF:4636 - Parcela 1/2', 'Material Rota / Backbone', 'media'],
    ['20299', '3100 - FIBER PALMAS - MATERIAL CABO DROP - NF:20299 - Parcela 1/1', 'Material de Instalação e Manutenção', 'media'],
    ['3300', '3300 - MHEMANN - HONORARIOS DO MES', 'Honorários', 'media'],
    ['3400', '3400 - ÁGUAS DO PARÁ - CONTA DE ÁGUA', 'Água', 'media'],
    ['3500', '3500 - UNIMED - MENSALIDADE PLANO', 'Plano de Saude', 'media'],
    ['3600', '3600 - ODONTO PREV - MENSALIDADE', 'Plano Odontologico', 'media'],
    ['3700', '3700 - LAIANE - LIMPEZA SEMANAL DA LOJA', 'Limpeza e Conservação', 'media'],
    ['3800', '3800 - MEGAINFO - SMARTPHONE GALAXY', 'Maquinas e Equipamentos', 'media'],
    ['3900', '3900 - ALGUEM - COISA SEM NOME', 'Outras Despesas Operacionais', 'baixa'],
  ];
  it('cada caso recebe o plano e a confiança esperados; nenhum fica sem plano', () => {
    const p = planejarProgramacaoSisgp(LINHAS.map(([n, d], i) => linha(n, d, { linha: i + 2 })), ctx());
    for (const [n, , plano, confianca] of LINHAS) {
      const i = planoDe(p, n);
      expect(i.plano, `título ${n}`).toBe(plano);
      expect(i.confianca, `título ${n}`).toBe(confianca);
      expect(i.planoConferir).toBe(confianca !== 'alta');
    }
    expect([...p.criar, ...p.atualizar.map(a => a.item)].every(i => !!i.plano)).toBe(true);
  });

  it('itens de dois grupos: grupo com mais itens vence; empate de material = baixa', () => {
    const p = planejarProgramacaoSisgp([
      linha('4658', '4500 - JUGULAR CAPACETE ESCADA KIT VENDA - NF:4658 - Parcela 1/1'),
      linha('4659', '4500 - CABO DROP CONECTOR ONU - NF:4659 - Parcela 1/1'),
    ], ctx());
    expect(planoDe(p, '4658')).toMatchObject({ confianca: 'baixa' });
    expect(planoDe(p, '4658').motivoConfianca).toContain('empate');
    expect(planoDe(p, '4659')).toMatchObject({ plano: 'Material de Instalação e Manutenção', confianca: 'media' });
  });

  it('"CANETA DE LIMPEZA" é material de suporte, não serviço de limpeza', () => {
    const p = planejarProgramacaoSisgp([linha('4700', '4700 - X - CANETA DE LIMPEZA - NF:4700 - Parcela 1/1')], ctx());
    expect(planoDe(p, '4700').plano).toBe('Material Suporte Tecnico');
  });

  it('fornecedor com histórico fraco (2 lançamentos): plano mais frequente, baixa', () => {
    const hist = [1, 2].map(i => ({ id: `h${i}`, updated_at: 'v1', empresaNome: 'RA', item: `5000 - MARIA KAROLINE - OUTRO ${i}`, planoContas: 'Energia', competencia: '2026-10' }));
    const p = planejarProgramacaoSisgp([linha('5100', '5000 - MARIA KAROLINE - SERVICO')], ctx(hist));
    expect(planoDe(p, '5100')).toMatchObject({ plano: 'Energia', planoOrigem: 'histórico fraco do fornecedor', confianca: 'baixa' });
  });

  it('sem código nem descrição: último recurso, baixa, com plano', () => {
    const p = planejarProgramacaoSisgp([linha('5200', '', { status: 'PENDENTE' })], ctx());
    // descrição vazia com número de título: é um título sem fornecedor identificado
    expect(planoDe(p, '5200')).toMatchObject({ plano: 'Outras Despesas Operacionais', planoOrigem: 'último recurso', confianca: 'baixa' });
  });

  it('natureza sem divergência = alta; natureza que diverge do histórico = média, com "histórico sugeria"', () => {
    const hist = ['A', 'B', 'C'].map(f => ({ id: `h${f}`, updated_at: 'v1', empresaNome: 'RA', item: `4288 - EQUATORIAL MA - ${f}`, planoContas: 'Energia', competencia: '2026-10' }));
    const p = planejarProgramacaoSisgp([
      linha('5300', '4288 - EQUATORIAL MA - FATURA ATUAL', { natureza: 'Aluguel Posteamento', codigoFornecedor: '4288' }),
      linha('5301', '6000 - TEC WI - SUPORTE', { natureza: 'Vale Transporte' }),
    ], ctx(hist));
    expect(planoDe(p, '5300')).toMatchObject({ plano: 'Aluguel Posteamento', confianca: 'media', historicoSugeria: 'Energia' });
    expect(planoDe(p, '5300').motivoConfianca).toContain('histórico sugeria Energia');
    expect(planoDe(p, '5301')).toMatchObject({ plano: 'Vale Transporte', confianca: 'alta', planoConferir: false });
  });

  it('filial não cadastrada rebaixa para baixa, mesmo com plano bom', () => {
    const p = planejarProgramacaoSisgp([linha('5400', '4300 - X - NF:5400', { natureza: 'Energia', emitente: 'Filial - Inexistente' })], ctx());
    expect(planoDe(p, '5400')).toMatchObject({ confianca: 'baixa', planoConferir: true });
    expect(planoDe(p, '5400').sisgp.filialConferir).toBe(true);
  });
});

describe('escolha do analista: salva, vale na próxima importação e vira alta', () => {
  it('escolha salva por fornecedor + NF vence as regras e fica alta', () => {
    const desc = '4636 - FIBER PALMAS - CFOA - NF:4636 - Parcela 1/2';
    const c = ctx([], { escolhas: { [chaveEscolha('4636', desc)]: 'Maquinas e Equipamentos' } });
    const p = planejarProgramacaoSisgp([linha('4636', desc)], c);
    expect(planoDe(p, '4636')).toMatchObject({ plano: 'Maquinas e Equipamentos', planoOrigem: 'escolha salva', confianca: 'alta', planoConferir: false });
  });

  it('a revisão troca o plano: vira alta, e a escolha é listada para salvar; parcelas da NF só com "aplicar"', () => {
    const p = planejarProgramacaoSisgp([
      linha('4636', '4636 - FIBER - CFOA - NF:4636 - Parcela 1/2'),
      linha('4637', '4636 - FIBER - CFOA - NF:4636 - Parcela 2/2'),
      linha('20299', '3100 - FIBER - CABO DROP - NF:20299 - Parcela 1/1'),
    ], ctx());
    const revisao = { [planoDe(p, '4636').id]: { plano: 'EPI' } };
    const ajustado = aplicarRevisao(p, revisao, ctx().planos);
    expect(planoDe(ajustado, '4636')).toMatchObject({ plano: 'EPI', planoOrigem: 'escolhido pelo analista', confianca: 'alta', planoConferir: false });
    expect(planoDe(ajustado, '20299').plano).toBe('Material de Instalação e Manutenção');
    expect(escolhasDaRevisao(p, revisao)).toEqual([{ tipo: 'sisgp_escolha', chave: chaveEscolha('4636', '4636 - FIBER - CFOA - NF:4636 - Parcela 1/2'), valor: 'EPI' }]);
  });

  it('troca de banco na revisão vira escolha de banco', () => {
    const p = planejarProgramacaoSisgp([linha('6100', '6100 - FORNECEDOR - ALGO')], ctx());
    const revisao = { [planoDe(p, '6100').id]: { banco: 'Dinheiro' } };
    expect(escolhasDaRevisao(p, revisao)).toEqual([{ tipo: 'sisgp_escolha_banco', chave: chaveEscolha('6100', '6100 - FORNECEDOR - ALGO'), valor: 'Dinheiro' }]);
    expect(planoDe(aplicarRevisao(p, revisao, ctx().planos), '6100')).toMatchObject({ banco: 'Dinheiro', bancoOrigem: 'escolhido pelo analista' });
  });

  it('"aplicar às parcelas da NF/título" e "a todos deste fornecedor" escolhem os alvos certos', () => {
    const p = planejarProgramacaoSisgp([
      linha('4636', '4636 - FIBER - CFOA - NF:4636 - Parcela 1/2'),
      linha('4637', '4636 - FIBER - CFOA - NF:4636 - Parcela 2/2'),
      linha('4638', '4636 - FIBER - OUTRA - NF:4638 - Parcela 1/1'),
      linha('9999', '9000 - OUTRO - X - NF:9999 - Parcela 1/1'),
    ], ctx());
    const id = planoDe(p, '4636').id;
    expect(alvosDaRevisao(p, id, 'titulo').map(i => planoDe(p, i.split('-').pop()!).numeroTitulo).sort()).toEqual(['4636', '4637']);
    expect(alvosDaRevisao(p, id, 'fornecedor')).toHaveLength(3);
  });
});

describe('gravação das escolhas e propagação ao trocar o plano em Contas a Pagar', () => {
  it('salvarEscolhasSisgp grava plano e banco no catálogo', async () => {
    const r = await salvarEscolhasSisgp([
      { tipo: 'sisgp_escolha', chave: '4636|NF4636', valor: 'EPI' },
      { tipo: 'sisgp_escolha_banco', chave: '4636|NF4636', valor: 'Dinheiro' },
    ]);
    expect(r).toEqual({ salvas: 2, falhas: [] });
    expect(sb.catalogos).toEqual([
      { tipo: 'sisgp_escolha', posicao: 0, dados: { chave: '4636|NF4636', plano: 'EPI' } },
      { tipo: 'sisgp_escolha_banco', posicao: 0, dados: { chave: '4636|NF4636', banco: 'Dinheiro' } },
    ]);
  });

  it('aoEscolherPlanoSisgp salva a escolha e propaga às parcelas do mesmo título sem plano ou a conferir', async () => {
    sb.movimentos = [
      { id: 'sisgp-ra-4637', updated_at: 'v-atual', dados: { item: '4636 - FIBER - CFOA - NF:4636 - Parcela 2/2', planoContas: '', sisgp: { planoConferir: true } } },
      { id: 'sisgp-ra-4638', updated_at: 'v-atual', dados: { item: '4636 - FIBER - OUTRA - NF:4638 - Parcela 1/1', planoContas: '', sisgp: { planoConferir: true } } },
    ];
    await aoEscolherPlanoSisgp({ id: 'sisgp-ra-4636', empresaNome: 'RA', item: '4636 - FIBER - CFOA - NF:4636 - Parcela 1/2' }, 'EPI', 'CAT', '2026-11-25T12:00:00Z');
    expect(sb.catalogos[0]).toMatchObject({ tipo: 'sisgp_escolha', dados: { chave: '4636|NF4636', plano: 'EPI' } });
    expect(sb.updates).toHaveLength(1);
    expect(sb.updates[0]!.condicoes.id).toBe('sisgp-ra-4637');
    expect(sb.updates[0]!.dados.dados).toMatchObject({ planoContas: 'EPI', sisgp: { planoConferir: false } });
  });
});

describe('tela de revisão', () => {
  it('ordena baixa → média → alta e, com "só dúvidas" ligado, esconde as altas', () => {
    const p = planejarProgramacaoSisgp([
      linha('6200', '6200 - HONORARIOS X - HONORARIOS', { natureza: 'Honorários' }),            // alta
      linha('6201', '6201 - MHEMANN - HONORARIOS DO MES'),                                       // média
      linha('6202', '6202 - ALGUEM - COISA SEM NOME'),                                           // baixa
    ], ctx());
    const { container } = render(<RevisaoSisgp plano={p} planos={PLANOS} bancos={['AÇAILÂNDIA / 21754-9']} gravando={false} onVoltar={() => {}} onGravar={() => {}} />);
    const linhas = [...container.querySelectorAll('[data-revisao-linha]')].map(el => el.getAttribute('data-confianca'));
    expect(linhas).toEqual(['baixa', 'media']);
    expect(container.querySelector('[data-contadores-confianca]')?.textContent).toContain('Alta: 1');
  });
});
