import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { KeyRound, LogOut } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { precisaTrocarSenha } from '@/lib/troca-senha';
import { AlterarSenhaForm } from '@/components/alterar-senha-dialog';

/** Antes de entrar no sistema: se o administrador exigiu a troca (user_metadata.trocarSenha), mostra só a troca de
 *  senha. A gravação da nova senha limpa a marca; depois disso o sistema abre normalmente. */
export function TrocaSenhaObrigatoria({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [estado, setEstado] = useState<'verificando' | 'trocar' | 'liberado'>('verificando');
  useEffect(() => {
    let ativo = true;
    supabase.auth.getUser()
      .then(({ data }) => { if (ativo) setEstado(precisaTrocarSenha(data.user as any) ? 'trocar' : 'liberado'); })
      .catch(() => { if (ativo) setEstado('liberado'); });
    return () => { ativo = false; };
  }, []);
  if (estado === 'liberado') return <>{children}</>;
  if (estado === 'verificando') return <div className="min-h-screen bg-background" aria-busy="true" />;
  const sair = async () => { await supabase.auth.signOut(); navigate({ to: '/auth', replace: true }); };
  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4" data-troca-obrigatoria>
      <div className="w-full max-w-md rounded-xl border bg-card p-6 space-y-4 shadow-sm">
        <div className="space-y-1">
          <h1 className="text-lg font-semibold inline-flex items-center gap-2"><KeyRound className="w-5 h-5" />Troque sua senha</h1>
          <p className="text-sm text-muted-foreground">O administrador pediu que você troque a senha antes de continuar.</p>
        </div>
        <AlterarSenhaForm obrigatoria onConcluir={() => setEstado('liberado')} />
        <button type="button" onClick={sair} className="text-sm text-muted-foreground hover:underline inline-flex items-center gap-1"><LogOut className="w-4 h-4" />Sair</button>
      </div>
    </div>
  );
}
