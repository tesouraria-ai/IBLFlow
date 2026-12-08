import { describe, expect, it, vi } from 'vitest';

const sb = vi.hoisted(() => ({ updates: [] as { id: string; dados: any }[] }));
vi.mock('@/integrations/supabase/client', () => {
  const q: any = {
    select: () => q, eq: (_c: string, v: any) => { if (q._upd) { sb.updates.push({ id: String(v), dados: q._upd }); q._upd = null; } return q; },
    update: (d: any) => { q._upd = d.dados; return q; }, insert: () => q, order: () => q, range: () => q,
    then: (r: any) => Promise.resolve({ data: [], error: null }).then(r),
  };
  return { supabase: { from: () => q, auth: { getUser: async () => ({ data: { user: null } }) }, rpc: async () => ({ data: null }) } };
});
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }) }));

import {
  bloqueioDeData, criarDoExtrato, desfazerPorNovaData, MSG_SEM_DATA, noLadoInterno, planejarConciliacao, previaCriacao, faltamPlanos, totaisSelecao,
} from '@/lib/conciliacao-regras';
import { paresSugeridos } from '@/lib/conciliacao-extrato';
import { checarLimite, parearLote } from '@/lib/conciliacao-limite';
import { resumoPorTipo, SEM_TIPO, TIPOS_PADRAO } from '@/lib/tipos-receita';
import { executadoDoMes } from '@/lib/orcamento';

// Dados sintéticos.
const int = (id: string, c: Record<string, any> = {}): any => ({ id, origem: 'manual', status: 'pendente', classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Serviços', item: `Lançamento ${id}`, banco: 'BB 1234', empresaNome: 'M2', valor: 100, dataLancamento: '2026-10-01', dataVencimento: '2026-10-05', ...c });
const ext = (id: string, c: Record<string, any> = {}): any => ({ id, origem: 'extrato', status: 'pendente', formaPagamento: 'SAÍDA', classificacao: '', planoContas: '', item: `PAGTO ${id}`, banco: 'BB 1234', empresaNome: 'M2', valor: 100, dataLancamento: '2026-10-05', dataPagamento: '2026-10-05', ...c });
const usuario = { nome: 'Analista' };
const agora = new Date('2026-11-05T12:00:00Z');

describe('Conciliação: lado interno e datas', () => {
  it('sem data de pagamento não aparece no lado interno nem pode ser conciliado', () => {
    const aberto = int('a1');
    expect(noLadoInterno(aberto)).toBe(false);
    expect(noLadoInterno(int('a2', { dataPagamento: '2026-10-05' }))).toBe(true);
    expect(noLadoInterno(int('a3', { marcadoPagamento: true }))).toBe(true); // enviado ao banco
    expect(noLadoInterno(int('a4'), new Set(['a4']))).toBe(true); // aprovado
    expect(noLadoInterno(int('a5', { formaPagamento: 'Debito em Conta', dataPagamento: '2026-10-05' }))).toBe(true); // débito em conta, sem envio
    expect(bloqueioDeData([aberto], [ext('e1')])?.mensagem).toBe(MSG_SEM_DATA);
    expect(planejarConciliacao({ banco: [ext('e1')], internos: [aberto], isAdmin: true, usuario, agora }).erros).toContain(MSG_SEM_DATA);
  });

  it('data de pagamento posterior ao extrato bloqueia com o aviso correto', () => {
    const b = bloqueioDeData([int('i1', { dataPagamento: '2026-10-07' })], [ext('e1', { dataPagamento: '2026-10-05' })]);
    expect(b?.mensagem).toBe('Data de pagamento (07/10) é posterior ao movimento bancário (05/10). Ajuste a data de pagamento antes de conciliar.');
    expect(b?.dataExtrato).toBe('2026-10-05');
    expect(bloqueioDeData([int('i1', { dataPagamento: '2026-10-04' })], [ext('e1')])).toBeNull();
  });

  it('alterar a data de pagamento de um conciliado desfaz a conciliação', () => {
    const conciliado = int('i1', { status: 'conciliado', conciliadoCom: 'e1', dataPagamento: '2026-10-05', valor: 98, valorOriginal: 100, conciliadoPor: 'X' });
    const vinculo = ext('e1', { status: 'conciliado', vinculadoA: 'i1', conciliadoCom: 'i1', valor: 0, valorOriginal: 98 });
    const r = desfazerPorNovaData(conciliado, { dataPagamento: '2026-10-08' }, [vinculo])!;
    expect(r.interno).toMatchObject({ status: 'pendente', valor: 100 });
    expect(r.interno.conciliadoCom).toBeUndefined();
    expect(r.outros).toEqual([expect.objectContaining({ id: 'e1', tipo: 'extrato', campos: expect.objectContaining({ status: 'pendente', valor: 98, vinculadoA: undefined }) })]);
    expect(desfazerPorNovaData(conciliado, { dataPagamento: '2026-10-05' }, [vinculo])).toBeNull(); // mesma data
    expect(desfazerPorNovaData(conciliado, { item: 'x' }, [vinculo])).toBeNull();
    expect(desfazerPorNovaData(int('p'), { dataPagamento: '2026-10-08' })).toBeNull(); // não conciliado
  });

  it('no store: a edição da data desfaz a conciliação e devolve o extrato aos pendentes', async () => {
    const { useStore } = await import('@/lib/store');
    const i = int('si1', { status: 'conciliado', conciliadoCom: 'se1', dataPagamento: '2026-10-05' });
    const e = ext('se1', { status: 'conciliado', vinculadoA: 'si1', valor: 0, valorOriginal: 100 });
    useStore.setState({ periodos: { 'pagamento:2026-10': { movimentos: [i, e], carregadoEm: Date.now() } } as any });
    useStore.getState().updateMovimento('si1', { dataPagamento: '2026-10-09' });
    const movs = (useStore.getState().periodos as any)['pagamento:2026-10'].movimentos;
    expect(movs.find((m: any) => m.id === 'si1')).toMatchObject({ status: 'pendente', dataPagamento: '2026-10-09' });
    expect(movs.find((m: any) => m.id === 'se1')).toMatchObject({ status: 'pendente', valor: 100 });
  });
});

describe('Conciliação: seleção, diferença e ajustes', () => {
  it('soma banco e interno gera a diferença certa; diferença ≠ 0 exige motivo', () => {
    const banco = [ext('e1', { valor: 100 }), ext('e2', { valor: 52.5 })];
    const internos = [int('i1', { valor: 100, dataPagamento: '2026-10-05' }), int('i2', { valor: 50, dataPagamento: '2026-10-05' })];
    expect(totaisSelecao(banco, internos)).toEqual({ qtdBanco: 2, totalBanco: -152.5, qtdInterno: 2, totalInterno: -150, diferenca: -2.5 });
    const semMotivo = planejarConciliacao({ banco, internos, isAdmin: true, usuario, agora });
    expect(semMotivo.erros).toContain('Informe o motivo da diferença.');
    expect(semMotivo.alteracoes).toHaveLength(0);
    const zero = planejarConciliacao({ banco: [ext('e1')], internos: [int('i1', { dataPagamento: '2026-10-05' })], isAdmin: false, usuario, agora });
    expect(zero.erros).toEqual([]);
    expect(zero.alteracoes.find(a => a.id === 'i1')!.campos).toMatchObject({ status: 'conciliado', conciliadoPor: 'Analista', conciliadoEm: agora.toISOString() });
  });

  it('ajuste de tarifa cria lançamento separado com o valor da diferença (soma exata)', () => {
    const banco = [ext('e1', { valor: 102.9 })];
    const internos = [int('i1', { valor: 100, dataPagamento: '2026-10-05' })];
    const r = planejarConciliacao({ banco, internos, isAdmin: false, usuario, agora, ajuste: { motivo: 'tarifa', destino: { tipo: 'ajuste', classificacao: 'DESPESAS FINANCEIRAS', plano: 'Tarifas Bancárias' } } });
    expect(r.erros).toEqual([]);
    expect(r.novos).toHaveLength(1);
    expect(r.novos[0]).toMatchObject({ valor: 2.9, classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Tarifas Bancárias', status: 'conciliado', dataPagamento: '2026-10-05', banco: 'BB 1234' });
    expect(r.alteracoes.find(a => a.id === 'i1')!.campos.valor).toBeUndefined(); // lançamento original intacto
    expect(totaisSelecao(banco, [...internos, r.novos[0] as any]).diferenca).toBe(0);
    expect(r.registro).toMatch(/motivo Tarifa/);
    expect(r.registro).toMatch(/Analista/);
    expect(r.registro).toMatch(/antes: .*depois: /);
  });

  it('analista com diferença até R$ 500,00 por lançamento confirma com motivo', () => {
    const internos = [int('i1', { valor: 100, dataPagamento: '2026-10-05' })];
    const ajuste = { motivo: 'juros' as const, destino: { tipo: 'ajuste' as const, classificacao: 'DESPESAS FINANCEIRAS', plano: 'Juros e Multas' } };
    expect(planejarConciliacao({ banco: [ext('e1', { valor: 600 })], internos, isAdmin: false, usuario, agora, ajuste }).erros).toEqual([]); // R$ 500,00 exatos
    expect(planejarConciliacao({ banco: [ext('e1', { valor: 600 })], internos, isAdmin: false, usuario, agora, ajuste: { destino: ajuste.destino } }).erros).toContain('Informe o motivo da diferença.');
  });

  it('diferença acima de R$ 500,00 por lançamento: bloqueada para analista, liberada para admin', () => {
    const banco = [ext('e1', { valor: 700.5 })];
    const internos = [int('i1', { item: 'Fornecedor X', valor: 100, dataPagamento: '2026-10-05' })];
    const ajuste = { motivo: 'valor_a_mais' as const, destino: { tipo: 'lancamento' as const, internoId: 'i1' } };
    const analista = planejarConciliacao({ banco, internos, isAdmin: false, usuario, agora, ajuste });
    expect(analista.erros).toEqual([expect.stringMatching(/^Diferença de R\$\s?600,50 no lançamento Fornecedor X excede o limite de R\$\s?500,00 para analista\. Solicite ao administrador\.$/)]);
    expect(analista.alteracoes).toHaveLength(0);
    expect(planejarConciliacao({ banco, internos, isAdmin: true, usuario, agora, ajuste }).erros).toEqual([]);
  });

  it('lote checa o limite lançamento a lançamento', () => {
    const internos = [int('i1', { item: 'A', valor: 1000, dataPagamento: '2026-10-05' }), int('i2', { item: 'B', valor: 2000, dataPagamento: '2026-10-05' })];
    const ajuste = { motivo: 'desconto' as const, destino: { tipo: 'por_lancamento' as const } };
    // 300 + 300 = 600 no total, mas 300 por lançamento: passa
    const ok = planejarConciliacao({ banco: [ext('e1', { valor: 1300 }), ext('e2', { valor: 2300 })], internos, isAdmin: false, usuario, agora, ajuste });
    expect(ok.erros).toEqual([]);
    expect(ok.porLancamento.map(x => [x.descricao, x.diferenca])).toEqual([['B', -300], ['A', -300]]);
    expect(ok.alteracoes.find(a => a.id === 'i1')!.campos).toMatchObject({ valor: 1300, valorOriginal: 1000 });
    // um lançamento com 600: bloqueia só por ele
    const r = planejarConciliacao({ banco: [ext('e1', { valor: 1600 }), ext('e2', { valor: 2010 })], internos, isAdmin: false, usuario, agora, ajuste });
    expect(r.erros).toHaveLength(1);
    expect(r.erros[0]).toMatch(/no lançamento A excede o limite/);
    // a mesma regra usada pelo lote do servidor
    const { pares } = parearLote([ext('e1', { valor: 1600 }), ext('e2', { valor: 2010 })], internos);
    expect(checarLimite(pares.map(p => ({ descricao: p.internoId, diferenca: p.diferenca })), false)).toEqual([expect.stringMatching(/no lançamento i1 excede/)]);
    expect(checarLimite(pares.map(p => ({ descricao: p.internoId, diferenca: p.diferenca })), true)).toEqual([]);
  });

  it('desfazer ao mudar a data desfaz o lançamento, o extrato e o ajuste gerado', async () => {
    const banco = [ext('e9', { valor: 102.9, item: 'PAGTO BOLETO' })];
    const internos = [int('i9', { item: 'Boleto Y', valor: 100, dataPagamento: '2026-10-05' })];
    const plano = planejarConciliacao({ banco, internos, isAdmin: false, usuario, agora, ajuste: { motivo: 'tarifa', destino: { tipo: 'ajuste', classificacao: 'DESPESAS FINANCEIRAS', plano: 'Tarifas Bancárias' } } });
    const aplicados = [...banco, ...internos].map(m => ({ ...m, ...plano.alteracoes.find(a => a.id === m.id)!.campos }));
    const todos = [...aplicados, ...plano.novos];
    const conciliado = todos.find(m => m.id === 'i9')!;
    const r = desfazerPorNovaData(conciliado, { dataPagamento: '2026-10-08' }, todos)!;
    expect(r.outros.map(o => o.tipo).sort()).toEqual(['ajuste', 'extrato']);
    expect(r.outros.find(o => o.tipo === 'ajuste')!.campos).toMatchObject({ status: 'pendente', conciliadoCom: undefined });
    expect(r.outros.find(o => o.tipo === 'extrato')!.campos).toMatchObject({ status: 'pendente', valor: 102.9 });
    expect(r.aviso).toMatch(/Voltaram a pendente: lançamento «Boleto Y»; .*ajuste «Ajuste de conciliação \(Tarifa\)/);
    expect(r.aviso).toMatch(/linha do extrato «PAGTO BOLETO»/);
    // no store: os três voltam a pendente
    const { useStore } = await import('@/lib/store');
    useStore.setState({ periodos: { 'pagamento:2026-10': { movimentos: todos, carregadoEm: Date.now() } } as any });
    useStore.getState().updateMovimento('i9', { dataPagamento: '2026-10-08' });
    const movs = (useStore.getState().periodos as any)['pagamento:2026-10'].movimentos;
    expect(movs.filter((m: any) => m.status === 'pendente').map((m: any) => m.id).sort()).toEqual(['e9', 'i9', plano.novos[0].id].sort());
  });

  it('valor do extrato prevalece e valorOriginal é preservado', () => {
    const r = planejarConciliacao({ banco: [ext('e1', { valor: 98.5 })], internos: [int('i1', { valor: 100, dataPagamento: '2026-10-05' })], isAdmin: false, usuario, agora,
      ajuste: { motivo: 'desconto', destino: { tipo: 'lancamento', internoId: 'i1' } } });
    expect(r.erros).toEqual([]);
    expect(r.avisos[0]).toMatch(/^Valor do extrato R\$\s?98,50 difere do lançamento R\$\s?100,00 \(diferença R\$\s?-?1,50\)$/);
    expect(r.alteracoes.find(a => a.id === 'i1')!.campos).toMatchObject({ valor: 98.5, valorOriginal: 100, status: 'conciliado', conciliadoCom: 'e1' });
    expect(r.alteracoes.find(a => a.id === 'e1')!.campos).toMatchObject({ vinculadoA: 'i1', valor: 0, valorOriginal: 98.5 });
  });
});

// Catálogo com os planos escolhidos (o catálogo é obrigatório na criação; aqui o teste é das outras regras).
const catalogoDe = (itens: { plano: string; classificacao: string }[]) => itens.filter(i => i.plano).map(i => ({ codigo: '', codigoCategoria: '', nome: i.plano, categoria: i.classificacao }));

describe('Conciliação: criar lançamento a partir do extrato', () => {
  it('linha sem regra pede plano antes de criar; com regra classifica sozinha', () => {
    const seguro = ext('s1', { item: 'MENSALIDADE SEGURO CONTA', valor: 12 });
    const pag = ext('p1', { item: 'TRANSF PAGSEGURO INTERNET', formaPagamento: 'ENTRADA', valor: 80 });
    const semRegra = ext('x1', { item: 'DEBITO AVULSO 991', valor: 30 });
    const itens = previaCriacao([seguro, pag, semRegra]);
    expect(itens.find(i => i.id === 's1')).toMatchObject({ classificacao: 'DESPESAS FINANCEIRAS', plano: 'Tarifas Bancárias', automatico: true });
    expect(itens.find(i => i.id === 'p1')).toMatchObject({ classificacao: 'RECEITAS', plano: 'PagBank', entrada: true });
    expect(faltamPlanos(itens).map(i => i.id)).toEqual(['x1']);
    expect(() => criarDoExtrato([seguro, pag, semRegra], itens, usuario, catalogoDe(itens), agora)).toThrow(/Escolha o plano de 1 linha/);
    const escolhidos = itens.map(i => i.id === 'x1' ? { ...i, classificacao: 'OUTRAS DESPESAS OPERACIONAIS', plano: 'Serviços' } : i);
    const ok = criarDoExtrato([seguro, pag, semRegra], escolhidos, usuario, catalogoDe(escolhidos), agora);
    expect(ok).toHaveLength(3);
    expect(ok.every(a => a.campos.status === 'conciliado' && a.campos.conciliadoPor === 'Analista')).toBe(true);
  });

  it('receita criada do extrato entra no Resumo por tipo (sem regra → "Sem tipo"); tarifa entra no Executado', () => {
    const pix = ext('r1', { item: 'PIX RECEBIDO REM FULANO', formaPagamento: 'ENTRADA', valor: 70 });
    const ted = ext('r2', { item: 'TED RECEBIDA 4455', formaPagamento: 'ENTRADA', valor: 30 });
    const tarifa = ext('t1', { item: 'TARIFA PACOTE SERVICOS', valor: 9.9 });
    const itens = previaCriacao([pix, ted, tarifa]).map(i => (i.id === 'r2' ? { ...i, classificacao: 'RECEITAS', plano: 'Outras Receitas' } : i));
    const criados = criarDoExtrato([pix, ted, tarifa], itens, usuario, catalogoDe(itens), agora);
    const movs = [pix, ted, tarifa].map(m => ({ ...m, ...criados.find(c => c.id === m.id)!.campos }));
    const r = resumoPorTipo(movs, TIPOS_PADRAO, '2026-10', 'caixa');
    expect(r.totais.PIX).toBe(70);
    expect(r.totais[SEM_TIPO]).toBe(30);
    expect(executadoDoMes(movs, '2026-10', 'caixa').get('TARIFAS BANCARIAS')?.valor).toBe(9.9);
  });
});

describe('Conciliação: débito em conta', () => {
  it('débito em conta do mesmo dia casa automaticamente por valor e data', () => {
    const debito = int('d1', { formaPagamento: 'Debito em Conta', classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Tarifas Bancárias', dataPagamento: '2026-10-05', valor: 45.3 });
    const outro = int('d2', { formaPagamento: 'Debito em Conta', dataPagamento: '2026-10-05', valor: 12 });
    const pares = paresSugeridos([debito, outro, ext('e1', { valor: 45.3 }), ext('e2', { valor: 12 }), ext('e3', { valor: 45.3, dataPagamento: '2026-10-06' })]);
    expect(pares.filter(p => p.unico).map(p => [p.extratoId, p.internoId])).toEqual([['e1', 'd1'], ['e2', 'd2']]);
    expect(pares[0].motivo).toMatch(/^Débito em conta/);
  });
});
