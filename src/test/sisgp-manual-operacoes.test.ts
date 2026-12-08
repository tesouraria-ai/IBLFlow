import { describe, expect, it } from 'vitest';
import { MSG_BLOQUEIO_SISGP } from '@/lib/bloqueio-sisgp-manual';
import { operacaoGravarProgramacao, operacaoConfirmarSisgp, operacaoDesfazerLoteSisgp, operacaoTrocarPlanoSisgp } from '@/lib/sisgp-manual.functions';

type Escrita = { tabela: string; metodo: string };

/** Banco simulado com a sessão do usuário: papel admin (has_role), configuração em `catalogos` e registro de escritas. */
function bancoGravador(opts: { admin: boolean; config: Record<string, unknown> | null }) {
  const escritas: Escrita[] = [];
  const resultadoDe = (tabela: string, tipo: string | null) => {
    if (tabela === 'catalogos' && tipo === 'programacao_sisgp_config') {
      return { data: opts.config ? [{ dados: opts.config }] : [], error: null };
    }
    return { data: [], error: null };
  };
  const db: any = {
    rpc: async (fn: string) => (fn === 'has_role' ? { data: opts.admin, error: null } : { data: null, error: { message: 'rpc inesperado' } }),
    from: (tabela: string) => {
      const estado = { tipo: null as string | null };
      const q: any = new Proxy({}, {
        get: (_alvo, prop: string) => {
          if (prop === 'then') return (ok: any, falha: any) => Promise.resolve(resultadoDe(tabela, estado.tipo)).then(ok, falha);
          if (prop === 'insert' || prop === 'update' || prop === 'upsert' || prop === 'delete') {
            return () => { escritas.push({ tabela, metodo: prop }); return q; };
          }
          if (prop === 'eq') return (coluna: string, valor: unknown) => { if (coluna === 'tipo') estado.tipo = String(valor); return q; };
          return () => q;
        },
      });
      return q;
    },
  };
  return { db, escritas };
}

const LIGADA = { bloquearManualAnalistas: true, modo: 'ligada' };
const DESLIGADA = { bloquearManualAnalistas: false, modo: 'ligada' };
/** Plano sem nenhuma ação (todas as listas do planejador vazias). */
const PLANO_VAZIO: any = {
  criar: [], atualizar: [], cancelar: [], pagar: [], desfazerPagamento: [], restaurar: [], extras: [], pares: [], origem: [],
  pagosJaExistentes: [], duplicados: [], pendencias: [], pagoNoSisgpEmAbertoNoApp: [], naoReconhecidas: [], porEmpresa: {},
  totais: {}, lidas: 0,
};
const ESCOLHA = [{ tipo: 'sisgp_escolha' as const, chave: 'chave-1', valor: 'PLANO X' }];

/** As cinco operações de importação manual, com argumentos válidos. */
const OPERACOES: [string, (db: any, u: string) => Promise<unknown>][] = [
  ['gravar a Programação', (db, u) => operacaoGravarProgramacao(db, u, { plano: PLANO_VAZIO, vincular: [], escolhas: ESCOLHA, agora: '2026-12-02T10:00:00.000Z' })],
  ['confirmar selecionados', (db, u) => operacaoConfirmarSisgp(db, u, { id: 'sisgp-ra-1', versao: 'v1', dadosAtuais: { item: 'x' }, troca: { plano: 'P' }, agora: '2026-12-02T10:00:00.000Z' })],
  ['desfazer lote', (db, u) => operacaoDesfazerLoteSisgp(db, u, { lote: 'lote-sisgp-20261202' })],
  ['trocar plano', (db, u) => operacaoTrocarPlanoSisgp(db, u, { original: { id: 'sisgp-ra-1', item: '4288 - X', empresaNome: 'RA' }, novoPlano: 'P', categoria: 'C', agora: '2026-12-02T10:00:00.000Z' })],
];

describe('analista com a opção ligada: recusado em todos os caminhos, nada gravado', () => {
  for (const [nome, op] of OPERACOES) {
    it(`analista · ${nome}`, async () => {
      const { db, escritas } = bancoGravador({ admin: false, config: LIGADA });
      await expect(op(db, 'u-analista')).rejects.toThrow(MSG_BLOQUEIO_SISGP.slice(0, 40));
      expect(escritas).toEqual([]);
    });
    it(`aprovador (sem papel admin) · ${nome}`, async () => {
      const { db, escritas } = bancoGravador({ admin: false, config: LIGADA });
      await expect(op(db, 'u-aprovador')).rejects.toThrow();
      expect(escritas).toEqual([]);
    });
  }
});

describe('administrador com a opção ligada: importa normalmente', () => {
  it('gravar a Programação grava as escolhas e chama o gravador', async () => {
    const { db, escritas } = bancoGravador({ admin: true, config: LIGADA });
    const r: any = await operacaoGravarProgramacao(db, 'u-admin', { plano: PLANO_VAZIO, vincular: [], escolhas: ESCOLHA, agora: '2026-12-02T10:00:00.000Z' });
    expect(r.escolhas.falhas).toEqual([]);
    expect(escritas.some(e => e.tabela === 'catalogos')).toBe(true);
  });
});

describe('analista com a opção desligada: importa normalmente', () => {
  it('gravar a Programação escreve as escolhas', async () => {
    const { db, escritas } = bancoGravador({ admin: false, config: DESLIGADA });
    await operacaoGravarProgramacao(db, 'u-analista', { plano: PLANO_VAZIO, vincular: [], escolhas: ESCOLHA, agora: '2026-12-02T10:00:00.000Z' });
    expect(escritas.some(e => e.tabela === 'catalogos')).toBe(true);
  });
});
