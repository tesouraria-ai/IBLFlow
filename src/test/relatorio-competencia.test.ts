import { describe, it, expect } from 'vitest';
import { passaNoRelatorio, competenciaDoRelatorio, naCompetenciaDoRelatorio, mesesDoIntervalo } from '@/lib/relatorio-ordem';
import { csvRelatorio } from '@/lib/relatorio-csv';
import { buscarMovimentosDeCompetencia } from '@/lib/relatorio-competencia';

const base = { classificacao: 'DESPESAS', planoContas: 'Energia', item: 'CONTA', valor: -100, banco: 'Bradesco 123', formaPagamento: 'Transferência',
  filial: 'Filial - Açailândia', empresaNome: 'RA', status: 'pago', origem: 'manual' };
/** Filtro com data de pagamento (ou vazia) e competência (ou vazia = Todas). */
const filtro = (dataInicial: string, dataFinal: string, competenciaInicial = '', competenciaFinal = '') => ({
  dataReferencia: 'pagamento' as const, dataInicial, dataFinal, competenciaInicial, competenciaFinal, tipo: 'despesas' as const,
  empresas: [], filial: 'Todas', contaFiltro: 'Todas', classificacoes: [], planos: [], situacao: 'Todos' });
const COMP_NOV = filtro('', '', '2026-11', '2026-11');
const COMP_OUT = filtro('', '', '2026-10', '2026-10');

describe('Relatórios por competência', () => {
  it('pago em 03/11 com competência 2026-10 aparece em competência 10/2026 e não em 11/2026', () => {
    const pagoEmNov = { ...base, id: 'a', competencia: '2026-10', dataVencimento: '2026-10-28', dataPagamento: '2026-11-03', dataLancamento: '2026-10-28' };
    expect(passaNoRelatorio(pagoEmNov as any, COMP_OUT)).toBe(true);
    expect(passaNoRelatorio(pagoEmNov as any, COMP_NOV)).toBe(false);
  });

  it('competência sozinha (datas vazias) traz pagos em outros meses', () => {
    const pagoEmNov = { ...base, id: 'a', competencia: '2026-10', dataVencimento: '2026-10-28', dataPagamento: '2026-11-03' };
    expect(passaNoRelatorio(pagoEmNov as any, filtro('', '', '2026-10', '2026-10'))).toBe(true);
  });

  it('competência e pagamento combinam (E): 10/2026 + pagamento 01–05/11 traz só os de outubro pagos nesses dias', () => {
    const f = filtro('2026-11-01', '2026-11-05', '2026-10', '2026-10');
    const outPagoNosDias = { ...base, id: 'a', competencia: '2026-10', dataVencimento: '2026-10-28', dataPagamento: '2026-11-03' };
    const novPagoNosDias = { ...base, id: 'b', competencia: '2026-11', dataVencimento: '2026-11-02', dataPagamento: '2026-11-03' };
    const outPagoDepois = { ...base, id: 'c', competencia: '2026-10', dataVencimento: '2026-10-28', dataPagamento: '2026-11-20' };
    expect(passaNoRelatorio(outPagoNosDias as any, f)).toBe(true);
    expect(passaNoRelatorio(novPagoNosDias as any, f)).toBe(false);
    expect(passaNoRelatorio(outPagoDepois as any, f)).toBe(false);
  });

  it('sem competência preenchida, usa o mês do vencimento (não o do pagamento)', () => {
    const semComp = { ...base, id: 'b', dataVencimento: '2026-11-20', dataPagamento: '2026-10-30' };
    expect(competenciaDoRelatorio(semComp as any)).toBe('2026-11');
    expect(passaNoRelatorio(semComp as any, COMP_NOV)).toBe(true);
    expect(passaNoRelatorio(semComp as any, COMP_OUT)).toBe(false);
  });

  it('intervalo de competências: inicial e final no mês, inclusive; vazio = Todas', () => {
    const m = { ...base, competencia: '2026-10', dataVencimento: '2026-10-05' };
    expect(naCompetenciaDoRelatorio(m as any, '2026-09', '2026-10')).toBe(true);
    expect(naCompetenciaDoRelatorio(m as any, '2026-11', '2026-12')).toBe(false);
    expect(naCompetenciaDoRelatorio(m as any, '', '')).toBe(true);
  });

  it('meses a buscar: intervalo inclusive; um lado vazio usa 12 meses; sem nada, nenhum', () => {
    expect(mesesDoIntervalo('2026-10-01', '2026-11-30')).toEqual(['2026-10', '2026-11']);
    expect(mesesDoIntervalo('', '2026-11')).toHaveLength(12);
    expect(mesesDoIntervalo('', '2026-11')[0]).toBe('2025-12');
    expect(mesesDoIntervalo('', '')).toEqual([]);
  });

  it('em competência, linha-espelho do extrato e valor zero ficam fora (como na exportação)', () => {
    const espelho = { ...base, id: 'e', competencia: '2026-10', origem: 'extrato', vinculadoA: 'x' };
    const zero = { ...base, id: 'z', competencia: '2026-10', valor: 0 };
    expect(passaNoRelatorio(espelho as any, COMP_OUT)).toBe(false);
    expect(passaNoRelatorio(zero as any, COMP_OUT)).toBe(false);
  });

  it('CSV traz a coluna Competência (mm/aaaa) logo após Data', () => {
    const m = { ...base, id: 'c', competencia: '2026-10', dataVencimento: '2026-10-28', dataPagamento: '2026-11-03', dataLancamento: '2026-10-28' };
    const linhas = csvRelatorio([m], true).replace(/^﻿/, '').split('\n');
    expect(linhas[0]!.split(';').slice(0, 3)).toEqual(['Data', 'Competência', 'Vencimento']);
    expect(linhas[1]!.split(';')[1]).toBe('"10/2026"');
  });
});

describe('busca de competência no banco', () => {
  /** Banco simulado: filtros de json (eq, is, gte, lt) com paginação. */
  function banco(rows: { id: string; dados: Record<string, unknown> }[]) {
    const from = () => {
      const fs: ((r: any) => boolean)[] = [];
      let de = 0; let ate = Infinity;
      const q: any = {};
      const campo = (r: any, path: string) => r.dados[path.replace('dados->>', '')];
      q.select = () => q; q.order = () => q;
      q.eq = (c: string, v: unknown) => { fs.push(r => String(campo(r, c) ?? '') === String(v)); return q; };
      q.is = (c: string, v: null) => { fs.push(r => campo(r, c) == null); return q; };
      q.gte = (c: string, v: string) => { fs.push(r => String(campo(r, c) ?? '') >= v); return q; };
      q.lt = (c: string, v: string) => { fs.push(r => String(campo(r, c) ?? '') < v); return q; };
      q.range = (a: number, b: number) => { de = a; ate = b; return q; };
      q.limit = (n: number) => { de = 0; ate = n - 1; return q; }; q.gt = (_c: string, v: string) => { q.ultimo = v; return q; };
      q.then = (ok: any, ko: any) => {
        const casam = rows.filter(r => fs.every(f => f(r))).filter((r: any) => q.ultimo === undefined || String(r.id) > String(q.ultimo)).sort((x: any, y: any) => String(x.id) < String(y.id) ? -1 : String(x.id) > String(y.id) ? 1 : 0);
        return Promise.resolve({ data: casam.slice(de, ate + 1), error: null }).then(ok, ko);
      };
      return q;
    };
    return { from };
  }
  const linhas = [
    { id: '1', dados: { competencia: '2026-10', dataVencimento: '2026-10-28', dataPagamento: '2026-11-03', valor: 10 } }, // competência out, pago nov
    { id: '2', dados: { dataVencimento: '2026-11-20', dataPagamento: '2026-10-30', valor: 20 } }, // sem competência → nov
    { id: '3', dados: { competencia: '', dataVencimento: '2026-11-02', valor: 30 } }, // competência vazia → nov
    { id: '4', dados: { competencia: '2026-11', dataVencimento: '2026-11-02', valor: 40 } },
  ];

  it('competência 10/2026 traz o pago em 03/11 (competência out) e não o de novembro', async () => {
    const out = await buscarMovimentosDeCompetencia('2026-10', banco(linhas) as any);
    expect(out.map(m => m.id)).toEqual(['1']);
  });

  it('competência 11/2026 traz as sem competência com vencimento em novembro, e não a de outubro', async () => {
    const nov = await buscarMovimentosDeCompetencia('2026-11', banco(linhas) as any);
    expect(nov.map(m => m.id).sort()).toEqual(['2', '3', '4']);
  });

  it('pagina além de 1000 linhas (nenhuma some)', async () => {
    const muitas = Array.from({ length: 1005 }, (_, i) => ({ id: `m${i}`, dados: { competencia: '2026-10', dataVencimento: '2026-10-05', valor: 1 } }));
    const out = await buscarMovimentosDeCompetencia('2026-10', banco(muitas) as any);
    expect(out).toHaveLength(1005);
  });
});
