import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x' }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: null } }) },
    from: () => ({ update: () => ({ eq: () => ({ then: () => {} }) }), select: () => ({ eq: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }) }) }) }),
  },
}));
vi.mock('@/lib/admin.functions', () => ({ importarDadosIniciais: vi.fn() }));

import { AVISO_ALTERADO_POR_OUTRO, criarAgrupador, esperaReconexao, eventoDoPayload, iniciarTempoReal, estadoTempoReal } from '@/lib/tempo-real';
import { useStore } from '@/lib/store';
import { Receitas } from '@/components/pages/receitas';

// Lançamentos sintéticos (sem dados reais).
const MES = '2026-09';
const mov = (id: string, x: Record<string, unknown> = {}) => ({
  id, classificacao: 'RECEITAS', planoContas: 'Cartão', item: `Receita ${id}`, banco: 'BB 1234', filial: 'F', valor: 10, status: 'pendente',
  dataLancamento: `${MES}-10`, dataVencimento: `${MES}-10`, dataPagamento: `${MES}-10`, competencia: MES, origem: 'manual', ...x,
});
const linha = (m: any) => ({ id: m.id, dados: m });

/** Cliente simulado do Supabase Realtime: guarda o handler e o callback de status de cada canal. */
function clienteFalso() {
  const canais: { handler?: (p: any) => void; status?: (s: string) => void; removido: boolean }[] = [];
  const cliente = {
    channel: () => {
      const c: any = { removido: false };
      const api = {
        on: (_t: string, _f: any, h: (p: any) => void) => { c.handler = h; return api; },
        subscribe: (s: (st: string) => void) => { c.status = s; return api; },
        __c: c,
      };
      canais.push(c);
      return api;
    },
    removeChannel: (api: any) => { api.__c.removido = true; },
  };
  const atual = () => canais[canais.length - 1];
  return { cliente, canais, atual, evento: (p: any) => atual().handler!(p), status: (s: string) => atual().status!(s) };
}

const movimentosDoMes = () => useStore.getState().periodos[`pagamento:${MES}`].movimentos as any[];
function prepararCache(lista: any[]) {
  useStore.setState({
    empresaSelecionada: 'Todas', mesAno: MES, modoCompetencia: false, dataReferencia: 'pagamento', bancos: [], planoReceitas: [],
    periodos: { [`pagamento:${MES}`]: { status: 'ok', movimentos: lista } }, agregados: null, resumos: {},
  } as any);
}

let parar: () => void = () => {};
beforeEach(() => { cleanup(); vi.useFakeTimers(); });
afterEach(() => { parar(); vi.useRealTimers(); });

describe('eventos e agrupamento', () => {
  it('payload → evento (inclusão/alteração com os dados; exclusão pelo id)', () => {
    expect(eventoDoPayload({ eventType: 'INSERT', new: linha(mov('a')) })).toMatchObject({ tipo: 'salvar', id: 'a', mov: { id: 'a', item: 'Receita a' } });
    expect(eventoDoPayload({ eventType: 'DELETE', old: { id: 'a' } })).toEqual({ tipo: 'remover', id: 'a' });
    expect(eventoDoPayload({ eventType: 'DELETE', old: {} })).toBeNull();
  });
  it('eventos seguidos (dentro de 300 ms) viram uma única entrega; o último de cada lançamento vale', () => {
    const entregas: any[] = [];
    const ag = criarAgrupador(l => entregas.push(l), 300);
    ag.adicionar({ tipo: 'salvar', id: 'a', mov: mov('a', { valor: 1 }) as any });
    vi.advanceTimersByTime(100);
    ag.adicionar({ tipo: 'salvar', id: 'b', mov: mov('b') as any });
    ag.adicionar({ tipo: 'salvar', id: 'a', mov: mov('a', { valor: 2 }) as any });
    expect(entregas).toHaveLength(0);
    vi.advanceTimersByTime(200);
    expect(entregas).toHaveLength(1);
    expect(entregas[0].map((e: any) => [e.id, e.mov.valor])).toEqual([['b', 10], ['a', 2]]);
  });
});

describe('cache local (store)', () => {
  it('inclusão adiciona; alteração muda só aquele; exclusão remove — sem recarregar o resto', () => {
    const a = mov('a'); const b = mov('b');
    prepararCache([a, b]);
    const f = clienteFalso();
    parar = iniciarTempoReal(f.cliente);
    f.status('SUBSCRIBED');
    expect(estadoTempoReal()).toBe('conectado');

    f.evento({ eventType: 'INSERT', new: linha(mov('c', { item: 'Nova receita' })) });
    vi.advanceTimersByTime(300);
    expect(movimentosDoMes().map(m => m.id)).toEqual(['a', 'b', 'c']);

    const antesB = movimentosDoMes().find(m => m.id === 'b');
    f.evento({ eventType: 'UPDATE', new: linha({ ...a, valor: 99 }) });
    vi.advanceTimersByTime(300);
    expect(movimentosDoMes().find(m => m.id === 'a').valor).toBe(99);
    expect(movimentosDoMes().find(m => m.id === 'b')).toBe(antesB); // o mesmo objeto: não foi recarregado

    f.evento({ eventType: 'DELETE', old: { id: 'b' } });
    vi.advanceTimersByTime(300);
    expect(movimentosDoMes().map(m => m.id)).toEqual(['a', 'c']);
  });

  it('vários eventos seguidos: uma única atualização da tela', () => {
    prepararCache([mov('a')]);
    const f = clienteFalso();
    parar = iniciarTempoReal(f.cliente);
    f.status('SUBSCRIBED');
    const espiao = vi.spyOn(useStore.getState(), 'aplicarTempoReal');
    let atualizacoes = 0;
    const sair = useStore.subscribe((s, p) => { if (s.periodos !== p.periodos) atualizacoes++; });
    for (let i = 0; i < 5; i++) f.evento({ eventType: 'INSERT', new: linha(mov(`n${i}`)) });
    f.evento({ eventType: 'UPDATE', new: linha(mov('a', { valor: 7 })) });
    vi.advanceTimersByTime(300);
    sair();
    expect(atualizacoes).toBe(1);
    expect(movimentosDoMes()).toHaveLength(6);
    espiao.mockRestore();
  });
});

describe('conexão', () => {
  it('canal caiu: reconecta (com espera) e, ao voltar, recarrega uma vez', () => {
    prepararCache([]);
    const f = clienteFalso();
    const aoVoltar = vi.fn();
    parar = iniciarTempoReal(f.cliente, { aoVoltar });
    f.status('SUBSCRIBED');
    expect(aoVoltar).not.toHaveBeenCalled();
    f.status('CHANNEL_ERROR');
    expect(estadoTempoReal()).toBe('reconectando');
    expect(f.canais[0].removido).toBe(true);
    f.canais[0].status!('CLOSED'); // o canal removido ainda avisa: não agenda outra tentativa
    vi.advanceTimersByTime(esperaReconexao(1));
    expect(f.canais).toHaveLength(2);
    f.status('SUBSCRIBED');
    expect(estadoTempoReal()).toBe('conectado');
    expect(aoVoltar).toHaveBeenCalledTimes(1);
    expect(esperaReconexao(10)).toBe(30_000);
  });
});

describe('edição aberta', () => {
  it('lançamento em edição alterado por outra pessoa: mostra o aviso e não sobrescreve; "Atualizar" carrega a versão nova', () => {
    vi.useRealTimers();
    const a = mov('a', { item: 'Venda balcão' });
    prepararCache([a, mov('b', { item: 'Outra venda' })]);
    const f = clienteFalso();
    parar = iniciarTempoReal(f.cliente, { intervaloMs: 0 });
    f.status('SUBSCRIBED');
    render(<Receitas />);
    const linhaA = screen.getByText('Venda balcão').closest('tr')!;
    fireEvent.click(within(linhaA).getByTitle('Editar'));
    const campo = screen.getByLabelText('Descrição') as HTMLInputElement;
    fireEvent.change(campo, { target: { value: 'Digitando aqui' } });

    act(() => { f.evento({ eventType: 'UPDATE', new: linha({ ...a, item: 'Alterado por outra pessoa' }) }); });
    return new Promise<void>(ok => setTimeout(ok, 10)).then(() => {
      // A edição é no diálogo "Editar lançamento": o aviso de lá é o que o usuário vê (a tela atrás também mostra um).
      expect(within(screen.getByRole('dialog')).getByRole('status').textContent).toContain(AVISO_ALTERADO_POR_OUTRO);
      expect(document.querySelectorAll('[data-aviso-alterado]')).toHaveLength(1); // só no diálogo (a tela atrás não repete)
      expect((screen.getByLabelText('Descrição') as HTMLInputElement).value).toBe('Digitando aqui'); // nada sobrescrito
      expect(movimentosDoMes().find(m => m.id === 'a').item).toBe('Venda balcão');           // cache intacto por enquanto
      // Outro lançamento continua atualizando normalmente
      act(() => { f.evento({ eventType: 'UPDATE', new: linha(mov('b', { item: 'Outra venda alterada' })) }); });
      return new Promise<void>(ok => setTimeout(ok, 10));
    }).then(() => {
      expect(movimentosDoMes().find(m => m.id === 'b').item).toBe('Outra venda alterada');
      fireEvent.click(within(within(screen.getByRole('dialog')).getByRole('status')).getByRole('button', { name: /Atualizar/ }));
      expect((screen.getByLabelText('Descrição') as HTMLInputElement).value).toBe('Alterado por outra pessoa');
      expect(movimentosDoMes().find(m => m.id === 'a').item).toBe('Alterado por outra pessoa');
      expect(screen.queryByRole('status')).toBeNull();
    });
  });

  it('o eco da própria gravação (mesmo conteúdo) não dispara o aviso', () => {
    vi.useRealTimers();
    const a = mov('a', { item: 'Venda balcão' });
    prepararCache([a]);
    const f = clienteFalso();
    parar = iniciarTempoReal(f.cliente, { intervaloMs: 0 });
    f.status('SUBSCRIBED');
    render(<Receitas />);
    fireEvent.click(within(screen.getByText('Venda balcão').closest('tr')!).getByTitle('Editar'));
    act(() => { f.evento({ eventType: 'UPDATE', new: { id: 'a', dados: { ...a } } }); });
    return new Promise<void>(ok => setTimeout(ok, 10)).then(() => {
      expect(screen.queryByText(AVISO_ALTERADO_POR_OUTRO)).toBeNull();
    });
  });
});
