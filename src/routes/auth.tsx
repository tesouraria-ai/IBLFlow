import { createFileRoute, useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { oauthReturnPath } from "@/lib/oauth-return-path";
import { mascararTelefone, paraE164 } from "@/lib/telefone";
import { mensagemErroLogin } from "@/lib/conexao";

export const Route = createFileRoute("/auth")({
  validateSearch: (s: Record<string, unknown>): { next?: string } => ({ next: typeof s["next"] === "string" ? s["next"] : undefined }),
  head: () => ({
    meta: [
      { title: "Entrar - ConciliaFlow" },
      { name: "description", content: "Acesso restrito ao ConciliaFlow para usuários cadastrados pelo administrador." },
      { property: "og:title", content: "Entrar - ConciliaFlow" },
      { property: "og:description", content: "Acesso restrito ao ConciliaFlow para usuários cadastrados pelo administrador." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

export function AuthPage() {
  const navigate = useNavigate();
  const { next } = useSearch({ strict: false }) as { next?: string };
  const destino = next ? oauthReturnPath(next) : "/app";
  const ir = () => { if (destino.startsWith("/.lovable/")) window.location.href = destino; else navigate({ to: destino as "/app", replace: true }); };
  const [telefone, setTelefone] = useState("");
  const [senha, setSenha] = useState("");
  const [carregando, setCarregando] = useState(false);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => { if (data.user) ir(); });
  }, [navigate]);

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    const phone = paraE164(telefone);
    if (!phone) { toast.error("Informe um celular válido: (XX) XXXXX-XXXX."); return; }
    if (!senha) { toast.error("Informe a senha."); return; }
    setCarregando(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({ phone, password: senha });
      // Rede (sem internet / sem resposta) ≠ telefone ou senha errados ≠ outros erros do servidor.
      if (error) { toast.error(mensagemErroLogin(error)); return; }
      ir();
    } catch (erro) {
      toast.error(mensagemErroLogin(erro));
    } finally {
      setCarregando(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <form onSubmit={enviar} className="w-full max-w-sm bg-card border rounded-xl shadow-sm p-6 space-y-4" noValidate>
        {/* Logo oficial (já traz o nome ConciliaFlow): texto escuro no tema claro e texto branco no tema escuro, como o fundo do card. */}
        <h1 className="flex items-center h-11" data-logo>
          <img src="/brand/logo.svg" alt="ConciliaFlow" className="h-11 w-auto max-w-full object-contain dark:hidden" />
          <img src="/brand/logo-dark.svg" alt="ConciliaFlow" className="h-11 w-auto max-w-full object-contain hidden dark:block" />
        </h1>
        <p className="text-sm text-muted-foreground">Entre com o telefone e a senha cadastrados pelo administrador.</p>
        <label className="block text-sm space-y-1"><span>Telefone</span>
          <input type="tel" inputMode="numeric" required autoComplete="tel-national" placeholder="(XX) XXXXX-XXXX" value={telefone}
            onChange={e => setTelefone(mascararTelefone(e.target.value))} className="field" aria-label="Telefone" />
        </label>
        <label className="block text-sm space-y-1"><span>Senha</span>
          <input type="password" required autoComplete="current-password" value={senha} onChange={e => setSenha(e.target.value)} className="field" aria-label="Senha" />
        </label>
        <button disabled={carregando} className="w-full py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium disabled:opacity-60">
          {carregando ? "Aguarde..." : "Entrar"}
        </button>
        <p className="text-xs text-muted-foreground text-center">O acesso é criado pelo administrador. Esqueceu a senha? Peça ao administrador para redefini-la.</p>
      </form>
    </div>
  );
}
