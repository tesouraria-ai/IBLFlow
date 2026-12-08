import { createFileRoute } from '@tanstack/react-router';
import { tratarCobrancaBaixasAgendada } from '@/lib/cobranca-baixas-endpoint';

export const Route = createFileRoute('/api/sheets/cobranca-baixas-agendado')({
  server: {
    handlers: {
      POST: async ({ request }) => tratarCobrancaBaixasAgendada(request, { env: process.env }),
    },
  },
});
