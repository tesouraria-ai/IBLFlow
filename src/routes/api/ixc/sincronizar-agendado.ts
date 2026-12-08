import { createFileRoute } from '@tanstack/react-router';
import { tratarSincronizacaoAgendada } from '@/lib/ixc-agenda-endpoint';
import type { Buscar } from '@/lib/ixc';

export const Route = createFileRoute('/api/ixc/sincronizar-agendado')({
  server: {
    handlers: {
      POST: async ({ request }) => tratarSincronizacaoAgendada(request, { env: process.env, buscar: fetch as unknown as Buscar }),
    },
  },
});
