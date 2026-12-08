import { describe, it, expect, vi } from 'vitest';

// Receitas e despesas são substituídas: o endpoint de receitas não pode mais rodar a programação.
vi.mock('@/lib/receitas-sisgp-run', () => ({
  executarReceitasSisgp: async () => ({ status: 'ok', mes: '2026-11', criadas: 0, jaExistentes: 0, sumiram: 0, mudaram: 0, totalPendencias: 0, aviso: null, erro: null }),
}));
vi.mock('@/lib/despesas-sisgp-run', () => ({
  executarDespesasSisgp: async () => ({ status: 'ok', mes: '2026-11', criadas: 0, pagas: 0, jaExistentes: 0, totalPendencias: 0, totalARevisar: 0, aviso: null, erro: null }),
}));

import { tratarProgramacaoSisgpAgendada } from '@/lib/programacao-sisgp-endpoint';
import { tratarReceitasSisgpAgendada } from '@/lib/receitas-sisgp-endpoint';
import { HEADER_TOKEN_EXPORTACAO, SEGREDO_EXPORTACAO } from '@/lib/exportacao-sheets-endpoint';
import { CONFIG_PADRAO } from '@/lib/exportacao-sheets';

/** Banco simulado: a configuração da exportação (ativa ou não) e nenhum outro dado. */
const dbConfig = (ativo: boolean) => ({ from: () => {
  const q: any = {};
  for (const m of ['select', 'eq', 'limit', 'order']) q[m] = () => q;
  q.then = (ok: any, ko: any) => Promise.resolve({ data: [{ dados: { ...CONFIG_PADRAO, ativo } }], error: null }).then(ok, ko);
  return q;
} });
const req = (token: string | null, url = 'https://app.exemplo/api/sheets/programacao-sisgp-agendado', metodo = 'POST') =>
  new Request(url, { method: metodo, headers: token === null ? {} : { [HEADER_TOKEN_EXPORTACAO]: token } });
const env = { [SEGREDO_EXPORTACAO]: 'segredo-agenda' };
const DENTRO = new Date('2026-11-25T15:00:00Z');
const FORA = new Date('2026-11-26T03:00:00Z');
const fetchNaoChamar = (async () => { throw new Error('não deveria chamar o Google'); }) as unknown as typeof fetch;

describe('endpoint agendado da Programação SISGP', () => {
  it('token inválido: 401; só POST', async () => {
    expect((await tratarProgramacaoSisgpAgendada(req('errado'), { env, fetchFn: fetchNaoChamar, db: dbConfig(true), agora: () => DENTRO })).status).toBe(401);
    expect((await tratarProgramacaoSisgpAgendada(req('segredo-agenda', undefined, 'GET'), { env, fetchFn: fetchNaoChamar, db: dbConfig(true) })).status).toBe(405);
  });

  it('exportação desligada ou fora da janela: não roda e não chama o Google', async () => {
    const desligada = await tratarProgramacaoSisgpAgendada(req('segredo-agenda'), { env, fetchFn: fetchNaoChamar, db: dbConfig(false), agora: () => DENTRO });
    expect(await desligada.json()).toEqual({ status: 'desligada' });
    const fora = await tratarProgramacaoSisgpAgendada(req('segredo-agenda'), { env, fetchFn: fetchNaoChamar, db: dbConfig(true), agora: () => FORA });
    expect(await fora.json()).toEqual({ status: 'fora_da_janela' });
  });
});

describe('receitas agendadas não rodam mais a Programação', () => {
  it('a resposta das receitas não tem a programação (ela tem endpoint próprio)', async () => {
    const r = await tratarReceitasSisgpAgendada(new Request('https://app.exemplo/api/sheets/receitas-sisgp-agendado', { method: 'POST', headers: { [HEADER_TOKEN_EXPORTACAO]: 'segredo-agenda' } }),
      { env, fetchFn: fetchNaoChamar, db: dbConfig(true), agora: () => DENTRO });
    const corpo = await r.json();
    expect(corpo.status).toBe('ok');
    expect(corpo).not.toHaveProperty('programacao');
  });
});
