// Tela → servidor: depois que o banco confirma a gravação ou a exclusão de um lançamento que é (ou era) "Ficha Sócio",
// pede ao servidor para acertar o crédito na ficha do sócio (src/lib/ficha-credito.functions.ts). Falha não desfaz o
// lançamento: avisa e a divergência aparece na Conferência em Fichas.
import { toast } from 'sonner';
import { ehContaFicha } from './socios';
import type { Movimento } from './types';

/** O lançamento é ou era "Ficha Sócio"? Então o crédito pode precisar de ajuste. */
export const tocaFichaSocio = (antes?: Partial<Movimento> | null, depois?: Partial<Movimento> | null) => ehContaFicha(antes?.banco) || ehContaFicha(depois?.banco);

const TEXTO: Record<string, string> = { criar: 'Crédito criado na ficha do sócio.', atualizar: 'Crédito ajustado na ficha do sócio.', remover: 'Crédito removido da ficha do sócio.' };

/** `anterior`: os dados do lançamento excluído (só para achar o crédito antigo da importação). */
export async function acompanharFichaSocio(id: string, anterior?: Partial<Movimento>): Promise<void> {
  try {
    const { sincronizarCreditoFicha } = await import('./ficha-credito.functions');
    const r = await sincronizarCreditoFicha({ data: { id: String(id), ...(anterior ? { anterior: anterior as Record<string, unknown> } : {}) } });
    if (r.aviso) toast.warning(r.aviso, { duration: 12000 });
    else if (TEXTO[r.acao]) toast.success(TEXTO[r.acao]);
  } catch (e) {
    console.error('[ficha sócio] crédito', id, e);
    toast.error(`Lançamento salvo, mas o crédito na ficha do sócio não foi ajustado: ${e instanceof Error ? e.message : 'erro'}. Confira em Fichas → Conferência.`, { duration: 12000 });
  }
}
