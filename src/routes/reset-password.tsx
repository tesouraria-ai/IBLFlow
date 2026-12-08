import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/reset-password")({
  head: () => ({
    meta: [
      { title: "Criar senha - ConciliaFlow" },
      { name: "description", content: "Defina sua senha de acesso ao ConciliaFlow." },
      { property: "og:title", content: "Criar senha - ConciliaFlow" },
      { property: "og:description", content: "Defina sua senha de acesso ao ConciliaFlow." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ResetPasswordPage,
});

function ResetPasswordPage() {
  const navigate = useNavigate();
  const [senha, setSenha] = useState("");
  const [confirma, setConfirma] = useState("");
  const [carregando, setCarregando] = useState(false);

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (senha.length < 8) { toast.error("A senha precisa ter pelo menos 8 caracteres."); return; }
    if (senha !== confirma) { toast.error("As senhas não conferem."); return; }
    setCarregando(true);
    const { error } = await supabase.auth.updateUser({ password: senha });
    setCarregando(false);
    if (error) { toast.error("Link expirado ou inválido. Peça um novo convite ou link."); return; }
    toast.success("Senha definida com sucesso.");
    navigate({ to: "/app", replace: true });
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <form onSubmit={salvar} className="w-full max-w-sm bg-card border rounded-xl shadow-sm p-6 space-y-4">
        <h1 className="font-display text-xl font-bold">Criar senha</h1>
        <p className="text-sm text-muted-foreground">Defina a senha que você vai usar para entrar no ConciliaFlow.</p>
        <label className="block text-sm space-y-1"><span>Nova senha</span>
          <input type="password" required autoComplete="new-password" value={senha} onChange={e => setSenha(e.target.value)} className="field" />
        </label>
        <label className="block text-sm space-y-1"><span>Confirmar senha</span>
          <input type="password" required autoComplete="new-password" value={confirma} onChange={e => setConfirma(e.target.value)} className="field" />
        </label>
        <button disabled={carregando} className="w-full py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium disabled:opacity-60">
          {carregando ? "Salvando..." : "Salvar senha"}
        </button>
      </form>
    </div>
  );
}
