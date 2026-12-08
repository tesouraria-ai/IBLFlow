import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const sb = vi.hoisted(() => ({ resposta: null as any, lanca: null as any }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: {
    getUser: async () => ({ data: { user: null } }),
    signInWithPassword: async () => { if (sb.lanca) throw sb.lanca; return sb.resposta; },
  } },
}));
const toasts = vi.hoisted(() => ({ erros: [] as string[] }));
vi.mock('sonner', () => ({ toast: { error: (m: string) => { toasts.erros.push(m); }, success: () => {} } }));
const nav = vi.hoisted(() => ({ ir: vi.fn() }));
vi.mock('@tanstack/react-router', async (orig) => ({ ...(await orig<typeof import('@tanstack/react-router')>()), useNavigate: () => nav.ir, useSearch: () => ({}) }));

import { AuthError, AuthApiError, AuthRetryableFetchError } from '@supabase/auth-js';
import { AuthPage } from '@/routes/auth';
import { AvisoConexao } from '@/components/aviso-conexao';
import { _reiniciarConexao, aoReconectar, definirVerificador, MSG_CREDENCIAL, MSG_ERRO_LOGIN, MSG_SEM_CONEXAO, tipoErroLogin, useConexao, verificarServidor } from '@/lib/conexao';

async function entrar() {
  render(<AuthPage />);
  fireEvent.change(screen.getByLabelText('Telefone'), { target: { value: '99981539438' } });
  fireEvent.change(screen.getByLabelText('Senha'), { target: { value: 'segredo' } });
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  await waitFor(() => expect(toasts.erros.length + nav.ir.mock.calls.length).toBeGreaterThan(0));
}

describe('Login · mensagem conforme o erro', () => {
  // Estado "online" fixo: sem isto, num ambiente de teste que se diz offline (navigator.onLine = false) toda mensagem
  // vira "Sem conexão" e falham os testes de credencial errada, outros erros e regra pura.
  let online: ReturnType<typeof vi.spyOn> | null = null;
  beforeEach(() => {
    cleanup(); toasts.erros = []; nav.ir.mockClear(); sb.resposta = null; sb.lanca = null;
    online = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
  });
  afterEach(() => { online?.mockRestore(); online = null; });
  it('erro de rede (AuthRetryableFetchError) mostra a mensagem de conexão, não a de senha', async () => {
    sb.resposta = { data: {}, error: new AuthRetryableFetchError('Failed to fetch', 0) };
    await entrar();
    expect(toasts.erros).toEqual([MSG_SEM_CONEXAO]);
  });
  it('falha de fetch lançada (sem resposta do servidor) também é conexão', async () => {
    sb.lanca = new TypeError('Failed to fetch');
    await entrar();
    expect(toasts.erros).toEqual([MSG_SEM_CONEXAO]);
  });
  it('credencial errada (400 / invalid_credentials) mostra "Telefone ou senha incorretos."', async () => {
    sb.resposta = { data: {}, error: new AuthApiError('Invalid login credentials', 400, 'invalid_credentials') };
    await entrar();
    expect(toasts.erros).toEqual([MSG_CREDENCIAL]);
    expect(nav.ir).not.toHaveBeenCalled();
  });
  it('outros erros do servidor: mensagem genérica; validação do telefone e sucesso sem mudança', async () => {
    sb.resposta = { data: {}, error: new AuthApiError('Too many requests', 429, 'over_request_rate_limit') };
    await entrar();
    expect(toasts.erros).toEqual([MSG_ERRO_LOGIN]);
    cleanup(); toasts.erros = [];
    sb.resposta = { data: { user: { id: 'u' } }, error: null };
    await entrar();
    expect(toasts.erros).toEqual([]);
    expect(nav.ir).toHaveBeenCalled();
    cleanup(); toasts.erros = [];
    render(<AuthPage />);
    fireEvent.change(screen.getByLabelText('Telefone'), { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(toasts.erros).toEqual(['Informe um celular válido: (XX) XXXXX-XXXX.']);
  });
  it('regra pura: sem status HTTP é rede; navegador offline é rede', () => {
    expect(tipoErroLogin(new AuthError('erro sem status'))).toBe('rede');
    expect(tipoErroLogin(new AuthApiError('Invalid login credentials', 400, 'invalid_credentials'), false)).toBe('rede');
    expect(tipoErroLogin(new AuthApiError('x', 500, 'unexpected_failure'))).toBe('outro');
  });
});

// ---------- Estado da conexão: barra superior e faixa usam o mesmo estado ----------
function Barra() { const { estado } = useConexao(); return <span data-testid="indicador">{estado}</span>; }
const indicador = () => screen.getByTestId('indicador').textContent;
const offline = () => vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);

describe('Estado da conexão (indicador e faixa)', () => {
  beforeEach(() => { cleanup(); _reiniciarConexao(); });

  it('primeira renderização é "conectado" mesmo com navigator.onLine = false (sem diferença de hidratação)', async () => {
    const espiao = offline();
    try {
      const { renderToString } = await import('react-dom/server');
      expect(renderToString(<Barra />)).toContain('conectado');
      expect(renderToString(<AvisoConexao />)).toBe('');
      const vistos: string[] = [];
      function Sonda() { const { estado } = useConexao(); vistos.push(estado); return null; }
      render(<Sonda />);
      expect(vistos[0]).toBe('conectado');
      await waitFor(() => expect(vistos.at(-1)).toBe('sem_conexao')); // lido só depois de montar
    } finally { espiao.mockRestore(); }
  });

  it('navigator.onLine true, mas a verificação com o servidor falha: "Sem conexão" (indicador e faixa juntos)', async () => {
    definirVerificador(async () => false);
    render(<><Barra /><AvisoConexao /></>);
    await waitFor(() => expect(indicador()).toBe('sem_conexao'));
    expect(screen.getByRole('alert').textContent).toContain('Sem conexão: os dados podem estar desatualizados.');
  });

  it('evento offline: "Sem conexão" imediatamente, sem esperar a verificação', async () => {
    const verif = vi.fn(async () => true);
    definirVerificador(verif);
    render(<><Barra /><AvisoConexao /></>);
    await waitFor(() => expect(verif).toHaveBeenCalledTimes(1));
    act(() => { window.dispatchEvent(new Event('offline')); });
    expect(indicador()).toBe('sem_conexao');
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(verif).toHaveBeenCalledTimes(1);
  });

  it('volta online com verificação bem-sucedida: "Reconectando" → "Conectado", "Conexão restabelecida" por 4 s e recarga', async () => {
    let liberar: (ok: boolean) => void = () => {};
    definirVerificador(() => new Promise<boolean>(r => { liberar = r; }));
    const recarga = vi.fn();
    aoReconectar(recarga);
    render(<><Barra /><AvisoConexao /></>);
    await act(async () => { liberar(true); }); // primeira verificação
    act(() => { window.dispatchEvent(new Event('offline')); });
    expect(indicador()).toBe('sem_conexao');
    act(() => { window.dispatchEvent(new Event('online')); });
    expect(indicador()).toBe('reconectando'); // verificação em andamento depois da falha
    expect(screen.getByRole('alert').textContent).toContain('Reconectando');
    await act(async () => { liberar(true); });
    expect(indicador()).toBe('conectado');
    expect(screen.getByRole('status').textContent).toContain('Conexão restabelecida');
    expect(recarga).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(document.querySelector('[data-aviso-conexao]')).toBeNull(), { timeout: 5000 });
  }, 10000);

  it('verificação em andamento quando a conexão cai: o resultado dela não volta a "Conectado"', async () => {
    let liberar: (ok: boolean) => void = () => {};
    definirVerificador(() => new Promise<boolean>(r => { liberar = r; }));
    render(<Barra />);
    act(() => { window.dispatchEvent(new Event('offline')); });
    await act(async () => { liberar(true); });
    expect(indicador()).toBe('sem_conexao');
  });

  it('verificação a cada 30 s e ao voltar o foco; ao desmontar, os ouvintes são removidos', async () => {
    vi.useFakeTimers();
    const verif = vi.fn(async () => true);
    definirVerificador(verif);
    const remove = vi.spyOn(window, 'removeEventListener');
    try {
      const { unmount } = render(<Barra />);
      expect(verif).toHaveBeenCalledTimes(1);
      await act(async () => {}); // termina a primeira verificação
      await act(async () => { vi.advanceTimersByTime(30_000); });
      expect(verif).toHaveBeenCalledTimes(2);
      await act(async () => {});
      await act(async () => { window.dispatchEvent(new Event('focus')); });
      expect(verif).toHaveBeenCalledTimes(3);
      unmount();
      expect(remove.mock.calls.map(([t]) => t)).toEqual(expect.arrayContaining(['online', 'offline', 'focus']));
      await act(async () => { vi.advanceTimersByTime(60_000); });
      expect(verif).toHaveBeenCalledTimes(3); // monitor parado
    } finally { vi.useRealTimers(); remove.mockRestore(); }
  });
});

describe('Verificação com o servidor (GET /auth/v1/health, timeout de 5 s)', () => {
  it('resposta do servidor conta como contato; erro de rede e timeout contam como falha', async () => {
    const chamadas: any[] = [];
    const ok = vi.fn(async (url: any, init: any) => { chamadas.push([url, init]); return new Response('', { status: 200 }); });
    expect(await verificarServidor(ok as any, 'https://exemplo.supabase.co/auth/v1/health', 'chave')).toBe(true);
    expect(chamadas[0][0]).toBe('https://exemplo.supabase.co/auth/v1/health');
    expect(chamadas[0][1]).toMatchObject({ method: 'GET', headers: { apikey: 'chave' } });
    expect(await verificarServidor((async () => { throw new TypeError('Failed to fetch'); }) as any, 'https://x/auth/v1/health')).toBe(false);
    vi.useFakeTimers();
    try {
      const pendente = verificarServidor((() => new Promise(() => {})) as any, 'https://x/auth/v1/health', '', 5000);
      await vi.advanceTimersByTimeAsync(5000);
      expect(await pendente).toBe(false); // timeout = falha
    } finally { vi.useRealTimers(); }
  });
});
