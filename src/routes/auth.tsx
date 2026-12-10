import { createFileRoute, useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { oauthReturnPath } from "@/lib/oauth-return-path";
import { mascararTelefone, paraE164, SENHA_MINIMA } from "@/lib/telefone";
import { mensagemErroLogin } from "@/lib/conexao";
import { criarPrimeiroAdmin, existeAdmin } from "@/lib/primeiro-acesso.functions";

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

const logo = (
  <h1 className="flex items-center h-11" data-logo>
    <span className="font-display text-2xl font-bold tracking-tight text-foreground">IBLFlow</span>
  </h1>
);

/** Mostra o erro do login; nos erros que não são de rede nem de senha, inclui o código do servidor
 *  (ex.: phone_provider_disabled) para o diagnóstico, sem expor dados do usuário. */
function avisarErroLogin(erro: unknown) {
  const e = (erro ?? {}) as { status?: number; code?: string; message?: string };
  console.error("[login] falha ao entrar", { status: e.status, code: e.code, message: e.message });
  const detalhe = [e.code, e.status ? `HTTP ${e.status}` : ""].filter(Boolean).join(" · ");
  const mensagem = mensagemErroLogin(erro);
  if (detalhe && e.code !== "invalid_credentials" && e.status !== 400) toast.error(mensagem, { description: `Código: ${detalhe}` });
  else toast.error(mensagem);
}

export function AuthPage() {
  const navigate = useNavigate();
  const { next } = useSearch({ strict: false }) as { next?: string };
  const destino = next ? oauthReturnPath(next) : "/app";
  const ir = () => { if (destino.startsWith("/.lovable/")) window.location.href = destino; else navigate({ to: destino as "/app", replace: true }); };
  const verificarAdmin = useServerFn(existeAdmin);
  const cadastrarPrimeiroAdmin = useServerFn(criarPrimeiroAdmin);
  const [telefone, setTelefone] = useState("");
  const [senha, setSenha] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [semAdmin, setSemAdmin] = useState(false);
  const [primeiroAcesso, setPrimeiroAcesso] = useState(false);
  const [nome, setNome] = useState("");
  const [telefoneNovo, setTelefoneNovo] = useState("");
  const [senhaNova, setSenhaNova] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [criando, setCriando] = useState(false);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => { if (data.user) ir(); });
  }, [navigate]);

  useEffect(() => {
    let ativo = true;
    verificarAdmin()
      .then((resultado) => { if (ativo) setSemAdmin(resultado?.existe === false); })
      .catch(() => { if (ativo) setSemAdmin(false); });
    return () => { ativo = false; };
  }, []);

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    const phone = paraE164(telefone);
    if (!phone) { toast.error("Informe um celular válido: (XX) XXXXX-XXXX."); return; }
    if (!senha) { toast.error("Informe a senha."); return; }
    setCarregando(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({ phone, password: senha });
      // Rede (sem internet / sem resposta) ≠ telefone ou senha errados ≠ outros erros do servidor.
      if (error) { avisarErroLogin(error); return; }
      ir();
    } catch (erro) {
      avisarErroLogin(erro);
    } finally {
      setCarregando(false);
    }
  };

  const voltarAoLogin = (telefonePreenchido = "") => {
    setSemAdmin(false);
    setPrimeiroAcesso(false);
    setTelefone(telefonePreenchido);
    setSenha("");
  };

  const enviarPrimeiroAcesso = async (e: React.FormEvent) => {
    e.preventDefault();
    if (nome.trim().length < 2) { toast.error("Informe o nome."); return; }
    const phone = paraE164(telefoneNovo);
    if (!phone) { toast.error("Informe um celular válido: (XX) XXXXX-XXXX."); return; }
    if (senhaNova.length < SENHA_MINIMA) { toast.error(`A senha precisa ter pelo menos ${SENHA_MINIMA} caracteres.`); return; }
    if (confirmacao !== senhaNova) { toast.error("As senhas não conferem."); return; }
    setCriando(true);
    try {
      await cadastrarPrimeiroAdmin({ data: { nome: nome.trim(), telefone: phone, senha: senhaNova, confirmacao } });
      toast.success("Administrador criado. Entre com o telefone e a senha.");
      voltarAoLogin(telefoneNovo);
      setNome("");
      setTelefoneNovo("");
      setSenhaNova("");
      setConfirmacao("");
    } catch (erro) {
      const mensagem = erro instanceof Error ? erro.message : String(erro);
      toast.error(mensagem);
      if (mensagem.includes("Já existe um administrador")) voltarAoLogin();
    } finally {
      setCriando(false);
    }
  };

  if (primeiroAcesso) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-4">
        <form onSubmit={enviarPrimeiroAcesso} className="w-full max-w-sm bg-card border rounded-xl shadow-sm p-6 space-y-4" noValidate>
          {logo}
          <p className="text-sm text-muted-foreground">Primeiro acesso: cadastre o administrador do ConciliaFlow. Esta opção só aparece enquanto não houver administrador.</p>
          <label className="block text-sm space-y-1"><span>Nome</span>
            <input required autoComplete="name" value={nome} onChange={e => setNome(e.target.value)} className="field" aria-label="Nome" />
          </label>
          <label className="block text-sm space-y-1"><span>Telefone</span>
            <input type="tel" inputMode="numeric" required autoComplete="tel-national" placeholder="(XX) XXXXX-XXXX" value={telefoneNovo}
              onChange={e => setTelefoneNovo(mascararTelefone(e.target.value))} className="field" aria-label="Telefone" />
          </label>
          <label className="block text-sm space-y-1"><span>Senha</span>
            <input type="password" required autoComplete="new-password" value={senhaNova} onChange={e => setSenhaNova(e.target.value)} className="field" aria-label="Senha" />
          </label>
          <label className="block text-sm space-y-1"><span>Confirmar senha</span>
            <input type="password" required autoComplete="new-password" value={confirmacao} onChange={e => setConfirmacao(e.target.value)} className="field" aria-label="Confirmar senha" />
          </label>
          <button disabled={criando} className="w-full py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium disabled:opacity-60">
            {criando ? "Aguarde..." : "Criar administrador"}
          </button>
          <button type="button" onClick={() => { setPrimeiroAcesso(false); }} className="block mx-auto text-xs text-primary underline">Voltar para entrar</button>
        </form>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <form onSubmit={enviar} className="w-full max-w-sm bg-card border rounded-xl shadow-sm p-6 space-y-4" noValidate>
        {/* Logo oficial (já traz o nome ConciliaFlow): texto escuro no tema claro e texto branco no tema escuro, como o fundo do card. */}
        {logo}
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
        {semAdmin && <button type="button" onClick={() => setPrimeiroAcesso(true)} className="block mx-auto text-xs text-primary underline">Criar primeiro administrador</button>}
      </form>
    </div>
  );
}
