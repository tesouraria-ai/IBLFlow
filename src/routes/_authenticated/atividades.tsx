import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";

type BuscaAtividades = { filtro?: "atrasadas" };

export const Route = createFileRoute("/_authenticated/atividades")({
  validateSearch: (busca: Record<string, unknown>): BuscaAtividades =>
    busca.filtro === "atrasadas" ? { filtro: "atrasadas" } : {},
  head: () => ({
    meta: [
      { title: "Atividades - ConciliaFlow" },
      { name: "description", content: "Demandas e lembretes da equipe de conciliação." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: RotaAtividades,
});

function RotaAtividades() {
  const { filtro } = Route.useSearch();
  return <AppShell paginaInicial="atividades" filtroInicial={filtro} />;
}
