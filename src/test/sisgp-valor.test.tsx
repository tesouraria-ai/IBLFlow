// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';

vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({}) } }));

import { montarContextoSisgp } from '@/lib/sisgp-gravacao';
import { sisgpAposEdicao } from '@/lib/sisgp-edicao';
import { RevisaoSisgp } from '@/components/revisao-sisgp';
import {
  aplicarRevisao, chaveDeConta, estimarValor, idSisgp, INICIO_SISGP_PADRAO, planejarProgramacaoSisgp, somaDosBaldes, valorADefinirSisgp,
  type ContextoSisgp, type LinhaSisgp, type PlanoProgramacao,
} from '@/lib/sisgp';

const PLANOS = ['ICMS Difal', 'Energia', 'Outras Despesas Operacionais', 'Honorários'].map(nome => ({ nome, categoria: 'CAT' }));
const BANCOS = [{ nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia' }];
const ctx = (movimentos: any[] = []): ContextoSisgp => ({
  ...montarContextoSisgp({ bancos: BANCOS as any, planos: PLANOS, catalogos: { contaPrincipal: {}, deParaNatureza: {}, escolhas: {}, escolhasBanco: {} }, movimentos, inicio: INICIO_SISGP_PADRAO }),
});
const linha = (numero: string, descricao: string, valor: number | null, extra: Partial<LinhaSisgp> = {}): LinhaSisgp => ({
  empresa: 'RA', linha: Number(numero) % 1000, numeroTitulo: numero, status: 'PENDENTE', vencimento: '2026-12-10', valor, natureza: '',
  descricao, codigoFornecedor: descricao.match(/^\s*(\d+)\s*-/)?.[1] ?? '', emitente: 'Filial - Açailândia', dataLancamento: '', centroCusto: '', bancoOrigem: '', dataBaixa: '', ...extra,
});
const item = (p: PlanoProgramacao, numero: string) => [...p.criar, ...p.atualizar.map(a => a.item)].find(i => i.numeroTitulo === numero)!;
const app = (id: string, item: string, valor: number, dataVencimento: string, extra: Record<string, unknown> = {}) => ({
  id, updated_at: 'v1', empresaNome: 'RA', item, planoContas: 'Energia', valor, dataVencimento, competencia: dataVencimento.slice(0, 7),
  filial: 'Filial - Açailândia', banco: 'AÇAILÂNDIA / 21754-9', ...extra,
});

describe('valor estimado: referência de valor', () => {
  it('ICMS DIFAL parcela 1/12 sem anterior no arquivo: busca no app pelo fornecedor e empresa (parcela 12/12)', () => {
    const movs = [app('d12', '3300 - ICMS DIFAL - Parcela 12/12', 310.45, '2026-11-10')];
    const p = planejarProgramacaoSisgp([linha('3001', '3300 - ICMS DIFAL - Parcela 1/12', 0)], ctx(movs));
    expect(item(p, '3001')).toMatchObject({ valor: 310.45, sisgp: { valorEstimado: true, valorAdefinir: false, confiancaSemValor: 'media' }, confianca: 'baixa' });
    expect(item(p, '3001').sisgp.origemEstimativa).toContain('310,45');
  });

  it('parcela anterior no próprio arquivo tem prioridade sobre o app', () => {
    const arquivo = [linha('3010', '3300 - ICMS DIFAL - Parcela 11/12', 300, { vencimento: '2026-11-10' })];
    const r = estimarValor(linha('3011', '3300 - ICMS DIFAL - Parcela 12/12', 0, { vencimento: '2026-12-10' }), ctx([app('x', '3300 - ICMS DIFAL - Parcela 9/12', 999, '2026-10-10')]), arquivo);
    expect(r).toEqual({ valor: 300, origem: 'parcela 11/12 de 11/2026: R$ 300,00', referencia: true });
  });

  it('Equatorial MA com UC 3004039245: valor do último lançamento da mesma UC (e filial), não o de outra UC', () => {
    const movs = [
      app('e1', '4288 - EQUATORIAL MA - FATURA MARCO UC 3004039245', 812.9, '2026-11-05'),
      app('e2', '4288 - EQUATORIAL MA - FATURA JANEIRO UC 9999999999', 100, '2026-12-01'),
    ];
    const p = planejarProgramacaoSisgp([linha('4288', '4288 - EQUATORIAL MA - FATURA ABRIL UC 3004039245 - Parcela 1/1', 0)], ctx(movs));
    expect(item(p, '4288')).toMatchObject({ valor: 812.9, sisgp: { valorEstimado: true } });
    expect(item(p, '4288').sisgp.origemEstimativa).toContain('3004039245');
    expect(chaveDeConta('4288 - EQUATORIAL - UC 3004039245')).toBe('UC3004039245');
  });

  it('sem referência: entra com valor 0,00 e "valor a definir", fora de estimativa', () => {
    const p = planejarProgramacaoSisgp([linha('4500', '4500 - NOVO FORNECEDOR - SERVICO', 0)], ctx());
    expect(item(p, '4500')).toMatchObject({ valor: 0, sisgp: { valorAdefinir: true, valorEstimado: false, origemEstimativa: 'sem referência: valor a definir' } });
    expect(item(p, '4500').motivoConfianca).toContain('valor a definir');
    expect(valorADefinirSisgp(item(p, '4500') as any)).toBe(true);
    expect(valorADefinirSisgp({ valor: 500, sisgp: { valorAdefinir: false } })).toBe(false);
  });
});

describe('prévia: valor estimado conta em criar e a soma fecha', () => {
  it('estimado e a definir entram em criar; a soma dos baldes fecha com as linhas lidas', () => {
    const movs = [app('d12', '3300 - ICMS DIFAL - Parcela 12/12', 310.45, '2026-11-10')];
    const p = planejarProgramacaoSisgp([
      linha('3001', '3300 - ICMS DIFAL - Parcela 1/12', 0),
      linha('4500', '4500 - NOVO FORNECEDOR - SERVICO', null),
      linha('6000', '6000 - HONORARIOS X - HONORARIOS', 900, { natureza: 'Honorários' }),
    ], ctx(movs));
    const r = p.porEmpresa.RA!;
    expect(r).toMatchObject({ lidas: 3, criar: 3, valorEstimado: 1, valorAdefinir: 1 });
    expect(somaDosBaldes(r)).toBe(r.lidas);
    expect(p.totais.valorEstimado).toBe(1);
  });
});

describe('reimportação', () => {
  const existente = (extra: Record<string, unknown>) => app(idSisgp('RA', '7000'), '4288 - ENERGIA - NF:7000 - Parcela 1/1', 300, '2026-12-10', {
    updated_at: 'v9', status: 'pendente', dataPagamento: '', alteradoPor: 'SISGP', sisgp: { valorEstimado: true, valorGravado: 300, planoOrigem: 'natureza', confianca: 'baixa', confiancaSemValor: 'alta' }, ...extra,
  });

  it('valor real no SISGP e analista não alterou o valor: atualiza e tira o selo', () => {
    const p = planejarProgramacaoSisgp([linha('7000', '4288 - ENERGIA - NF:7000 - Parcela 1/1', 450, { natureza: 'Energia' })], ctx([existente({})]));
    expect(p.pendencias).toHaveLength(0);
    expect(p.atualizar).toHaveLength(1);
    expect(p.atualizar[0]).toMatchObject({ id: 'sisgp-ra-7000', item: { valor: 450, sisgp: { valorEstimado: false, valorAdefinir: false, valorGravado: 450 } } });
  });

  it('analista alterou o valor: não sobrescreve e cria a pendência "mudou no SISGP — conferir"', () => {
    const p = planejarProgramacaoSisgp([linha('7000', '4288 - ENERGIA - NF:7000 - Parcela 1/1', 450, { natureza: 'Energia' })], ctx([existente({ valor: 350, alteradoPor: 'Ana' })]));
    expect(p.atualizar).toHaveLength(0);
    expect(p.pendencias.map(x => x.motivo).join(' ')).toContain('mudou no SISGP — conferir');
  });

  it('analista só trocou o plano e o SISGP agora traz valor real: atualiza o valor e mantém o plano do analista', () => {
    const p = planejarProgramacaoSisgp([linha('7000', '4288 - ENERGIA - NF:7000 - Parcela 1/1', 450, { natureza: 'Energia' })],
      ctx([existente({ alteradoPor: 'Ana', planoContas: 'Honorários', sisgp: { valorEstimado: true, valorGravado: 300, planoOrigem: 'escolhido pelo analista', confianca: 'alta', confiancaSemValor: 'alta' } })]));
    expect(p.atualizar[0]).toMatchObject({ item: { plano: 'Honorários', valor: 450, sisgp: { valorEstimado: false } } });
  });
});

describe('revisão e edição: o selo sai com o valor', () => {
  it('trocar o valor na revisão tira o selo e restaura a confiança do plano', () => {
    const p = planejarProgramacaoSisgp([linha('3001', '3300 - ICMS DIFAL - Parcela 1/12', 0)], ctx([app('d12', '3300 - ICMS DIFAL - Parcela 12/12', 310.45, '2026-11-10')]));
    const ajustado = aplicarRevisao(p, { [item(p, '3001').id]: { valor: 400 } }, PLANOS);
    expect(item(ajustado, '3001')).toMatchObject({ valor: 400, sisgp: { valorEstimado: false, valorAdefinir: false, valorGravado: 310.45 }, confianca: 'media' });
  });

  it('confirmar o valor estimado tira o selo sem mudar o valor', () => {
    const p = planejarProgramacaoSisgp([linha('3001', '3300 - ICMS DIFAL - Parcela 1/12', 0)], ctx([app('d12', '3300 - ICMS DIFAL - Parcela 12/12', 310.45, '2026-11-10')]));
    const ajustado = aplicarRevisao(p, { [item(p, '3001').id]: { valor: 310.45 } }, PLANOS);
    expect(item(ajustado, '3001')).toMatchObject({ valor: 310.45, sisgp: { valorEstimado: false } });
  });

  it('alterar o valor em Contas a Pagar tira o selo (o valor passa a ser do analista)', () => {
    const selo = { valorEstimado: true, valorAdefinir: false, valorGravado: 310.45, planoConferir: true };
    expect(sisgpAposEdicao(selo, { valor: true })).toMatchObject({ valorEstimado: false, valorGravado: 310.45 });
  });

  it('a revisão mostra o selo "Valor estimado" e o selo "valor a definir"', () => {
    const p = planejarProgramacaoSisgp([
      linha('3001', '3300 - ICMS DIFAL - Parcela 1/12', 0),
      linha('4500', '4500 - NOVO FORNECEDOR - SERVICO', 0),
    ], ctx([app('d12', '3300 - ICMS DIFAL - Parcela 12/12', 310.45, '2026-11-10')]));
    const { container } = render(<RevisaoSisgp plano={p} planos={PLANOS} bancos={['AÇAILÂNDIA / 21754-9']} gravando={false} onVoltar={() => {}} onGravar={() => {}} />);
    const selos = [...container.querySelectorAll('[data-selo-valor]')].map(el => el.textContent);
    expect(selos).toEqual(expect.arrayContaining(['Valor estimado', 'valor a definir']));
  });
});
