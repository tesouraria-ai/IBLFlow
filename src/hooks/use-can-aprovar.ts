import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { usuarioAtual } from '@/lib/usuario-atual';
import { useAcessoStore } from '@/hooks/use-acesso';

/** Papéis que podem aprovar ou recusar pagamentos. */
export const PAPEIS_APROVACAO = ['admin', 'aprovador'] as const;

/**
 * Consulta no banco se o usuário logado tem papel admin OU aprovador.
 * Só controla a exibição e uma checagem prévia no cliente: a regra real é a política de INSERT de aprovacoes_pagamento.
 */
export async function consultarPodeAprovar(): Promise<boolean> {
  const user = await usuarioAtual();
  if (!user) return false;
  for (const papel of PAPEIS_APROVACAO) {
    // "aprovador" ainda não está no tipo gerado (enum app_role); enquanto não existir no banco, o RPC devolve erro → false.
    const { data, error } = await supabase.rpc('has_role', { _user_id: user.id, _role: papel as any });
    if (!error && data) return true;
  }
  return false;
}

/** true para papel admin OU aprovador. */
export function useCanAprovar() {
  // Papéis já lidos pelo AppShell ao abrir (useCarregarAcesso): sem nova consulta. Sem eles, consulta o banco.
  const base = useAcessoStore(s => s.base);
  const [pode, setPode] = useState(false);
  useEffect(() => {
    if (base) return;
    let ativo = true;
    consultarPodeAprovar().then(v => { if (ativo) setPode(v); }).catch(() => { if (ativo) setPode(false); });
    return () => { ativo = false; };
  }, [!!base]); // eslint-disable-line react-hooks/exhaustive-deps
  return base ? base.isAdmin || !!base.aprovador : pode;
}
