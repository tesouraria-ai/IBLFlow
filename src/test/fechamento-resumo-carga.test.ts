import { describe, expect, it, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';

// Cliente do banco simulado: cada leitura devolve o que o teste preparar (dados, erro ou exceção).
let proximo: () => Promise<{ data: any; error: any }> = async () => ({ data: [], error: null });
vi.mock('@/integrations/supabase/client', () => {
  const cadeia: any = {
    select: () => cadeia, order: () => cadeia,
    then: (ok: any, falha: any) => proximo().then(ok, falha),
  };
  return { supabase: { from: () => cadeia } };
});

const LINHA_BANCO = (id: number, competencia: string, lado: string, descricao: string, valor: number, ordem: number) =>
  ({ id, competencia, lado, descricao, valor, ordem });

async function carregar() {
  const m = await import('@/lib/fechamento-resumo');
  return m;
}

beforeEach(() => { vi.resetModules(); proximo = async () => ({ data: [], error: null }); });

describe('carregarLinhasResumo: leitura da tabela', () => {
  it('lê a tabela: linhas do banco, disponível e sem aviso', async () => {
    const m = await carregar();
    proximo = async () => ({ data: [LINHA_BANCO(7, '2026-05', 'entrada', 'REPASSE', 100, 1)], error: null });
    const r = await m.carregarLinhasResumo();
    expect(r.disponivel).toBe(true);
    expect(r.erro).toBeUndefined();
    expect(r.linhas).toEqual([{ id: 7, competencia: '2026-05', lado: 'entrada', descricao: 'REPASSE', valor: 100, ordem: 1, origem: 'manual' }]);
    expect(m.textoAvisoHistorico(r)).toBeNull();
  });

  it('tabela ausente (42P01): histórico da planilha, não editável, com o aviso de tabela ausente', async () => {
    const m = await carregar();
    proximo = async () => ({ data: null, error: { code: '42P01', message: 'relation "fechamento_resumo_linhas" does not exist' } });
    const r = await m.carregarLinhasResumo();
    expect(r.disponivel).toBe(false);
    expect(r.erro).toBeUndefined();
    expect(r.linhas).toHaveLength(49);
    expect(m.textoAvisoHistorico(r)).toBe(m.MSG_RESUMO_SEM_TABELA);
  });
});

describe('carregarLinhasResumo: erro que não é tabela ausente nunca vira lista vazia', () => {
  it('erro de rede sem leitura anterior: mostra a planilha e um aviso de falha (não vazio)', async () => {
    const m = await carregar();
    proximo = async () => ({ data: null, error: { code: '', message: 'Failed to fetch' } });
    const r = await m.carregarLinhasResumo();
    expect(r.linhas).toHaveLength(49);
    expect(r.disponivel).toBe(false);
    expect(r.erro).toBe(m.MSG_RESUMO_ERRO_LEITURA);
    expect(m.textoAvisoHistorico(r)).toBe(m.MSG_RESUMO_ERRO_LEITURA);
  });

  it('erro depois de uma leitura boa: mantém a última versão carregada (inclusive lançamentos do administrador)', async () => {
    const m = await carregar();
    const boa = [LINHA_BANCO(1, '2026-05', 'entrada', 'PLANILHA', 10, 1), LINHA_BANCO(9, '2026-11', 'saida', 'MANUAL DO ADMIN', 55, 50)];
    proximo = async () => ({ data: boa, error: null });
    await m.carregarLinhasResumo();
    proximo = async () => ({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } });
    const r = await m.carregarLinhasResumo();
    expect(r.linhas.map(l => l.descricao)).toEqual(['PLANILHA', 'MANUAL DO ADMIN']);
    expect(r.erro).toBe(m.MSG_RESUMO_ERRO_LEITURA);
  });

  it('exceção na chamada (rede caída): mesmo tratamento do erro, sem estourar a tela', async () => {
    const m = await carregar();
    proximo = async () => { throw new Error('network down'); };
    const r = await m.carregarLinhasResumo();
    expect(r.linhas.length).toBeGreaterThan(0);
    expect(r.erro).toBe(m.MSG_RESUMO_ERRO_LEITURA);
  });

  it('resposta sem lista (data nula, sem erro): tratada como falha, não como tabela vazia', async () => {
    const m = await carregar();
    proximo = async () => ({ data: null, error: null });
    const r = await m.carregarLinhasResumo();
    expect(r.linhas).toHaveLength(49);
    expect(r.erro).toBe(m.MSG_RESUMO_ERRO_LEITURA);
  });

  it('tabela existe e está vazia: lista vazia de verdade, sem aviso de falha', async () => {
    const m = await carregar();
    proximo = async () => ({ data: [], error: null });
    const r = await m.carregarLinhasResumo();
    expect(r).toEqual({ linhas: [], disponivel: true });
    expect(m.textoAvisoHistorico(r)).toBeNull();
  });
});
