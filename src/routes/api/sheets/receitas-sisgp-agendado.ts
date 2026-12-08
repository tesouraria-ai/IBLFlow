import { createFileRoute } from '@tanstack/react-router';
import { tratarReceitasSisgpAgendada } from '@/lib/receitas-sisgp-endpoint';

export const Route = createFileRoute('/api/sheets/receitas-sisgp-agendado')({
  server: {
    handlers: {
      POST: async ({ request }) => tratarReceitasSisgpAgendada(request, { env: process.env, fetchFn: fetch }),
    },
  },
});
