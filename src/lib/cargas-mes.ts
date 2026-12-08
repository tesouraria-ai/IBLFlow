// Cargas extras dos totais de um mês (regra da Visão Geral, usada também pelo Comparativo): as cinco em paralelo.
// Cada uma que falha vale lista vazia, como a Visão Geral sempre fez (sem nova tentativa: os números não esperam), e
// marca `falhou` para a próxima tela que abrir o mês tentar de novo. O cliente do banco é importado aqui, uma vez, e
// passado às cinco cargas (importações sob demanda em paralelo travam no ambiente de testes).
import { carregarBaseDoAbatimento, carregarEmAbertoDoMes, carregarReceitasForaDoMes, carregarRetiradasDoMes, carregarTransferenciasDoMes, type CargasDoMes } from './resumo-mes';
import type { Movimento } from './types';
import { supabase } from '@/integrations/supabase/client';

export async function carregarCargasDoMes(mes: string): Promise<{ cargas: CargasDoMes; falhou: boolean }> {
  let falhou = false;
  const seguro = (nome: string, f: () => Promise<Partial<Movimento>[]>) => Promise.resolve().then(f).catch(e => { console.warn(`[totais do mês] ${nome}`, e); falhou = true; return [] as Partial<Movimento>[]; });
  const [transferencias, emAberto, receitasFora, baseAbatimento, retiradas] = await Promise.all([
    seguro('transferências', () => carregarTransferenciasDoMes(mes, supabase)),
    seguro('em aberto', () => carregarEmAbertoDoMes(mes, supabase)),
    seguro('depósitos / outras receitas', () => carregarReceitasForaDoMes(mes, supabase)),
    seguro('base do abatimento', () => carregarBaseDoAbatimento(mes, supabase)),
    seguro('retiradas', () => carregarRetiradasDoMes(mes, supabase)),
  ]);
  return { cargas: { transferencias, emAberto, receitasFora, baseAbatimento, retiradas }, falhou };
}
