import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { TrocaSenhaObrigatoria } from "@/components/troca-senha-obrigatoria";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    const { data } = await supabase.auth.getUser();
    if (!data.user) throw redirect({ to: "/auth" });
  },
  component: () => <TrocaSenhaObrigatoria><Outlet /></TrocaSenhaObrigatoria>,
});
