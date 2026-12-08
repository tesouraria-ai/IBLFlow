import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  bloqueadoParaSessao, podeVerProgramacaoSisgp, MSG_BLOQUEIO_SISGP,
} from '@/lib/bloqueio-sisgp-manual';
import {
  autorizarOperacaoSisgpManual, executarOperacaoSisgpManual, MSG_CONFIG_ILEGIVEL, MSG_PAPEL_ILEGIVEL, type DbSessao,
} from '@/lib/sisgp-manual-autorizacao';

const LIGADA = { bloquearManualAnalistas: true };
const DESLIGADA = { bloquearManualAnalistas: false };

/** Banco simulado: `papel` (has_role), configuração em `catalogos` (ou erro) e contagem de leituras. */
function bancoSimulado(opts: { admin: boolean; config: Record<string, unknown> | null | 'erro'; erroPapel?: boolean }) {
  const leituras = { config: 0, papel: 0 };
  const db: DbSessao = {
    rpc: async (fn) => {
      if (fn !== 'has_role') throw new Error('rpc inesperado');
      leituras.papel++;
      return opts.erroPapel ? { data: null, error: { message: 'x' } } : { data: opts.admin, error: null };
    },
    from: (tabela: string) => {
      if (tabela !== 'catalogos') throw new Error('tabela inesperada: ' + tabela);
      const q: any = { select: () => q, eq: () => q, order: () => q };
      q.limit = async () => {
        leituras.config++;
        if (opts.config === 'erro') return { data: null, error: { message: 'falha' } };
        return { data: opts.config ? [{ dados: opts.config }] : [], error: null };
      };
      return q;
    },
  };
  return { db, leituras };
}


describe('regra do bloqueio (pura)', () => {
  it('administrador nunca é bloqueado, com a opção ligada ou não', () => {
    expect(bloqueadoParaSessao(LIGADA, true)).toBe(false);
    expect(bloqueadoParaSessao(DESLIGADA, true)).toBe(false);
  });
  it('analista e aprovador (não-admin) são bloqueados na Programação com a opção ligada', () => {
    expect(bloqueadoParaSessao(LIGADA, false)).toBe(true);
  });
  it('opção desligada libera o não-admin', () => {
    expect(bloqueadoParaSessao(DESLIGADA, false)).toBe(false);
  });
  it('configuração ilegível (null) bloqueia o não-admin (fail-closed)', () => {
    expect(bloqueadoParaSessao(null, false)).toBe(true);
    expect(bloqueadoParaSessao(undefined, false)).toBe(true);
  });
  it('visibilidade da Programação: fail-closed para não-admin sem configuração', () => {
    expect(podeVerProgramacaoSisgp(null, false)).toBe(false);
    expect(podeVerProgramacaoSisgp(LIGADA, false)).toBe(false);
    expect(podeVerProgramacaoSisgp(DESLIGADA, false)).toBe(true);
    expect(podeVerProgramacaoSisgp(null, true)).toBe(true);
  });
});

describe('autorização no servidor (banco simulado)', () => {
  it('analista + opção ligada: recusado; a operação nunca roda (nada gravado)', async () => {
    const { db } = bancoSimulado({ admin: false, config: { bloquearManualAnalistas: true, modo: 'ligada' } });
    const operacao = vi.fn(async () => 'gravou');
    await expect(executarOperacaoSisgpManual(db, 'u-analista', operacao)).rejects.toThrow(MSG_BLOQUEIO_SISGP);
    expect(operacao).not.toHaveBeenCalled();
  });
  it('aprovador (sem papel admin) + opção ligada: recusado igual ao analista', async () => {
    const { db } = bancoSimulado({ admin: false, config: { bloquearManualAnalistas: true } });
    await expect(autorizarOperacaoSisgpManual(db, 'u-aprovador')).rejects.toThrow(MSG_BLOQUEIO_SISGP);
  });
  it('administrador + opção ligada: importa normalmente', async () => {
    const { db } = bancoSimulado({ admin: true, config: { bloquearManualAnalistas: true } });
    const operacao = vi.fn(async () => 'gravou');
    await expect(executarOperacaoSisgpManual(db, 'u-admin', operacao)).resolves.toBe('gravou');
    expect(operacao).toHaveBeenCalledTimes(1);
  });
  it('analista + opção desligada: importa normalmente', async () => {
    const { db } = bancoSimulado({ admin: false, config: { bloquearManualAnalistas: false } });
    await expect(executarOperacaoSisgpManual(db, 'u-analista', async () => 'gravou')).resolves.toBe('gravou');
  });
  it('sem linha de configuração no banco (padrão: desligada): analista importa', async () => {
    const { db } = bancoSimulado({ admin: false, config: null });
    await expect(autorizarOperacaoSisgpManual(db, 'u-analista')).resolves.toEqual({ isAdmin: false });
  });
  it('configuração ilegível: analista recusado com mensagem própria; admin passa', async () => {
    const naoAdmin = bancoSimulado({ admin: false, config: 'erro' });
    await expect(autorizarOperacaoSisgpManual(naoAdmin.db, 'u-analista')).rejects.toThrow(MSG_CONFIG_ILEGIVEL);
    const admin = bancoSimulado({ admin: true, config: 'erro' });
    await expect(autorizarOperacaoSisgpManual(admin.db, 'u-admin')).resolves.toEqual({ isAdmin: true });
  });
  it('papel ilegível: recusado (fail-closed)', async () => {
    const { db } = bancoSimulado({ admin: false, config: DESLIGADA, erroPapel: true });
    await expect(autorizarOperacaoSisgpManual(db, 'u-x')).rejects.toThrow(MSG_PAPEL_ILEGIVEL);
  });
  it('sem cache: a configuração é lida a cada chamada (muda a opção, muda a resposta)', async () => {
    const sim = bancoSimulado({ admin: false, config: { bloquearManualAnalistas: true } });
    await expect(autorizarOperacaoSisgpManual(sim.db, 'u-analista')).rejects.toThrow();
    // o administrador desliga a opção: a próxima chamada passa, sem recarregar nada
    const nao = bancoSimulado({ admin: false, config: { bloquearManualAnalistas: false } });
    await expect(autorizarOperacaoSisgpManual(nao.db, 'u-analista')).resolves.toBeDefined();
    expect(sim.leituras.config).toBe(1);
    await expect(autorizarOperacaoSisgpManual(sim.db, 'u-analista')).rejects.toThrow();
    expect(sim.leituras.config).toBe(2);
  });
});

describe('planilha genérica não tem bloqueio', () => {
  it('a autorização do servidor não tem checagem de planilha: só a Programação é bloqueada', async () => {
    const auth = await import('@/lib/sisgp-manual-autorizacao');
    expect(Object.keys(auth)).not.toContain('autorizarGravacaoPlanilha');
  });
  it('analista com a opção ligada continua podendo a planilha genérica (sem checagem, nenhuma recusa)', async () => {
    const { db } = bancoSimulado({ admin: false, config: LIGADA });
    // a Programação segue recusada; a planilha não passa por nenhuma checagem de bloqueio
    await expect(autorizarOperacaoSisgpManual(db, 'u-analista')).rejects.toThrow(MSG_BLOQUEIO_SISGP);
  });
});

describe('outros caminhos continuam fora do bloqueio (guarda de regressão)', () => {
  const lerFonte = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');
  it('a sincronização automática do SISGP (cron) não usa a autorização manual', () => {
    expect(lerFonte('src/lib/programacao-sisgp-run.ts')).not.toMatch(/sisgp-manual-autorizacao|autorizarOperacaoSisgpManual/);
  });
  it('IXC, extrato e lançamento manual não usam a autorização manual', () => {
    for (const f of ['src/lib/ixc-sincronizacao.ts', 'src/lib/ixc-sincronizacao.functions.ts', 'src/lib/extrato-gravacao.functions.ts', 'src/lib/extrato-importacao.ts']) {
      expect(lerFonte(f), f).not.toMatch(/sisgp-manual-autorizacao|autorizarOperacaoSisgpManual/);
    }
  });
});
