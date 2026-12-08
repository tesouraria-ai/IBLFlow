// Usuário logado, lido uma vez e compartilhado pelas telas (nome de quem grava, e-mail da exportação, papéis já lidos):
// antes cada hook e cada ação chamava supabase.auth.getUser(), uma requisição ao servidor de autenticação cada vez.
// Troca de sessão (entrar, sair, usuário alterado) descarta o valor guardado. Só para identificação e exibição: as regras
// de acesso continuam no banco (RLS) e nas funções do servidor.
import type { User } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';

// Guardado num símbolo global (e não só no módulo): os testes limpam o valor antes de cada caso (src/test/setup.ts) sem
// importar este módulo, que traz o cliente do banco.
const CHAVE = Symbol.for('conciliaflow.usuarioAtual');
const G = globalThis as any;
const guardada = (): Promise<User | null> | null => G[CHAVE] ?? null;
const guardar = (p: Promise<User | null> | null) => { G[CHAVE] = p; };
let ouvindo = false;

function ouvirSessao() {
  if (ouvindo) return;
  ouvindo = true;
  try {
    (supabase.auth as any)?.onAuthStateChange?.((evento: string) => {
      // Renovação do token não troca o usuário.
      if (evento !== 'TOKEN_REFRESHED' && evento !== 'INITIAL_SESSION') guardar(null);
    });
  } catch { /* sem escuta (testes): o valor só sai com limparUsuarioAtual */ }
}

/** Usuário logado (null sem sessão). Uma requisição por sessão; falha não fica guardada. */
export function usuarioAtual(): Promise<User | null> {
  ouvirSessao();
  let p = guardada();
  if (!p) {
    const nova: Promise<User | null> = Promise.resolve()
      .then(() => supabase.auth.getUser())
      .then(r => r?.data?.user ?? null);
    guardar(nova);
    nova.then(u => { if (!u && guardada() === nova) guardar(null); }, () => { if (guardada() === nova) guardar(null); });
    p = nova;
  }
  return p.catch(() => null);
}

export function limparUsuarioAtual() { guardar(null); }
