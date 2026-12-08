import { Loader2 } from 'lucide-react';

/** Indicador de carregamento do app: ícone grande e o texto abaixo, no centro.
 *  - telaInteira: centro da tela (carregamento inicial do app).
 *  - padrão: camada fixa sobre a janela, com o cartão no centro, por cima do conteúdo e sem bloquear cliques. Não ocupa
 *    espaço no layout (não empurra nem puxa o cabeçalho das telas); m-0! anula a margem do space-y-6 da tela,
 *    que encolheria a camada e tiraria o cartão do centro.
 *  Só apresentação: aparece quando `ativo` (o mesmo "carregando" de cada tela). */
export function IndicadorCarregamento({ ativo = true, texto = 'Carregando…', telaInteira = false }: { ativo?: boolean; texto?: string; telaInteira?: boolean }) {
  if (!ativo) return null;
  const corpo = (
    <div role="status" aria-live="polite" data-indicador-carregamento
      className="flex flex-col items-center gap-3 rounded-xl border bg-card/95 px-8 py-6 shadow-lg backdrop-blur-sm">
      <Loader2 className="h-12 w-12 animate-spin text-primary" aria-hidden="true" />
      <p className="text-sm font-medium text-muted-foreground">{texto}</p>
    </div>
  );
  if (telaInteira) return <div className="min-h-screen flex items-center justify-center bg-background" data-carregando-tela>{corpo}</div>;
  return (
    <div className="fixed inset-0 z-50 m-0! flex items-center justify-center pointer-events-none" data-carregando-conteudo>
      {corpo}
    </div>
  );
}
