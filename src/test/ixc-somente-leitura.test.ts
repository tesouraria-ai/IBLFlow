import { describe, expect, it } from 'vitest';
import { assertMetodoPermitido, listar, metodoDaRota, ROTA_SOMENTE_LEITURA, type Buscar } from '@/lib/ixc';
import { recebimentosPorTipo, campoDataDaBaixa, dataDaBaixa, baixaEmContaCaixa } from '@/lib/ixc-sincronizacao';

const CHAMADAS: { url: string; method: string; headers: Record<string, string>; body?: string }[] = [];
const buscarFalso: Buscar = async (url, init) => {
  CHAMADAS.push({ url, method: init.method, headers: init.headers, body: init.body });
  return { ok: true, status: 200, text: async () => JSON.stringify({ total: '0', registros: [] }) } as any;
};
const BASE = 'https://ixc.exemplo.invalid/webservice/v1';
const AUT = 'Basic dGVzdGU6ZmljdGljaW8=';

describe('IXC · rota fn_areceber_baixas: só a listagem (POST com corpo JSON); DELETE e os demais métodos são bloqueados', () => {
  it('toda listagem é POST; a rota de baixas não é exceção (mesma chamada do fn_apagar)', () => {
    expect(ROTA_SOMENTE_LEITURA).toBe('fn_areceber_baixas');
    expect(metodoDaRota('fn_areceber_baixas')).toBe('POST');
    expect(metodoDaRota('fn_apagar')).toBe('POST');
  });

  it('bloqueia, em código, DELETE, PUT, PATCH e GET (inclusive na rota de baixas, que faz estorno com DELETE)', () => {
    for (const metodo of ['DELETE', 'PUT', 'PATCH', 'GET']) {
      expect(() => assertMetodoPermitido('fn_areceber_baixas', metodo), metodo).toThrow(/não é permitido/);
      expect(() => assertMetodoPermitido('fn_apagar', metodo), metodo).toThrow(/não é permitido/);
    }
    expect(() => assertMetodoPermitido('fn_areceber_baixas', 'POST')).not.toThrow();
    expect(() => assertMetodoPermitido('fn_areceber_baixas', 'POST', 'excluir')).toThrow(/só a listagem/);
  });

  it('listar na rota de baixas: URL sem "?", parâmetros no corpo JSON, cabeçalho ixcsoft: listar e Basic Auth', async () => {
    CHAMADAS.length = 0;
    await listar(buscarFalso, BASE, AUT, 'fn_areceber_baixas', { qtype: 'fn_movim_finan.tipo_recebimento', query: 'D', oper: '=', page: 1, rp: 100, sortname: 'fn_movim_finan.id', sortorder: 'desc' });
    expect(CHAMADAS).toHaveLength(1);
    const c = CHAMADAS[0]!;
    expect(c.url).toBe(`${BASE}/fn_areceber_baixas`);
    expect(c.url.includes('?')).toBe(false);
    expect(c.method).toBe('POST');
    expect(c.headers).toMatchObject({ ixcsoft: 'listar', Authorization: AUT, 'Content-Type': 'application/json' });
    expect(JSON.parse(c.body!)).toEqual({ qtype: 'fn_movim_finan.tipo_recebimento', query: 'D', oper: '=', page: '1', rp: '100', sortname: 'fn_movim_finan.id', sortorder: 'desc' });
  });

  it('as demais rotas (fn_apagar) seguem exatamente igual: POST, corpo JSON, sem query string', async () => {
    CHAMADAS.length = 0;
    await listar(buscarFalso, BASE, AUT, 'fn_apagar', { qtype: 'fn_apagar.status', query: 'A', oper: '=' });
    expect(CHAMADAS[0]!.method).toBe('POST');
    expect(CHAMADAS[0]!.url).toBe(`${BASE}/fn_apagar`);
    expect(JSON.parse(CHAMADAS[0]!.body!)).toMatchObject({ qtype: 'fn_apagar.status', query: 'A' });
  });
});

describe('IXC · recebimentos: caixa pela conta, totais, campo de data e estornos (só simulação)', () => {
  const CONTAS = new Map([['5', { nome: 'CAIXA LOJA', tipo: 'C' }], ['9', { nome: 'BB 9999', tipo: 'B' }]]);
  const b = (id: string, p: Record<string, string> = {}) => ({ id, data: '2026-11-05', valor_total_recebido: '30.00', tipo_recebimento: 'D', conta_: '5', ...p });

  it('em dinheiro = conta do tipo caixa (C) no cadastro; por conta com quantidade e valor', () => {
    const r = recebimentosPorTipo([b('1'), b('2', { valor_total_recebido: '45,50' }), b('3', { conta_: '9' }), b('4', { data: '2026-10-30' })], 0, CONTAS);
    // só caixa entra nos totais e nas tabelas; a conta 9 (banco) e a baixa de outro dia ficam fora (a de outro dia nem entra)
    expect(r).toMatchObject({ lidos: 2, totalBaixas: 2, valorTotal: 75.5, emContaCaixa: 2, emDinheiro: 2, recebimentosUnicos: 2 });
    expect(r.porConta).toEqual([
      { contaIxc: '5', nome: 'CAIXA LOJA', tipo: 'C', caixa: true, quantidade: 2, valor: 75.5 },
    ]);
    expect(r.foraDeCaixa).toMatchObject({ linhas: 1, valor: 30 });
  });

  it('baixa com o tipo de recebimento "D" mas conta de banco NÃO é dinheiro (vale a conta)', () => {
    expect(baixaEmContaCaixa(b('1', { conta_: '9' }), CONTAS)).toBe(false);
    expect(baixaEmContaCaixa(b('1'), CONTAS)).toBe(true);
    expect(baixaEmContaCaixa(b('1', { conta_: '' }), CONTAS)).toBe(false);
  });

  it('campo de data: o primeiro candidato preenchido; sem campo reconhecido, nulo', () => {
    expect(dataDaBaixa({ data_baixa: '2026-11-07' })).toBe('2026-11-07');
    expect(dataDaBaixa({ data: '07/11/2026' })).toBe('2026-11-07');
    expect(campoDataDaBaixa([{ id: 'x', valor: '1' }])).toBeNull();
    expect(campoDataDaBaixa([{ data_recebimento: '2026-11-08' }])).toBe('data_recebimento');
    expect(recebimentosPorTipo([{ data_recebimento: '2026-11-08' }], 0, CONTAS).campoData).toBe('data_recebimento');
  });

  it('estornos: lista só os campos que podem indicar estorno, com a contagem dos valores (nada é gravado)', () => {
    const r = recebimentosPorTipo([
      b('1', { estornado: 'N', status: 'R' }), b('2', { estornado: 'S', status: 'R' }), b('3', { estornado: 'S', status: 'C', data_estorno: '2026-11-06' }),
    ], 0, CONTAS);
    expect(r.estornos.map(e => e.campo)).toEqual(['estornado', 'status', 'data_estorno'].sort());
    const estornado = r.estornos.find(e => e.campo === 'estornado')!;
    expect(estornado).toEqual({ campo: 'estornado', comValor: 3, valores: [{ valor: 'S', quantidade: 2 }, { valor: 'N', quantidade: 1 }] });
    expect(r.estornos.find(e => e.campo === 'data_estorno')!.comValor).toBe(1);
    expect(r.estornos.some(e => e.campo === 'valor_total_recebido')).toBe(false); // campo comum: fora
  });
});
