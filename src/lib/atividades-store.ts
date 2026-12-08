// Estado da aba Atividades compartilhado com o sino (topo), o aviso ao abrir e a própria tela. Carrega uma vez por
// abertura do app (só administrador) e recarrega após cada gravação.
import { useMemo } from 'react';
import { create } from 'zustand';
import { carregarDemandas, carregarFeriados, carregarPessoas, type Pessoa } from './atividades-banco';
import { hojeSP, pendenciasDe, type Demanda, type Feriado } from './atividades';

type Estado = {
  carregado: boolean;
  carregando: boolean;
  erro: string | null;
  demandas: Demanda[];
  feriados: Feriado[];
  pessoas: Pessoa[];
  analistas: string[];
  carregar: () => Promise<void>;
};

let pedidoEmCurso: Promise<void> | null = null;

export const useAtividades = create<Estado>((set) => ({
  carregado: false,
  carregando: false,
  erro: null,
  demandas: [],
  feriados: [],
  pessoas: [],
  analistas: [],
  carregar: () => {
    if (pedidoEmCurso) return pedidoEmCurso;
    set({ carregando: true });
    pedidoEmCurso = Promise.all([carregarDemandas(), carregarFeriados(), carregarPessoas()])
      .then(([demandas, feriados, { pessoas, analistas }]) => {
        set({ demandas, feriados, pessoas, analistas, carregado: true, erro: null });
      })
      .catch((e: any) => {
        set({ erro: e?.message ?? 'Não foi possível carregar as atividades.' });
      })
      .finally(() => {
        set({ carregando: false });
        pedidoEmCurso = null;
      });
    return pedidoEmCurso;
  },
}));

/** Pendências de hoje (sino e aviso). Recalcula quando as demandas mudam. */
export function useResumoAtividades() {
  const demandas = useAtividades(s => s.demandas);
  const analistas = useAtividades(s => s.analistas);
  const carregado = useAtividades(s => s.carregado);
  return useMemo(() => {
    const itens = pendenciasDe(demandas, analistas, hojeSP());
    const atrasadas = itens.filter(i => i.situacao === 'atrasada').length;
    return { carregado, total: itens.length, atrasadas, vencem: itens.length - atrasadas, itens };
  }, [demandas, analistas, carregado]);
}
