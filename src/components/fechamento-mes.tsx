import { useCallback, useEffect, useState } from 'react';
import { Lock, LockOpen } from 'lucide-react';
import { toast } from 'sonner';
import { useIsAdmin } from '@/hooks/use-is-admin';
import { fecharMes, listarMesesFechados, reabrirMes, type MesFechado } from '@/lib/meses-fechados';

const nome = (c: string) => `${c.slice(5, 7)}/${c.slice(0, 4)}`;

/** Situação da competência (aberta/fechada) e, para administradores, "Fechar mês" / "Reabrir mês" com confirmação. */
export function FechamentoMes({ competencia }: { competencia: string }) {
  const isAdmin = useIsAdmin();
  const [estado, setEstado] = useState<{ disponivel: boolean; meses: MesFechado[] } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const carregar = useCallback(() => {
    listarMesesFechados().then(setEstado).catch(() => setEstado({ disponivel: true, meses: [] }));
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  if (!estado) return null;
  if (!estado.disponivel) {
    return isAdmin ? <p className="text-xs text-muted-foreground">Fechamento de mês disponível depois que a migração de meses fechados for aplicada no banco.</p> : null;
  }
  const fechado = estado.meses.find(m => m.competencia === competencia);
  const agir = async (acao: 'fechar' | 'reabrir') => {
    const pergunta = acao === 'fechar'
      ? `Fechar a competência ${nome(competencia)}? Depois disso só administradores poderão lançar, alterar ou excluir lançamentos dela.`
      : `Reabrir a competência ${nome(competencia)}? Os lançamentos dela voltam a poder ser alterados por todos os usuários.`;
    if (!window.confirm(pergunta)) return;
    setOcupado(true);
    try {
      if (acao === 'fechar') await fecharMes(competencia); else await reabrirMes(competencia);
      toast.success(acao === 'fechar' ? `Competência ${nome(competencia)} fechada.` : `Competência ${nome(competencia)} reaberta.`);
      carregar();
    } catch (e: any) {
      toast.error(e?.message ?? 'Não foi possível concluir.');
    } finally {
      setOcupado(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm" aria-label={`Situação da competência ${nome(competencia)}`}>
      {fechado
        ? <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-muted text-foreground"><Lock className="w-3.5 h-3.5" /> Competência {nome(competencia)} fechada em {new Date(fechado.fechado_em).toLocaleDateString('pt-BR')}</span>
        : <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-muted text-muted-foreground"><LockOpen className="w-3.5 h-3.5" /> Competência {nome(competencia)} aberta</span>}
      {isAdmin && (fechado
        ? <button type="button" disabled={ocupado} onClick={() => agir('reabrir')} className="px-3 py-1.5 rounded-lg border text-sm hover:bg-muted disabled:opacity-60">Reabrir mês</button>
        : <button type="button" disabled={ocupado} onClick={() => agir('fechar')} className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-sm disabled:opacity-60">Fechar mês</button>)}
    </div>
  );
}
