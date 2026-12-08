// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent } from '@testing-library/react';

// Banco simulado: leitura (select) e atualização com a versão conferida. Só o que a gravação usa.
const sb = vi.hoisted(() => ({ lidos: [] as any[], updates: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      select: () => {
        const q: any = { cond: {} as Record<string, unknown> };
        q.eq = (c: string, v: unknown) => { q.cond[c] = v; return q; };
        q.then = (ok: any, ko?: any) => Promise.resolve({ data: sb.lidos.filter(r => r.id === q.cond.id), error: null }).then(ok, ko);
        return q;
      },
      update: (dados: any) => {
        const q: any = { cond: {} as Record<string, unknown> };
        q.eq = (c: string, v: unknown) => { q.cond[c] = v; return q; };
        q.select = async () => {
          const atual = sb.lidos.find(r => r.id === q.cond.id);
          const casa = !!atual && atual.updated_at === q.cond.updated_at;
          if (casa) { atual.dados = dados.dados; atual.updated_at = dados.updated_at; }
          sb.updates.push({ id: q.cond.id, dados, casou: casa });
          return { data: casa ? [{ id: q.cond.id }] : [], error: null };
        };
        return q;
      },
      insert: async () => ({ error: null }),
    }),
  },
}));

import { aplicarProgramacaoSisgp, montarContextoSisgp } from '@/lib/sisgp-gravacao';
import { RevisaoSisgp } from '@/components/revisao-sisgp';
import { descricaoParaRevisao, planejarProgramacaoSisgp, INICIO_SISGP_PADRAO, type LinhaSisgp, type ContextoSisgp } from '@/lib/sisgp';

const PLANOS = [{ nome: 'Energia', categoria: 'CAT' }];
const BANCOS = [{ nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia' }];
const PERIODO = { inicio: '2026-11-10', fim: '2026-11-12' };
const ctx = (movimentos: any[]): ContextoSisgp => montarContextoSisgp({
  bancos: BANCOS as any, planos: PLANOS, catalogos: { contaPrincipal: {}, deParaNatureza: {}, escolhas: {}, escolhasBanco: {} }, movimentos, inicio: INICIO_SISGP_PADRAO, pagosDinheiro: PERIODO,
});

const baixaLoja = (i: number): LinhaSisgp => ({
  empresa: 'RA', linha: i, numeroTitulo: String(7000 + i), status: 'PAGO', vencimento: '2026-11-05', valor: 100 + i, natureza: 'Energia',
  descricao: `4288 - ENERGIA EQUATORIAL_x000D_ - NF:${7000 + i} - Parcela 1/1`, codigoFornecedor: '4288', emitente: 'Filial - Açailândia', dataLancamento: '',
  centroCusto: 'CC 12', bancoOrigem: '', dataBaixa: '2026-11-11', usuario: 'LOJA', valorBaixa: 100 + i,
});
/** Despesa já lançada no Dinheiro (planilha): mesma empresa, valor e data; sem item (como no exemplo real). */
const despesaDinheiro = (i: number) => ({
  id: `PLAN-DESPESAS_DE_LOJA_${i}`, updated_at: 'v1',
  dados: { banco: 'Dinheiro', status: 'conciliado', conciliadoCom: `MANUAL-${i}`, conciliacaoManual: true, formaPagamento: 'Despesas de Lojas', valor: 100 + i,
    dataPagamento: '2026-11-11', empresaNome: 'RA', filial: 'Filial - Açailândia', classificacao: 'DESPESAS TRIBUTÁRIAS', origem: 'manual', lote: 'IMPORT-PLANILHA-1' },
});

describe('descrição da revisão', () => {
  it('sem o código, sem o nome do fornecedor repetido e sem _x000D_', () => {
    expect(descricaoParaRevisao('4288 - ENERGIA EQUATORIAL_x000D_ - CONTA CONTRATO: 123_x000D_ - Parcela 1/3')).toBe('CONTA CONTRATO: 123 - Parcela 1/3');
    expect(descricaoParaRevisao('4288 - ENERGIA EQUATORIAL - NF:9 - Parcela 1/1')).toBe('NF:9 - Parcela 1/1');
  });

  it('aparece na revisão sem os caracteres _x000D_, e o filtro de fornecedor acha pelo texto da descrição', () => {
    const p = planejarProgramacaoSisgp([{ ...baixaLoja(1), status: 'PENDENTE', vencimento: '2026-12-10', usuario: '', dataBaixa: '', valorBaixa: null, descricao: '4288 - ENERGIA EQUATORIAL_x000D_ - CONTA CONTRATO: 123_x000D_ - Parcela 1/3' }], ctx([]));
    const { container, getByText } = render(<RevisaoSisgp plano={p} planos={PLANOS} bancos={[]} gravando={false} onVoltar={() => {}} onGravar={() => {}} />);
    fireEvent.click(container.querySelector('[data-so-duvidas]')!); // a linha com natureza é de confiança alta: mostrar tudo
    const desc = container.querySelector('[data-descricao-revisao]')!.textContent!;
    expect(desc).toBe('CONTA CONTRATO: 123 - Parcela 1/3');
    expect(container.textContent).not.toContain('_x000D_');
    expect(getByText('Título 7001 · Centro de custo CC 12')).toBeTruthy();
    const filtro = container.querySelector('[aria-label="Filtrar por fornecedor"]') as HTMLInputElement;
    fireEvent.change(filtro, { target: { value: 'conta contrato' } });
    expect(container.querySelectorAll('[data-revisao-linha]')).toHaveLength(1);
    fireEvent.change(filtro, { target: { value: 'nada disso' } });
    expect(container.querySelectorAll('[data-revisao-linha]')).toHaveLength(0);
  });
});

describe('vincular baixas já existentes', () => {
  const N = 459;
  const linhas = Array.from({ length: N }, (_, i) => baixaLoja(i));
  const dinheiro = Array.from({ length: N }, (_, i) => despesaDinheiro(i));
  let plano: ReturnType<typeof planejarProgramacaoSisgp>;
  beforeEach(() => {
    sb.lidos = dinheiro.map(d => ({ ...d, dados: { ...d.dados } }));
    sb.updates = [];
    plano = planejarProgramacaoSisgp(linhas, ctx(dinheiro.map(d => ({ id: d.id, updated_at: d.updated_at, ...d.dados, dados: d.dados }))));
  });

  it('as 459 baixas já existem (nenhuma criada) e a revisão mostra "Vincular todos (459)"', () => {
    expect(plano.criar).toHaveLength(0);
    expect(plano.pagosJaExistentes).toHaveLength(N);
    const { getByText, container } = render(<RevisaoSisgp plano={plano} planos={PLANOS} bancos={[]} gravando={false} onVoltar={() => {}} onGravar={() => {}} />);
    expect(getByText('Vincular todos (459)')).toBeTruthy();
    expect(container.textContent).toContain('Estes não serão criados de novo. Vincular é opcional');
  });

  it('"Vincular todos" grava dados.sisgp nos 459 e não altera nenhum outro campo', async () => {
    const antes = JSON.parse(JSON.stringify(sb.lidos));
    const r = await aplicarProgramacaoSisgp(plano, '2026-11-25T12:00:00Z', plano.pagosJaExistentes);
    expect(r.vinculadas).toBe(N);
    expect(sb.updates).toHaveLength(N);
    for (let i = 0; i < N; i++) {
      const depois = sb.lidos.find(x => x.id === antes[i].id)!;
      expect(depois.dados.sisgp).toMatchObject({ numeroTitulo: String(7000 + i), naturezaOriginal: 'Energia', empresa: 'RA', dataImportacao: '2026-11-25T12:00:00Z' });
      const { sisgp: _a, ...semSisgpAntes } = antes[i].dados;
      const { sisgp: _b, ...semSisgpDepois } = depois.dados;
      expect(semSisgpDepois).toEqual(semSisgpAntes);
    }
  });

  it('a revisão grava pelo botão, com os 459 marcados', () => {
    const onGravar = vi.fn();
    const { getByText, container } = render(<RevisaoSisgp plano={plano} planos={PLANOS} bancos={[]} gravando={false} onVoltar={() => {}} onGravar={onGravar} />);
    fireEvent.click(getByText('Vincular todos (459)'));
    fireEvent.click(container.querySelector('[data-gravar-revisao]')!);
    expect(onGravar).toHaveBeenCalledTimes(1);
    expect(onGravar.mock.calls[0]![1].size).toBe(N);
  });

  it('reimportar casa pelo título vinculado: nada novo, nada alterado', async () => {
    await aplicarProgramacaoSisgp(plano, '2026-11-25T12:00:00Z', plano.pagosJaExistentes);
    // Reimportação: o lançamento vinculado agora carrega dados.sisgp.numeroTitulo.
    const movs = sb.lidos.map(d => ({ id: d.id, updated_at: d.updated_at, ...d.dados, dados: d.dados }));
    const segundo = planejarProgramacaoSisgp(linhas, ctx(movs));
    expect(segundo.criar).toHaveLength(0);
    expect(segundo.atualizar).toHaveLength(0);
    expect(segundo.pagosJaExistentes).toHaveLength(0);
    expect(segundo.porEmpresa.RA).toMatchObject({ semAlteracao: N });
  });
});
