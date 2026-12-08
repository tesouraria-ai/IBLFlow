import { createFileRoute } from '@tanstack/react-router';
import { tratarPainelStatus } from '@/lib/painel-status';

// Painel de status somente leitura (token PAINEL_TOKEN). Outros métodos: 405.
const tratar = ({ request }: { request: Request }) => tratarPainelStatus(request, { env: process.env });

export const Route = createFileRoute('/api/painel/status')({
  server: {
    handlers: { GET: tratar, POST: tratar, PUT: tratar, PATCH: tratar, DELETE: tratar },
  },
});
