// Banner "planilha do SISGP não atualizada" (Configurações, Importação, Calendário e Conciliação). Só leitura: os registros
// de execução das importações do mês atual (campos mínimos). Qualquer falha devolve "sem alerta": o banner nunca quebra
// a tela. Módulo separado de exportacao-sheets.functions (os testes das telas simulam aquele módulo por inteiro).
import { createServerFn } from '@tanstack/react-start';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { competenciaDoMes, mesDeReferencia } from './exportacao-sheets';
import { TIPO_EXECUCAO_RECEITAS_SISGP } from './receitas-sisgp-run';
import { TIPO_EXECUCAO_DESPESAS_SISGP } from './despesas-sisgp-run';
import { TIPO_EXECUCAO_PROGRAMACAO_SISGP } from './programacao-sisgp-run';
import { lerAlertaPlanilhaSisgpDb } from './alerta-planilha-sisgp';

export const lerAlertaPlanilhaSisgp = createServerFn({ method: 'GET' })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const agora = new Date();
    return lerAlertaPlanilhaSisgpDb(context.supabase, competenciaDoMes(mesDeReferencia(agora)), agora, {
      receitas: TIPO_EXECUCAO_RECEITAS_SISGP, despesas: TIPO_EXECUCAO_DESPESAS_SISGP, programacao: TIPO_EXECUCAO_PROGRAMACAO_SISGP,
    });
  });
