import { defineTool, ToolError } from "@lovable.dev/mcp-js";
import type { Json } from "@/integrations/supabase/types";
import { supabaseForUser } from "../supabase";

export default defineTool({
  name: "listar_contas_bancarias",
  title: "Listar contas bancárias",
  description: "Lista as contas bancárias cadastradas no ConciliaFlow com seus dados (saldo, banco, filial).",
  inputSchema: {},
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async (_args, ctx) => {
    if (!ctx.isAuthenticated()) throw new ToolError("Não autenticado.");
    const { data, error } = await supabaseForUser(ctx).from("bancos").select("id, dados").order("id").limit(200);
    if (error) throw new ToolError(error.message);
    const contas = (data ?? []).map((r) => ({ id: r.id, dados: r.dados as Json }));
    return {
      content: [{ type: "text", text: JSON.stringify(contas) }],
      structuredContent: { contas },
    };
  },
});
