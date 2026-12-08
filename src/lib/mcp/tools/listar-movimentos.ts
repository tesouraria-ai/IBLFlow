import { defineTool, ToolError } from "@lovable.dev/mcp-js";
import { z } from "zod";
import type { Json } from "@/integrations/supabase/types";
import { supabaseForUser } from "../supabase";

export default defineTool({
  name: "listar_movimentos",
  title: "Listar movimentos",
  description: "Lista os movimentos financeiros (lançamentos) mais recentes do ConciliaFlow, com paginação.",
  inputSchema: {
    limite: z.number().int().min(1).max(200).default(50).describe("Quantidade máxima de movimentos (1-200)."),
    deslocamento: z.number().int().min(0).default(0).describe("Quantos movimentos pular (paginação)."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ limite, deslocamento }, ctx) => {
    if (!ctx.isAuthenticated()) throw new ToolError("Não autenticado.");
    const { data, error } = await supabaseForUser(ctx)
      .from("movimentos")
      .select("id, dados, updated_at")
      .order("updated_at", { ascending: false })
      .range(deslocamento, deslocamento + limite - 1);
    if (error) throw new ToolError(error.message);
    const movimentos = (data ?? []).map((r) => ({ id: r.id, dados: r.dados as Json, atualizado_em: r.updated_at }));
    return {
      content: [{ type: "text", text: JSON.stringify(movimentos) }],
      structuredContent: { movimentos },
    };
  },
});
