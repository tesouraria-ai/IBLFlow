// Aprovação de pagamentos. Entram os lançamentos marcados "Enviado ao banco" em Contas a Pagar (o mesmo campo:
// dados.marcadoPagamento). A aprovação NÃO fica dentro de dados do lançamento: cada aprovação/recusa é uma linha em
// aprovacoes_pagamento (histórico, só inclusão), com uma fotografia do que foi aprovado. Se depois o analista mudar
// valor, vencimento, conta ou dados para pagamento, a aprovação deixa de valer (status efetivo volta a "pendente") e a
// diferença aparece no histórico. Só administrador aprova ou recusa (RLS e tela).
import { lerPorChave } from './leitura-por-chave';
import type { Movimento } from './types';
import { supabase } from '@/integrations/supabase/client';
import { consultarPodeAprovar } from '@/hooks/use-can-aprovar';
import { valorLancamento } from './utils';
import { type EventoAprovacao, type LinhaAprovacao, decisoes, SemPermissaoAprovacao, nomeParaRegistro, totaisAprovacao, type Soma } from './aprovacoes-regras';
export * from './aprovacoes-regras';
const cent = (v: number) => Math.round((Number(v) || 0) * 100) / 100;
const tabela = () => (supabase.from('aprovacoes_pagamento' as any) as any);
const paraEvento = (r: any): EventoAprovacao => ({
  id: Number(r.id), movimentoId: String(r.movimento_id), empresaNome: r.fotografia?.empresaNome ?? '', status: r.status, motivo: r.motivo ?? null,
  fotografia: r.fotografia ?? { valor: 0, dataVencimento: '', banco: '', dadosPagamento: '' }, usuarioId: r.usuario_id ?? null, usuarioNome: r.usuario_nome ?? null, criadoEm: String(r.criado_em ?? ''),
});
export const tabelaAusente = (e: any) => ['42P01', 'PGRST205'].includes(String(e?.code ?? '')) || /does not exist|could not find the table|schema cache/i.test(String(e?.message ?? ''));

/** Lançamentos enviados ao banco com vencimento no período (busca no servidor, paginada). */
export async function carregarEnviados(vencDe: string, vencAte: string): Promise<Movimento[]> {
  const linhas = await lerPorChave(() => (supabase.from('movimentos') as any).select('id, dados').eq('dados->>marcadoPagamento', 'true')
    .gte('dados->>dataVencimento', vencDe).lte('dados->>dataVencimento', `${vencAte}~`), e => e);
  return linhas.map(r => ({ ...(r.dados as any), id: String(r.id) }));
}

/** Decisões dos lançamentos (tabela ausente → sem decisões, todos pendentes, com aviso). */
export async function carregarEventos(ids: string[]): Promise<{ eventos: EventoAprovacao[]; ausente: boolean }> {
  // Lotes de 300 ids (limite do tamanho da URL), pedidos ao mesmo tempo; o resultado segue a ordem dos lotes.
  const lotes: string[][] = [];
  for (let i = 0; i < ids.length; i += 300) lotes.push(ids.slice(i, i + 300));
  const respostas = await Promise.all(lotes.map(l => tabela().select('*').in('movimento_id', l)));
  const eventos: EventoAprovacao[] = [];
  for (const { data, error } of respostas) {
    if (error) { if (tabelaAusente(error)) return { eventos: [], ausente: true }; throw error; }
    eventos.push(...(data ?? []).map(paraEvento));
  }
  return { eventos, ausente: false };
}

/**
 * Grava as decisões. `podeAprovar` vem de useCanAprovar() (a tela); antes de gravar, a mesma regra do hook
 * (admin OU aprovador) é consultada de novo no banco. A regra que vale é a política de INSERT da tabela.
 */
export async function gravarDecisoes(linhas: LinhaAprovacao[], status: 'aprovado' | 'recusado', motivo: string | undefined, podeAprovar: boolean): Promise<number> {
  const { data: { user } } = await supabase.auth.getUser();
  const nome = nomeParaRegistro(user as any);
  const registros = decisoes(linhas, status, motivo, podeAprovar, { id: user?.id ?? null, nome });
  if (!(await consultarPodeAprovar())) throw new SemPermissaoAprovacao();
  for (let i = 0; i < registros.length; i += 300) {
    const { error } = await tabela().insert(registros.slice(i, i + 300).map(({ criado_em: _c, ...r }) => r));
    if (error) throw new Error(tabelaAusente(error) ? 'A tabela aprovacoes_pagamento ainda não existe no banco (SQL pendente de aprovação).' : `Não foi possível gravar: ${[error.code, error.message].filter(Boolean).join(': ')}`);
  }
  return registros.length;
}

// ---------- Exportação ----------
export const COLUNAS_EXPORTACAO = ['Vencimento', 'Data de pagamento', 'Empresa', 'Filial', 'Conta bancária', 'Plano de contas', 'Classificação', 'Descrição', 'Código de barras', 'Pix', 'Forma de pagamento', 'Valor', 'Status', 'Enviado por', 'Enviado em', 'Decidido por', 'Decidido em', 'Motivo', 'ID'];
export function linhasExportacao(linhas: LinhaAprovacao[]): (string | number)[][] {
  const t = totaisAprovacao(linhas);
  const corpo = linhas.map(l => [
    String(l.dataVencimento ?? '').slice(0, 10), String(l.dataPagamento ?? '').slice(0, 10), l.empresaNome ?? '', l.filial ?? '', l.banco ?? '', l.planoContas ?? '', l.classificacao ?? '',
    l.item ?? '', l.dados.codigoBarras ?? '', l.dados.pix ?? '', l.formaPagamento ?? '', cent(valorLancamento(l)), l.statusAprovacao,
    String((l as any).marcadoPagamentoPor ?? ''), String((l as any).marcadoPagamentoEm ?? '').slice(0, 16), l.ultimoEvento?.usuarioNome ?? '', (l.ultimoEvento?.criadoEm ?? '').slice(0, 16), l.ultimoEvento?.motivo ?? '', String(l.id),
  ]);
  const vazio = (rot: string, s: Soma) => [rot, '', '', '', '', '', '', `${s.qtd} lançamento(s)`, '', '', '', s.valor, '', '', '', '', '', '', ''];
  return [COLUNAS_EXPORTACAO, ...corpo, vazio('Total pendente', t.pendente), vazio('Total aprovado', t.aprovado), vazio('Total recusado', t.recusado), vazio('Total geral', t.total)];
}
export function csvAprovacoes(linhas: LinhaAprovacao[]): string {
  const cel = (v: unknown) => `"${String(typeof v === 'number' ? v.toFixed(2).replace('.', ',') : v ?? '').replace(/[\r\n]+/g, ' ').replace(/"/g, '""')}"`;
  return '﻿' + linhasExportacao(linhas).map(l => l.map(cel).join(';')).join('\n');
}
