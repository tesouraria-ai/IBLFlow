'use client';
import { SelectBusca } from '@/components/select-busca';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle, FileText, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { registrarImportacao } from '@/lib/auditoria';
import { paraGravar, type DestinoDoExtrato } from '@/lib/extrato-importacao';
import { lerTextoDeArquivo, parseCsvText, parsePdfFile, type ExtratoParseResult } from '@/lib/extrato-parser';
import {
  aplicarEscolha, contaDoArquivo, importavel, linhasDoResumo, periodoDoArquivo, prepararArquivo, ROTULO_SITUACAO, situacaoDoPreparo,
  type ContaDoArquivo, type LinhaResumo, type PreparoArquivo, type SituacaoArquivo,
} from '@/lib/importacao-lote';
import { useStore } from '@/lib/store';
import { buscarExistentesNoBanco, MOTIVO_DUPLICADA } from '@/lib/extrato-duplicadas';
import { foraDaConciliacao } from '@/lib/conta-conciliacao';
import { avisoLoteSobreposto, MOTIVO_POSSIVEL_DUPLICIDADE } from '@/lib/conciliacao-extrato';
import { useAcessoStore } from '@/hooks/use-acesso';
import { competenciaDe, formatCurrency, formatDate, ordenarContasBancarias } from '@/lib/utils';
import { useIsAdmin } from '@/hooks/use-is-admin';
import { correcoesDeDescricao, type CorrecaoDescricao } from '@/lib/importacao-lote';
import type { Movimento } from '@/lib/types';

type Item = { id: string; arquivo: File; formato: 'PDF' | 'CSV'; lido?: ExtratoParseResult; erro?: string; escolhidaId?: number };
type Previa = { situacao: SituacaoArquivo; motivo?: string; conta?: ContaDoArquivo; destino?: DestinoDoExtrato; preparo?: PreparoArquivo; de?: string; ate?: string; correcoes?: CorrecaoDescricao[] };
type Resultado = { nome: string; importado: boolean; situacao: SituacaoArquivo | 'falhou'; motivo?: string; criados: number; jaExistiam: number; conferir: LinhaResumo[]; aposCorte: LinhaResumo[]; duplicadas?: LinhaResumo[]; duplicidade?: LinhaResumo[] };

const formatoDe = (f: File): 'PDF' | 'CSV' | null => { const ext = f.name.toLowerCase().split('.').pop(); return ext === 'pdf' ? 'PDF' : ext === 'csv' ? 'CSV' : null; };

/** Lê um arquivo como a importação individual (PDF ou CSV do Bradesco). */
async function lerArquivo(f: File): Promise<ExtratoParseResult> {
  const formato = formatoDe(f);
  if (!formato) throw new Error('Formato não suportado: use PDF ou CSV.');
  const r = formato === 'PDF' ? await parsePdfFile(f) : parseCsvText(await lerTextoDeArquivo(f));
  if (!r.rows.length) throw new Error('Nenhuma operação encontrada antes de Lançamentos Futuros ou TOTAL.');
  return r;
}

/** Lançamentos já gravados na conta e no período, lidos do banco (sem cache), a cada prévia e de novo antes de gravar. */
const existentesNoBanco = (conta: string, de?: string, ate?: string): Promise<Partial<Movimento>[]> => buscarExistentesNoBanco(supabase, [conta], de, ate);

/** Prévia de um arquivo: conta, permissão, período, pares (com o banco e com os arquivos anteriores do lote). */
async function previaDoItem(item: Item, bancos: any[], anteriores: Partial<Movimento>[]): Promise<Previa> {
  if (item.erro || !item.lido) return { situacao: 'erro_leitura', motivo: item.erro ?? 'Não foi possível ler o arquivo.' };
  const conta = contaDoArquivo(item.lido, bancos);
  if (conta.situacao === 'sem_permissao') return { situacao: 'sem_permissao', motivo: conta.motivo, conta };
  const escolhida = item.escolhidaId !== undefined ? conta.opcoesManuais.find(o => o.id === item.escolhidaId) : undefined;
  const destino = conta.situacao === 'ok' ? conta.destino : aplicarEscolha(conta, escolhida);
  if (!destino) return { situacao: 'conferir_conta', motivo: conta.motivo, conta };
  const semPares = prepararArquivo(item.lido.rows, destino, [], item.lido.dataOperacao);
  const { de, ate } = periodoDoArquivo(semPares.movimentos);
  const banco = await existentesNoBanco(destino.conta, de, ate);
  const preparo = prepararArquivo(item.lido.rows, destino, [...banco, ...anteriores], item.lido.dataOperacao);
  const correcoes = correcoesDeDescricao(item.lido.rows, destino, banco);
  // Leitura que não bate com o cabeçalho (entradas, saídas ou saldo): não importa, a não ser que um admin libere.
  const conf = item.lido.conferencia;
  const incompleta = !!conf && conf.ok === false && conf.lidas !== undefined;
  const situacao = incompleta && ['pronto', 'com_existentes'].includes(situacaoDoPreparo(preparo)) ? 'leitura_incompleta' : situacaoDoPreparo(preparo);
  const motivoLeitura = incompleta ? `leitura incompleta: ${conf!.lidas!.quantidade} operações lidas, diferença nas entradas ${formatCurrency(conf!.diferencaEntradas ?? 0)} e nas saídas ${formatCurrency(conf!.diferencaSaidas ?? 0)}` : undefined;
  return { situacao, conta, destino, preparo, de, ate, correcoes,
    ...(motivoLeitura ? { motivo: motivoLeitura } : preparo.erroSentido.length ? { motivo: `${preparo.erroSentido.length} linha(s) com classificação de sentido contrário: importe este arquivo sozinho para corrigir.` } : {}) };
}

/** Importação de vários extratos: conferência por arquivo, gravação só dos prontos e resumo por arquivo. */
export function ImportacaoLoteExtratos({ arquivos, onVoltar }: { arquivos: File[]; onVoltar: () => void }) {
  const { bancos, gravarExtrato, addAtividade } = useStore();
  const versaoAcesso = useAcessoStore(s => s.versao);
  // Conta fora da conciliação (Contas Bancárias): só aviso por arquivo; a importação continua permitida.
  const fora = useMemo(() => foraDaConciliacao((bancos ?? []) as any[]), [bancos]);
  const [itens, setItens] = useState<Item[] | null>(null);
  const [previas, setPrevias] = useState<Record<string, Previa> | null>(null);
  const [gravando, setGravando] = useState(false);
  const isAdmin = useIsAdmin();
  // Arquivos com leitura incompleta que o admin liberou (com confirmação).
  const [liberadas, setLiberadas] = useState<Set<string>>(new Set());
  const [resultado, setResultado] = useState<Resultado[] | null>(null);
  const seq = useRef(0);

  // 1) Leitura de cada arquivo (um erro não derruba os demais).
  useEffect(() => {
    let vivo = true;
    (async () => {
      const lidos: Item[] = [];
      for (const [i, f] of arquivos.entries()) {
        const base: Item = { id: `${i}-${f.name}`, arquivo: f, formato: formatoDe(f) ?? 'PDF' };
        try { lidos.push({ ...base, lido: await lerArquivo(f) }); }
        catch (e) { lidos.push({ ...base, erro: e instanceof Error ? e.message : 'Não foi possível ler o arquivo.' }); }
      }
      if (vivo) setItens(lidos);
    })();
    return () => { vivo = false; };
  }, [arquivos]);

  // 2) Prévia (conta, permissão, pares) na ordem do lote; refaz ao escolher conta, remover arquivo ou mudar o acesso.
  const chaveItens = (itens ?? []).map(i => `${i.id}:${i.escolhidaId ?? ''}`).join('|');
  useEffect(() => {
    if (!itens) return;
    const minha = ++seq.current;
    setPrevias(null);
    (async () => {
      const out: Record<string, Previa> = {};
      const anteriores: Partial<Movimento>[] = [];
      for (const item of itens) {
        try { out[item.id] = await previaDoItem(item, bancos ?? [], anteriores); }
        catch (e) { out[item.id] = { situacao: 'erro_leitura', motivo: `Não foi possível procurar os lançamentos já gravados: ${e instanceof Error ? e.message : 'erro'}` }; }
        const p = out[item.id]!;
        if (importavel(p.situacao) && p.preparo) anteriores.push(...p.preparo.envio.map(paraGravar));
      }
      if (seq.current === minha) setPrevias(out);
    })();
  }, [chaveItens, bancos, versaoAcesso]); // eslint-disable-line react-hooks/exhaustive-deps

  const podeImportar = (id: string, s: SituacaoArquivo) => importavel(s) || (s === 'leitura_incompleta' && isAdmin && liberadas.has(id));
  const prontos = useMemo(() => (itens ?? []).filter(i => previas?.[i.id] && podeImportar(i.id, previas[i.id]!.situacao)), [itens, previas, isAdmin, liberadas]); // eslint-disable-line react-hooks/exhaustive-deps

  // 3) Gravação: só os prontos, um de cada vez; cada arquivo refaz a busca de pares (com o que acabou de ser gravado) e
  //    uma falha fica só naquele arquivo.
  const liberarLeitura = (id: string, marcar: boolean) => {
    if (!marcar) { setLiberadas(prev => { const n = new Set(prev); n.delete(id); return n; }); return; }
    if (!window.confirm('A leitura deste arquivo não bate com o cabeçalho do extrato (entradas, saídas ou saldo). Importar mesmo assim?')) return;
    setLiberadas(prev => new Set(prev).add(id));
  };
  /** Corrige só o texto (item) dos lançamentos já importados; classificação, conciliação e plano não mudam. */
  const corrigirDescricoes = async (itemId: string, lista: CorrecaoDescricao[]) => {
    let feitas = 0;
    for (const c of lista) {
      const { data } = await supabase.from('movimentos').select('dados').eq('id', c.id).maybeSingle();
      if (!data) continue;
      const { error } = await supabase.from('movimentos').update({ dados: { ...(data.dados as any), item: c.nova } }).eq('id', c.id);
      if (!error) feitas++;
    }
    toast.success(`${feitas} descrição(ões) corrigida(s). Os demais lançamentos não mudaram.`);
    setPrevias(prev => (prev && prev[itemId] ? { ...prev, [itemId]: { ...prev[itemId]!, correcoes: [] } } : prev)); // o arquivo já não tem o que corrigir
  };
  const confirmar = async () => {
    if (!itens || !previas || gravando) return;
    setGravando(true);
    const res: Resultado[] = [];
    const gravadosNoLote: Partial<Movimento>[] = [];
    for (const item of itens) {
      const p = previas[item.id];
      const nome = item.arquivo.name;
      if (!p || !podeImportar(item.id, p.situacao) || !p.destino || !item.lido) {
        res.push({ nome, importado: false, situacao: p?.situacao ?? 'erro_leitura', motivo: p?.motivo, criados: 0, jaExistiam: 0, conferir: [], aposCorte: [] });
        continue;
      }
      try {
        const base = prepararArquivo(item.lido.rows, p.destino, [], item.lido.dataOperacao);
        const { de, ate } = periodoDoArquivo(base.movimentos);
        const preparo = prepararArquivo(item.lido.rows, p.destino, [...await existentesNoBanco(p.destino.conta, de, ate), ...gravadosNoLote], item.lido.dataOperacao);
        if (preparo.erroSentido.length) throw new Error(`${preparo.erroSentido.length} linha(s) com classificação de sentido contrário: importe este arquivo sozinho.`);
        // O servidor relê o banco e recusa a linha já gravada (mesma conta, data, valor, Dcto. e histórico).
        const { gravados: gravar, duplicadas } = await gravarExtrato(preparo.envio.map(paraGravar));
        gravadosNoLote.push(...gravar);
        registrarImportacao({ arquivo: nome, lote: String(gravar[0]?.lote ?? preparo.movimentos[0]?.lote ?? `LOTE-${Date.now()}`), tipo: 'extrato', total: gravar.length, competencias: gravar.map(m => competenciaDe(m)) });
        addAtividade({ tipo: 'importacao', descricao: `Importação: ${nome}`, data: new Date().toISOString().split('T')[0], conta: p.destino.conta || 'Importado', quantidade: gravar.length, status: 'Aguardando validação' });
        res.push({ nome, importado: true, situacao: situacaoDoPreparo(preparo), criados: gravar.length, jaExistiam: preparo.jaExistiam + duplicadas.length, conferir: linhasDoResumo(preparo.conferir), aposCorte: linhasDoResumo(preparo.aposCorte),
          duplicidade: linhasDoResumo(preparo.duplicidade), duplicadas: duplicadas.map(d => ({ data: d.data, descricao: d.historico, valor: d.valor })) });
      } catch (e) {
        res.push({ nome, importado: false, situacao: 'falhou', motivo: e instanceof Error ? e.message : 'Falha ao gravar.', criados: 0, jaExistiam: 0, conferir: [], aposCorte: [] });
      }
    }
    setResultado(res);
    setGravando(false);
    const criados = res.reduce((s, r) => s + r.criados, 0);
    toast.success(`${criados} lançamento(s) novo(s) criados em ${res.filter(r => r.importado).length} arquivo(s).`);
  };

  const remover = (id: string) => setItens(x => (x ?? []).filter(i => i.id !== id));
  const escolher = (id: string, contaId: string) => setItens(x => (x ?? []).map(i => (i.id === id ? { ...i, escolhidaId: contaId ? Number(contaId) : undefined } : i)));

  if (resultado) return <ResumoLote resultado={resultado} onVoltar={onVoltar} />;

  return (
    <div className="space-y-4" data-lote-extratos>
      <p className="text-sm text-muted-foreground">
        {arquivos.length} arquivo(s). A conta, a empresa e a filial vêm de cada arquivo, pela mesma regra da importação de um arquivo, e são conferidas com o cadastro de contas.
        Os lançamentos entram com a classificação automática, como na importação de um arquivo: até a data de corte de cada extrato; "Conferir" e os depois do corte ficam de fora e aparecem no resumo.
      </p>
      <div className="bg-card rounded-xl border overflow-x-auto">
        <table className="w-full text-xs" aria-label="Arquivos do lote">
          <thead className="bg-muted"><tr>
            <th className="text-left py-2 px-2 font-medium">Arquivo</th><th className="text-left py-2 px-2 font-medium">Conta identificada</th>
            <th className="text-left py-2 px-2 font-medium whitespace-nowrap">Período</th><th className="text-right py-2 px-2 font-medium">Lançamentos</th>
            <th className="text-left py-2 px-2 font-medium">Situação</th><th className="p-2" />
          </tr></thead>
          <tbody>
            {!itens && <tr><td colSpan={6} className="p-4 text-center text-muted-foreground"><Loader2 className="w-4 h-4 inline animate-spin mr-1" />Lendo os arquivos…</td></tr>}
            {(itens ?? []).map(item => {
              const p = previas?.[item.id];
              const lido = item.lido;
              const opcoes = p?.conta?.opcoesManuais ?? [];
              return (
                <tr key={item.id} className="border-t align-top" data-arquivo={item.arquivo.name} data-situacao={p?.situacao ?? 'carregando'}>
                  <td className="py-1.5 px-2"><FileText className="w-3.5 h-3.5 inline mr-1 text-primary" />{item.arquivo.name}<span className="block text-[11px] text-muted-foreground">{item.formato} · Bradesco</span></td>
                  <td className="py-1.5 px-2">
                    {p && !p.destino && p.situacao === 'conferir_conta'
                      ? <span className="inline-block px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-medium" data-nao-identificada>Não identificada</span>
                      : lido?.conta ? <span>{lido.conta}</span> : <span className="text-muted-foreground">—</span>}
                    {(lido?.agencia || lido?.contaNumero) && <span className="block text-[11px] text-muted-foreground">Agência {lido?.agencia ?? '—'} · Conta {lido?.contaNumero ?? '—'}</span>}
                    {(p?.destino?.empresa || p?.destino?.filial) && <span className="block text-[11px] text-muted-foreground">{p?.destino?.empresa || '—'} · {p?.destino?.filial || '—'}</span>}
                    {p?.situacao === 'conferir_conta' && opcoes.length > 0 && (
                      <SelectBusca className="field mt-1 text-xs" aria-label={`Conta de ${item.arquivo.name}`} value={item.escolhidaId ?? ''} onChange={e => escolher(item.id, e.target.value)}>
                        <option value="">{p.conta?.numeroLido ? 'Confirmar a conta…' : 'Escolher a conta…'}</option>
                        {ordenarContasBancarias(opcoes).map(o => <option key={o.id} value={o.id}>{o.nome} · {o.empresaNome ?? '—'} · {o.filial || 'sem filial'}</option>)}
                      </SelectBusca>
                    )}
                  </td>
                  <td className="py-1.5 px-2 whitespace-nowrap">{p?.de ? `${formatDate(p.de)} a ${formatDate(p.ate!)}` : '—'}
                    {p?.preparo && <span className="block text-[11px] text-muted-foreground" data-corte>Corte: {formatDate(p.preparo.corte)}</span>}</td>
                  <td className="py-1.5 px-2 text-right">{p?.preparo ? <>{p.preparo.movimentos.length}<span className="block text-[11px] text-muted-foreground">{p.preparo.envio.length} novo(s){p.preparo.jaExistiam ? ` · ${p.preparo.jaExistiam} já importado(s)` : ''}{p.preparo.duplicidade.length ? ` · ${p.preparo.duplicidade.length} possível(is) duplicidade(s)` : ''}</span>
                    {p.preparo.sobrepostos.map(l => <span key={l.lote} className="block text-[11px] text-amber-800 dark:text-amber-300 text-left max-w-[260px] ml-auto" data-lote-sobreposto={l.lote}>{avisoLoteSobreposto(l)}</span>)}</> : lido ? lido.rows.length : '—'}</td>
                  <td className="py-1.5 px-2">
                    {!p ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <span className={`inline-block px-1.5 py-0.5 rounded ${importavel(p.situacao) ? 'bg-green-100 text-green-800' : p.situacao === 'sem_permissao' || p.situacao === 'erro_leitura' ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800'}`} data-situacao-rotulo>{ROTULO_SITUACAO[p.situacao]}</span>}
                    {p?.situacao === 'leitura_incompleta' && <span className="block text-[11px] text-red-700 dark:text-red-400 font-medium max-w-[260px]" role="alert" data-leitura-incompleta>{p.motivo}. Não importa até o admin liberar.</span>}
                    {p?.situacao === 'leitura_incompleta' && isAdmin && (
                      <label className="block text-[11px] mt-1"><input type="checkbox" checked={liberadas.has(item.id)} onChange={e => liberarLeitura(item.id, e.target.checked)} data-liberar-leitura /> Liberar mesmo assim (admin)</label>
                    )}
                    {p?.motivo && p.situacao !== 'leitura_incompleta' && <span className="block text-[11px] text-muted-foreground max-w-[260px]">{p.motivo}</span>}
                    {!!p?.correcoes?.length && (
                      <button type="button" onClick={() => void corrigirDescricoes(item.id, p.correcoes!)} className="block text-[11px] mt-1 text-primary underline" data-corrigir-descricao>corrigir descrição ({p.correcoes.length})</button>
                    )}
                    {p?.destino && fora(p.destino.conta) && <span className="block text-[11px] text-amber-800 dark:text-amber-300 max-w-[260px]" data-conta-fora-conciliacao>Conta fora da conciliação: importa normalmente, mas não aparece no Calendário nem na Conciliação.</span>}
                  </td>
                  <td className="py-1.5 px-2 text-right"><button type="button" onClick={() => remover(item.id)} className="p-1 rounded hover:bg-muted" aria-label={`Remover ${item.arquivo.name} do lote`}><X className="w-4 h-4" /></button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-3 items-center">
        <button onClick={onVoltar} disabled={gravando} className="px-4 py-2 rounded-lg text-sm border border-border hover:bg-muted transition">Voltar</button>
        <button onClick={confirmar} disabled={!previas || !prontos.length || gravando} className="bg-primary text-primary-foreground px-6 py-2 rounded-lg text-sm font-medium disabled:opacity-50">
          {gravando ? <><Loader2 className="w-4 h-4 inline animate-spin mr-1" />Importando…</> : `Importar ${prontos.length} arquivo(s) pronto(s)`}
        </button>
        {previas && (itens ?? []).length > prontos.length && <span className="text-xs text-muted-foreground"><AlertTriangle className="w-3.5 h-3.5 inline mr-1 text-amber-600" />Os arquivos que não estão prontos não serão importados.</span>}
      </div>
    </div>
  );
}

function ListaLinhas({ titulo, linhas }: { titulo: string; linhas: LinhaResumo[] }) {
  if (!linhas.length) return null;
  return (
    <div className="mt-1">
      <p className="text-[11px] font-medium">{titulo} ({linhas.length})</p>
      <table className="w-full text-[11px]"><tbody>{linhas.map((l, i) => (
        <tr key={i} className="border-t border-border/40"><td className="py-0.5 pr-2 whitespace-nowrap">{formatDate(l.data)}</td><td className="py-0.5 pr-2">{l.descricao}</td><td className="py-0.5 text-right font-mono whitespace-nowrap">{formatCurrency(l.valor)}</td></tr>
      ))}</tbody></table>
    </div>
  );
}

function ResumoLote({ resultado, onVoltar }: { resultado: Resultado[]; onVoltar: () => void }) {
  const rotulo = (r: Resultado) => (r.situacao === 'falhou' ? 'Falhou' : r.importado ? 'Importado' : `Não importado · ${ROTULO_SITUACAO[r.situacao]}`);
  return (
    <div className="space-y-4" data-resumo-lote>
      <div className="flex items-center gap-2"><CheckCircle className="w-6 h-6 text-green-600" /><h2 className="text-lg font-bold">Resumo da importação</h2></div>
      <p className="text-sm text-muted-foreground">Os lançamentos novos aguardam a validação na tela de Conciliação.</p>
      <div className="space-y-3">
        {resultado.map((r, i) => (
          <div key={i} className="bg-card border rounded-lg p-3 text-sm" data-resumo-arquivo={r.nome}>
            <div className="flex flex-wrap gap-x-4 gap-y-1 items-baseline">
              <strong>{r.nome}</strong>
              <span className={r.importado ? 'text-green-700' : 'text-red-700'} data-resultado>{rotulo(r)}</span>
              {r.importado && <span className="text-xs text-muted-foreground">{r.criados} criado(s) · {r.jaExistiam} já existiam · {r.conferir.length} conferir · {r.aposCorte.length} depois do corte{r.duplicidade?.length ? ` · ${r.duplicidade.length} possível(is) duplicidade(s)` : ''}</span>}
            </div>
            {r.motivo && <p className="text-xs text-muted-foreground">{r.motivo}</p>}
            <ListaLinhas titulo={`Já gravadas: ${MOTIVO_DUPLICADA}`} linhas={r.duplicadas ?? []} />
            <ListaLinhas titulo={`${MOTIVO_POSSIVEL_DUPLICIDADE} (não importadas)`} linhas={r.duplicidade ?? []} />
            <ListaLinhas titulo="Conferir (não importadas)" linhas={r.conferir} />
            <ListaLinhas titulo="Depois do corte (não importadas)" linhas={r.aposCorte} />
            {(r.conferir.length > 0 || r.aposCorte.length > 0 || !!r.duplicidade?.length) && <p className="text-[11px] text-amber-800 mt-1">Para incluir estas linhas, importe este arquivo sozinho e marque-as na etapa Classificar.</p>}
          </div>
        ))}
      </div>
      <button onClick={onVoltar} className="bg-primary text-primary-foreground px-6 py-2.5 rounded-lg text-sm font-medium">Importar outros arquivos</button>
    </div>
  );
}
