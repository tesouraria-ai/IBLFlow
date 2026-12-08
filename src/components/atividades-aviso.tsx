import { useEffect, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Bell } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useIsAdmin } from '@/hooks/use-is-admin';
import { avisoDispensadoHoje, dispensarAvisoHoje } from '@/lib/atividades-banco';
import { hojeSP, rotuloPrazo, textoContagem, type Situacao } from '@/lib/atividades';
import { useAtividades, useResumoAtividades } from '@/lib/atividades-store';
import { cn } from '@/lib/utils';

const chaveDaSessao = (dia: string) => `cf-atividades-aviso-${dia}`;

/**
 * Aviso ao entrar no app (não só na aba Atividades): atrasadas ou dentro do prazo de aviso. Por enquanto, só administrador.
 * Aparece uma vez por sessão e dia. "Lembrar depois" grava o dia no banco (notificacoes_lidas), então não volta hoje.
 */
export function AvisoAtividades() {
  const isAdmin = useIsAdmin();
  const carregar = useAtividades(s => s.carregar);
  const carregado = useAtividades(s => s.carregado);
  const resumo = useResumoAtividades();
  const navigate = useNavigate();
  const [aberto, setAberto] = useState(false);
  const hoje = hojeSP();

  useEffect(() => {
    if (isAdmin) carregar();
  }, [isAdmin, carregar]);

  useEffect(() => {
    if (!isAdmin || !carregado || resumo.total === 0) return;
    if (sessionStorage.getItem(chaveDaSessao(hoje))) return;
    let vivo = true;
    avisoDispensadoHoje(hoje)
      .then(dispensado => { if (vivo && !dispensado) setAberto(true); })
      .catch(() => { /* sem o aviso, o sino continua mostrando a contagem */ });
    return () => { vivo = false; };
  }, [isAdmin, carregado, resumo.total, hoje]);

  if (!isAdmin) return null;

  const marcarSessao = () => sessionStorage.setItem(chaveDaSessao(hoje), '1');
  const fechar = () => { marcarSessao(); setAberto(false); };
  const lembrarDepois = async () => {
    marcarSessao();
    setAberto(false);
    try {
      await dispensarAvisoHoje(hoje);
    } catch (e: any) {
      toast.error(e?.message ?? 'Não foi possível guardar o aviso.');
    }
  };
  const verMinhas = () => {
    marcarSessao();
    setAberto(false);
    navigate({ to: '/atividades', search: { filtro: 'atrasadas' } });
  };

  return (
    <Dialog open={aberto} onOpenChange={v => { if (!v) fechar(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <span className="w-12 h-12 rounded-2xl bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-300 flex items-center justify-center mb-1">
            <Bell className="w-6 h-6" aria-hidden="true" />
          </span>
          <DialogTitle className="text-xl">Olá! Você tem pendências</DialogTitle>
          <DialogDescription>
            {textoContagem(resumo.atrasadas, resumo.vencem)}. Que tal começar pelas atrasadas?
          </DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col gap-2 max-h-[40vh] overflow-y-auto">
          {resumo.itens.slice(0, 8).map(p => {
            const sit: Situacao = p.situacao;
            return (
              <li key={p.id} className="flex items-center gap-3 rounded-xl border border-border/70 bg-muted/40 px-3.5 py-2.5">
                <span className={cn('w-2.5 h-2.5 rounded-full shrink-0', sit === 'atrasada' ? 'bg-red-600' : 'bg-amber-600')} aria-hidden="true" />
                <span className="flex-1 min-w-0 text-sm font-semibold truncate">{p.titulo}</span>
                <span className={cn('text-xs font-semibold px-2 py-1 rounded-full whitespace-nowrap',
                  sit === 'atrasada' ? 'bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300' : 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300')}>
                  {rotuloPrazo(p.prazo, hoje, false)}
                </span>
              </li>
            );
          })}
          {resumo.itens.length > 8 && <li className="text-xs text-muted-foreground px-1">+ {resumo.itens.length - 8} outras</li>}
        </ul>
        <DialogFooter className="flex-col-reverse sm:flex-row gap-2">
          <Button variant="outline" onClick={lembrarDepois}>Lembrar depois</Button>
          <Button onClick={verMinhas}>Ver minhas demandas</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Sino do topo do app (administrador): mostra a mesma contagem em qualquer tela e abre a aba Atividades. */
export function SinoAtividades({ aoAbrir }: { aoAbrir: () => void }) {
  const isAdmin = useIsAdmin();
  const resumo = useResumoAtividades();
  if (!isAdmin) return null;
  const rotulo = resumo.total ? `Atividades: ${resumo.total} pendentes` : 'Atividades: nenhuma pendência';
  return (
    <button
      type="button"
      onClick={aoAbrir}
      title={rotulo}
      aria-label={rotulo}
      className="relative p-2 hover:bg-muted rounded-lg"
    >
      <Bell className="w-5 h-5 text-muted-foreground" aria-hidden="true" />
      {resumo.total > 0 && (
        <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center" data-sino-atividades>
          {resumo.total}
        </span>
      )}
    </button>
  );
}
