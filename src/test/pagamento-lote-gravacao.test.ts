import { expect, it, vi } from 'vitest';
const estado = vi.hoisted(() => ({ falha: false, gravados: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => {
  let id = ''; let dados: any;
  const q: any = {
    select: () => q,
    eq: (campo: string, valor: string) => { if (campo === 'id') id = valor; return q; },
    single: async () => ({ data: { id, dados: { id, valor: 100 }, updated_at: '2026-11-09T19:00:00Z' }, error: null }),
    update: (valor: any) => { dados = valor.dados; return q; },
    then: (ok: any) => { if (estado.falha) return Promise.resolve({ data: [], error: { message: 'Falha' } }).then(ok); estado.gravados.push(dados); return Promise.resolve({ data: [{ id }], error: null }).then(ok); },
  };
  return q;
} } }));
import { gravarPagamentoDoLote } from '@/lib/pagamento';
it('confirma pagamento e envio da conta única antes de devolver o lote salvo', async () => {
  estado.falha = false; estado.gravados = [];
  const r = await gravarPagamentoDoLote([{ id: 'a', campos: { banco: 'BB lote', marcadoPagamento: true } as any }, { id: 'b', campos: { banco: 'BB lote', marcadoPagamento: true } as any }]);
  expect(r.map(m => [m.id, m.banco, m.marcadoPagamento])).toEqual([['a', 'BB lote', true], ['b', 'BB lote', true]]);
  expect(estado.gravados).toHaveLength(2);
});
it('não anuncia sucesso quando o banco recusa a gravação', async () => {
  estado.falha = true;
  await expect(gravarPagamentoDoLote([{ id: 'a', campos: { banco: 'BB lote' } }])).rejects.toThrow('Não foi possível salvar a');
});