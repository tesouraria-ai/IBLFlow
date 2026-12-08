import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';

// Supabase simulado: cada chamada a movimentos/rpc consome a próxima resposta da fila (dados sintéticos).
const sb = vi.hoisted(() => ({ respostas: [] as any[], chamadas: [] as string[] }));
vi.mock('@/integrations/supabase/client', () => {
  const proxima = (rotulo: string) => { sb.chamadas.push(rotulo); return sb.respostas.length ? sb.respostas.shift() : { data: [], count: 0, error: null, status: 200 }; };
  const q = (t: string): any => { const o: any = {}; for (const k of ['select', 'eq', 'is', 'gte', 'lt', 'lte', 'in', 'ilike', 'order', 'limit']) o[k] = () => o; o.range = async () => proxima(`from:${t}`); o.then = (ok: any, err: any) => Promise.resolve(proxima(`from:${t}`)).then(ok, err); return o; };
  return { supabase: { from: (t: string) => q(t), rpc: async (f: string) => proxima(`rpc:${f}`), auth: { getUser: async () => ({ data: { user: null } }) } } };
});
vi.mock('sonner', () => ({ toast: { success: () => {}, error: vi.fn(), info: () => {}, warning: () => {} } }));

import { classificarErro, comTentativas, ESPERAS_TENTATIVA, funcaoAusente, mensagemDeCarga } from '@/lib/consulta';
import { useStore } from '@/lib/store';
import { AvisoErroCarga } from '@/components/aviso-erro-carga';
import { formatoCarga } from '@/components/valor-carga';

const TIMEOUT = { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' }, status: 500 };
const vazio = { data: [], count: 0, error: null, status: 200 };

beforeEach(() => {
  cleanup(); sb.respostas = []; sb.chamadas = [];
  ESPERAS_TENTATIVA.splice(0, ESPERAS_TENTATIVA.length, 0, 0); // testes: sem esperar de verdade
  useStore.getState().limparCachePeriodos();
  useStore.setState({ cargaErro: null, emUso: [] } as any);
});
afterEach(() => { ESPERAS_TENTATIVA.splice(0, ESPERAS_TENTATIVA.length, 1000, 3000); vi.useRealTimers(); });

describe('classificação do erro real do Supabase', () => {
  it('tempo esgotado, sem conexão, sem permissão, erro no servidor', () => {
    expect(classificarErro({ code: '57014', message: 'canceling statement due to statement timeout' })).toMatchObject({ motivo: 'tempo esgotado', codigo: '57014', tentavel: true });
    expect(classificarErro({ message: 'x' }, 504).motivo).toBe('tempo esgotado');
    expect(classificarErro(new TypeError('Failed to fetch'))).toMatchObject({ motivo: 'sem conexão', tentavel: true });
    expect(classificarErro({ code: '42501', message: 'permission denied for table movimentos' }, 403)).toMatchObject({ motivo: 'sem permissão', tentavel: false });
    expect(classificarErro({ message: 'Internal Server Error' }, 500)).toMatchObject({ motivo: 'erro no servidor', status: 500 });
    expect(mensagemDeCarga('os lançamentos de 11/2026', TIMEOUT.error)).toBe('Não foi possível carregar os lançamentos de 11/2026: tempo esgotado.');
  });
  it('"função ausente" só quando a função não existe (timeout/500 não contam)', () => {
    expect(funcaoAusente({ code: 'PGRST202', message: 'Could not find the function public.resumo_mes_movimentos' })).toBe(true);
    expect(funcaoAusente({ code: '42883', message: 'function resumo_mes_movimentos(text) does not exist' })).toBe(true);
    expect(funcaoAusente(TIMEOUT.error, 500)).toBe(false);
    expect(funcaoAusente({ message: 'Internal Server Error' }, 500)).toBe(false);
  });
});

describe('novas tentativas automáticas (1 s e 3 s)', () => {
  it('falha duas vezes e na terceira dá certo: sem erro para a tela', async () => {
    let n = 0;
    await expect(comTentativas(async () => { n++; if (n < 3) throw TIMEOUT.error; return 'ok'; })).resolves.toBe('ok');
    expect(n).toBe(3);
  });
  it('três falhas: desiste com o motivo; sem permissão não repete', async () => {
    let n = 0;
    await expect(comTentativas(async () => { n++; throw TIMEOUT.error; })).rejects.toMatchObject({ motivo: 'tempo esgotado' });
    expect(n).toBe(3);
    n = 0;
    await expect(comTentativas(async () => { n++; throw { code: '42501', message: 'permission denied' }; })).rejects.toMatchObject({ motivo: 'sem permissão' });
    expect(n).toBe(1);
  });
  it('esperas reais de 1 s e 3 s entre as tentativas', async () => {
    vi.useFakeTimers();
    let n = 0;
    const p = comTentativas(async () => { n++; if (n < 3) throw TIMEOUT.error; return 'ok'; }, [1000, 3000]);
    await vi.advanceTimersByTimeAsync(999); expect(n).toBe(1);
    await vi.advanceTimersByTimeAsync(1); expect(n).toBe(2);
    await vi.advanceTimersByTimeAsync(2999); expect(n).toBe(2);
    await vi.advanceTimersByTimeAsync(1); expect(n).toBe(3);
    await expect(p).resolves.toBe('ok');
  });
});

describe('cache compartilhado (store)', () => {
  it('lançamentos do mês: timeout nas duas primeiras tentativas, ok na terceira; trocar de tela não busca de novo', async () => {
    // 1ª tentativa: as 3 consultas do mês (campo, nulo, vazio) falham por timeout; 2ª idem; 3ª dão certo.
    sb.respostas = [TIMEOUT, TIMEOUT, TIMEOUT, TIMEOUT, TIMEOUT, TIMEOUT, vazio, vazio, vazio];
    await useStore.getState().carregarPeriodo('competencia', '2026-11');
    expect(useStore.getState().periodos['competencia:2026-11']).toMatchObject({ status: 'ok' });
    const antes = sb.chamadas.length;
    await useStore.getState().carregarPeriodo('competencia', '2026-11'); // outra tela pede o mesmo mês/filtro
    expect(sb.chamadas.length).toBe(antes);
  });
  it('três falhas: status "erro" com o motivo resumido (não fica "0 lançamentos" como se tivesse carregado)', async () => {
    sb.respostas = Array(9).fill(TIMEOUT);
    await useStore.getState().carregarPeriodo('competencia', '2026-11');
    expect(useStore.getState().periodos['competencia:2026-11']).toMatchObject({ status: 'erro', motivo: 'tempo esgotado', erro: 'Não foi possível carregar os lançamentos de 11/2026: tempo esgotado.' });
  });
  it('resumo do mês: timeout da função do banco NÃO troca para o cálculo pesado pelo resto da sessão', async () => {
    sb.respostas = [TIMEOUT, TIMEOUT, TIMEOUT];
    await useStore.getState().carregarResumo('competencia', 'pagamento', '2026-11');
    expect(useStore.getState().resumos['resumo:competencia:pagamento:2026-11']).toMatchObject({ status: 'erro', motivo: 'tempo esgotado' });
    expect(sb.chamadas).toEqual(['rpc:resumo_mes_movimentos', 'rpc:resumo_mes_movimentos', 'rpc:resumo_mes_movimentos']); // nenhuma leitura da tabela
  });
});

describe('aviso único com "Tentar de novo"', () => {
  it('mostra o motivo das cargas que a tela aberta usa e tenta de novo ao clicar', async () => {
    useStore.setState({
      emUso: ['competencia:2026-11'],
      periodos: { 'competencia:2026-11': { status: 'erro', movimentos: [], erro: 'Não foi possível carregar os lançamentos de 11/2026: tempo esgotado.', motivo: 'tempo esgotado' },
        'competencia:2026-09': { status: 'erro', movimentos: [], erro: 'erro de outra tela' } },
    } as any);
    render(<AvisoErroCarga />);
    expect(screen.getByRole('alert').textContent).toContain('Não foi possível carregar os lançamentos de 11/2026: tempo esgotado.');
    expect(screen.getByRole('alert').textContent).not.toContain('erro de outra tela'); // mês que nenhuma tela aberta usa
    sb.respostas = [vazio, vazio, vazio];
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    await vi.waitFor(() => expect(useStore.getState().periodos['competencia:2026-11']!.status).toBe('ok'));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('números: esqueleto ao carregar, "—" depois de erro', () => {
  it('nunca R$ 0,00 / 0 enquanto carrega ou após erro', () => {
    const { container: c1 } = render(<p>{formatoCarga({ carregando: true })(0)}</p>);
    expect(c1.querySelector('[data-esqueleto]')).toBeTruthy();
    expect(c1.textContent).not.toContain('0,00');
    cleanup();
    const { container: c2 } = render(<p>{formatoCarga({ erro: 'tempo esgotado' })(0, String)}</p>);
    expect(c2.textContent).toBe('—');
    cleanup();
    const { container: c3 } = render(<p>{formatoCarga({})(1234.5)}</p>);
    expect(c3.textContent).toMatch(/1\.234,50/);
  });
});
