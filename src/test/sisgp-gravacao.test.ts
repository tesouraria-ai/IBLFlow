import { describe, it, expect, vi, beforeEach } from 'vitest';

// Banco simulado: registra inserts, updates e deletes (com as condições eq). Um update/delete só casa quando a versão
// (updated_at) é a atual: versões antigas viram "alterado no meio" (nada é sobrescrito). select devolve `linhas`.
const sb = vi.hoisted(() => ({ inserts: [] as any[], updates: [] as any[], deletes: [] as any[], versaoAtual: 'v-atual', linhas: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      select: () => {
        const q: any = {};
        for (const m of ['like', 'eq', 'gte', 'in']) q[m] = () => q;
        q.then = (ok: any, ko?: any) => Promise.resolve({ data: sb.linhas, error: null }).then(ok, ko);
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
      delete: () => {
        const q: any = { condicoes: {} as Record<string, unknown> };
        q.eq = (c: string, v: unknown) => { q.condicoes[c] = v; return q; };
        q.select = async () => {
          const casa = q.condicoes.updated_at === sb.versaoAtual;
          sb.deletes.push({ condicoes: q.condicoes, casou: casa });
          return { data: casa ? [{ id: q.condicoes.id }] : [], error: null };
        };
        return q;
      },
    }),
  },
}));

import { aplicarProgramacaoSisgp, confirmarSisgp, desfazerLoteSisgp, montarContextoSisgp, propagarPlanoSisgp } from '@/lib/sisgp-gravacao';
import { planejarProgramacaoSisgp, type LinhaSisgp } from '@/lib/sisgp';

beforeEach(() => { sb.inserts = []; sb.updates = []; sb.deletes = []; sb.versaoAtual = 'v-atual'; sb.linhas = []; });

const linha = (p: Partial<LinhaSisgp> & { numeroTitulo: string }): LinhaSisgp => ({
  empresa: 'RA', linha: 2, status: 'PENDENTE', vencimento: '2026-12-10', valor: 500, natureza: 'Energia', descricao: '4288 - ENERGIA EQUATORIAL - Parcela 1/3',
  codigoFornecedor: '4288', emitente: 'Filial - Açailândia', dataLancamento: '2026-11-20', centroCusto: '', bancoOrigem: '', dataBaixa: '', ...p,
});
const PLANOS = [{ nome: 'Energia', categoria: 'DESPESAS C/ IMÓVEIS' }];
const BANCOS = [{ nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia' }];
const ctx = (movimentos: any[] = []) => montarContextoSisgp({
  bancos: BANCOS, planos: PLANOS, catalogos: { contaPrincipal: {}, deParaNatureza: {}, escolhas: {}, escolhasBanco: {} }, movimentos, inicio: '2026-12-01',
});

describe('gravação da programação', () => {
  it('cria com id sisgp-<empresa>-<título>, em aberto, origem SISGP e o lote', async () => {
    const p = planejarProgramacaoSisgp([linha({ numeroTitulo: '777' })], ctx());
    const r = await aplicarProgramacaoSisgp(p, '2026-11-25T12:00:00Z');
    expect(r.criadas).toBe(1);
    expect(sb.inserts[0]).toMatchObject({ id: 'sisgp-ra-777', dados: { status: 'pendente', dataPagamento: '', origem: 'sisgp', alteradoPor: 'SISGP', lote: r.lote } });
    expect(r.lote).toMatch(/^lote-sisgp-/);
  });

  it('atualiza só se a versão lida na prévia ainda for a atual; se mudou, não sobrescreve', async () => {
    const mov = { id: 'sisgp-ra-1', updated_at: 'v-antigo', dados: { status: 'pendente', alteradoPor: 'SISGP', valor: 500, dataVencimento: '2026-12-10', planoContas: 'Energia' }, empresaNome: 'RA', valor: 500 };
    const p = planejarProgramacaoSisgp([linha({ numeroTitulo: '1', valor: 650 })], ctx([mov]));
    const r = await aplicarProgramacaoSisgp(p, '2026-11-25T12:00:00Z');
    expect(r.atualizadas).toBe(0);
    expect(r.falhas).toEqual([{ id: 'sisgp-ra-1', motivo: 'alterado no meio: não sobrescrito' }]);
  });

  it('cancelamento: um lançamento antigo "sisgp-<título>" é cancelado com a observação, conferindo a versão', async () => {
    sb.versaoAtual = 'v1';
    const mov = { id: 'sisgp-2', updated_at: 'v1', dados: { status: 'pendente', empresaNome: 'RA' }, empresaNome: 'RA', status: 'pendente' };
    const p = planejarProgramacaoSisgp([linha({ numeroTitulo: '2', status: 'CANCELADO' })], ctx([mov]));
    const r = await aplicarProgramacaoSisgp(p, '2026-11-25T12:00:00Z');
    expect(r.canceladas).toBe(1);
    expect(sb.updates[0]!.dados.dados).toMatchObject({ situacaoPagamento: 'cancelada', observacao: 'cancelado no SISGP' });
    expect(sb.updates[0]!.condicoes).toMatchObject({ id: 'sisgp-2', updated_at: 'v1' });
  });

  it('uma falha não interrompe as outras gravações', async () => {
    const p = planejarProgramacaoSisgp([linha({ numeroTitulo: '5' }), linha({ numeroTitulo: '6' })], ctx());
    const r = await aplicarProgramacaoSisgp(p, '2026-11-25T12:00:00Z');
    expect(r.criadas).toBe(2);
  });
});

describe('desfazer lote', () => {
  it('remove só os lançamentos do lote ainda não pagos nem conciliados', async () => {
    sb.linhas = [
      { id: 'sisgp-ra-1', updated_at: 'v-atual', dados: { lote: 'L', status: 'pendente' } },
      { id: 'sisgp-ra-2', updated_at: 'v-atual', dados: { lote: 'L', dataPagamento: '2026-12-02' } },
    ];
    const r = await desfazerLoteSisgp('L');
    expect(r.removidas).toBe(1);
    expect(r.falhas).toEqual([{ id: 'sisgp-ra-2', motivo: 'já pago ou conciliado: não removido' }]);
    expect(sb.deletes).toHaveLength(1);
    expect(sb.deletes[0]!.condicoes).toMatchObject({ id: 'sisgp-ra-1', updated_at: 'v-atual' });
  });
});

describe('confirmação do analista', () => {
  it('limpa a marca "a conferir" do plano e do banco; troca é gravada como escolha do analista', async () => {
    const dados = { status: 'pendente', planoContas: 'Energia', banco: 'AÇAILÂNDIA / 21754-9', sisgp: { planoConferir: true, bancoConferir: true, planoOrigem: 'natureza', bancoOrigem: 'conta principal' } };
    const r = await confirmarSisgp('sisgp-ra-9', 'v-atual', dados, {}, '2026-11-25T12:00:00Z');
    expect(r).toBe('ok');
    expect(sb.updates[0]!.dados.dados.sisgp).toMatchObject({ planoConferir: false, bancoConferir: false });
    expect(sb.updates[0]!.dados.dados.alteradoPor).toBe('conferência SISGP');
    const r2 = await confirmarSisgp('sisgp-ra-9', 'v-atual', dados, { plano: 'Energia', banco: 'Dinheiro' }, '2026-11-25T12:00:00Z');
    expect(r2).toBe('ok');
    expect(sb.updates[1]!.dados.dados).toMatchObject({ banco: 'Dinheiro', sisgp: { planoOrigem: 'escolhido pelo analista', bancoOrigem: 'escolhido pelo analista' } });
  });

  it('versão antiga: confirmação não é gravada', async () => {
    const r = await confirmarSisgp('sisgp-ra-9', 'v-velho', { sisgp: { planoConferir: true } }, {}, '2026-11-25T12:00:00Z');
    expect(r).toBe('alterado');
  });
});

describe('plano confirmado vale para as parcelas do mesmo título', () => {
  it('preenche só parcelas do mesmo NF sem plano ou a conferir', async () => {
    sb.linhas = [
      { id: 'sisgp-ra-10', updated_at: 'v-atual', dados: { item: '4288 - EQUATORIAL - FATURA NF:100 - Parcela 1/2', sisgp: { planoConferir: true } } },
      { id: 'sisgp-ra-11', updated_at: 'v-atual', dados: { item: '4288 - EQUATORIAL - FATURA NF:100 - Parcela 2/2', planoContas: '', sisgp: { planoConferir: true } } },
      { id: 'sisgp-ra-12', updated_at: 'v-atual', dados: { item: '4288 - EQUATORIAL - FATURA NF:200 - Parcela 1/2', planoContas: '', sisgp: { planoConferir: true } } },
      { id: 'sisgp-ra-13', updated_at: 'v-atual', dados: { item: '4288 - EQUATORIAL - FATURA NF:100 - Parcela 3/3', planoContas: 'Aluguel', sisgp: { planoConferir: false } } },
    ];
    const r = await propagarPlanoSisgp({ id: 'sisgp-ra-10', empresa: 'RA', descricao: '4288 - EQUATORIAL - FATURA NF:100 - Parcela 1/2', plano: 'Energia', classificacao: 'DESPESAS C/ IMÓVEIS' }, '2026-11-25T12:00:00Z');
    expect(r).toEqual({ atualizadas: 1, falhas: [] });
    expect(sb.updates).toHaveLength(1);
    expect(sb.updates[0]!.condicoes.id).toBe('sisgp-ra-11');
    expect(sb.updates[0]!.dados.dados).toMatchObject({ planoContas: 'Energia', classificacao: 'DESPESAS C/ IMÓVEIS', sisgp: { planoConferir: false } });
  });
});
