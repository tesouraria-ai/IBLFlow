import { createFileRoute } from '@tanstack/react-router';
import { tratarExportacaoAgendada } from '@/lib/exportacao-sheets-endpoint';

export const Route = createFileRoute('/api/sheets/exportar-agendado')({
  server: {
    handlers: {
      POST: async ({ request }) => tratarExportacaoAgendada(request, { env: process.env, fetchFn: fetch }),
    },
  },
});
