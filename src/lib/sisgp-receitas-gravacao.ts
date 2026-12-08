// Receitas do SISGP (caixa): leitura das receitas já existentes (período do arquivo, nos bancos de caixa) e gravação em
// lote. A prévia está em sisgp-receitas.ts; aqui só há leitura e escrita.
import { supabase } from '@/integrations/supabase/client';
import { lerPaginado } from './sisgp-gravacao';
import { BANCO_DEPOSITO_RECEITA, BANCO_DINHEIRO_RECEITA, dadosDaReceitaCaixa, type ExistenteReceita, type ItemReceitaCaixa } from './sisgp-receitas';
import type { GravacaoCancelamento } from './receitas-sisgp-sync';

const diaAposData = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** Receitas já no app nos bancos de caixa (Dinheiro e Depósitos Sistema) com data de pagamento no período. Só o período. */
export async function carregarReceitasCaixaExistentes(inicio: string, fim: string): Promise<ExistenteReceita[]> {
  // Margem de um dia para os dois lados (fuso): a comparação exata da data é feita no planejador.
  const de = diaAposData(inicio, -1);
  const ate = diaAposData(fim, 1);
  const linhas = await lerPaginado(() => (supabase.from('movimentos') as any)
    .select('id, dados')
    .eq('dados->>classificacao', 'RECEITAS')
    .in('dados->>banco', [BANCO_DINHEIRO_RECEITA, BANCO_DEPOSITO_RECEITA])
    .gte('dados->>dataPagamento', de).lte('dados->>dataPagamento', `${ate}~`));
  return linhas.map(r => {
    const d = (r.dados ?? {}) as Record<string, any>;
    return { id: String(r.id), banco: String(d.banco ?? ''), empresaNome: String(d.empresaNome ?? ''), dataPagamento: String(d.dataPagamento ?? '').slice(0, 10), valor: Number(d.valor ?? 0) };
  });
}

export type ResultadoReceitasCaixa = { lote: string; criadas: number; falhas: { id: string; motivo: string }[] };

/** Grava as receitas criadas pela prévia (com o lote, para "Desfazer lote"). Cada inserção confere o erro: uma falha
 *  não interrompe as outras e aparece na lista de falhas. */
export const TAMANHO_BLOCO_GRAVACAO = 500;

/** Cancelamentos, restaurações e dados de estorno das receitas SISGP. Cada atualização confere a versão lida (updated_at):
 *  se o lançamento mudou no meio, não é sobrescrito e aparece como falha. `ok` tem os ids gravados. */
export async function aplicarCancelamentosReceitasSisgp(gravar: GravacaoCancelamento[], agora: string, cliente: { from: (t: string) => any } = supabase): Promise<{ ok: Set<string>; falhas: { id: string; motivo: string }[] }> {
  const r = { ok: new Set<string>(), falhas: [] as { id: string; motivo: string }[] };
  const sb = cliente.from('movimentos') as any;
  for (const g of gravar) {
    const { data, error } = await sb.update({ dados: g.dados, updated_at: agora }).eq('id', g.id).eq('updated_at', g.versao).select('id');
    if (error) r.falhas.push({ id: g.id, motivo: 'não foi possível atualizar' });
    else if (!(data ?? []).length) r.falhas.push({ id: g.id, motivo: 'alterado no meio: não atualizado' });
    else r.ok.add(g.id);
  }
  return r;
}

/** Grava em blocos. Um bloco que falha é refeito linha a linha, para que só a linha com problema fique de fora. */
export async function aplicarReceitasCaixa(criar: ItemReceitaCaixa[], agora: string, cliente: { from: (t: string) => any } = supabase): Promise<ResultadoReceitasCaixa> {
  const lote = `lote-sisgp-rec-${agora.replace(/[^0-9]/g, '').slice(0, 14)}`;
  const r: ResultadoReceitasCaixa = { lote, criadas: 0, falhas: [] };
  const sb = cliente.from('movimentos') as any;
  const linhaDe = (item: ItemReceitaCaixa) => ({ id: item.id, dados: dadosDaReceitaCaixa(item, agora, lote), updated_at: agora });
  for (let i = 0; i < criar.length; i += TAMANHO_BLOCO_GRAVACAO) {
    const bloco = criar.slice(i, i + TAMANHO_BLOCO_GRAVACAO);
    const { error } = await sb.insert(bloco.map(linhaDe));
    if (!error) { r.criadas += bloco.length; continue; }
    for (const item of bloco) {
      const { error: e1 } = await sb.insert(linhaDe(item));
      if (e1) r.falhas.push({ id: item.id, motivo: 'não foi possível criar' });
      else r.criadas++;
    }
  }
  return r;
}
