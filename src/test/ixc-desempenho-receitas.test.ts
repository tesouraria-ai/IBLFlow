import { describe, it, expect } from 'vitest';
import { lerRecebimentos } from '@/lib/ixc-sincronizacao.functions';
import { inicioLeituraReceitas } from '@/lib/ixc-sincronizacao';
import type { Leitura } from '@/lib/ixc-sincronizacao';

type Row = Record<string, string>;
const CRED = { base: 'https://ixc.teste/webservice/v1', autorizacao: 'Basic XXXX' };
const MASC = { host: 'ixc.teste', segredos: ['XXXX'] };
const falha = async (e: unknown) => ({ resultado: 'erro' as const, erro: e instanceof Error ? e.message : String(e) });
/** Linha como o IXC devolve (fn_movim_finan): tipo D, histórico, conta, crédito e data em AAAA-MM-DD. */
const linha = (i: number, data: string, p: Partial<Row> = {}): Row => ({ id: String(i), documento: `DOC${i}`, data, tipo_recebimento: 'D', conta_: '5', filial_id: '1', historico: `Rec. venda ${i}`, id_receber: String(i), id_pagar: '0', credito: '10.00', debito: '0.00', ...p });

/** Fake do IXC. Listagem por CHAVE (qtype ...id, oper '>', query = último id): ids depois da chave, em ordem crescente,
 *  rp por vez. Listagem por página (page/rp): como a rota faz para a primeira página e para a conferência do total.
 *  `aoChamar(n)` roda antes da n-ésima chamada (para simular registros novos entrando no IXC durante a leitura).
 *  Conta as chamadas em voo: a leitura por chave tem de ser uma de cada vez. */
function fakeIxc(lista: Row[], opts: { rpMax?: number; ignoraLike?: boolean; ignoraConta?: boolean; aoChamar?: (n: number) => void; totalExtra?: number } = {}) {
  const chamadas: { page: number; rp: number; chave?: string; grid: { TB: string; OP: string; P: string }[] }[] = [];
  let emVoo = 0; let maxVoo = 0; let n = 0;
  const buscar = (async (url: string, init: { body?: string }) => {
    const corpo = JSON.parse(init.body ?? '{}');
    const grid: { TB: string; OP: string; P: string }[] = typeof corpo.grid_param === 'string' ? JSON.parse(corpo.grid_param) : (corpo.grid_param ?? []);
    const page = Number(corpo.page); const rp = Number(corpo.rp);
    const porChave = corpo.oper === '>' && String(corpo.qtype).endsWith('.id');
    chamadas.push({ page, rp, grid, chave: porChave ? String(corpo.query) : undefined });
    n++;
    opts.aoChamar?.(n);
    emVoo++; maxVoo = Math.max(maxVoo, emVoo);
    try {
      await Promise.resolve();
      if (opts.rpMax && rp > opts.rpMax) return { ok: false, status: 504, text: async () => 'tempo esgotado' } as any;
      let rows = [...lista];
      for (const g of grid) {
        if (g.TB.endsWith('.data') && g.OP === '>=') { const [d, m, a] = g.P.split('/'); rows = rows.filter(r => r.data >= `${a}-${m}-${d}`); }
        if (g.TB.endsWith('.historico') && g.OP === 'L' && !opts.ignoraLike) rows = rows.filter(r => r.historico.includes(g.P));
        if (g.TB.endsWith('.conta_') && g.OP === '=' && !opts.ignoraConta) rows = rows.filter(r => r.conta_ === g.P);
      }
      const total = rows.length + (opts.totalExtra ?? 0);
      if (porChave) {
        const depois = rows.filter(r => String(corpo.query) === '0' || Number(r.id) > Number(corpo.query)).sort((a, b) => Number(a.id) - Number(b.id)).slice(0, rp);
        return { ok: true, status: 200, text: async () => JSON.stringify({ total: String(total), registros: depois }) } as any;
      }
      rows.sort((a, b) => Number(b.id) - Number(a.id));
      return { ok: true, status: 200, text: async () => JSON.stringify({ total: String(total), registros: rows.slice((page - 1) * rp, page * rp) }) } as any;
    } finally { emVoo--; }
  }) as any;
  return { buscar, chamadas, maxVoo: () => maxVoo };
}
const ler = (buscar: any, opcoes: { corte: string; contasCaixa: string[] }) => {
  const leituras: Leitura[] = [];
  return lerRecebimentos(buscar, CRED, MASC, falha, leituras, opcoes).then(r => ({ r, leituras }));
};
const principal = (leituras: Leitura[]) => leituras.find(l => l.recurso === 'fn_areceber_baixas' && l.papel === 'principal')!;
const CORTE = '2026-11-01';

describe('leitura de recebimentos por chave (fn_areceber_baixas)', () => {
  const muitas = Array.from({ length: 400 }, (_, i) => linha(1000 + i, `2026-11-${String(1 + (i % 25)).padStart(2, '0')}`));

  it('página de 200 quando o IXC aceita; com tempo esgotado na primeira chamada, cai para 50 e a leitura inteira fica em 50', async () => {
    const ok = fakeIxc(muitas);
    const a = await ler(ok.buscar, { corte: CORTE, contasCaixa: [] });
    expect(ok.chamadas.filter(c => c.chave !== undefined).every(c => c.rp === 200)).toBe(true);
    const lento = fakeIxc(muitas, { rpMax: 50 });
    const b = await ler(lento.buscar, { corte: CORTE, contasCaixa: [] });
    const porChave = lento.chamadas.filter(c => c.chave !== undefined);
    expect(porChave.length).toBeGreaterThan(0);
    expect(porChave.every(c => c.rp === 50)).toBe(true);
    expect(b.r!.registros.map(x => x.id)).toEqual(a.r!.registros.map(x => x.id)); // mesmo resultado
    expect(principal(b.leituras).formato).toMatch(/50 por página/);
  });

  it('uma página depois da outra, pela chave (último id lido), sem paralelo: nenhuma página pedida duas vezes', async () => {
    const f = fakeIxc(muitas);
    const { r } = await ler(f.buscar, { corte: CORTE, contasCaixa: [] });
    expect(f.maxVoo()).toBe(1); // uma de cada vez
    const chaves = f.chamadas.filter(c => c.chave !== undefined).map(c => c.chave);
    expect(chaves).toEqual(['0', '1199', '1399']); // começa em 0; 200 ids por página (1000..1199), depois 1200..1399; a última vem vazia
    expect(new Set(r!.registros.map(x => x.id)).size).toBe(r!.registros.length);
    expect(r!.registros.map(x => x.id)).toEqual(muitas.map(x => x.id).sort((a, b) => Number(a) - Number(b)));
    expect(r!.completo).toBe(true);
  });

  it('registros novos entrando no IXC durante a leitura: nada pulado, nada repetido, e os novos entram', async () => {
    const novos = Array.from({ length: 50 }, (_, i) => linha(2000 + i, '2026-11-20'));
    const f = fakeIxc(muitas, { aoChamar: k => { if (k === 3) muitas.push(...novos.splice(0, novos.length)); } });
    const { r, leituras } = await ler(f.buscar, { corte: CORTE, contasCaixa: [] });
    const ids = r!.registros.map(x => x.id);
    expect(new Set(ids).size).toBe(ids.length);                       // nenhuma repetida
    expect(ids.length).toBe(450);                                      // as 400 originais + as 50 que entraram
    expect(ids).toEqual(expect.arrayContaining(muitas.map(x => x.id))); // nenhuma original pulada
    expect(principal(leituras).completo).toBe(true);                   // a conferência do total bate
    muitas.splice(400); // desfaz os novos para os outros testes
  });

  it('conferência do total: se o IXC informa mais do que foi lido, a leitura fica incompleta e avisa', async () => {
    const f = fakeIxc(muitas, { totalExtra: 5 });
    const { r, leituras } = await ler(f.buscar, { corte: CORTE, contasCaixa: [] });
    expect(r!.completo).toBe(false);
    expect(principal(leituras).formato).toMatch(/leitura incompleta/);
    expect(principal(leituras).completo).toBe(false);
  });

  it('progresso em páginas: "página N de M" com N ≤ M (M = páginas do total)', async () => {
    const f = fakeIxc(muitas);
    const { leituras } = await ler(f.buscar, { corte: CORTE, contasCaixa: [] });
    const p = principal(leituras).progresso!;
    expect(p.paginas).toBeLessThanOrEqual(p.de!);
    expect(p.de).toBeGreaterThanOrEqual(2); // 400 registros / 200 por página
  });

  it('sem nenhuma redução aceita (o IXC ignora os dois filtros): segue com o filtro de data e não perde linhas', async () => {
    const mistura = [...muitas.slice(0, 120), ...Array.from({ length: 30 }, (_, i) => linha(5000 + i, '2026-11-03', { historico: `Recebimento ${i}` }))];
    const f = fakeIxc(mistura, { ignoraLike: true, ignoraConta: true });
    // sem a lista de contas caixa, a redução por conta não é tentada (as linhas sem "Rec." também estão na conta 5)
    const { r, leituras } = await ler(f.buscar, { corte: CORTE, contasCaixa: [] });
    expect(principal(leituras).formato).not.toMatch(/histórico|conta caixa/);
    expect(r!.registros).toHaveLength(150); // as 150 linhas do período, sem perder nenhuma
  });

  it('modo mês: corte no 1º dia do mês corrente (dias 1 a 10: mês anterior); completa fica em 01/11/2026', () => {
    expect(inicioLeituraReceitas('mes', '2026-12-15T12:00:00Z')).toBe('2026-12-01');
    expect(inicioLeituraReceitas('mes', '2026-12-05T12:00:00Z')).toBe('2026-11-01');
    expect(inicioLeituraReceitas('mes', '2027-01-05T12:00:00Z')).toBe('2026-12-01');
    expect(inicioLeituraReceitas('completa', '2026-12-15T12:00:00Z')).toBe('2026-11-01');
  });

  it('tempo da leitura de recebimentos aparece na leitura principal', async () => {
    const f = fakeIxc(muitas.slice(0, 10));
    const { leituras } = await ler(f.buscar, { corte: CORTE, contasCaixa: [] });
    expect(typeof principal(leituras).tempoMs).toBe('number');
  });
});
