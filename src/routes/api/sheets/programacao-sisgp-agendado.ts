import { createFileRoute } from '@tanstack/react-router';
import { tratarProgramacaoSisgpAgendada } from '@/lib/programacao-sisgp-endpoint';

export const Route = createFileRoute('/api/sheets/programacao-sisgp-agendado')({
  server: {
    handlers: {
      POST: async ({ request }) => tratarProgramacaoSisgpAgendada(request, { env: process.env, fetchFn: fetch }),
    },
  },
});
