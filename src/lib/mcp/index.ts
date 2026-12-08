import { auth, defineMcp } from "@lovable.dev/mcp-js";
import listarContas from "./tools/listar-contas-bancarias";
import listarMovimentos from "./tools/listar-movimentos";

const projectRef = import.meta.env["VITE_SUPABASE_PROJECT_ID"] ?? "project-ref-unset";

export default defineMcp({
  name: "conciliaflow",
  title: "Conciliaflow",
  version: "0.1.0",
  instructions:
    "Ferramentas de leitura do ConciliaFlow (conciliação bancária). Valores em R$, datas DD/MM/AAAA. Use as ferramentas para consultar contas bancárias e movimentos financeiros do usuário conectado.",
  auth: auth.oauth.issuer({
    issuer: `https://${projectRef}.supabase.co/auth/v1`,
    acceptedAudiences: "authenticated",
  }),
  tools: [listarContas, listarMovimentos],
});
