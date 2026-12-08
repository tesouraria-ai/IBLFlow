import { describe, it, expect } from 'vitest';
import { tratarReceitasSisgpAgendada } from '@/lib/receitas-sisgp-endpoint';
import { HEADER_TOKEN_EXPORTACAO, SEGREDO_EXPORTACAO } from '@/lib/exportacao-sheets-endpoint';
import { CONFIG_PADRAO } from '@/lib/exportacao-sheets';

const dbConfig = (ativo: boolean) => ({ from: () => {
  const q: any = {};
  for (const m of ['select', 'eq', 'limit']) q[m] = () => q;
  q.then = (ok: any, ko: any) => Promise.resolve({ data: [{ dados: { ...CONFIG_PADRAO, ativo } }], error: null }).then(ok, ko);
  return q;
} });
const req = (token: string | null, metodo = 'POST') => new Request('https://app.exemplo/api/sheets/receitas-sisgp-agendado', {
  method: metodo, headers: token === null ? {} : { [HEADER_TOKEN_EXPORTACAO]: token },
});
const env = { [SEGREDO_EXPORTACAO]: 'segredo-agenda' };
const DENTRO = new Date('2026-11-25T15:00:00Z');
const FORA = new Date('2026-11-26T03:00:00Z');
const fetchNaoChamar = (async () => { throw new Error('não deveria chamar o Google'); }) as unknown as typeof fetch;

describe('endpoint agendado das receitas SISGP', () => {
  it('sem o token certo: 401; só POST', async () => {
    expect((await tratarReceitasSisgpAgendada(req('errado'), { env, fetchFn: fetchNaoChamar, db: dbConfig(true), agora: () => DENTRO })).status).toBe(401);
    expect((await tratarReceitasSisgpAgendada(req('segredo-agenda', 'GET'), { env, fetchFn: fetchNaoChamar, db: dbConfig(true) })).status).toBe(405);
  });
  it('exportação desligada ou fora da janela: não roda e não chama o Google', async () => {
    expect(await (await tratarReceitasSisgpAgendada(req('segredo-agenda'), { env, fetchFn: fetchNaoChamar, db: dbConfig(false), agora: () => DENTRO })).json()).toEqual({ status: 'desligada' });
    expect(await (await tratarReceitasSisgpAgendada(req('segredo-agenda'), { env, fetchFn: fetchNaoChamar, db: dbConfig(true), agora: () => FORA })).json()).toEqual({ status: 'fora_da_janela' });
  });
});
