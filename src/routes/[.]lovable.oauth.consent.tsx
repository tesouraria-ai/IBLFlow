import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";

type Detalhes = { client?: { name?: string; redirect_uri?: string } ; scope?: string; redirect_url?: string; redirect_to?: string } | null;
type OAuthApi = {
  getAuthorizationDetails: (id: string) => Promise<{ data: Detalhes; error: { message: string } | null }>;
  approveAuthorization: (id: string) => Promise<{ data: Detalhes; error: { message: string } | null }>;
  denyAuthorization: (id: string) => Promise<{ data: Detalhes; error: { message: string } | null }>;
};
const oauth = () => (supabase.auth as unknown as { oauth: OAuthApi }).oauth;

export const Route = createFileRoute("/.lovable/oauth/consent")({
  ssr: false,
  head: () => ({ meta: [{ title: "Autorizar acesso - ConciliaFlow" }, { name: "description", content: "Autorize o acesso de aplicativos à sua conta ConciliaFlow." }, { property: "og:title", content: "Autorizar acesso - ConciliaFlow" }, { property: "og:description", content: "Autorize o acesso de aplicativos à sua conta ConciliaFlow." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }, { name: "robots", content: "noindex" }] }),
  validateSearch: (s: Record<string, unknown>) => ({
    authorization_id: typeof s["authorization_id"] === "string" ? s["authorization_id"] : "",
  }),
  beforeLoad: async ({ search, location }) => {
    if (!search.authorization_id) throw new Error("Pedido de autorização inválido ou ausente.");
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw redirect({ to: "/auth", search: { next: location.pathname + location.searchStr } });
  },
  loader: async ({ location }) => {
    const id = new URLSearchParams(location.search).get("authorization_id")!;
    const { data, error } = await oauth().getAuthorizationDetails(id);
    if (error) throw new Error(error.message);
    const imediato = data?.redirect_url ?? data?.redirect_to;
    if (imediato && !data?.client) throw redirect({ href: imediato });
    const { data: u } = await supabase.auth.getUser();
    return { details: data, conta: u.user?.email ?? u.user?.phone ?? "" };
  },
  component: Consent,
  errorComponent: ({ error }) => (
    <main className="min-h-screen flex items-center justify-center p-4">
      <div className="max-w-sm bg-card border rounded-xl p-6 text-sm">
        Não foi possível carregar este pedido de autorização: {error instanceof Error ? error.message : String(error)}
      </div>
    </main>
  ),
});

function Consent() {
  const { details, conta } = Route.useLoaderData();
  const { authorization_id } = Route.useSearch();
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const cliente = details?.client?.name ?? "um aplicativo";

  async function decidir(aprovar: boolean) {
    setBusy(true);
    setErro(null);
    const { data, error } = aprovar ? await oauth().approveAuthorization(authorization_id) : await oauth().denyAuthorization(authorization_id);
    if (error) { setBusy(false); setErro(error.message); return; }
    const destino = data?.redirect_url ?? data?.redirect_to;
    if (!destino) { setBusy(false); setErro("O servidor de autorização não retornou um endereço de retorno."); return; }
    window.location.href = destino;
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-background p-4">
      <div className="w-full max-w-md bg-card border rounded-xl shadow-sm p-6 space-y-4">
        <h1 className="font-display text-xl font-bold">Conectar {cliente} ao ConciliaFlow</h1>
        {conta && <p className="text-sm text-muted-foreground">Conta conectada: {conta}</p>}
        <p className="text-sm">{cliente} poderá consultar suas contas bancárias e movimentos do ConciliaFlow em seu nome.</p>
        {details?.client?.redirect_uri && <p className="text-xs text-muted-foreground break-all">Retorno: {details.client.redirect_uri}</p>}
        <p className="text-xs text-muted-foreground">Isso não ignora as permissões do ConciliaFlow.</p>
        {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
        <div className="flex gap-2">
          <button disabled={busy} onClick={() => decidir(true)} className="flex-1 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium disabled:opacity-60">Autorizar</button>
          <button disabled={busy} onClick={() => decidir(false)} className="flex-1 py-2 rounded-lg border text-sm font-medium disabled:opacity-60">Cancelar conexão</button>
        </div>
      </div>
    </main>
  );
}
