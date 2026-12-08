import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { usuarioAtual } from '@/lib/usuario-atual';
import { useIsAdmin } from '@/hooks/use-is-admin';
import { useAcessoStore } from '@/hooks/use-acesso';
import { carregarCargoDoUsuario, perfilDeAcoes, type Cargo, type PerfilAcoes } from '@/lib/cargos';

/** Perfil das ações de pagamento do usuário logado (Contas a Pagar): administrador; senão papel (aprovador?) + cargo
 *  (usuarios_cargos). Erro na leitura → analista (o perfil com menos ações de gestão). */
export function usePerfilAcoes(): { perfil: PerfilAcoes; cargo: Cargo | null } {
  const isAdmin = useIsAdmin();
  const [estado, setEstado] = useState<{ perfil: PerfilAcoes; cargo: Cargo | null }>({ perfil: 'analista', cargo: null });
  useEffect(() => {
    if (isAdmin) return;
    let ativo = true;
    (async () => {
      try {
        const user = await usuarioAtual();
        if (!user) return;
        // Papel aprovador: o que o AppShell já leu (useCarregarAcesso); sem ele, consulta o banco.
        const base = useAcessoStore.getState().base;
        const aprovador = base && base.userId === user.id ? !!base.aprovador
          : (await (supabase as any).rpc('has_role', { _user_id: user.id, _role: 'aprovador' })).data;
        const cargo = await carregarCargoDoUsuario(user.id);
        if (ativo) setEstado({ perfil: perfilDeAcoes(aprovador ? 'aprovador' : 'user', cargo), cargo });
      } catch { /* sem leitura: analista */ }
    })();
    return () => { ativo = false; };
  }, [isAdmin]);
  return isAdmin ? { perfil: 'admin', cargo: estado.cargo } : estado;
}
