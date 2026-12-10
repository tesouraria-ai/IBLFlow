import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";

export const Route = createFileRoute("/_authenticated/app")({
  head: () => ({
    meta: [
      { title: "Painel - IBLFlow" },
      { name: "description", content: "Conciliação bancária e gestão financeira do IBLFlow." },
      { property: "og:title", content: "Painel - IBLFlow" },
      { property: "og:description", content: "Conciliação bancária e gestão financeira do IBLFlow." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AppShell,
});
