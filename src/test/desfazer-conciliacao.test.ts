import { describe, expect, it, vi } from 'vitest';

// Servidor do "Desfazer conciliação": mesmo padrão de conciliacao-conta-servidor.test.ts (createServerFn simulado).
vi.mock('@tanstack/react-start', () => {
  const cadeia = () => { const c: any = { validar: (d: any) => d }; c.middleware = () => c; c.inputValidator = (v: any) => { c.validar = v; return c; }; c.handler = (h: any) => Object.assign((a: any) => h({ ...a, data: c.validar(a.data) }), { handler: h }); return c; };
  return { createServerFn: cadeia, useServerFn: (fn: any) => fn };
});
vi.mock('@/integrations/supabase/auth-middleware', () => ({ requireSupabaseAuth: {} }));

import { confirmarDesfazerConciliacao, previaDesfazerConciliacao } from '@/lib/desfazer-conciliacao.functions';
import {
  confirmacaoDesfazerConciliacao, desfazerConciliacao, MSG_DESFAZER_AUTOMATICA, MSG_DESFAZER_LOTE, MSG_LINHA_EXTRATO_LIGADA, MSG_SOMENTE_ADMIN_DESFAZER,
  noLadoInterno, planejarConciliacao, temConciliacaoParaDesfazer,
} from '@/lib/conciliacao-regras';
import { desfazerPagamento } from '@/lib/pagamento';

vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({}), rpc: async () => ({ data: null }) } }));

// ---------- Banco falso (movimentos, bancos, atividades) com versão e releitura ----------
type Linha = { id: string; dados: any; updated_at: string };
function bancoFalso(movimentos: Record<string, any>, opcoes: { admin?: boolean; contas?: any[] } = {}) {
  const tabelas: Record<string, Map<string, Linha>> = {
    movimentos: new Map(Object.entries(movimentos).map(([id, dados]) => [id, { id, dados: structuredClone(dados), updated_at: 'v1' }])),
    bancos: new Map((opcoes.contas ?? []).map(c => [String(c.id), { id: String(c.id), dados: c, updated_at: 'v1' }])),
    atividades: new Map(),
  };
  const valorDe = (r: Linha, col: string) => (col.startsWith('dados->>') ? r.dados?.[col.slice(8)] : (r as any)[col]);
  const construir = (tabela: string) => {
    const filtros: ((r: Linha) => boolean)[] = [];
    let acao: 'leitura' | 'update' | 'delete' | 'insert' = 'leitura';
    let payload: any; let unico = false; let retorna = false;
    const linhas = () => [...tabelas[tabela].values()].filter(r => filtros.every(f => f(r)));
    const q: any = {
      select: () => { retorna = true; return q; },
      eq: (col: string, v: unknown) => { filtros.push(r => String(valorDe(r, col) ?? '') === String(v)); return q; },
      in: (col: string, vs: unknown[]) => { filtros.push(r => vs.map(String).includes(String(valorDe(r, col)))); return q; },
      maybeSingle: () => { unico = true; return q; },
      update: (p: any) => { acao = 'update'; payload = p; return q; },
      delete: () => { acao = 'delete'; return q; },
      insert: (p: any) => { acao = 'insert'; payload = p; return q; },
      then: (ok: any, err: any) => {
        let out: any;
        if (acao === 'insert') { tabelas[tabela].set(String(payload.id), { id: String(payload.id), dados: payload.dados, updated_at: 'v1' }); out = { data: null, error: null }; }
        else if (acao === 'update') {
          const alvo = linhas();
          for (const r of alvo) { r.dados = structuredClone(payload.dados); r.updated_at = payload.updated_at; }
          out = { data: retorna ? alvo.map(r => ({ id: r.id })) : null, error: null };
        } else if (acao === 'delete') {
          const alvo = linhas();
          for (const r of alvo) tabelas[tabela].delete(r.id);
          out = { data: retorna ? alvo.map(r => ({ id: r.id })) : null, error: null };
        } else {
          const dados = linhas().map(r => ({ id: r.id, dados: structuredClone(r.dados), updated_at: r.updated_at }));
          out = { data: unico ? dados[0] ?? null : dados, error: null };
        }
        return Promise.resolve(out).then(ok, err);
      },
    };
    return q;
  };
  const db: any = {
    rpc: async (nome: string) => ({ data: nome === 'has_role' ? !!opcoes.admin : false, error: null }),
    from: (tabela: string) => construir(tabela),
    auth: { getUser: async () => ({ data: { user: { user_metadata: { nome: 'Admin Teste' }, email: 'admin@exemplo.invalid' } }, error: null }) },
  };
  const estado = (id: string) => tabelas.movimentos.get(id)?.dados;
  return { db, tabelas, estado, dados: () => Object.fromEntries([...tabelas.movimentos.values()].map(r => [r.id, r.dados])) };
}

const CONTA_MAE = 'MÃE DO RIO / 101-5';
const CONTA_TAI = 'TAILÂNDIA / 24703-0';
const CONTA_FORA = 'CAIXA FORA / 0';
const CONTAS = [
  { id: 1, nome: CONTA_MAE, empresaNome: 'IBL NET', tipo: 'banco', entraConciliacao: true },
  { id: 2, nome: CONTA_TAI, empresaNome: 'IBL NET', tipo: 'banco', entraConciliacao: true },
  { id: 3, nome: CONTA_FORA, empresaNome: 'IBL NET', tipo: 'banco', entraConciliacao: false },
];
const base = (c: Record<string, any>): any => ({ origem: 'manual', status: 'pendente', classificacao: 'OUTRAS DESPESAS OPERACIONAIS', planoContas: 'Serviços', item: 'Lançamento', banco: CONTA_TAI, empresaNome: 'IBL NET', valor: 100, dataLancamento: '2026-10-05', dataVencimento: '2026-10-05', dataPagamento: '2026-10-05', formaPagamento: 'Boleto', ...c });
const extratoBase = (c: Record<string, any>): any => ({ origem: 'extrato', status: 'pendente', formaPagamento: 'SAÍDA', classificacao: '', planoContas: '', item: 'PAGTO', banco: CONTA_TAI, empresaNome: 'IBL NET', valor: 0, dataLancamento: '2026-10-05', dataPagamento: '2026-10-05', ...c });
const admin = { admin: true, contas: CONTAS };

describe('desfazerConciliacao (lib pura)', () => {
  it('1:1: lançamento e linha do extrato voltam a pendente, valor original e sem marcas; a data de pagamento fica', () => {
    const i = base({ id: 'i1', status: 'conciliado', conciliadoCom: 'e1', conciliadoPor: 'Analista', conciliadoEm: '2026-10-06T10:00:00Z', valor: 98, valorOriginal: 100 });
    const e = extratoBase({ id: 'e1', status: 'conciliado', conciliadoCom: 'e1', vinculadoA: 'i1', valor: 0, valorOriginal: 98, mescladoEm: '2026-10-06T10:00:00Z' });
    const p = desfazerConciliacao(i, [e]);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.alteracoes.map(a => a.id)).toEqual(['i1', 'e1']);
    expect(p.alteracoes[0].campos).toMatchObject({ status: 'pendente', valor: 100, valorOriginal: undefined, conciliadoCom: undefined, conciliadoPor: undefined, conciliadoEm: undefined });
    expect(p.alteracoes[1].campos).toMatchObject({ status: 'pendente', valor: 98, vinculadoA: undefined, mescladoEm: undefined, conciliadoCom: undefined });
    expect(p.remover).toEqual([]);
    expect(p.lista).toBe('lançamento «Lançamento»; linha do extrato «PAGTO»');
    expect(confirmacaoDesfazerConciliacao(p.lista)).toBe('Desfazer a conciliação? Voltam a pendente: lançamento «Lançamento»; linha do extrato «PAGTO».');
    // a data de pagamento não entra nas alterações
    expect(p.alteracoes[0].campos).not.toHaveProperty('dataPagamento');
  });

  it('lote (CONC-…): a partir de um lançamento, volta o grupo inteiro e não toca outro CONC-', () => {
    const l1 = base({ id: 'L1', status: 'conciliado', conciliadoCom: 'CONC-1', valor: 60, valorOriginal: 60 });
    const l2 = base({ id: 'L2', status: 'conciliado', conciliadoCom: 'CONC-1', valor: 40 });
    const e1 = extratoBase({ id: 'E1', status: 'conciliado', conciliadoCom: 'CONC-1', vinculadoA: 'L1', valor: 0, valorOriginal: 100 });
    const outro = base({ id: 'L9', status: 'conciliado', conciliadoCom: 'CONC-2' });
    const p = desfazerConciliacao(l2, [l1, l2, e1, outro]);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    // o próprio lançamento-âncora (L2) também volta; o outro grupo (L9, CONC-2) fica de fora
    expect(p.alteracoes.map(a => a.id).sort()).toEqual(['E1', 'L1', 'L2']);
    expect(p.alteracoes.find(a => a.id === 'E1')!.campos).toMatchObject({ status: 'pendente', valor: 100 });
    expect(p.alteracoes.find(a => a.id === 'L1')!.campos).toMatchObject({ status: 'pendente', valor: 60 });
  });

  it('com ajuste AJ-…: o ajuste sai (remover), não volta a pendente', () => {
    const l1 = base({ id: 'L1', status: 'conciliado', conciliadoCom: 'CONC-3', valor: 98, valorOriginal: 100 });
    const aj = base({ id: 'AJ-9', status: 'conciliado', conciliadoCom: 'CONC-3', valor: 2, item: 'Ajuste de conciliação (Tarifa) · PAGTO', classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Tarifas Bancárias' });
    const e1 = extratoBase({ id: 'E1', status: 'conciliado', conciliadoCom: 'CONC-3', vinculadoA: 'L1', valor: 0, valorOriginal: 100 });
    for (const ancora of [l1, aj]) {
      const p = desfazerConciliacao(ancora, [l1, aj, e1]);
      expect(p.ok).toBe(true);
      if (!p.ok) return;
      expect(p.remover.map(r => r.id)).toEqual(['AJ-9']);
      expect(p.alteracoes.map(a => a.id).sort()).toEqual(['E1', 'L1']);
      expect(p.alteracoes.find(a => a.id === 'L1')!.campos).toMatchObject({ status: 'pendente', valor: 100 });
      expect(p.lista).toContain('ajuste «Ajuste de conciliação (Tarifa) · PAGTO» (será removido)');
    }
  });

  it('troca de conta: volta o banco de contaAnterior e limpa contaAnterior', () => {
    const i = base({ id: 'i2', status: 'conciliado', conciliadoCom: 'e2', banco: CONTA_TAI, contaAnterior: CONTA_MAE, valor: 100 });
    const e = extratoBase({ id: 'e2', status: 'conciliado', conciliadoCom: 'e2', vinculadoA: 'i2', valor: 0, valorOriginal: 100 });
    const p = desfazerConciliacao(i, [e]);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.alteracoes[0].campos).toMatchObject({ banco: CONTA_MAE, contaAnterior: undefined, status: 'pendente' });
  });

  it('recusa: conciliação automática, linha do extrato como ponto de partida, lote do servidor, não conciliado', () => {
    const auto = base({ id: 'a1', status: 'conciliado', conciliadoCom: `AUTO-${CONTA_TAI.replace(/\s+/g, '')}-a1` });
    expect(desfazerConciliacao(auto, [])).toEqual({ ok: false, motivo: MSG_DESFAZER_AUTOMATICA });
    expect(MSG_DESFAZER_AUTOMATICA).toBe('Conciliação automática: ajuste a data de pagamento');
    expect(desfazerConciliacao(base({ id: 'l', status: 'conciliado', conciliadoCom: 'LOTE-1700000000000' }), [])).toEqual({ ok: false, motivo: MSG_DESFAZER_LOTE });
    expect(desfazerConciliacao(extratoBase({ id: 'e', status: 'conciliado', conciliadoCom: 'CONC-1' }), []).ok).toBe(false);
    expect(desfazerConciliacao(base({ id: 'p' }), []).ok).toBe(false);
  });

  it('depois de desfazer: pendente com data de pagamento de novo no lado interno, "Desfazer pagamento" e nova conciliação funcionam', () => {
    // 1:1 com valores iguais (sem diferença): depois de desfazer, a nova conciliação não pede motivo.
    const i = base({ id: 'i1', status: 'conciliado', conciliadoCom: 'e1', conciliadoPor: 'Analista', valor: 100 });
    const e = extratoBase({ id: 'e1', status: 'conciliado', conciliadoCom: 'e1', vinculadoA: 'i1', valor: 0, valorOriginal: 100 });
    const p = desfazerConciliacao(i, [e]);
    if (!p.ok) throw new Error('plano deveria existir');
    const aplicado = (x: any, campos: any): any => Object.fromEntries(Object.entries({ ...x, ...campos }).filter(([, v]) => v !== undefined));
    const iDepois = aplicado(i, p.alteracoes[0].campos);
    const eDepois = aplicado(e, p.alteracoes[1].campos);
    expect(noLadoInterno(iDepois)).toBe(true);
    expect(desfazerPagamento(iDepois, [], 'Admin Teste').ok).toBe(true);
    const nova = planejarConciliacao({ banco: [eDepois] as any, internos: [iDepois] as any, isAdmin: true, usuario: { nome: 'Analista' }, agora: new Date('2026-11-05T12:00:00Z') });
    expect(nova.erros).toEqual([]);
    expect(nova.alteracoes.length).toBeGreaterThan(0);
  });

  it('botão: só lançamento conciliado com grupo (não linha do extrato, não pendente)', () => {
    expect(temConciliacaoParaDesfazer(base({ id: 'x', status: 'conciliado', conciliadoCom: 'CONC-1' }) as any)).toBe(true);
    expect(temConciliacaoParaDesfazer(base({ id: 'x', status: 'pendente' }) as any)).toBe(false);
    expect(temConciliacaoParaDesfazer(extratoBase({ id: 'e', status: 'conciliado', conciliadoCom: 'CONC-1' }) as any)).toBe(false);
  });
});

describe('desfazer conciliação no servidor: gravação com versão, conferência e atividade', () => {
  it('1:1: grava lançamento e extrato como pendente, sem tocar a data, e registra quem desfez', async () => {
    const f = bancoFalso({
      i1: base({ id: 'i1', status: 'conciliado', conciliadoCom: 'e1', conciliadoPor: 'Analista', valor: 98, valorOriginal: 100 }),
      e1: extratoBase({ id: 'e1', status: 'conciliado', conciliadoCom: 'e1', vinculadoA: 'i1', valor: 0, valorOriginal: 98 }),
    }, admin);
    const r = await confirmarDesfazerConciliacao({ data: { id: 'i1' }, context: { supabase: f.db, userId: 'u-admin' } } as any);
    expect(r.codigo).toBe('e1');
    expect(f.estado('i1')).toMatchObject({ status: 'pendente', valor: 100, dataPagamento: '2026-10-05' });
    expect(f.estado('i1').conciliadoCom).toBeUndefined();
    expect(f.estado('e1')).toMatchObject({ status: 'pendente', valor: 98 });
    expect(f.estado('e1').vinculadoA).toBeUndefined();
    const atividade = [...f.tabelas.atividades.values()][0].dados;
    expect(atividade).toMatchObject({ tipo: 'ajuste', status: 'Desfeita', codigo: 'e1', usuario: 'Admin Teste', usuarioId: 'u-admin' });
    expect(atividade.descricao).toContain('Conciliação e1 desfeita por Admin Teste');
  });

  it('lote CONC-…: desfaz o grupo e deixa o outro grupo como estava', async () => {
    const f = bancoFalso({
      L1: base({ id: 'L1', status: 'conciliado', conciliadoCom: 'CONC-1', valor: 60, valorOriginal: 60 }),
      L2: base({ id: 'L2', status: 'conciliado', conciliadoCom: 'CONC-1', valor: 40 }),
      E1: extratoBase({ id: 'E1', status: 'conciliado', conciliadoCom: 'CONC-1', vinculadoA: 'L1', valor: 0, valorOriginal: 100 }),
      L9: base({ id: 'L9', status: 'conciliado', conciliadoCom: 'CONC-2', valor: 10 }),
    }, admin);
    await confirmarDesfazerConciliacao({ data: { id: 'L2' }, context: { supabase: f.db, userId: 'u-admin' } } as any);
    expect(f.estado('L1')).toMatchObject({ status: 'pendente', valor: 60 });
    expect(f.estado('L2')).toMatchObject({ status: 'pendente' });
    expect(f.estado('E1')).toMatchObject({ status: 'pendente', valor: 100 });
    expect(f.estado('L9')).toMatchObject({ status: 'conciliado', conciliadoCom: 'CONC-2' });
  });

  it('com ajuste: o AJ-… sai do cadastro; lançamento e extrato voltam; o plano aparece na prévia', async () => {
    const f = bancoFalso({
      L1: base({ id: 'L1', status: 'conciliado', conciliadoCom: 'CONC-3', valor: 98, valorOriginal: 100 }),
      'AJ-9': base({ id: 'AJ-9', status: 'conciliado', conciliadoCom: 'CONC-3', valor: 2, item: 'Ajuste de conciliação (Tarifa) · PAGTO', classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Tarifas Bancárias' }),
      E1: extratoBase({ id: 'E1', status: 'conciliado', conciliadoCom: 'CONC-3', vinculadoA: 'L1', valor: 0, valorOriginal: 100 }),
    }, admin);
    const previa = await previaDesfazerConciliacao({ data: { id: 'L1' }, context: { supabase: f.db, userId: 'u-admin' } } as any);
    expect(previa.lista).toContain('ajuste «Ajuste de conciliação (Tarifa) · PAGTO» (será removido)');
    expect(f.estado('L1').status).toBe('conciliado'); // a prévia não grava
    const r = await confirmarDesfazerConciliacao({ data: { id: 'AJ-9' }, context: { supabase: f.db, userId: 'u-admin' } } as any);
    expect(r.removidos).toEqual(['AJ-9']);
    expect(f.tabelas.movimentos.has('AJ-9')).toBe(false);
    expect(f.estado('L1')).toMatchObject({ status: 'pendente', valor: 100 });
    expect(f.estado('E1')).toMatchObject({ status: 'pendente', valor: 100 });
  });

  it('troca de conta: restaura o banco anterior e limpa contaAnterior na gravação', async () => {
    const f = bancoFalso({
      i2: base({ id: 'i2', status: 'conciliado', conciliadoCom: 'e2', banco: CONTA_TAI, contaAnterior: CONTA_MAE, valor: 100 }),
      e2: extratoBase({ id: 'e2', status: 'conciliado', conciliadoCom: 'e2', vinculadoA: 'i2', banco: CONTA_TAI, valor: 0, valorOriginal: 100 }),
    }, admin);
    await confirmarDesfazerConciliacao({ data: { id: 'i2' }, context: { supabase: f.db, userId: 'u-admin' } } as any);
    expect(f.estado('i2')).toMatchObject({ banco: CONTA_MAE, status: 'pendente' });
    expect(f.estado('i2').contaAnterior).toBeUndefined();
  });

  it('automática: recusa com a mensagem e não grava nada (prévia e confirmação)', async () => {
    const f = bancoFalso({ a1: base({ id: 'a1', status: 'conciliado', conciliadoCom: 'AUTO-TAILANDIA-a1', banco: CONTA_TAI }) }, admin);
    const antes = JSON.stringify(f.dados());
    await expect(previaDesfazerConciliacao({ data: { id: 'a1' }, context: { supabase: f.db, userId: 'u-admin' } } as any)).rejects.toThrow(MSG_DESFAZER_AUTOMATICA);
    await expect(confirmarDesfazerConciliacao({ data: { id: 'a1' }, context: { supabase: f.db, userId: 'u-admin' } } as any)).rejects.toThrow(MSG_DESFAZER_AUTOMATICA);
    expect(JSON.stringify(f.dados())).toBe(antes);
  });

  it('conta que sai da conciliação ao voltar: recusa e não grava (a regra automática conciliaria de novo)', async () => {
    const f = bancoFalso({
      i4: base({ id: 'i4', status: 'conciliado', conciliadoCom: 'e4', banco: CONTA_TAI, contaAnterior: CONTA_FORA, valor: 100 }),
      e4: extratoBase({ id: 'e4', status: 'conciliado', conciliadoCom: 'e4', vinculadoA: 'i4', valor: 0, valorOriginal: 100 }),
    }, admin);
    const antes = JSON.stringify(f.dados());
    await expect(confirmarDesfazerConciliacao({ data: { id: 'i4' }, context: { supabase: f.db, userId: 'u-admin' } } as any)).rejects.toThrow(/voltaria a ficar conciliado/);
    expect(JSON.stringify(f.dados())).toBe(antes);
  });

  it('não administrador: a prévia e a gravação são recusadas com a mensagem, sem nenhuma escrita', async () => {
    const f = bancoFalso({
      i1: base({ id: 'i1', status: 'conciliado', conciliadoCom: 'e1', valor: 98, valorOriginal: 100 }),
      e1: extratoBase({ id: 'e1', status: 'conciliado', conciliadoCom: 'e1', vinculadoA: 'i1', valor: 0, valorOriginal: 98 }),
    }, { admin: false, contas: CONTAS });
    const antes = JSON.stringify(f.dados());
    await expect(previaDesfazerConciliacao({ data: { id: 'i1' }, context: { supabase: f.db, userId: 'u-comum' } } as any)).rejects.toThrow('Somente o administrador pode desfazer conciliação.');
    await expect(confirmarDesfazerConciliacao({ data: { id: 'i1' }, context: { supabase: f.db, userId: 'u-comum' } } as any)).rejects.toThrow(MSG_SOMENTE_ADMIN_DESFAZER);
    expect(JSON.stringify(f.dados())).toBe(antes);
    expect(f.tabelas.atividades.size).toBe(0);
  });

  it('lançamento que não está conciliado: recusa sem gravar', async () => {
    const f = bancoFalso({ p1: base({ id: 'p1' }) }, admin);
    await expect(confirmarDesfazerConciliacao({ data: { id: 'p1' }, context: { supabase: f.db, userId: 'u-admin' } } as any)).rejects.toThrow('Este lançamento não está conciliado.');
  });
});

// ---------- Linha do extrato conciliada direto ("Criar lançamento e conciliar" ou o lote do extrato) ----------
// Sem vinculadoA e sem conciliadoCom: não há lançamento ligado. Desfazer volta a pendente, mantendo plano e valor.
const direta = (c: Record<string, any> = {}): any => extratoBase({
  id: 'd1', status: 'conciliado', classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Tarifas Bancárias', item: 'PAGTO TARIFA', valor: 25,
  dataPagamento: '2026-10-05', conciliadoPor: 'Analista', conciliadoEm: '2026-10-06T10:00:00Z', conciliacaoManual: true, mescladoEm: '2026-10-06T10:00:00Z',
  lote: 'LOTE-1700000000000', ...c,
});

describe('linha do extrato conciliada direto: desfazer volta a pendente', () => {
  it('lib: volta a pendente, limpa só as marcas da conciliação e mantém plano, valor, data e o lote da importação', () => {
    const p = desfazerConciliacao(direta(), []);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.codigo).toBe('EXTRATO-d1');
    expect(p.remover).toEqual([]);
    expect(p.alteracoes).toHaveLength(1);
    expect(p.alteracoes[0]).toMatchObject({ id: 'd1', tipo: 'extrato' });
    // Só estes campos mudam; o resto (plano, valor, data de pagamento, lote de importação) fica como está.
    expect(Object.keys(p.alteracoes[0].campos).sort()).toEqual(['conciliacaoManual', 'conciliadoCom', 'conciliadoEm', 'conciliadoPor', 'mescladoEm', 'status'].sort());
    expect(p.alteracoes[0].campos).toMatchObject({ status: 'pendente', conciliadoCom: undefined, conciliadoPor: undefined, conciliadoEm: undefined, mescladoEm: undefined });
    expect(p.lista).toBe('linha do extrato «PAGTO TARIFA»');
    expect(confirmacaoDesfazerConciliacao(p.lista)).toBe('Desfazer a conciliação? Voltam a pendente: linha do extrato «PAGTO TARIFA».');
  });

  it('lib: com valorOriginal, o valor volta ao original', () => {
    const p = desfazerConciliacao(direta({ valor: 0, valorOriginal: 25 }), []);
    if (!p.ok) throw new Error('plano deveria existir');
    expect(p.alteracoes[0].campos).toMatchObject({ status: 'pendente', valor: 25, valorOriginal: undefined });
  });

  it('botão: aparece para a direta; some para linha com vínculo, com grupo ou automática', () => {
    expect(temConciliacaoParaDesfazer(direta())).toBe(true);
    expect(temConciliacaoParaDesfazer(direta({ vinculadoA: 'L1' }))).toBe(false);
    expect(temConciliacaoParaDesfazer(direta({ conciliadoCom: 'CONC-1' }))).toBe(false);
    expect(temConciliacaoParaDesfazer(direta({ conciliadoCom: 'AUTO-TAILANDIA-d1' }))).toBe(false);
    expect(temConciliacaoParaDesfazer(direta({ status: 'pendente' }))).toBe(false);
  });

  it('linha com vínculo (vinculadoA ou conciliadoCom) continua só pelo lançamento ligado', () => {
    expect(desfazerConciliacao(direta({ vinculadoA: 'L1' }), [])).toEqual({ ok: false, motivo: MSG_LINHA_EXTRATO_LIGADA });
    expect(desfazerConciliacao(direta({ conciliadoCom: 'CONC-1' }), [])).toEqual({ ok: false, motivo: MSG_LINHA_EXTRATO_LIGADA });
    expect(MSG_LINHA_EXTRATO_LIGADA).toBe('Linha do extrato: desfaça a conciliação pelo lançamento ligado a ela.');
  });

  it('AUTO-… e LOTE-… seguem fora, com as mesmas mensagens', () => {
    expect(desfazerConciliacao(direta({ conciliadoCom: 'AUTO-TAILANDIA-d1' }), [])).toEqual({ ok: false, motivo: MSG_LINHA_EXTRATO_LIGADA });
    expect(desfazerConciliacao(direta({ conciliadoCom: 'LOTE-1700000000000' }), [])).toEqual({ ok: false, motivo: MSG_LINHA_EXTRATO_LIGADA });
    expect(desfazerConciliacao(direta({ status: 'pendente' }), [])).toEqual({ ok: false, motivo: 'Este lançamento não está conciliado.' });
  });

  it('servidor: grava pendente sem as marcas, mantém plano/valor/data/lote e registra quem desfez e quando', async () => {
    const f = bancoFalso({ d1: direta() }, admin);
    const r = await confirmarDesfazerConciliacao({ data: { id: 'd1' }, context: { supabase: f.db, userId: 'u-admin' } } as any);
    expect(r.codigo).toBe('EXTRATO-d1');
    expect(r.alterados.map(a => a.id)).toEqual(['d1']);
    const d = f.estado('d1');
    expect(d).toMatchObject({ status: 'pendente', classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Tarifas Bancárias', valor: 25, dataPagamento: '2026-10-05', lote: 'LOTE-1700000000000' });
    for (const k of ['conciliadoCom', 'conciliadoPor', 'conciliadoEm', 'mescladoEm', 'conciliacaoManual']) expect(d[k]).toBeUndefined();
    const atividade = [...f.tabelas.atividades.values()][0].dados;
    expect(atividade).toMatchObject({ tipo: 'ajuste', status: 'Desfeita', codigo: 'EXTRATO-d1', usuario: 'Admin Teste', usuarioId: 'u-admin', voltaramPendentes: ['d1'] });
    expect(atividade.quando).toBeTruthy();
    expect(atividade.descricao).toContain('desfeita por Admin Teste');
    expect(atividade.descricao).toContain('linha do extrato «PAGTO TARIFA»');
  });

  it('servidor: com valorOriginal, grava o valor original', async () => {
    const f = bancoFalso({ d1: direta({ valor: 0, valorOriginal: 25 }) }, admin);
    await confirmarDesfazerConciliacao({ data: { id: 'd1' }, context: { supabase: f.db, userId: 'u-admin' } } as any);
    expect(f.estado('d1')).toMatchObject({ status: 'pendente', valor: 25 });
    expect(f.estado('d1').valorOriginal).toBeUndefined();
  });

  it('servidor: linha com lançamento apontando para ela (conciliadoCom = id) não é direta: recusa sem gravar', async () => {
    const f = bancoFalso({
      d1: direta(),
      L1: base({ id: 'L1', status: 'conciliado', conciliadoCom: 'd1' }),
    }, admin);
    const antes = JSON.stringify(f.dados());
    await expect(confirmarDesfazerConciliacao({ data: { id: 'd1' }, context: { supabase: f.db, userId: 'u-admin' } } as any)).rejects.toThrow('Esta linha tem lançamento ligado a ela');
    expect(JSON.stringify(f.dados())).toBe(antes);
    expect(f.tabelas.atividades.size).toBe(0);
  });

  it('servidor: conta fora da conciliação: recusa (a regra automática conciliaria de novo) e não grava', async () => {
    const f = bancoFalso({ d1: direta({ banco: CONTA_FORA }) }, admin);
    const antes = JSON.stringify(f.dados());
    await expect(confirmarDesfazerConciliacao({ data: { id: 'd1' }, context: { supabase: f.db, userId: 'u-admin' } } as any)).rejects.toThrow(/voltaria a ficar conciliado/);
    expect(JSON.stringify(f.dados())).toBe(antes);
  });

  it('servidor: não administrador é recusado sem nenhuma escrita', async () => {
    const f = bancoFalso({ d1: direta() }, { admin: false, contas: CONTAS });
    const antes = JSON.stringify(f.dados());
    await expect(previaDesfazerConciliacao({ data: { id: 'd1' }, context: { supabase: f.db, userId: 'u-comum' } } as any)).rejects.toThrow(MSG_SOMENTE_ADMIN_DESFAZER);
    await expect(confirmarDesfazerConciliacao({ data: { id: 'd1' }, context: { supabase: f.db, userId: 'u-comum' } } as any)).rejects.toThrow(MSG_SOMENTE_ADMIN_DESFAZER);
    expect(JSON.stringify(f.dados())).toBe(antes);
    expect(f.tabelas.atividades.size).toBe(0);
  });

  it('servidor: linha com vínculo é recusada pela regra, sem gravar', async () => {
    const f = bancoFalso({ d1: direta({ vinculadoA: 'L1' }) }, admin);
    const antes = JSON.stringify(f.dados());
    await expect(confirmarDesfazerConciliacao({ data: { id: 'd1' }, context: { supabase: f.db, userId: 'u-admin' } } as any)).rejects.toThrow(MSG_LINHA_EXTRATO_LIGADA);
    expect(JSON.stringify(f.dados())).toBe(antes);
  });
});
