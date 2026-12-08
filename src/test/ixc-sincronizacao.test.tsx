import { ehDespesaDoOrcamento } from '@/lib/orcamento';
import { bloqueiosDeTotal } from '@/lib/ixc-sincronizacao';
import { HEADER_TOKEN_AGENDA, SEGREDO_AGENDA, TIPO_EXECUCAO, resumoExecucao, tokenConfere } from '@/lib/ixc-agenda';
import { lerAgendaIxc, executarSincronizacaoAutomatica, lerConfigAgenda, lerHistoricoAgenda, salvarConfigAgenda, type ResultadoAgenda } from '@/lib/ixc-agenda.functions';
import { tratarSincronizacaoAgendada } from '@/lib/ixc-agenda-endpoint';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

// Sincronização IXC com respostas simuladas do IXC (sem rede) e um banco em memória com a mesma interface usada pelo
// servidor (select/eq/like/gte/in/order/range/maybeSingle, insert, update…select, delete). Dados sintéticos.
const sb = vi.hoisted(() => ({ resultados: {} as Record<string, any>, chamadas: [] as any[] }));
vi.mock('@tanstack/react-start', () => {
  const cadeia = () => { const c: any = { validar: (d: any) => d }; c.middleware = () => c; c.inputValidator = (v: any) => { c.validar = v; return c; }; c.handler = (h: any) => Object.assign((a: any) => h({ ...a, data: c.validar(a.data) }), { handler: h }); return c; };
  return { createServerFn: cadeia, useServerFn: (fn: any) => async (a: any) => { sb.chamadas.push([fn.nome, a]); return sb.resultados[fn.nome]; } };
});
vi.mock('@/integrations/supabase/auth-middleware', () => ({ requireSupabaseAuth: {} }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

import type { Buscar } from '@/lib/ixc';
import { MOTIVO_EXTRATO_PREVALECE, periodoLeitura, MESES_HORIZONTE, horizonteValido, CORTE_IXC, idDeterministico, MOTIVO_CANCELAMENTO_IXC, planejarSincronizacao, descricaoParecida, dataIxc, valorIxc, type EntradaPlano, type RegistroApp } from '@/lib/ixc-sincronizacao';
import { salvarHorizonte, vincularCopiaIxc, ignorarTituloCopia, manterTituloCopia, conciliarEscolhaIxc } from '@/lib/ixc-sincronizacao.functions';
import { comTrava, confirmarPares, exigirGravacaoLiberada, gravarOperacoes, gravarSincronizacao, lerApp, planoDoAcesso, simularSincronizacaoIxc, gravarSincronizacaoIxc, confirmarVinculoIxc } from '@/lib/ixc-sincronizacao.functions';
import { GRAVACAO_IXC, MENSAGEM_RECEITAS_TESTE, podeGravar, MENSAGEM_MODO_TESTE, MODO_SOMENTE_SIMULACAO, MOTIVO_DATA_INVALIDA, anoPlausivel, recebimentosPorTipo, estatisticasDosTitulos, descricaoMuitoParecida, diasEntre, porMesDeVencimento, filialDoApp, parManualValido, candidatosManuais, AVISO_RECEITAS_SEM_LEITURA, type Vinculo } from '@/lib/ixc-sincronizacao';
import { FONTE_BAIXAS_COM_FILTRO, FONTE_BAIXAS_DINHEIRO, MENSAGEM_SEM_ACESSO_BAIXAS, FONTE_TITULOS_RECEBIDOS, idTrava, idVinculo } from '@/lib/ixc-sincronizacao.functions';
import { definirFiliaisRemovidas } from '@/lib/utils';
import { colunaPagamento } from '@/lib/situacao-pagamento';
import { alteradoPeloIxc } from '@/components/historico-lancamento';
import { IxcSincronizacaoAdmin } from '@/components/ixc-sincronizacao-admin';
import { MOTIVO_FICHA_SOCIO_CONFIRMAR } from '@/lib/ixc-sincronizacao';
import { salvarDecisaoFichaIxc, salvarHorizonteIxc } from '@/lib/ixc-sincronizacao.functions';

// ---------- Banco em memória ----------
type Linha = Record<string, any>;
function bancoFalso(inicial: { movimentos?: Linha[]; catalogos?: Linha[]; bancos?: Linha[] } = {}) {
  const tabelas: Record<string, Map<string, Linha>> = {
    movimentos: new Map((inicial.movimentos ?? []).map(r => [r.id, structuredClone(r)])),
    catalogos: new Map((inicial.catalogos ?? []).map(r => [r.id, structuredClone(r)])),
    bancos: new Map((inicial.bancos ?? BANCOS).map(r => [r.id, structuredClone(r)])),
  };
  let relogio = 0;
  const campo = (r: Linha, col: string) => {
    if (!col.startsWith('dados')) return r[col];
    const partes = col.replace('->>', '->').split('->').slice(1);
    return partes.reduce((o: any, p) => (o == null ? undefined : o[p]), r.dados);
  };
  const from = (t: string) => {
    const filtros: ((r: Linha) => boolean)[] = []; let op: 'select' | 'insert' | 'update' | 'delete' = 'select'; let payload: any; let comRetorno = false; let faixa: [number, number] | null = null; let unico = false;
    const q: any = {
      select: () => { if (op !== 'select') comRetorno = true; return q; },
      eq: (c: string, v: any) => { filtros.push(r => String(campo(r, c) ?? '') === String(v)); return q; },
      like: (c: string, v: string) => { const p = v.replace(/%$/, ''); filtros.push(r => String(campo(r, c) ?? '').startsWith(p)); return q; },
      gte: (c: string, v: string) => { filtros.push(r => String(campo(r, c) ?? '') >= v); return q; },
      in: (c: string, vs: any[]) => { filtros.push(r => vs.includes(campo(r, c))); return q; },
      order: () => q, range: (a: number, b: number) => { faixa = [a, b]; return q; },
      limit: (n: number) => { faixa = [0, n - 1]; return q; },
      gt: (c: string, v: any) => { filtros.push(r => c === 'id' && String(r.id) > String(v)); return q; },
      maybeSingle: () => { unico = true; return q; },
      insert: (p: any) => { op = 'insert'; payload = p; return q; },
      update: (p: any) => { op = 'update'; payload = p; return q; },
      delete: () => { op = 'delete'; return q; },
      then: (ok: any, erro: any) => Promise.resolve(executar()).then(ok, erro),
    };
    const executar = () => {
      const tab = tabelas[t]!;
      const achados = () => [...tab.values()].filter(r => filtros.every(f => f(r)));
      if (op === 'insert') {
        const linhas = Array.isArray(payload) ? payload : [payload];
        if (linhas.some((l: Linha) => tab.has(l.id))) return { data: null, error: { code: '23505', message: 'duplicate key' } };
        for (const l of linhas) { const id = l.id ?? `uuid-${++relogio}`; tab.set(id, structuredClone({ ...l, id, updated_at: l.updated_at ?? `v${++relogio}` })); }
        return { data: null, error: null };
      }
      if (op === 'update') {
        const alvo = achados();
        for (const r of alvo) tab.set(r.id, { ...r, ...structuredClone(payload) });
        return { data: comRetorno ? alvo.map(r => ({ id: r.id })) : null, error: null };
      }
      if (op === 'delete') { const apagados = achados(); for (const r of apagados) tab.delete(r.id); return { data: comRetorno ? apagados.map(r => ({ id: r.id })) : null, error: null }; }
      let data = achados().map(r => structuredClone(r));
      if (faixa) data = data.slice(faixa[0], faixa[1] + 1);
      return { data: unico ? data[0] ?? null : data, error: null };
    };
    return q;
  };
  return { db: { from, rpc: async () => ({ data: true, error: null }) } as any, tabelas };
}

// ---------- IXC simulado ----------
/** Parâmetros de uma chamada: GET (rota só-leitura) na query string; POST no corpo JSON. */
const parametrosDaChamada = (url: string, init: { method: string; body?: string }): Record<string, string> =>
  init.method === 'GET' ? Object.fromEntries(new URL(url).searchParams) : JSON.parse(init.body ?? '{}');
const recursoDaChamada = (url: string) => url.split('?')[0]!.split('/').pop()!;
/** Ordem das chaves do IXC (mesma de comparaChave no código): numérica quando os dois são números, senão pelo texto. */
const cmpChave = (a: string, b: string) => { const na = Number(a), nb = Number(b); if (a !== '' && b !== '' && Number.isFinite(na) && Number.isFinite(nb)) return na - nb; return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0); };
/** Resposta de uma listagem do IXC simulado. Recebimentos (sortname fn_movim_finan.id, oper '>'): por chave, ids depois de
 *  `query` em ordem crescente, `rp` por vez, sem depender da página. Demais listagens: por página (page/rp). */
const respostaListagem = (lista: any[], corpo: any): any[] => {
  const rp = Number(corpo.rp) || 1000;
  if (String(corpo.qtype ?? '').endsWith('.id') && corpo.oper === '>' && String(corpo.sortname ?? '').startsWith('fn_movim_finan.id')) {
    const ordenada = [...lista].sort((a, b) => cmpChave(String(a.id), String(b.id)));
    return ordenada.filter(x => String(corpo.query) === '0' || cmpChave(String(x.id), String(corpo.query)) > 0).slice(0, rp);
  }
  const pagina = Number(corpo.page) || 1;
  return lista.slice((pagina - 1) * rp, pagina * rp);
};
function ixcFalso(respostas: Partial<Record<string, Linha[] | { status: number }>>) {
  const buscar: Buscar = async (url, init) => {
    const recurso = recursoDaChamada(url);
    const corpo = parametrosDaChamada(url, init);
    const r = respostas[recurso] ?? [];
    if (!Array.isArray(r)) return { ok: false, status: r.status, text: async () => '' };
    const pagina = Number(corpo.page) || 1; const rp = Number(corpo.rp) || 1000;
    return { ok: true, status: 200, text: async () => JSON.stringify({ total: String(r.length), registros: respostaListagem(r, corpo) }) };
  };
  return buscar;
}
const ENV = { IXC_URL: 'https://ixc.exemplo.invalid', IXC_USER_ID: 'usuario-ixc-teste', IXC_TOKEN: 'tok-ficticio', IXC_ML_NET_URL: 'https://ml.exemplo.invalid', IXC_ML_NET_USER_ID: '8', IXC_ML_NET_TOKEN: 'outro' };
const CATALOGOS: Linha[] = [
  { id: 'e1', tipo: 'empresas', dados: { nome: 'IBL' } }, { id: 'e2', tipo: 'empresas', dados: { nome: 'NET PARA' } }, { id: 'e3', tipo: 'empresas', dados: { nome: 'ML NET' } },
  { id: 'p1', tipo: 'plano_despesas', dados: { codigo: '1', nome: 'Energia', categoria: 'DESPESAS C/ IMÓVEIS' } },
  { id: 'p2', tipo: 'plano_despesas', dados: { codigo: '2', nome: 'Link', categoria: 'CUSTOS OPERACIONAIS' } },
  // De-para dos planos do IXC (id_conta → Classificação · Plano), por acesso. O plano 30 fica sem de-para.
  ...(['ibl', 'mlnet'] as const).flatMap(acesso => [
    { id: `dp-${acesso}-10`, tipo: 'de_para_plano_ixc', dados: { acesso, planoIxc: '10', classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia' } },
    { id: `dp-${acesso}-20`, tipo: 'de_para_plano_ixc', dados: { acesso, planoIxc: '20', classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' } },
  ]),
];
// Contas bancárias do app (cadastro de filiais por empresa), dados sintéticos.
const BANCOS: Linha[] = [
  { id: 'b1', dados: { nome: 'BB IBL', empresaNome: 'IBL NET', filial: 'Filial - Tailândia', ativa: true } },
  { id: 'b2', dados: { nome: 'BB IBL 2', empresaNome: 'IBL NET', filial: 'Filial - Mãe do Rio', ativa: true } },
  { id: 'b3', dados: { nome: 'BB NET PARA', empresaNome: 'NET PARA', filial: 'Filial - Ipixuna', ativa: true } },
  { id: 'b4', dados: { nome: 'BB ML', empresaNome: 'ML NET', filial: 'Filial - Capanema', ativa: true } },
];
const FORNECEDORES = [{ id: '501', fantasia: 'Equatorial Energia' }, { id: '502', razao: 'Provedor de Link SA' }];
const PLANOS_IXC = [{ id: '10', planejamento_analitico: 'ENERGIA' }, { id: '20', planejamento_analitico: 'Link' }, { id: '30', planejamento_analitico: 'Plano Inexistente' }];
/** Título do IXC (fn_apagar). */
const tit = (id: string, p: Partial<Record<string, string>> = {}): Linha => ({ id, filial_id: '1', id_fornecedor: '501', obs: '', documento: `D${id}`, valor: '100.00', valor_pago: '0.00', data_vencimento: '2026-11-10', data_pagamento: '0000-00-00', status: 'A', id_conta: '10', ...p });
/** Baixa do IXC (fn_areceber_baixas). */
const baixa = (id: string, p: Partial<Record<string, string>> = {}): Linha => ({ id, id_receber: '900', data: '2026-11-05', valor_total_recebido: '30.00', tipo_recebimento: 'D', conta_: '5', filial_id: '1', historico: `Rec. ${id}`, documento: '', ...p });
/** Lançamento do app (planilha), sem bloco ixc. */
const mov = (id: string, d: Linha, versao = 'v0'): Linha => ({ id, updated_at: versao, dados: { id, classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia', item: 'ENERGIA EQUATORIAL', empresaNome: 'IBL', valor: 100, dataVencimento: '2026-11-10', dataPagamento: '', status: 'pendente', origem: 'manual', ...d } });
const VINCULO_OK: Linha = { id: 'ixc-vinculo-ibl', tipo: 'ixc_vinculo', dados: { acesso: 'ibl' } };
const ops = (p: { operacoes: { tipo: string; ixcId: string }[] }) => p.operacoes.map(o => `${o.tipo}:${o.ixcId}`).sort();
/** Entrada mínima do planejamento (função pura), com o vínculo concluído e o de-para dos planos 10 e 20. */
const entradaMin = (p: Partial<EntradaPlano> = {}): EntradaPlano => ({
  acesso: 'ibl', agora: '2026-11-22T10:00:00Z', titulos: [], titulosCompletos: true, baixas: [], baixasCompletas: true, errosLeitura: [],
  inicioReceitas: { 'IBL NET': '2026-11-01', 'NET PARA': '2026-11-01', 'ML NET': '2026-11-01' },
  fornecedores: new Map([['501', 'Equatorial Energia']]), planosIxc: new Map(), empresasApp: ['IBL NET', 'NET PARA'],
  planosApp: [{ nome: 'Energia', categoria: 'DESPESAS C/ IMÓVEIS' }, { nome: 'Link', categoria: 'CUSTOS OPERACIONAIS' }],
  deParaPlanos: new Map([['10', { classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia' }], ['20', { classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' }]]),
  bancosApp: BANCOS.map(b => ({ ...b.dados, id: b.id })) as any, existentes: [], candidatosVinculo: [], vinculoConcluido: true, ...p,
});

beforeEach(() => { sb.resultados = {}; sb.chamadas = []; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('IXC · vínculo de novembro (primeira sincronização)', () => {
  const app = [
    mov('pl-1', {}), // par único do título 1
    mov('pl-2', { item: 'LINK FIBRA NORTE', empresaNome: 'NET PARA', valor: 50, dataVencimento: '2026-11-12', classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' }),
    mov('pl-3', { item: 'LINK BACKUP', empresaNome: 'NET PARA', valor: 50, dataVencimento: '2026-11-12', classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' }),
    mov('pl-4', { item: 'ALUGUEL SEDE', valor: 999 }), // só no app
    mov('pl-ml', { item: 'ENERGIA', empresaNome: 'ML NET' }), // outra empresa: não é candidato do acesso IBL
    mov('pl-rec', { item: 'VENDAS', classificacao: 'RECEITAS', planoContas: 'Pix' }), // receita: fora
  ];
  const ixc = { fn_apagar: [tit('1'), tit('2', { filial_id: '7', id_fornecedor: '502', obs: 'LINK', valor: '50.00', data_vencimento: '2026-11-12', id_conta: '20' }), tit('3', { valor: '77.00' })], fornecedor: FORNECEDORES, planejamento_analitico: PLANOS_IXC, fn_areceber_baixas: [baixa('b1')] };

  it('enquanto o vínculo não é concluído nada é criado; pares, revisão, só no IXC e só no app', async () => {
    const { db, tabelas } = bancoFalso({ movimentos: app, catalogos: CATALOGOS });
    const p = await planoDoAcesso(db, 'ibl', ENV, ixcFalso(ixc), '2026-11-12T10:00:00Z');
    expect(p.vinculoConcluido).toBe(false);
    expect(p.operacoes).toEqual([]); // nem despesas nem a baixa em dinheiro
    expect(p.vinculo!.pares.map(x => [x.ixcId, x.appId])).toEqual([['1', 'pl-1']]);
    expect(p.vinculo!.revisao.map(x => [x.ixcId, x.candidatos.map(c => c.appId).sort()])).toEqual([['2', ['pl-2', 'pl-3']]]);
    expect(p.vinculo!.soNoIxc.map(x => x.ixcId)).toEqual(['3']);
    expect(p.vinculo!.soNoApp.map(x => x.appId)).toEqual(['pl-4']);
    expect(tabelas.movimentos.size).toBe(app.length); // simulação não grava
  });

  it('confirmar grava só o bloco ixc e alteradoPor nos pares confirmados e conclui o vínculo', async () => {
    const { db, tabelas } = bancoFalso({ movimentos: app, catalogos: CATALOGOS });
    const p = await planoDoAcesso(db, 'ibl', ENV, ixcFalso(ixc));
    const antes = structuredClone(tabelas.movimentos.get('pl-2')!.dados);
    const r = await confirmarPares(db, 'ibl', p, [{ ixcId: '1', appId: 'pl-1', versao: 'v0' }, { ixcId: '2', appId: 'pl-2', versao: 'v0' }], '2026-11-12T11:00:00Z');
    expect(r).toEqual({ gravadas: 2, falhas: [], concluido: true });
    const depois = tabelas.movimentos.get('pl-2')!.dados;
    // o bloco guarda também o plano visto no IXC (id_conta), para detectar a troca de plano depois
    expect(depois).toEqual({ ...antes, ixc: { acesso: 'ibl', recurso: 'fn_apagar', id: '2', documento: 'D2', sincronizadoEm: '2026-11-12T11:00:00Z', plano: '20' }, alteradoPor: 'IXC' });
    expect(tabelas.catalogos.get(idVinculo('ibl'))).toMatchObject({ tipo: 'ixc_vinculo', dados: { acesso: 'ibl', pares: 2 } });
  });

  it('par fora da proposta ou com versão mudada não grava e o vínculo não é concluído', async () => {
    const { db, tabelas } = bancoFalso({ movimentos: app, catalogos: CATALOGOS });
    const p = await planoDoAcesso(db, 'ibl', ENV, ixcFalso(ixc));
    tabelas.movimentos.get('pl-1')!.updated_at = 'v-editado-por-alguem';
    const r = await confirmarPares(db, 'ibl', p, [{ ixcId: '1', appId: 'pl-1', versao: 'v0' }, { ixcId: '3', appId: 'pl-4', versao: 'v0' }]);
    expect(r.gravadas).toBe(0);
    expect(r.falhas.map(f => f.motivo)).toEqual(['O lançamento mudou desde a simulação; nada foi gravado', 'Par não proposto pela simulação ou repetido']);
    expect(r.concluido).toBe(false);
    expect(tabelas.movimentos.get('pl-1')!.dados.ixc).toBeUndefined();
  });

  it('candidatos do acesso: só despesas das empresas do acesso, sem bloco ixc, não canceladas', async () => {
    const { db } = bancoFalso({ movimentos: [...app, mov('pl-canc', { situacaoPagamento: 'cancelada' }), mov('pl-velho', { dataVencimento: '2026-10-31' })], catalogos: CATALOGOS });
    const a = await lerApp(db, 'ibl');
    expect(a.candidatosVinculo.map(r => r.id).sort()).toEqual(['pl-1', 'pl-2', 'pl-3', 'pl-4']);
    expect(a.empresasApp).toEqual(['IBL', 'NET PARA', 'ML NET']);
  });
});

describe('IXC · despesas depois do vínculo', () => {
  const base = (titulos: Linha[], movimentos: Linha[] = []) => bancoFalso({ movimentos, catalogos: [...CATALOGOS, VINCULO_OK] });
  const ixcCom = (titulos: Linha[], extra: Record<string, any> = {}) => ixcFalso({ fn_apagar: titulos, fornecedor: FORNECEDORES, planejamento_analitico: PLANOS_IXC, fn_areceber_baixas: [], ...extra });

  it('A cria pendente; P pendente com aviso e valor pago; F pago com a data do IXC; C novo não é criado', async () => {
    const { db } = base([]);
    const p = await planoDoAcesso(db, 'ibl', ENV, ixcCom([tit('1'), tit('2', { status: 'P', valor_pago: '40.00' }), tit('3', { status: 'F', data_pagamento: '2026-11-11' }), tit('4', { status: 'C' })]), '2026-11-12T10:00:00Z');
    expect(ops(p)).toEqual(['criar:1', 'criar:2', 'criar:3']);
    const dados = (ixcId: string) => p.operacoes.find(o => o.ixcId === ixcId)!.dados;
    expect(dados('1')).toMatchObject({ id: 'ixc-ibl-fn_apagar-1', empresaNome: 'IBL NET', filial: 'Filial - Tailândia', classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia', item: 'Equatorial Energia', valor: 100, dataVencimento: '2026-11-10', dataPagamento: '', situacaoPagamento: 'pendente', status: 'pendente', alteradoPor: 'IXC', ixc: { acesso: 'ibl', recurso: 'fn_apagar', id: '1', documento: 'D1' } });
    expect(dados('2')).toMatchObject({ dataPagamento: '', situacaoPagamento: 'pendente', ixcParcial: { valorPago: 40 } });
    expect(p.avisos.map(a => a.texto)).toEqual(['Pagamento parcial no IXC: Equatorial Energia (já pago 40.00)', 'pago no IXC — escolher a conta: Equatorial Energia (título sem conta de pagamento no IXC)']);
    expect(dados('3')).toMatchObject({ dataPagamento: '2026-11-11', banco: '', ixcPagoSemConta: true });
    expect(p.resumo).toMatchObject({ criar: 3, pagar: 0, cancelar: 0 });
  });

  it('mesmo título sincronizado duas vezes não duplica: a segunda simulação não tem nada a fazer', async () => {
    const { db, tabelas } = base([]);
    const buscar = ixcCom([tit('1'), tit('2', { status: 'F', data_pagamento: '2026-11-11' })]);
    const p1 = await planoDoAcesso(db, 'ibl', ENV, buscar);
    expect(await gravarOperacoes(db, p1.operacoes)).toEqual({ gravadas: 2, falhas: [] });
    const p2 = await planoDoAcesso(db, 'ibl', ENV, buscar);
    expect(p2.operacoes).toEqual([]);
    expect([...tabelas.movimentos.keys()].sort()).toEqual(['ixc-ibl-fn_apagar-1', 'ixc-ibl-fn_apagar-2']);
    // gravar de novo a mesma criação é recusado (não cria a segunda linha)
    const r = await gravarOperacoes(db, p1.operacoes.slice(0, 1));
    expect(r.gravadas).toBe(0);
    expect(tabelas.movimentos.size).toBe(2);
  });

  it('lançamento vinculado (id da planilha) é atualizado pelo bloco ixc, sem criar outro', async () => {
    const vinculado = mov('pl-1', { ixc: { acesso: 'ibl', recurso: 'fn_apagar', id: '1', documento: 'D1', sincronizadoEm: 'x' } });
    const { db } = base([], [vinculado]);
    const p = await planoDoAcesso(db, 'ibl', ENV, ixcCom([tit('1', { valor: '120.00' })]));
    expect(p.operacoes.map(o => [o.tipo, o.id, o.dados.valor])).toEqual([['atualizar', 'pl-1', 120]]);
    expect(p.operacoes[0]!.dados.item).toBe('ENERGIA EQUATORIAL'); // descrição do app mantida
  });

  it('F paga o pendente com a data do IXC; C cancela com o motivo', async () => {
    const lig = (id: string) => mov(`pl-${id}`, { ixc: { acesso: 'ibl', recurso: 'fn_apagar', id, documento: '', sincronizadoEm: 'x' } });
    const { db } = base([], [lig('1'), lig('2')]);
    const p = await planoDoAcesso(db, 'ibl', ENV, ixcCom([tit('1', { status: 'F', data_pagamento: '2026-11-11' }), tit('2', { status: 'C' })]));
    expect(p.operacoes.map(o => [o.tipo, o.id])).toEqual([['pagar', 'pl-1'], ['cancelar', 'pl-2']]);
    expect(p.operacoes[0]!.dados.dataPagamento).toBe('2026-11-11');
    expect(p.operacoes[1]!.dados).toMatchObject({ situacaoPagamento: 'cancelada', motivoCancelamento: MOTIVO_CANCELAMENTO_IXC, alteradoPor: 'IXC' });
  });

  it('pago ou conciliado no app e em aberto, parcial, cancelado ou sumido no IXC → nada muda; aberto vai para "Pagas no app, em aberto no IXC", o resto é conflito', async () => {
    const pago = (id: string, extra: Linha = { dataPagamento: '2026-11-09' }) => mov(`pl-${id}`, { ...extra, ixc: { acesso: 'ibl', recurso: 'fn_apagar', id, documento: '', sincronizadoEm: 'x' } });
    const { db, tabelas } = base([], [pago('1'), pago('2', { status: 'conciliado', conciliadoCom: 'LOTE-1' }), pago('3'), pago('4')]);
    const antes = structuredClone([...tabelas.movimentos.values()]);
    const p = await planoDoAcesso(db, 'ibl', ENV, ixcCom([tit('1'), tit('2', { status: 'C' }), tit('3', { status: 'P', valor_pago: '10' })])); // 4 sumiu
    expect(p.operacoes).toEqual([]);
    expect(p.pagasNoAppAbertasNoIxc.map(x => [x.id, x.dataPagamento])).toEqual([['pl-1', '2026-11-09']]);
    expect(p.conflitos.map(c => [c.id, c.motivo])).toEqual([
      ['pl-2', 'Pago ou conciliado no app; cancelado no IXC'],
      ['pl-3', 'Pago ou conciliado no app; pagamento parcial no IXC'], ['pl-4', 'Pago ou conciliado no app; não veio mais do IXC'],
    ]);
    expect(await gravarOperacoes(db, p.operacoes)).toEqual({ gravadas: 0, falhas: [] });
    expect([...tabelas.movimentos.values()]).toEqual(antes);
  });

  it('sumiu do IXC: cancela só com leitura completa e sem erro; incompleta não cancela nada', async () => {
    const lig = mov('pl-9', { ixc: { acesso: 'ibl', recurso: 'fn_apagar', id: '9', documento: '', sincronizadoEm: 'x' } });
    const completa = await planoDoAcesso(base([], [lig]).db, 'ibl', ENV, ixcCom([tit('1')]));
    expect(completa.operacoes.filter(o => o.tipo === 'cancelar').map(o => [o.id, o.dados.motivoCancelamento])).toEqual([['pl-9', MOTIVO_CANCELAMENTO_IXC]]);
    // erro na leitura de fn_apagar (nos dois formatos de data): nada é cancelado
    const comErro = await planoDoAcesso(base([], [lig]).db, 'ibl', ENV, ixcCom([tit('1')], { fn_apagar: { status: 500 } }));
    expect(comErro.completo).toBe(false);
    expect(comErro.operacoes.filter(o => o.tipo === 'cancelar')).toEqual([]);
    expect(comErro.avisos.map(a => a.texto)).toContain('Leitura do IXC incompleta ou com erro: 1 título(s) ausente(s) não foram cancelados.');
    // erro só nas baixas ou numa leitura de apoio (fornecedor, plano): não bloqueia o cancelamento das despesas
    const apoio = await planoDoAcesso(base([], [lig]).db, 'ibl', ENV, ixcCom([tit('1')], { fn_areceber_baixas: { status: 500 }, fn_areceber: { status: 500 }, fornecedor: { status: 403 } }));
    expect(apoio.completo).toBe(true);
    expect(apoio.completoBaixas).toBe(false);
    expect(apoio.fonteReceitas).toBeNull();
    expect(apoio.operacoes.filter(o => o.tipo === 'cancelar').map(o => o.id)).toEqual(['pl-9']);
  });

  it('sincronização incompleta por limite de páginas também não cancela (função pura)', () => {
    const e: EntradaPlano = { acesso: 'ibl', agora: 'x', titulos: [], titulosCompletos: false, baixas: [], baixasCompletas: true, errosLeitura: [], fornecedores: new Map(), planosIxc: new Map(), empresasApp: ['IBL'], planosApp: [], existentes: [mov('pl-9', { ixc: { acesso: 'ibl', recurso: 'fn_apagar', id: '9' } }) as RegistroApp], candidatosVinculo: [], vinculoConcluido: true };
    expect(planejarSincronizacao(e).operacoes).toEqual([]);
  });

  it('pendências: filial fora da lista e plano sem par não são gravados; corte por vencimento', async () => {
    const { db } = base([]);
    const p = await planoDoAcesso(db, 'ibl', ENV, ixcCom([tit('1', { filial_id: '13' }), tit('2', { id_conta: '30' }), tit('3', { data_vencimento: '2026-10-31' })]));
    expect(p.operacoes).toEqual([]);
    expect(p.pendencias.map(x => [x.ixcId, x.motivo])).toEqual([['1', 'Filial 13 fora da lista do acesso'], ['2', 'plano IXC 30 sem correspondência']]);
  });

  it('empresa e filial pelo de-para: 1-6, 11, 12 = IBL NET; 7-10 = NET PARA; ML NET 1-4 = ML NET; filial do cadastro do app', async () => {
    const { db } = base([]);
    const p = await planoDoAcesso(db, 'ibl', ENV, ixcCom(['1', '3', '6', '7', '8', '10', '11', '12'].map(f => tit(`f${f}`, { filial_id: f }))));
    // nome da empresa como nos lançamentos existentes; filial com o nome exato do cadastro (vazia se não casar ou a definir)
    // (Forquilha está na lista oficial de filiais do código para NET PARA)
    expect(p.operacoes.map(o => [o.ixcId, o.dados.empresaNome, o.dados.filial])).toEqual([
      ['f1', 'IBL NET', 'Filial - Tailândia'], ['f3', 'IBL NET', 'Filial - Mãe do Rio'], ['f6', 'IBL NET', 'Filial - Paragominas (IBL)'], ['f7', 'NET PARA', 'Filial - Paragominas (NET PARA)'],
      ['f8', 'NET PARA', 'Filial - Ipixuna'], ['f10', 'NET PARA', 'Filial - Forquilha'], ['f11', 'IBL NET', 'Filial - IBL NET CONTEUDOS DIGITAIS LTDA'], ['f12', 'IBL NET', 'Filial - Paragominas (ER DE ABREU)'],
    ]);
    // nomes completos com sufixo ("Filial - Paragominas (IBL)") casam primeiro; 12 (IBL - TECNOLOGIA) → Paragominas (ER DE ABREU)
    expect(p.avisos.map(a => a.texto)).toEqual([]);
    // tabela do de-para: todas as filiais do acesso, com nome, empresa, filial do app e quantos títulos
    expect(p.dePara.find(d => d.filial === '1')).toEqual({ filial: '1', nome: 'Tailândia', empresa: 'IBL NET', filialApp: 'Filial - Tailândia', titulos: 1, noDePara: true });
    expect(p.dePara.find(d => d.filial === '2')).toEqual({ filial: '2', nome: 'Imperatriz (IBL)', empresa: 'IBL NET', filialApp: 'Filial - Imperatriz (IBL)', titulos: 0, noDePara: true });
    expect(p.dePara.find(d => d.filial === '11')).toMatchObject({ nome: 'IBL CONTEUDOS DIGITAIS LTDA', empresa: 'IBL NET', filialApp: 'Filial - IBL NET CONTEUDOS DIGITAIS LTDA' });
    expect(p.dePara.find(d => d.filial === '12')).toMatchObject({ nome: 'IBL - TECNOLOGIA', empresa: 'IBL NET', filialApp: 'Filial - Paragominas (ER DE ABREU)' });
    expect(p.dePara.map(d => d.filial)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12']);
    const ml = await planoDoAcesso(bancoFalso({ catalogos: [...CATALOGOS, { id: 'ixc-vinculo-mlnet', tipo: 'ixc_vinculo', dados: { acesso: 'mlnet' } }] }).db, 'mlnet', ENV, ixcCom([tit('1', { filial_id: '1' }), tit('2', { filial_id: '99' })]));
    expect(ml.operacoes.map(o => [o.id, o.dados.empresaNome, o.dados.filial])).toEqual([['ixc-mlnet-fn_apagar-1', 'ML NET', 'Filial - Capanema']]);
    expect(ml.pendencias.map(x => [x.ixcId, x.motivo])).toEqual([['2', 'Filial 99 fora da lista do acesso']]);
    expect(ml.dePara.find(d => d.filial === '99')).toEqual({ filial: '99', nome: '', empresa: '', filialApp: '', titulos: 1, noDePara: false });
  });

  it('gravação confere a versão: lançamento alterado no meio do caminho não é sobrescrito', async () => {
    const lig = mov('pl-1', { ixc: { acesso: 'ibl', recurso: 'fn_apagar', id: '1', documento: '', sincronizadoEm: 'x' } });
    const { db, tabelas } = base([], [lig]);
    const p = await planoDoAcesso(db, 'ibl', ENV, ixcCom([tit('1', { valor: '150.00' })]));
    tabelas.movimentos.get('pl-1')!.updated_at = 'v-outro';
    tabelas.movimentos.get('pl-1')!.dados.item = 'EDITADO';
    const r = await gravarOperacoes(db, p.operacoes);
    expect(r).toEqual({ gravadas: 0, falhas: [{ id: 'pl-1', descricao: 'Equatorial Energia', motivo: 'O lançamento mudou durante a sincronização; nada foi sobrescrito' }] });
    expect(tabelas.movimentos.get('pl-1')!.dados).toMatchObject({ item: 'EDITADO', valor: 100 });
  });
});

describe('IXC · receitas em dinheiro', () => {
  it('só baixas em conta caixa (tipo C no cadastro) a partir do corte; antes do início da empresa (15/11/2026) não viram lançamento, só contam à parte; a gravação do IXC é a manual', async () => {
    const { db, tabelas } = bancoFalso({ catalogos: [...CATALOGOS, VINCULO_OK] });
    const buscar = ixcFalso({
      fn_apagar: [tit('1')], fornecedor: [], planejamento_analitico: [],
      contas: [{ id: '5', conta: 'CAIXA LOJA', tipo_conta: 'C' }, { id: '9', conta: 'BB 9999', tipo_conta: 'B' }],
      fn_areceber_baixas: [baixa('b1'), baixa('b2', { data: '2026-11-07', valor_total_recebido: '45,50' }), baixa('b3', { conta_: '9' }), baixa('b4', { data: '2026-10-30' }), baixa('b5', { filial_id: '8', id_receber: '901' })],
    });
    const p = await planoDoAcesso(db, 'ibl', ENV, buscar);
    expect(p.gravacao).toEqual({ despesas: true, receitas: true });
    // as três baixas de caixa são de antes de 15/11/2026: nenhum lançamento; a conta 9 (banco) e a de 30/10 ficam fora
    expect(p.operacoes.map(o => o.id)).toEqual(['ixc-ibl-fn_apagar-1']);
    expect(p.recebimentos.antesDoInicio).toEqual({ quantidade: 3, valor: 105.5 });
    expect(p.recebimentos.gravacao.criar.quantidade).toBe(0);
    expect(await gravarSincronizacao(db, 'ibl', p.assinatura, ENV, buscar)).toEqual({ gravadas: 1, falhas: [] });
    expect([...tabelas.movimentos.keys()]).toEqual(['ixc-ibl-fn_apagar-1']);
  });});

describe('IXC · trava, admin, assinatura e telas', () => {
  it('nunca duas sincronizações do mesmo acesso ao mesmo tempo; trava esquecida há mais de 15 min é descartada', async () => {
    const { db, tabelas } = bancoFalso();
    let liberar!: () => void;
    const primeira = comTrava(db, 'ibl', () => new Promise<void>(r => { liberar = r; }));
    await Promise.resolve(); await Promise.resolve();
    await expect(comTrava(db, 'ibl', async () => 'x')).rejects.toThrow(/em andamento/);
    expect(await comTrava(db, 'mlnet', async () => 'outro acesso')).toBe('outro acesso');
    liberar(); await primeira;
    expect(tabelas.catalogos.has(idTrava('ibl'))).toBe(false);
    // catalogos.id é uuid: a trava usa um uuid fixo por acesso
    expect(idTrava('ibl')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(new Set([idTrava('ibl'), idTrava('mlnet'), idVinculo('ibl'), idVinculo('mlnet')]).size).toBe(4);
    tabelas.catalogos.set(idTrava('ibl'), { id: idTrava('ibl'), tipo: 'ixc_trava', dados: { inicio: '2026-11-12T10:00:00Z' } });
    expect(await comTrava(db, 'ibl', async () => 'ok', () => Date.parse('2026-11-12T10:20:00Z'))).toBe('ok');
  });

  const contexto = (admin: boolean, db = bancoFalso({ catalogos: CATALOGOS }).db) => ({ userId: 'u1', supabase: { ...db, rpc: async () => ({ data: admin, error: null }) } });
  it('só admin: simulação, gravação e vínculo recusam quem não é admin', async () => {
    for (const fn of [simularSincronizacaoIxc, gravarSincronizacaoIxc, confirmarVinculoIxc] as any[]) {
      await expect(fn.handler({ context: contexto(false), data: { acesso: 'ibl', assinatura: 'x', pares: [] } })).rejects.toThrow(/administrador/);
    }
  });

  it('travas separadas: despesas e recebimentos gravam pela gravação manual; trava desligada recusa a chamada', async () => {
    expect(GRAVACAO_IXC).toEqual({ despesas: true, receitas: true });
    expect(MODO_SOMENTE_SIMULACAO).toBe(false);
    expect([podeGravar('fn_apagar'), podeGravar('fn_areceber_baixas')]).toEqual([true, true]);
    vi.stubGlobal('fetch', ixcFalso({ fn_apagar: [tit('1')], fornecedor: FORNECEDORES, planejamento_analitico: PLANOS_IXC }));
    vi.stubEnv('IXC_URL', ENV.IXC_URL); vi.stubEnv('IXC_USER_ID', ENV.IXC_USER_ID); vi.stubEnv('IXC_TOKEN', ENV.IXC_TOKEN);
    const { db, tabelas } = bancoFalso({ catalogos: [...CATALOGOS, VINCULO_OK] });
    const sim = await (simularSincronizacaoIxc as any).handler({ context: contexto(true, db), data: { acesso: 'ibl' } });
    expect(sim.operacoes[0]).not.toHaveProperty('dados'); // a tela recebe só o resumo das operações
    expect(tabelas.movimentos.size).toBe(0); // a simulação não grava
    expect(await (gravarSincronizacaoIxc as any).handler({ context: contexto(true, db), data: { acesso: 'ibl', assinatura: sim.assinatura } })).toEqual({ gravadas: 1, falhas: [] });
    expect([...tabelas.movimentos.keys()]).toEqual(['ixc-ibl-fn_apagar-1']);
    expect(tabelas.catalogos.has(idTrava('ibl'))).toBe(false);
    // vínculo já concluído neste acesso: a confirmação é recusada pela regra, não pela trava
    await expect((confirmarVinculoIxc as any).handler({ context: contexto(true, db), data: { acesso: 'ibl', pares: [] } })).rejects.toThrow(/já foi concluído/);
    expect(() => exigirGravacaoLiberada(true)).toThrow(MENSAGEM_MODO_TESTE);
    expect(() => exigirGravacaoLiberada(false)).not.toThrow();
    vi.unstubAllGlobals(); vi.unstubAllEnvs();
  });

  it('gravação (quando liberada) refaz a simulação e recusa se a assinatura mudou', async () => {
    const { db, tabelas } = bancoFalso({ catalogos: [...CATALOGOS, VINCULO_OK] });
    const buscar = ixcFalso({ fn_apagar: [tit('1')], fornecedor: FORNECEDORES, planejamento_analitico: PLANOS_IXC });
    await expect(gravarSincronizacao(db, 'ibl', 'velha', ENV, buscar)).rejects.toThrow(/mudou desde a simulação/);
    expect(tabelas.movimentos.size).toBe(0);
    const p = await planoDoAcesso(db, 'ibl', ENV, buscar);
    expect(await gravarSincronizacao(db, 'ibl', p.assinatura, ENV, buscar)).toEqual({ gravadas: 1, falhas: [] });
    expect(tabelas.movimentos.has(idDeterministico('ibl', 'fn_apagar', '1'))).toBe(true);
    expect(tabelas.catalogos.has(idTrava('ibl'))).toBe(false);
  });

  it('simulação: títulos por filial e por status, e detalhe (fornecedor, valor, vencimento, filial) em cada lista', async () => {
    expect(estatisticasDosTitulos([tit('1'), tit('2', { filial_id: '7', status: 'F' }), tit('3', { filial_id: '11', status: 'P' }), tit('4', { filial_id: '7', status: 'C' }), tit('5', { filial_id: '', status: '' })])).toEqual({
      titulosLidos: 5,
      porFilial: [{ filial: '(vazia)', quantidade: 1 }, { filial: '1', quantidade: 1 }, { filial: '7', quantidade: 2 }, { filial: '11', quantidade: 1 }],
      porStatus: { A: 1, P: 1, F: 1, C: 1, '(vazio)': 1 },
    });
    const lig = mov('pl-9', { dataPagamento: '2026-11-09', ixc: { acesso: 'ibl', recurso: 'fn_apagar', id: '9', documento: '', sincronizadoEm: 'x' } });
    const { db } = bancoFalso({ movimentos: [lig], catalogos: [...CATALOGOS, VINCULO_OK] });
    const p = await planoDoAcesso(db, 'ibl', ENV, ixcFalso({ fn_apagar: [tit('1'), tit('2', { filial_id: '13' }), tit('9', { status: 'C', filial_id: '7' })], fornecedor: FORNECEDORES, planejamento_analitico: PLANOS_IXC }));
    expect(p.estatisticas).toEqual({ titulosLidos: 3, porFilial: [{ filial: '1', quantidade: 1 }, { filial: '7', quantidade: 1 }, { filial: '13', quantidade: 1 }], porStatus: { A: 2, P: 0, F: 0, C: 1 } });
    expect(p.operacoes.find(o => o.ixcId === '1')!.detalhe).toEqual({ fornecedor: 'Equatorial Energia', valor: 100, vencimento: '2026-11-10', filial: '1' });
    expect(p.pendencias[0]!.detalhe).toEqual({ fornecedor: 'Equatorial Energia', valor: 100, vencimento: '2026-11-10', filial: '13' });
    expect(p.conflitos[0]!.detalhe).toEqual({ fornecedor: 'Equatorial Energia', valor: 100, vencimento: '2026-11-10', filial: '7' });
  });

  it('coluna Pagamento: parcial no IXC e motivo do cancelamento; histórico "por IXC"', () => {
    expect(colunaPagamento({ situacaoPagamento: 'pendente', ixcParcial: { valorPago: 40 } } as any)).toMatchObject({ rotulo: 'Pendente · parcial no IXC', motivo: expect.stringMatching(/^Pagamento parcial no IXC: R\$\s40,00 já pago$/) });
    expect(colunaPagamento({ situacaoPagamento: 'cancelada', motivoCancelamento: MOTIVO_CANCELAMENTO_IXC } as any)).toMatchObject({ chave: 'cancelada', motivo: MOTIVO_CANCELAMENTO_IXC });
    expect(alteradoPeloIxc({ acao: 'INSERT', depois: { alteradoPor: 'IXC' } })).toBe(true);
    expect(alteradoPeloIxc({ acao: 'UPDATE', antes: { alteradoPor: 'IXC', ixc: { sincronizadoEm: 'a' } }, depois: { alteradoPor: 'IXC', ixc: { sincronizadoEm: 'b' } } })).toBe(true);
    // edição de um usuário depois da sincronização: a marca continua, mas não é do IXC
    expect(alteradoPeloIxc({ acao: 'UPDATE', antes: { alteradoPor: 'IXC', ixc: { sincronizadoEm: 'a' }, item: 'x' }, depois: { alteradoPor: 'IXC', ixc: { sincronizadoEm: 'a' }, item: 'y' } })).toBe(false);
  });

  it('conversões e descrição parecida', () => {
    expect([dataIxc('2026-11-05 00:00:00'), dataIxc('05/11/2026'), dataIxc('0000-00-00'), dataIxc('')]).toEqual(['2026-11-05', '2026-11-05', '', '']);
    expect([valorIxc('1234.56'), valorIxc('45,50'), valorIxc('1.234,56'), valorIxc('x')]).toEqual([1234.56, 45.5, 1234.56, 0]);
    expect(descricaoParecida('ENERGIA EQUATORIAL', 'Equatorial Energia - conta')).toBe(true);
    expect(descricaoParecida('ALUGUEL', 'Equatorial Energia')).toBe(false);
    expect(CORTE_IXC).toBe('2026-11-01');
  });

  it('tela (só admin): botão por acesso, resumo, vínculo pré-marcado, revisão e confirmação', async () => {
    const { container } = render(<IxcSincronizacaoAdmin isAdmin={false} />);
    expect(container.innerHTML).toBe('');
    cleanup();
    (simularSincronizacaoIxc as any).nome = 'simular'; (confirmarVinculoIxc as any).nome = 'vincular'; (gravarSincronizacaoIxc as any).nome = 'gravar';
    sb.resultados.simular = {
      acesso: 'ibl', completo: true, vinculoConcluido: false, operacoes: [], pendencias: [{ recurso: 'fn_apagar', ixcId: '5', descricao: 'Fornecedor X', motivo: 'Filial 13 fora da lista do acesso' }],
      conflitos: [], avisos: [], assinatura: '0-x', resumo: { criar: 0, atualizar: 0, pagar: 0, cancelar: 0, pendencias: 1, conflitos: 0 },
      vinculo: {
        pares: [{ ixcId: '1', descricao: 'Equatorial Energia', valor: 100, vencimento: '2026-11-10', empresa: 'IBL', documento: 'D1', appId: 'pl-1', versao: 'v0', descricaoApp: 'ENERGIA EQUATORIAL' }],
        revisao: [{ ixcId: '2', descricao: 'Link', valor: 50, vencimento: '2026-11-12', empresa: 'NET PARA', documento: '', candidatos: [{ appId: 'pl-2', versao: 'v0', descricao: 'LINK FIBRA' }, { appId: 'pl-3', versao: 'v1', descricao: 'LINK BACKUP' }] }],
        soNoIxc: [{ ixcId: '3', descricao: 'Novo', valor: 77, vencimento: '2026-11-10', empresa: 'IBL', documento: '' }], soNoApp: [],
      },
    };
    sb.resultados.vincular = { gravadas: 2, falhas: [], concluido: true };
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<IxcSincronizacaoAdmin isAdmin gravacao={{ despesas: true, receitas: false }} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Simular IXC IBL / NET PARA' })); });
    expect(sb.chamadas.find(c => c[0] === 'simular')).toEqual(['simular', { data: { acesso: 'ibl', periodo: { de: '2026-11-01', ate: null } } }]); // a leitura da agenda ao abrir a tela também passa pelo mock
    expect(document.querySelector('[data-resumo="Pendências"]')!.textContent).toBe('Pendências1');
    expect((screen.getByLabelText('Vincular Equatorial Energia') as HTMLInputElement).checked).toBe(true);
    fireEvent.change(screen.getByLabelText('Lançamento do app para Link'), { target: { value: 'pl-3' } });
    expect(document.querySelector('[data-so-ixc]')!.textContent).toMatch(/Só no IXC: 1/);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Confirmar vínculo e concluir/ })); });
    expect(sb.chamadas.find(c => c[0] === 'vincular')).toEqual(['vincular', { data: { acesso: 'ibl', pares: [{ ixcId: '1', appId: 'pl-1', versao: 'v0' }, { ixcId: '2', appId: 'pl-3', versao: 'v1' }] } }]);
    expect(document.querySelector('[data-resultado-sinc]')!.textContent).toMatch(/2 par\(es\) gravado\(s\)\. Vínculo concluído\./);
  });

  it('tela em modo de teste (padrão): só "Simular"; sem Gravar nem Confirmar vínculo; aviso; estatísticas e listas com os 20 primeiros', async () => {
    (simularSincronizacaoIxc as any).nome = 'simular';
    const det = (i: number) => ({ fornecedor: `Fornecedor ${i}`, valor: 10 + i, vencimento: '2026-11-10', filial: String((i % 3) + 1) });
    const criar = Array.from({ length: 25 }, (_, i) => ({ tipo: 'criar', id: `ixc-ibl-fn_apagar-${i}`, recurso: 'fn_apagar', ixcId: String(i), descricao: `Título ${i}`, valor: 10 + i, versao: null, detalhe: det(i) }));
    sb.resultados.simular = {
      acesso: 'ibl', completo: true, vinculoConcluido: false, assinatura: 'x',
      operacoes: [...criar, { tipo: 'pagar', id: 'pl-1', recurso: 'fn_apagar', ixcId: '900', descricao: 'Pago no IXC', valor: 50, versao: 'v1', detalhe: det(900) }],
      pendencias: [{ recurso: 'fn_apagar', ixcId: '5', descricao: 'Fornecedor X', motivo: 'Filial 13 fora da lista do acesso', detalhe: { fornecedor: 'Fornecedor X', valor: 77, vencimento: '2026-11-12', filial: '13' } }],
      conflitos: [{ id: 'pl-2', ixcId: '6', descricao: 'ENERGIA', motivo: 'Pago ou conciliado no app; em aberto no IXC', detalhe: det(6) }],
      avisos: [], resumo: { criar: 25, atualizar: 0, pagar: 1, cancelar: 0, pendencias: 1, conflitos: 1 },
      estatisticas: { titulosLidos: 28, porFilial: [{ filial: '1', quantidade: 20 }, { filial: '7', quantidade: 8 }], porStatus: { A: 25, P: 0, F: 1, C: 2 } },
      vinculo: { pares: [{ ixcId: '1', descricao: 'Equatorial', valor: 100, vencimento: '2026-11-10', empresa: 'IBL', documento: 'D1', fornecedor: 'Equatorial Energia', filial: '1', appId: 'pl-1', versao: 'v0', descricaoApp: 'ENERGIA' }], revisao: [], soNoIxc: [], soNoApp: [] },
    };
    render(<IxcSincronizacaoAdmin isAdmin gravacao={{ despesas: false, receitas: false }} />);
    expect(screen.queryByRole('button', { name: /Sincronizar IXC/ })).toBeNull();
    expect(document.querySelector('[data-trava="despesas"]')!.textContent).toBe('Despesas (contas a pagar): só simulação, não são gravadas');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Simular IXC ML NET' })); });
    expect(sb.chamadas.filter(c => c[0] === 'simular').at(-1)).toEqual(['simular', { data: { acesso: 'mlnet', periodo: { de: '2026-11-01', ate: null } } }]);
    // nada que grave aparece; aviso do modo de teste
    expect(screen.queryByRole('button', { name: /Gravar sincronização/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Confirmar vínculo e concluir/ })).toBeNull();
    expect(document.querySelector('[data-modo-teste]')!.textContent).toBe('Modo de teste: nada é gravado');
    // estatísticas
    expect(document.querySelector('[data-estatisticas]')!.textContent).toMatch(/lidos do IXC: 28/);
    expect(document.querySelector('[data-por-status]')!.textContent).toMatch(/^Por status: A 25 · P 0 · F 1 · C 2/);
    expect([...document.querySelectorAll('[data-filial]')].map(tr => tr.textContent)).toEqual(['120', '78']);
    // listas: 20 primeiros, com fornecedor, valor, vencimento e filial
    const txt = (e: Element | null) => (e?.textContent ?? '').replace(/\s/g, ' ');
    const listaCriar = document.querySelector('[data-lista="criar"]')!;
    expect(txt(listaCriar.querySelector('p'))).toBe('Criar (25) · primeiros 20');
    expect(listaCriar.querySelectorAll('tbody tr')).toHaveLength(20);
    expect([...listaCriar.querySelectorAll('tbody tr')[0]!.querySelectorAll('td')].map(txt)).toEqual(['Fornecedor 0', 'R$ 10,00', '10/11/2026', '1', 'Título 0']);
    expect(document.querySelectorAll('[data-lista="pagar"] tbody tr')).toHaveLength(1);
    expect(document.querySelector('[data-lista="cancelar"]')).toBeNull();
    expect([...document.querySelectorAll('[data-lista="pendencias"] tbody td')].map(txt)).toEqual(['Fornecedor X', 'R$ 77,00', '12/11/2026', '13', 'Fornecedor X: Filial 13 fora da lista do acesso']);
    expect(txt(document.querySelector('[data-lista="conflitos"] tbody tr td:last-child'))).toBe('ENERGIA: Pago ou conciliado no app; em aberto no IXC');
    expect([...document.querySelectorAll('[data-par="1"] td')].slice(1).map(txt)).toEqual(['Equatorial', 'ENERGIA', 'Equatorial Energia', 'R$ 100,00', '10/11/2026', '1', 'IBL']);
  });
});

describe('IXC · leituras, apoio sem permissão, segunda busca de pares e só no IXC por mês', () => {
  /** IXC simulado que responde conforme o filtro (qtype/query), para testar o formato da data. */
  const ixcPorFiltro = (f: (rec: string, corpo: any) => any): Buscar => async (url, init) => {
    const rec = recursoDaChamada(url); const corpo = parametrosDaChamada(url, init);
    const r = f(rec, corpo);
    if (r && typeof r.status === 'number') return { ok: r.status < 400, status: r.status, headers: { get: () => r.ct ?? 'text/html' }, text: async () => r.corpo ?? '' };
    const lista = r ?? [];
    const pagina = Number(corpo.page) || 1; const rp = Number(corpo.rp) || 1000;
    return { ok: true, status: 200, text: async () => JSON.stringify(Array.isArray(lista) ? { total: String(lista.length), registros: respostaListagem(lista, corpo) } : lista) };
  };
  const banco = () => bancoFalso({ catalogos: [...CATALOGOS, VINCULO_OK] }).db;

  it('cada leitura com resultado e erro (HTTP + texto mascarado); fn_apagar com DD/MM/AAAA falhando usa AAAA-MM-DD', async () => {
    const buscar = ixcPorFiltro((rec, c) => {
      if (rec === 'fn_apagar') return c.query.includes('/') ? { status: 500, corpo: '<html><style>x{}</style><p>Erro ao filtrar ixc.exemplo.invalid data_vencimento</p></html>' } : [tit('1')];
      if (rec === 'fornecedor') return FORNECEDORES;
      if (rec === 'planejamento_analitico') return PLANOS_IXC;
      return [];
    });
    const p = await planoDoAcesso(banco(), 'ibl', { IXC_URL: 'https://ixc.exemplo.invalid', IXC_USER_ID: '59', IXC_TOKEN: '59:tokensecreto0123456789abcdef' }, buscar);
    const ap = p.leituras.filter(l => l.recurso === 'fn_apagar');
    expect(ap).toEqual([
      { recurso: 'fn_apagar', papel: 'principal', formato: 'DD/MM/AAAA', resultado: 'erro', erro: 'fn_apagar: HTTP 500: Erro ao filtrar HOST data_vencimento' },
      { recurso: 'fn_apagar', papel: 'principal', resultado: 'ok', quantidade: 1, completo: true, formato: 'AAAA-MM-DD', campos: [], camposDe: 'títulos pagos (F): 0' },
    ]);
    expect(p.estatisticas.titulosLidos).toBe(1);
    expect(p.completo).toBe(true);
    expect(p.leituras.find(l => l.recurso === 'fornecedor')).toEqual({ recurso: 'fornecedor', papel: 'apoio', resultado: 'ok', quantidade: 2, completo: true });
    expect(JSON.stringify(p.leituras)).not.toMatch(/ixc\.exemplo|tokensecreto/);
  });

  it('fn_apagar falha nos dois formatos: 0 títulos, leitura incompleta e os dois erros visíveis (o caso "0 títulos" da IBL)', async () => {
    const buscar = ixcPorFiltro(rec => (rec === 'fn_apagar' ? { status: 200, ct: 'text/html', corpo: '<h1>Filtro inválido</h1>' } : []));
    const p = await planoDoAcesso(banco(), 'ibl', ENV, buscar);
    expect(p.estatisticas.titulosLidos).toBe(0);
    expect(p.completo).toBe(false);
    expect(p.leituras.filter(l => l.recurso === 'fn_apagar').map(l => [l.formato, l.resultado, l.erro])).toEqual([
      ['DD/MM/AAAA', 'erro', 'fn_apagar: resposta não é JSON: Filtro inválido'], ['AAAA-MM-DD', 'erro', 'fn_apagar: resposta não é JSON: Filtro inválido'],
    ]);
  });

  it('apoio sem permissão (fornecedor, plano analítico): segue sem os nomes; plano sem nome vira pendência; leitura continua completa', async () => {
    const sem = { type: 'error', message: 'Usuário sem permissão para este recurso' };
    const buscar = ixcPorFiltro(rec => (rec === 'fn_apagar' ? [tit('1', { obs: 'CONTA DE LUZ' })] : rec === 'fornecedor' || rec === 'planejamento_analitico' ? sem : []));
    const p = await planoDoAcesso(banco(), 'ibl', ENV, buscar);
    // contas é lida antes dos recebimentos (a redução por conta caixa precisa do cadastro)
    expect(p.leituras.filter(l => l.papel === 'apoio' && l.recurso !== 'fn_areceber_baixas')).toEqual(expect.arrayContaining([
      { recurso: 'contas', papel: 'apoio', resultado: 'ok', quantidade: 0, completo: true },
      { recurso: 'fornecedor', papel: 'apoio', resultado: 'erro', erro: 'fornecedor: o IXC recusou a consulta: Usuário sem permissão para este recurso', semPermissao: true },
      { recurso: 'planejamento_analitico', papel: 'apoio', resultado: 'erro', erro: 'planejamento_analitico: o IXC recusou a consulta: Usuário sem permissão para este recurso', semPermissao: true },
    ]));
    expect(p.completo).toBe(true);
    // sem o nome do plano no IXC, o de-para pelo id (10 → Energia) continua valendo
    expect(p.operacoes.map(o => [o.ixcId, o.dados.planoContas])).toEqual([['1', 'Energia']]);
    expect(p.planos).toMatchObject({ campo: 'id_conta', nomesDisponiveis: false, linhas: [{ id: '10', nomeIxc: '', quantidade: 1, exemplo: 'CONTA DE LUZ', dePara: { planoContas: 'Energia' } }] });
  });

  it('segunda busca: casos reais da ML NET (vencimento até 10 dias ou descrição muito parecida no mesmo mês) vão para a revisão, nunca para criar', async () => {
    const ml = (id: string, item: string, valor: number, venc: string) => mov(id, { item, valor, dataVencimento: venc, empresaNome: 'ML NET' });
    const app = [
      ml('a1', 'LOTEAMENTO JARDIM AMERICA QD 73 LOTE 24', 317.58, '2026-11-15'),   // 5 dias
      ml('a2', 'MENSALIDADE DIRECTCALL 0800 NOVEMBRO', 259.00, '2026-11-25'),      // 20 dias, mesmo mês, descrição muito parecida
      ml('a3', 'AGUA COSANPA', 119.10, '2026-11-13'),                             // 3 dias
      ml('a4', 'PONTO FLIT', 199.00, '2026-11-02'),                               // 8 dias
      ml('a5', 'OUTRA DESPESA', 50.00, '2026-11-25'),                             // 20 dias e descrição diferente: não casa
      ml('a6', 'MENSALIDADE DIRECTCALL 0800', 259.00, '2026-12-05'),              // outro mês e mais de 10 dias do título de 05/11
    ];
    const t = (id: string, obs: string, valor: string, venc: string) => tit(id, { filial_id: '1', obs, id_fornecedor: '', valor, data_vencimento: venc });
    const db = bancoFalso({ movimentos: app, catalogos: CATALOGOS }).db;
    const p = await planoDoAcesso(db, 'mlnet', ENV, ixcFalso({ fn_apagar: [
      t('1', 'LOTEAMENTO JARDIM AMERICA QD 73 LOTE 24', '317.58', '2026-11-10'), t('2', 'MENSALIDADE DIRECTCALL 0800', '259.00', '2026-11-05'),
      t('3', 'ABASTECIMENTO DE AGUA', '119.10', '2026-11-10'), t('4', 'PONTO FLIT', '199.00', '2026-11-10'),
      t('5', 'SEM PAR', '50.00', '2026-11-05'), t('6', 'DEZEMBRO SEM PAR', '80.00', '2026-12-20'),
    ], fornecedor: [], planejamento_analitico: PLANOS_IXC }));
    const v = p.vinculo!;
    expect(v.pares).toEqual([]);
    expect(v.revisao.map(r => [r.ixcId, r.aproximado, r.candidatos.map(c => [c.appId, c.vencimento, c.descricao])])).toEqual([
      ['1', true, [['a1', '2026-11-15', 'LOTEAMENTO JARDIM AMERICA QD 73 LOTE 24']]],
      ['2', true, [['a2', '2026-11-25', 'MENSALIDADE DIRECTCALL 0800 NOVEMBRO']]],
      ['3', true, [['a3', '2026-11-13', 'AGUA COSANPA']]],
      ['4', true, [['a4', '2026-11-02', 'PONTO FLIT']]],
    ]);
    expect(v.soNoIxc.map(x => x.ixcId)).toEqual(['5', '6']);
    expect(v.soNoApp.map(x => x.appId).sort()).toEqual(['a5', 'a6']);
    expect(v.soNoIxcPorMes).toEqual([{ mes: '2026-11', quantidade: 1 }, { mes: '2026-12', quantidade: 1 }]);
    expect(p.operacoes).toEqual([]); // vínculo não concluído: nada é criado
  });

  it('auxiliares: dias entre datas, descrição muito parecida e contagem por mês', () => {
    expect(diasEntre('2026-11-10', '2026-11-20')).toBe(10);
    expect(diasEntre('', '2026-11-20')).toBe(Infinity);
    expect(descricaoMuitoParecida('MENSALIDADE DIRECTCALL 0800', 'MENSALIDADE DIRECTCALL 0800 NOVEMBRO')).toBe(true);
    expect(descricaoMuitoParecida('ABASTECIMENTO DE AGUA', 'AGUA COSANPA')).toBe(false);
    expect(descricaoMuitoParecida('PONTO', 'PONTO')).toBe(true);
    expect(porMesDeVencimento([{ vencimento: '2026-12-01' }, { vencimento: '2026-11-03' }, { vencimento: '2026-11-30' }, { vencimento: '' }]))
      .toEqual([{ mes: '(sem data)', quantidade: 1 }, { mes: '2026-11', quantidade: 2 }, { mes: '2026-12', quantidade: 1 }]);
  });

  it('tela: leituras com erro, aviso das leituras de apoio, de-para, revisão lado a lado e só no IXC por mês', async () => {
    (simularSincronizacaoIxc as any).nome = 'simular';
    sb.resultados.simular = {
      acesso: 'mlnet', completo: true, completoBaixas: true, vinculoConcluido: false, assinatura: 'x', operacoes: [], pendencias: [], conflitos: [], avisos: [],
      resumo: { criar: 0, atualizar: 0, pagar: 0, cancelar: 0, pendencias: 0, conflitos: 0 },
      estatisticas: { titulosLidos: 3, porFilial: [{ filial: '1', quantidade: 3 }], porStatus: { A: 3, P: 0, F: 0, C: 0 } },
      leituras: [
        { recurso: 'fn_apagar', papel: 'principal', formato: 'DD/MM/AAAA', resultado: 'erro', erro: 'fn_apagar: HTTP 500: Erro' },
        { recurso: 'fn_apagar', papel: 'principal', formato: 'AAAA-MM-DD', resultado: 'ok', quantidade: 3, completo: true },
        { recurso: 'fornecedor', papel: 'apoio', resultado: 'erro', erro: 'fornecedor: o IXC recusou a consulta: sem permissão', semPermissao: true },
        { recurso: 'fn_areceber', papel: 'principal', formato: 'status R, pagamento_data DD/MM/AAAA', resultado: 'ok', quantidade: 2, completo: true,
          campos: [{ campo: 'id' }, { campo: 'id_conta', valores: [{ valor: '3', quantidade: 2 }] }, { campo: 'tipo_recebimento', valores: [{ valor: 'Gateway', quantidade: 2 }] }] },
      ],
      dePara: [{ filial: '1', nome: 'Capanema', empresa: 'ML NET', filialApp: 'Filial - Capanema', titulos: 3, noDePara: true }, { filial: '99', nome: '', empresa: '', filialApp: '', titulos: 1, noDePara: false }],
      vinculo: {
        pares: [], soNoApp: [], soNoIxc: [{ ixcId: '9', descricao: 'X', valor: 1, vencimento: '2026-12-01', empresa: 'ML NET', documento: '', fornecedor: '', filial: '1' }],
        soNoIxcPorMes: [{ mes: '2026-11', quantidade: 4 }, { mes: '2026-12', quantidade: 1 }],
        revisao: [{ ixcId: '4', descricao: 'PONTO FLIT', valor: 199, vencimento: '2026-11-10', empresa: 'ML NET', documento: '', fornecedor: '', filial: '1', aproximado: true, candidatos: [{ appId: 'a4', versao: 'v0', descricao: 'PONTO FLIT', vencimento: '2026-11-02', valor: 199 }] }],
      },
    };
    render(<IxcSincronizacaoAdmin isAdmin />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Simular IXC ML NET' })); });
    const t = (e: Element | null) => (e?.textContent ?? '').replace(/\s/g, ' ');
    expect([...document.querySelectorAll('[data-leitura="fn_apagar|DD/MM/AAAA"] td')].map(t)).toEqual(['Contas a pagar (fn_apagar)', 'principal', 'DD/MM/AAAA', 'erro', 'fn_apagar: HTTP 500: Erro']);
    expect([...document.querySelectorAll('[data-leitura="fornecedor"] td')].map(t)).toEqual(['Fornecedor', 'apoio (nomes)', '—', 'sem permissão', 'fornecedor: o IXC recusou a consulta: sem permissão']);
    // campos que vieram nos títulos: nomes e valores dos campos de código
    const campos = document.querySelector('[data-campos-leitura="fn_areceber"]')!;
    expect(t(campos.querySelector('summary'))).toContain('(status R, pagamento_data DD/MM/AAAA): 3');
    expect(t(campos)).toContain('id, id_conta, tipo_recebimento');
    expect([...campos.querySelectorAll('tbody tr')].map(t)).toEqual(['id_conta3 (2)', 'tipo_recebimentoGateway (2)']);
    expect(t(document.querySelector('[data-aviso-apoio="fornecedor"]')).replace(/\s+/g, ' ').trim()).toBe('Fornecedor: sem permissão; a simulação seguiu sem esses nomes. É preciso liberar a consulta do cadastro "Fornecedor" no grupo do usuário da API no IXC.');
    expect([...document.querySelectorAll('[data-de-para-filial="1"] td')].map(t)).toEqual(['1', 'Capanema', 'ML NET', 'Filial - Capanema', '3']);
    expect([...document.querySelectorAll('[data-de-para-filial="99"] td')].map(t)).toEqual(['99', '(fora do de-para)', '—', '(vazia)', '1']);
    const rev = document.querySelector('[data-revisao-item="4"]')!;
    expect(rev.querySelector('[data-aproximado]')).not.toBeNull();
    expect([...rev.querySelectorAll('[data-lado="ixc"] td')].map(t)).toEqual(['IXC', '10/11/2026', 'PONTO FLIT', 'R$ 199,00']);
    expect([...rev.querySelectorAll('[data-lado="app"] td')].map(t)).toEqual(['App', '02/11/2026', 'PONTO FLIT', 'R$ 199,00']);
    expect(t(document.querySelector('[data-so-ixc-por-mes]'))).toBe('Só no IXC por mês de vencimento: 11/2026: 4 · 12/2026: 1');
  });
});

describe('IXC · filial com sufixo, corte sem fim, vínculo manual, IP na leitura e recebimentos', () => {
  const ixcPorFiltro = (f: (rec: string, corpo: any) => any): Buscar => async (url, init) => {
    const rec = recursoDaChamada(url); const corpo = parametrosDaChamada(url, init);
    const r = f(rec, corpo);
    if (r && typeof r.status === 'number') return { ok: r.status < 400, status: r.status, headers: { get: () => r.ct ?? 'text/html' }, text: async () => r.corpo ?? '' };
    const lista = r ?? [];
    const pagina = Number(corpo.page) || 1; const rp = Number(corpo.rp) || 1000;
    return { ok: true, status: 200, text: async () => JSON.stringify(Array.isArray(lista) ? { total: String(lista.length), registros: respostaListagem(lista, corpo) } : lista) };
  };
  const bancoOk = () => bancoFalso({ catalogos: [...CATALOGOS, VINCULO_OK] }).db;

  it('filial: procura primeiro o nome completo com sufixo ("Filial - Paragominas (IBL)") e só depois sem sufixo', () => {
    expect(filialDoApp('ibl', '6', [])).toEqual({ filial: 'Filial - Paragominas (IBL)', encontrada: true, aDefinir: false });
    expect(filialDoApp('ibl', '2', [])).toMatchObject({ filial: 'Filial - Imperatriz (IBL)' });
    expect(filialDoApp('ibl', '7', [])).toMatchObject({ filial: 'Filial - Paragominas (NET PARA)' });
    expect(filialDoApp('ibl', '11', [])).toMatchObject({ filial: 'Filial - IBL NET CONTEUDOS DIGITAIS LTDA', encontrada: true });
    expect(filialDoApp('ibl', '12', [])).toEqual({ filial: 'Filial - Paragominas (ER DE ABREU)', encontrada: true, aDefinir: false });
    // sem a forma com sufixo no cadastro: usa a forma sem sufixo
    definirFiliaisRemovidas({ 'NET PARA': ['Filial - Paragominas (NET PARA)'] });
    try {
      const bancos = [{ id: 1, nome: 'Conta NP', empresaNome: 'NET PARA', filial: 'Filial - Paragominas', ativa: true }] as any;
      expect(filialDoApp('ibl', '7', bancos)).toMatchObject({ filial: 'Filial - Paragominas', encontrada: true });
    } finally { definirFiliaisRemovidas({}); }
  });

  it('corte: títulos a partir de 01/11/2026, sem limite de mês final (só ">=" no filtro, sem data final)', async () => {
    const pedidos: any[] = [];
    const buscar = ixcPorFiltro((rec, c) => {
      if (rec === 'fn_apagar') { pedidos.push(c); return [tit('1', { data_vencimento: '2027-06-30' }), tit('2', { data_vencimento: '2026-11-01' })]; }
      return rec === 'fornecedor' ? FORNECEDORES : rec === 'planejamento_analitico' ? PLANOS_IXC : [];
    });
    // horizonte de 12 meses gravado: o teste é sobre o corte sem limite de mês final, não sobre a janela padrão de 3 meses
    const p = await planoDoAcesso(bancoFalso({ catalogos: [...CATALOGOS, VINCULO_OK, { id: 'h12', tipo: 'ixc_horizonte', dados: { meses: 12 } }] }).db, 'ibl', ENV, buscar);
    expect(pedidos[0]).toMatchObject({ qtype: 'fn_apagar.data_vencimento', query: '01/11/2026', oper: '>=' });
    expect(pedidos.every(c => !c.grid_param)).toBe(true);
    expect(p.operacoes.map(o => [o.ixcId, o.dados.dataVencimento]).sort()).toEqual([['1', '2027-06-30'], ['2', '2026-11-01']]);
  });

  it('vínculo manual: "Só no IXC" × "Só no app" da mesma empresa; grava com o par marcado manual; outra empresa é recusada', async () => {
    const ml = (id: string, item: string, valor: number, venc: string, empresa = 'ML NET') => mov(id, { item, valor, dataVencimento: venc, empresaNome: empresa });
    const app = [ml('a1', 'LOTE 24 JD AMERICA PARCELA', 317.58, '2026-12-28'), ml('a4', 'RELOGIO ELETRONICO MENSAL', 199.00, '2026-11-25'), ml('a9', 'OUTRA', 5, '2026-11-02', 'IBL NET')];
    const t = (id: string, obs: string, valor: string, venc: string) => tit(id, { filial_id: '1', obs, id_fornecedor: '', valor, data_vencimento: venc });
    const { db, tabelas } = bancoFalso({ movimentos: app, catalogos: CATALOGOS });
    const p = await planoDoAcesso(db, 'mlnet', ENV, ixcFalso({ fn_apagar: [t('1', 'LOTEAMENTO JARDIM AMERICA QD 73 LOTE 24', '317.58', '2026-11-10'), t('4', 'PONTO FLIT', '199.00', '2026-11-10')], fornecedor: [], planejamento_analitico: PLANOS_IXC }));
    const v = p.vinculo!;
    expect(v.soNoIxc.map(x => x.ixcId)).toEqual(['1', '4']);          // nem a primeira nem a segunda busca casaram
    expect(candidatosManuais(v, v.soNoIxc[0]!).map(a => a.appId).sort()).toEqual(['a1', 'a4']); // só ML NET
    expect(candidatosManuais(v, v.soNoIxc[0]!, '317,58').map(a => a.appId)).toEqual(['a1']);
    expect(candidatosManuais(v, v.soNoIxc[0]!, '25/11/2026').map(a => a.appId)).toEqual(['a4']);
    expect(candidatosManuais(v, v.soNoIxc[0]!, 'relogio').map(a => a.appId)).toEqual(['a4']);
    expect(parManualValido(v, '1', 'a9')).toBeNull(); // empresa diferente
    const r = await confirmarPares(db, 'mlnet', p, [{ ixcId: '1', appId: 'a1', versao: 'v0', manual: true }, { ixcId: '4', appId: 'a4', versao: 'v0', manual: true }], '2026-11-12T11:00:00Z');
    expect(r).toEqual({ gravadas: 2, falhas: [], concluido: true });
    expect(tabelas.movimentos.get('a1')!.dados.ixc).toMatchObject({ acesso: 'mlnet', recurso: 'fn_apagar', id: '1' });
    // sem a marca "manual", o mesmo par (não proposto) é recusado
    const { db: db2 } = bancoFalso({ movimentos: app, catalogos: CATALOGOS });
    const p2 = await planoDoAcesso(db2, 'mlnet', ENV, ixcFalso({ fn_apagar: [t('1', 'LOTEAMENTO JARDIM AMERICA QD 73 LOTE 24', '317.58', '2026-11-10')], fornecedor: [], planejamento_analitico: PLANOS_IXC }));
    expect((await confirmarPares(db2, 'mlnet', p2, [{ ixcId: '1', appId: 'a1', versao: 'v0' }])).falhas.map(f => f.motivo)).toEqual(['Par não proposto pela simulação ou repetido']);
    expect((await confirmarPares(db2, 'mlnet', p2, [{ ixcId: '1', appId: 'a9', versao: 'v0', manual: true }])).falhas.map(f => f.motivo)).toEqual(['Par não proposto pela simulação ou repetido']);
  });

  it('IP recusado numa leitura da sincronização: texto padrão, texto original do IXC (mascarado) e IP de saída naquele momento', async () => {
    const buscar = ixcPorFiltro(rec => (rec === 'fn_apagar' ? { type: 'error', message: 'Seu IP não está liberado para efetuar login! (ixc.exemplo.invalid)' } : []));
    const ips = ['198.51.100.1', '198.51.100.2'];
    const p = await planoDoAcesso(bancoOk(), 'ibl', { ...ENV, IXC_URL: 'https://ixc.exemplo.invalid' }, buscar, 'x', async () => ({ ok: true, text: async () => JSON.stringify({ ip: ips.shift() ?? '0.0.0.0' }) }));
    const l = p.leituras.filter(x => x.recurso === 'fn_apagar');
    expect(l[0]!.erro).toBe('fn_apagar: O IXC recusou o IP do servidor do app. É preciso liberar este IP no IXC ou usar um usuário de API sem restrição de IP. Resposta do IXC: "Seu IP não está liberado para efetuar login! (HOST)" IP de saída nesta leitura: 198.51.100.1.');
    expect(l[1]!.erro!.endsWith('IP de saída nesta leitura: 198.51.100.2.')).toBe(true);
  });

  it('recebimentos a) baixas sem filtro de data: filtra a data no app; lê por chave e confere o total', async () => {
    const pedidos: any[] = [];
    const baixas = [...Array.from({ length: 60 }, (_, i) => baixa(`n${200 - i}`, { data: '2026-11-05', documento: `n${200 - i}` })), ...Array.from({ length: 60 }, (_, i) => baixa(`v${100 - i}`, { data: '2026-10-20', documento: `v${100 - i}` }))];
    const buscar = ixcPorFiltro((rec, c) => { if (rec === 'fn_areceber_baixas') { pedidos.push(c); return baixas; } if (rec === 'contas') return [{ id: '5', conta: 'CAIXA LOJA', tipo_conta: 'C' }]; return rec === 'fn_apagar' ? [] : []; });
    const p = await planoDoAcesso(bancoOk(), 'ibl', ENV, buscar);
    expect(pedidos[0]).toMatchObject({ qtype: 'fn_movim_finan.tipo_recebimento', query: 'D', oper: '=', rp: '200', sortname: 'fn_movim_finan.id', sortorder: 'desc' });
    // campo de data (página 1), teste do filtro no IXC (grid_param), leitura por chave e a conferência do total (rp 1)
    expect(pedidos.filter(c => Number(c.rp) !== 1).every(c => Number(c.rp) === 200)).toBe(true); // página de 200 (o IXC aceitou)
    expect(pedidos.at(-1)).toMatchObject({ rp: '1' });
    expect(pedidos[1]).toMatchObject({ grid_param: expect.any(String) });
    expect(p.fonteReceitas).toBe(FONTE_BAIXAS_DINHEIRO);
    expect(p.leituras.find(l => l.recurso === 'fn_areceber_baixas' && l.papel === 'principal')).toMatchObject({ resultado: 'ok', quantidade: 60, completo: true });
    expect(p.recebimentos.antesDoInicio.quantidade).toBe(60); // as 60 de 05/11 são de antes de 15/11: nenhuma vira lançamento
    expect(p.operacoes.filter(o => o.recurso === 'fn_areceber_baixas')).toHaveLength(0);
  });

  it('recebimentos b) baixas com erro do IXC → fn_areceber status R e pagamento_data, tipo "Dinheiro" do título', async () => {
    const erroIxc = { status: 200, ct: 'application/json', corpo: JSON.stringify({ type: 'error', message: 'Ocorreu um erro ao processar. Contate o suporte IXC Soft' }) };
    const pedidos: any[] = [];
    const buscar = ixcPorFiltro((rec, c) => {
      if (rec === 'fn_areceber_baixas') return erroIxc;
      if (rec === 'fn_areceber') { pedidos.push(c); return [
        { id: '77', status: 'R', pagamento_data: '2026-11-06', valor_recebido: '89.90', tipo_recebimento: 'Dinheiro', filial_id: '1', obs: 'Mensalidade', documento: '' },
        { id: '78', status: 'R', pagamento_data: '2026-11-06', valor_recebido: '50.00', tipo_recebimento: 'Boleto', filial_id: '1' },
        { id: '79', status: 'R', pagamento_data: '2026-10-30', valor_recebido: '10.00', tipo_recebimento: 'Dinheiro', filial_id: '1' },
      ]; }
      return [];
    });
    const p = await planoDoAcesso(bancoOk(), 'ibl', ENV, buscar);
    expect(pedidos[0]).toMatchObject({ qtype: 'fn_areceber.pagamento_data', query: '01/11/2026', oper: '>=', grid_param: '[{"TB":"fn_areceber.status","OP":"=","P":"R"}]' });
    expect(p.leituras.filter(l => l.recurso.startsWith('fn_areceber')).map(l => [l.recurso, l.formato, l.resultado, l.erro ?? ''])).toEqual([
      ['fn_areceber_baixas', 'tipo_recebimento = D (fn_movim_finan, 50 por página, POST)', 'erro', 'fn_areceber_baixas: o IXC recusou a consulta: Ocorreu um erro ao processar. Contate o suporte IXC Soft'],
      ['fn_areceber', 'status R, pagamento_data DD/MM/AAAA', 'ok', ''],
    ]);
    // campos que vieram nos títulos (diagnóstico): nomes de todos; valores só dos campos de código, nunca de texto livre
    const campos = p.leituras.find(l => l.recurso === 'fn_areceber' && l.resultado === 'ok')!.campos!;
    expect(campos.map(c => c.campo)).toEqual(['documento', 'filial_id', 'id', 'obs', 'pagamento_data', 'status', 'tipo_recebimento', 'valor_recebido']);
    expect(campos.find(c => c.campo === 'tipo_recebimento')!.valores).toEqual([{ valor: 'Dinheiro', quantidade: 2 }, { valor: 'Boleto', quantidade: 1 }]);
    expect(campos.find(c => c.campo === 'obs')!.valores).toBeUndefined();
    expect(p.fonteReceitas).toBe(FONTE_TITULOS_RECEBIDOS);
    // títulos recebidos não trazem a conta de recebimento: sem conta, não viram dinheiro pela regra da conta caixa
    expect(p.simuladas).toEqual([]);
    expect(p.recebimentos).toMatchObject({ totalBaixas: 0, emContaCaixa: 0, valorTotal: 0, porConta: [], foraDeCaixa: expect.objectContaining({ linhas: 2, valor: 139.9 }) });
  });

  it('recebimentos a) sem campo de data reconhecido nas baixas: a leitura fica com erro (com os campos lidos) e segue para os títulos recebidos', async () => {
    const pedidos: any[] = [];
    const buscar = ixcPorFiltro((rec, c) => {
      if (rec === 'fn_areceber_baixas') { pedidos.push(c); return [{ id: 'x1', valor_total_recebido: '10', conta_: '5', filial_id: '1' }]; }
      return [];
    });
    const p = await planoDoAcesso(bancoOk(), 'ibl', ENV, buscar);
    expect(pedidos).toHaveLength(1);
    const leitura = p.leituras.find(l => l.recurso === 'fn_areceber_baixas')!;
    expect(leitura).toMatchObject({ resultado: 'erro', formato: 'tipo_recebimento = D (fn_movim_finan, 200 por página, POST)' });
    expect(leitura.erro).toMatch(/nenhum campo de data reconhecido/);
    expect(leitura.campos!.map(c => c.campo)).toEqual(['conta_', 'filial_id', 'id', 'valor_total_recebido']);
    expect(p.fonteReceitas).toBe(FONTE_TITULOS_RECEBIDOS);
    expect(p.completoBaixas).toBe(true);
  });
  it('recebimentos: nenhuma leitura funciona → receitas fora e aviso para contatar o suporte do IXC', async () => {
    const buscar = ixcPorFiltro(rec => (rec === 'fn_areceber_baixas' || rec === 'fn_areceber' ? { status: 500, corpo: 'Ocorreu um erro ao processar. Contate o suporte IXC Soft' } : []));
    const p = await planoDoAcesso(bancoOk(), 'ibl', ENV, buscar);
    expect(p.fonteReceitas).toBeNull();
    expect(p.completoBaixas).toBe(false);
    expect(p.avisos.map(a => a.texto)).toContain(AVISO_RECEITAS_SEM_LEITURA);
    expect(p.leituras.filter(l => l.recurso.startsWith('fn_areceber')).map(l => l.formato)).toEqual(['tipo_recebimento = D (fn_movim_finan, 50 por página, POST)', 'status R, pagamento_data DD/MM/AAAA', 'status R, pagamento_data AAAA-MM-DD']);
    expect(p.simuladas.filter(o => o.recurso === 'fn_areceber_baixas')).toEqual([]);
  });

  it('tela: ligar à mão com filtro; o par aparece como "manual" e vai para a confirmação marcado manual', async () => {
    (simularSincronizacaoIxc as any).nome = 'simular'; (confirmarVinculoIxc as any).nome = 'vincular';
    const v: Vinculo = {
      pares: [], revisao: [], soNoIxcPorMes: [{ mes: '2026-11', quantidade: 2 }],
      soNoIxc: [
        { ixcId: '1', descricao: 'LOTEAMENTO JARDIM AMERICA QD 73 LOTE 24', valor: 317.58, vencimento: '2026-11-10', empresa: 'ML NET', documento: '', fornecedor: '', filial: '1' },
        { ixcId: '4', descricao: 'PONTO FLIT', valor: 199, vencimento: '2026-11-10', empresa: 'ML NET', documento: '', fornecedor: '', filial: '1' },
      ],
      soNoApp: [
        { appId: 'a1', descricao: 'LOTE 24 JD AMERICA', valor: 317.58, vencimento: '2026-12-28', empresa: 'ML NET', versao: 'v1' },
        { appId: 'a4', descricao: 'FLIT PONTO ELETRONICO', valor: 199, vencimento: '2026-11-25', empresa: 'ML NET', versao: 'v2' },
        { appId: 'a9', descricao: 'OUTRA EMPRESA', valor: 199, vencimento: '2026-11-25', empresa: 'IBL NET', versao: 'v3' },
      ],
    };
    sb.resultados.simular = { acesso: 'mlnet', completo: true, completoBaixas: true, fonteReceitas: FONTE_BAIXAS_DINHEIRO, vinculoConcluido: false, assinatura: 'x', operacoes: [], pendencias: [], conflitos: [], avisos: [], leituras: [], dePara: [],
      resumo: { criar: 0, atualizar: 0, pagar: 0, cancelar: 0, pendencias: 0, conflitos: 0 }, estatisticas: { titulosLidos: 2, porFilial: [], porStatus: { A: 2, P: 0, F: 0, C: 0 } }, vinculo: v };
    sb.resultados.vincular = { gravadas: 2, falhas: [], concluido: true };
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<IxcSincronizacaoAdmin isAdmin gravacao={{ despesas: true, receitas: false }} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Simular IXC ML NET' })); });
    expect(document.querySelector('[data-fonte-receitas]')!.textContent).toBe(`Recebimentos: lidos por ${FONTE_BAIXAS_DINHEIRO}`);
    fireEvent.click(screen.getByRole('button', { name: 'Ligar à mão LOTEAMENTO JARDIM AMERICA QD 73 LOTE 24' }));
    const opcoes = () => [...document.querySelectorAll('[data-escolha-manual] [data-candidato-manual]')].map(b => b.getAttribute('data-candidato-manual'));
    expect(opcoes()).toEqual(['a1', 'a4']); // a9 é de outra empresa
    fireEvent.change(screen.getByLabelText('Filtrar lançamentos do app para LOTEAMENTO JARDIM AMERICA QD 73 LOTE 24'), { target: { value: '317,58' } });
    expect(opcoes()).toEqual(['a1']);
    fireEvent.click(document.querySelector('[data-candidato-manual="a1"]')!);
    fireEvent.click(screen.getByRole('button', { name: 'Ligar à mão PONTO FLIT' }));
    expect(opcoes()).toEqual(['a4']); // a1 já usado
    fireEvent.click(document.querySelector('[data-candidato-manual="a4"]')!);
    const linhas = [...document.querySelectorAll('[data-par-manual]')].map(tr => [...tr.querySelectorAll('td')].slice(0, 3).map(td => td.textContent));
    expect(linhas).toEqual([['manual', '10/11/2026 · LOTEAMENTO JARDIM AMERICA QD 73 LOTE 24', '28/12/2026 · LOTE 24 JD AMERICA'], ['manual', '10/11/2026 · PONTO FLIT', '25/11/2026 · FLIT PONTO ELETRONICO']]);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Confirmar vínculo e concluir/ })); });
    expect(sb.chamadas.filter(c => c[0] === 'vincular').at(-1)).toEqual(['vincular', { data: { acesso: 'mlnet', pares: [{ ixcId: '1', appId: 'a1', versao: 'v1', manual: true }, { ixcId: '4', appId: 'a4', versao: 'v2', manual: true }] } }]);
  });
});

describe('IXC · falso alarme de IP, datas absurdas, recebimentos por tipo e nome do plano', () => {
  const bancoOk = () => bancoFalso({ catalogos: [...CATALOGOS, VINCULO_OK] }).db;

  it('fn_apagar com "tipo_pix" e "liberado":"S" é lido normalmente (sem falso bloqueio de IP)', async () => {
    const p = await planoDoAcesso(bancoOk(), 'ibl', ENV, ixcFalso({ fn_apagar: [tit('1', { tipo_pix: 'cpf', liberado: 'S', tipo_pagamento: 'Pix' } as any)], fornecedor: FORNECEDORES, planejamento_analitico: PLANOS_IXC }));
    expect(p.leituras.find(l => l.recurso === 'fn_apagar')).toMatchObject({ resultado: 'ok', quantidade: 1 });
    expect(p.operacoes.map(o => o.ixcId)).toEqual(['1']);
  });

  it('vencimento com ano < 2000 ou > 2100 vira contagem "data inválida no IXC" (um agregado), sem criar, sem vínculo e sem cancelar', async () => {
    expect([anoPlausivel('2914-12-19'), anoPlausivel('1999-12-31'), anoPlausivel('2000-01-01'), anoPlausivel('2100-12-31')]).toEqual([false, false, true, true]);
    const lig = mov('pl-7', { ixc: { acesso: 'ibl', recurso: 'fn_apagar', id: '7', documento: '', sincronizadoEm: 'x' } });
    const { db } = bancoFalso({ movimentos: [lig], catalogos: [...CATALOGOS, VINCULO_OK] });
    const p = await planoDoAcesso(db, 'ibl', ENV, ixcFalso({ fn_apagar: [tit('1'), tit('2', { data_vencimento: '2914-12-19' }), tit('7', { data_vencimento: '2914-12-19' })], fornecedor: FORNECEDORES, planejamento_analitico: PLANOS_IXC }));
    expect(p.operacoes.map(o => o.ixcId)).toEqual(['1']); // nem cria o 2 nem cancela o 7 (que veio do IXC)
    expect(p.pendencias).toEqual([]);
    expect(p.datasInvalidas).toEqual({ quantidade: 2, exemplos: [{ ixcId: '2', vencimento: '2914-12-19' }, { ixcId: '7', vencimento: '2914-12-19' }] });
    // primeira sincronização: também fora do vínculo
    const { db: db2 } = bancoFalso({ movimentos: [mov('pl-9', { dataVencimento: '2914-12-19' })], catalogos: CATALOGOS });
    const p2 = await planoDoAcesso(db2, 'ibl', ENV, ixcFalso({ fn_apagar: [tit('2', { data_vencimento: '2914-12-19' })], fornecedor: FORNECEDORES, planejamento_analitico: PLANOS_IXC }));
    expect(p2.vinculo!.soNoIxc).toEqual([]);
    expect(p2.vinculo!.revisao).toEqual([]);
  });

  it('recebimentos (fn_areceber status R): quantidade por tipo e quantos em dinheiro', async () => {
    // títulos distintos: linhas com o mesmo título, data e valor contam uma vez (item 4)
    const bx = (id: string, p: Record<string, string> = {}) => baixa(id, { id_receber: `T${id}`, ...p });
    const r = recebimentosPorTipo([bx('1'), bx('2'), bx('3', { tipo_recebimento: 'Boleto' }), bx('4', { tipo_recebimento: '' }), bx('5', { data: '2026-10-01' })], 2, new Map([['5', { nome: 'CAIXA LOJA', tipo: 'C' }]]));
    expect(r).toMatchObject({ lidos: 4, porTipo: [{ tipo: 'D', quantidade: 2 }, { tipo: '(vazio)', quantidade: 1 }, { tipo: 'BOLETO', quantidade: 1 }], criarDinheiro: 2, emContaCaixa: 4 });
    // na simulação: pela consulta de títulos recebidos, todos "Dinheiro" → aviso
    const buscar: Buscar = async (url, init) => {
      const rec = recursoDaChamada(url);
      if (rec === 'fn_areceber_baixas') return { ok: true, status: 200, text: async () => '{"type":"error","message":"Ocorreu um erro ao processar. Contate o suporte IXC Soft"}' };
      if (rec === 'fn_areceber') return { ok: true, status: 200, text: async () => JSON.stringify({ total: '2', registros: [
        { id: '1', status: 'R', pagamento_data: '2026-11-05', valor_recebido: '10', tipo_recebimento: 'Dinheiro', filial_id: '1' },
        { id: '2', status: 'R', pagamento_data: '2026-11-06', valor_recebido: '20', tipo_recebimento: 'Dinheiro', filial_id: '1' }] }) };
      return { ok: true, status: 200, text: async () => '{"total":"0","registros":[]}' };
    };
    const p = await planoDoAcesso(bancoOk(), 'ibl', ENV, buscar);
    // títulos recebidos sem conta de recebimento: não são caixa; ficam à parte (fora de caixa), sem entrar nos totais
    expect(p.recebimentos).toMatchObject({ lidos: 0, porTipo: [], emDinheiro: 0, criarDinheiro: 0, emContaCaixa: 0, porConta: [], foraDeCaixa: expect.objectContaining({ linhas: 2 }) });
    expect(p.avisos.map(a => a.texto).some(t => /é o mesmo/.test(t))).toBe(false); // item 7: o aviso do tipo de recebimento foi removido
  });

  it('tela: recebimentos por tipo; "Conta contábil analítica (plano de contas)" com o aviso de permissão no grupo do usuário da API', async () => {
    (simularSincronizacaoIxc as any).nome = 'simular';
    sb.resultados.simular = {
      acesso: 'ibl', completo: true, completoBaixas: true, fonteReceitas: 'fn_areceber status R e pagamento_data no período', vinculoConcluido: false, assinatura: 'x',
      operacoes: [], pendencias: [], conflitos: [], avisos: [], dePara: [], resumo: { criar: 0, atualizar: 0, pagar: 0, cancelar: 0, pendencias: 0, conflitos: 0 },
      estatisticas: { titulosLidos: 0, porFilial: [], porStatus: { A: 0, P: 0, F: 0, C: 0 } },
      recebimentos: { lidos: 5, porTipo: [{ tipo: 'D', quantidade: 3 }, { tipo: 'BOLETO', quantidade: 2 }], emDinheiro: 3, criarDinheiro: 0 },
      leituras: [{ recurso: 'planejamento_analitico', papel: 'apoio', resultado: 'erro', erro: 'planejamento_analitico: o IXC recusou a consulta: sem permissão', semPermissao: true }],
    };
    render(<IxcSincronizacaoAdmin isAdmin />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Simular IXC IBL / NET PARA' })); });
    const t = (e: Element | null) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
    expect(t(document.querySelector('[data-recebimentos-por-tipo]'))).toBe('Tipo de recebimento (informativo): D (Dinheiro): 3 · BOLETO: 2');
    expect(t(document.querySelector('[data-em-dinheiro]'))).toBe('3');
    expect(t(document.querySelector('[data-criar-dinheiro]'))).toBe('0');
    expect(t(document.querySelector('[data-recebimentos]'))).toMatch(/nada é criado até o vínculo ser concluído/);
    expect(t(document.querySelector('[data-leitura="planejamento_analitico"] td'))).toBe('Conta contábil analítica (plano de contas)');
    expect(t(document.querySelector('[data-aviso-apoio="planejamento_analitico"]'))).toBe('Conta contábil analítica (plano de contas): sem permissão; a simulação seguiu sem esses nomes (títulos sem nome de plano viram pendência). É preciso liberar a consulta do cadastro "Conta contábil analítica (plano de contas)" no grupo do usuário da API no IXC.');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Somente despesas (22/11/2026): travas separadas, despesas pagas (Dinheiro / banco / sem conta), horizonte de 12 meses,
// vínculo automático (descrição idêntica, contrato/COD PAG/auto de infração + parcela), pendências sem repetição,
// filial 12 e de-para dos planos do IXC.
import { AVISO_PAGO_SEM_CONTA, contaAppDaContaIxc, escolhaAutomatica, identificadores, limiteHorizonte, numeroContaIxc, parcelaDe, pagamentoDoTitulo, type ContaIxcCadastro } from '@/lib/ixc-sincronizacao';
import { salvarDeParaPlano, salvarDeParaPlanoIxc } from '@/lib/ixc-sincronizacao.functions';
import { noLadoInterno } from '@/lib/conciliacao-regras';
import { enviadoAoBanco } from '@/lib/aprovacoes';

describe('IXC · somente despesas: pagos, horizonte, vínculo automático, pendências e de-para dos planos', () => {
  const BANCOS_APP = [
    { id: 36, nome: 'TAILÂNDIA / 24703-0', empresaNome: 'IBL NET', filial: 'Filial - Tailândia' },
    { id: 39, nome: 'PARAGOMINAS (ER DE ABREU) / 26517-9', empresaNome: 'IBL NET', filial: 'Filial - Paragominas (ER DE ABREU)' },
    { id: 38, nome: 'PARAGOMINAS (NET PARA) / 26497-0', empresaNome: 'NET PARA', filial: 'Filial - Paragominas (NET PARA)' },
    { id: 100, nome: 'Dinheiro', empresaNome: 'TODAS', tipo: 'caixa' },
  ] as any[];
  const CONTAS_IXC = new Map<string, ContaIxcCadastro>([['1', { nome: 'CAIXA LOJA TAILANDIA', tipo: 'C' }], ['7', { nome: 'BRADESCO CC 24.703-0', tipo: 'B' }], ['8', { nome: 'BRADESCO 26517-9', tipo: 'B' }], ['9', { nome: 'BANCO SEM PAR 99999-9', tipo: 'B' }]]);
  const pago = (id: string, p: Partial<Record<string, string>> = {}) => tit(id, { status: 'F', data_pagamento: '2026-11-11', valor_pago: '100.00', ...p });
  const entrada = (titulos: Linha[], p: Partial<EntradaPlano> = {}) => entradaMin({ titulos, contasIxc: CONTAS_IXC, bancosApp: BANCOS_APP, ...p });
  const dados = (p: { operacoes: { ixcId: string; dados: any }[] }, ixcId: string) => p.operacoes.find(o => o.ixcId === ixcId)!.dados;

  it('pago em dinheiro (conta caixa no IXC, ou tipo Dinheiro sem conta) → conta Dinheiro, pago e conciliado na data do IXC', () => {
    const p = planejarSincronizacao(entrada([pago('1', { conta_pagamento: '1', tipo_pagamento: 'Dinheiro' }), pago('2', { tipo_pagamento: 'Dinheiro' })]));
    for (const id of ['1', '2']) {
      expect(dados(p, id)).toMatchObject({ banco: 'Dinheiro', formaPagamento: 'Dinheiro', dataPagamento: '2026-11-11', status: 'conciliado', conciliacaoManual: true, conciliadoCom: `MANUAL-CAIXA-IXC-ibl-${id}`, conciliadoPor: 'IXC', conciliadoEm: '2026-11-11T12:00:00.000Z' });
      expect(dados(p, id)).not.toHaveProperty('ixcPagoSemConta');
      expect(noLadoInterno(dados(p, id))).toBe(false); // já conciliado no caixa: não aparece para conciliar
    }
    expect(p.contasPagamento).toEqual([
      { contaIxc: '(vazia)', nomeIxc: '', tipoIxc: '', empresa: 'IBL NET', destino: 'dinheiro', contaApp: 'Dinheiro', titulos: 1, origem: '' },
      { contaIxc: '1', nomeIxc: 'CAIXA LOJA TAILANDIA', tipoIxc: 'C', empresa: 'IBL NET', destino: 'dinheiro', contaApp: 'Dinheiro', titulos: 1, origem: 'automatica' },
    ]);
  });

  it('pago em banco → conta do app com o mesmo número, data do IXC, pendente de conciliação e SEM ir para a Aprovação de pagamentos', () => {
    const p = planejarSincronizacao(entrada([pago('3', { conta_pagamento: '7', tipo_pagamento: 'Pix' }), pago('4', { id_contas: '8', filial_id: '12' })]));
    expect(dados(p, '3')).toMatchObject({ banco: 'TAILÂNDIA / 24703-0', dataPagamento: '2026-11-11', status: 'pendente', situacaoPagamento: 'pendente' });
    // sem conta_pagamento, usa a conta prevista (id_contas); filial 12 → IBL NET, Paragominas (ER DE ABREU)
    expect(dados(p, '4')).toMatchObject({ banco: 'PARAGOMINAS (ER DE ABREU) / 26517-9', empresaNome: 'IBL NET', filial: 'Filial - Paragominas (ER DE ABREU)' });
    for (const id of ['3', '4']) {
      const d = dados(p, id);
      expect(enviadoAoBanco(d)).toBe(false);
      expect(d).not.toHaveProperty('marcadoPagamento');
      expect(d).not.toHaveProperty('historicoEnvio');
      expect(d).not.toHaveProperty('conciliadoCom');
      expect(noLadoInterno(d)).toBe(true); // aparece na conciliação da conta, para casar com o extrato
    }
    expect(numeroContaIxc('BRADESCO CC 24.703-0')).toBe('24703-0');
    expect(contaAppDaContaIxc('BRADESCO 26497-0', 'IBL NET', BANCOS_APP)).toBeNull(); // conta de outra empresa
  });

  it('pago sem conta identificável → pago, sem conta, aviso "pago no IXC — escolher a conta" e fora da conciliação até escolher', () => {
    const p = planejarSincronizacao(entrada([pago('5', { conta_pagamento: '9' }), pago('6', { conta_pagamento: '55' })]));
    expect(dados(p, '5')).toMatchObject({ banco: '', dataPagamento: '2026-11-11', ixcPagoSemConta: true, status: 'pendente' });
    expect(p.avisos.map(a => a.texto)).toEqual([
      `${AVISO_PAGO_SEM_CONTA}: Equatorial Energia (conta "BANCO SEM PAR 99999-9" do IXC sem conta correspondente em IBL NET)`,
      `${AVISO_PAGO_SEM_CONTA}: Equatorial Energia (conta 55 do IXC fora do cadastro lido)`,
    ]);
    const d = dados(p, '5');
    expect(noLadoInterno(d)).toBe(false);
    expect(colunaPagamento(d).rotulo).toMatch(/pago no IXC — escolher a conta$/);
    // escolhida a conta: entra na conciliação e o aviso some
    expect(noLadoInterno({ ...d, banco: 'TAILÂNDIA / 24703-0' })).toBe(true);
    expect(colunaPagamento({ ...d, banco: 'TAILÂNDIA / 24703-0' }).rotulo).not.toMatch(/escolher a conta/);
    expect(pagamentoDoTitulo(pago('7', { conta_pagamento: '7' }), 'NET PARA', CONTAS_IXC, BANCOS_APP)).toMatchObject({ destino: 'sem_conta' });
  });

  it('pendente no app que foi pago no IXC: "pagar" com a conta do IXC (sem aprovação); sem conta no IXC mantém a conta do app', () => {
    const lig = (id: string, extra: Linha = {}) => mov(`pl-${id}`, { ...extra, ixc: { acesso: 'ibl', recurso: 'fn_apagar', id, documento: '', sincronizadoEm: 'x' } }) as RegistroApp;
    const p = planejarSincronizacao(entrada([pago('1', { conta_pagamento: '7' }), pago('2'), pago('3', { conta_pagamento: '1' })], { existentes: [lig('1'), lig('2', { banco: 'MÃE DO RIO / 101-5' }), lig('3')] }));
    expect(p.operacoes.map(o => [o.tipo, o.id, o.dados.banco, o.dados.dataPagamento, o.dados.status, !!o.dados.marcadoPagamento])).toEqual([
      ['pagar', 'pl-1', 'TAILÂNDIA / 24703-0', '2026-11-11', 'pendente', false],
      ['pagar', 'pl-2', 'MÃE DO RIO / 101-5', '2026-11-11', 'pendente', false],
      ['pagar', 'pl-3', 'Dinheiro', '2026-11-11', 'conciliado', false],
    ]);
    expect(p.avisos).toEqual([]);
  });

  it('horizonte (12 meses, explícito): só cria vencimento até 12 meses depois da sincronização; o resto aparece como "fora do horizonte"', () => {
    expect([limiteHorizonte('2026-11-22T10:00:00Z', 12), limiteHorizonte('2027-01-31T00:00:00Z', 12), limiteHorizonte('2028-02-29T00:00:00Z', 12)]).toEqual(['2027-11-22', '2028-01-31', '2029-02-28']);
    const titulos = [tit('1', { data_vencimento: '2027-11-22' }), tit('2', { data_vencimento: '2027-11-23' }), tit('3', { data_vencimento: '2031-04-29' }), tit('4', { data_vencimento: '2041-01-10' })];
    const p = planejarSincronizacao(entrada(titulos, { horizonteMeses: 12 }));
    expect(ops(p)).toEqual(['criar:1']);
    expect(p.horizonte).toEqual({ limite: '2027-11-22', meses: 12, foraDoHorizonte: 3, porMes: [{ mes: '2027-11', quantidade: 1 }, { mes: '2031-04', quantidade: 1 }, { mes: '2041-01', quantidade: 1 }] });
    expect(p.pendencias).toEqual([]);
    // um mês depois, o título 2 entra na janela
    expect(ops(planejarSincronizacao(entrada(titulos, { agora: '2026-12-22T10:00:00Z', horizonteMeses: 12 })))).toEqual(['criar:1', 'criar:2']);
    // antes do vínculo: título fora do horizonte entra na busca de pares, mas sai de "Só no IXC" (só a contagem)
    const app = [mov('pl-9', { item: 'Equatorial Energia', dataVencimento: '2031-04-29' }) as RegistroApp];
    const v = planejarSincronizacao(entrada(titulos, { vinculoConcluido: false, candidatosVinculo: app, horizonteMeses: 12 })).vinculo!;
    expect(v.pares.map(x => [x.ixcId, x.appId])).toEqual([['3', 'pl-9']]);
    expect(v.soNoIxc.map(x => x.ixcId)).toEqual(['1']);
    expect(v.soNoIxcForaDoHorizonte).toBe(2);
  });

  it('horizonte padrão é 3 meses: 22/11/2026 → 22/02/2027; o dia é limitado ao último do mês de destino (31/01 → 30/04)', () => {
    expect(limiteHorizonte('2026-11-22T10:00:00Z')).toBe('2027-02-22');
    expect(limiteHorizonte('2027-01-31T00:00:00Z')).toBe('2027-04-30');
    expect(MESES_HORIZONTE).toBe(3);
    expect([horizonteValido(undefined), horizonteValido(0), horizonteValido(13), horizonteValido(2.5), horizonteValido('6'), horizonteValido(6)]).toEqual([3, 3, 3, 3, 3, 6]);
  });
  it('horizonte padrão na simulação: cria até 22/02/2027; 23/02/2027 e depois ficam "fora do horizonte" por mês', () => {
    const p = planejarSincronizacao(entrada([tit('1', { data_vencimento: '2027-02-22' }), tit('2', { data_vencimento: '2027-02-23' }), tit('3', { data_vencimento: '2027-11-22' })]));
    expect(ops(p)).toEqual(['criar:1']);
    expect(p.horizonte).toEqual({ limite: '2027-02-22', meses: 3, foraDoHorizonte: 2, porMes: [{ mes: '2027-02', quantidade: 1 }, { mes: '2027-11', quantidade: 1 }] });
  });
  it('o horizonte configurado (1 a 12) muda o limite; título fora da janela entra quando a sincronização chega à janela', () => {
    expect(ops(planejarSincronizacao(entrada([tit('1', { data_vencimento: '2026-12-22' }), tit('2', { data_vencimento: '2026-12-23' })], { horizonteMeses: 1 })))).toEqual(['criar:1']);
    // três meses depois da primeira sincronização (2027-01-01 → limite 2027-04-01): o título de 2027-02-23 entra agora
    const depois = planejarSincronizacao(entrada([tit('2', { data_vencimento: '2027-02-23' })], { agora: '2027-01-01T10:00:00Z' }));
    expect(ops(depois)).toEqual(['criar:2']);
  });
  it('lançamento já gravado com vencimento além da janela: não é apagado nem recriado por causa do horizonte; valor alterado no IXC ainda atualiza', () => {
    const ligado = mov('pl-9', { empresaNome: 'IBL NET', dataVencimento: '2027-06-10', valor: 100, status: 'pendente',
      ixc: { acesso: 'ibl', recurso: 'fn_apagar', id: '9', documento: '', sincronizadoEm: 'x', plano: '10' } });
    const igual = planejarSincronizacao(entrada([tit('9', { data_vencimento: '2027-06-10', id_conta: '10', valor: '100.00', status: 'A' })], { existentes: [ligado as RegistroApp] }));
    expect(igual.operacoes).toEqual([]);
    expect(igual.pendencias).toEqual([]);
    expect(igual.horizonte.foraDoHorizonte).toBe(0);
    const mudou = planejarSincronizacao(entrada([tit('9', { data_vencimento: '2027-06-10', id_conta: '10', valor: '150.00', status: 'A' })], { existentes: [ligado as RegistroApp] }));
    expect(ops(mudou)).toEqual(['atualizar:9']);
  });
  it('lerApp lê o horizonte gravado pelo admin (catalogos ixc_horizonte); sem registro: padrão (undefined)', async () => {
    const com = bancoFalso({ catalogos: [...CATALOGOS, { id: 'h1', tipo: 'ixc_horizonte', dados: { meses: 6 } }] });
    expect((await lerApp(com.db, 'ibl')).horizonteMeses).toBe(6);
    const sem = bancoFalso({ catalogos: CATALOGOS });
    expect((await lerApp(sem.db, 'ibl')).horizonteMeses).toBeUndefined();
  });
  it('gravar o horizonte (admin): só inteiros de 1 a 12; uma única linha no catálogo', async () => {
    const { db, tabelas } = bancoFalso({ catalogos: CATALOGOS });
    await expect(salvarHorizonte(db, 0)).rejects.toThrow(/de 1 a 12/);
    await expect(salvarHorizonte(db, 13)).rejects.toThrow(/de 1 a 12/);
    await expect(salvarHorizonte(db, 2.5)).rejects.toThrow(/de 1 a 12/);
    expect(await salvarHorizonte(db, 6)).toBe(6);
    expect(await salvarHorizonte(db, 9)).toBe(9);
    const linhas = [...tabelas.catalogos.values()].filter(c => c.tipo === 'ixc_horizonte');
    expect(linhas.map(c => c.dados)).toEqual([{ meses: 9 }]);
  });
  it('vínculo automático: descrição idêntica a um só candidato; contrato, COD PAG ou auto de infração + parcela; ambíguo continua na revisão', () => {
    const forn = new Map([['501', 'BANCO BRADESCO CONSÓRCIO FINANCIAMENTO'], ['502', 'BRADESCO AG PARAGOMINAS E ST UNIF'], ['503', 'SECRETARIA DO ESTADO DO MARANHÃO'], ['504', 'AGENCIA DE SANEAMENTO']]);
    const cons = (c: string, parcela = ' PARCELA 2/90') => `BANCO BRADESCO CONSÓRCIO FINANCIAMENTO - BRADESCO CONSÓRCIO - VENDA 11/12/2023 - CONTRATO ${c} - 90 PARCELAS - BRENA QUEIROZ${parcela}`;
    const app = (id: string, item: string, valor = 727.24, venc = '2026-11-10') => mov(id, { item, valor, dataVencimento: venc, empresaNome: 'IBL NET' }) as RegistroApp;
    const candidatos = [
      // consórcio: 4 candidatos com o mesmo valor e vencimento, um com a descrição idêntica
      app('c1', cons('703299826', '')), app('c2', cons('703299824')), app('c3', cons('703299829', '')), app('c4', cons('703299827', '')),
      // capital de giro: mesmo contrato (zeros à esquerda e "CONTR"/"CONTRATO") e mesma parcela; o outro é de outro contrato
      app('g1', 'BANCO BRADESCO SA - CAPITAL DE GIRO CONTRATO 16884836 - PARCELA 18/30', 20003.65, '2026-11-30'), app('g2', 'BANCO BRADESCO SA - CAPITAL DE GIRO CONTRATO 16884837 - PARCELA 18/30', 20003.65, '2026-11-30'),
      // multa: mesmo auto de infração
      app('m1', 'SECRETARIA DO ESTADO DO MARANHÃO - MULTA 11/03/2026-UF:DN-000300-N003032906-5002-0 - Placa SMY8C98', 195.23, '2026-11-20'), app('m2', 'SECRETARIA DO ESTADO DO MARANHÃO - MULTA - N003032907 - Placa SMY8C98', 195.23, '2026-11-20'),
      // ambíguo: dois candidatos com o mesmo COD e a mesma parcela
      app('s1', 'SANEAMENTO LOJA - COD: 826300000005 796511750005 - Parcela 1/1', 79.65, '2026-11-20'), app('s2', 'SANEAMENTO OUTRA LOJA - COD: 826300000005 796511750005 - Parcela 1/1', 79.65, '2026-11-20'),
      // mesmo contrato, parcela diferente: não escolhe sozinho
      app('p1', 'BRADESCO - CONTRATO 555666777 - PARCELA 3/10', 300, '2026-11-15'), app('p2', 'BRADESCO - CONTRATO 555666778 - PARCELA 4/10', 300, '2026-11-15'),
    ];
    const titulos = [
      tit('1', { id_fornecedor: '501', obs: cons('703299824').replace('BANCO BRADESCO CONSÓRCIO FINANCIAMENTO - ', ''), valor: '727.24' }),
      tit('2', { id_fornecedor: '502', obs: 'OPERACAO CAPITAL GIRO CONTR 016884836 PARCELA 18/30', valor: '20003.65', data_vencimento: '2026-11-30' }),
      tit('3', { id_fornecedor: '503', obs: 'COD PAG: 877000000027629258672621650003009505781035636013 MULTA N003032906', valor: '195.23', data_vencimento: '2026-11-20' }),
      tit('4', { id_fornecedor: '504', obs: 'COD: 826300000005 796511750005 790610262608 Parcela: 1/1', valor: '79.65', data_vencimento: '2026-11-20' }),
      tit('5', { id_fornecedor: '502', obs: 'CONTRATO 555666777 PARCELA 4/10', valor: '300.00', data_vencimento: '2026-11-15' }),
    ];
    const v = planejarSincronizacao(entrada(titulos, { fornecedores: forn, vinculoConcluido: false, candidatosVinculo: candidatos })).vinculo!;
    expect(v.pares.map(x => [x.ixcId, x.appId])).toEqual([['1', 'c2'], ['2', 'g1'], ['3', 'm1']]);
    expect(v.automaticos).toBe(3);
    expect(v.revisao.map(x => [x.ixcId, x.candidatos.map(c => c.appId).sort()])).toEqual([['4', ['s1', 's2']], ['5', ['p1', 'p2']]]);
    // regras em separado
    expect(identificadores('CONTR 016884836 PARCELA 18/30')).toEqual(['N16884836']);
    expect(identificadores('COD PAG: - R$ 2.138,53 - BRENA')).toEqual([]);
    expect(identificadores('MULTA -N002942167-5002')).toEqual(['AN002942167']);
    expect([parcelaDe('Parcela: 1/1'), parcelaDe('PARCELA 02/90'), parcelaDe('90 PARCELAS')]).toEqual(['1/1', '2/90', null]);
    // o mesmo candidato escolhido por dois títulos fica ambíguo (revisão)
    expect(escolhaAutomatica('X - CONTRATO 123456 PARCELA 1/2', '', [{ id: 'a', dados: { item: 'Y CONTRATO 123456 PARCELA 1/2' } }])).toMatchObject({ id: 'a' });
    const dois = planejarSincronizacao(entrada([tit('7', { obs: 'CONTRATO 123456 PARCELA 1/2' }), tit('8', { obs: 'CONTR 123456 PARCELA 1/2' })], { vinculoConcluido: false, candidatosVinculo: [mov('u1', { item: 'CONTRATO 123456 PARCELA 1/2', empresaNome: 'IBL NET' }) as RegistroApp] })).vinculo!;
    expect([dois.pares.length, dois.revisao.map(x => x.ixcId)]).toEqual([0, ['7', '8']]);
  });

  it('título repetido na leitura do IXC: uma pendência por título (não duas), contado uma vez, com aviso', () => {
    const invalidos = [tit('91', { data_vencimento: '2914-12-19' }), tit('92', { data_vencimento: '3015-09-30' }), tit('93', { data_vencimento: '3017-08-30' })];
    const p = planejarSincronizacao(entrada([...invalidos, tit('1'), ...invalidos.map(t => ({ ...t })), tit('1')]));
    expect(p.pendencias).toEqual([]);
    expect(p.datasInvalidas.exemplos.map(d => d.ixcId)).toEqual(['91', '92', '93']);
    expect(ops(p)).toEqual(['criar:1']);
    expect(p.titulosRepetidos).toBe(4);
    expect(p.estatisticas.titulosLidos).toBe(4);
    expect(p.avisos.map(a => a.texto)).toContain('4 título(s) vieram repetidos na leitura do IXC (mesmo id): cada um foi considerado uma vez.');
  });

  it('plano: sem de-para → pendência "plano IXC N sem correspondência"; tabela dos ids com quantidade, exemplo, nome do IXC e sugestão', () => {
    const titulos = [tit('1', { id_conta: '10' }), tit('2', { id_conta: '45', obs: 'TAXA ANUAL' }), tit('3', { id_conta: '45', obs: 'OUTRA' }), tit('4', { id_conta: '' }), tit('5', { id_conta: '20', data_vencimento: '2914-01-01' })];
    const semNome = planejarSincronizacao(entrada(titulos));
    expect(ops(semNome)).toEqual(['criar:1']);
    expect(semNome.pendencias.map(x => [x.ixcId, x.motivo])).toEqual([['2', 'plano IXC 45 sem correspondência'], ['3', 'plano IXC 45 sem correspondência'], ['4', 'título sem plano no IXC (id_conta vazio)']]);
    // todos os títulos lidos (todos os status, inclusive o de data inválida), um por id, com até 3 exemplos
    expect(semNome.planos).toMatchObject({ campo: 'id_conta', nomesDisponiveis: false, linhas: [
      { id: '45', nomeIxc: '', quantidade: 2, exemplo: 'Equatorial Energia - TAXA ANUAL', dePara: null, sugestao: null, sugestaoPares: null,
        exemplos: [{ fornecedor: 'Equatorial Energia', descricao: 'TAXA ANUAL', valor: 100, vencimento: '2026-11-10', filial: '1' }, { descricao: 'OUTRA' }] },
      { id: '(vazio)', nomeIxc: '', quantidade: 1, exemplo: 'Equatorial Energia', dePara: null, sugestao: null },
      { id: '10', nomeIxc: '', quantidade: 1, exemplo: 'Equatorial Energia', dePara: { classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia' }, sugestao: null },
      { id: '20', quantidade: 1 },
    ] });
    // com a permissão do planejamento_analitico: o nome do IXC aparece ao lado do id e, sem de-para, a sugestão pelo nome
    const comNome = planejarSincronizacao(entrada(titulos, { planosIxc: new Map([['45', 'LINK'], ['10', 'ENERGIA']]) }));
    expect(comNome.planos.linhas.find(l => l.id === '45')).toMatchObject({ nomeIxc: 'LINK', dePara: null, sugestao: { classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' } });
    expect(comNome.pendencias.filter(x => x.ixcId === '2')[0]!.motivo).toBe('plano IXC 45 sem correspondência'); // a sugestão não grava sozinha
    // de-para apontando para um plano que saiu do catálogo: pendência, não grava
    const velho = planejarSincronizacao(entrada([tit('1')], { deParaPlanos: new Map([['10', { classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Plano Removido' }]]) }));
    expect(velho.pendencias.map(x => x.motivo)).toEqual(['de-para do plano IXC 10 aponta para "DESPESAS C/ IMÓVEIS · Plano Removido", que não está no plano de despesas do app']);
  });

  it('de-para dos planos: grava em catalogos (de_para_plano_ixc) com a grafia do catálogo; confere a versão; só despesas; limpar; só admin', async () => {
    const { db, tabelas } = bancoFalso({ catalogos: CATALOGOS });
    const deParas = () => [...tabelas.catalogos.values()].filter(c => c.tipo === 'de_para_plano_ixc' && c.dados.acesso === 'ibl' && c.dados.planoIxc === '45').map(c => c.dados);
    expect(await salvarDeParaPlano(db, 'ibl', '45', { classificacao: 'custos operacionais', planoContas: 'LINK' }, null, 'LINK')).toEqual({ classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' });
    expect(deParas()).toEqual([{ acesso: 'ibl', planoIxc: '45', classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link', nomeIxc: 'LINK' }]);
    // a tela mostrava outro valor (alguém alterou antes): recusa sem gravar
    await expect(salvarDeParaPlano(db, 'ibl', '45', { classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia' }, null)).rejects.toThrow(/alterado por outra pessoa/);
    await expect(salvarDeParaPlano(db, 'ibl', '45', { classificacao: 'RECEITAS', planoContas: 'Pix' }, { classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' })).rejects.toThrow(/plano de despesa/);
    await expect(salvarDeParaPlano(db, 'ibl', '45', { classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Inexistente' }, { classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' })).rejects.toThrow(/fora do plano de despesas/);
    await salvarDeParaPlano(db, 'ibl', '45', { classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia' }, { classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' });
    expect(deParas()).toHaveLength(1);
    expect(deParas()[0]).toMatchObject({ planoContas: 'Energia' });
    // lido de volta pela sincronização (só o do acesso)
    expect((await lerApp(db, 'ibl')).deParaPlanos!.get('45')).toEqual({ classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia' });
    expect((await lerApp(db, 'mlnet')).deParaPlanos!.has('45')).toBe(false);
    expect(await salvarDeParaPlano(db, 'ibl', '45', null, { classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia' })).toBeNull();
    expect(deParas()).toEqual([]);
    const naoAdmin = { userId: 'u1', supabase: { ...db, rpc: async () => ({ data: false, error: null }) } };
    await expect((salvarDeParaPlanoIxc as any).handler({ context: naoAdmin, data: { acesso: 'ibl', planoIxc: '45', valor: null, antes: null } })).rejects.toThrow(/administrador/);
  });

  it('fn_apagar: a simulação mostra os campos que vêm nos títulos pagos (F), com os valores de conta_pagamento, id_contas e tipo_pagamento', async () => {
    const { db } = bancoFalso({ catalogos: [...CATALOGOS, VINCULO_OK] });
    const buscar = ixcFalso({ fn_apagar: [tit('1'), pago('2', { conta_pagamento: '7', id_contas: '7', tipo_pagamento: 'Pix' }), pago('3', { conta_pagamento: '1', id_contas: '1', tipo_pagamento: 'Dinheiro' })],
      fornecedor: FORNECEDORES, planejamento_analitico: PLANOS_IXC, contas: [{ id: '1', conta: 'CAIXA LOJA', tipo_conta: 'C', senha: 'nao-guardar' }, { id: '7', conta: 'BB 24.703-0', tipo_conta: 'B' }] });
    const p = await planoDoAcesso(db, 'ibl', ENV, buscar, '2026-11-22T10:00:00Z');
    const l = p.leituras.find(x => x.recurso === 'fn_apagar' && x.resultado === 'ok')!;
    expect(l.camposDe).toBe('títulos pagos (F): 2');
    const campo = (c: string) => l.campos!.find(x => x.campo === c);
    expect(campo('conta_pagamento')!.valores).toEqual([{ valor: '1', quantidade: 1 }, { valor: '7', quantidade: 1 }]);
    expect(campo('tipo_pagamento')!.valores).toEqual([{ valor: 'Dinheiro', quantidade: 1 }, { valor: 'Pix', quantidade: 1 }]);
    expect(campo('obs')!.valores).toBeUndefined();
    expect(p.leituras.find(x => x.recurso === 'contas')).toMatchObject({ papel: 'apoio', resultado: 'ok', quantidade: 2 });
    expect(JSON.stringify(p)).not.toMatch(/nao-guardar/);
    expect(p.contasPagamento.map(c => [c.contaIxc, c.destino, c.contaApp])).toEqual([['1', 'dinheiro', 'Dinheiro'], ['7', 'sem_conta', '']]); // BANCOS do teste não têm o número
  });

  it('tela: o que grava e o que é teste; horizonte; contas de pagamento; receitas "não gravadas"; de-para dos planos editável', async () => {
    (simularSincronizacaoIxc as any).nome = 'simular'; (salvarDeParaPlanoIxc as any).nome = 'salvarDePara'; (gravarSincronizacaoIxc as any).nome = 'gravar';
    const { useStore } = await import('@/lib/store');
    useStore.setState({ planoDespesas: [{ codigo: '2', nome: 'Link', categoria: 'CUSTOS OPERACIONAIS', codigoCategoria: '3' }], planoReceitas: [] } as any);
    sb.resultados.simular = {
      acesso: 'ibl', completo: true, vinculoConcluido: true, assinatura: 'a1', gravacao: { despesas: true, receitas: false },
      operacoes: [{ tipo: 'criar', id: 'ixc-ibl-fn_apagar-1', recurso: 'fn_apagar', ixcId: '1', descricao: 'Equatorial', valor: 100, versao: null }],
      simuladas: [{ tipo: 'criar', id: 'ixc-ibl-fn_areceber_baixas-b1', recurso: 'fn_areceber_baixas', ixcId: 'b1', descricao: 'Recebimento b1', valor: 30, versao: null, detalhe: { fornecedor: '', valor: 30, vencimento: '2026-11-05', filial: '1' } }],
      pendencias: [], conflitos: [], avisos: [], resumo: { criar: 1, atualizar: 0, pagar: 0, cancelar: 0, pendencias: 0, conflitos: 0 },
      horizonte: { limite: '2027-11-22', foraDoHorizonte: 3, porMes: [{ mes: '2031-04', quantidade: 3 }] }, titulosRepetidos: 0,
      planos: { campo: 'id_conta', nomesDisponiveis: false, linhas: [{ id: '45', nomeIxc: '', quantidade: 2, exemplo: 'TAXA ANUAL', dePara: null, sugestao: null }, { id: '10', nomeIxc: '', quantidade: 1, exemplo: 'Energia', dePara: { classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' }, sugestao: null }] },
      contasPagamento: [{ contaIxc: '7', nomeIxc: 'BB 24.703-0', tipoIxc: 'B', empresa: 'IBL NET', destino: 'banco', contaApp: 'TAILÂNDIA / 24703-0', titulos: 2, origem: 'automatica' }, { contaIxc: '9', nomeIxc: 'SEM PAR', tipoIxc: 'B', empresa: 'IBL NET', destino: 'sem_conta', contaApp: '', titulos: 1 , origem: 'automatica' }],
    };
    sb.resultados.salvarDePara = { dePara: { classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' } };
    render(<IxcSincronizacaoAdmin isAdmin />);
    expect(document.querySelector('[data-trava="despesas"]')!.textContent).toBe('Despesas (contas a pagar): gravam depois da sua confirmação');
    expect(document.querySelector('[data-trava="receitas"]')!.textContent).toBe('Receitas (recebimentos em dinheiro): gravam depois da sua confirmação');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Simular IXC IBL / NET PARA' })); });
    expect(document.querySelector('[data-horizonte]')!.textContent).toMatch(/vencimentos até 22\/11\/2027 .*Fora do horizonte .*: 3 · 04\/2031: 3/);
    expect([...document.querySelectorAll('[data-conta-pagamento]')].map(tr => tr.textContent)).toEqual(['7BB 24.703-0 (banco)IBL NETTAILÂNDIA / 24703-0 · conta do app (pendente de conciliação)automática2', '9SEM PAR (banco)IBL NETsem conta: escolher a contaautomática1']);
    expect(document.querySelector('[data-lista="simuladas"]')!.textContent).toMatch(/Receitas: só simulação \(não gravadas\) \(1\).*Criar · Recebimento b1: não gravada/);
    expect(document.querySelector('[data-receitas-teste]')).toBeNull(); // trava aberta: o aviso "só simulação" não aparece mais
    expect(screen.getByRole('button', { name: /Gravar sincronização \(despesas\)/ })).toBeTruthy();
    expect(document.querySelector('[data-planos-sem-de-para]')!.textContent).toBe('1');
    expect(document.querySelector('[data-plano-ixc="45"]')!.textContent).toMatch(/^45—2TAXA ANUAL/);
    // escolher o de-para do plano 45: grava (com o valor anterior para conferir a versão) e atualiza a linha
    const campo = screen.getByLabelText('De-para do plano IXC 45') as HTMLSelectElement;
    await act(async () => { fireEvent.change(campo, { target: { value: `CUSTOS OPERACIONAIS\u0001Link` } }); });
    expect(sb.chamadas.find(c => c[0] === 'salvarDePara')).toEqual(['salvarDePara', { data: { acesso: 'ibl', planoIxc: '45', valor: { classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' }, antes: null } }]);
    expect(document.querySelector('[data-planos-sem-de-para]')!.textContent).toBe('0');
    // limpar o de-para do plano 10
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Limpar de-para do plano IXC 10' })); });
    expect(sb.chamadas.filter(c => c[0] === 'salvarDePara').at(-1)![1].data).toMatchObject({ planoIxc: '10', valor: null, antes: { classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' } });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Regras de atualização (22/11/2026): plano em despesa paga/conciliada, conflitos com antes/depois, "Pagas no app, em
// aberto no IXC", "Baixada no IXC — falta conciliar".
import { csvPagasNoAppAbertasNoIxc, MOTIVO_ALTERADO_EM_PAGO, MOTIVO_PAGO_DIFERENTE } from '@/lib/ixc-sincronizacao';
import { baixadaNoIxcFaltaConciliar, passaFiltroStatus as filtroPagamento, ROTULO_BAIXADA_IXC } from '@/lib/aprovacoes';

describe('IXC · regras de atualização das despesas já ligadas', () => {
  const BANCOS_APP = [{ id: 36, nome: 'TAILÂNDIA / 24703-0', empresaNome: 'IBL NET', filial: 'Filial - Tailândia' }, { id: 37, nome: 'MÃE DO RIO / 101-5', empresaNome: 'IBL NET', filial: 'Filial - Mãe do Rio' }] as any[];
  const CONTAS = new Map<string, ContaIxcCadastro>([['7', { nome: 'BRADESCO CC 24.703-0', tipo: 'B' }], ['8', { nome: 'BRADESCO 101-5', tipo: 'B' }]]);
  const entrada = (titulos: Linha[], existentes: Linha[]) => entradaMin({ titulos, existentes: existentes as RegistroApp[], contasIxc: CONTAS, bancosApp: BANCOS_APP });
  /** Lançamento ligado ao título `id`, com o plano 10 visto no IXC. */
  const lig = (id: string, extra: Linha = {}) => mov(`pl-${id}`, { empresaNome: 'IBL NET', ...extra, ixc: { acesso: 'ibl', recurso: 'fn_apagar', id, documento: '', sincronizadoEm: 'x', plano: '10' } });
  const conciliado = (id: string, extra: Linha = {}) => lig(id, { dataPagamento: '2026-11-09', banco: 'TAILÂNDIA / 24703-0', status: 'conciliado', conciliadoCom: `EXT-${id}`, vinculadoA: `EXT-${id}`, ...extra });

  it('1) plano trocado no IXC: aplica em despesa conciliada só a classificação e o plano (status, valor, data, conta e vínculos intactos), alterado pelo IXC', async () => {
    const antes = conciliado('1');
    const p = planejarSincronizacao(entrada([tit('1', { id_conta: '20', status: 'F', data_pagamento: '2026-11-09', conta_pagamento: '7' })], [antes]));
    expect(p.conflitos).toEqual([]);
    expect(p.operacoes.map(o => [o.tipo, o.id])).toEqual([['atualizar', 'pl-1']]);
    const depois = p.operacoes[0]!.dados;
    expect(depois).toEqual({ ...antes.dados, classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link', alteradoPor: 'IXC', ixc: { ...antes.dados.ixc, documento: 'D1', plano: '20', sincronizadoEm: '2026-11-22T10:00:00Z' } });
    // auditoria: a alteração aparece como feita pelo IXC
    expect(alteradoPeloIxc({ acao: 'UPDATE', antes: antes.dados, depois })).toBe(true);
    // gravada com a versão conferida
    const { db, tabelas } = bancoFalso({ movimentos: [antes], catalogos: CATALOGOS });
    expect(await gravarOperacoes(db, p.operacoes)).toEqual({ gravadas: 1, falhas: [] });
    expect(tabelas.movimentos.get('pl-1')!.dados).toMatchObject({ planoContas: 'Link', status: 'conciliado', conciliadoCom: 'EXT-1', vinculadoA: 'EXT-1', dataPagamento: '2026-11-09', banco: 'TAILÂNDIA / 24703-0', valor: 100 });
    // mesmo id de plano no IXC: nada muda (o plano escolhido no app fica)
    expect(planejarSincronizacao(entrada([tit('1', { status: 'F', data_pagamento: '2026-11-09', conta_pagamento: '7' })], [conciliado('1', { planoContas: 'Outro do app' })])).operacoes).toEqual([]);
    // plano trocado para um id sem de-para: pendência, o app fica como está
    const semDePara = planejarSincronizacao(entrada([tit('1', { id_conta: '45', status: 'F', data_pagamento: '2026-11-09', conta_pagamento: '7' })], [antes]));
    expect(semDePara.operacoes).toEqual([]);
    expect(semDePara.pendencias.map(x => x.motivo)).toEqual(['plano IXC 45 sem correspondência (plano alterado no IXC; o app continua com DESPESAS C/ IMÓVEIS · Energia)']);
    // em aberto (não pago) também recebe o plano novo
    const aberto = planejarSincronizacao(entrada([tit('2', { id_conta: '20' })], [lig('2')]));
    expect(aberto.operacoes.map(o => [o.tipo, o.dados.planoContas, o.dados.ixc.plano])).toEqual([['atualizar', 'Link', '20']]);
  });

  it('2) valor, vencimento ou conta alterados no IXC em despesa paga/conciliada: conflito com antes/depois, nada é gravado', () => {
    const p = planejarSincronizacao(entrada([
      tit('1', { valor: '120.00' }),
      tit('2', { data_vencimento: '2026-11-15' }),
      tit('3', { status: 'F', data_pagamento: '2026-11-09', conta_pagamento: '8' }),
    ], [conciliado('1'), lig('2', { dataPagamento: '2026-11-09', banco: 'TAILÂNDIA / 24703-0' }), conciliado('3')]));
    expect(p.operacoes).toEqual([]);
    expect(p.conflitos.map(c => [c.id, c.diferencas])).toEqual([
      ['pl-1', [{ campo: 'valor', app: 'R$ 100,00', ixc: 'R$ 120,00' }]],
      ['pl-2', [{ campo: 'vencimento', app: '10/11/2026', ixc: '15/11/2026' }]],
    ]);
    expect(p.conflitos[0]!.motivo).toBe(`${MOTIVO_ALTERADO_EM_PAGO}: valor: R$ 100,00 no app → R$ 120,00 no IXC`);
    // Conciliado com conta diferente no IXC: não é conflito; vai para "Conta diferente no IXC" (nada é gravado).
    expect(p.contasDiferentesNoIxc.map(c => [c.id, c.contaApp, c.contaIxc])).toEqual([['pl-3', 'TAILÂNDIA / 24703-0', 'MÃE DO RIO / 101-5']]);
  });

  it('3) pago no app e em aberto no IXC: nada muda; lista "Pagas no app, em aberto no IXC" (data, valor, conta, quem pagou) e CSV', () => {
    const p = planejarSincronizacao(entrada([tit('1'), tit('2')], [
      lig('1', { dataPagamento: '2026-11-09', banco: 'TAILÂNDIA / 24703-0', marcadoPagamento: true, marcadoPagamentoPor: 'Ana' }),
      conciliado('2', { dataPagamento: '', conciliadoPor: 'Bruno' }),
    ]));
    expect(p.operacoes).toEqual([]);
    expect(p.conflitos).toEqual([]);
    expect(p.pagasNoAppAbertasNoIxc).toEqual([
      { id: 'pl-1', ixcId: '1', descricao: 'ENERGIA EQUATORIAL', empresa: 'IBL NET', vencimento: '2026-11-10', dataPagamento: '2026-11-09', valor: 100, conta: 'TAILÂNDIA / 24703-0', quemPagou: 'Ana', conciliado: false },
      { id: 'pl-2', ixcId: '2', descricao: 'ENERGIA EQUATORIAL', empresa: 'IBL NET', vencimento: '2026-11-10', dataPagamento: '', valor: 100, conta: 'TAILÂNDIA / 24703-0', quemPagou: 'Bruno', conciliado: true },
    ]);
    expect(csvPagasNoAppAbertasNoIxc(p.pagasNoAppAbertasNoIxc).split('\n')).toEqual([
      'Título IXC;Descrição;Empresa;Vencimento;Data de pagamento;Valor;Conta;Quem pagou;Conciliado',
      '1;ENERGIA EQUATORIAL;IBL NET;10/11/2026;09/11/2026;100,00;TAILÂNDIA / 24703-0;Ana;não',
      '2;ENERGIA EQUATORIAL;IBL NET;10/11/2026;;100,00;TAILÂNDIA / 24703-0;Bruno;sim',
    ]);
  });

  it('4) pago no IXC em banco: pago com data e conta do IXC, pendente de conciliação, sem Aprovação; selo e filtro "Baixada no IXC — falta conciliar"', () => {
    const p = planejarSincronizacao(entrada([tit('1', { status: 'F', data_pagamento: '2026-11-11', conta_pagamento: '7' }), tit('2', { status: 'F', data_pagamento: '2026-11-11', conta_pagamento: '7' })], [lig('1')]));
    const pago = p.operacoes.find(o => o.id === 'pl-1')!; const criado = p.operacoes.find(o => o.ixcId === '2')!;
    expect([pago.tipo, criado.tipo]).toEqual(['pagar', 'criar']);
    for (const d of [pago.dados, criado.dados]) {
      expect(d).toMatchObject({ dataPagamento: '2026-11-11', banco: 'TAILÂNDIA / 24703-0', status: 'pendente', ixcBaixa: true });
      expect(enviadoAoBanco(d)).toBe(false);
      expect(baixadaNoIxcFaltaConciliar(d)).toBe(true);
      expect(colunaPagamento(d)).toMatchObject({ chave: 'baixada_ixc', rotulo: ROTULO_BAIXADA_IXC });
      expect(filtroPagamento(d, ROTULO_BAIXADA_IXC, [], '2026-11-22')).toBe(true);
      expect(noLadoInterno(d)).toBe(true);
    }
    // conciliado com o extrato: o selo some e sai do filtro
    const conc = { ...pago.dados, status: 'conciliado', conciliadoCom: 'EXT-9' } as any;
    expect([baixadaNoIxcFaltaConciliar(conc), filtroPagamento(conc, ROTULO_BAIXADA_IXC, [], '2026-11-22'), colunaPagamento(conc).chave]).toEqual([false, false, 'conciliado']);
    // pago no app sem passar pelo IXC: não tem o selo
    expect(filtroPagamento({ dataPagamento: '2026-11-11', banco: 'TAILÂNDIA / 24703-0', status: 'pendente' } as any, ROTULO_BAIXADA_IXC, [], '2026-11-22')).toBe(false);
  });

  it('5) pago no IXC com data ou valor diferente do pagamento do app: conflito; cancelado no IXC e pago/conciliado no app: conflito', () => {
    const p = planejarSincronizacao(entrada([
      tit('1', { status: 'F', data_pagamento: '2026-11-12', conta_pagamento: '7' }),
      tit('2', { status: 'F', data_pagamento: '2026-11-09', conta_pagamento: '7', valor_pago: '90.00' }),
      tit('3', { status: 'F', data_pagamento: '2026-11-09', conta_pagamento: '7' }), // igual: nada
      tit('4', { status: 'C' }),
      tit('5', { status: 'C' }),
    ], [conciliado('1'), conciliado('2'), conciliado('3'), conciliado('4'), lig('5', { dataPagamento: '2026-11-09', banco: 'TAILÂNDIA / 24703-0' })]));
    expect(p.operacoes).toEqual([]);
    // pl-1: data de pagamento a 3 dias (até 7 dias) e conciliado → informativa, não conflito
    expect(p.diferencasInformativas.map(i => [i.id, i.diferencas.map(d => d.campo)])).toEqual([['pl-1', ['data de pagamento']]]);
    expect(p.conflitos.map(c => [c.id, c.motivo])).toEqual([
      // regra final: baixado vale o valor pago (valor_pago 90); a diferença aparece como valor
      ['pl-2', `${MOTIVO_PAGO_DIFERENTE}: valor: R$ 100,00 no app → R$ 90,00 no IXC`],
      ['pl-4', 'Pago ou conciliado no app; cancelado no IXC'],
      ['pl-5', 'Pago ou conciliado no app; cancelado no IXC'],
    ]);
  });

  it('tela: "Pagas no app, em aberto no IXC" com exportação e conflitos com antes/depois', async () => {
    (simularSincronizacaoIxc as any).nome = 'simular';
    const urls: string[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => { urls.push('blob:1'); return 'blob:1'; });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    sb.resultados.simular = {
      acesso: 'ibl', completo: true, vinculoConcluido: true, assinatura: 'a', gravacao: { despesas: true, receitas: false }, operacoes: [], simuladas: [], pendencias: [], avisos: [],
      conflitos: [{ id: 'pl-1', ixcId: '1', descricao: 'ENERGIA', motivo: `${MOTIVO_ALTERADO_EM_PAGO}: valor: R$ 100,00 no app → R$ 120,00 no IXC`, diferencas: [{ campo: 'valor', app: 'R$ 100,00', ixc: 'R$ 120,00' }] }],
      pagasNoAppAbertasNoIxc: [{ id: 'pl-2', ixcId: '2', descricao: 'LINK', empresa: 'IBL NET', vencimento: '2026-11-10', dataPagamento: '2026-11-09', valor: 50, conta: 'TAILÂNDIA / 24703-0', quemPagou: 'Ana', conciliado: false }],
      resumo: { criar: 0, atualizar: 0, pagar: 0, cancelar: 0, pendencias: 0, conflitos: 1 },
    };
    render(<IxcSincronizacaoAdmin isAdmin />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Simular IXC IBL / NET PARA' })); });
    expect(document.querySelector('[data-paga-no-app="2"]')!.textContent).toBe('2LINK09/11/2026R$ 50,00TAILÂNDIA / 24703-0Ana');
    fireEvent.click(screen.getByRole('button', { name: /Exportar CSV/ }));
    expect(urls).toHaveLength(1);
    expect(document.querySelector('[data-lista="conflitos"]')!.textContent).toMatch(/valor: R\$ 100,00 no app → R\$ 120,00 no IXC/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Planilha de de-para dos planos (22/11/2026): exportar com sugestão pelos pares do vínculo e listas só de despesas;
// importar de volta com validação, prévia e backup antes de gravar.
import { abasPlanosIxc, lerPlanilhaPlanos, previaDeParaPlanos, CABECALHO_PLANOS, type LinhaImportada } from '@/lib/ixc-planos-planilha';
import { gerarXlsxFormatadoAbas } from '@/lib/xlsx-writer';
import { lerXlsx } from '@/lib/xlsx-parser';
import { gravarImportacaoPlanos, previaImportacaoPlanos, previaDeParaPlanosIxc, gravarDeParaPlanosIxc, TIPO_BACKUP_DE_PARA } from '@/lib/ixc-sincronizacao.functions';
import { contarParesPorPlano, sugestaoDosPares, type LinhaPlanoIxc } from '@/lib/ixc-sincronizacao';

describe('IXC · planilha de de-para dos planos', () => {
  const CATALOGO = [
    { nome: 'Energia', categoria: 'DESPESAS C/ IMÓVEIS' }, { nome: 'Link', categoria: 'CUSTOS OPERACIONAIS' }, { nome: 'Aluguel', categoria: 'DESPESAS C/ IMÓVEIS' },
    { nome: 'Pix', categoria: 'RECEITAS' }, { nome: 'Repasse', categoria: 'REPASSES ( C )' },
  ];
  const linha = (id: string, quantidade: number, extra: Partial<LinhaPlanoIxc> = {}): LinhaPlanoIxc => ({ id, nomeIxc: '', quantidade, exemplo: '', dePara: null, sugestao: null,
    exemplos: [{ fornecedor: 'Equatorial', descricao: `conta ${id}`, valor: 1234.5, vencimento: '2026-11-10', filial: '2' }], sugestaoPares: null, ...extra });
  const celula = (c: any) => (c !== null && typeof c === 'object' ? c.v : c);
  // jsdom: Blob/File sem arrayBuffer(); lê pelo FileReader e monta um File que o leitor de planilhas aceita.
  const bytesDe = (b: Blob) => new Promise<ArrayBuffer>(r => { const f = new FileReader(); f.onload = () => r(f.result as ArrayBuffer); f.readAsArrayBuffer(b); });
  const arquivoXlsx = (buf: ArrayBuffer) => Object.assign(new File([buf], 'planos.xlsx'), { arrayBuffer: async () => buf });

  it('sugestão pelos pares do vínculo: o Classificação · Plano mais frequente nas despesas do app pareadas, com "N de M"', () => {
    // 5 títulos do plano 45 com par no app: 4 em Link, 1 em Energia → Link, 4 de 5 = 80%
    const titulos = ['1', '2', '3', '4', '5'].map(id => tit(id, { id_conta: '45', obs: `FATURA ${id}` }));
    const app = ['1', '2', '3', '4', '5'].map(id => mov(`pl-${id}`, { item: `Equatorial Energia - FATURA ${id}`, empresaNome: 'IBL NET', classificacao: id === '5' ? 'DESPESAS C/ IMÓVEIS' : 'CUSTOS OPERACIONAIS', planoContas: id === '5' ? 'Energia' : 'Link' }) as RegistroApp);
    const p = planejarSincronizacao(entradaMin({ titulos, vinculoConcluido: false, candidatosVinculo: app }));
    expect(p.vinculo!.pares).toHaveLength(5);
    expect(p.planos.linhas.find(l => l.id === '45')!.sugestaoPares).toEqual({ classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link', pares: 4, total: 5 });
    // depois do vínculo: os lançamentos ligados que vieram do app contam; os criados pela sincronização (ixc-…), não
    const ligado = (id: string, planoContas: string) => mov(id, { classificacao: 'CUSTOS OPERACIONAIS', planoContas, ixc: { acesso: 'ibl', recurso: 'fn_apagar', id: id.replace(/\D/g, ''), documento: '', sincronizadoEm: 'x', plano: '45' } }) as RegistroApp;
    const depois = planejarSincronizacao(entradaMin({ titulos: titulos.slice(0, 2), existentes: [ligado('pl-1', 'Link'), ligado('ixc-ibl-fn_apagar-2', 'Energia')] }));
    expect(depois.planos.linhas.find(l => l.id === '45')!.sugestaoPares).toEqual({ classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link', pares: 1, total: 1 });
    // receitas e pares sem plano não contam; sem pares: null
    expect(sugestaoDosPares(contarParesPorPlano([{ plano: '9', dados: { classificacao: 'RECEITAS', planoContas: 'Pix' } }, { plano: '', dados: { classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' } }]).get('9'))).toBeNull();
  });

  it('exportar: colunas, ordem por quantidade, exemplos, confiança, pré-preenchimento só com ≥ 80% e sem de-para, listas só de despesas', () => {
    const [planos, listas] = abasPlanosIxc([
      { acesso: 'ibl', linhas: [
        linha('10', 3, { nomeIxc: 'ENERGIA', sugestaoPares: { classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia', pares: 18, total: 20 } }),
        linha('45', 7, { sugestaoPares: { classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link', pares: 3, total: 4 } }),
        linha('(vazio)', 50),
      ] },
      { acesso: 'mlnet', linhas: [linha('20', 5, { dePara: { classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' }, sugestaoPares: { classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Aluguel', pares: 9, total: 9 } })] },
    ], CATALOGO)!;
    expect(planos!.linhas[0]!.map(celula)).toEqual([...CABECALHO_PLANOS]);
    const linhas = planos!.linhas.slice(1).map(l => l.map(celula));
    expect(linhas).toEqual([
      ['IBL / NET PARA', '45', '', 7, 'Equatorial · conta 45 · R$ 1.234,50 · 10/11/2026 · filial 2', '', '', 'CUSTOS OPERACIONAIS · Link', '3 de 4 = 75%', '', '', ''],
      ['ML NET', '20', '', 5, 'Equatorial · conta 20 · R$ 1.234,50 · 10/11/2026 · filial 2', '', '', 'DESPESAS C/ IMÓVEIS · Aluguel', '9 de 9 = 100%', '', '', 'CUSTOS OPERACIONAIS · Link'],
      ['IBL / NET PARA', '10', 'ENERGIA', 3, 'Equatorial · conta 10 · R$ 1.234,50 · 10/11/2026 · filial 2', '', '', 'DESPESAS C/ IMÓVEIS · Energia', '18 de 20 = 90%', 'DESPESAS C/ IMÓVEIS', 'Energia', ''],
    ]);
    expect(planos!.validacoes).toEqual([
      { intervalo: 'J2:J4', lista: "'Listas'!$A$2:$A$4", erro: expect.any(String) },
      { intervalo: 'K2:K4', lista: "'Listas'!$B$2:$B$5", erro: expect.any(String) },
    ]);
    // Primeira opção das duas listas: "(classificar pela descrição)" (plano sem plano fixo).
    expect(listas!.linhas.slice(1).map(l => l.map(celula))).toEqual([
      ['(classificar pela descrição)', '(classificar pela descrição)', '', 'CUSTOS OPERACIONAIS · Link'],
      ['CUSTOS OPERACIONAIS', 'Aluguel', '', 'DESPESAS C/ IMÓVEIS · Aluguel'],
      ['DESPESAS C/ IMÓVEIS', 'Energia', '', 'DESPESAS C/ IMÓVEIS · Energia'],
      ['', 'Link', '', ''],
    ]);
  });

  it('o arquivo gerado tem a validação de dados (lista) e é lido de volta pela importação', async () => {
    const abas = abasPlanosIxc([{ acesso: 'ibl', linhas: [linha('10', 3, { sugestaoPares: { classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia', pares: 9, total: 10 } }), linha('45', 1)] }], CATALOGO);
    const bytes = gerarXlsxFormatadoAbas(abas);
    const xml = new TextDecoder().decode(bytes);
    expect(xml).toContain(`<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="Valor fora da lista"`);
    expect(xml).toContain(`sqref="J2:J3"><formula1>&apos;Listas&apos;!$A$2:$A$4</formula1>`.replace(/&apos;/g, "'"));
    const lidas = lerPlanilhaPlanos(await lerXlsx(arquivoXlsx(bytes.buffer)));
    expect(lidas).toEqual({ linhas: [
      { linha: 2, acessoTexto: 'IBL / NET PARA', acesso: 'ibl', planoIxc: '10', classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia' },
      { linha: 3, acessoTexto: 'IBL / NET PARA', acesso: 'ibl', planoIxc: '45', classificacao: '', planoContas: '' },
    ] });
    expect(lerPlanilhaPlanos([{ nome: 'Outra', cabecalhos: ['A'], linhas: [] }]).erro).toMatch(/Planos IXC/);
  });

  it('prévia: valida cada linha contra o catálogo (só despesas) e compara com o de-para atual', () => {
    const l = (linhaN: number, acesso: any, planoIxc: string, classificacao: string, planoContas: string, acessoTexto = acesso === 'ibl' ? 'IBL / NET PARA' : 'ML NET'): LinhaImportada => ({ linha: linhaN, acessoTexto, acesso, planoIxc, classificacao, planoContas });
    const itens = previaDeParaPlanos([
      l(2, 'ibl', '10', 'despesas c/ imoveis', 'ENERGIA'),     // novo, com a grafia do catálogo
      l(3, 'ibl', '20', 'DESPESAS C/ IMÓVEIS', 'Aluguel'),     // altera
      l(4, 'mlnet', '20', 'CUSTOS OPERACIONAIS', 'Link'),      // igual
      l(5, 'ibl', '30', '', ''),                               // sem escolha
      l(6, 'ibl', '31', 'RECEITAS', 'Pix'),                    // receita
      l(7, 'ibl', '32', 'CUSTOS OPERACIONAIS', 'Energia'),     // par fora do catálogo
      l(8, 'ibl', '33', 'CUSTOS OPERACIONAIS', ''),            // incompleta
      l(9, null, '34', 'CUSTOS OPERACIONAIS', 'Link', 'XPTO'), // acesso desconhecido
      l(10, 'ibl', 'abc', 'CUSTOS OPERACIONAIS', 'Link'),      // id inválido
      l(11, 'ibl', '10', 'CUSTOS OPERACIONAIS', 'Link'),       // repetida
    ], { ibl: new Map([['20', { classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' }]]), mlnet: new Map([['20', { classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' }]]) }, CATALOGO);
    expect(itens.map(i => [i.linha, i.acao, i.motivo ?? (i.depois ? `${i.depois.classificacao} · ${i.depois.planoContas}` : '')])).toEqual([
      [2, 'novo', 'DESPESAS C/ IMÓVEIS · Energia'],
      [3, 'alterar', 'DESPESAS C/ IMÓVEIS · Aluguel'],
      [4, 'igual', 'CUSTOS OPERACIONAIS · Link'],
      [5, 'ignorada', ''],
      [6, 'invalida', '"RECEITAS" não é classificação de despesa'],
      [7, 'invalida', '"CUSTOS OPERACIONAIS · Energia" não está no plano de despesas do app'],
      [8, 'invalida', 'preencha a Classificação app e o Plano app'],
      [9, 'invalida', 'acesso "XPTO" desconhecido (use IBL / NET PARA ou ML NET)'],
      [10, 'invalida', 'id do plano "abc" inválido'],
      [11, 'invalida', 'linha repetida (mesmo acesso e id)'],
    ]);
    expect(itens[1]!.antes).toEqual({ classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' });
  });

  it('gravar: refaz a prévia no servidor, guarda o backup antes, grava novo/altera e recusa o que mudou desde a prévia; só admin', async () => {
    const cats = [...CATALOGOS, { id: 'p3', tipo: 'plano_despesas', dados: { codigo: '3', nome: 'Aluguel', categoria: 'DESPESAS C/ IMÓVEIS' } }];
    const { db, tabelas } = bancoFalso({ catalogos: cats });
    const linhas: LinhaImportada[] = [
      { linha: 2, acessoTexto: 'IBL / NET PARA', acesso: 'ibl', planoIxc: '45', classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' },
      { linha: 3, acessoTexto: 'IBL / NET PARA', acesso: 'ibl', planoIxc: '10', classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Aluguel' },
      { linha: 4, acessoTexto: 'ML NET', acesso: 'mlnet', planoIxc: '20', classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia' },
    ];
    const previa = await previaImportacaoPlanos(db, linhas);
    expect(previa.map(i => [i.planoIxc, i.acao])).toEqual([['45', 'novo'], ['10', 'alterar'], ['20', 'alterar']]);
    // alguém muda o de-para do ML NET 20 entre a prévia e a gravação
    const dp20 = [...tabelas.catalogos.values()].find(c => c.tipo === 'de_para_plano_ixc' && c.dados.acesso === 'mlnet' && c.dados.planoIxc === '20')!;
    dp20.dados = { ...dp20.dados, planoContas: 'Energia', classificacao: 'DESPESAS C/ IMÓVEIS' };
    const conferidos = previa.map(i => ({ acesso: i.acesso!, planoIxc: i.planoIxc, antes: i.antes, depois: i.depois! }));
    const r = await gravarImportacaoPlanos(db, linhas, conferidos, 'admin-1', '2026-11-22T12:00:00Z');
    expect(r.gravadas).toBe(2);
    expect(r.falhas.map(f => [f.acesso, f.planoIxc])).toEqual([['mlnet', '20']]); // agora é "igual": refeita a prévia, não grava
    const dp = (acesso: string, id: string) => [...tabelas.catalogos.values()].find(c => c.tipo === 'de_para_plano_ixc' && c.dados.acesso === acesso && c.dados.planoIxc === id)?.dados;
    expect([dp('ibl', '45')?.planoContas, dp('ibl', '10')?.planoContas]).toEqual(['Link', 'Aluguel']);
    const backups = [...tabelas.catalogos.values()].filter(c => c.tipo === TIPO_BACKUP_DE_PARA);
    expect(backups.map(b => b.dados)).toEqual([{ em: '2026-11-22T12:00:00Z', por: 'admin-1', itens: [
      { acesso: 'ibl', planoIxc: '45', antes: null }, { acesso: 'ibl', planoIxc: '10', antes: { classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia' } },
    ] }]);
    // de-para atual diferente do que a tela conferiu: recusa
    const r2 = await gravarImportacaoPlanos(db, [{ ...linhas[0]!, classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia' }], [{ acesso: 'ibl', planoIxc: '45', antes: null, depois: { classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia' } }], 'admin-1');
    expect(r2).toEqual({ gravadas: 0, falhas: [{ acesso: 'ibl', planoIxc: '45', motivo: 'O de-para atual mudou desde a prévia; nada foi gravado' }] });
    const naoAdmin = { userId: 'u1', supabase: { ...db, rpc: async () => ({ data: false, error: null }) } };
    await expect((previaDeParaPlanosIxc as any).handler({ context: naoAdmin, data: { linhas: [] } })).rejects.toThrow(/administrador/);
    await expect((gravarDeParaPlanosIxc as any).handler({ context: naoAdmin, data: { linhas: [], conferidos: [] } })).rejects.toThrow(/administrador/);
  });

  it('tela: exportar um acesso ou os dois (depois de simular os dois); importar mostra a prévia e só grava ao confirmar', async () => {
    (simularSincronizacaoIxc as any).nome = 'simular'; (previaDeParaPlanosIxc as any).nome = 'previaDePara'; (gravarDeParaPlanosIxc as any).nome = 'gravarDePara';
    const blobs: Blob[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b: any) => { blobs.push(b); return 'blob:1'; });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const confirmar = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const planoTela = (acesso: string, id: string) => ({ acesso, completo: true, vinculoConcluido: true, assinatura: 'a', gravacao: { despesas: true, receitas: false }, operacoes: [], simuladas: [], pendencias: [], conflitos: [], avisos: [],
      resumo: { criar: 0, atualizar: 0, pagar: 0, cancelar: 0, pendencias: 0, conflitos: 0 }, planos: { campo: 'id_conta', nomesDisponiveis: false, linhas: [linha(id, 2)] } });
    render(<IxcSincronizacaoAdmin isAdmin />);
    sb.resultados.simular = planoTela('ibl', '10');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Simular IXC IBL / NET PARA' })); });
    expect((screen.getByRole('button', { name: /os dois acessos/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /Exportar planos IXC \(Excel\) · IBL \/ NET PARA/ }));
    sb.resultados.simular = planoTela('mlnet', '77');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Simular IXC ML NET' })); });
    fireEvent.click(screen.getByRole('button', { name: /os dois acessos/ }));
    expect(blobs).toHaveLength(2);
    const buf = await bytesDe(blobs[1]!);
    const dois = lerPlanilhaPlanos(await lerXlsx(arquivoXlsx(buf)));
    expect(dois.linhas.map(l => [l.acesso, l.planoIxc]).sort()).toEqual([['ibl', '10'], ['mlnet', '77']]);
    // importar: prévia do servidor, nada gravado até confirmar
    sb.resultados.previaDePara = { itens: [
      { linha: 2, acesso: 'ibl', planoIxc: '10', acao: 'novo', antes: null, depois: { classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' } },
      { linha: 3, acesso: 'mlnet', planoIxc: '77', acao: 'invalida', motivo: '"X · Y" não está no plano de despesas do app', antes: null, depois: null },
    ] };
    sb.resultados.gravarDePara = { gravadas: 1, falhas: [] };
    const entrada = screen.getByLabelText('Planilha de de-para dos planos') as HTMLInputElement;
    await act(async () => { fireEvent.change(entrada, { target: { files: [arquivoXlsx(buf)] } }); await new Promise(r => setTimeout(r, 0)); });
    expect(sb.chamadas.find(c => c[0] === 'previaDePara')![1].data.linhas).toHaveLength(2);
    expect(sb.chamadas.some(c => c[0] === 'gravarDePara')).toBe(false);
    expect(document.querySelector('[data-previa-de-para]')!.textContent).toMatch(/novos 1 · alterados 0 · iguais 0 · sem escolha 0 · inválidos 1/);
    expect(document.querySelector('[data-previa-linha="3"]')!.textContent).toMatch(/Inválida \(não grava\).*não está no plano de despesas/);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Gravar de-para (1)' })); });
    expect(confirmar).toHaveBeenCalled();
    expect(sb.chamadas.find(c => c[0] === 'gravarDePara')![1].data.conferidos).toEqual([{ acesso: 'ibl', planoIxc: '10', antes: null, depois: { classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' } }]);
    expect(document.querySelector('[data-resultado-de-para]')!.textContent).toMatch(/1 gravado\(s\)\. Simule de novo/);
  });
});

// ---------- Despesa padrão (classificar pela descrição), de-para de contas e conta diferente no IXC ----------
import { CLASSIFICAR_PELA_DESCRICAO, CONTA_IGNORAR, CONTA_NAO_USAR, MOTIVO_DESPESA_PADRAO, opcoesContaApp, type DeParaPlano } from '@/lib/ixc-sincronizacao';
import { abasContasIxc, lerPlanilhaContas, previaDeParaContas } from '@/lib/ixc-contas-planilha';
import { gravarImportacaoContas, salvarDeParaConta, salvarEscolhaTitulo, salvarEscolhaTituloIxc, TIPO_BACKUP_DE_PARA_CONTA } from '@/lib/ixc-sincronizacao.functions';

describe('IXC · despesa padrão, de-para de contas e conta diferente no IXC', () => {
  const PLANOS_APP = [{ nome: 'Energia', categoria: 'DESPESAS C/ IMÓVEIS' }, { nome: 'Link', categoria: 'CUSTOS OPERACIONAIS' }, { nome: 'Tarifas Bancárias', categoria: 'DESPESAS FINANCEIRAS' }];
  const DEPARA = new Map<string, DeParaPlano>([
    ['10', { classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia' }], ['20', { classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' }],
    ['43808', { classificacao: '', planoContas: '', pelaDescricao: true }], // DESPESA PADRÃO
  ]);
  const BANCOS_APP = [
    { id: 36, nome: 'TAILÂNDIA / 24703-0', empresaNome: 'IBL NET', filial: 'Filial - Tailândia', tipo: 'banco', ativa: true },
    { id: 39, nome: 'PARAGOMINAS (ER DE ABREU) / 26517-9', empresaNome: 'IBL NET', filial: 'Filial - Paragominas (ER DE ABREU)', tipo: 'banco', ativa: true },
    { id: 37, nome: 'MÃE DO RIO / 101-5', empresaNome: 'IBL NET', filial: 'Filial - Mãe do Rio', tipo: 'banco', ativa: true },
    { id: 100, nome: 'Dinheiro', empresaNome: 'TODAS', tipo: 'caixa' },
  ] as any[];
  const CONTAS = new Map<string, ContaIxcCadastro>([
    ['1', { nome: 'CAIXA LOJA TAILANDIA', tipo: 'C' }], ['5', { nome: 'CAIXA FROTAS', tipo: 'C' }], ['6', { nome: 'BRADESCO 6', tipo: 'B' }],
    ['7', { nome: 'BRADESCO CC 24.703-0', tipo: 'B' }], ['8', { nome: 'BRADESCO 26517-9', tipo: 'B' }],
  ]);
  const pago = (id: string, p: Partial<Record<string, string>> = {}) => tit(id, { status: 'F', data_pagamento: '2026-11-11', valor_pago: '100.00', ...p });
  const aberto = (id: string, p: Partial<Record<string, string>> = {}) => tit(id, { status: 'A', ...p });
  const entrada = (titulos: Linha[], p: Partial<EntradaPlano> = {}) => entradaMin({ titulos, contasIxc: CONTAS, bancosApp: BANCOS_APP, planosApp: PLANOS_APP, deParaPlanos: DEPARA, ...p });
  const dados = (p: { operacoes: { ixcId: string; dados: any }[] }, ixcId: string) => p.operacoes.find(o => o.ixcId === ixcId)!.dados;
  /** Despesa do app (histórico para a regra do fornecedor "Equatorial Energia"). */
  const hist = (id: string, item: string, classificacao: string, planoContas: string): RegistroApp => ({ id, updated_at: 'v0', dados: { id, item, classificacao, planoContas, origem: 'manual', empresaNome: 'IBL NET', valor: 100, dataVencimento: '2026-10-05' } });
  const luz = (n: number) => Array.from({ length: n }, (_, i) => hist(`h-luz-${i}`, 'Equatorial Energia - luz', 'DESPESAS C/ IMÓVEIS', 'Energia'));
  const link = (n: number) => Array.from({ length: n }, (_, i) => hist(`h-link-${i}`, 'Equatorial Energia - link', 'CUSTOS OPERACIONAIS', 'Link'));

  // A1 · regra do fornecedor, classificador, escolha do analista e pendência
  it('A1 fornecedor: 4 de 5 despesas do app com o mesmo fornecedor (80%) classificam o título do plano 43808; a contagem mostra "por fornecedor"', () => {
    const p = planejarSincronizacao(entrada([aberto('1', { id_conta: '43808' })], { existentes: [...luz(4), ...link(1)] }));
    expect(dados(p, '1')).toMatchObject({ classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia', ixc: { plano: '43808' } });
    expect(p.classificacaoDespesas).toEqual({ deDePara: 0, porEscolhaFornecedor: 0, porDescricaoForte: 0, porEscolha: 0, porFornecedor: 1, porClassificador: 0, pendentes: 0 });
  });
  it('A1 fornecedor abaixo de 80% (3 de 5) não basta: sem classificador seguro → "DESPESA PADRÃO – escolher plano", nada é gravado', () => {
    const p = planejarSincronizacao(entrada([aberto('1', { id_conta: '43808' })], { existentes: [...luz(3), ...link(2)] }));
    expect(p.operacoes.find(o => o.ixcId === '1')).toBeUndefined();
    expect(p.pendencias.find(x => x.ixcId === '1')!.motivo).toBe(MOTIVO_DESPESA_PADRAO);
    expect(p.classificacaoDespesas).toEqual({ deDePara: 0, porEscolhaFornecedor: 0, porDescricaoForte: 0, porEscolha: 0, porFornecedor: 0, porClassificador: 0, pendentes: 1 });
  });
  it('A1 fornecedor sem histórico: o classificador automático pela descrição (tarifa em saída → Tarifas Bancárias)', () => {
    const p = planejarSincronizacao(entrada([aberto('2', { id_conta: '43808', id_fornecedor: '999', obs: 'TARIFA BANCARIA' })]));
    expect(dados(p, '2')).toMatchObject({ classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Tarifas Bancárias' });
    expect(p.classificacaoDespesas.porClassificador).toBe(1);
  });
  it('A1 escolha do analista vale antes da regra do fornecedor e conta como escolha', () => {
    const p = planejarSincronizacao(entrada([aberto('1', { id_conta: '43808' })], { existentes: [...luz(4), ...link(1)], escolhasTitulos: new Map([['1', { classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' }]]) }));
    expect(dados(p, '1')).toMatchObject({ classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' });
    expect(p.classificacaoDespesas).toMatchObject({ porEscolha: 1, porFornecedor: 0 });
  });
  it('A1 de-para fixo (plano 10) continua valendo e conta como "pelo de-para"', () => {
    const p = planejarSincronizacao(entrada([aberto('1', { id_conta: '10' })]));
    expect(dados(p, '1')).toMatchObject({ classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia' });
    expect(p.classificacaoDespesas.deDePara).toBe(1);
  });
  it('A1 título já ligado cujo plano virou "pela descrição" no IXC é reclassificado pelo fornecedor (Link), sem plano fixo', () => {
    const ligado = mov('pl-1', { empresaNome: 'IBL NET', ixc: { acesso: 'ibl', recurso: 'fn_apagar', id: '1', documento: '', sincronizadoEm: 'x', plano: '10' } });
    const p = planejarSincronizacao(entrada([aberto('1', { id_conta: '43808' })], { existentes: [ligado as RegistroApp, ...link(5)] }));
    expect(dados(p, '1')).toMatchObject({ classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link', ixc: { plano: '43808' } });
  });

  // A2 · marcar planos como "classificar pela descrição" (de-para e planilha)
  it('A2 de-para: marcar um plano como "classificar pela descrição" grava sem plano fixo; voltar a plano fixo; confere a versão', async () => {
    const { db, tabelas } = bancoFalso({ catalogos: CATALOGOS });
    expect(await salvarDeParaPlano(db, 'ibl', '43808', { classificacao: '', planoContas: '', pelaDescricao: true }, null, 'DESPESA PADRÃO')).toEqual({ classificacao: '', planoContas: '', pelaDescricao: true });
    const linha = [...tabelas.catalogos.values()].find(c => c.tipo === 'de_para_plano_ixc' && c.dados.planoIxc === '43808');
    expect(linha!.dados).toMatchObject({ acesso: 'ibl', pelaDescricao: true, classificacao: '', planoContas: '' });
    expect(await salvarDeParaPlano(db, 'ibl', '43808', { classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' }, { classificacao: '', planoContas: '', pelaDescricao: true })).toEqual({ classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' });
    // a tela mostrava "sem de-para" (null), mas agora há um plano fixo: recusa
    await expect(salvarDeParaPlano(db, 'ibl', '43808', { classificacao: '', planoContas: '', pelaDescricao: true }, null)).rejects.toThrow(/alterado por outra pessoa/);
  });
  it('A2 planilha de planos: o token "(classificar pela descrição)" é aceito na prévia e aparece no de-para atual da exportação', () => {
    const catalogo = [{ nome: 'Energia', categoria: 'DESPESAS C/ IMÓVEIS' }, { nome: 'Link', categoria: 'CUSTOS OPERACIONAIS' }];
    const previa = previaDeParaPlanos([{ linha: 2, acessoTexto: 'IBL / NET PARA', acesso: 'ibl', planoIxc: '43808', classificacao: CLASSIFICAR_PELA_DESCRICAO, planoContas: '' }], { ibl: new Map() }, catalogo);
    expect(previa).toEqual([expect.objectContaining({ acao: 'novo', depois: { classificacao: '', planoContas: '', pelaDescricao: true } })]);
    const abas = abasPlanosIxc([{ acesso: 'ibl', linhas: [{ id: '43808', nomeIxc: '', quantidade: 2, exemplo: '', dePara: { classificacao: '', planoContas: '', pelaDescricao: true }, sugestao: null, sugestaoPares: null }] }], catalogo);
    expect(abas[0]!.linhas[1]![11]).toMatchObject({ v: CLASSIFICAR_PELA_DESCRICAO });
    expect(abas[1]!.linhas[1]![0]).toMatchObject({ v: CLASSIFICAR_PELA_DESCRICAO }); // primeira opção da lista de classificações
  });
  it('A2 escolha do analista por título: grava em catalogos (ixc_escolha_titulo), troca, recusa plano fora do app e limpa', async () => {
    const { db, tabelas } = bancoFalso({ catalogos: CATALOGOS });
    const escolhas = () => [...tabelas.catalogos.values()].filter(c => c.tipo === 'ixc_escolha_titulo').map(c => c.dados);
    await salvarEscolhaTitulo(db, 'ibl', '77', { classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' });
    expect(escolhas()).toEqual([{ acesso: 'ibl', ixcId: '77', classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Link' }]);
    await salvarEscolhaTitulo(db, 'ibl', '77', { classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia' });
    expect(escolhas()).toEqual([{ acesso: 'ibl', ixcId: '77', classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia' }]);
    await expect(salvarEscolhaTitulo(db, 'ibl', '77', { classificacao: 'CUSTOS OPERACIONAIS', planoContas: 'Inexistente' })).rejects.toThrow(/plano de despesa do app/);
    await salvarEscolhaTitulo(db, 'ibl', '77', null);
    expect(escolhas()).toEqual([]);
  });

  // A3 · contagem na simulação (coberta acima) e o título pago pelo de-para, B5/B6
  it('B5 "(ignorar despesas desta conta)": título pago nessa conta não é criado nem atualizado; só aparece como ignorado na simulação', () => {
    const ligado = mov('pl-9', { empresaNome: 'IBL NET', ixc: { acesso: 'ibl', recurso: 'fn_apagar', id: '9', documento: '', sincronizadoEm: 'x', plano: '10' } });
    const p = planejarSincronizacao(entrada([pago('9', { conta_pagamento: '5', id_conta: '10' }), pago('11', { conta_pagamento: '7', id_conta: '10' })],
      { existentes: [ligado as RegistroApp], deParaContas: new Map([['5', CONTA_IGNORAR]]) }));
    expect(p.operacoes.map(o => o.ixcId)).toEqual(['11']);
    expect(p.pendencias).toEqual([]);
    expect(p.ignoradosPorConta).toEqual([{ contaIxc: '5', nomeIxc: 'CAIXA FROTAS', titulos: 1 }]);
    expect(p.contasPagamento.map(c => c.contaIxc)).toEqual(['7']); // a conta ignorada não entra na tabela de pagamentos
  });
  it('B5 "(não usar em despesa)": título pago nessa conta entra como "pago no IXC — escolher a conta" (sem conta, com aviso)', () => {
    const p = planejarSincronizacao(entrada([pago('12', { conta_pagamento: '6', id_conta: '10' })], { deParaContas: new Map([['6', CONTA_NAO_USAR]]) }));
    expect(dados(p, '12')).toMatchObject({ ixcPagoSemConta: true, ixcBaixa: true, banco: '' });
    expect(p.avisos.some(a => a.texto.startsWith('pago no IXC — escolher a conta') && a.texto.includes('não usar em despesa'))).toBe(true);
    expect(p.contasPagamento).toEqual([expect.objectContaining({ contaIxc: '6', destino: 'sem_conta', contaApp: CONTA_NAO_USAR, origem: 'de_para' })]);
  });
  it('B6 de-para → conta do app: Dinheiro; conta bancária pelo nome (vence a automática); nome que não existe vira "sem conta"', () => {
    const p = planejarSincronizacao(entrada([
      pago('21', { conta_pagamento: '1', id_conta: '10' }), pago('22', { conta_pagamento: '7', id_conta: '10' }), pago('23', { conta_pagamento: '8', id_conta: '10' }),
    ], { deParaContas: new Map([['1', 'Dinheiro'], ['7', 'PARAGOMINAS (ER DE ABREU) / 26517-9'], ['8', 'NOME QUE NAO EXISTE']]) }));
    expect(dados(p, '21')).toMatchObject({ banco: 'Dinheiro', status: 'conciliado' });
    expect(dados(p, '22')).toMatchObject({ banco: 'PARAGOMINAS (ER DE ABREU) / 26517-9', ixcBaixa: true });
    expect(dados(p, '22')).not.toHaveProperty('marcadoPagamento');
    expect(dados(p, '23')).toMatchObject({ ixcPagoSemConta: true, banco: '' });
    expect(p.contasPagamento.map(c => [c.contaIxc, c.origem])).toEqual([['1', 'de_para'], ['7', 'de_para'], ['8', 'de_para']]);
  });

  // C9 · conciliado com conta diferente no IXC: lista, sem conflito e sem gravar
  it('C9 conciliado no app com conta diferente no IXC: vai para "Conta diferente no IXC" (não é conflito, nada é gravado)', () => {
    const conciliadoLig = mov('pl-3', { empresaNome: 'IBL NET', banco: 'TAILÂNDIA / 24703-0', status: 'conciliado', dataPagamento: '2026-11-09', conciliadoCom: 'EXT-3', vinculadoA: 'EXT-3',
      ixc: { acesso: 'ibl', recurso: 'fn_apagar', id: '3', documento: '', sincronizadoEm: 'x', plano: '10' } });
    const p = planejarSincronizacao(entrada([pago('3', { conta_pagamento: '8', id_conta: '10', data_pagamento: '2026-11-09' })], { existentes: [conciliadoLig as RegistroApp] }));
    expect(p.operacoes).toEqual([]);
    expect(p.conflitos).toEqual([]);
    expect(p.contasDiferentesNoIxc).toEqual([expect.objectContaining({ id: 'pl-3', ixcId: '3', empresa: 'IBL NET', contaApp: 'TAILÂNDIA / 24703-0', contaIxc: 'PARAGOMINAS (ER DE ABREU) / 26517-9' })]);
  });

  // Planilha de contas: exportar, ler de volta, prévia
  it('planilha de contas: uma linha por conta do IXC com sugestão automática e de-para atual; exporta e lê de volta', async () => {
    const p = planejarSincronizacao(entrada([pago('31', { conta_pagamento: '7', id_conta: '10' })], { deParaContas: new Map([['8', 'Dinheiro']]) }));
    expect(p.contas.find(c => c.contaIxc === '7')).toEqual({ contaIxc: '7', nomeIxc: 'BRADESCO CC 24.703-0', tipoIxc: 'B', titulosPagos: 1, empresas: ['IBL NET'], sugestao: 'TAILÂNDIA / 24703-0', deParaAtual: '' });
    expect(p.contas.find(c => c.contaIxc === '8')).toMatchObject({ titulosPagos: 0, deParaAtual: 'Dinheiro' });
    expect(p.opcoesConta).toEqual(['Dinheiro', CONTA_NAO_USAR, CONTA_IGNORAR, 'MÃE DO RIO / 101-5', 'PARAGOMINAS (ER DE ABREU) / 26517-9', 'TAILÂNDIA / 24703-0']);
    const bytes = gerarXlsxFormatadoAbas(abasContasIxc([{ acesso: 'ibl', contas: p.contas }], p.opcoesConta));
    const arquivo = Object.assign(new File([bytes.buffer], 'contas.xlsx'), { arrayBuffer: async () => bytes.buffer });
    const lidas = lerPlanilhaContas(await lerXlsx(arquivo));
    expect(lidas.erro).toBeUndefined();
    expect(lidas.linhas.find(l => l.contaIxc === '7')).toEqual({ linha: expect.any(Number), acessoTexto: 'IBL / NET PARA', acesso: 'ibl', contaIxc: '7', nomeIxc: 'BRADESCO CC 24.703-0', contaApp: 'TAILÂNDIA / 24703-0' });
  });
  it('prévia do de-para de contas: valida a "Conta do app" (contas do app, Dinheiro e especiais), marca igual, ignora em branco e recusa o desconhecido e o repetido', () => {
    const opcoes = opcoesContaApp(['TAILÂNDIA / 24703-0', 'MÃE DO RIO / 101-5']);
    const base = { acessoTexto: 'IBL / NET PARA', acesso: 'ibl' as const, nomeIxc: '' };
    const itens = previaDeParaContas([
      { linha: 2, ...base, contaIxc: '7', contaApp: 'tailândia / 24703-0' },
      { linha: 3, ...base, contaIxc: '5', contaApp: CONTA_IGNORAR },
      { linha: 4, ...base, contaIxc: '6', contaApp: 'Inexistente' },
      { linha: 5, ...base, contaIxc: '8', contaApp: '' },
      { linha: 6, ...base, contaIxc: '7', contaApp: 'MÃE DO RIO / 101-5' },
      { linha: 7, ...base, contaIxc: '9', contaApp: 'Dinheiro' },
    ], { ibl: new Map([['9', 'Dinheiro']]) }, opcoes);
    expect(itens.map(i => [i.linha, i.acao, i.depois])).toEqual([
      [2, 'novo', 'TAILÂNDIA / 24703-0'], [3, 'novo', CONTA_IGNORAR], [4, 'invalida', null], [5, 'ignorada', null], [6, 'invalida', null], [7, 'igual', 'Dinheiro'],
    ]);
    expect(itens[2]!.motivo).toMatch(/não é conta do app/);
    expect(itens[4]!.motivo).toMatch(/repetida/);
  });
  it('gravar o de-para de contas: refaz a prévia, guarda o backup antes (de_para_conta_ixc_backup) e recusa o que já não confere', async () => {
    const bancos = [{ id: 'b36', dados: { nome: 'TAILÂNDIA / 24703-0', empresaNome: 'IBL NET', ativa: true, tipo: 'banco' } }, { id: 'b39', dados: { nome: 'PARAGOMINAS (ER DE ABREU) / 26517-9', empresaNome: 'IBL NET', ativa: true, tipo: 'banco' } }];
    const { db, tabelas } = bancoFalso({ catalogos: CATALOGOS, bancos });
    const linhas = [
      { linha: 2, acessoTexto: 'IBL / NET PARA', acesso: 'ibl' as const, contaIxc: '7', nomeIxc: 'BRADESCO CC 24.703-0', contaApp: 'TAILÂNDIA / 24703-0' },
      { linha: 3, acessoTexto: 'IBL / NET PARA', acesso: 'ibl' as const, contaIxc: '5', nomeIxc: 'CAIXA FROTAS', contaApp: CONTA_IGNORAR },
    ];
    const conferidos = [{ acesso: 'ibl' as const, contaIxc: '7', antes: null, depois: 'TAILÂNDIA / 24703-0' }, { acesso: 'ibl' as const, contaIxc: '5', antes: null, depois: CONTA_IGNORAR }];
    const r = await gravarImportacaoContas(db, linhas, conferidos, 'analista');
    expect(r).toMatchObject({ gravadas: 2, falhas: [] });
    const backups = [...tabelas.catalogos.values()].filter(c => c.tipo === TIPO_BACKUP_DE_PARA_CONTA);
    expect(backups).toHaveLength(1);
    expect(backups[0]!.dados.itens).toEqual([{ acesso: 'ibl', contaIxc: '7', antes: null }, { acesso: 'ibl', contaIxc: '5', antes: null }]);
    const deParas = () => [...tabelas.catalogos.values()].filter(c => c.tipo === 'de_para_conta_ixc').map(c => [c.dados.contaIxc, c.dados.contaApp]).sort();
    expect(deParas()).toEqual([['5', CONTA_IGNORAR], ['7', 'TAILÂNDIA / 24703-0']]);
    // a tela não foi atualizada: a prévia agora mostra "igual"/"alterar", e nada é gravado de novo
    const de_novo = await gravarImportacaoContas(db, linhas, conferidos, 'analista');
    expect(de_novo.gravadas).toBe(0);
    expect(de_novo.falhas).toHaveLength(2);
    expect(deParas()).toEqual([['5', CONTA_IGNORAR], ['7', 'TAILÂNDIA / 24703-0']]);
    await expect(salvarDeParaConta(db, 'ibl', '9', 'Inexistente', null)).rejects.toThrow(/não é conta do app/);
  });
});

describe('IXC · tela: despesa padrão, contas, conta diferente e títulos ignorados', () => {
  it('mostra "DESPESA PADRÃO – escolher plano" (sem gravar até escolher), a contagem por regra, ignorados, conta diferente e a planilha de contas', async () => {
    (simularSincronizacaoIxc as any).nome = 'simular'; (salvarEscolhaTituloIxc as any).nome = 'salvarEscolha';
    const { useStore } = await import('@/lib/store');
    useStore.setState({ planoDespesas: [{ codigo: '2', nome: 'Link', categoria: 'CUSTOS OPERACIONAIS', codigoCategoria: '3' }], planoReceitas: [] } as any);
    const padrao = { id: 'x', ixcId: '7', descricao: 'Equatorial Energia', motivo: MOTIVO_DESPESA_PADRAO, detalhe: { fornecedor: 'Equatorial Energia', valor: 100, vencimento: '2026-11-10', filial: '1' } };
    sb.resultados.simular = {
      acesso: 'ibl', completo: true, vinculoConcluido: true, assinatura: 'a1', gravacao: { despesas: true, receitas: false },
      operacoes: [], simuladas: [], pendencias: [padrao], conflitos: [], avisos: [], resumo: { criar: 0, atualizar: 0, pagar: 0, cancelar: 0, pendencias: 1, conflitos: 0 },
      horizonte: { limite: '2027-11-22', foraDoHorizonte: 0, porMes: [] }, titulosRepetidos: 0,
      planos: { campo: 'id_conta', nomesDisponiveis: false, linhas: [{ id: '43808', nomeIxc: '', quantidade: 2, exemplo: 'Equatorial Energia', dePara: { classificacao: '', planoContas: '', pelaDescricao: true }, sugestao: null }] },
      contasPagamento: [], ignoradosPorConta: [{ contaIxc: '5', nomeIxc: 'CAIXA FROTAS', titulos: 1 }],
      classificacaoDespesas: { deDePara: 2, porEscolha: 0, porFornecedor: 1, porClassificador: 0, pendentes: 1 },
      contasDiferentesNoIxc: [{ id: 'pl-3', ixcId: '3', descricao: 'ENERGIA', empresa: 'IBL NET', contaApp: 'TAILÂNDIA / 24703-0', contaIxc: 'PARAGOMINAS (ER DE ABREU) / 26517-9' }],
      contas: [{ contaIxc: '7', nomeIxc: 'BRADESCO CC 24.703-0', tipoIxc: 'B', titulosPagos: 1, empresas: ['IBL NET'], sugestao: 'TAILÂNDIA / 24703-0', deParaAtual: '' }],
      opcoesConta: ['Dinheiro', '(não usar em despesa)', '(ignorar despesas desta conta)', 'TAILÂNDIA / 24703-0'],
      pagasNoAppAbertasNoIxc: [], estatisticas: { titulosLidos: 1, porFilial: [], porStatus: { A: 1 } }, leituras: [], recebimentos: { lidos: 0, porTipo: [], emDinheiro: 0, criarDinheiro: 0 }, dePara: [],
    };
    render(<IxcSincronizacaoAdmin isAdmin />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Simular IXC IBL / NET PARA' })); });
    expect(document.querySelector('[data-lista="despesa-padrao"]')!.textContent).toMatch(/DESPESA PADRÃO – escolher plano \(1\)/);
    expect(document.querySelector('[data-despesa-padrao="7"]')).toBeTruthy();
    // sem plano escolhido, o botão de salvar fica desligado (nada é gravado sem escolha)
    expect((document.querySelector('[data-salvar-escolha="7"]') as HTMLButtonElement).disabled).toBe(true);
    expect(document.querySelector('[data-classificacao-despesas]')!.textContent).toMatch(/pelo de-para 2 · pela escolha do analista 0 · pelo fornecedor 1 · pelo classificador 0 · DESPESA PADRÃO pendente 1/);
    expect(document.querySelector('[data-ignorados]')!.textContent).toMatch(/"\(ignorar despesas desta conta\)" \(não criados nem atualizados\): 1 · CAIXA FROTAS: 1/);
    expect(document.querySelector('[data-lista="contas-diferentes-no-ixc"]')!.textContent).toMatch(/Conta diferente no IXC \(1\) · conciliadas no app/);
    expect(document.querySelector('[data-planilha-contas]')).toBeTruthy();
    expect(document.querySelector('[data-pela-descricao-ativo="43808"]')).toBeTruthy();
    // a DESPESA PADRÃO não aparece de novo na lista geral de pendências
    expect(document.querySelector('[data-lista="pendencias"]')).toBeNull();
  });
});

describe('IXC · tela: possível Ficha Sócio — confirmar', () => {
  it('lista a decisão (Ficha Sócio / Despesa normal, sócio pré-selecionado, aplicar às parcelas) e a contagem; sem decisão nada é gravado', async () => {
    (simularSincronizacaoIxc as any).nome = 'simular'; (salvarDecisaoFichaIxc as any).nome = 'salvarDecisaoFicha';
    const { useStore } = await import('@/lib/store');
    useStore.setState({ planoDespesas: [], planoReceitas: [] } as any);
    sb.resultados.simular = {
      acesso: 'ibl', completo: true, vinculoConcluido: true, assinatura: 'a2', gravacao: { despesas: true, receitas: false }, operacoes: [], simuladas: [],
      pendencias: [{ recurso: 'fn_apagar', ixcId: '2', descricao: 'Edgar Oliveira Abreu - Aluguel', motivo: MOTIVO_FICHA_SOCIO_CONFIRMAR, detalhe: { fornecedor: 'Edgar Oliveira Abreu', valor: 100, vencimento: '2026-11-10', filial: '1' } }],
      conflitos: [], avisos: [], resumo: { criar: 0, atualizar: 0, pagar: 0, cancelar: 0, pendencias: 1, conflitos: 0 },
      horizonte: { limite: '2027-11-22', foraDoHorizonte: 0, porMes: [] }, titulosRepetidos: 0,
      planos: { campo: 'id_conta', nomesDisponiveis: false, linhas: [] }, contasPagamento: [], ignoradosPorConta: [],
      classificacaoDespesas: { deDePara: 0, porEscolha: 0, porFornecedor: 0, porClassificador: 0, pendentes: 0 },
      fichaSocio: { pendentes: 1, confirmadasFicha: 0, confirmadasNormal: 0 }, contasDiferentesNoIxc: [], contas: [], opcoesConta: [], pagasNoAppAbertasNoIxc: [],
      estatisticas: { titulosLidos: 1, porFilial: [], porStatus: { F: 1 } }, leituras: [], recebimentos: { lidos: 0, porTipo: [], emDinheiro: 0, criarDinheiro: 0 }, dePara: [],
    };
    render(<IxcSincronizacaoAdmin isAdmin />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Simular IXC IBL / NET PARA' })); });
    expect(document.querySelector('[data-ficha-socio]')!.textContent).toMatch(/aguardando o analista/);
    const linha = document.querySelector('[data-ficha-socio-item="2"]') as HTMLElement;
    expect(linha).toBeTruthy();
    expect((linha.querySelector('[data-socio-ficha="2"]') as HTMLSelectElement).value).toBe('Edgar Oliveira Abreu');
    expect(linha.querySelector('[data-aplicar-parcelas="2"]')).toBeTruthy();
    expect(linha.querySelector('[data-decidir-ficha="2"]')!.textContent).toBe('Ficha Sócio');
    expect(linha.querySelector('[data-decidir-normal="2"]')!.textContent).toBe('Despesa normal');
    // fora da lista geral de pendências (não duplica)
    expect(document.querySelector('[data-lista="pendencias"]')).toBeNull();
  });
  it('sem sócio escolhido o botão "Ficha Sócio" fica desabilitado; com sócio pré-selecionado ele habilita', async () => {
    const pend = (fornecedor: string) => ({ recurso: 'fn_apagar', ixcId: '4', descricao: `${fornecedor} - PROVISIONAMENTO`, motivo: MOTIVO_FICHA_SOCIO_CONFIRMAR, detalhe: { fornecedor, valor: 50, vencimento: '2026-11-10', filial: '1' } });
    const base = { acesso: 'ibl', completo: true, vinculoConcluido: true, assinatura: 'a4', gravacao: { despesas: true, receitas: false }, operacoes: [], simuladas: [], conflitos: [], avisos: [], resumo: { criar: 0, atualizar: 0, pagar: 0, cancelar: 0, pendencias: 1, conflitos: 0 }, horizonte: { limite: '2027-11-22', foraDoHorizonte: 0, porMes: [] }, titulosRepetidos: 0, planos: { campo: 'id_conta', nomesDisponiveis: false, linhas: [] }, contasPagamento: [], ignoradosPorConta: [], classificacaoDespesas: { deDePara: 0, porEscolha: 0, porFornecedor: 0, porClassificador: 0, pendentes: 0 }, fichaSocio: { pendentes: 1, confirmadasFicha: 0, confirmadasNormal: 0, aguardandoPagamento: 0 }, contasDiferentesNoIxc: [], contas: [], opcoesConta: [], pagasNoAppAbertasNoIxc: [], estatisticas: { titulosLidos: 1, porFilial: [], porStatus: {} }, leituras: [], recebimentos: { lidos: 0, porTipo: [], emDinheiro: 0, criarDinheiro: 0 }, dePara: [] };
    sb.resultados.simular = { ...base, pendencias: [pend('Equatorial Energia')] };
    render(<IxcSincronizacaoAdmin isAdmin />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Simular IXC IBL / NET PARA' })); });
    expect((document.querySelector('[data-decidir-ficha="4"]') as HTMLButtonElement).disabled).toBe(true);
    expect((document.querySelector('[data-socio-ficha="4"]') as HTMLSelectElement).value).toBe('');
    cleanup();
    sb.resultados.simular = { ...base, pendencias: [pend('Edgar Oliveira Abreu')] };
    render(<IxcSincronizacaoAdmin isAdmin />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Simular IXC IBL / NET PARA' })); });
    expect((document.querySelector('[data-decidir-ficha="4"]') as HTMLButtonElement).disabled).toBe(false);
  });

  it('aguardando pagamento no IXC: não aparece em pendências; lista recolhível com a contagem', async () => {
    const base = { acesso: 'ibl', completo: true, vinculoConcluido: true, assinatura: 'a5', gravacao: { despesas: true, receitas: false }, operacoes: [], simuladas: [], conflitos: [], avisos: [], resumo: { criar: 0, atualizar: 0, pagar: 0, cancelar: 0, pendencias: 0, conflitos: 0 }, horizonte: { limite: '2027-11-22', foraDoHorizonte: 0, porMes: [] }, titulosRepetidos: 0, planos: { campo: 'id_conta', nomesDisponiveis: false, linhas: [] }, contasPagamento: [], ignoradosPorConta: [], classificacaoDespesas: { deDePara: 0, porEscolha: 0, porFornecedor: 0, porClassificador: 0, pendentes: 0 }, fichaSocio: { pendentes: 0, confirmadasFicha: 0, confirmadasNormal: 0, aguardandoPagamento: 1 }, contasDiferentesNoIxc: [], contas: [], opcoesConta: [], pagasNoAppAbertasNoIxc: [], estatisticas: { titulosLidos: 1, porFilial: [], porStatus: {} }, leituras: [], recebimentos: { lidos: 0, porTipo: [], emDinheiro: 0, criarDinheiro: 0 }, dePara: [], pendencias: [] };
    sb.resultados.simular = { ...base, fichaAguardandoPagamento: [{ ixcId: '6', descricao: 'Edgar Oliveira Abreu - Aluguel', socio: 'Edgar Oliveira Abreu', valor: 100, vencimento: '2026-11-10' }] };
    render(<IxcSincronizacaoAdmin isAdmin />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Simular IXC IBL / NET PARA' })); });
    const bloco = document.querySelector('[data-lista="ficha-aguardando"]') as HTMLDetailsElement;
    expect(bloco.querySelector('summary')!.textContent).toMatch(/Ficha Sócio — aguardando pagamento no IXC \(1\)/);
    expect(bloco.open).toBe(false);
    expect(document.querySelector('[data-aguardando="6"]')).toBeTruthy();
    expect(document.querySelector('[data-lista="pendencias"]')).toBeNull();
    expect(document.querySelector('[data-lista="ficha-socio-confirmar"]')).toBeNull();
  });
  it('"classificar pela descrição" pede confirmação do plano e do número de títulos antes de marcar', async () => {
    sb.resultados.simular = {
      acesso: 'ibl', completo: true, vinculoConcluido: true, assinatura: 'a3', gravacao: { despesas: true, receitas: false }, operacoes: [], simuladas: [], pendencias: [], conflitos: [], avisos: [],
      resumo: { criar: 0, atualizar: 0, pagar: 0, cancelar: 0, pendencias: 0, conflitos: 0 }, horizonte: { limite: '2027-11-22', foraDoHorizonte: 0, porMes: [] }, titulosRepetidos: 0,
      planos: { campo: 'id_conta', nomesDisponiveis: false, linhas: [{ id: '43808', nomeIxc: '', quantidade: 4, exemplo: 'x', dePara: null, sugestao: null }] }, contasPagamento: [], ignoradosPorConta: [],
      classificacaoDespesas: { deDePara: 0, porEscolha: 0, porFornecedor: 0, porClassificador: 0, pendentes: 0 }, fichaSocio: { pendentes: 0, confirmadasFicha: 0, confirmadasNormal: 0 },
      contasDiferentesNoIxc: [], contas: [], opcoesConta: [], pagasNoAppAbertasNoIxc: [], estatisticas: { titulosLidos: 0, porFilial: [], porStatus: {} }, leituras: [], recebimentos: { lidos: 0, porTipo: [], emDinheiro: 0, criarDinheiro: 0 }, dePara: [],
    };
    const confirmar = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<IxcSincronizacaoAdmin isAdmin />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Simular IXC IBL / NET PARA' })); });
    await act(async () => { fireEvent.click(document.querySelector('[data-pela-descricao="43808"]') as HTMLElement); });
    expect(confirmar).toHaveBeenCalledWith('Marcar o plano 43808 (4 títulos) para classificar pela descrição?');
    expect(sb.chamadas.some(c => c[0] === 'salvarDePara')).toBe(false);
  });
});

import { toast } from 'sonner';

describe('IXC · tela: horizonte configurável', () => {
  it('mostra o horizonte da simulação; bloqueia fora de 1 a 12; grava pelo servidor (admin) e pede nova simulação', async () => {
    (simularSincronizacaoIxc as any).nome = 'simular'; (salvarHorizonteIxc as any).nome = 'salvarHorizonte';
    const { useStore } = await import('@/lib/store');
    useStore.setState({ planoDespesas: [], planoReceitas: [] } as any);
    sb.resultados.simular = {
      acesso: 'ibl', completo: true, vinculoConcluido: true, assinatura: 'h1', gravacao: { despesas: true, receitas: false }, operacoes: [], simuladas: [], pendencias: [], conflitos: [], avisos: [],
      resumo: { criar: 0, atualizar: 0, pagar: 0, cancelar: 0, pendencias: 0, conflitos: 0 }, horizonte: { limite: '2027-05-22', meses: 6, foraDoHorizonte: 0, porMes: [] }, titulosRepetidos: 0,
      planos: { campo: 'id_conta', nomesDisponiveis: false, linhas: [] }, contasPagamento: [], ignoradosPorConta: [], classificacaoDespesas: { deDePara: 0, porEscolha: 0, porFornecedor: 0, porClassificador: 0, pendentes: 0 },
      fichaSocio: { pendentes: 0, confirmadasFicha: 0, confirmadasNormal: 0, aguardandoPagamento: 0 }, contasDiferentesNoIxc: [], contas: [], opcoesConta: [], pagasNoAppAbertasNoIxc: [], estatisticas: { titulosLidos: 0, porFilial: [], porStatus: {} }, leituras: [], recebimentos: { lidos: 0, porTipo: [], emDinheiro: 0, criarDinheiro: 0 }, dePara: [],
    };
    sb.resultados.salvarHorizonte = { meses: 9 };
    render(<IxcSincronizacaoAdmin isAdmin />);
    // padrão antes de simular: 3 meses
    expect((document.querySelector('[data-horizonte-meses]') as HTMLInputElement).value).toBe('3');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Simular IXC IBL / NET PARA' })); });
    const campo = document.querySelector('[data-horizonte-meses]') as HTMLInputElement;
    expect(campo.value).toBe('6');
    expect(document.querySelector('[data-horizonte]')!.textContent).toMatch(/\(6 meses depois da sincronização\)/);
    // fora da faixa: o botão não grava
    await act(async () => { fireEvent.change(campo, { target: { value: '13' } }); });
    expect((document.querySelector('[data-salvar-horizonte]') as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { fireEvent.change(campo, { target: { value: '9' } }); });
    expect((document.querySelector('[data-salvar-horizonte]') as HTMLButtonElement).disabled).toBe(false);
    await act(async () => { fireEvent.click(document.querySelector('[data-salvar-horizonte]') as HTMLElement); });
    expect(sb.chamadas.find(c => c[0] === 'salvarHorizonte')![1]).toEqual({ data: { meses: 9 } });
    expect(toast.success).toHaveBeenCalledWith('Horizonte de 9 mês(es) salvo. Simule de novo para aplicar.');
  });
});

describe('IXC · valor total pago (juros/multa) nos títulos baixados', () => {
  // MXCSOFT OPA Suite: valor 1.610,54; total pago 1.643,28 (juros/multa 32,74) → casa com o lançamento de 1.643,28
  const FORN = new Map([['901', 'MXCSOFT']]);
  const BANCOS_IXC = [{ id: 36, nome: 'TAILÂNDIA / 24703-0', empresaNome: 'IBL NET', filial: 'Filial - Tailândia', tipo: 'banco', ativa: true }, { id: 100, nome: 'Dinheiro', empresaNome: 'TODAS', tipo: 'caixa' }] as any[];
  const CONTAS_IXC = new Map<string, ContaIxcCadastro>([['7', { nome: 'BRADESCO CC 24.703-0', tipo: 'B' }]]);
  const titulo = (p: Partial<Record<string, string>> = {}) => tit('10', { id_fornecedor: '901', obs: 'OPA Suite', valor: '1610.54', data_vencimento: '2026-11-10', id_conta: '10', ...p });
  const appDe = (valor: number, extra: Record<string, unknown> = {}) => ({ id: 'app-1', updated_at: 'v1', dados: { id: 'app-1', item: 'MXCSOFT OPA Suite', valor, dataVencimento: '2026-11-10', empresaNome: 'IBL NET', origem: 'manual', status: 'pendente', classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia', ...extra } }) as RegistroApp;
  const base = (titulos: Linha[], p: Partial<EntradaPlano> = {}) => entradaMin({ titulos, fornecedores: FORN, contasIxc: CONTAS_IXC, bancosApp: BANCOS_IXC, ...p });
  const dados = (p: { operacoes: { ixcId: string; dados: any }[] }, ixcId: string) => p.operacoes.find(o => o.ixcId === ixcId)!.dados;

  it('par por valor_total_pago: o lançamento de 1.643,28 casa com o título de 1.610,54 baixado com juros; o par diz "pago com juros: +R$ 32,74"', () => {
    const titulos = [titulo({ status: 'F', data_pagamento: '2026-11-17', valor_total_pago: '1643.28', conta_pagamento: '7' })];
    const p = planejarSincronizacao(base(titulos, { vinculoConcluido: false, candidatosVinculo: [appDe(1643.28)] }));
    expect(p.vinculo!.pares).toEqual([expect.objectContaining({ ixcId: '10', appId: 'app-1', casouPeloTotal: true, jurosMultaIxc: 32.74, valorTotalPago: 1643.28 })]);
    expect(p.vinculo!.soNoIxc).toEqual([]);
  });
  it('sem o total pago (ou com o mesmo valor), o par é pelo valor do título, como antes (sem a marca de juros)', () => {
    const p = planejarSincronizacao(base([titulo({ status: 'F', data_pagamento: '2026-11-17', conta_pagamento: '7' })], { vinculoConcluido: false, candidatosVinculo: [appDe(1610.54)] }));
    expect(p.vinculo!.pares).toEqual([expect.objectContaining({ appId: 'app-1' })]);
    expect(p.vinculo!.pares[0]!.casouPeloTotal).toBeUndefined();
  });
  it('título baixado (F) gravado com o total pago; guarda o valor original e a diferença (juros/multa) no lançamento', () => {
    const p = planejarSincronizacao(base([titulo({ status: 'F', data_pagamento: '2026-11-17', valor_total_pago: '1643.28', conta_pagamento: '7' })]));
    // conta bancária: pago, pendente de conciliação (regra do destino banco)
    expect(dados(p, '10')).toMatchObject({ valor: 1643.28, ixcValorTitulo: 1610.54, ixcJurosMulta: 32.74, banco: 'TAILÂNDIA / 24703-0', status: 'pendente', ixcBaixa: true });
    expect(p.operacoes[0]!.valor).toBe(1643.28);
  });
  it('baixado sem total mas com valor_pago: vale o valor pago; sem nada pago: vale o valor do título e não há juros', () => {
    const pago = planejarSincronizacao(base([titulo({ status: 'F', data_pagamento: '2026-11-17', valor_pago: '1600.00', conta_pagamento: '7' })]));
    expect(dados(pago, '10')).toMatchObject({ valor: 1600, ixcValorTitulo: 1610.54, ixcJurosMulta: -10.54 });
    const sem = planejarSincronizacao(base([titulo({ status: 'F', data_pagamento: '2026-11-17', valor_pago: '0.00', conta_pagamento: '7' })]));
    expect(dados(sem, '10')).toMatchObject({ valor: 1610.54, ixcJurosMulta: 0 });
  });
  it('parcial (P) continua com o valor do título e o aviso do já pago; sem juros gravados', () => {
    const p = planejarSincronizacao(base([titulo({ status: 'P', valor_pago: '300.00', valor_total_pago: '350.00' })]));
    expect(dados(p, '10')).toMatchObject({ valor: 1610.54, ixcParcial: { valorPago: 300 } });
    expect(dados(p, '10')).not.toHaveProperty('ixcValorTitulo');
    expect(p.avisos.some(a => a.texto.startsWith('Pagamento parcial no IXC'))).toBe(true);
  });
  it('pendente no app que foi baixado no IXC é atualizado para o total pago (com o original e os juros)', () => {
    const existente = { ...appDe(1610.54), dados: { ...appDe(1610.54).dados, ixc: { acesso: 'ibl', recurso: 'fn_apagar', id: '10', documento: '', sincronizadoEm: 'x', plano: '10' } } } as RegistroApp;
    const p = planejarSincronizacao(base([titulo({ status: 'F', data_pagamento: '2026-11-17', valor_total_pago: '1643.28', conta_pagamento: '7' })], { existentes: [existente] }));
    expect(p.operacoes).toEqual([expect.objectContaining({ tipo: 'pagar', id: 'app-1' })]);
    expect(p.operacoes[0]!.dados).toMatchObject({ valor: 1643.28, ixcValorTitulo: 1610.54, ixcJurosMulta: 32.74, status: 'pendente' });
  });
  it('lançamento já pago/conciliado no app: o total pago é o valor comparado (sem conflito quando bate com o total)', () => {
    const ja = { ...appDe(1643.28, { status: 'conciliado', banco: 'TAILÂNDIA / 24703-0', dataPagamento: '2026-11-17', conciliadoCom: 'EXT-1', vinculadoA: 'EXT-1', ixc: { acesso: 'ibl', recurso: 'fn_apagar', id: '10', documento: '', sincronizadoEm: 'x', plano: '10' } }) } as RegistroApp;
    const p = planejarSincronizacao(base([titulo({ status: 'F', data_pagamento: '2026-11-17', valor_total_pago: '1643.28', conta_pagamento: '7' })], { existentes: [ja] }));
    expect(p.conflitos).toEqual([]);
    expect(p.operacoes).toEqual([]);
  });
});

describe('IXC · tela: valor total pago', () => {
  it('o par que casou pelo total pago mostra "pago com juros: +R$ 32,74"', async () => {
    (simularSincronizacaoIxc as any).nome = 'simular';
    const { useStore } = await import('@/lib/store');
    useStore.setState({ planoDespesas: [], planoReceitas: [] } as any);
    const par = { ixcId: '10', appId: 'app-1', descricao: 'MXCSOFT OPA Suite', descricaoApp: 'MXCSOFT OPA Suite', fornecedor: 'MXCSOFT', valor: 1610.54, vencimento: '2026-11-10', filial: '1', empresa: 'IBL NET', versao: 'v1', valorTotalPago: 1643.28, casouPeloTotal: true, jurosMultaIxc: 32.74 };
    sb.resultados.simular = {
      acesso: 'ibl', completo: true, vinculoConcluido: false, assinatura: 'v1', gravacao: { despesas: true, receitas: false }, operacoes: [], simuladas: [], pendencias: [], conflitos: [], avisos: [],
      resumo: { criar: 0, atualizar: 0, pagar: 0, cancelar: 0, pendencias: 0, conflitos: 0 }, horizonte: { limite: '2027-02-22', meses: 3, foraDoHorizonte: 0, porMes: [] }, titulosRepetidos: 0,
      planos: { campo: 'id_conta', nomesDisponiveis: false, linhas: [] }, contasPagamento: [], ignoradosPorConta: [], classificacaoDespesas: { deDePara: 0, porEscolha: 0, porFornecedor: 0, porClassificador: 0, pendentes: 0 },
      fichaSocio: { pendentes: 0, confirmadasFicha: 0, confirmadasNormal: 0, aguardandoPagamento: 0 }, contasDiferentesNoIxc: [], contas: [], opcoesConta: [], pagasNoAppAbertasNoIxc: [],
      estatisticas: { titulosLidos: 1, porFilial: [], porStatus: { F: 1 } }, leituras: [], recebimentos: { lidos: 0, porTipo: [], emDinheiro: 0, criarDinheiro: 0 }, dePara: [],
      vinculo: { pares: [par], revisao: [], soNoIxc: [], soNoApp: [], soNoIxcPorMes: [], soNoIxcForaDoHorizonte: 0, automaticos: 0 },
    };
    render(<IxcSincronizacaoAdmin isAdmin />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Simular IXC IBL / NET PARA' })); });
    const linha = document.querySelector('[data-par="10"]') as HTMLElement;
    expect(linha.querySelector('[data-pago-com-juros]')!.textContent).toMatch(/pago com juros: \+R\$\s?32,74 \(total R\$\s?1\.643,28\)/);
  });

  it('o lançamento baixado mostra o valor original do título e os juros/multa na edição', async () => {
    const { useState } = await import('react');
    const { EditarLancamentoDialog } = await import('@/components/editar-lancamento-dialog');
    const bancos = [{ id: 36, nome: 'TAILÂNDIA / 24703-0', empresaNome: 'IBL NET', filial: 'Filial - Tailândia', saldoInicial: 0, tipo: 'banco' }];
    function Tela() {
      const [form, setForm] = useState<any>({ item: 'MXCSOFT OPA Suite', empresa: 'IBL NET', filial: 'Filial - Tailândia', banco: 'TAILÂNDIA / 24703-0', valor: 1643.28, classificacao: '', planoContas: '' });
      return <EditarLancamentoDialog m={{ id: 'ixc-ibl-fn_apagar-10', item: 'MXCSOFT OPA Suite', empresaNome: 'IBL NET', ixcValorTitulo: 1610.54, ixcJurosMulta: 32.74 } as any} form={form} setForm={setForm} sentido="saida" planos={[]} bancos={bancos as any}
        empresas={[{ nome: 'IBL NET' }]} isAdmin onSalvar={() => {}} onCancelar={() => {}} alterado={false} onAtualizar={() => {}} />;
    }
    render(<Tela />);
    expect(document.querySelector('[data-ixc-valor-titulo]')!.textContent).toMatch(/valor original R\$\s?1\.610,54 · juros\/multa \+R\$\s?32,74/);
  });
});

describe('IXC · diferenças irrelevantes em lançamentos conciliados (informativas, não conflito)', () => {
  // Título F (pago no IXC) e lançamento conciliado no app, ligado ao título pelo bloco ixc.
  const ligadoConciliado = (extra: Linha = {}) => mov('pl-7', { empresaNome: 'IBL NET', item: 'Equatorial Energia', status: 'conciliado', banco: 'TAILÂNDIA / 24703-0',
    conciliadoCom: 'EXT-7', dataPagamento: '2026-11-05', dataVencimento: '2026-11-10', valor: 100.5, ixc: { acesso: 'ibl', recurso: 'fn_apagar', id: '7', documento: '', sincronizadoEm: 'x', plano: '10' }, ...extra }) as RegistroApp;
  const titulo = (p: Partial<Record<string, string>> = {}) => tit('7', { status: 'F', id_conta: '10', valor: '100.00', valor_pago: '100.00', data_pagamento: '2026-11-12', data_vencimento: '2026-11-13', conta_pagamento: '7', ...p });
  const rodar = (t: Linha, lig: RegistroApp) => planejarSincronizacao(entradaMin({ titulos: [t], existentes: [lig], contasIxc: new Map([['7', { nome: 'BRADESCO CC 24.703-0', tipo: 'B' }]]), bancosApp: [{ id: 36, nome: 'TAILÂNDIA / 24703-0', empresaNome: 'IBL NET', tipo: 'banco', ativa: true }] as any }));

  it('conciliado e pago no IXC: valor até R$ 1,00, vencimento até 10 dias e data de pagamento até 7 dias não são conflito; vão para a lista informativa', () => {
    // valor 0,50 · vencimento 3 dias · data de pagamento 7 dias
    const p = rodar(titulo(), ligadoConciliado());
    expect(p.conflitos).toEqual([]);
    expect(p.operacoes).toEqual([]);
    expect(p.diferencasInformativas).toEqual([expect.objectContaining({ id: 'pl-7', ixcId: '7', diferencas: [
      expect.objectContaining({ campo: 'valor' }), expect.objectContaining({ campo: 'vencimento' }), expect.objectContaining({ campo: 'data de pagamento' }),
    ] })]);
  });
  it('diferença de valor acima de R$ 1,00 continua conflito (e não aparece como informativa)', () => {
    const p = rodar(titulo(), ligadoConciliado({ valor: 105 }));
    expect(p.conflitos.map(c => c.diferencas?.map(d => d.campo))).toEqual([['valor']]);
    // o valor não entra na lista informativa; as datas (dentro da tolerância) continuam informativas
    expect(p.diferencasInformativas.flatMap(i => i.diferencas.map(d => d.campo))).not.toContain('valor');
  });
  it('data de pagamento com mais de 7 dias e vencimento com mais de 10 dias continuam conflito', () => {
    const data = rodar(titulo({ data_pagamento: '2026-11-13' }), ligadoConciliado()); // 8 dias
    expect(data.conflitos.map(c => c.diferencas?.map(d => d.campo))).toEqual([['data de pagamento']]);
    const venc = rodar(titulo({ data_vencimento: '2026-11-25' }), ligadoConciliado()); // 15 dias
    expect(venc.conflitos.map(c => c.diferencas?.map(d => d.campo))).toEqual([['vencimento']]);
  });
  it('conciliado com o IXC em aberto (não pago): continua conflito mesmo com diferença pequena', () => {
    const p = rodar(tit('7', { status: 'A', id_conta: '10', valor: '100.00', data_vencimento: '2026-11-13' }), ligadoConciliado());
    expect(p.conflitos).toHaveLength(1);
    expect(p.conflitos[0]!.motivo).toMatch(/Valor, vencimento ou conta alterados/);
    expect(p.diferencasInformativas).toEqual([]);
  });

  it('tela: a seção "Diferenças informativas (o extrato prevalece)" é recolhida, com a contagem, fora dos conflitos', async () => {
    (simularSincronizacaoIxc as any).nome = 'simular';
    const { useStore } = await import('@/lib/store');
    useStore.setState({ planoDespesas: [], planoReceitas: [] } as any);
    sb.resultados.simular = {
      acesso: 'ibl', completo: true, vinculoConcluido: true, assinatura: 'inf', gravacao: { despesas: true, receitas: false }, operacoes: [], simuladas: [], pendencias: [], conflitos: [], avisos: [],
      resumo: { criar: 0, atualizar: 0, pagar: 0, cancelar: 0, pendencias: 0, conflitos: 0 }, horizonte: { limite: '2027-02-22', meses: 3, foraDoHorizonte: 0, porMes: [] }, titulosRepetidos: 0,
      planos: { campo: 'id_conta', nomesDisponiveis: false, linhas: [] }, contasPagamento: [], ignoradosPorConta: [], classificacaoDespesas: { deDePara: 0, porEscolha: 0, porFornecedor: 0, porClassificador: 0, pendentes: 0 },
      fichaSocio: { pendentes: 0, confirmadasFicha: 0, confirmadasNormal: 0, aguardandoPagamento: 0 }, contasDiferentesNoIxc: [], contas: [], opcoesConta: [], pagasNoAppAbertasNoIxc: [],
      estatisticas: { titulosLidos: 1, porFilial: [], porStatus: { F: 1 } }, leituras: [], recebimentos: { lidos: 0, porTipo: [], emDinheiro: 0, criarDinheiro: 0 }, dePara: [],
      diferencasInformativas: [{ id: 'pl-7', ixcId: '7', descricao: 'Equatorial Energia', diferencas: [{ campo: 'valor', app: 'R$ 100,50', ixc: 'R$ 100,00' }, { campo: 'vencimento', app: '10/11/2026', ixc: '13/11/2026' }] }],
    };
    render(<IxcSincronizacaoAdmin isAdmin />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Simular IXC IBL / NET PARA' })); });
    const bloco = document.querySelector('[data-diferencas-informativas]') as HTMLDetailsElement;
    expect(bloco.querySelector('summary')!.textContent).toBe('Diferenças informativas (o extrato prevalece) (1)');
    expect(bloco.open).toBe(false);
    expect(bloco.textContent).toMatch(/valor R\$ 100,50 → R\$ 100,00; vencimento 10\/11\/2026 → 13\/11\/2026/);
    expect(document.querySelector('[data-lista="conflitos"]')).toBeNull();
  });
});

describe('IXC · sincronização automática (despesas)', () => {
  const AGORA = () => '2026-11-22T13:00:00.000Z';
  const AG = (acesso: 'ibl' | 'mlnet', extra: Linha = {}): Linha => ({ id: `ag-${acesso}`, tipo: 'ixc_agenda', dados: { acesso, automatica: true, pausada: false, ...extra } });
  const base = (extra: Linha[] = []) => [...CATALOGOS, VINCULO_OK, ...extra];
  const titulos = [tit('1', { status: 'A', id_conta: '10' })];
  const execucoes = (t: Record<string, Map<string, Linha>>) => [...t.catalogos!.values()].filter(c => c.tipo === TIPO_EXECUCAO);
  const SEGREDOS = [ENV.IXC_TOKEN, 'ixc.exemplo.invalid', ENV.IXC_USER_ID];

  it('configuração: padrão desligada; ligar e pausar mexem só no acesso pedido', async () => {
    const { db, tabelas } = bancoFalso({ catalogos: base() });
    expect(await lerConfigAgenda(db, 'ibl')).toEqual({ automatica: false, pausada: false });
    await salvarConfigAgenda(db, 'ibl', { automatica: true });
    await salvarConfigAgenda(db, 'ibl', { pausada: true });
    expect(await lerConfigAgenda(db, 'ibl')).toEqual({ automatica: true, pausada: true });
    expect(await lerConfigAgenda(db, 'mlnet')).toEqual({ automatica: false, pausada: false });
    expect([...tabelas.catalogos.values()].filter(c => c.tipo === 'ixc_agenda')).toHaveLength(1);
  });

  it('desligada, pausada ou sem vínculo concluído: não grava nada e não registra execução', async () => {
    const buscar = ixcFalso({ fn_apagar: titulos });
    const casos: [string, Linha[], string][] = [
      ['desligada', base(), 'desligada'],
      ['pausada', base([AG('ibl', { pausada: true })]), 'pausada'],
      ['sem vínculo', [...CATALOGOS, AG('ibl')], 'sem_vinculo'],
    ];
    for (const [nome, catalogos, esperado] of casos) {
      const { db, tabelas } = bancoFalso({ catalogos });
      const r = await executarSincronizacaoAutomatica(db, 'ibl', ENV, buscar, { agora: AGORA });
      expect(r.status, nome).toBe(esperado);
      expect(tabelas.movimentos.size, nome).toBe(0);
      expect(execucoes(tabelas), nome).toHaveLength(0);
    }
  });

  it('leitura do IXC incompleta: não grava e não cancela os "sumidos"; a execução fica registrada', async () => {
    const ligado = { id: 'pl-9', updated_at: 'v0', dados: { id: 'pl-9', item: 'Antigo', status: 'pendente', origem: 'manual', empresaNome: 'IBL NET', valor: 80, dataVencimento: '2026-11-10',
      ixc: { acesso: 'ibl', recurso: 'fn_apagar', id: '9', documento: '', sincronizadoEm: 'x', plano: '10' } } };
    const { db, tabelas } = bancoFalso({ catalogos: base([AG('ibl')]), movimentos: [ligado] });
    const r = await executarSincronizacaoAutomatica(db, 'ibl', ENV, ixcFalso({ fn_apagar: { status: 500 } }), { agora: AGORA });
    expect(r.status).toBe('leitura_incompleta');
    expect(tabelas.movimentos.get('pl-9')!.dados.status).toBe('pendente'); // não cancelado
    expect(tabelas.movimentos.size).toBe(1);
    expect(execucoes(tabelas).map(c => c.dados.status)).toEqual(['leitura_incompleta']);
  });

  it('erro de leitura do IXC (ex.: segredos ausentes): nada é gravado e a mensagem registrada não traz credenciais', async () => {
    const { db, tabelas } = bancoFalso({ catalogos: base([AG('ibl')]) });
    const semSegredos = { ...ENV, IXC_URL: undefined, IXC_TOKEN: undefined };
    const r = await executarSincronizacaoAutomatica(db, 'ibl', semSegredos, ixcFalso({}), { agora: AGORA });
    expect(r.status).toBe('erro_ixc');
    expect(tabelas.movimentos.size).toBe(0);
    const reg = execucoes(tabelas)[0]!.dados;
    expect(reg.status).toBe('erro_ixc');
    // registro novo: `em` é o fim em horário de Brasília (ISO -03:00); `fim` continua em UTC
    expect(reg.fim).toBe('2026-11-22T13:00:00.000Z');
    expect(reg.em).toBe('2026-11-22T10:00:00-03:00');
    expect(JSON.stringify(reg)).not.toMatch(/tok-ficticio|ixc\.exemplo\.invalid/);
  });

  it('segunda execução simultânea do mesmo acesso sai sem fazer nada', async () => {
    const { db, tabelas } = bancoFalso({ catalogos: base([AG('ibl')]) });
    const buscar = ixcFalso({ fn_apagar: titulos });
    const [a, b] = await Promise.all([executarSincronizacaoAutomatica(db, 'ibl', ENV, buscar, { agora: AGORA }), executarSincronizacaoAutomatica(db, 'ibl', ENV, buscar, { agora: AGORA })]);
    expect([a.status, b.status].sort()).toEqual(['ja_rodando', 'ok']);
    expect(tabelas.movimentos.size).toBe(1);
    expect(execucoes(tabelas)).toHaveLength(1);
    expect([...tabelas.catalogos.values()].some(c => c.tipo === 'ixc_trava')).toBe(false); // a trava é liberada no fim
  });

  it('pendência não é gravada: só as operações seguras; a pendência aparece no registro', async () => {
    const { db, tabelas } = bancoFalso({ catalogos: base([AG('ibl')]) });
    const r = await executarSincronizacaoAutomatica(db, 'ibl', ENV, ixcFalso({ fn_apagar: [tit('1', { id_conta: '10' }), tit('2', { id_conta: '30' })] }), { agora: AGORA });
    expect(r).toMatchObject({ status: 'ok', criados: 1, pendencias: 1 });
    expect([...tabelas.movimentos.keys()]).toEqual(['ixc-ibl-fn_apagar-1']);
    const reg = execucoes(tabelas)[0]!.dados;
    expect(reg).toMatchObject({ acesso: 'ibl', status: 'ok', criados: 1, atualizados: 0, pagos: 0, cancelados: 0, pendencias: 1, conflitos: 0 });
  });

  it('registro com contagens e datas, sem credenciais', async () => {
    const { db, tabelas } = bancoFalso({ catalogos: base([AG('ibl')]) });
    await executarSincronizacaoAutomatica(db, 'ibl', ENV, ixcFalso({ fn_apagar: titulos }), { agora: AGORA });
    const reg = execucoes(tabelas)[0]!.dados;
    expect(Object.keys(reg).sort()).toEqual(['acesso', 'atualizados', 'cancelados', 'conflitos', 'criados', 'em', 'erro', 'fim', 'informativas', 'inicio', 'lidos', 'modo', 'pagos', 'pendencias', 'periodo', 'receitas', 'status', 'tempos']);
    for (const segredo of SEGREDOS) expect(JSON.stringify(reg)).not.toContain(segredo);
    const hist = await lerHistoricoAgenda(db, 'ibl');
    expect(hist).toHaveLength(1);
  });

  it('endpoint: sem token, token errado ou sem segredo configurado → 401; GET → 405; com o token → executa cada acesso', async () => {
    const url = 'https://app.exemplo.invalid/api/ixc/sincronizar-agendado';
    const chamadas: string[] = [];
    const executar = async (_db: any, acesso: 'ibl' | 'mlnet', _env: any, _b: any, o: any): Promise<ResultadoAgenda> => { chamadas.push(`${acesso}:${o.modo}`); return { acesso, status: 'desligada', criados: 0, atualizados: 0, pagos: 0, cancelados: 0, pendencias: 0, conflitos: 0, informativas: 0, erro: null }; };
    const deps = (env: Record<string, string | undefined>) => ({ env, buscar: ixcFalso({}), db: {}, executar, creditoFicha: async () => undefined });
    const post = (token?: string, acesso?: string, modo?: string) => new Request(url, { method: 'POST', headers: token ? { [HEADER_TOKEN_AGENDA]: token } : {}, body: acesso ? JSON.stringify({ acesso, modo }) : undefined });
    const com = { ...ENV, [SEGREDO_AGENDA]: 'segredo-ficticio-123' };
    expect((await tratarSincronizacaoAgendada(post(), deps(com))).status).toBe(401);
    expect((await tratarSincronizacaoAgendada(post('errado'), deps(com))).status).toBe(401);
    expect((await tratarSincronizacaoAgendada(post('qualquer'), deps({ ...ENV }))).status).toBe(401); // sem segredo: nada confere
    expect((await tratarSincronizacaoAgendada(new Request(url, { method: 'GET' }), deps(com))).status).toBe(405);
    expect(chamadas).toEqual([]);
    // sem o acesso no corpo: 400, e nada roda
    const semAcesso = await tratarSincronizacaoAgendada(post('segredo-ficticio-123'), deps(com));
    expect(semAcesso.status).toBe(400);
    expect(await tratarSincronizacaoAgendada(post('segredo-ficticio-123', 'todos', 'mes'), deps(com))).toMatchObject({ status: 400 });
    expect(await tratarSincronizacaoAgendada(post('segredo-ficticio-123', 'ibl'), deps(com))).toMatchObject({ status: 400 }); // sem modo
    expect(await tratarSincronizacaoAgendada(post('segredo-ficticio-123', 'ibl', 'tudo'), deps(com))).toMatchObject({ status: 400 });
    expect(chamadas).toEqual([]);
    // um acesso e um modo por chamada
    const ok = await tratarSincronizacaoAgendada(post('segredo-ficticio-123', 'ibl', 'mes'), deps(com));
    expect(ok.status).toBe(200);
    expect(chamadas).toEqual(['ibl:mes']);
    const mlnet = await tratarSincronizacaoAgendada(post('segredo-ficticio-123', 'mlnet', 'completa'), deps(com));
    expect(chamadas).toEqual(['ibl:mes', 'mlnet:completa']);
    const corpo = await ok.text() + await mlnet.text();
    expect(corpo).not.toContain('segredo-ficticio-123');
    for (const segredo of SEGREDOS) expect(corpo).not.toContain(segredo);
  });

  it('execução automática grava o autor "IXC (automático)" nos lançamentos alterados', async () => {
    const { db, tabelas } = bancoFalso({ catalogos: base([AG('ibl')]) });
    await executarSincronizacaoAutomatica(db, 'ibl', ENV, ixcFalso({ fn_apagar: titulos }), { agora: AGORA });
    const gravados = [...tabelas.movimentos.values()];
    expect(gravados.length).toBeGreaterThan(0);
    for (const m of gravados) expect(m.dados.alteradoPor).toBe('IXC (automático)');
  });

  it('tokenConfere: igual confere; diferente, vazio ou sem segredo não', () => {
    expect(tokenConfere('abc', 'abc')).toBe(true);
    expect(tokenConfere('abd', 'abc')).toBe(false);
    expect(tokenConfere('ab', 'abc')).toBe(false);
    expect(tokenConfere('', '')).toBe(false);
    expect(tokenConfere('abc', undefined)).toBe(false);
  });

  it('resumo da última execução: só o que aconteceu, em Brasília; execução sem gravação diz "nada a gravar"', () => {
    const base = { acesso: 'ibl' as const, inicio: '2026-11-22T18:00:00.000Z', fim: '2026-11-22T18:01:00.000Z', status: 'ok' as const, criados: 4, atualizados: 0, pagos: 2, cancelados: 0, pendencias: 1, conflitos: 0, informativas: 0, erro: null, modo: 'completa' as const, periodo: null, lidos: 0 };
    expect(resumoExecucao(base)).toBe('Última sincronização automática: 22/11 15:00 · 4 criados · 2 pagos · 1 pendência');
    expect(resumoExecucao({ ...base, criados: 0, pagos: 0, pendencias: 0 })).toBe('Última sincronização automática: 22/11 15:00 · nada a gravar');
    expect(resumoExecucao({ ...base, status: 'leitura_incompleta', erro: 'x', modo: 'mes', periodo: null, lidos: 0 })).toMatch(/leitura do IXC incompleta: nada foi gravado/);
    expect(resumoExecucao(null)).toBe('Nenhuma sincronização automática ainda.');
  });

  it('tela: chave "Sincronização automática" por acesso, Pausar/Retomar e a última execução com o contador de pendências', async () => {
    (simularSincronizacaoIxc as any).nome = 'simular'; (lerAgendaIxc as any).nome = 'lerAgenda';
    const reg = { acesso: 'ibl', inicio: '2026-11-22T18:00:00.000Z', fim: '2026-11-22T18:01:00.000Z', status: 'ok', criados: 4, atualizados: 0, pagos: 2, cancelados: 0, pendencias: 1, conflitos: 0, informativas: 0, erro: null, modo: 'mes', periodo: null, lidos: 3 };
    sb.resultados.lerAgenda = { acessos: [
      { acesso: 'ibl', automatica: true, pausada: false, historico: [reg] },
      { acesso: 'mlnet', automatica: false, pausada: true, historico: [] },
    ] };
    render(<IxcSincronizacaoAdmin isAdmin />);
    await act(async () => {});
    const ibl = document.querySelector('[data-agenda-acesso="ibl"]') as HTMLElement;
    expect((ibl.querySelector('[data-automatica="ibl"]') as HTMLInputElement).checked).toBe(true);
    expect(ibl.querySelector('[data-pausa="ibl"]')!.textContent).toBe('Pausar');
    expect(ibl.querySelector('[data-ultima-execucao="ibl"]')!.textContent).toBe('Última sincronização automática: 22/11 15:00 · 4 criados · 2 pagos · 1 pendência');
    expect(ibl.querySelector('[data-pendencias-automatica="ibl"]')!.textContent).toMatch(/^1 pendência\(s\) na última execução/);
    const mlnet = document.querySelector('[data-agenda-acesso="mlnet"]') as HTMLElement;
    expect((mlnet.querySelector('[data-automatica="mlnet"]') as HTMLInputElement).checked).toBe(false);
    expect(mlnet.querySelector('[data-pausa="mlnet"]')!.textContent).toBe('Retomar');
    expect(mlnet.textContent).toMatch(/pausada/);
    expect(document.querySelector('[data-agenda-ixc]')!.textContent).toMatch(/de 2 em 2 horas, das 7h às 19h/);
  });
  // ---- Parte 1: leitura do mês (durante o dia) e completa (às 6h) ----
  it('período lido: dia 5 lê o mês anterior + o atual; dia 15 só o atual; nunca antes de 01/11/2026', () => {
    expect(periodoLeitura('mes', '2026-12-05T13:00:00.000Z')).toEqual({ inicio: '2026-11-01', fim: '2026-12-31' });
    expect(periodoLeitura('mes', '2026-12-10T13:00:00.000Z')).toEqual({ inicio: '2026-11-01', fim: '2026-12-31' });
    expect(periodoLeitura('mes', '2026-12-15T13:00:00.000Z')).toEqual({ inicio: '2026-12-01', fim: '2026-12-31' });
    expect(periodoLeitura('mes', '2027-01-05T13:00:00.000Z')).toEqual({ inicio: '2026-12-01', fim: '2027-01-31' }); // vira o ano
    expect(periodoLeitura('mes', '2026-11-05T13:00:00.000Z')).toEqual({ inicio: '2026-11-01', fim: '2026-11-30' }); // mês anterior é antes do corte
    expect(periodoLeitura('completa', '2026-12-15T09:00:00.000Z')).toEqual({ inicio: '2026-11-01', fim: null });
    // dia de Brasília: 01:00 UTC de 11/12 ainda é 10/12 em Brasília
    expect(periodoLeitura('mes', '2026-12-11T01:00:00.000Z').fim).toBe('2026-12-31');
  });

  it('modo mês: não cancela sumidos, não cria títulos fora do período e registra modo, período e títulos lidos', async () => {
    const ligado = { id: 'pl-9', updated_at: 'v0', dados: { id: 'pl-9', item: 'Antigo', status: 'pendente', origem: 'manual', empresaNome: 'IBL NET', valor: 80, dataVencimento: '2026-11-10',
      ixc: { acesso: 'ibl', recurso: 'fn_apagar', id: '9', documento: '', sincronizadoEm: 'x', plano: '10' } } };
    const lidos = [tit('1', { status: 'A', id_conta: '10', data_vencimento: '2026-11-10' }), tit('2', { status: 'A', id_conta: '10', data_vencimento: '2026-12-05' }), tit('3', { status: 'A', id_conta: '10', data_vencimento: '2026-10-15' })];
    const { db, tabelas } = bancoFalso({ catalogos: base([AG('ibl')]), movimentos: [ligado] });
    const r = await executarSincronizacaoAutomatica(db, 'ibl', ENV, ixcFalso({ fn_apagar: lidos }), { agora: AGORA, modo: 'mes' });
    expect(r.status).toBe('ok');
    expect(r.cancelados).toBe(0);
    expect(tabelas.movimentos.get('pl-9')!.dados.status).toBe('pendente'); // sumido: não cancelado no modo mês
    expect([...tabelas.movimentos.keys()].sort()).toEqual(['ixc-ibl-fn_apagar-1', 'pl-9']); // dezembro e outubro não entram
    const reg = execucoes(tabelas)[0]!.dados;
    expect(reg).toMatchObject({ modo: 'mes', periodo: { inicio: '2026-11-01', fim: '2026-11-30' }, lidos: 3 });
  });

  it('modo completa: cancela o sumido (com leitura completa) e registra o modo', async () => {
    const ligado = { id: 'pl-9', updated_at: 'v0', dados: { id: 'pl-9', item: 'Antigo', status: 'pendente', origem: 'manual', empresaNome: 'IBL NET', valor: 80, dataVencimento: '2026-11-10',
      ixc: { acesso: 'ibl', recurso: 'fn_apagar', id: '9', documento: '', sincronizadoEm: 'x', plano: '10' } } };
    const { db, tabelas } = bancoFalso({ catalogos: base([AG('ibl')]), movimentos: [ligado] });
    const r = await executarSincronizacaoAutomatica(db, 'ibl', ENV, ixcFalso({ fn_apagar: titulos }), { agora: AGORA, modo: 'completa' });
    expect(r.status).toBe('ok');
    expect(r.cancelados).toBe(1);
    expect(tabelas.movimentos.get('pl-9')!.dados.situacaoPagamento).toBe('cancelada');
    expect(execucoes(tabelas)[0]!.dados).toMatchObject({ modo: 'completa', periodo: { inicio: '2026-11-01', fim: null }, lidos: 1 });
  });

  it('simulação do modo mês: conta os títulos por vencimento e por data de pagamento, sem gravar nada', async () => {
    const { db, tabelas } = bancoFalso({ catalogos: [...CATALOGOS, VINCULO_OK] });
    const dentro = tit('1', { status: 'A', id_conta: '10', data_vencimento: '2026-11-10' });
    const fora = tit('2', { status: 'A', id_conta: '10', data_vencimento: '2026-12-05' });
    const p = await planoDoAcesso(db, 'ibl', ENV, ixcFalso({ fn_apagar: [dentro, fora], fornecedor: [], planejamento_analitico: PLANOS_IXC }), AGORA(), undefined, 'mes');
    expect(p.leitura).toMatchObject({ modo: 'mes', periodo: { inicio: '2026-11-01', fim: '2026-11-30' }, lidos: 2, lidosPorVencimento: 2, lidosPorPagamento: 2, noPeriodo: 1 });
    expect(tabelas.movimentos.size).toBe(0);
  });

  it('modo mês: título vencido em 03/11 e pago com atraso em 12/12 entra pela data de pagamento (dia 12 lê dezembro), como F com o total pago', async () => {
    const atrasado = tit('7', { status: 'F', id_conta: '10', valor: '100.00', valor_pago: '0.00', valor_total_pago: '104.00', data_vencimento: '2026-11-03', data_pagamento: '2026-12-12' });
    const { db, tabelas } = bancoFalso({ catalogos: base([AG('ibl')]) });
    const r = await executarSincronizacaoAutomatica(db, 'ibl', ENV, ixcFalso({ fn_apagar: [atrasado] }), { agora: () => '2026-12-12T13:00:00.000Z', modo: 'mes' });
    expect(r.status).toBe('ok');
    expect(r.criados).toBe(1);
    // sem conta de pagamento mapeada no teste: fica pendente, marcado como baixado no IXC sem conta (regra existente)
    expect(tabelas.movimentos.get('ixc-ibl-fn_apagar-7')!.dados).toMatchObject({ dataPagamento: '2026-12-12', valor: 104, ixcValorTitulo: 100, ixcJurosMulta: 4, ixcBaixa: true, ixcPagoSemConta: true });
  });

  it('modo mês com dia 15: títulos de dezembro não entram nesta leitura', async () => {
    const lidos = [tit('1', { status: 'A', id_conta: '10', data_vencimento: '2026-11-10' }), tit('2', { status: 'A', id_conta: '10', data_vencimento: '2026-12-05' })];
    const { db, tabelas } = bancoFalso({ catalogos: base([AG('ibl')]) });
    await executarSincronizacaoAutomatica(db, 'ibl', ENV, ixcFalso({ fn_apagar: lidos }), { agora: () => '2026-12-15T13:00:00.000Z', modo: 'mes' });
    expect([...tabelas.movimentos.keys()]).toEqual(['ixc-ibl-fn_apagar-2']);
  });
});

describe('IXC · possível duplicidade antes de criar (parte 2)', () => {
  const VINCULO_ML: Linha = { id: 'ixc-vinculo-mlnet', tipo: 'ixc_vinculo', dados: { acesso: 'mlnet' } };
  const DECISAO = (ixcId: string, appId: string, decisao: 'mesmo' | 'diferente'): Linha => ({ id: `dup-${ixcId}-${appId}`, tipo: 'ixc_duplicidade', dados: { acesso: 'mlnet', ixcId, appId, decisao } });
  const manual = (id: string, item: string, valor: number, venc: string) => mov(id, { item, valor, dataVencimento: venc, empresaNome: 'ML NET', origem: 'manual' });
  const titulo = (id: string, obs: string, valor: string, venc: string) => tit(id, { filial_id: '1', obs, id_fornecedor: '', valor, data_vencimento: venc });
  const lerPlano = (movimentos: Linha[], catalogos: Linha[], titulos: Linha[]) => {
    const db = bancoFalso({ movimentos, catalogos: [...CATALOGOS, VINCULO_ML, ...catalogos] }).db;
    return planoDoAcesso(db, 'mlnet', ENV, ixcFalso({ fn_apagar: titulos, fornecedor: [], planejamento_analitico: PLANOS_IXC }), AGORA());
  };
  const AGORA = () => '2026-11-22T13:00:00.000Z';

  it('encontrou lançamento manual parecido: NÃO cria; vai para "Possível duplicidade" com os dois lados', async () => {
    const p = await lerPlano([manual('m1', 'PONTO FLIT', 100, '2026-11-05')], [], [titulo('1', 'PONTO FLIT', '100.00', '2026-11-10')]);
    expect(p.operacoes.filter(o => o.tipo === 'criar')).toEqual([]);
    expect(p.possiveisDuplicidades).toEqual([expect.objectContaining({ ixcId: '1', valor: 100, candidatos: [expect.objectContaining({ appId: 'm1' })] })]);
    expect(p.possiveisDuplicidades[0]!.decidido).toBeUndefined();
  });

  it('"Não é o mesmo (criar)" gravado: o título é criado na próxima simulação e o lançamento do app fica como está', async () => {
    const p = await lerPlano([manual('m1', 'PONTO FLIT', 100, '2026-11-05')], [DECISAO('1', 'm1', 'diferente')], [titulo('1', 'PONTO FLIT', '100.00', '2026-11-10')]);
    expect(p.operacoes.filter(o => o.tipo === 'criar').map(o => o.ixcId)).toEqual(['1']);
    expect(p.possiveisDuplicidades).toEqual([]);
  });

  it('"É o mesmo (vincular)" gravado: não cria; o título fica decidido para vincular ao lançamento escolhido', async () => {
    const p = await lerPlano([manual('m1', 'PONTO FLIT', 100, '2026-11-05')], [DECISAO('1', 'm1', 'mesmo')], [titulo('1', 'PONTO FLIT', '100.00', '2026-11-10')]);
    expect(p.operacoes.filter(o => o.tipo === 'criar')).toEqual([]);
    expect(p.possiveisDuplicidades).toEqual([expect.objectContaining({ ixcId: '1', decidido: 'mesmo', candidatos: [expect.objectContaining({ appId: 'm1' })] })]);
  });

  it('decidido "é o mesmo" mas o lançamento não está mais disponível: não cria (evita duplicar)', async () => {
    const p = await lerPlano([manual('m1', 'PONTO FLIT', 100, '2026-11-05')], [DECISAO('1', 'm9', 'mesmo')], [titulo('1', 'PONTO FLIT', '100.00', '2026-11-10')]);
    expect(p.operacoes.filter(o => o.tipo === 'criar')).toEqual([]);
    expect(p.possiveisDuplicidades).toEqual([expect.objectContaining({ ixcId: '1', decidido: 'mesmo', candidatos: [] })]);
  });

  it('sem nada parecido (valor diferente ou vencimento a mais de 10 dias): cria normalmente', async () => {
    const p = await lerPlano([manual('m1', 'PONTO FLIT', 99, '2026-11-05'), manual('m2', 'OUTRA', 100, '2026-10-01')], [], [titulo('1', 'PONTO FLIT', '100.00', '2026-11-10')]);
    expect(p.operacoes.filter(o => o.tipo === 'criar').map(o => o.ixcId)).toEqual(['1']);
  });

  it('pago com juros no IXC (F): o lançamento manual pelo valor total pago também é possível duplicidade (não cria)', async () => {
    const pago = tit('1', { filial_id: '1', obs: 'PONTO FLIT', id_fornecedor: '', valor: '100.00', valor_pago: '110.00', valor_total_pago: '110.00', status: 'F', data_pagamento: '2026-11-12', data_vencimento: '2026-11-10' });
    const p = await lerPlano([manual('m1', 'PONTO FLIT', 110, '2026-11-05')], [], [pago]);
    expect(p.operacoes.filter(o => o.tipo === 'criar')).toEqual([]);
    expect(p.possiveisDuplicidades).toEqual([expect.objectContaining({ ixcId: '1', valor: 100, candidatos: [expect.objectContaining({ appId: 'm1', valor: 110 })] })]);
  });

  it('execução automática: a duplicidade não é criada e conta como pendência', async () => {
    const AG_ML: Linha = { id: 'ag-mlnet', tipo: 'ixc_agenda', dados: { acesso: 'mlnet', automatica: true, pausada: false } };
    const { db, tabelas } = bancoFalso({ movimentos: [manual('m1', 'PONTO FLIT', 100, '2026-11-05')], catalogos: [...CATALOGOS, VINCULO_ML, AG_ML] });
    const r = await executarSincronizacaoAutomatica(db, 'mlnet', ENV, ixcFalso({ fn_apagar: [titulo('1', 'PONTO FLIT', '100.00', '2026-11-10')], fornecedor: [], planejamento_analitico: PLANOS_IXC }), { agora: AGORA, modo: 'completa' });
    expect(r.status).toBe('ok');
    expect(r.criados).toBe(0);
    expect(r.pendencias).toBeGreaterThanOrEqual(1);
    expect([...tabelas.movimentos.keys()]).toEqual(['m1']);
  });
});

describe('IXC · lançamentos do extrato e cópias criadas pelo IXC (duplicidade)', () => {
  const VINCULO_ML: Linha = { id: 'ixc-vinculo-mlnet', tipo: 'ixc_vinculo', dados: { acesso: 'mlnet' } };
  const AGORA = () => '2026-11-22T13:00:00.000Z';
  const extratoSaida = (id: string, valor: number, data: string, versao = 'v-e'): Linha => mov(id, { origem: 'extrato', formaPagamento: 'SAIDA', valor, dataPagamento: data, dataLancamento: data, dataVencimento: data, item: 'PAGTO ELETRON COBRANCA 12347 RETIRADA ED', empresaNome: 'ML NET', status: 'conciliado', conciliadoCom: 'EXTRATO-1', banco: 'PagBank' }, versao);
  const titulo = (id: string, valor: string, pago: string): Linha => tit(id, { filial_id: '1', obs: 'FOLHA DE PAGAMENTO', id_fornecedor: '', valor, valor_pago: '0.00', valor_total_pago: valor, status: 'F', data_pagamento: pago, data_vencimento: '2026-11-10' });
  const copia = (ixcId: string, valor: number, data: string): Linha => ({ id: `ixc-mlnet-fn_apagar-${ixcId}`, updated_at: 'vc', dados: { id: `ixc-mlnet-fn_apagar-${ixcId}`, item: 'FOLHA DE PAGAMENTO', valor, dataVencimento: '2026-11-10', dataPagamento: data, empresaNome: 'ML NET', origem: 'manual', status: 'conciliado', conciliadoCom: 'MANUAL-CAIXA-IXC-mlnet-' + ixcId, banco: 'Dinheiro', situacaoPagamento: 'pago', ixc: { acesso: 'mlnet', recurso: 'fn_apagar', id: ixcId, documento: 'D' + ixcId, sincronizadoEm: 'x', plano: '10' } } });
  const copiaBanco = (ixcId: string, valor: number, data: string): Linha => { const c = copia(ixcId, valor, data); return { ...c, dados: { ...c.dados, banco: 'BB ML', conciliadoCom: `IXC-mlnet-${ixcId}` } }; };
  const lerPlano = (movimentos: Linha[], catalogos: Linha[], titulos: Linha[]) => {
    const db = bancoFalso({ movimentos, catalogos: [...CATALOGOS, VINCULO_ML, ...catalogos] }).db;
    return planoDoAcesso(db, 'mlnet', ENV, ixcFalso({ fn_apagar: titulos, fornecedor: [], planejamento_analitico: PLANOS_IXC }), AGORA());
  };

  it('candidato de origem extrato (saída, mesmo valor, pagamento até 5 dias, descrição diferente) é encontrado: NÃO cria', async () => {
    const p = await lerPlano([extratoSaida('e1', 6379.26, '2026-11-14')], [], [titulo('510280', '6379.26', '2026-11-12')]);
    expect(p.operacoes.filter(o => o.tipo === 'criar')).toEqual([]);
    expect(p.possiveisDuplicidades).toEqual([expect.objectContaining({ ixcId: '510280', candidatos: [expect.objectContaining({ appId: 'e1', valor: 6379.26 })] })]);
  });

  it('extrato de entrada ou com 6 dias de diferença não é candidato: cria normalmente', async () => {
    const entrada = mov('e2', { origem: 'extrato', formaPagamento: 'ENTRADA', valor: 6379.26, dataPagamento: '2026-11-12', empresaNome: 'ML NET', item: 'X' });
    const longe = extratoSaida('e3', 6379.26, '2026-11-18');
    const p = await lerPlano([entrada, longe], [], [titulo('510280', '6379.26', '2026-11-12')]);
    expect(p.operacoes.filter(o => o.tipo === 'criar').map(o => o.ixcId)).toEqual(['510280']);
  });

  it('"É o mesmo" liga o extrato ao título (bloco ixc, conciliação preservada) e EXCLUI a cópia criada pelo IXC', async () => {
    const { db, tabelas } = bancoFalso({ movimentos: [copia('510280', 6379.26, '2026-11-12'), extratoSaida('e1', 6379.26, '2026-11-14')], catalogos: [...CATALOGOS, VINCULO_ML] });
    await vincularCopiaIxc(db, 'mlnet', { ixcId: '510280', copiaId: 'ixc-mlnet-fn_apagar-510280', copiaVersao: 'vc', appId: 'e1', appVersao: 'v-e' }, AGORA());
    expect(tabelas.movimentos.has('ixc-mlnet-fn_apagar-510280')).toBe(false);
    expect(tabelas.movimentos.get('e1')!.dados).toMatchObject({ origem: 'extrato', status: 'conciliado', conciliadoCom: 'EXTRATO-1', banco: 'PagBank', valor: 6379.26, ixc: { acesso: 'mlnet', id: '510280', recurso: 'fn_apagar' } });
    expect([...tabelas.catalogos!.values()].some(c => c.tipo === 'ixc_duplicidade' && c.dados.decisao === 'mesmo' && c.dados.ixcId === '510280')).toBe(true);
    // depois do vínculo: o título não é criado de novo (o extrato já tem o ixc)
    const depois = bancoFalso({ movimentos: [...tabelas.movimentos.values()], catalogos: [...CATALOGOS, VINCULO_ML] }).db;
    const p = await planoDoAcesso(depois, 'mlnet', ENV, ixcFalso({ fn_apagar: [titulo('510280', '6379.26', '2026-11-12')], fornecedor: [], planejamento_analitico: PLANOS_IXC }), AGORA());
    expect(p.operacoes.filter(o => o.tipo === 'criar')).toEqual([]);
  });

  it('"É o mesmo" recusa se a cópia mudou desde a simulação (nada é excluído nem ligado)', async () => {
    const { db, tabelas } = bancoFalso({ movimentos: [copia('510280', 6379.26, '2026-11-12'), extratoSaida('e1', 6379.26, '2026-11-14')], catalogos: [...CATALOGOS, VINCULO_ML] });
    await expect(vincularCopiaIxc(db, 'mlnet', { ixcId: '510280', copiaId: 'ixc-mlnet-fn_apagar-510280', copiaVersao: 'versao-velha', appId: 'e1', appVersao: 'v-e' }, AGORA())).rejects.toThrow(/mudou desde a simulação/);
    expect(tabelas.movimentos.has('ixc-mlnet-fn_apagar-510280')).toBe(true);
    expect(tabelas.movimentos.get('e1')!.dados.ixc).toBeUndefined();
  });

  it('"Ignorar": exclui a cópia e grava o título como ignorado; a sincronização não o recria na próxima vez', async () => {
    const { db, tabelas } = bancoFalso({ movimentos: [copia('510280', 6379.26, '2026-11-12')], catalogos: [...CATALOGOS, VINCULO_ML] });
    await ignorarTituloCopia(db, 'mlnet', { ixcId: '510280', copiaId: 'ixc-mlnet-fn_apagar-510280', copiaVersao: 'vc' });
    expect(tabelas.movimentos.has('ixc-mlnet-fn_apagar-510280')).toBe(false);
    expect([...tabelas.catalogos!.values()].filter(c => c.tipo === 'ixc_ignorado').map(c => c.dados)).toEqual([{ acesso: 'mlnet', ixcId: '510280' }]);
    // próxima sincronização: o título continua sendo lido, mas não é criado
    const p = await lerPlano([], [{ id: 'ign-510280', tipo: 'ixc_ignorado', dados: { acesso: 'mlnet', ixcId: '510280' } }], [titulo('510280', '6379.26', '2026-11-12')]);
    expect(p.operacoes.filter(o => o.tipo === 'criar')).toEqual([]);
    // controle: sem o ignorado, o mesmo título sem par seria criado
    const controle = await lerPlano([], [], [titulo('510280', '6379.26', '2026-11-12')]);
    expect(controle.operacoes.filter(o => o.tipo === 'criar').map(o => o.ixcId)).toEqual(['510280']);
  });

  it('cópia criada pelo IXC com extrato parecido aparece na revisão (com os dois lados), e "Não é o mesmo" tira da lista', async () => {
    const p = await lerPlano([copiaBanco('510280', 6379.26, '2026-11-12'), extratoSaida('e1', 6379.26, '2026-11-14')], [], [titulo('510280', '6379.26', '2026-11-12')]);
    expect(p.revisaoCopias).toEqual([expect.objectContaining({ ixcId: '510280', copia: expect.objectContaining({ id: 'ixc-mlnet-fn_apagar-510280', dinheiro: false }), extratos: [expect.objectContaining({ appId: 'e1', valor: 6379.26 })] })]);
    // item 8: cópia paga em caixa/dinheiro não tem par no extrato: fica fora da revisão
    const caixa = await lerPlano([copia('510280', 6379.26, '2026-11-12'), extratoSaida('e1', 6379.26, '2026-11-14')], [], [titulo('510280', '6379.26', '2026-11-12')]);
    expect(caixa.revisaoCopias).toEqual([]);
    const dec = await lerPlano([copiaBanco('510280', 6379.26, '2026-11-12'), extratoSaida('e1', 6379.26, '2026-11-14')], [{ id: 'dup-1', tipo: 'ixc_duplicidade', dados: { acesso: 'mlnet', ixcId: '510280', appId: 'e1', decisao: 'diferente' } }], [titulo('510280', '6379.26', '2026-11-12')]);
    expect(dec.revisaoCopias).toEqual([]);
  });

  it('cópia paga no IXC sem par no app: vai para "Pagas no IXC sem par" com os parecidos (±5 dias e descrição parecida); fora do prazo não aparece', async () => {
    const parecido = mov('m-ok', { item: 'FOLHA DE PAGAMENTO NOVEMBRO', dataPagamento: '2026-11-15', dataVencimento: '2026-11-10', empresaNome: 'ML NET', valor: 999, origem: 'manual', status: 'conciliado' });
    const longe = mov('m-longe', { item: 'FOLHA DE PAGAMENTO', dataPagamento: '2026-12-30', dataVencimento: '2026-11-10', empresaNome: 'ML NET', valor: 999, origem: 'manual', status: 'conciliado' });
    const outro = mov('m-outro', { item: 'ENERGIA EQUATORIAL', dataPagamento: '2026-11-13', dataVencimento: '2026-11-10', empresaNome: 'ML NET', valor: 50, origem: 'manual', status: 'conciliado' });
    const caixa = await lerPlano([copia('510294', 168327.02, '2026-11-12'), parecido, longe, outro], [], [titulo('510294', '168327.02', '2026-11-12')]);
    expect(caixa.pagasSemPar).toEqual([]); // item 8: paga em caixa/dinheiro não entra em "Pagas no IXC sem par"
    const p = await lerPlano([copiaBanco('510294', 168327.02, '2026-11-12'), parecido, longe, outro], [], [titulo('510294', '168327.02', '2026-11-12')]);
    expect(p.revisaoCopias).toEqual([]);
    expect(p.pagasSemPar).toEqual([expect.objectContaining({ ixcId: '510294', copia: expect.objectContaining({ valor: 168327.02 }), proximos: [expect.objectContaining({ appId: 'm-ok', origem: 'manual' })] })]);
    expect(p.operacoes.filter(o => o.tipo === 'criar')).toEqual([]);
  });

  it('cópia sem data de pagamento não entra na conferência de pagas; "manter" tira o item da lista', async () => {
    const naoPaga = { ...copia('510300', 100, ''), dados: { ...copia('510300', 100, '').dados, dataPagamento: '' } };
    const p = await lerPlano([naoPaga], [], [tit('510300', { filial_id: '1', obs: 'X', id_fornecedor: '', valor: '100.00', status: 'A', data_vencimento: '2026-11-10' })]);
    expect(p.pagasSemPar).toEqual([]);
    // "manter": grava a decisão e a próxima simulação não lista de novo
    const { db, tabelas } = bancoFalso({ movimentos: [copia('510294', 168327.02, '2026-11-12')], catalogos: [...CATALOGOS, VINCULO_ML] });
    await manterTituloCopia(db, 'mlnet', { ixcId: '510294', copiaId: 'ixc-mlnet-fn_apagar-510294', copiaVersao: 'vc' });
    expect(tabelas.movimentos.has('ixc-mlnet-fn_apagar-510294')).toBe(true); // a cópia fica como está
    expect([...tabelas.catalogos!.values()].filter(c => c.tipo === 'ixc_manter').map(c => c.dados)).toEqual([{ acesso: 'mlnet', ixcId: '510294' }]);
    const depois = await lerPlano([copia('510294', 168327.02, '2026-11-12')], [{ id: 'mant-1', tipo: 'ixc_manter', dados: { acesso: 'mlnet', ixcId: '510294' } }], [titulo('510294', '168327.02', '2026-11-12')]);
    expect(depois.pagasSemPar).toEqual([]);
  });

  it('"ignorar" a partir da conferência: a cópia sai e o título não é criado de novo', async () => {
    const { db, tabelas } = bancoFalso({ movimentos: [copia('510294', 168327.02, '2026-11-12')], catalogos: [...CATALOGOS, VINCULO_ML] });
    await ignorarTituloCopia(db, 'mlnet', { ixcId: '510294', copiaId: 'ixc-mlnet-fn_apagar-510294', copiaVersao: 'vc' });
    const p = await lerPlano([], [{ id: 'ign-510294', tipo: 'ixc_ignorado', dados: { acesso: 'mlnet', ixcId: '510294' } }], [titulo('510294', '168327.02', '2026-11-12')]);
    expect(p.pagasSemPar).toEqual([]);
    expect(p.operacoes.filter(o => o.tipo === 'criar')).toEqual([]);
    expect(tabelas.movimentos.has('ixc-mlnet-fn_apagar-510294')).toBe(false);
  });
});

describe('IXC · pago por conta bancária: sempre cria e casa com a saída do extrato (par, escolha, lote ou aguardando)', () => {
  const AGORA = () => '2026-11-22T13:00:00.000Z';
  const VINCULO = { id: 'ixc-vinculo-mlnet', tipo: 'ixc_vinculo', dados: { acesso: 'mlnet' } } as Linha;
  const DPC = { id: 'dpc-7', tipo: 'de_para_conta_ixc', dados: { acesso: 'mlnet', contaIxc: '7', contaApp: 'BB ML' } } as Linha;
  const CHAVE = 'IXC-PAR-mlnet-510280';
  const SAIDA = (id: string, valor: number, data: string, banco = 'BB ML', extra: Record<string, unknown> = {}) => mov(id, { origem: 'extrato', formaPagamento: 'SAIDA', valor, dataPagamento: data, dataLancamento: data, dataVencimento: data, item: 'PAGTO ELETRON LOTE FOLHA', empresaNome: 'ML NET', status: 'pendente', banco, ...extra }, `v-${id}`);
  const PAGO = (id: string, valor: string, pago: string, conta: string | null = '7', tipo = '') => tit(id, { filial_id: '1', obs: 'FOLHA DE PAGAMENTO', id_fornecedor: '', valor, valor_pago: '0.00', valor_total_pago: valor, status: 'F', data_pagamento: pago, data_vencimento: '2026-11-10', ...(conta ? { conta_pagamento: conta } : {}), ...(tipo ? { tipo_pagamento: tipo } : {}) });
  const novoBanco = (movimentos: Linha[], catalogos: Linha[] = []) => bancoFalso({ movimentos, catalogos: [...CATALOGOS, VINCULO, DPC, ...catalogos] });
  const planoCom = (db: any, titulos: Linha[]) => planoDoAcesso(db, 'mlnet', ENV, ixcFalso({ fn_apagar: titulos, fornecedor: [], planejamento_analitico: PLANOS_IXC }), AGORA());
  const plano = async (movimentos: Linha[], catalogos: Linha[], titulos: Linha[]) => planoCom(novoBanco(movimentos, catalogos).db, titulos);

  it('pago no IXC sem saída no extrato: cria como pago, aguardando o extrato; nada é ignorado', async () => {
    const p = await plano([], [], [PAGO('510280', '6379.26', '2026-11-12')]);
    expect(p.operacoes.find(o => o.tipo === 'criar')).toMatchObject({ ixcId: '510280', dados: expect.objectContaining({ banco: 'BB ML', dataPagamento: '2026-11-12', ixcBaixa: true }) });
    expect(p.operacoes.some(o => o.tipo === 'ignorar')).toBe(false);
    expect(p.aguardandoExtrato).toEqual([expect.objectContaining({ ixcId: '510280', conta: 'BB ML', pagamento: '2026-11-12' })]);
  });

  it('a saída chega depois: na simulação seguinte concilia o par (despesa e linha do extrato)', async () => {
    const { db, tabelas } = novoBanco([]);
    const p1 = await planoCom(db, [PAGO('510280', '6379.26', '2026-11-12')]);
    await gravarOperacoes(db, p1.operacoes, AGORA());
    expect(tabelas.movimentos.get('ixc-mlnet-fn_apagar-510280')!.dados).toMatchObject({ ixcBaixa: true, banco: 'BB ML', status: 'pendente' });
    tabelas.movimentos.set('s1', SAIDA('s1', 6379.26, '2026-11-13'));
    const p2 = await planoCom(db, [PAGO('510280', '6379.26', '2026-11-12')]);
    expect(p2.operacoes).toEqual(expect.arrayContaining([expect.objectContaining({ tipo: 'atualizar', id: 's1' }), expect.objectContaining({ tipo: 'atualizar', id: 'ixc-mlnet-fn_apagar-510280' })]));
    expect(p2.aguardandoExtrato).toEqual([]);
    await gravarOperacoes(db, p2.operacoes, AGORA());
    expect(tabelas.movimentos.get('ixc-mlnet-fn_apagar-510280')!.dados).toMatchObject({ status: 'conciliado', conciliadoCom: CHAVE, conciliadoPor: 'IXC (automático)', banco: 'BB ML' });
    expect(tabelas.movimentos.get('s1')!.dados).toMatchObject({ status: 'conciliado', conciliadoCom: CHAVE, conciliadoPor: 'IXC (automático)' });
    // depois de conciliado, nada volta a aparecer como aguardando
    const p3 = await planoCom(db, [PAGO('510280', '6379.26', '2026-11-12')]);
    expect(p3.aguardandoExtrato).toEqual([]);
    expect(p3.operacoes.filter(o => o.tipo === 'criar')).toEqual([]);
  });

  it('uma saída pendente no dia (é a própria despesa, sem vínculo): cria a despesa e concilia; a linha vira só o lado banco (vinculadoA)', async () => {
    const p = await plano([SAIDA('s1', 6379.26, '2026-11-13')], [], [PAGO('510280', '6379.26', '2026-11-12')]);
    expect(p.operacoes.find(o => o.tipo === 'criar')!.dados).toMatchObject({ status: 'conciliado', conciliadoCom: CHAVE, conciliadoPor: 'IXC (automático)', banco: 'BB ML', dataPagamento: '2026-11-13' });
    expect(p.operacoes).toEqual(expect.arrayContaining([expect.objectContaining({ tipo: 'atualizar', id: 's1', dados: expect.objectContaining({ status: 'conciliado', conciliadoCom: CHAVE, vinculadoA: 'ixc-mlnet-fn_apagar-510280' }) })]));
    expect(p.aguardandoExtrato).toEqual([]);
  });

  it('saída já conciliada com um lançamento que não é o caso (sem vínculo único): não cria e aponta para conferir', async () => {
    const jaConciliada = SAIDA('s9', 6379.26, '2026-11-13', 'BB ML', { status: 'conciliado', conciliadoCom: 'LOTE-1234567890' });
    const p = await plano([jaConciliada], [], [PAGO('510280', '6379.26', '2026-11-12')]);
    expect(p.operacoes.filter(o => o.tipo === 'criar')).toEqual([]);
    expect(p.operacoes.filter(o => o.tipo === 'atualizar')).toEqual([]);
    expect(p.pendencias.map(x => x.motivo).join(' ')).toMatch(/já está conciliada com outro lançamento \(LOTE-1234567890\)/);
  });

  it('saída já conciliada com uma despesa existente (manual): NÃO cria; vincula o título à despesa (sem mexer na linha)', async () => {
    const manual = mov('PLAN-1', { origem: 'manual', item: 'FOLHA DE PAGAMENTO', valor: 6379.26, dataPagamento: '2026-11-12', dataVencimento: '2026-11-12', banco: 'BB ML', empresaNome: 'ML NET', status: 'conciliado', conciliadoCom: 'LOTE-1234567890', planoContas: 'Energia' }, 'vp1');
    const jaConciliada = SAIDA('s9', 6379.26, '2026-11-13', 'BB ML', { status: 'conciliado', conciliadoCom: 'LOTE-1234567890' });
    const p = await plano([jaConciliada, manual], [], [PAGO('510280', '6379.26', '2026-11-12')]);
    expect(p.operacoes.filter(o => o.tipo === 'criar')).toEqual([]);
    expect(p.operacoes).toEqual([expect.objectContaining({ tipo: 'atualizar', id: 'PLAN-1', dados: expect.objectContaining({ ixc: expect.objectContaining({ acesso: 'mlnet', id: '510280' }) }) })]);
    expect(p.operacoes.some(o => o.id === 's9')).toBe(false);
  });

  it('duas saídas iguais: não concilia sozinha; cria aguardando e pede a escolha com as duas', async () => {
    const p = await plano([SAIDA('s1', 6379.26, '2026-11-13'), SAIDA('s2', 6379.26, '2026-11-12')], [], [PAGO('510280', '6379.26', '2026-11-12')]);
    expect(p.escolhaExtrato).toEqual([expect.objectContaining({ ixcId: '510280', conta: 'BB ML', candidatos: [expect.objectContaining({ appId: 's1' }), expect.objectContaining({ appId: 's2' })] })]);
    expect(p.operacoes.filter(o => o.tipo === 'criar')).toHaveLength(1);
    expect(p.operacoes.filter(o => o.tipo === 'atualizar')).toEqual([]);
    expect(p.pendencias.map(x => x.motivo)).toContain('Pago no IXC: escolher a linha do extrato');
  });

  it('escolha: concilia a despesa criada na simulação com a saída escolhida (a outra fica como está)', async () => {
    const { db, tabelas } = novoBanco([SAIDA('s1', 6379.26, '2026-11-13'), SAIDA('s2', 6379.26, '2026-11-12')]);
    const p = await planoCom(db, [PAGO('510280', '6379.26', '2026-11-12')]);
    await conciliarEscolhaIxc(db, 'mlnet', p, { ixcId: '510280', appId: 's2', appVersao: 'v-s2' }, AGORA());
    expect(tabelas.movimentos.get('ixc-mlnet-fn_apagar-510280')!.dados).toMatchObject({ status: 'conciliado', conciliadoCom: `IXC-PAR-mlnet-510280` });
    expect(tabelas.movimentos.get('s2')!.dados).toMatchObject({ status: 'conciliado', conciliadoPor: 'IXC (automático)' });
    expect(tabelas.movimentos.get('s1')!.dados.status).toBe('pendente');
  });

  it('escolha com a despesa já no app (aguardando): concilia pelo cadastrado, sem criar outra', async () => {
    const { db, tabelas } = novoBanco([SAIDA('s1', 6379.26, '2026-11-13'), SAIDA('s2', 6379.26, '2026-11-12')]);
    const p1 = await planoCom(db, [PAGO('510280', '6379.26', '2026-11-12')]);
    await gravarOperacoes(db, p1.operacoes, AGORA());
    const p2 = await planoCom(db, [PAGO('510280', '6379.26', '2026-11-12')]);
    expect(p2.escolhaExtrato).toHaveLength(1);
    await conciliarEscolhaIxc(db, 'mlnet', p2, { ixcId: '510280', appId: 's1', appVersao: 'v-s1' }, AGORA());
    expect(tabelas.movimentos.get('ixc-mlnet-fn_apagar-510280')!.dados).toMatchObject({ status: 'conciliado', conciliadoCom: CHAVE });
    expect(tabelas.movimentos.get('s1')!.dados).toMatchObject({ status: 'conciliado', conciliadoCom: CHAVE });
  });

  it('lote: 5 títulos do mesmo dia somando a única saída pendente → conciliados juntos com a mesma chave', async () => {
    const titulos = ['600001', '600002', '600003', '600004', '600005'].map(id => PAGO(id, '1000.00', '2026-11-12'));
    const p = await plano([SAIDA('pend-1', 5000, '2026-11-13')], [], titulos);
    const criar = p.operacoes.filter(o => o.tipo === 'criar');
    expect(criar).toHaveLength(5);
    expect([...new Set(criar.map(o => o.dados.conciliadoCom))]).toEqual([`IXC-PAR-mlnet-LOTE-pend-1`]);
    expect(p.lotesExtrato).toEqual([expect.objectContaining({ conta: 'BB ML', soma: 5000, linha: expect.objectContaining({ appId: 'pend-1' }) })]);
    expect(p.lotesExtrato[0]!.titulos).toHaveLength(5);
    expect(p.operacoes).toEqual(expect.arrayContaining([expect.objectContaining({ tipo: 'atualizar', id: 'pend-1', dados: expect.objectContaining({ status: 'conciliado' }) })]));
    expect(p.aguardandoExtrato).toEqual([]);
  });

  it('lote com soma fora da tolerância (R$ 0,05): nada é conciliado; os títulos seguem aguardando', async () => {
    const p = await plano([SAIDA('pend-2', 2100, '2026-11-13')], [], ['600011', '600012'].map(id => PAGO(id, '1000.00', '2026-11-12')));
    expect(p.lotesExtrato).toEqual([]);
    expect(p.aguardandoExtrato.map(x => x.ixcId)).toEqual(['600011', '600012']);
    expect(p.operacoes.filter(o => o.tipo === 'atualizar')).toEqual([]);
  });

  it('plano que o analista deu à linha do extrato vale na despesa; o IXC continua no bloco ixc', async () => {
    const p = await plano([SAIDA('s1', 6379.26, '2026-11-13', 'BB ML', { classificacao: 'DESPESAS C/ VEÍCULOS', planoContas: 'Combustível' })], [], [PAGO('510280', '6379.26', '2026-11-12')]);
    const criar = p.operacoes.find(o => o.tipo === 'criar')!;
    expect(criar.dados).toMatchObject({ planoContas: 'Combustível', classificacao: 'DESPESAS C/ VEÍCULOS', status: 'conciliado' });
    expect(criar.dados.ixc).toMatchObject({ acesso: 'mlnet', id: '510280' });
  });

  it('reprocessa o título que a regra antiga ignorou (pago desde 2026-11-01): mostra a lista, tira a marca e cria', async () => {
    const ign = { id: 'ign-1', tipo: 'ixc_ignorado', dados: { acesso: 'mlnet', ixcId: '510280', motivo: MOTIVO_EXTRATO_PREVALECE, automatico: true } } as Linha;
    const { db, tabelas } = novoBanco([], [ign]);
    const p = await planoCom(db, [PAGO('510280', '6379.26', '2026-11-12')]);
    expect(p.reprocessados).toEqual([expect.objectContaining({ ixcId: '510280', valor: 6379.26, conta: 'BB ML' })]);
    expect(p.operacoes.map(o => o.tipo)).toEqual(expect.arrayContaining(['designorar', 'criar']));
    await gravarOperacoes(db, p.operacoes, AGORA());
    expect([...tabelas.catalogos!.values()].some(c => c.tipo === 'ixc_ignorado')).toBe(false);
    expect([...tabelas.movimentos.keys()]).toContain('ixc-mlnet-fn_apagar-510280');
  });

  it('a marca automática antiga de pagamento antes do corte (2026-11-01) continua ignorada', async () => {
    const ign = { id: 'ign-2', tipo: 'ixc_ignorado', dados: { acesso: 'mlnet', ixcId: '510281', motivo: MOTIVO_EXTRATO_PREVALECE, automatico: true } } as Linha;
    const p = await plano([], [ign], [PAGO('510281', '50.00', '2026-10-30')]);
    expect(p.operacoes.filter(o => o.tipo === 'criar')).toEqual([]);
    expect(p.reprocessados).toEqual([]);
  });

  it('Dinheiro (caixa): fora da regra do extrato; segue a checagem de possível duplicidade', async () => {
    const p = await plano([SAIDA('s1', 6379.26, '2026-11-14')], [], [PAGO('510280', '6379.26', '2026-11-12', null, 'Dinheiro')]);
    expect(p.escolhaExtrato).toEqual([]);
    expect(p.aguardandoExtrato).toEqual([]);
    expect(p.possiveisDuplicidades.map(x => x.ixcId)).toEqual(['510280']);
    expect(p.operacoes.filter(o => o.tipo === 'criar')).toEqual([]);
  });
  // ---- Regra A–D e o total do mês ----
  const TOTAL_NOVEMBRO = (tabelas: Record<string, Map<string, Linha>>) => () =>
    [...tabelas.movimentos!.values()].filter(m => ehDespesaDoOrcamento(m.dados) && String(m.dados.dataPagamento ?? '').slice(0, 7) === '2026-11').reduce((s, m) => s + Number(m.dados.valor), 0);
  const SAIDA_CLASSIFICADA = () => SAIDA('s1', 6379.26, '2026-11-13', 'BB ML', { classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia' });

  it('outra conta: a despesa fica na conta da SAÍDA (Y), com a conta do IXC (X) em ixc.contaPagamento; aviso para corrigir no IXC; saldo do extrato da conta Y não muda', async () => {
    const { db, tabelas } = novoBanco([SAIDA('s1', 6379.26, '2026-11-13', 'BB OUTRA')]);
    // Valor do banco: linha mesclada (vinculadoA) tem valor 0 e o valor do banco em valorOriginal.
    const saldoExtratoY = () => [...tabelas.movimentos.values()].filter(m => m.dados.origem === 'extrato' && m.dados.banco === 'BB OUTRA').reduce((s, m) => s + Number(m.dados.valorOriginal ?? m.dados.valor), 0);
    const antes = saldoExtratoY();
    const p = await planoCom(db, [PAGO('510280', '6379.26', '2026-11-12')]);
    expect(p.avisos.map(a => a.texto)).toEqual([expect.stringMatching(/pago no IXC pela conta BB ML, saída na conta BB OUTRA — corrigir no IXC/)]);
    await gravarOperacoes(db, p.operacoes, AGORA());
    expect(tabelas.movimentos.get('ixc-mlnet-fn_apagar-510280')!.dados).toMatchObject({ banco: 'BB OUTRA', status: 'conciliado', ixc: expect.objectContaining({ contaPagamento: 'BB ML' }) });
    expect(tabelas.movimentos.get('s1')!.dados.vinculadoA).toBe('ixc-mlnet-fn_apagar-510280');
    expect(saldoExtratoY()).toBeCloseTo(antes, 2);
  });

  it('par: falha na gravação da DESPESA → a linha do extrato continua como estava (volta a contar) e o total do mês não muda', async () => {
    const { db, tabelas } = novoBanco([SAIDA_CLASSIFICADA()]);
    const total = TOTAL_NOVEMBRO(tabelas);
    const antes = total();
    const p = await planoCom(db, [PAGO('510280', '6379.26', '2026-11-12')]);
    const falhaNaDespesa = { ...db, from: (tab: string) => {
      const q = db.from(tab);
      if (tab !== 'movimentos') return q;
      return { ...q, insert: (linha: any) => Promise.resolve({ data: null, error: { message: 'falha simulada' } }) };
    } };
    const r = await gravarOperacoes(falhaNaDespesa, p.operacoes, AGORA());
    expect(r.falhas.map(f => f.id)).toEqual(expect.arrayContaining(['ixc-mlnet-fn_apagar-510280', 's1']));
    expect(tabelas.movimentos.get('s1')!.dados).toMatchObject({ status: 'pendente' });
    expect(tabelas.movimentos.get('s1')!.dados.vinculadoA).toBeUndefined();
    expect(total()).toBeCloseTo(antes, 2);
  });

  it('par: falha na gravação da LINHA depois da despesa → a despesa criada é desfeita; total do mês não muda', async () => {
    const { db, tabelas } = novoBanco([SAIDA_CLASSIFICADA()]);
    const total = TOTAL_NOVEMBRO(tabelas);
    const antes = total();
    const p = await planoCom(db, [PAGO('510280', '6379.26', '2026-11-12')]);
    const falhaNaLinha = { ...db, from: (tab: string) => {
      const q = db.from(tab);
      if (tab !== 'movimentos') return q;
      return { ...q, update: (pat: any) => pat?.dados?.vinculadoA
        ? { eq() { return this; }, select: async () => ({ data: [], error: null }) }
        : q.update(pat) };
    } };
    await gravarOperacoes(falhaNaLinha, p.operacoes, AGORA());
    expect(tabelas.movimentos.has('ixc-mlnet-fn_apagar-510280')).toBe(false);
    expect(tabelas.movimentos.get('s1')!.dados.status).toBe('pendente');
    expect(total()).toBeCloseTo(antes, 2);
  });

  it('A: saída classificada direto pelo analista → cria a despesa e concilia; a linha sai do total e a despesa entra: o total do mês NÃO muda', async () => {
    const { db, tabelas } = novoBanco([SAIDA_CLASSIFICADA()]);
    const total = TOTAL_NOVEMBRO(tabelas);
    const antes = total();
    const p = await planoCom(db, [PAGO('510280', '6379.26', '2026-11-12')]);
    await gravarOperacoes(db, p.operacoes, AGORA());
    expect(antes).toBeCloseTo(6379.26, 2);
    expect(total()).toBeCloseTo(antes, 2);
    expect(tabelas.movimentos.get('s1')!.dados).toMatchObject({ status: 'conciliado', vinculadoA: 'ixc-mlnet-fn_apagar-510280' });
    expect(tabelas.movimentos.get('ixc-mlnet-fn_apagar-510280')!.dados).toMatchObject({ status: 'conciliado', planoContas: 'Energia', banco: 'BB ML' });
  });

  it('B: saída já conciliada com despesa manual (PLAN-*) → NÃO cria; vincula o título à despesa; o total do mês não muda', async () => {
    const manual = mov('PLAN-1', { origem: 'manual', item: 'FOLHA DE PAGAMENTO', valor: 6379.26, dataPagamento: '2026-11-12', dataVencimento: '2026-11-12', banco: 'BB ML', empresaNome: 'ML NET', status: 'conciliado', conciliadoCom: 'LOTE-1234567890', planoContas: 'Energia' }, 'vp1');
    const jaConciliada = SAIDA('s9', 6379.26, '2026-11-13', 'BB ML', { status: 'conciliado', conciliadoCom: 'LOTE-1234567890' });
    const { db, tabelas } = novoBanco([jaConciliada, manual]);
    const total = TOTAL_NOVEMBRO(tabelas);
    const antes = total();
    const p = await planoCom(db, [PAGO('510280', '6379.26', '2026-11-12')]);
    expect(p.operacoes.filter(o => o.tipo === 'criar')).toEqual([]);
    await gravarOperacoes(db, p.operacoes, AGORA());
    expect(tabelas.movimentos.has('ixc-mlnet-fn_apagar-510280')).toBe(false);
    expect(tabelas.movimentos.get('PLAN-1')!.dados.ixc).toMatchObject({ acesso: 'mlnet', id: '510280' });
    expect(total()).toBeCloseTo(antes, 2);
  });

  it('C: sem saída, mas com lançamento manual parecido → NÃO cria; possível duplicidade para decidir', async () => {
    const manual = mov('PLAN-2', { origem: 'manual', item: 'FOLHA DE PAGAMENTO', valor: 6379.26, dataVencimento: '2026-11-10', dataPagamento: '', banco: '', empresaNome: 'ML NET', status: 'pendente', planoContas: 'Energia', classificacao: 'DESPESAS C/ IMÓVEIS' }, 'vp2');
    const p = await plano([manual], [], [PAGO('510280', '6379.26', '2026-11-12')]);
    expect(p.operacoes.filter(o => o.tipo === 'criar')).toEqual([]);
    expect(p.possiveisDuplicidades.map(x => x.ixcId)).toEqual(['510280']);
  });

  it('E: reprocessamento do ignorado antigo, com saída classificada (caso A): impacto zero e total do mês igual', async () => {
    const ign = { id: 'ign-A', tipo: 'ixc_ignorado', dados: { acesso: 'mlnet', ixcId: '510280', motivo: MOTIVO_EXTRATO_PREVALECE, automatico: true } } as Linha;
    const { db, tabelas } = novoBanco([SAIDA_CLASSIFICADA()], [ign]);
    const total = TOTAL_NOVEMBRO(tabelas);
    const antes = total();
    const p = await planoCom(db, [PAGO('510280', '6379.26', '2026-11-12')]);
    expect(p.reprocessados).toEqual([expect.objectContaining({ ixcId: '510280', caso: 'A', impacto: 0 })]);
    await gravarOperacoes(db, p.operacoes, AGORA());
    expect(total()).toBeCloseTo(antes, 2);
  });

  it('E: reprocessamento com saída já conciliada com despesa manual (caso B): não cria e impacto zero', async () => {
    const ign = { id: 'ign-B', tipo: 'ixc_ignorado', dados: { acesso: 'mlnet', ixcId: '510280', motivo: MOTIVO_EXTRATO_PREVALECE, automatico: true } } as Linha;
    const manual = mov('PLAN-3', { origem: 'manual', item: 'FOLHA', valor: 6379.26, dataPagamento: '2026-11-12', dataVencimento: '2026-11-12', banco: 'BB ML', empresaNome: 'ML NET', status: 'conciliado', conciliadoCom: 'LOTE-9999999999', planoContas: 'Energia' }, 'vp3');
    const { db } = novoBanco([SAIDA('s8', 6379.26, '2026-11-13', 'BB ML', { status: 'conciliado', conciliadoCom: 'LOTE-9999999999' }), manual], [ign]);
    const p = await planoCom(db, [PAGO('510280', '6379.26', '2026-11-12')]);
    expect(p.reprocessados).toEqual([expect.objectContaining({ caso: 'B', impacto: 0 })]);
    expect(p.operacoes.filter(o => o.tipo === 'criar')).toEqual([]);
  });

  it('E: reprocessamento sem saída nem parecido (caso D): cria aguardando; o impacto no total é o valor', async () => {
    const ign = { id: 'ign-D', tipo: 'ixc_ignorado', dados: { acesso: 'mlnet', ixcId: '510280', motivo: MOTIVO_EXTRATO_PREVALECE, automatico: true } } as Linha;
    const { db } = novoBanco([], [ign]);
    const p = await planoCom(db, [PAGO('510280', '6379.26', '2026-11-12')]);
    expect(p.reprocessados).toEqual([expect.objectContaining({ caso: 'D', impacto: 6379.26 })]);
    expect(p.operacoes.filter(o => o.tipo === 'criar')).toHaveLength(1);
  });

  it('F: trava do total: criar despesa sobre saída já conciliada é bloqueada e listada; sem saída conciliada, não', () => {
    const op = { tipo: 'criar', id: 'ixc-mlnet-fn_apagar-510280', recurso: 'fn_apagar', ixcId: '510280', descricao: 'FOLHA', valor: 6379.26, versao: null, dados: { banco: 'BB ML', dataPagamento: '2026-11-12' } } as any;
    expect(bloqueiosDeTotal([op], [SAIDA('s1', 6379.26, '2026-11-13', 'BB ML', { status: 'conciliado', conciliadoCom: 'LOTE-1' })] as any)).toEqual([expect.objectContaining({ ixcId: '510280', linhaId: 's1' })]);
    expect(bloqueiosDeTotal([op], [SAIDA('s2', 6379.26, '2026-11-13')] as any)).toEqual([]);
  });
});

describe('IXC · revisão de duplicidades aparece na tela, com vínculo concluído ou pendente', () => {
  const planoTela = (vinculoConcluido: boolean) => ({
    acesso: 'mlnet', completo: true, completoBaixas: true, vinculoConcluido, assinatura: 'rev', operacoes: [], pendencias: [], conflitos: [], avisos: [],
    resumo: { criar: 0, atualizar: 0, pagar: 0, cancelar: 0, pendencias: 0, conflitos: 0 },
    estatisticas: { titulosLidos: 1, porFilial: [], porStatus: {} }, leituras: [],
    escolhaExtrato: [], lotesExtrato: [], aguardandoExtrato: [], reprocessados: [], revisaoCopias: [], pagasSemPar: [], possiveisDuplicidades: [],
    ...(vinculoConcluido ? {} : { vinculo: { pares: [], revisao: [], soNoIxc: [], soNoApp: [], soNoIxcPorMes: [], automaticos: 0 } }),
  });
  const abrir = async (vinculoConcluido: boolean) => {
    (simularSincronizacaoIxc as any).nome = 'simular';
    sb.resultados.simular = planoTela(vinculoConcluido);
    render(<IxcSincronizacaoAdmin isAdmin />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Simular IXC ML NET' })); });
  };

  it('com vínculo concluído: a seção de revisão aparece (fora do bloco do vínculo), sem botão de limpeza', async () => {
    await abrir(true);
    expect(document.querySelector('[data-vinculo]')).toBeNull();
    expect(document.querySelector('[data-aplicar-limpeza]')).toBeNull();
    expect(document.querySelector('[data-revisao-duplicidades]')!.textContent).toMatch(/Revisão de duplicidades \(IXC × app\)/);
  });

  it('com vínculo pendente: a seção de revisão continua aparecendo, sem botão de limpeza', async () => {
    await abrir(false);
    expect(document.querySelector('[data-vinculo]')).not.toBeNull();
    expect(document.querySelector('[data-aplicar-limpeza]')).toBeNull();
  });
});

describe('IXC · tela dos recebimentos: totais, conta caixa, campo de data e estornos (só leitura)', () => {
  it('mostra o total de baixas, as em conta caixa, a tabela por conta, o campo de data e os campos de estorno (sem gravar)', async () => {
    (simularSincronizacaoIxc as any).nome = 'simular';
    sb.resultados.simular = {
      acesso: 'ibl', completo: true, completoBaixas: true, fonteReceitas: 'fn_areceber_baixas', vinculoConcluido: true, assinatura: 'rc', operacoes: [], pendencias: [], conflitos: [], avisos: [], dePara: [],
      resumo: { criar: 0, atualizar: 0, pagar: 0, cancelar: 0, pendencias: 0, conflitos: 0 },
      estatisticas: { titulosLidos: 0, porFilial: [], porStatus: { A: 0, P: 0, F: 0, C: 0 } }, leituras: [],
      recebimentos: {
        lidos: 3, totalBaixas: 3, valorTotal: 105.5, emContaCaixa: 2, emDinheiro: 2, criarDinheiro: 0, campoData: 'data',
        porTipo: [{ tipo: 'D', quantidade: 3 }],
        porConta: [{ contaIxc: '5', nome: 'CAIXA LOJA', tipo: 'C', caixa: true, quantidade: 2, valor: 75.5 }, { contaIxc: '9', nome: 'BB 9999', tipo: 'B', caixa: false, quantidade: 1, valor: 30 }],
        estornos: [{ campo: 'estornado', comValor: 3, valores: [{ valor: 'S', quantidade: 2 }, { valor: 'N', quantidade: 1 }] }],
      },
    };
    render(<IxcSincronizacaoAdmin isAdmin />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Simular IXC IBL / NET PARA' })); });
    const t = (e: Element | null) => (e?.textContent ?? '').replace(/\s/g, ' ');
    expect(t(document.querySelector('[data-total-baixas]'))).toMatch(/Recebimentos em caixa \(agrupados por documento, data e conta\): 3 · valor total R\$ 105,50 · em conta caixa \(dinheiro\): 2/);
    expect(t(document.querySelector('[data-campo-data]'))).toBe('Campo de data das baixas: data');
    const linhas = [...document.querySelectorAll('[data-baixas-por-conta] tbody tr')].map(tr => [...tr.querySelectorAll('td')].map(td => td.textContent!.trim()).join(' '));
    expect(linhas.map(x => x.replace(/\s/g, ' '))).toEqual(['5 CAIXA LOJA Caixa (dinheiro) 2 R$ 75,50', '9 BB 9999 B 1 R$ 30,00']);
    expect(t(document.querySelector('[data-estorno-campo="estornado"]'))).toBe('estornado: 3 com valor · S: 2 · N: 1');
    expect(document.body.textContent).toMatch(/Campos que podem indicar estorno \(só para conferir com o IXC; nada é gravado\)/);
    expect(sb.chamadas.some(([nome]) => nome === 'gravar')).toBe(false);
  });
});

describe('IXC · recebimentos em dinheiro (fn_movim_finan.tipo_recebimento = D): leitura, corte, totais e separação da automática', () => {
  const AGORA = () => '2026-11-22T13:00:00.000Z';
  const CONTAS_CAIXA = [{ id: '5', conta: 'CAIXA LOJA', tipo_conta: 'C' }];
  const dinheiro = (id: string, data: string, p: Record<string, string> = {}) => ({ id, data, valor_total_recebido: '30.00', tipo_recebimento: 'D', conta_: '5', filial_id: '1', historico: 'Rec. x', documento: '', ...p });
  /** IXC simulado: a rota de baixas devolve `baixas` (com o grid de data só se `filtrarNoIxc`); o resto, vazio. Registra as chamadas. */
  const ixcBaixas = (baixas: Record<string, unknown>[], filtrarNoIxc: boolean, urls: string[] = []): Buscar => async (url, init) => {
    const rec = recursoDaChamada(url); const corpo = parametrosDaChamada(url, init);
    urls.push(`${rec}|${init.method}|${JSON.stringify(corpo)}`);
    let lista: any[] = [];
    if (rec === 'fn_areceber_baixas') {
      lista = baixas;
      if (filtrarNoIxc && corpo.grid_param) lista = baixas.filter(b => String(b.data) >= '2026-11-01');
      if (Number(corpo.rp) === 0) lista = [];
    } else if (rec === 'contas') lista = CONTAS_CAIXA;
    const pagina = Number(corpo.page) || 1; const rp = Number(corpo.rp) || 1000;
    return { ok: true, status: 200, text: async () => JSON.stringify({ total: String(lista.length), registros: respostaListagem(lista, corpo) }) } as any;
  };

  it('usa o filtro tipo_recebimento = D em fn_movim_finan (primeira página em id decrescente, leitura por chave ascendente, 200 por vez); o teste do corte no IXC vale quando devolve só o período', async () => {
    const urls: string[] = [];
    const baixas = [dinheiro('3', '2026-11-07'), dinheiro('2', '2026-11-06'), dinheiro('1', '2026-11-05'), dinheiro('0', '2026-10-20')];
    const p = await planoDoAcesso(bancoFalso({ catalogos: [...CATALOGOS, VINCULO_OK] }).db, 'ibl', ENV, ixcBaixas(baixas, true, urls), AGORA());
    const pedidos = urls.filter(u => u.startsWith('fn_areceber_baixas|POST')).map(u => JSON.parse(u.split('|')[2]!));
    expect(pedidos[0]).toMatchObject({ qtype: 'fn_movim_finan.tipo_recebimento', query: 'D', oper: '=', page: '1', rp: '200', sortname: 'fn_movim_finan.id', sortorder: 'desc' });
    expect(pedidos.some(c => c.grid_param)).toBe(true);                       // testou o filtro de data no IXC
    expect(p.recebimentos).toMatchObject({ totalBaixas: 3, valorTotal: 90, filtroData: 'ixc', campoData: 'data' });
    expect(p.leituras.find(l => l.papel === 'apoio' && l.formato?.includes('>= 01/11/2026'))).toMatchObject({ resultado: 'ok', completo: true });
  });

  it('sem o filtro de data no IXC (devolve tudo): o corte é feito no app; a leitura por chave lê até o fim e confere o total', async () => {
    const urls: string[] = [];
    const baixas = [dinheiro('3', '2026-11-07'), dinheiro('2', '2026-11-06'), dinheiro('0', '2026-10-20'), dinheiro('-1', '2026-10-10')];
    const p = await planoDoAcesso(bancoFalso({ catalogos: [...CATALOGOS, VINCULO_OK] }).db, 'ibl', ENV, ixcBaixas(baixas, false, urls), AGORA());
    expect(p.recebimentos).toMatchObject({ totalBaixas: 2, filtroData: 'app' });
    expect(p.recebimentos.porFilial).toEqual([{ filial: '1', quantidade: 2, valor: 60 }]);
    // página 1 + teste do grid + leitura por chave (uma página, menor que o tamanho) + conferência do total
    expect(urls.filter(u => u.startsWith('fn_areceber_baixas|POST')).length).toBe(4);
  });

  it('totais na simulação: por filial e por conta de recebimento (caixa × banco); campos de estorno com contagem, sem gravar nada', async () => {
    const baixas = [
      dinheiro('1', '2026-11-05', { filial_id: '1', estornado: 'N' }),
      dinheiro('2', '2026-11-05', { filial_id: '7', conta_: '9', estornado: 'S', status: 'R' }),
      dinheiro('3', '2026-11-06', { filial_id: '1', data_estorno: '' }),
    ];
    const p = await planoDoAcesso(bancoFalso({ catalogos: [...CATALOGOS, VINCULO_OK] }).db, 'ibl', ENV, ixcBaixas(baixas, false), AGORA());
    expect(p.recebimentos.porFilial).toEqual([{ filial: '1', quantidade: 2, valor: 60 }]); // filial 7 (conta 9 = banco) fica fora
    expect(p.recebimentos.porConta.map(c => [c.contaIxc, c.caixa, c.quantidade])).toEqual([['5', true, 2]]);
    expect(p.recebimentos.foraDeCaixa).toMatchObject({ linhas: 1, valor: 30 });
    expect(p.recebimentos.estornos.map(e => e.campo)).toEqual(['data_estorno', 'estornado', 'status']);
    // 3 baixas: N, S e uma sem o campo (vazio); com valor = 2
    expect(p.recebimentos.estornos.find(e => e.campo === 'estornado')).toMatchObject({ comValor: 2, valores: [{ valor: 'N', quantidade: 1 }, { valor: 'S', quantidade: 1 }, { valor: '(vazio)', quantidade: 1 }] });
    // receitas: a trava está aberta (gravação manual), mas as baixas são de antes de 15/11: nenhuma vira operação
    expect(p.gravacao.receitas).toBe(true);
    expect(p.operacoes.some(o => o.recurso === 'fn_areceber_baixas')).toBe(false);
  });

  it('erro na rota de baixas não derruba as despesas na simulação manual: os títulos continuam sendo criados', async () => {
    const buscar: Buscar = async (url, init) => {
      const rec = recursoDaChamada(url);
      if (rec === 'fn_areceber_baixas') return { ok: false, status: 500, headers: { get: () => 'text/html' }, text: async () => '<b>Erro</b>' } as any;
      const lista = rec === 'fn_apagar' ? [tit('510280', { status: 'A', id_conta: '10' })] : [];
      return { ok: true, status: 200, text: async () => JSON.stringify({ total: String(lista.length), registros: lista }) } as any;
    };
    const p = await planoDoAcesso(bancoFalso({ catalogos: [...CATALOGOS, VINCULO_OK] }).db, 'ibl', ENV, buscar, AGORA());
    expect(p.operacoes.filter(o => o.tipo === 'criar').map(o => o.ixcId)).toEqual(['510280']);
    expect(p.completo).toBe(true);
    // a rota de baixas falhou (registrado na leitura); os títulos recebidos (fallback) responderam vazio: sem erro nas despesas
    expect(p.leituras.find(l => l.recurso === 'fn_areceber_baixas' && l.resultado === 'erro')).toBeDefined();
    expect(p.fonteReceitas).toBe(FONTE_TITULOS_RECEBIDOS);
  });

  it('automática: não lê recebimentos (nenhuma chamada a fn_areceber_baixas) e cria as despesas mesmo com a rota de baixas fora', async () => {
    const urls: string[] = [];
    const base = (rec: string) => rec;
    const buscar: Buscar = async (url, init) => {
      urls.push(recursoDaChamada(url));
      const rec = recursoDaChamada(url);
      if (rec === 'fn_areceber_baixas') return { ok: false, status: 500, headers: { get: () => 'text/html' }, text: async () => '<b>Erro</b>' } as any;
      const lista = rec === 'fn_apagar' ? [tit('510280', { status: 'A', id_conta: '10' })] : [];
      return { ok: true, status: 200, text: async () => JSON.stringify({ total: String(lista.length), registros: lista }) } as any;
    };
    const { db, tabelas } = bancoFalso({ catalogos: [...CATALOGOS, VINCULO_OK, { id: 'ag-ibl', tipo: 'ixc_agenda', dados: { acesso: 'ibl', automatica: true, pausada: false } }] });
    const r = await executarSincronizacaoAutomatica(db, 'ibl', ENV, buscar, { agora: AGORA, modo: 'completa' });
    expect(base('x')).toBe('x');
    expect(urls).not.toContain('fn_areceber_baixas');
    expect(r.status).toBe('ok');
    expect(r.criados).toBe(1);
    expect([...tabelas.movimentos.keys()]).toEqual(['ixc-ibl-fn_apagar-510280']);
  });
});

describe('IXC · recebimentos: mesma chamada do fn_apagar e mensagem de acesso sem credenciais', () => {
  it('a chamada de fn_areceber_baixas vai sem "?" na URL, com os parâmetros no corpo JSON', async () => {
    const urls: string[] = []; const corpos: Record<string, any>[] = [];
    const buscar: Buscar = async (url, init) => {
      if (recursoDaChamada(url) === 'fn_areceber_baixas') { urls.push(url); corpos.push(JSON.parse(init.body!)); }
      return { ok: true, status: 200, text: async () => '{"total":"0","registros":[]}' } as any;
    };
    await planoDoAcesso(bancoFalso({ catalogos: [...CATALOGOS, VINCULO_OK] }).db, 'ibl', ENV, buscar, '2026-11-22T13:00:00.000Z');
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every(u => !u.includes('?'))).toBe(true);
    expect(corpos[0]).toMatchObject({ qtype: 'fn_movim_finan.tipo_recebimento', query: 'D', oper: '=', rp: '200', sortname: 'fn_movim_finan.id', sortorder: 'desc' });
  });

  it('"não está disponível" ou sem permissão na rota de baixas: a simulação mostra o pedido de liberação, sem credenciais; as despesas seguem', async () => {
    const buscar: Buscar = async (url) => {
      if (recursoDaChamada(url) === 'fn_areceber_baixas') return { ok: true, status: 200, text: async () => JSON.stringify({ type: 'error', message: 'Recurso fn_areceber_baixas não está disponível!' }) } as any;
      const lista = recursoDaChamada(url) === 'fn_apagar' ? [tit('510280', { status: 'A', id_conta: '10' })] : [];
      return { ok: true, status: 200, text: async () => JSON.stringify({ total: String(lista.length), registros: lista }) } as any;
    };
    const p = await planoDoAcesso(bancoFalso({ catalogos: [...CATALOGOS, VINCULO_OK] }).db, 'ibl', ENV, buscar, '2026-11-22T13:00:00.000Z');
    const leitura = p.leituras.find(l => l.recurso === 'fn_areceber_baixas' && l.resultado === 'erro')!;
    expect(leitura.erro).toBe(MENSAGEM_SEM_ACESSO_BAIXAS);
    expect(leitura.erro).toMatch(/pedir liberação no IXC/);
    expect(JSON.stringify(p.leituras)).not.toMatch(/tok|Basic |IXC_TOKEN/);
    expect(p.operacoes.filter(o => o.tipo === 'criar').map(o => o.ixcId)).toEqual(['510280']);
  });
});


describe('IXC · recebimentos em caixa agrupados: planejador e totais batem (item 6)', () => {
  it('3 linhas do doc. 9198959 viram um recebimento de R$ 99,90; sem conta, conta 0, conta 240 e crédito 0 ficam de fora; totais iguais à criação', () => {
    const baixas = [
      baixa('a1', { documento: '9198959', id_receber: '9198959', credito: '20.00' }),
      baixa('a2', { documento: '9198959', id_receber: '9198959', credito: '49.80' }),
      baixa('a3', { documento: '9198959', id_receber: '9198959', credito: '30.10' }),
      baixa('x1', { conta_: '', credito: '5.00' }),
      baixa('x2', { conta_: '0', credito: '6.00' }),
      baixa('x3', { conta_: '240', credito: '7.00' }),
      baixa('z1', { credito: '0.00' }),
    ];
    const p = planejarSincronizacao(entradaMin({ baixas, contasIxc: new Map([['5', { nome: 'CAIXA LOJA', tipo: 'C' }]]), gravacao: { despesas: true, receitas: true } }));
    const criadas = p.operacoes.filter(o => o.recurso === 'fn_areceber_baixas' && o.tipo === 'criar');
    expect(criadas).toHaveLength(1);
    expect(criadas[0]).toMatchObject({ valor: 99.9, dados: { valor: 99.9, dataPagamento: '2026-11-05', banco: 'Dinheiro' } });
    expect(p.recebimentos).toMatchObject({ totalBaixas: 1, recebimentosUnicos: 1, emContaCaixa: 1, valorTotal: 99.9, criarDinheiro: 1, foraDeCaixa: { linhas: 3, valor: 18 } });
  });
});

describe('IXC · regra dos recebimentos em dinheiro: "seriam criados" muda com a regra escolhida (nada gravado)', () => {
  const baixasRegra = [
    baixa('a', { documento: 'X', id_receber: 'X', credito: '10.00', historico: 'Rec. Venda' }),
    baixa('b', { documento: 'Y', id_receber: 'Y', conta_: '9', credito: '40.00', historico: 'Rec. Pix' }),
    baixa('c', { documento: 'Z', id_receber: 'Z', credito: '7.00', historico: 'Recebimento' }),
  ];
  const criadas = (regra?: 'A' | 'B' | 'AB') => planejarSincronizacao(entradaMin({ baixas: baixasRegra, contasIxc: new Map([['5', { nome: 'CAIXA LOJA', tipo: 'C' }], ['9', { nome: 'BB 9999', tipo: 'B' }]]), gravacao: { despesas: true, receitas: true }, regraReceita: regra }))
    .operacoes.filter(o => o.recurso === 'fn_areceber_baixas' && o.tipo === 'criar').map(o => o.ixcId);
  it('padrão B (conta caixa): cria X e Z; A (relatório): cria X e Y; AB: só X', () => {
    expect(criadas()).toEqual(criadas('AB')); // padrão agora é A e B
    expect(criadas('B')).toEqual(['X|2026-11-05|5', 'Z|2026-11-05|5']);
    expect(criadas('A')).toEqual(['X|2026-11-05|5', 'Y|2026-11-05|9']);
    expect(criadas('AB')).toEqual(['X|2026-11-05|5']);
  });
  it('a comparação aparece no plano com a regra e os totais de A e B', () => {
    const p = planejarSincronizacao(entradaMin({ baixas: baixasRegra, contasIxc: new Map([['5', { nome: 'CAIXA LOJA', tipo: 'C' }]]), regraReceita: 'A' }));
    expect(p.recebimentos.comparacao).toMatchObject({ regra: 'A', A: { quantidade: 2, total: 50 }, B: { quantidade: 2, total: 17 }, soA: { quantidade: 1, total: 40 } }); // Z ("Recebimento") não tem "Rec.": fora da A
    expect(p.gravacao).toEqual({ despesas: true, receitas: true }); // gravação manual com recebimentos liberada (a automática não os lê: ixc-agenda-sem-recebimentos)
  });
});

describe('situação de origem do IXC (A/F/P/C) gravada a cada leitura', () => {
  const CONTAS_SIT = new Map<string, ContaIxcCadastro>([['7', { nome: 'BRADESCO CC 24.703-0', tipo: 'B' }]]);
  const planoSit = (titulos: Linha[], existentes: Linha[]) => entradaMin({ titulos, existentes: existentes as RegistroApp[], contasIxc: CONTAS_SIT, bancosApp: BANCOS_APP_SIT as any });
  const BANCOS_APP_SIT = [{ id: 36, nome: 'TAILÂNDIA / 24703-0', empresaNome: 'IBL NET', filial: 'Filial - Tailândia' }];
  const existenteSit = (situacao?: string) => {
    const m = mov('pl-1', { empresaNome: 'IBL NET', dataPagamento: '2026-11-09', banco: 'TAILÂNDIA / 24703-0', status: 'conciliado', conciliadoCom: 'EXT-1', vinculadoA: 'EXT-1', ixc: { acesso: 'ibl', recurso: 'fn_apagar', id: '1', documento: 'D1', sincronizadoEm: 'x', plano: '10', ...(situacao ? { situacao } : {}) } }, 'v7');
    return m;
  };

  it('grava a situação quando ela muda (ex.: A para F): vai para situacoes, não para as ações do analista', () => {
    const p = planejarSincronizacao(planoSit([tit('1', { id_conta: '10', status: 'F', data_pagamento: '2026-11-09', conta_pagamento: '7' })], [existenteSit('A')]));
    expect(p.situacoes.map(o => [o.tipo, o.id, o.versao, o.dados.ixc.situacao])).toEqual([['situacao', 'pl-1', 'v7', 'F']]);
    expect(p.operacoes.some(o => o.tipo === 'situacao')).toBe(false);
  });

  it('situação já gravada igual: nada a gravar', () => {
    const p = planejarSincronizacao(planoSit([tit('1', { id_conta: '10', status: 'F', data_pagamento: '2026-11-09', conta_pagamento: '7' })], [existenteSit('F')]));
    expect(p.situacoes).toEqual([]);
  });

  it('título novo criado já leva a situação de origem no bloco ixc', () => {
    const p = planejarSincronizacao(planoSit([tit('7', { id_conta: '10', status: 'A', filial_id: '1' })], []));
    const criar = p.operacoes.find(o => o.tipo === 'criar');
    expect(criar).toBeDefined();
    expect(criar!.dados.ixc.situacao).toBe('A');
    expect(p.situacoes).toEqual([]);
  });

  it('gravação silenciosa: escreve só o campo, com versão conferida, e não conta como gravada', async () => {
    const p = planejarSincronizacao(planoSit([tit('1', { id_conta: '10', status: 'F', data_pagamento: '2026-11-09', conta_pagamento: '7' })], [existenteSit('A')]));
    const { db, tabelas } = bancoFalso({ movimentos: [existenteSit('A')], catalogos: CATALOGOS });
    expect(await gravarOperacoes(db, p.situacoes)).toEqual({ gravadas: 0, falhas: [] });
    expect(tabelas.movimentos.get('pl-1')!.dados.ixc.situacao).toBe('F');
    expect(tabelas.movimentos.get('pl-1')!.dados.planoContas).toBe('Energia'); // nada além da situação
  });

  it('versão mudou no meio: não grava e não aparece como falha (a próxima rodada tenta de novo)', async () => {
    const p = planejarSincronizacao(planoSit([tit('1', { id_conta: '10', status: 'F', data_pagamento: '2026-11-09', conta_pagamento: '7' })], [existenteSit('A')]));
    const { db, tabelas } = bancoFalso({ movimentos: [{ ...existenteSit('A'), updated_at: 'v9' }], catalogos: CATALOGOS });
    expect(await gravarOperacoes(db, p.situacoes)).toEqual({ gravadas: 0, falhas: [] });
    expect(tabelas.movimentos.get('pl-1')!.dados.ixc.situacao).toBe('A');
  });
});
