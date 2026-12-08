import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';

// Usuários sintéticos do Auth (com telefone e e-mail, que nunca podem sair do servidor).
const ANA = '11111111-2222-4333-8444-555555555555';
const SEM_NOME = 'ab5a32ba-9999-4999-8999-999999999999';
const USUARIOS = [
  { id: ANA, email: 'ana.teste@exemplo.com', phone: '5599999990001', user_metadata: { nome: 'Ana Teste' }, created_at: '2026-01-01' },
  { id: SEM_NOME, email: 'sem.nome@exemplo.com', phone: '5599999990002', user_metadata: {}, created_at: '2026-01-01' },
];

const srv = vi.hoisted(() => ({ temAcesso: true, handlers: [] as any[], chamadasLista: 0, registros: [] as any[] }));
vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => {
    const b: any = { middleware: () => b, inputValidator: (v: any) => { b.v = v; return b; },
      handler: (h: any) => { const fn = (arg?: any) => h({ context: { userId: ANA, supabase: { rpc: async () => ({ data: srv.temAcesso, error: null }) } }, data: b.v ? b.v(arg?.data) : arg?.data }); srv.handlers.push(fn); return fn; } };
    return b;
  },
}));
vi.mock('@/integrations/supabase/auth-middleware', () => ({ requireSupabaseAuth: {} }));
vi.mock('@/integrations/supabase/client.server', () => ({
  supabaseAdmin: { auth: { admin: { listUsers: async () => { srv.chamadasLista++; return { data: { users: USUARIOS }, error: null }; } } } },
}));
vi.mock('@/lib/auditoria', async orig => ({
  ...(await orig<typeof import('@/lib/auditoria')>()),
  buscarHistorico: async () => ({ disponivel: true, registros: srv.registros }),
  buscarImportacao: async () => null,
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({}) } }));

import { listarNomesUsuarios, nomesPorContato } from '@/lib/nomes-usuarios.functions';
import { nomesDosContatos, paraNomes, rotuloQuem, rotuloUsuarioId } from '@/lib/nomes-usuarios';
import { limparCacheNomesUsuarios } from '@/hooks/use-nomes-usuarios';
import { HistoricoLancamento } from '@/components/historico-lancamento';

beforeEach(() => { cleanup(); srv.temAcesso = true; srv.chamadasLista = 0; srv.registros = []; limparCacheNomesUsuarios(); });

describe('função do servidor: só id e nome', () => {
  it('lista devolve só id e nome (sem telefone, e-mail ou outros campos)', async () => {
    const lista: any[] = await (listarNomesUsuarios as any)();
    expect(lista).toEqual([{ id: ANA, nome: 'Ana Teste' }, { id: SEM_NOME, nome: '' }]);
    const texto = JSON.stringify(lista);
    expect(texto).not.toMatch(/@|5599999990|phone|email|telefone|created/);
    for (const u of lista) expect(Object.keys(u).sort()).toEqual(['id', 'nome']);
  });
  it('sem acesso ao app (tem_acesso falso): recusa', async () => {
    srv.temAcesso = false;
    await expect((listarNomesUsuarios as any)()).rejects.toThrow('Sem acesso ao app.');
    await expect((nomesPorContato as any)({ data: { contatos: ['ana.teste@exemplo.com'] } })).rejects.toThrow('Sem acesso ao app.');
  });
  it('por contato: só o nome, só para o que foi pedido; e-mail desconhecido não volta', async () => {
    const r = await (nomesPorContato as any)({ data: { contatos: ['ana.teste@exemplo.com', 'outro@exemplo.com', 'sem.nome@exemplo.com'] } });
    expect(r).toEqual({ 'ana.teste@exemplo.com': 'Ana Teste' });
    expect(JSON.stringify(r)).not.toMatch(/sem\.nome|outro|5599/);
  });
  it('paraNomes e nomesDosContatos (puras)', () => {
    expect(paraNomes(USUARIOS)).toEqual([{ id: ANA, nome: 'Ana Teste' }, { id: SEM_NOME, nome: '' }]);
    expect(nomesDosContatos(USUARIOS, ['ANA.TESTE@exemplo.com', '(99) 99999-0001'])).toEqual({ 'ANA.TESTE@exemplo.com': 'Ana Teste', '(99) 99999-0001': 'Ana Teste' });
  });
});

describe('rótulos', () => {
  const nomes = { [ANA]: 'Ana Teste' };
  it('id → nome; sem nome → "usuário <id curto>"', () => {
    expect(rotuloUsuarioId(ANA, nomes)).toBe('Ana Teste');
    expect(rotuloUsuarioId(SEM_NOME, nomes)).toBe('usuário ab5a32ba');
  });
  it('quem: e-mail de usuário → nome; texto que não é usuário fica igual', () => {
    expect(rotuloQuem('ana.teste@exemplo.com', nomes, { 'ana.teste@exemplo.com': 'Ana Teste' })).toBe('Ana Teste');
    expect(rotuloQuem('smoke299@exemplo.com', nomes, {})).toBe('smoke299@exemplo.com');
    expect(rotuloQuem('IXC', nomes)).toBe('IXC');
    expect(rotuloQuem(ANA, nomes)).toBe('Ana Teste');
  });
});

describe('Histórico do lançamento', () => {
  const abrir = async () => {
    render(<HistoricoLancamento id="mov-1" titulo="Teste" />);
    fireEvent.click(screen.getByRole('button', { name: 'Histórico do lançamento Teste' }));
    return screen.findByRole('dialog');
  };
  it('nome no lugar do id; sem nome: id curto; "Conciliado por" com e-mail vira nome; IXC e servidor iguais; lista lida uma vez', async () => {
    srv.registros = [
      { id: 1, acao: 'UPDATE', usuario_id: ANA, criado_em: '2026-11-10T10:00:00Z', antes: { status: 'pendente' }, depois: { status: 'conciliado', conciliadoPor: 'ana.teste@exemplo.com' } },
      { id: 2, acao: 'UPDATE', usuario_id: SEM_NOME, criado_em: '2026-11-10T09:00:00Z', antes: { item: 'a' }, depois: { item: 'b', conciliadoPor: 'smoke299@exemplo.com' } },
      { id: 3, acao: 'INSERT', usuario_id: null, criado_em: '2026-11-10T08:00:00Z', antes: null, depois: { valor: 10, alteradoPor: 'IXC', ixc: { em: 'x' } } },
      { id: 4, acao: 'INSERT', usuario_id: null, criado_em: '2026-11-10T07:00:00Z', antes: null, depois: { valor: 10 } },
    ];
    const dlg = await abrir();
    await waitFor(() => expect(within(dlg).getAllByText(/^por /).map(e => e.textContent)).toEqual(['por Ana Teste', 'por usuário ab5a32ba', 'por IXC', 'por servidor']));
    await waitFor(() => expect(within(dlg).getAllByText('Ana Teste').length).toBeGreaterThan(0)); // Conciliado por: e-mail → nome
    expect(within(dlg).getByText('smoke299@exemplo.com')).toBeTruthy();                     // não é usuário do app: texto mantido
    expect(dlg.textContent).not.toContain('ana.teste@exemplo.com');
    cleanup();
    await abrir();
    await waitFor(() => expect(screen.getAllByText(/^por /)[0]!.textContent).toBe('por Ana Teste'));
    expect(srv.chamadasLista).toBe(2); // 1 da lista de nomes (cache na sessão) + 1 da consulta do e-mail; reabrir não busca de novo
  });
});
