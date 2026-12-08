'use client';
// Fichas → Conferência: lançamentos "Ficha Sócio" sem o crédito certo na ficha do sócio e créditos (com [ref:...]) sem
// lançamento que os gere, por competência. O administrador corrige: o servidor acerta o crédito a partir do
// lançamento (src/lib/ficha-credito.functions.ts); sem sócio no lançamento, o administrador escolhe o sócio.
import { SelectBusca } from '@/components/select-busca';
import { aplicarConciliacaoDoCadastro } from '@/lib/conciliacao-automatica';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle, Loader2, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { conferirCreditosDeFicha, type CreditoGravado, type DivergenciaFicha } from '@/lib/ficha-credito';
import { SOCIOS } from '@/lib/socios';
import { useStore } from '@/lib/store';
import { formatCurrency, formatDate } from '@/lib/utils';
import { exibirCompetencia } from '@/lib/competencia';
import type { Movimento } from '@/lib/types';
import type { Ficha } from '@/lib/fichas';

const ROTULO: Record<DivergenciaFicha['tipo'], string> = {
  sem_credito: 'Lançamento sem crédito na ficha',
  credito_diferente: 'Crédito diferente do lançamento',
  credito_sem_lancamento: 'Crédito sem lançamento',
};

/** Lançamentos "Ficha Sócio" (todos os meses) e créditos das fichas com referência de lançamento, lidos do banco. */
export async function carregarConferenciaFichas(): Promise<{ lancamentos: Partial<Movimento>[]; creditos: CreditoGravado[] }> {
  const [m, c] = await Promise.all([
    (supabase.from('movimentos') as any).select('id, dados').ilike('dados->>banco', 'Ficha S%cio'),
    (supabase.from('fichas_lancamentos' as any) as any).select('id, data, competencia, valor, descricao, ficha_destino_id').eq('tipo', 'credito').ilike('descricao', '%[ref:%'),
  ]);
  if (m.error) throw new Error(`Não foi possível ler os lançamentos Ficha Sócio: ${m.error.message}`);
  if (c.error) throw new Error(`Não foi possível ler os créditos das fichas: ${c.error.message}`);
  return {
    lancamentos: (m.data ?? []).map((r: any) => ({ ...(r.dados ?? {}), id: String(r.id) })),
    creditos: (c.data ?? []).map((r: any) => ({ id: Number(r.id), data: String(r.data ?? ''), competencia: String(r.competencia ?? ''), valor: Number(r.valor) || 0, descricao: String(r.descricao ?? ''), fichaId: Number(r.ficha_destino_id) })),
  };
}

export function ConferenciaFichas({ fichas, isAdmin, onCorrigido }: { fichas: Ficha[]; isAdmin: boolean; onCorrigido: () => void }) {
  const aplicarMovimentos = useStore(s => s.aplicarMovimentos);
  const [dados, setDados] = useState<{ lancamentos: Partial<Movimento>[]; creditos: CreditoGravado[] } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [socios, setSocios] = useState<Record<string, string>>({});
  const carregar = useCallback(() => {
    setErro(null);
    carregarConferenciaFichas().then(setDados).catch(e => setErro(e instanceof Error ? e.message : 'Não foi possível conferir.'));
  }, []);
  useEffect(() => { carregar(); }, [carregar]);
  const divergencias = useMemo(() => (dados ? conferirCreditosDeFicha(dados.lancamentos, dados.creditos, fichas) : []), [dados, fichas]);
  const porCompetencia = useMemo(() => {
    const m = new Map<string, DivergenciaFicha[]>();
    for (const d of divergencias) m.set(d.competencia, [...(m.get(d.competencia) ?? []), d]);
    return [...m.entries()];
  }, [divergencias]);
  const nomeFicha = (id: number) => fichas.find(f => f.id === id)?.nome ?? `ficha ${id}`;

  const executar = async (chave: string, acao: () => Promise<unknown>) => {
    setOcupado(chave);
    try { await acao(); carregar(); onCorrigido(); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível corrigir.'); }
    finally { setOcupado(null); }
  };
  const corrigirLancamento = (d: Extract<DivergenciaFicha, { lancamento: any }>) => executar(String(d.lancamento.id), async () => {
    const escolhido = socios[String(d.lancamento.id)];
    if (!d.socio && !escolhido) throw new Error('Escolha o sócio do lançamento.');
    if (escolhido && escolhido !== (d.lancamento as any).socio) {
      // Grava o sócio no lançamento (lido de novo do banco: pode ser de outro mês, fora da tela) e depois acerta o crédito.
      const { data: linha, error } = await (supabase.from('movimentos') as any).select('id, dados').eq('id', String(d.lancamento.id)).maybeSingle();
      if (error || !linha) throw new Error(`Não foi possível ler o lançamento ${d.lancamento.id}.`);
      const novo = await aplicarConciliacaoDoCadastro({ ...(linha.dados ?? {}), socio: escolhido }, String(d.lancamento.id));
      const { error: e2 } = await (supabase.from('movimentos') as any).update({ dados: novo, updated_at: new Date().toISOString() }).eq('id', String(d.lancamento.id));
      if (e2) throw new Error(`Não foi possível gravar o sócio no lançamento: ${e2.message}`);
      aplicarMovimentos([{ ...novo, id: String(d.lancamento.id) } as Movimento]);
    }
    const { acompanharFichaSocio } = await import('@/lib/ficha-credito-cliente');
    await acompanharFichaSocio(String(d.lancamento.id));
  });
  const removerCredito = (c: CreditoGravado) => executar(`c${c.id}`, async () => {
    const { removerCreditoSemLancamento } = await import('@/lib/ficha-credito.functions');
    await removerCreditoSemLancamento({ data: { creditoId: c.id } });
    toast.success('Crédito sem lançamento removido da ficha.');
  });

  return (
    <section className="bg-card rounded-xl border shadow-sm p-4 space-y-3" data-conferencia-fichas aria-label="Conferência Ficha Sócio">
      <div className="flex items-center gap-2 flex-wrap">
        <h2 className="font-display font-semibold mr-auto">Conferência: lançamentos "Ficha Sócio" × créditos nas fichas</h2>
        <button type="button" onClick={carregar} className="text-sm px-3 py-1.5 rounded-lg border flex items-center gap-1.5 hover:bg-muted"><RefreshCw className="w-4 h-4" /> Conferir de novo</button>
      </div>
      {erro && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{erro}</p>}
      {!dados && !erro && <p className="text-sm text-muted-foreground"><Loader2 className="w-4 h-4 inline animate-spin mr-1" />Conferindo…</p>}
      {dados && !divergencias.length && <p className="text-sm text-green-700 dark:text-green-400" data-conferencia-ok><CheckCircle className="w-4 h-4 inline mr-1" />Todos os lançamentos "Ficha Sócio" têm o crédito na ficha, e todo crédito de lançamento tem o seu lançamento.</p>}
      {porCompetencia.map(([competencia, lista]) => (
        <div key={competencia} className="space-y-1" data-competencia-conferencia={competencia}>
          <h3 className="text-sm font-semibold"><AlertTriangle className="w-4 h-4 inline mr-1 text-amber-600" />{exibirCompetencia(competencia)} · {lista.length} divergência(s)</h3>
          <div className="overflow-x-auto"><table className="w-full text-xs">
            <thead className="bg-muted/50"><tr><th className="text-left p-1.5">Situação</th><th className="text-left p-1.5">Lançamento / crédito</th><th className="text-left p-1.5">Sócio</th><th className="text-right p-1.5">Valor</th><th className="text-left p-1.5">Detalhe</th>{isAdmin && <th className="p-1.5" />}</tr></thead>
            <tbody>{lista.map(d => {
              const chave = 'lancamento' in d ? String(d.lancamento.id) : `c${d.credito.id}`;
              return (
                <tr key={`${d.tipo}-${chave}`} className="border-t align-top" data-divergencia={d.tipo}>
                  <td className="p-1.5 whitespace-nowrap">{ROTULO[d.tipo]}</td>
                  <td className="p-1.5">{'lancamento' in d
                    ? <><span className="font-mono">{d.lancamento.id}</span><span className="block text-muted-foreground">{d.lancamento.item}{d.lancamento.empresaNome ? ` · ${d.lancamento.empresaNome}` : ''}</span></>
                    : <><span className="font-mono">crédito {d.credito.id}</span><span className="block text-muted-foreground">{d.credito.descricao} · {formatDate(d.credito.data)}</span></>}</td>
                  <td className="p-1.5">{'lancamento' in d
                    ? (d.socio || (isAdmin
                      ? <SelectBusca aria-label={`Sócio de ${d.lancamento.id}`} className="field py-0.5 text-xs" value={socios[String(d.lancamento.id)] ?? ''} onChange={e => setSocios(s => ({ ...s, [String(d.lancamento.id)]: e.target.value }))}><option value="">Escolher…</option>{SOCIOS.map(n => <option key={n} value={n}>{n}</option>)}</SelectBusca>
                      : <span className="text-amber-700">sem sócio</span>))
                    : nomeFicha(d.credito.fichaId)}</td>
                  <td className="p-1.5 text-right font-mono whitespace-nowrap">{formatCurrency('lancamento' in d ? d.valor : d.credito.valor)}</td>
                  <td className="p-1.5">{d.tipo === 'credito_diferente' ? `${d.motivo} (crédito ${d.credito.id}: ${formatCurrency(d.credito.valor)}, ${nomeFicha(d.credito.fichaId)}, ${d.credito.competencia})` : d.tipo === 'credito_sem_lancamento' ? d.motivo : 'Falta o crédito'}</td>
                  {isAdmin && <td className="p-1.5 text-right whitespace-nowrap">{'lancamento' in d
                    ? <button type="button" disabled={!!ocupado} onClick={() => corrigirLancamento(d)} className="px-2 py-1 rounded border hover:bg-muted disabled:opacity-50">{ocupado === chave ? 'Corrigindo…' : d.tipo === 'sem_credito' ? 'Criar crédito' : 'Ajustar crédito'}</button>
                    : <button type="button" disabled={!!ocupado} onClick={() => removerCredito(d.credito)} className="px-2 py-1 rounded border border-red-300 text-red-700 hover:bg-red-50 disabled:opacity-50">{ocupado === chave ? 'Removendo…' : 'Remover crédito'}</button>}</td>}
                </tr>
              );
            })}</tbody>
          </table></div>
        </div>
      ))}
      <p className="text-[11px] text-muted-foreground">Os créditos lançados à mão, sem referência de lançamento, não entram na conferência. Mês da ficha fechado: o crédito não é alterado e o administrador recebe o aviso.</p>
    </section>
  );
}
