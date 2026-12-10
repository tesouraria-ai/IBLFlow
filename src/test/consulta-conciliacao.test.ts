import { describe, it, expect } from 'vitest';
import {
  abaConsulta, conciliacoesDoLancamento, filtrarConciliacoes, idsReferenciadosFaltando, lancamentosComTitulo,
  montarConciliacoes, ordenarConciliacoes, sugestoesParaLancamento, TEXTO_DIRETO,
} from '@/lib/consulta-conciliacao';
import { buscarIdsPorTitulo } from '@/lib/consulta-conciliacao-carga';

const CONTA = 'CASTANHAL / 32334-9';
const OLIVEIRA = { empresaNome: 'OLIVEIRA', filial: 'Filial - Castanhal' };
// Linhas e lançamentos sintéticos (sem dados reais).
const extrato = (id: string, x: Record<string, unknown> = {}) => ({
  id, origem: 'extrato', banco: CONTA, ...OLIVEIRA, formaPagamento: 'SAÍDA', status: 'conciliado', valor: 0,
  dataPagamento: '2026-09-14', lote: 'LOTE-1', ...x,
});
const lanc = (id: string, x: Record<string, unknown> = {}) => ({
  id, origem: 'manual', banco: CONTA, ...OLIVEIRA, classificacao: 'CUSTOS DOS PRODUTOS E INSU.', status: 'conciliado',
  valor: 100, dataPagamento: '2026-09-14', dataVencimento: '2026-09-14', dataLancamento: '2026-09-10', ...x,
});

// 1:1 com título: lançamento 5521 ligado à linha do extrato (vínculo nos dois lados).
const e1 = extrato('e1', { vinculadoA: 'l1', conciliadoCom: 'l1', valor: 0, valorOriginal: 100, item: 'PIX ENVIADO 1718569 - FORNECEDOR X', historicoBanco: 'PIX ENVIADO 1718569', conciliadoPor: 'Ana', conciliadoEm: '2026-09-15T10:00:00.000Z' });
const l1 = lanc('l1', { conciliadoCom: 'e1', item: 'Fornecedor X', fornecedor: 'Fornecedor X', sisgp: { numeroTitulo: '5521' }, conciliadoPor: 'Ana', conciliadoEm: '2026-09-15T10:00:00.000Z', planoContas: 'Matéria-prima' });
// Direto do extrato: sem título, sem vínculo.
const e2 = extrato('e2', { valor: 45, item: 'TARIFA BANCARIA - Tarifas', historicoBanco: 'TARIFA BANCARIA', conciliadoPor: 'Bia', conciliadoEm: '2026-09-16T09:00:00.000Z', lote: 'LOTE-2' });
// Vínculo quebrado: lançamento aponta para um id que não existe; extrato aponta para um lançamento apagado.
const l3 = lanc('l3', { conciliadoCom: 'nao-existe', valor: 30, item: 'Quebrado' });
const e4 = extrato('e4', { vinculadoA: 'sumiu', valor: 0, valorOriginal: 30, item: 'PAGTO ELETRON - OUTRO' });
// Mescla CONC-1: uma linha do extrato com dois lançamentos.
const e5 = extrato('e5', { conciliadoCom: 'CONC-1', valor: 0, valorOriginal: 250, item: 'LIQUIDACAO DE COBRANCA', dataPagamento: '2026-09-20', conciliadoPor: 'Caio', conciliadoEm: '2026-09-21T08:00:00.000Z' });
const l5 = lanc('l5', { conciliadoCom: 'CONC-1', valor: 150, dataPagamento: '2026-09-20', item: 'Venda A' });
const l6 = lanc('l6', { conciliadoCom: 'CONC-1', valor: 100, dataPagamento: '2026-09-20', item: 'Venda B' });
// Conciliado sem banco (MANUAL-) e lançamento conciliado sem nenhuma linha do extrato.
const l7 = lanc('l7', { conciliadoCom: 'MANUAL-9', valor: 60, item: 'Retirada manual' });
const l8 = lanc('l8', { conciliadoCom: 'CONC-9', valor: 70, item: 'Sem linha' });
// Lançamento de outra empresa conciliado com linha de OLIVEIRA.
const e9 = extrato('e9', { vinculadoA: 'l9', conciliadoCom: 'l9', valor: 0, valorOriginal: 80, item: 'PIX RECEBIDO 99 - CLIENTE' });
const l9 = lanc('l9', { conciliadoCom: 'e9', empresaNome: 'OUTRA', valor: 80, item: 'Cliente outra empresa' });
// Pendências (não conciliadas): não entram na consulta, mas sugerem o par na busca reversa.
const l10 = lanc('l10', { status: 'pendente', valor: 200, numeroTitulo: '777', dataPagamento: '2026-09-20', item: 'Pendente' });
const e10 = extrato('e10', { status: 'pendente', valor: 200, conciliadoCom: undefined, lote: 'LOTE-3', item: 'PAGTO FORNECEDOR', dataPagamento: '2026-09-20' });

const TUDO = [e1, l1, e2, l3, e4, e5, l5, l6, l7, l8, e9, l9, l10, e10] as any[];

describe('montarConciliacoes', () => {
  const rows = montarConciliacoes(TUDO);
  const de = (id: string) => rows.find(r => r.chave.split('|').includes(id))!;

  it('1:1: uma conciliação com a linha do extrato e o lançamento, título e quem conciliou', () => {
    const r = de('e1');
    expect(r.tipo).toBe('1:1');
    expect(r.extratos.map(m => m.id)).toEqual(['e1']);
    expect(r.lancamentos.map(m => m.id)).toEqual(['l1']);
    expect(r.titulos).toEqual(['5521']);
    expect(r.valor).toBe(100);
    expect(r.conciliadoPor).toBe('Ana');
    expect(r.lote).toBe('LOTE-1');
    expect(r.faltando).toEqual([]);
  });

  it('direto do extrato: sem título vinculado, sem lançamento', () => {
    const r = de('e2');
    expect(r.tipo).toBe('direto');
    expect(r.lancamentos).toEqual([]);
    expect(r.motivo).toBe(TEXTO_DIRETO);
    expect(r.valor).toBe(45);
  });

  it('vínculo quebrado: id referenciado que não existe, nos dois lados', () => {
    const a = de('l3');
    expect(a.tipo).toBe('quebrado');
    expect(a.faltando).toEqual(['nao-existe']);
    const b = de('e4');
    expect(b.tipo).toBe('quebrado');
    expect(b.faltando).toEqual(['sumiu']);
  });

  it('mescla: um extrato com vários lançamentos do mesmo grupo', () => {
    const r = de('e5');
    expect(r.tipo).toBe('mescla');
    expect(r.lancamentos.map(m => m.id).sort()).toEqual(['l5', 'l6']);
    expect(r.codigo).toBe('CONC-1');
  });

  it('conciliado sem banco (MANUAL-) é tipo próprio; lançamento sem linha do extrato é quebrado', () => {
    expect(de('l7').tipo).toBe('sem_banco');
    const r = de('l8');
    expect(r.tipo).toBe('quebrado');
    expect(r.motivo).toMatch(/sem linha do extrato/);
  });

  it('não lista linhas e lançamentos não conciliados', () => {
    expect(rows.some(r => r.chave.split('|').includes('l10'))).toBe(false);
    expect(rows.some(r => r.chave.split('|').includes('e10'))).toBe(false);
  });

  it('permissão: conciliação com membro de empresa não liberada some por inteiro', () => {
    const semOutra = montarConciliacoes(TUDO, m => m.empresaNome !== 'OUTRA');
    expect(semOutra.some(r => r.chave.split('|').includes('e9'))).toBe(false);
    expect(semOutra.some(r => r.chave.split('|').includes('e1'))).toBe(true);
  });

  it('idsReferenciadosFaltando devolve só os ids que não estão no conjunto', () => {
    expect(idsReferenciadosFaltando(TUDO).sort()).toEqual(['nao-existe', 'sumiu']);
  });
});

describe('filtrar e ordenar', () => {
  const rows = montarConciliacoes(TUDO);
  it('período pela data do extrato e pela data da conciliação', () => {
    expect(filtrarConciliacoes(rows, { extratoDe: '2026-09-15' }).map(r => r.tipo === 'mescla' ? 'mescla' : r.tipo).sort())
      .toEqual(['mescla']);
    expect(filtrarConciliacoes(rows, { conciliadoDe: '2026-09-16', conciliadoAte: '2026-09-16' }).map(r => r.tipo)).toEqual(['direto']);
  });
  it('empresa e banco', () => {
    expect(filtrarConciliacoes(rows, { empresa: 'OLIVEIRA', banco: CONTA }).length).toBeGreaterThan(0);
    expect(filtrarConciliacoes(rows, { empresa: 'OUTRA' })).toEqual([]);
  });
  it('valor exato e faixa', () => {
    expect(filtrarConciliacoes(rows, { valorMin: 100, valorMax: 100 }).map(r => r.valor)).toEqual([100]);
    expect(filtrarConciliacoes(rows, { valorMin: 40, valorMax: 90 }).map(r => r.valor).sort((a, b) => a - b)).toEqual([45, 60, 70, 80]);
  });
  it('descrição livre (histórico do banco, descrição, plano) sem acento', () => {
    expect(filtrarConciliacoes(rows, { texto: 'pix' }).map(r => r.valor).sort((a, b) => a - b)).toEqual([80, 100]);
    expect(filtrarConciliacoes(rows, { texto: 'TARIFA' }).map(r => r.tipo)).toEqual(['direto']);
    expect(filtrarConciliacoes(rows, { texto: 'matéria' }).map(r => r.tipo)).toEqual(['1:1']);
  });
  it('ordenação por valor nos dois sentidos', () => {
    const asc = ordenarConciliacoes(rows, 'valor', 1).map(r => r.valor);
    expect(asc).toEqual([...asc].sort((a, b) => a - b));
    const desc = ordenarConciliacoes(rows, 'valor', -1).map(r => r.valor);
    expect(desc[0]).toBe(Math.max(...asc));
  });
});

describe('busca reversa por título', () => {
  const rows = montarConciliacoes(TUDO);
  it('título SISGP leva à linha do extrato conciliada', () => {
    const ids = lancamentosComTitulo(TUDO, '5521').map(m => m.id);
    expect(ids).toEqual(['l1']);
    const achadas = conciliacoesDoLancamento(rows, new Set(ids));
    expect(achadas).toHaveLength(1);
    expect(achadas[0]!.extratos.map(m => m.id)).toEqual(['e1']);
  });
  it('sem conciliação: sugere a linha pendente com mesmo valor e data', () => {
    const ids = new Set(lancamentosComTitulo(TUDO, '777').map(m => m.id));
    expect(conciliacoesDoLancamento(rows, ids)).toEqual([]);
    const sug = sugestoesParaLancamento(TUDO, ids);
    expect(sug.map(p => p.extratoId)).toEqual(['e10']);
  });
  it('buscarIdsPorTitulo consulta o banco pelo id, nº do título e título SISGP (até 50)', async () => {
    const chamadas: string[] = [];
    const resp = { data: [{ id: 'l1', dados: { origem: 'manual', sisgp: { numeroTitulo: '5521' } } }], count: 1, error: null };
    const q = () => {
      const b: any = {
        select: () => b, eq: (c: string, v: string) => { chamadas.push(`${c}=${v}`); return b; },
        limit: (n: number) => { chamadas.push(`limit=${n}`); return b; },
        then: (ok: any, falha: any) => Promise.resolve(resp).then(ok, falha),
      };
      return b;
    };
    const db = { from: () => q() };
    const ids = await buscarIdsPorTitulo(db, '5521');
    expect(ids).toEqual(['l1']);
    expect(chamadas).toEqual(['id=5521', 'limit=50', 'dados->>numeroTitulo=5521', 'limit=50', 'dados->sisgp->>numeroTitulo=5521', 'limit=50']);
  });
});

describe('exportação xlsx', () => {
  it('uma linha por conciliação, com cabeçalho e a observação do direto', () => {
    const rows = montarConciliacoes(TUDO);
    const aba = abaConsulta(rows);
    expect(aba.nome).toBe('Conciliações');
    expect(aba.linhas.length).toBe(rows.length + 1);
    const direta = aba.linhas.find(l => String((l[0] as any)?.v ?? l[0]).startsWith('criado direto'));
    expect(direta).toBeDefined();
    expect(String((direta![direta!.length - 1] as any))).toBe(TEXTO_DIRETO);
  });
});

describe('motivo SISGP: saída já conciliada sem vínculo a outro lançamento', () => {
  it('mostra o id e a descrição da linha, em vez de "—"', async () => {
    const { buscarSaidaPagamento } = await import('@/lib/ixc-sincronizacao');
    const linha = { id: 'e2', updated_at: '2026-09-14T10:00:00Z', dados: extrato('e2', { valor: 45, item: 'TARIFA BANCARIA - Tarifas', historicoBanco: 'TARIFA BANCARIA' }) };
    const busca = buscarSaidaPagamento([linha as any], { empresa: 'OLIVEIRA', conta: CONTA, pagamento: '2026-09-14', valores: [45] });
    expect(busca.tipo).toBe('conciliada');
    expect(busca.tipo === 'conciliada' && busca.com).toBe('e2 — TARIFA BANCARIA - Tarifas');
  });
  it('com vínculo gravado, continua usando o vínculo', async () => {
    const { buscarSaidaPagamento } = await import('@/lib/ixc-sincronizacao');
    // Valor mantido na linha (o casamento usa dados.valor): com vínculo gravado, o motivo mostra o vínculo.
    const linha = { id: 'e1', updated_at: '2026-09-14T10:00:00Z', dados: extrato('e1', { valor: 100, conciliadoCom: 'l1' }) };
    const busca = buscarSaidaPagamento([linha as any], { empresa: 'OLIVEIRA', conta: CONTA, pagamento: '2026-09-14', valores: [100] });
    expect(busca.tipo === 'conciliada' && busca.com).toBe('l1');
  });
});
