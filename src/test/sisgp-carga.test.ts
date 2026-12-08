import { describe, it, expect, vi, beforeEach } from 'vitest';

// Banco simulado: tabelas e função de histórico, com o limite do Supabase (1.000 linhas por resposta) e o registro das
// consultas feitas (filtros e campos), para conferir o que vai ao servidor.
const sb = vi.hoisted(() => ({ tabelas: {} as Record<string, any[]>, rpcRows: [] as any[], rpcErro: null as any, chamadas: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => {
  // Avalia os filtros do PostgREST sobre os campos de `dados` (e sobre `id`), como o banco faria.
  const casa = (linha: any, filtros: any[]) => filtros.every(([op, col, val]) => {
    if (op === 'select' || op === 'order') return true;
    const campo = col === 'id' ? linha.id : String(col).startsWith('dados->>') ? linha.dados?.[String(col).slice(8)]
      : String(col).startsWith('dados->sisgp->>') ? linha.dados?.sisgp?.[String(col).slice(15)] : linha[col];
    if (campo === undefined || campo === null) return false;
    const s = String(campo);
    if (op === 'like') return s.startsWith(String(val).replace('%', ''));
    if (op === 'eq') return s === String(val);
    if (op === 'gte') return s >= String(val);
    if (op === 'lte') return s <= String(val).replace('~', '') + (String(val).endsWith('~') ? '\uffff' : '');
    if (op === 'in') return (val as string[]).includes(s);
    return true;
  });
  const montar = (alvo: string, linhasDe: () => any[], erroDe: () => any, extra: Record<string, any> = {}) => {
    const q: any = { filtros: [] as any[] };
    for (const m of ['select', 'like', 'eq', 'gte', 'lte', 'in', 'not']) q[m] = (...args: any[]) => { q.filtros.push([m, ...args]); return q; };
    q.order = () => q;
    q.range = (de: number, ate: number) => { q.de = de; q.ate = ate; return q; };
    q.limit = (n: number) => { q.de = 0; q.ate = n - 1; return q; }; q.gt = (_c: string, v: string) => { q.ultimo = v; return q; };
    q.then = (ok: any, ko?: any) => {
      sb.chamadas.push({ alvo, filtros: q.filtros, ...extra });
      const erro = erroDe();
      if (erro) return Promise.resolve({ data: null, error: erro }).then(ok, ko);
      const filtrados = linhasDe().filter(l => casa(l, q.filtros));
      const de = q.de ?? 0; const ate = Math.min(q.ate ?? 999, de + 999);
      return Promise.resolve({ data: [...filtrados].filter((r: any) => q.ultimo === undefined || String(r.id) > String(q.ultimo)).sort((x: any, y: any) => String(x.id) < String(y.id) ? -1 : String(x.id) > String(y.id) ? 1 : 0).slice(de, ate + 1), error: null }).then(ok, ko);
    };
    return q;
  };
  return { supabase: {
    from: (tabela: string) => montar(tabela, () => sb.tabelas[tabela] ?? [], () => null),
    rpc: (nome: string, args: any) => montar('rpc', () => sb.rpcRows, () => sb.rpcErro, { rpc: nome, args }),
  } };
});

import { carregarDinheiroCompletoSisgp, carregarDinheiroSisgp, carregarMovimentosSisgp } from '@/lib/sisgp-gravacao';

beforeEach(() => { sb.tabelas = {}; sb.rpcRows = []; sb.rpcErro = null; sb.chamadas = []; });

const sisgp = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `sisgp-ra-${i}`, updated_at: 'v1', dados: { empresaNome: 'RA', item: `4288 - X - ${i}`, status: 'pendente', sisgp: { numeroTitulo: String(i) } } }));
const historicoRpc = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `PLAN-${i}`, updated_at: 'v1', empresa_nome: 'RA', item: `4288 - FORN - ${i}`, plano_contas: 'Energia', banco: 'NOVO REP. / 37212-9', competencia: '2026-10', data_vencimento: '2026-10-10', data_pagamento: '2026-10-12', valor: '123.45', filial: 'Filial - Açailândia', status: 'pago', situacao_pagamento: '' }));

describe('histórico pela função do banco (filtro no servidor, paginado)', () => {
  it('lê a programação SISGP e o histórico dos códigos desta planilha, sem corte de 1.000 linhas', async () => {
    sb.tabelas.movimentos = sisgp(5);
    sb.rpcRows = historicoRpc(2500);
    const movs = await carregarMovimentosSisgp(['4288', '3300']);
    expect(movs).toHaveLength(2505);
    expect(movs.find(m => m.id === 'PLAN-2499')).toMatchObject({ planoContas: 'Energia', valor: 123.45, empresaNome: 'RA', dataPagamento: '2026-10-12', banco: 'NOVO REP. / 37212-9' });
    const rpc = sb.chamadas.filter(c => c.rpc);
    expect(rpc).toHaveLength(3);
    expect(rpc[0]!.args).toEqual({ p_codigos: ['4288', '3300'], p_competencia: expect.stringMatching(/^\d{4}-\d{2}$/), p_data: expect.stringMatching(/^\d{4}-\d{2}-01$/) });
    // A programação SISGP vem só dos ids sisgp-%.
    expect(sb.chamadas.find(c => c.alvo === 'movimentos')!.filtros).toEqual(expect.arrayContaining([['like', 'id', 'sisgp-%']]));
  });

  it('sem a função no banco: mesma janela por consulta direta, filtrada pelos códigos (mesmo resultado)', async () => {
    sb.tabelas.movimentos = [
      ...sisgp(2),
      { id: 'PLAN-A', updated_at: 'v1', dados: { empresaNome: 'RA', item: '4288 - FORN - 1', planoContas: 'Energia', competencia: '2026-10', valor: 10 } },
      { id: 'PLAN-B', updated_at: 'v1', dados: { empresaNome: 'RA', item: '9999 - OUTRO - 2', planoContas: 'Aluguel', competencia: '2026-10', valor: 20 } },
    ];
    sb.rpcErro = { code: 'PGRST202', message: 'Could not find the function public.sisgp_lancamentos_do_historico' };
    const movs = await carregarMovimentosSisgp(['4288']);
    const ids = movs.map(m => m.id).sort();
    expect(ids).toEqual(['PLAN-A', 'sisgp-ra-0', 'sisgp-ra-1']);
    expect(sb.chamadas.some(c => c.alvo === 'movimentos' && c.filtros.some((f: any[]) => f[0] === 'gte' && f[1] === 'dados->>competencia'))).toBe(true);
  });

  it('erro de verdade (não é função ausente) não é engolido', async () => {
    sb.rpcErro = { code: '42501', message: 'permission denied' };
    await expect(carregarMovimentosSisgp(['4288'])).rejects.toThrow(/lançamentos para a programação SISGP/);
  });

  it('sem códigos na planilha: não consulta o histórico', async () => {
    sb.tabelas.movimentos = sisgp(3);
    const movs = await carregarMovimentosSisgp([]);
    expect(movs).toHaveLength(3);
    expect(sb.chamadas.some(c => c.rpc)).toBe(false);
  });
});

describe('Dinheiro do período: filtro no servidor e campos reduzidos', () => {
  it('filtra banco, empresas e data (±1 dia), usa campos reduzidos e pagina até o fim', async () => {
    sb.tabelas.movimentos = Array.from({ length: 2300 }, (_, i) => { const dados = { banco: 'Dinheiro', valor: 10 + i, dataPagamento: '2026-11-10', empresaNome: 'RA', classificacao: i === 0 ? 'RECEITAS' : 'DESPESAS TRIBUTÁRIAS' }; return { id: `PLAN-${i}`, updated_at: 'v1', dados, ...dados }; });
    const lidos = await carregarDinheiroSisgp('2026-11-10', '2026-11-15', ['RA', 'LA']);
    expect(lidos).toHaveLength(2299); // a receita sai
    const filtros = sb.chamadas.filter(c => c.alvo === 'movimentos')[0]!.filtros;
    expect(filtros).toEqual(expect.arrayContaining([
      ['eq', 'dados->>banco', 'Dinheiro'], ['gte', 'dados->>dataPagamento', '2026-11-09'], ['lte', 'dados->>dataPagamento', '2026-11-16~'], ['in', 'dados->>empresaNome', ['RA', 'LA']],
    ]));
    const campos = sb.chamadas.filter(c => c.alvo === 'movimentos')[0]!.filtros.find((f: any[]) => f[0] === 'select')![1] as string;
    expect(campos).toContain('valor:dados->>valor');
    expect(campos).toContain('item:dados->>item');
    expect(campos).not.toContain('sisgp');
  });
});

describe('Dinheiro completo para a gravação: busca por ids em lotes de 200', () => {
  it('traz o lançamento inteiro (dados) de todos os ids do período, em lotes de até 200', async () => {
    sb.tabelas.movimentos = Array.from({ length: 450 }, (_, i) => ({
      id: `sisgp-ra-${String(i).padStart(4, '0')}`, updated_at: 'v1',
      dados: { banco: 'Dinheiro', valor: 10 + i, dataPagamento: '2026-11-10', empresaNome: 'RA', classificacao: 'DESPESAS', filial: 'Filial - Castanhal', competencia: '2026-11', origem: 'sisgp', formaPagamento: 'Dinheiro' },
    }));
    const completos = await carregarDinheiroCompletoSisgp('2026-11-10', '2026-11-15', ['RA']);
    expect(completos).toHaveLength(450);
    // Todos com dados completos (não a linha resumida da prévia).
    expect(completos.every(r => r.dados && r.dados.filial === 'Filial - Castanhal' && r.dados.competencia === '2026-11')).toBe(true);
    expect(new Set(completos.map(r => r.id)).size).toBe(450);
    // Lotes por id: 450 ids viram 3 buscas (200, 200 e 50), e cada uma pede só os ids do lote.
    const porIds = sb.chamadas.filter(c => c.alvo === 'movimentos' && c.filtros.some((f: any[]) => f[0] === 'in' && f[1] === 'id'));
    const tamanhos = porIds.map(c => (c.filtros.find((f: any[]) => f[0] === 'in' && f[1] === 'id')![2] as string[]).length);
    expect(tamanhos).toEqual([200, 200, 50]);
    // Pede os campos completos (dados), não a leitura enxuta.
    expect(porIds.every(c => c.filtros.some((f: any[]) => f[0] === 'select' && String(f[1]).includes('dados') && !String(f[1]).includes('valor:dados->>valor')))).toBe(true);
  });

  it('sem linhas no período não faz busca por ids', async () => {
    sb.tabelas.movimentos = [];
    const r = await carregarDinheiroCompletoSisgp('2026-11-10', '2026-11-15', ['RA']);
    expect(r).toEqual([]);
    expect(sb.chamadas.some(c => c.filtros.some((f: any[]) => f[0] === 'in' && f[1] === 'id'))).toBe(false);
  });
});
