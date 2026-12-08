import { useEffect, useState } from 'react';
import { History, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { buscarHistorico, buscarImportacao, diferencas, type RegistroAuditoria } from '@/lib/auditoria';
import { eventosSituacao, ROTULO_EVENTO_SITUACAO } from '@/lib/situacao-pagamento';
import { carregarEventos, linhaDoTempo, ROTULO_EVENTO, ROTULO_STATUS_APROVACAO, statusEfetivo, type EventoAprovacao } from '@/lib/aprovacoes';
import type { Movimento } from '@/lib/types';
import { formatCurrency, formatDate } from '@/lib/utils';
import { useNomesUsuarios } from '@/hooks/use-nomes-usuarios';

const ACAO: Record<RegistroAuditoria['acao'], string> = { INSERT: 'Criado', UPDATE: 'Alterado', DELETE: 'Excluído', IMPORT: 'Importado' };

/** Campos com quem fez (e-mail, telefone ou id gravado no lançamento): mostram o nome do usuário do app. */
const CAMPOS_QUEM = new Set(['conciliadoPor', 'marcadoPagamentoPor', 'alteradoPor', 'recebidoPor']);

function formatar(campo: string, v: unknown, quem?: (t: string) => string): string {
  if (v === null || v === undefined || v === '') return '—';
  if (quem && CAMPOS_QUEM.has(campo) && typeof v === 'string') return quem(v) || v;
  if (campo === 'valor' && Number.isFinite(Number(v))) return formatCurrency(Number(v));
  if (/^data|Em$/.test(campo) && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return formatDate(v.slice(0, 10));
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

/** Botão "Histórico" de um lançamento: quem criou, alterou ou excluiu, quando, e o que mudou. O diálogo é o Dialog do
 *  Radix (portal no body): fica acima da tabela (cabeçalho, colunas e rodapé fixos) e funciona aninhado em outro
 *  diálogo (detalhe da Aprovação de pagamentos). */
/** Alteração feita pela sincronização do IXC: marca alteradoPor = 'IXC' e o horário da sincronização mudou (uma edição
 *  posterior de um usuário mantém a marca, mas não muda o horário). */
export function alteradoPeloIxc(r: { acao: string; antes?: any; depois?: any }): boolean {
  if (r.depois?.alteradoPor !== 'IXC') return false;
  if (r.acao === 'INSERT') return true;
  return r.acao === 'UPDATE' && JSON.stringify(r.antes?.ixc ?? null) !== JSON.stringify(r.depois?.ixc ?? null);
}

/** `carregarCompleto`: lê o lançamento completo ao abrir (telas com lista leve, como Contas a Pagar); até chegar, usa o
 *  `lancamento` recebido. */
export function HistoricoLancamento({ id, titulo, lote, lancamento: recebido, carregarCompleto }: { id: string; titulo?: string; lote?: string; lancamento?: Partial<Movimento>; carregarCompleto?: (id: string) => Promise<Partial<Movimento> | undefined> }) {
  const [aberto, setAberto] = useState(false);
  const [completo, setCompleto] = useState<Partial<Movimento> | null>(null);
  useEffect(() => {
    if (!aberto || !carregarCompleto) return;
    let ativo = true;
    carregarCompleto(id).then(m => { if (ativo && m) setCompleto(m); }).catch(() => {});
    return () => { ativo = false; };
  }, [aberto, id]); // eslint-disable-line react-hooks/exhaustive-deps
  const lancamento = completo ?? recebido;
  // Eventos de envio (no lançamento) e decisões de aprovação (tabela aprovacoes_pagamento).
  const [decisoes, setDecisoes] = useState<EventoAprovacao[]>([]);
  useEffect(() => {
    if (!aberto || !lancamento) return;
    let ativo = true;
    carregarEventos([id]).then(r => { if (ativo) setDecisoes(r.eventos); }).catch(() => { if (ativo) setDecisoes([]); });
    return () => { ativo = false; };
  }, [aberto, id, !!lancamento]);
  const tempo = lancamento ? linhaDoTempo({ ...lancamento, id }, decisoes) : [];
  const [estado, setEstado] = useState<{ carregando: boolean; disponivel: boolean; registros: RegistroAuditoria[]; erro?: string }>({ carregando: false, disponivel: true, registros: [] });
  // Nomes no lugar do id/e-mail: lista carregada uma vez por sessão; e-mails/telefones de "quem" consultados uma vez cada.
  const contatos = [
    ...tempo.map(e => e.por), ...eventosSituacao(lancamento).map(e => e.por), (lancamento as any)?.conciliadoPor, (lancamento as any)?.recebidoPor,
    ...estado.registros.flatMap(r => [...CAMPOS_QUEM].flatMap(c => [r.antes?.[c], r.depois?.[c]])),
  ].filter((t): t is string => typeof t === 'string');
  const { usuario, quem } = useNomesUsuarios(contatos, aberto);

  useEffect(() => {
    if (!aberto) return;
    let ativo = true;
    setEstado(e => ({ ...e, carregando: true }));
    // Lançamento importado em lote: a importação aparece como o primeiro registro (criação).
    Promise.all([buscarHistorico(id), lote ? buscarImportacao(lote) : Promise.resolve(null)]).then(([r, importacao]) => {
      if (ativo) setEstado({ carregando: false, ...r, registros: importacao ? [...r.registros, importacao] : r.registros });
    });
    return () => { ativo = false; };
  }, [aberto, id, lote]);

  return (
    <>
      <button type="button" onClick={() => setAberto(true)} className="p-1 hover:bg-muted rounded text-muted-foreground" title="Histórico" aria-label={`Histórico do lançamento ${titulo ?? id}`}>
        <History className="w-4 h-4" />
      </button>
      <Dialog open={aberto} onOpenChange={setAberto}>
        {/* Nome acessível fixo ("Histórico do lançamento"); o título visível traz a descrição. */}
        <DialogContent aria-label="Histórico do lançamento" aria-labelledby={undefined} aria-describedby={undefined}
          className="bg-card text-card-foreground rounded-xl p-0 gap-0 w-[calc(100%-2rem)] max-w-2xl max-h-[80vh] flex flex-col">
            <div className="p-4 pr-12 border-b flex items-start gap-2">
              <History className="w-5 h-5 text-primary shrink-0 mt-0.5" />
              <DialogTitle className="font-display font-semibold text-base leading-snug flex-1 min-w-0 line-clamp-2 break-words [overflow-wrap:anywhere]"
                title={`Histórico${titulo ? ` · ${titulo}` : ''}`}>
                Histórico{titulo ? ` · ${titulo}` : ''}
              </DialogTitle>
            </div>
            <div className="p-4 overflow-auto text-sm space-y-3">
              {tempo.length > 0 && (() => {
                const st = statusEfetivo({ ...lancamento, id }, decisoes);
                return (
                  <div className="border rounded-lg p-3 space-y-1" data-secao="aprovacao">
                    <div className="font-medium">Envio e aprovação{(lancamento as any)?.marcadoPagamento ? `: ${ROTULO_STATUS_APROVACAO[st.status]}` : ': fora da aprovação (retirado do envio)'}</div>
                    {st.alterado.length > 0 && <p className="text-xs text-amber-700 dark:text-amber-300">Alterado depois da decisão ({st.alterado.join(', ')}): voltou para aprovação.</p>}
                    <ol className="text-xs space-y-0.5" aria-label="Eventos de envio e aprovação">
                      {tempo.map((e, i) => <li key={i} data-evento={e.tipo}>
                        {ROTULO_EVENTO[e.tipo]} por {quem(e.por) || '—'} em {e.em && Number.isFinite(Date.parse(e.em)) ? new Date(e.em).toLocaleString('pt-BR') : '—'}
                        {e.tipo === 'recusado' && <> · <span className="text-red-700 dark:text-red-300">Motivo: {e.motivo || '—'}</span></>}
                        {e.tipo === 'alterado' && e.campos?.length ? <> · {e.campos.join(', ')}</> : null}
                      </li>)}
                    </ol>
                  </div>
                );
              })()}
              {(lancamento as any)?.recebidoEm && (
                // "Receber" (Receitas): quem recebeu, quando e em que data/conta.
                <div className="border rounded-lg p-3 space-y-1 text-xs" data-secao="recebimento">
                  <div className="font-medium text-sm">Recebimento</div>
                  <p>Recebida por {quem((lancamento as any).recebidoPor) || '—'} em {Number.isFinite(Date.parse((lancamento as any).recebidoEm)) ? new Date((lancamento as any).recebidoEm).toLocaleString('pt-BR') : '—'}
                    {' '}· data de recebimento {String(lancamento?.dataPagamento ?? '').slice(0, 10).split('-').reverse().join('/') || '—'}{lancamento?.banco ? ` · ${lancamento.banco}` : ''}</p>
                </div>
              )}
              {(() => {
                const sit = eventosSituacao(lancamento);
                if (!sit.length) return null;
                return (
                  <div className="border rounded-lg p-3 space-y-1" data-secao="situacao">
                    <div className="font-medium">Situação de pagamento</div>
                    <ol className="text-xs space-y-0.5" aria-label="Eventos da situação de pagamento">
                      {sit.map((e, i) => <li key={i} data-evento={e.tipo}>
                        {ROTULO_EVENTO_SITUACAO[e.tipo]} por {quem(e.por) || '—'} em {e.em && Number.isFinite(Date.parse(e.em)) ? new Date(e.em).toLocaleString('pt-BR') : '—'}
                      </li>)}
                    </ol>
                  </div>
                );
              })()}
              {estado.carregando && <p className="flex items-center gap-2 text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin" /> Carregando…</p>}
              {!estado.carregando && !estado.disponivel && tempo.length === 0 && !eventosSituacao(lancamento).length && <p className="text-muted-foreground">Nenhum evento registrado para este lançamento.</p>}
              {!estado.carregando && estado.erro && <p className="text-destructive">{estado.erro}</p>}
              {!estado.carregando && estado.disponivel && !estado.erro && estado.registros.length === 0 && <p className="text-muted-foreground">Nenhuma alteração registrada para este lançamento (o registro começa quando a auditoria é ativada).</p>}
              {!estado.carregando && estado.registros.map(r => {
                const mudou = r.acao === 'UPDATE' ? diferencas(r.antes, r.depois) : [];
                return (
                  <div key={r.id} className="border rounded-lg p-3 space-y-1" data-acao={r.acao}>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="font-medium">{ACAO[r.acao]}</span>
                      <span className="text-xs text-muted-foreground">{new Date(r.criado_em).toLocaleString('pt-BR')}</span>
                      <span className="text-xs text-muted-foreground" data-autor>por {alteradoPeloIxc(r) ? 'IXC' : r.usuario_id ? usuario(r.usuario_id) : 'servidor'}</span>
                    </div>
                    {r.acao === 'UPDATE' && (mudou.length
                      ? <ul className="text-xs space-y-0.5">{mudou.map(d => <li key={d.campo}><span className="text-muted-foreground">{d.rotulo}:</span> {formatar(d.campo, d.de, quem)} → <strong>{formatar(d.campo, d.para, quem)}</strong></li>)}</ul>
                      : <p className="text-xs text-muted-foreground">Sem mudança nos campos do lançamento.</p>)}
                    {r.acao === 'IMPORT' && <p className="text-xs text-muted-foreground">Arquivo {r.depois?.arquivo ?? '—'} · competência {r.depois?.mes || '—'} · {Number(r.depois?.total_linhas ?? 0).toLocaleString('pt-BR')} linha(s) na importação</p>}
                    {r.acao === 'INSERT' && <p className="text-xs text-muted-foreground">{formatar('valor', r.depois?.valor)} · {r.depois?.classificacao || '—'} · {r.depois?.banco || '—'}</p>}
                    {r.acao === 'DELETE' && <p className="text-xs text-muted-foreground">Era: {formatar('valor', r.antes?.valor)} · {r.antes?.classificacao || '—'} · {r.antes?.item || '—'}</p>}
                  </div>
                );
              })}
            </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
