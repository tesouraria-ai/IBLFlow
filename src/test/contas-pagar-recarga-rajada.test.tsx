import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook, cleanup } from '@testing-library/react';

// Recarga da lista de Contas a Pagar: mudança vinda de fora entra numa rajada (2,5 s de silêncio, máximo 10 s), com uma
// releitura por rajada; gravação desta aba atualiza só a linha (sem reler); mudar a chave lê na hora.
const sb = vi.hoisted(() => ({ leituras: [] as any[], lista: [] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({}) } }));
vi.mock('@/lib/contas-pagar-lancamentos', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/contas-pagar-lancamentos')>()),
  buscarComCache: vi.fn(async (_db: unknown, chave: unknown, versao: unknown) => { sb.leituras.push({ chave, versao }); return sb.lista; }),
}));

import { useStore } from '@/lib/store';
import { useLancamentosDoFiltro, eventoTocaChave } from '@/hooks/use-lancamentos-filtro';
import { entregarEventos, definirAplicador } from '@/lib/tempo-real';

const chave = { campo: 'dataVencimento' as const, tudo: true, naoPagos: true as const };
const mudarDeFora = (n: number) => act(() => { useStore.setState({ periodos: { ...useStore.getState().periodos, [`pagamento:2026-${n}`]: { status: 'ok', movimentos: [] } } } as any); });
const gravarAqui = () => act(() => { useStore.setState({ escritasProprias: useStore.getState().escritasProprias + 1, periodos: { ...useStore.getState().periodos } } as any); });

beforeEach(() => { vi.useFakeTimers(); sb.leituras = []; sb.lista = []; useStore.setState({ periodos: {}, escritasProprias: 0, agregados: null } as any); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('recarga da lista de Contas a Pagar', () => {
  it('uma rajada de mudanças de fora gera uma releitura só, depois do silêncio', async () => {
    renderHook(() => useLancamentosDoFiltro(chave));
    await act(async () => {});
    expect(sb.leituras).toHaveLength(1); // carga inicial

    for (let i = 0; i < 50; i++) { mudarDeFora(i); act(() => { vi.advanceTimersByTime(100); }); } // 5 s de rajada
    await act(async () => {});
    expect(sb.leituras).toHaveLength(1); // ainda na rajada: nada lido

    act(() => { vi.advanceTimersByTime(2500); });
    await act(async () => {});
    expect(sb.leituras).toHaveLength(2); // uma releitura por rajada
  });

  it('rajada longa (mudanças a cada 1 s por 30 s) não passa de uma releitura a cada 10 s', async () => {
    renderHook(() => useLancamentosDoFiltro(chave));
    await act(async () => {});
    for (let i = 0; i < 30; i++) { mudarDeFora(i); act(() => { vi.advanceTimersByTime(1000); }); }
    act(() => { vi.advanceTimersByTime(3000); });
    await act(async () => {});
    expect(sb.leituras.length - 1).toBeLessThanOrEqual(4); // 30 s de rajada / 10 s de espera máxima
    expect(sb.leituras.length - 1).toBeGreaterThanOrEqual(3);
  });

  it('gravação desta aba sem registro das linhas gravadas relê na hora, sem esperar a rajada', async () => {
    renderHook(() => useLancamentosDoFiltro(chave));
    await act(async () => {});
    gravarAqui();
    await act(async () => {});
    expect(sb.leituras).toHaveLength(2);
  });

  it('mudança de fora que chega junto com a gravação própria não gera uma segunda releitura', async () => {
    renderHook(() => useLancamentosDoFiltro(chave));
    await act(async () => {});
    mudarDeFora(1);
    gravarAqui();
    await act(async () => {});
    act(() => { vi.advanceTimersByTime(20000); });
    await act(async () => {});
    expect(sb.leituras).toHaveLength(2);
  });

  it('cada releitura usa uma versão nova (não reaproveita o cache de antes)', async () => {
    renderHook(() => useLancamentosDoFiltro(chave));
    await act(async () => {});
    gravarAqui();
    await act(async () => {});
    expect(sb.leituras[1].versao).not.toBe(sb.leituras[0].versao);
  });

  it('lote do tempo real fora da lista e fora do período não relê; dentro do período relê', async () => {
    const chaveMes = { campo: 'dataVencimento' as const, tudo: false, de: '2026-12-01', ate: '2026-12-31' };
    definirAplicador(() => { useStore.setState({ periodos: { ...useStore.getState().periodos } } as any); });
    renderHook(() => useLancamentosDoFiltro(chaveMes));
    await act(async () => {});
    act(() => { entregarEventos([{ tipo: 'salvar', id: 'x1', mov: { id: 'x1', dataVencimento: '2026-10-10' } as any }]); });
    act(() => { vi.advanceTimersByTime(20000); });
    await act(async () => {});
    expect(sb.leituras).toHaveLength(1); // outro mês: nada lido
    act(() => { entregarEventos([{ tipo: 'salvar', id: 'x2', mov: { id: 'x2', dataVencimento: '2026-12-10' } as any }]); });
    act(() => { vi.advanceTimersByTime(3000); });
    await act(async () => {});
    expect(sb.leituras).toHaveLength(2);
    definirAplicador(null);
  });

  it('eventoTocaChave: id na lista, data no intervalo, Tudo com a data preenchida', () => {
    const c = { campo: 'dataVencimento' as const, tudo: false, de: '2026-12-01', ate: '2026-12-31' };
    expect(eventoTocaChave({ tipo: 'remover', id: 'a' }, c, new Set(['a']))).toBe(true);
    expect(eventoTocaChave({ tipo: 'remover', id: 'b' }, c, new Set(['a']))).toBe(false);
    expect(eventoTocaChave({ tipo: 'salvar', id: 'b', mov: { dataVencimento: '2026-12-31' } as any }, c, new Set())).toBe(true);
    expect(eventoTocaChave({ tipo: 'salvar', id: 'b', mov: { dataVencimento: '2027-01-01' } as any }, c, new Set())).toBe(false);
    expect(eventoTocaChave({ tipo: 'salvar', id: 'b', mov: { dataVencimento: '' } as any }, { campo: 'dataVencimento', tudo: true }, new Set())).toBe(false);
  });

  it('gravação desta aba atualiza só a linha (recorte leve), sem reler; a que sai do período sai da lista', async () => {
    const chaveMes = { campo: 'dataVencimento' as const, tudo: false, de: '2026-12-01', ate: '2026-12-31' };
    sb.lista = [{ id: 'a', item: 'A', dataVencimento: '2026-12-05', classificacao: 'DESPESAS' }, { id: 'b', item: 'B', dataVencimento: '2026-12-06', classificacao: 'DESPESAS' }];
    const { result } = renderHook(() => useLancamentosDoFiltro(chaveMes));
    await act(async () => {});
    act(() => { useStore.getState().aplicarMovimentos([{ id: 'a', item: 'A2', dataVencimento: '2026-12-05', classificacao: 'DESPESAS', conciliadoPor: 'x' } as any]); });
    expect(sb.leituras).toHaveLength(1);
    expect(result.current.movimentos.map((m: any) => [m.id, m.item])).toEqual([['a', 'A2'], ['b', 'B']]);
    expect(result.current.movimentos[0]).not.toHaveProperty('conciliadoPor');
    act(() => { useStore.getState().aplicarMovimentos([{ id: 'b', item: 'B', dataVencimento: '2027-01-06', classificacao: 'DESPESAS' } as any]); });
    act(() => { useStore.getState().removerMovimentosLocal(['a']); });
    expect(result.current.movimentos).toEqual([]);
    act(() => { vi.advanceTimersByTime(20000); });
    await act(async () => {});
    expect(sb.leituras).toHaveLength(1);
  });

  it('o eco da própria gravação no tempo real não relê; mudança de outra pessoa na mesma linha relê', async () => {
    const chaveMes = { campo: 'dataVencimento' as const, tudo: false, de: '2026-12-01', ate: '2026-12-31' };
    sb.lista = [{ id: 'a', item: 'A', dataVencimento: '2026-12-05', classificacao: 'DESPESAS' }];
    definirAplicador(() => { useStore.setState({ periodos: { ...useStore.getState().periodos } } as any); });
    renderHook(() => useLancamentosDoFiltro(chaveMes));
    await act(async () => {});
    const gravado = { id: 'a', item: 'A2', dataVencimento: '2026-12-05', classificacao: 'DESPESAS' };
    act(() => { useStore.getState().aplicarMovimentos([gravado as any]); });
    act(() => { entregarEventos([{ tipo: 'salvar', id: 'a', mov: { ...gravado } as any }]); });
    act(() => { vi.advanceTimersByTime(20000); });
    await act(async () => {});
    expect(sb.leituras).toHaveLength(1);
    act(() => { entregarEventos([{ tipo: 'salvar', id: 'a', mov: { ...gravado, item: 'A3' } as any }]); });
    act(() => { vi.advanceTimersByTime(3000); });
    await act(async () => {});
    expect(sb.leituras).toHaveLength(2);
    definirAplicador(null);
  });
});
