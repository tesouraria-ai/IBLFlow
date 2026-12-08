import { useEffect } from 'react';
import { create } from 'zustand';
import { supabase } from '@/integrations/supabase/client';
import { ACESSO_TOTAL, calcularAcesso, carregarGruposEVinculos, restricaoDoAcesso, type Acesso, type GrupoAcesso, type Vinculo } from '@/lib/acesso';
import { definirEmpresasLiberadas } from '@/lib/utils';

type EstadoAcesso = {
  carregado: boolean;
  acesso: Acesso;
  /** Muda quando as empresas liberadas mudam (as telas são redesenhadas). */
  versao: number;
  erro?: string;
  base?: { userId: string; isAdmin: boolean; aprovador?: boolean; grupos: GrupoAcesso[]; vinculos: Vinculo[]; naoConfigurado: boolean };
  aplicar: (acesso: Acesso, base?: EstadoAcesso['base']) => void;
};

const mesmaRestricao = (a: Acesso, b: Acesso) => JSON.stringify(restricaoDoAcesso(a)) === JSON.stringify(restricaoDoAcesso(b));

export const useAcessoStore = create<EstadoAcesso>((set, get) => ({
  carregado: false,
  acesso: ACESSO_TOTAL,
  versao: 0,
  aplicar: (acesso, base) => {
    definirEmpresasLiberadas(restricaoDoAcesso(acesso));
    const mudou = !get().carregado || !mesmaRestricao(get().acesso, acesso);
    set(s => ({ carregado: true, acesso, erro: undefined, base: base ?? s.base, versao: mudou ? s.versao + 1 : s.versao }));
  },
}));

/** Recalcula com a hora atual (prazo vence sozinho). */
export function recalcularAcesso(agora: Date = new Date()) {
  const { base, aplicar } = useAcessoStore.getState();
  if (!base) return;
  if (base.naoConfigurado) { aplicar({ ...ACESSO_TOTAL, naoConfigurado: true }); return; }
  aplicar(calcularAcesso({ isAdmin: base.isAdmin, aprovador: base.aprovador, grupos: base.grupos, vinculos: base.vinculos, userId: base.userId, agora }));
}

/** Carrega o acesso do usuário logado (no AppShell) e recalcula de minuto em minuto. */
export function useCarregarAcesso() {
  useEffect(() => {
    let ativo = true;
    (async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) { useAcessoStore.getState().aplicar({ ...ACESSO_TOTAL, todas: false, semAcesso: true }); return; }
        const { data: admin } = await supabase.rpc('has_role', { _user_id: user.id, _role: 'admin' });
        if (admin) { useAcessoStore.getState().aplicar(calcularAcesso({ isAdmin: true, grupos: [], vinculos: [] }), { userId: user.id, isAdmin: true, grupos: [], vinculos: [], naoConfigurado: false }); return; }
        // Aprovador: lê todas as empresas (como o administrador); a escrita continua com as regras do banco.
        const { data: aprovador } = await supabase.rpc('has_role', { _user_id: user.id, _role: 'aprovador' as any });
        if (!ativo) return;
        if (aprovador) { useAcessoStore.getState().aplicar(calcularAcesso({ isAdmin: false, aprovador: true, grupos: [], vinculos: [] }), { userId: user.id, isAdmin: false, aprovador: true, grupos: [], vinculos: [], naoConfigurado: false }); return; }
        const r = await carregarGruposEVinculos();
        if (!ativo) return;
        useAcessoStore.setState({ base: { userId: user.id, isAdmin: false, ...r } });
        recalcularAcesso();
      } catch (e: any) {
        // Erro ao ler os acessos: não libera empresas (sem acesso) até conseguir ler.
        if (ativo) { useAcessoStore.getState().aplicar({ ...ACESSO_TOTAL, todas: false, semAcesso: true }); useAcessoStore.setState({ erro: e?.message ?? 'Não foi possível ler os acessos.' }); }
      }
    })();
    const relogio = setInterval(() => recalcularAcesso(), 60_000);
    return () => { ativo = false; clearInterval(relogio); };
  }, []);
}

export const useAcesso = () => useAcessoStore(s => s.acesso);
