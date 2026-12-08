import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";

export const Route = createFileRoute("/_authenticated/app")({
  head: () => ({
    meta: [
      { title: "Painel - ConciliaFlow" },
      { name: "description", content: "Conciliação bancária e gestão financeira do ConciliaFlow." },
      { property: "og:title", content: "Painel - ConciliaFlow" },
      { property: "og:description", content: "Conciliação bancária e gestão financeira do ConciliaFlow." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AppShell,
});
