import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { usuarioAtual } from '@/lib/usuario-atual';
import { exibirTelefone } from '@/lib/telefone';
import { useAcessoStore } from '@/hooks/use-acesso';

/** Indica se o usuário logado é administrador (só controla a exibição). Usa o papel que o AppShell já leu do banco ao
 *  abrir (useCarregarAcesso); sem ele (testes, telas fora do AppShell), consulta o banco. */
export function useIsAdmin() {
  const base = useAcessoStore(s => s.base);
  const [isAdmin, setIsAdmin] = useState(false);
  useEffect(() => {
    if (base) return;
    let ativo = true;
    // Falha na consulta (ou sem sessão): continua "não administrador" (só controla a exibição).
    usuarioAtual().then(async user => {
      if (!user) return;
      const { data } = await supabase.rpc('has_role', { _user_id: user.id, _role: 'admin' });
      if (ativo) setIsAdmin(!!data);
    }).catch(() => {});
    return () => { ativo = false; };
  }, [!!base]); // eslint-disable-line react-hooks/exhaustive-deps
  return base ? base.isAdmin : isAdmin;
}

/** Identificação do usuário logado: email (acessos antigos) ou o telefone de acesso, formatado. */
export function useUserEmail() {
  const [email, setEmail] = useState<string | null>(null);
  useEffect(() => {
    usuarioAtual().then(user => setEmail(user?.email || (user?.phone ? exibirTelefone(user.phone) : null)));
  }, []);
  return email;
}

/** Nome para o cabeçalho: user_metadata.nome; sem nome, o telefone formatado (ou o email, nos acessos antigos). */
export function nomeDeExibicao(user: { user_metadata?: Record<string, unknown> | null; phone?: string | null; email?: string | null } | null | undefined): string | null {
  if (!user) return null;
  const nome = String(user.user_metadata?.nome ?? '').trim();
  if (nome) return nome;
  if (user.phone) return exibirTelefone(user.phone);
  return user.email || null;
}

/** Nome do usuário logado (para o cabeçalho). */
export function useNomeUsuario() {
  const [nome, setNome] = useState<string | null>(null);
  useEffect(() => {
    let ativo = true;
    usuarioAtual().then(user => { if (ativo) setNome(nomeDeExibicao(user as any)); });
    return () => { ativo = false; };
  }, []);
  return nome;
}
