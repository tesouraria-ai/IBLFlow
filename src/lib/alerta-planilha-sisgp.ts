// Leitura do alerta de planilha SISGP parada no banco (servidor). Cada aba é lida à parte (Promise.allSettled): uma leitura
// que falhar só tira aquela aba da conta; se todas falharem, não há alerta.
import { alertaPlanilhaParada, carregarLeiturasDoMes, SEM_ALERTA_PLANILHA, FONTES_PLANILHA_SISGP, type AlertaPlanilhaSisgp, type FontePlanilhaSisgp, type RegistroLeituraPlanilha } from './planilha-sisgp-parada';

export async function lerAlertaPlanilhaSisgpDb(db: any, mes: string, agora: Date, tipos: Record<FontePlanilhaSisgp, string>): Promise<AlertaPlanilhaSisgp> {
  try {
    const lidas = await Promise.allSettled(FONTES_PLANILHA_SISGP.map(f => carregarLeiturasDoMes(db, tipos[f], mes)));
    const porFonte: Partial<Record<FontePlanilhaSisgp, RegistroLeituraPlanilha[]>> = {};
    lidas.forEach((r, i) => { if (r.status === 'fulfilled') porFonte[FONTES_PLANILHA_SISGP[i]!] = r.value; });
    if (!Object.keys(porFonte).length) return SEM_ALERTA_PLANILHA;
    return alertaPlanilhaParada({ porFonte, agora });
  } catch {
    return SEM_ALERTA_PLANILHA;
  }
}
