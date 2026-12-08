import { describe, it, expect, vi, beforeEach } from 'vitest';

// Contas a Pagar lê a própria lista (fora do cache dos meses do store): a gravação usa o lançamento completo lido na hora
// (base). Antes, sem a linha no cache, updateMovimento não gravava nada. Também: getUser compartilhado e cache dos tipos
// de receita.
const sb = vi.hoisted(() => ({ updates: [] as any[], getUser: 0, tipos: 0 }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (tabela: string) => {
      if (tabela === 'tipos_receita') return { select: () => ({ order: () => { sb.tipos++; return Promise.resolve({ data: [{ id: 1, nome: 'Mensalidade', ordem: 1, regra_tipo: 'plano', regra_valores: ['X'] }], error: null }); } }) };
      return { update: (v: any) => ({ eq: (_c: string, id: string) => { sb.updates.push({ id, ...v }); return Promise.resolve({ error: null }); } }) };
    },
    auth: { getUser: async () => { sb.getUser++; return { data: { user: { id: 'u1', email: 'a@b.c' } } }; } },
  },
}));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));

import { useStore } from '@/lib/store';
import { usuarioAtual, limparUsuarioAtual } from '@/lib/usuario-atual';
import { carregarTiposReceita, limparCacheTiposReceita } from '@/lib/tipos-receita';

beforeEach(() => { sb.updates = []; sb.getUser = 0; sb.tipos = 0; useStore.setState({ periodos: {}, agregados: null } as any); });

describe('gravação de lançamento fora do cache dos meses', () => {
  it('com o lançamento completo (base), grava o JSON inteiro com a alteração', async () => {
    const base = { id: 'x1', item: 'Antigo', valor: 10, classificacao: 'DESPESAS', planoContas: 'P', conciliadoPor: 'Ana', lote: 'L1' };
    useStore.getState().updateMovimento('x1', { item: 'Novo' }, base as any);
    await Promise.resolve();
    expect(sb.updates).toHaveLength(1);
    expect(sb.updates[0].id).toBe('x1');
    expect(sb.updates[0].dados).toMatchObject({ id: 'x1', item: 'Novo', valor: 10, conciliadoPor: 'Ana', lote: 'L1' });
  });

  it('base de outro id não é usada (nada gravado sem o lançamento certo)', async () => {
    useStore.getState().updateMovimento('x1', { item: 'Novo' }, { id: 'x2', item: 'Outro' } as any);
    await Promise.resolve();
    expect(sb.updates).toEqual([]);
  });
});

describe('usuário logado compartilhado', () => {
  it('várias telas e ações pedem o usuário: uma chamada ao getUser', async () => {
    limparUsuarioAtual();
    const r = await Promise.all([usuarioAtual(), usuarioAtual(), usuarioAtual()]);
    await usuarioAtual();
    expect(r.map(u => u?.id)).toEqual(['u1', 'u1', 'u1']);
    expect(sb.getUser).toBe(1);
  });
});

describe('tipos de receita em cache', () => {
  it('segunda leitura usa o cache; limpar (gravação de um tipo) relê', async () => {
    limparCacheTiposReceita();
    await carregarTiposReceita();
    const r = await carregarTiposReceita();
    expect(r.tipos.map(t => t.nome)).toEqual(['Mensalidade']);
    expect(sb.tipos).toBe(1);
    limparCacheTiposReceita();
    await carregarTiposReceita();
    expect(sb.tipos).toBe(2);
  });
});
