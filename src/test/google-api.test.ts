import { describe, it, expect } from 'vitest';
import { colunaLetra, criarClienteGoogle, ErroGoogleApi, TAMANHO_BLOCO_LINHAS } from '@/lib/google-api';

type Chamada = { metodo: string; url: string; body?: string };
function fetchFalso(respostas: (c: Chamada) => { status?: number; json?: unknown } | undefined) {
  const chamadas: Chamada[] = [];
  const fn = (async (url: string, init: RequestInit = {}) => {
    const c: Chamada = { metodo: init.method ?? 'GET', url: String(url), body: init.body ? String(init.body) : undefined };
    chamadas.push(c);
    const r = respostas(c) ?? {};
    return new Response(r.json === undefined ? '{}' : JSON.stringify(r.json), { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
  return { fn, chamadas };
}

describe('colunas', () => {
  it('letras de coluna (A, Z, AA, AZ)', () => {
    expect([colunaLetra(1), colunaLetra(14), colunaLetra(26), colunaLetra(27), colunaLetra(52)]).toEqual(['A', 'N', 'Z', 'AA', 'AZ']);
  });
});

/** Resposta padrão: a leitura das linhas devolve `linhas` valores; a das abas, o id numérico. */
const padrao = (linhas: number) => (c: Chamada) => {
  if (c.url.includes('fields=sheets.properties(sheetId,title)')) return { json: { sheets: [{ properties: { sheetId: 7, title: 'ANALITICO' } }, { properties: { sheetId: 9, title: 'Em aberto' } }] } };
  if (c.metodo === 'GET') return { json: { values: Array.from({ length: linhas }, () => ['x']) } };
  return {};
};

describe('gravação do bloco', () => {
  it('limpa o intervalo que existia antes de gravar (uma chamada), grava em USER_ENTERED a partir de A1 e formata no fim', async () => {
    const { fn, chamadas } = fetchFalso(padrao(8));
    const g = criarClienteGoogle('tok', fn);
    await g.escreverAba('PLAN', 'ANALITICO', [['A', 'B'], ['1', '2'], ['3', '4']], 2);
    const clear = chamadas.findIndex(c => c.url.endsWith(':clear'));
    const put = chamadas.findIndex(c => c.metodo === 'PUT');
    const formata = chamadas.findIndex(c => c.url.endsWith(':batchUpdate'));
    expect(clear).toBeGreaterThan(-1);
    expect(clear).toBeLessThan(put);
    expect(put).toBeLessThan(formata);
    expect(decodeURIComponent(chamadas[clear]!.url)).toContain("'ANALITICO'!A1:B8");
    expect(chamadas[put]!.url).toContain('valueInputOption=USER_ENTERED');
    expect(decodeURIComponent(chamadas[put]!.url)).toContain("'ANALITICO'!A1:B3");
  });

  it('lote de 1.200 linhas: PUTs de 500 em 500 (500, 500, 200), faixas contínuas e nenhuma linha perdida', async () => {
    const { fn, chamadas } = fetchFalso(padrao(0));
    const g = criarClienteGoogle('tok', fn);
    const linhas = Array.from({ length: 1200 }, (_, i) => [String(i)]);
    await g.escreverAba('PLAN', 'Em aberto', linhas, 1);
    expect(TAMANHO_BLOCO_LINHAS).toBe(500);
    const puts = chamadas.filter(c => c.metodo === 'PUT').map(c => ({ url: decodeURIComponent(c.url), corpo: JSON.parse(c.body!) }));
    expect(puts.map(x => x.corpo.values.length)).toEqual([500, 500, 200]);
    expect(puts[0]!.url).toContain("'Em aberto'!A1:A500");
    expect(puts[1]!.url).toContain("'Em aberto'!A501:A1000");
    expect(puts[2]!.url).toContain("'Em aberto'!A1001:A1200");
    expect(puts.flatMap(x => x.corpo.values.map((v: string[]) => v[0]))).toEqual(linhas.map(l => l[0]));
  });

  it('formatação: uma única atualização no fim, com o cabeçalho em negrito e fixo, só nas colunas da aba', async () => {
    const { fn, chamadas } = fetchFalso(padrao(0));
    const g = criarClienteGoogle('tok', fn);
    await g.escreverAba('PLAN', 'ANALITICO', [['A', 'B'], ['1', '2']], 2);
    const formatos = chamadas.filter(c => c.url.endsWith(':batchUpdate'));
    expect(formatos).toHaveLength(1);
    const corpo = JSON.parse(formatos[0]!.body!);
    expect(corpo.requests).toEqual([
      expect.objectContaining({ updateSheetProperties: expect.objectContaining({ properties: { sheetId: 7, gridProperties: { frozenRowCount: 1 } } }) }),
      expect.objectContaining({ repeatCell: expect.objectContaining({ range: { sheetId: 7, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 2 } }) }),
    ]);
  });

  it('se uma gravação falha, não formata a aba e o erro vem com a operação e o HTTP', async () => {
    const { fn, chamadas } = fetchFalso(c => (c.metodo === 'PUT' ? { status: 500 } : padrao(0)(c)));
    const g = criarClienteGoogle('tok', fn);
    await expect(g.escreverAba('PLAN', 'RETIRADAS', [['a']], 1)).rejects.toThrow('Google Sheets (gravar bloco) respondeu HTTP 500.');
    expect(chamadas.some(c => c.url.endsWith(':batchUpdate'))).toBe(false);
  });

  it('erro da API: mensagem com a operação e o HTTP, sem o corpo da resposta', async () => {
    const { fn } = fetchFalso(() => ({ status: 403, json: { error: { message: 'conta-sensivel@x.com sem permissão' } } }));
    const g = criarClienteGoogle('tok', fn);
    const e = await g.abas('PLAN').then(() => null, (x: unknown) => x as ErroGoogleApi);
    expect(e).toBeInstanceOf(ErroGoogleApi);
    expect(e!.message).toBe('Google Sheets (abas) respondeu HTTP 403.');
    expect(e!.message).not.toContain('sensivel');
  });
});

describe('planilha pelo nome', () => {
  it('acha a planilha pelo nome exato (não lixeira); nenhuma → null; duas → erro (não escolhe sozinho)', async () => {
    const um = fetchFalso(() => ({ json: { files: [{ id: 'ID1', name: 'X' }] } }));
    expect(await criarClienteGoogle('t', um.fn).acharPlanilha("ORÇAMENTO NOVEMBRO 2026 - ANALITICO (APP)")).toBe('ID1');
    expect(decodeURIComponent(um.chamadas[0]!.url)).toContain("trashed = false");
    const nenhum = fetchFalso(() => ({ json: { files: [] } }));
    expect(await criarClienteGoogle('t', nenhum.fn).acharPlanilha('X')).toBeNull();
    const dois = fetchFalso(() => ({ json: { files: [{ id: 'A' }, { id: 'B' }] } }));
    await expect(criarClienteGoogle('t', dois.fn).acharPlanilha('X')).rejects.toThrow('Há 2 planilhas com este nome');
  });
  it('aspas no nome são escapadas na consulta', async () => {
    const f = fetchFalso(() => ({ json: { files: [] } }));
    await criarClienteGoogle('t', f.fn).acharPlanilha("O'Brien");
    expect(decodeURIComponent(f.chamadas[0]!.url)).toContain("O\\'Brien");
  });
});
