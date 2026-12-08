import { describe, expect, it, vi } from 'vitest';

// Possível Ficha Sócio: o analista decide; "Ficha Sócio" paga e concilia na conta da ficha com o crédito na ficha do sócio
// (a rotina do app, com a referência do lançamento: não duplica); "Despesa normal" segue a conta de pagamento do IXC.
vi.mock('@tanstack/react-start', () => {
  const cadeia = () => { const c: any = { validar: (d: any) => d }; c.middleware = () => c; c.inputValidator = (v: any) => { c.validar = v; return c; }; c.handler = (h: any) => Object.assign((a: any) => h({ ...a, data: c.validar(a.data) }), { handler: h }); return c; };
  return { createServerFn: cadeia, useServerFn: (fn: any) => fn };
});
vi.mock('@/integrations/supabase/auth-middleware', () => ({ requireSupabaseAuth: {} }));

import { MOTIVO_FICHA_SOCIO_CONFIRMAR, baseDaDescricao, decisaoFichaDoTitulo, planejarSincronizacao, candidatoFichaSocio, type ContaIxcCadastro, type EntradaPlano, type RegistroApp } from '@/lib/ixc-sincronizacao';
import { salvarDecisaoFicha, TIPO_FICHA_DECISAO, gravarOperacoes } from '@/lib/ixc-sincronizacao.functions';
import { executarSincronizarCreditoFicha } from '@/lib/ficha-credito.functions';

type Linha = Record<string, any>;
const tit = (id: string, p: Partial<Record<string, string>> = {}): Linha => ({ id, filial_id: '1', id_fornecedor: '501', obs: '', documento: `D${id}`, valor: '100.00', valor_pago: '0.00', data_vencimento: '2026-11-10', data_pagamento: '0000-00-00', status: 'A', id_conta: '10', ...p });
const pago = (id: string, p: Partial<Record<string, string>> = {}) => tit(id, { status: 'F', data_pagamento: '2026-11-11', valor_pago: '100.00', ...p });
const BANCOS = [
  { id: 36, nome: 'TAILÂNDIA / 24703-0', empresaNome: 'IBL NET', tipo: 'banco', ativa: true },
  { id: 143, nome: 'Ficha Sócio', empresaNome: 'Todas', tipo: 'banco', ativa: true },
] as any[];
const CONTAS = new Map<string, ContaIxcCadastro>([['1', { nome: 'CAIXA LOJA TAILANDIA', tipo: 'C' }], ['7', { nome: 'BRADESCO CC 24.703-0', tipo: 'B' }]]);
const PLANOS = [{ nome: 'Energia', categoria: 'DESPESAS C/ IMÓVEIS' }, { nome: 'Aluguel', categoria: 'DESPESAS C/ IMÓVEIS' }, { nome: 'Retirada Leonardo', categoria: 'RETIRADAS DOS SÓCIOS' }];
const DEPARA = new Map<string, any>([['10', { classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Aluguel' }], ['55', { classificacao: 'RETIRADAS DOS SÓCIOS', planoContas: 'Retirada Leonardo' }]]);
const FORNECEDORES = new Map([['501', 'Equatorial Energia'], ['601', 'Edgar Oliveira Abreu'], ['602', 'Leonardo Oliveira']]);
const entrada = (titulos: Linha[], p: Partial<EntradaPlano> = {}): EntradaPlano => ({
  acesso: 'ibl', agora: '2026-11-22T10:00:00Z', titulos, titulosCompletos: true, baixas: [], baixasCompletas: true, errosLeitura: [],
  fornecedores: FORNECEDORES, planosIxc: new Map(), empresasApp: ['IBL NET'], planosApp: PLANOS, deParaPlanos: DEPARA, contasIxc: CONTAS, bancosApp: BANCOS,
  existentes: [], candidatosVinculo: [], vinculoConcluido: true, ...p,
});
const dados = (p: { operacoes: { ixcId: string; dados: any }[] }, ixcId: string) => p.operacoes.find(o => o.ixcId === ixcId)!.dados;

describe('Possível Ficha Sócio: detecção', () => {
  it('fornecedor sócio (nome normalizado) ou descrição com a frase de ficha/provisionamento', () => {
    expect(candidatoFichaSocio('EDGAR OLIVEIRA ABREU', 'aluguel')).toBe(true);
    expect(candidatoFichaSocio('Fornecedor X', 'FICHA DA SOC MARÇO')).toBe(true);
    expect(candidatoFichaSocio('Fornecedor X', 'PROVISIONAMENTO FERIAS')).toBe(true);
    expect(candidatoFichaSocio('Fornecedor X', 'APENAS EXECUÇÃO')).toBe(true);
    expect(candidatoFichaSocio('Equatorial Energia', 'conta de luz')).toBe(false);
  });
  it('parcelas da mesma descrição compartilham a base (decisão "aplicar às demais parcelas")', () => {
    expect(baseDaDescricao('Aluguel Galpão PARC 2/5')).toBe(baseDaDescricao('Aluguel Galpão PARC 3/5'));
    expect(baseDaDescricao('Aluguel Galpão 2 5')).toBe('ALUGUEL GALPAO');
    const decisoes = new Map([['b:ALUGUEL GALPAO', { decisao: 'ficha' as const, socio: 'Edgar Oliveira Abreu' }]]);
    expect(decisaoFichaDoTitulo(decisoes, '99', 'Aluguel Galpão PARC 4/5')).toEqual({ decisao: 'ficha', socio: 'Edgar Oliveira Abreu' });
    expect(decisaoFichaDoTitulo(decisoes, '99', 'Outra coisa')).toBeUndefined();
  });
});

describe('Possível Ficha Sócio: pendência e decisão', () => {
  it('aluguel de sócio vira pendência "Possível Ficha Sócio — confirmar", sem gravar nada', () => {
    const p = planejarSincronizacao(entrada([pago('2', { id_fornecedor: '601', obs: 'Aluguel', id_conta: '10', conta_pagamento: '1' })]));
    expect(p.operacoes).toEqual([]);
    expect(p.pendencias).toEqual([expect.objectContaining({ ixcId: '2', motivo: MOTIVO_FICHA_SOCIO_CONFIRMAR })]);
    expect(p.fichaSocio).toEqual({ pendentes: 1, confirmadasFicha: 0, confirmadasNormal: 0, aguardandoPagamento: 0 });
  });
  it('escolha "Ficha Sócio": pago e conciliado na conta da ficha, sem Aprovação, com o sócio do título', () => {
    const p = planejarSincronizacao(entrada([pago('2', { id_fornecedor: '601', obs: 'Aluguel', id_conta: '10', conta_pagamento: '1' })],
      { decisoesFicha: new Map([['t:2', { decisao: 'ficha', socio: 'Edgar Oliveira Abreu' }]]) }));
    expect(p.pendencias).toEqual([]);
    expect(dados(p, '2')).toMatchObject({ banco: 'Ficha Sócio', status: 'conciliado', dataPagamento: '2026-11-11', conciliadoPor: 'IXC', socio: 'Edgar Oliveira Abreu', conciliacaoManual: true });
    expect(dados(p, '2')).not.toHaveProperty('marcadoPagamento');
    expect(p.fichaSocio).toEqual({ pendentes: 0, confirmadasFicha: 1, confirmadasNormal: 0, aguardandoPagamento: 0 });
  });
  it('escolha "Despesa normal": segue a conta de pagamento do IXC (caixa → Dinheiro)', () => {
    const p = planejarSincronizacao(entrada([pago('3', { id_fornecedor: '601', obs: 'Aluguel', id_conta: '10', conta_pagamento: '1' })],
      { decisoesFicha: new Map([['t:3', { decisao: 'normal' }]]) }));
    expect(dados(p, '3')).toMatchObject({ banco: 'Dinheiro', status: 'conciliado' });
    expect(dados(p, '3')).not.toHaveProperty('socio');
    expect(p.fichaSocio).toEqual({ pendentes: 0, confirmadasFicha: 0, confirmadasNormal: 1, aguardandoPagamento: 0 });
  });
  it('decisão de uma parcela vale para as outras parcelas da mesma descrição base', () => {
    const p = planejarSincronizacao(entrada([
      pago('4', { id_fornecedor: '601', obs: 'Aluguel Galpão PARC 2/5', id_conta: '10', conta_pagamento: '1' }),
      pago('5', { id_fornecedor: '601', obs: 'Aluguel Galpão PARC 3/5', id_conta: '10', conta_pagamento: '1' }),
    ], { decisoesFicha: new Map([[`b:${baseDaDescricao('Edgar Oliveira Abreu - Aluguel Galpão PARC 2/5')}`, { decisao: 'ficha', socio: 'Edgar Oliveira Abreu' }]]) }));
    expect(p.operacoes.map(o => [o.ixcId, dados(p, o.ixcId).banco])).toEqual([['4', 'Ficha Sócio'], ['5', 'Ficha Sócio']]);
  });
  it('retirada de sócio (plano RETIRADAS DOS SÓCIOS) não vira pendência: segue normal', () => {
    const p = planejarSincronizacao(entrada([pago('6', { id_fornecedor: '602', obs: 'Pró-labore', id_conta: '55', conta_pagamento: '1' })]));
    expect(p.pendencias).toEqual([]);
    expect(dados(p, '6')).toMatchObject({ classificacao: 'RETIRADAS DOS SÓCIOS', banco: 'Dinheiro' });
    expect(p.fichaSocio.pendentes).toBe(0);
  });
  it('"Ficha Sócio" sem título pago no IXC, ou sem conta da ficha cadastrada: pendência com o motivo, nada gravado', () => {
    const decisao = new Map([['t:7', { decisao: 'ficha' as const, socio: 'Edgar Oliveira Abreu' }]]);
    const semConta = planejarSincronizacao(entrada([pago('7', { id_fornecedor: '601', obs: 'Aluguel', id_conta: '10', conta_pagamento: '1' })], { decisoesFicha: decisao, bancosApp: BANCOS.filter(b => b.id !== 143) }));
    expect(semConta.pendencias[0]!.motivo).toMatch(/sem conta cadastrada/);
  });
  it('decidido como Ficha Sócio com título em aberto: fora das pendências, na lista de aguardando pagamento, nada gravado', () => {
    const p = planejarSincronizacao(entrada([tit('7', { id_fornecedor: '601', obs: 'Aluguel', id_conta: '10' })],
      { decisoesFicha: new Map([['t:7', { decisao: 'ficha', socio: 'Edgar Oliveira Abreu' }]]) }));
    expect(p.operacoes).toEqual([]);
    expect(p.pendencias).toEqual([]);
    expect(p.fichaAguardandoPagamento).toEqual([expect.objectContaining({ ixcId: '7', socio: 'Edgar Oliveira Abreu', valor: 100, vencimento: '2026-11-10' })]);
    expect(p.fichaSocio).toEqual({ pendentes: 0, confirmadasFicha: 0, confirmadasNormal: 0, aguardandoPagamento: 1 });
  });
  it('a mesma decisão, com o título pago depois (outra simulação): grava na ficha, com o crédito, e sai da lista de aguardando', async () => {
    const decisoes = new Map([['t:7', { decisao: 'ficha' as const, socio: 'Edgar Oliveira Abreu' }]]);
    const antes = planejarSincronizacao(entrada([tit('7', { id_fornecedor: '601', obs: 'Aluguel', id_conta: '10' })], { decisoesFicha: decisoes }));
    expect(antes.fichaAguardandoPagamento).toHaveLength(1);
    const depois = planejarSincronizacao(entrada([pago('7', { id_fornecedor: '601', obs: 'Aluguel', id_conta: '10', conta_pagamento: '1' })], { decisoesFicha: decisoes }));
    expect(depois.fichaAguardandoPagamento).toEqual([]);
    expect(dados(depois, '7')).toMatchObject({ banco: 'Ficha Sócio', socio: 'Edgar Oliveira Abreu', status: 'conciliado' });
    const { admin, creditos } = ficheiros();
    const movimentos = new Map<string, Linha>([[depois.operacoes[0]!.id, { id: depois.operacoes[0]!.id, dados: depois.operacoes[0]!.dados }]]);
    const ctx = { supabase: { rpc: async () => ({ data: true, error: null }), from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: movimentos.get(depois.operacoes[0]!.id) ?? null, error: null }) }) }) }) }, userId: 'u1' } as any;
    expect((await executarSincronizarCreditoFicha(ctx, { id: depois.operacoes[0]!.id }, admin)).acao).toBe('criar');
    expect(creditos).toHaveLength(1);
  });
  it('parcela em aberto com a decisão das demais parcelas (aplicar às parcelas): também aguarda, sem pendência', () => {
    const p = planejarSincronizacao(entrada([tit('8', { id_fornecedor: '601', obs: 'Aluguel Galpão PARC 3/5', id_conta: '10' })],
      { decisoesFicha: new Map([[`b:${baseDaDescricao('Edgar Oliveira Abreu - Aluguel Galpão PARC 2/5')}`, { decisao: 'ficha' as const, socio: 'Edgar Oliveira Abreu' }]]) }));
    expect(p.pendencias).toEqual([]);
    expect(p.fichaAguardandoPagamento.map(i => i.ixcId)).toEqual(['8']);
  });
  it('decisão gravada: só admin escolhe sócio da lista; apagar a decisão remove a linha', async () => {
    const tabelas: Record<string, Linha[]> = { catalogos: [] };
    const db: any = {
      from: (t: string) => {
        const f: any[] = []; let op = 'select'; let pay: any;
        const q: any = {
          select: () => q, eq: (c: string, v: any) => { f.push((r: Linha) => String(c.includes('->>') ? (r.dados?.[c.split('->>')[1]!] ?? '') : r[c] ?? '') === String(v)); return q; },
          insert: (p: any) => { op = 'insert'; pay = p; return q; }, update: (p: any) => { op = 'update'; pay = p; return q; }, delete: () => { op = 'delete'; return q; },
          then: (ok: any, err: any) => {
            const rows = (tabelas[t] ?? []).filter(r => f.every(x => x(r)));
            let res: any = { data: rows, error: null };
            if (op === 'insert') { tabelas[t]!.push({ id: `id${tabelas[t]!.length + 1}`, ...pay }); res = { data: null, error: null }; }
            if (op === 'update') { rows.forEach((r: Linha) => Object.assign(r, pay)); res = { data: null, error: null }; }
            if (op === 'delete') { tabelas[t] = tabelas[t]!.filter(r => !rows.includes(r)); res = { data: null, error: null }; }
            return Promise.resolve(res).then(ok, err);
          },
        };
        return q;
      },
    };
    await expect(salvarDecisaoFicha(db, 'ibl', '9', 'Aluguel', { decisao: 'ficha', socio: 'Fulano' }, false)).rejects.toThrow(/sócio/);
    // Ficha Sócio sem sócio é recusada pelo servidor (não grava nada)
    await expect(salvarDecisaoFicha(db, 'ibl', '9', 'Aluguel', { decisao: 'ficha', socio: '' }, false)).rejects.toThrow(/sócio/);
    await expect(salvarDecisaoFicha(db, 'ibl', '9', 'Aluguel', { decisao: 'ficha' }, false)).rejects.toThrow(/sócio/);
    expect(tabelas.catalogos).toEqual([]);
    await salvarDecisaoFicha(db, 'ibl', '9', 'Aluguel PARC 2/5', { decisao: 'ficha', socio: 'Edgar Oliveira Abreu' }, true);
    expect(tabelas.catalogos!.map(c => [c.dados.chave, c.dados.decisao, c.dados.socio]).sort()).toEqual([
      ['b:ALUGUEL', 'ficha', 'Edgar Oliveira Abreu'], ['t:9', 'ficha', 'Edgar Oliveira Abreu'],
    ]);
    expect(tabelas.catalogos!.every(c => c.tipo === TIPO_FICHA_DECISAO)).toBe(true);
    await salvarDecisaoFicha(db, 'ibl', '9', 'Aluguel', null, false);
    expect(tabelas.catalogos!.map(c => c.dados.chave)).toEqual(['b:ALUGUEL']);
  });
});

// Crédito na ficha: a rotina do app, com a referência do lançamento (sem duplicar).
function ficheiros() {
  const fichas = [{ id: 1, nome: 'Edgar Oliveira Abreu' }];
  const creditos: Linha[] = [];
  const atividades: Linha[] = [];
  let seq = 0;
  const admin: any = {
    from: (t: string) => {
      const f: any[] = []; let op = 'select'; let pay: any;
      const q: any = {
        select: () => q, eq: (c: string, v: any) => { f.push((r: Linha) => String(r[c] ?? '') === String(v)); return q; },
        ilike: (c: string, v: string) => { f.push((r: Linha) => String(r[c] ?? '').includes(v.replace(/%/g, ''))); return q; },
        in: (c: string, vs: any[]) => { f.push((r: Linha) => vs.includes(r[c])); return q; },
        insert: (p: any) => { op = 'insert'; pay = p; return q; }, update: (p: any) => { op = 'update'; pay = p; return q; }, delete: () => { op = 'delete'; return q; },
        single: () => q,
        then: (ok: any, err: any) => {
          const base = t === 'fichas_socios' ? fichas : t === 'fichas_fechamentos' ? [] : t === 'fichas_lancamentos' ? creditos : atividades;
          const rows = base.filter((r: Linha) => f.every(x => x(r)));
          let res: any = { data: rows, error: null };
          if (op === 'insert') { const linha = { id: ++seq, ...pay }; base.push(linha); res = { data: linha, error: null }; }
          if (op === 'update') { rows.forEach((r: Linha) => Object.assign(r, pay)); res = { data: null, error: null }; }
          if (op === 'delete') { const ids = rows.map((r: Linha) => r.id); creditos.splice(0, creditos.length, ...creditos.filter((c: Linha) => !ids.includes(c.id))); res = { data: null, error: null }; }
          return Promise.resolve(res).then(ok, err);
        },
      };
      return q;
    },
  };
  return { admin, creditos, atividades };
}

describe('Possível Ficha Sócio: crédito na ficha uma vez só', () => {
  it('Ficha Sócio gravada cria o crédito pela rotina do app; sincronizar de novo não duplica', async () => {
    const plano = planejarSincronizacao(entrada([pago('2', { id_fornecedor: '601', obs: 'Aluguel', id_conta: '10', conta_pagamento: '1' })],
      { decisoesFicha: new Map([['t:2', { decisao: 'ficha', socio: 'Edgar Oliveira Abreu' }]]) }));
    const movimentos = new Map<string, Linha>();
    const ctx = { supabase: { rpc: async () => ({ data: true, error: null }), from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: movimentos.get(id) ?? null, error: null }) }) }) }) }, userId: 'u1' } as any;
    let id = '';
    // grava o lançamento como a sincronização faz (insert com o id determinístico), depois aciona o crédito
    const op = plano.operacoes[0]!;
    id = op.id;
    movimentos.set(id, { id, dados: op.dados });
    const { admin, creditos } = ficheiros();
    const primeira = await executarSincronizarCreditoFicha(ctx, { id }, admin);
    expect(primeira.acao).toBe('criar');
    expect(creditos).toHaveLength(1);
    expect(creditos[0]).toMatchObject({ valor: 100, competencia: '2026-11', ficha_destino_id: 1 });
    expect(creditos[0]!.descricao).toContain(`[ref:${id}]`);
    const segunda = await executarSincronizarCreditoFicha(ctx, { id }, admin);
    expect(segunda.acao).toBe('nada');
    expect(creditos).toHaveLength(1);
  });
  it('o banco de gravação (gravarOperacoes) grava a Ficha Sócio como qualquer lançamento do IXC', async () => {
    const plano = planejarSincronizacao(entrada([pago('8', { id_fornecedor: '601', obs: 'Aluguel', id_conta: '10', conta_pagamento: '1' })],
      { decisoesFicha: new Map([['t:8', { decisao: 'ficha', socio: 'Edgar Oliveira Abreu' }]]) }));
    const saved: Linha[] = [];
    // Cadastro de contas (sem contas fora da conciliação): a regra automática não muda nada aqui.
    const db: any = { from: (t: string) => (t === 'bancos' ? { select: async () => ({ data: [], error: null }) } : { insert: async (linha: Linha) => { saved.push(linha); return { error: null }; } }) };
    const r = await gravarOperacoes(db, plano.operacoes, '2026-11-22T10:00:00Z');
    expect(r.gravadas).toBe(1);
    expect(saved[0]!.dados).toMatchObject({ banco: 'Ficha Sócio', socio: 'Edgar Oliveira Abreu' });
  });
});

describe('Possível Ficha Sócio: vínculo mantém a Ficha Sócio', () => {
  it('lançamento já na Ficha Sócio, pareado com título baixado em caixa: continua na ficha, sem conta diferente nem conflito', () => {
    const ligado = (status: string) => ({ id: 'pl-5', updated_at: 'v0', dados: { id: 'pl-5', item: 'Aluguel', classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Aluguel', origem: 'manual', status, banco: 'Ficha Sócio',
      empresaNome: 'IBL NET', valor: 100, dataVencimento: '2026-11-10', dataPagamento: status === 'conciliado' ? '2026-11-11' : '', socio: 'Edgar Oliveira Abreu',
      ixc: { acesso: 'ibl', recurso: 'fn_apagar', id: '5', documento: '', sincronizadoEm: 'x', plano: '10' } } }) as RegistroApp;
    const pendente = planejarSincronizacao(entrada([pago('5', { id_fornecedor: '601', obs: 'Aluguel', id_conta: '10', conta_pagamento: '1' })], { existentes: [ligado('pendente')] }));
    expect(pendente.operacoes).toHaveLength(1);
    expect(dados(pendente, '5')).toMatchObject({ banco: 'Ficha Sócio', status: 'conciliado' });
    expect(pendente.conflitos).toEqual([]);
    const conciliado = planejarSincronizacao(entrada([pago('5', { id_fornecedor: '601', obs: 'Aluguel', id_conta: '10', conta_pagamento: '1' })], { existentes: [ligado('conciliado')] }));
    expect(conciliado.contasDiferentesNoIxc).toEqual([]);
    expect(conciliado.conflitos).toEqual([]);
    expect(conciliado.operacoes).toEqual([]);
  });
});
