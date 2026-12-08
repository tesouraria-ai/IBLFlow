import { describe, it, expect, vi, afterEach } from 'vitest';
import { tratarExportacaoAgendada, HEADER_TOKEN_EXPORTACAO } from '@/lib/exportacao-sheets-endpoint';
import { tratarReceitasSisgpAgendada } from '@/lib/receitas-sisgp-endpoint';
import { tokenDaAgendaConfere } from '@/lib/agendamento-token';
import { CONFIG_PADRAO } from '@/lib/exportacao-sheets';

const TOKEN = 'tok-cofre-XYZ-123';
/** Banco mínimo: a configuração (exportação desligada) e uma função rpc simulada. */
function db(rpc: (nome: string, args: any) => Promise<{ data: unknown; error: unknown }>) {
  const from = () => {
    const q: any = {};
    for (const m of ['select', 'eq', 'order', 'limit']) q[m] = () => q;
    q.then = (ok: any, ko: any) => Promise.resolve({ data: [{ dados: { ...CONFIG_PADRAO, ativo: false } }], error: null }).then(ok, ko);
    return q;
  };
  return { from, rpc: vi.fn(rpc) };
}
const req = (token: string | null) => new Request('https://app.exemplo/api/sheets/exportar-agendado', {
  method: 'POST', headers: token === null ? {} : { [HEADER_TOKEN_EXPORTACAO]: token },
});
const fetchNaoChamar = (async () => { throw new Error('não deveria chamar o Google'); }) as unknown as typeof fetch;

afterEach(() => { vi.restoreAllMocks(); });

describe('token dos endpoints agendados: ambiente ou cofre', () => {
  it('com SHEETS_EXPORT_TOKEN no ambiente, usa o ambiente (a função do cofre não é chamada)', async () => {
    const d = db(async () => ({ data: true, error: null }));
    const ok = await tokenDaAgendaConfere(TOKEN, { SHEETS_EXPORT_TOKEN: TOKEN }, d);
    const errado = await tokenDaAgendaConfere('outro', { SHEETS_EXPORT_TOKEN: TOKEN }, d);
    expect(ok).toBe(true);
    expect(errado).toBe(false);
    expect(d.rpc).not.toHaveBeenCalled();
    const r = await tratarExportacaoAgendada(req(TOKEN), { env: { SHEETS_EXPORT_TOKEN: TOKEN }, fetchFn: fetchNaoChamar, db: d });
    expect(await r.json()).toEqual({ status: 'desligada' });
  });

  it('sem o ambiente, a função do cofre decide: true → passa (200 "desligada"); false → 401', async () => {
    const sim = db(async () => ({ data: true, error: null }));
    const r1 = await tratarExportacaoAgendada(req(TOKEN), { env: {}, fetchFn: fetchNaoChamar, db: sim });
    expect(r1.status).toBe(200);
    expect(sim.rpc).toHaveBeenCalledWith('sheets_export_token_confere', { p_token: TOKEN });
    const nao = db(async () => ({ data: false, error: null }));
    const r2 = await tratarExportacaoAgendada(req('errado'), { env: {}, fetchFn: fetchNaoChamar, db: nao });
    expect(r2.status).toBe(401);
    expect(await r2.text()).toBe('Unauthorized'); // sem o motivo
  });

  it('erro da função do cofre → 401 (nunca passa por engano)', async () => {
    const erro = db(async () => ({ data: null, error: { message: 'permission denied' } }));
    expect(await tokenDaAgendaConfere(TOKEN, {}, erro)).toBe(false);
    const lanca = db(async () => { throw new Error('rede caiu'); });
    expect(await tokenDaAgendaConfere(TOKEN, {}, lanca)).toBe(false);
    const r = await tratarReceitasSisgpAgendada(req(TOKEN), { env: {}, fetchFn: fetchNaoChamar, db: erro });
    expect(r.status).toBe(401);
  });

  it('sem cabeçalho: 401 sem nem perguntar ao cofre', async () => {
    const d = db(async () => ({ data: true, error: null }));
    const r = await tratarExportacaoAgendada(req(null), { env: {}, fetchFn: fetchNaoChamar, db: d });
    expect(r.status).toBe(401);
    expect(d.rpc).not.toHaveBeenCalled();
  });

  it('o token nunca vai para o log', async () => {
    const logs: unknown[][] = [];
    for (const m of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { logs.push(a); });
    const d = db(async () => ({ data: false, error: { message: `falhou para ${TOKEN}` } }));
    await tratarExportacaoAgendada(req(TOKEN), { env: {}, fetchFn: fetchNaoChamar, db: d });
    await tratarReceitasSisgpAgendada(req(TOKEN), { env: {}, fetchFn: fetchNaoChamar, db: d });
    expect(JSON.stringify(logs)).not.toContain(TOKEN);
  });
});

