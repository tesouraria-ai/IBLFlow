import { describe, expect, it, vi, beforeEach } from 'vitest';

const sb = vi.hoisted(() => ({ acessosCatalogoNoNavegador: [] as string[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (t: string) => { if (t === 'catalogos') sb.acessosCatalogoNoNavegador.push(t); return { select: () => ({ then: (ok: any) => ok({ data: [], error: null }) }) }; },
    auth: { getUser: async () => ({ data: { user: null } }) },
    rpc: async () => ({ data: null, error: null }),
  },
}));
const servidor = vi.hoisted(() => ({ salvar: vi.fn(async (_: any) => ({ ok: true })) }));
vi.mock('@/lib/tipo-despesa.functions', () => ({ salvarLembrancaTipoDespesa: servidor.salvar }));
vi.mock('sonner', () => ({ toast: { warning: vi.fn(), error: vi.fn(), success: vi.fn(), info: vi.fn() } }));

import { toast } from 'sonner';
import { useStore } from '@/lib/store';
import { chaveTipoDespesa } from '@/lib/tipo-despesa';

const CHAVE = chaveTipoDespesa('c:123', 'Energia Elétrica');

beforeEach(() => {
  sb.acessosCatalogoNoNavegador.length = 0;
  servidor.salvar.mockClear();
  vi.mocked(toast.warning).mockClear();
  useStore.setState({ tiposDespesaLembrados: {} });
});

describe('escolher o tipo num lançamento de analista (não administrador)', () => {
  it('a lembrança vai pela função de servidor e o navegador não grava no catálogo', async () => {
    useStore.getState().lembrarTipoDespesa('123 - ENERGISA S/A', 'Energia Elétrica', 'fixa');
    await vi.waitFor(() => expect(servidor.salvar).toHaveBeenCalledTimes(1));
    expect(servidor.salvar).toHaveBeenCalledWith({ data: { tipo: 'tipo_despesa_escolha', chave: CHAVE, valor: 'fixa' } });
    expect(sb.acessosCatalogoNoNavegador).toEqual([]);
    expect(useStore.getState().tiposDespesaLembrados[CHAVE]).toBe('fixa');
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it('se o servidor recusar: aviso na tela, lembrança local volta ao que era, sem gravar pelo navegador', async () => {
    useStore.setState({ tiposDespesaLembrados: { [CHAVE]: 'variavel' } });
    servidor.salvar.mockRejectedValueOnce(new Error('Sem acesso ao app'));
    useStore.getState().lembrarTipoDespesa('123 - ENERGISA S/A', 'Energia Elétrica', 'fixa');
    await vi.waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(1));
    expect(String(vi.mocked(toast.warning).mock.calls[0]![0])).toContain('Sem acesso ao app');
    expect(useStore.getState().tiposDespesaLembrados[CHAVE]).toBe('variavel');
    expect(sb.acessosCatalogoNoNavegador).toEqual([]);
  });

  it('sem fornecedor ou plano, não lembra nem chama o servidor', () => {
    useStore.getState().lembrarTipoDespesa('', 'Energia', 'fixa');
    useStore.getState().lembrarTipoDespesa('123 - X', '  ', 'fixa');
    expect(servidor.salvar).not.toHaveBeenCalled();
  });
});
