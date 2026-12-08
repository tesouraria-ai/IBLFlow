import { createFileRoute } from '@tanstack/react-router';
import { HTML_PAINEL } from '@/lib/painel-tela';

// Painel de status (fora do login). A página não traz dados: chama /api/painel/status com o ?token= da URL.
export const Route = createFileRoute('/painel')({
  server: {
    handlers: {
      GET: () => new Response(HTML_PAINEL, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' } }),
    },
  },
});
