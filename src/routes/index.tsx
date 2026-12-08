import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "ConciliaFlow - Conciliação Bancária" },
      { name: "description", content: "Sistema de conciliação bancária e gestão financeira empresarial" },
      { property: "og:title", content: "ConciliaFlow - Conciliação Bancária" },
      { property: "og:description", content: "Sistema de conciliação bancária e gestão financeira empresarial" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  beforeLoad: () => {
    throw redirect({ to: "/app" });
  },
});
