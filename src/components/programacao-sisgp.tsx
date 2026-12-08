'use client';
// Programação SISGP na tela de importação: data inicial, prévia por empresa (nada é gravado sem confirmação), gravação
// em lote com "Desfazer lote", e a conferência dos lançamentos com plano ou banco "a conferir".
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import { useStore } from '@/lib/store';
import { formatCurrency } from '@/lib/utils';
import { INICIO_SISGP_PADRAO, lerLinhasSisgp, ORIGENS_BANCO, ORIGENS_PLANO, aplicarRevisao, escolhasDaRevisao, planejarProgramacaoSisgp, somaDosBaldes, type PlanoProgramacao, type RevisaoSisgp } from '@/lib/sisgp';
import {
  carregarCatalogosSisgp, carregarDinheiroSisgp, carregarMovimentosSisgp, mesclarLancamentosProgramacao, montarContextoSisgp,
} from '@/lib/sisgp-gravacao';
import { RevisaoSisgp as TelaRevisao } from '@/components/revisao-sisgp';
import { useServerFn } from '@tanstack/react-start';
import { gravarProgramacaoSisgpAgora, desfazerLoteSisgpAgora, confirmarSisgpAgora, trocarPlanoSisgpAgora } from '@/lib/sisgp-manual.functions';
import type { XlsxSheetData } from '@/lib/xlsx-parser';
import { medir, medirAsync, registrarTempo } from '@/lib/sisgp-medicao';

/** Tela de progresso enquanto a prévia é preparada: a etapa atual, sem travar a página. */
function Progresso({ etapa }: { etapa: string }) {
  return (
    <div role="status" aria-live="polite" className="space-y-2 text-sm" data-progresso-sisgp>
      <div className="flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> {etapa || 'Preparando…'}</div>
      <div className="h-2 w-full overflow-hidden rounded bg-muted"><div className="h-2 w-1/3 animate-pulse rounded bg-primary" /></div>
    </div>
  );
}

type Dados = { movimentos: Record<string, any>[]; catalogos: Awaited<ReturnType<typeof carregarCatalogosSisgp>> };

export function ProgramacaoSisgp({ abas }: { abas: XlsxSheetData[] }) {
  const bancos = useStore(s => s.bancos) ?? [];
  const planoDespesas = useStore(s => s.planoDespesas) ?? [];
  const planoReceitas = useStore(s => s.planoReceitas) ?? [];
  const planos = useMemo(() => [...planoDespesas, ...planoReceitas].map((p: any) => ({ nome: String(p.nome), categoria: String(p.categoria ?? '') })), [planoDespesas, planoReceitas]);
  const [dados, setDados] = useState<Dados | null>(null);
  // Despesas do Dinheiro no período da baixa (busca de duplicidade das baixas pela LOJA), lidas em páginas.
  const [dinheiro, setDinheiro] = useState<Record<string, any>[]>([]);
  const [erro, setErro] = useState('');
  const [gravando, setGravando] = useState(false);
  const [recarga, setRecarga] = useState(0);
  const [inicio, setInicio] = useState(INICIO_SISGP_PADRAO);
  const [lote, setLote] = useState<string | null>(null);
  const [trocas, setTrocas] = useState<Record<string, { plano?: string; banco?: string }>>({});
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [revisando, setRevisando] = useState(false);
  const [paginaConf, setPaginaConf] = useState(0);
  // Baixas pagas pela LOJA no caixa (Dinheiro): opção e período da data de baixa (padrão: mês atual até hoje).
  const hojeIso = new Date().toISOString().slice(0, 10);
  const [pagosDinheiro, setPagosDinheiro] = useState(false);
  const [baixaInicio, setBaixaInicio] = useState(`${hojeIso.slice(0, 8)}01`);
  const [baixaFim, setBaixaFim] = useState(hojeIso);

  // Etapas com tempo medido (console): ler a planilha; buscar no banco (só o necessário, filtrado no servidor);
  // montar o contexto; classificar e conferir Dinheiro (fora do render, em etapas com pausa para a tela).
  const leitura = useMemo(() => medir('ler planilha (linhas)', () => lerLinhasSisgp(abas)), [abas]);
  const linhas = leitura.linhas;
  const codigos = useMemo(() => [...new Set(linhas.map(l => l.codigoFornecedor).filter(Boolean))], [linhas]);
  const empresasPlanilha = useMemo(() => [...new Set(leitura.abas.filter(a => a.sisgp).map(a => a.empresa))], [leitura]);
  // Linhas lidas por aba (contagem da própria aba) e conferência: a soma dos baldes de cada empresa tem de fechar.
  const linhasDaAba = (e: string) => leitura.abas.filter(a => a.sisgp && a.empresa === e).reduce((s, a) => s + a.linhas, 0);
  const [etapa, setEtapa] = useState('Lendo planilha…');
  const [previa, setPrevia] = useState<PlanoProgramacao | null>(null);
  // Gravações passam pelo servidor, que confere o papel e a opção de bloqueio antes de gravar.
  const gravarServidor = useServerFn(gravarProgramacaoSisgpAgora);
  const desfazerServidor = useServerFn(desfazerLoteSisgpAgora);
  const confirmarServidor = useServerFn(confirmarSisgpAgora);
  const trocarPlanoServidor = useServerFn(trocarPlanoSisgpAgora);
  const tPrevia = useRef(0);

  useEffect(() => {
    let vivo = true;
    setErro(''); setPrevia(null); setEtapa('Buscando no banco…');
    medirAsync('buscar catálogos', () => carregarCatalogosSisgp())
      .then(async catalogos => {
        const movimentos = await medirAsync('buscar lançamentos (filtrado no servidor)', () => carregarMovimentosSisgp(codigos));
        if (vivo) setDados({ catalogos, movimentos });
      })
      .catch(e => { if (vivo) setErro(e instanceof Error ? e.message : 'Não foi possível carregar a programação SISGP.'); });
    return () => { vivo = false; };
  }, [recarga, codigos]);

  // Despesas do Dinheiro do período (só quando a opção está ligada). Pronto = carregado ou não necessário.
  const [dinheiroPronto, setDinheiroPronto] = useState(true);
  useEffect(() => {
    if (!pagosDinheiro || !baixaInicio || !baixaFim) { setDinheiro([]); setDinheiroPronto(true); return; }
    let vivo = true;
    setDinheiroPronto(false);
    medirAsync('buscar Dinheiro do período', () => carregarDinheiroSisgp(baixaInicio, baixaFim, empresasPlanilha))
      .then(r => { if (vivo) { setDinheiro(r); setDinheiroPronto(true); } })
      .catch(e => { if (vivo) setErro(e instanceof Error ? e.message : 'Não foi possível ler as despesas do Dinheiro.'); });
    return () => { vivo = false; };
  }, [pagosDinheiro, baixaInicio, baixaFim, recarga, empresasPlanilha]);
  // Lançamentos da prévia: os carregados e as despesas do Dinheiro do período (sem repetir o mesmo id).
  // A linha enxuta do Dinheiro (sem `dados`, valor em texto) nunca substitui o lançamento completo: a gravação usa o completo.
  const movimentosCtx = useMemo(() => mesclarLancamentosProgramacao(dados?.movimentos ?? [], dinheiro), [dados, dinheiro]);
  const ctx = useMemo(() => (dados && inicio ? medir('montar contexto', () => montarContextoSisgp({ bancos, planos, catalogos: dados.catalogos, movimentos: movimentosCtx, inicio,
    pagosDinheiro: pagosDinheiro && baixaInicio && baixaFim ? { inicio: baixaInicio, fim: baixaFim } : null })) : null), [dados, movimentosCtx, bancos, planos, inicio, pagosDinheiro, baixaInicio, baixaFim]);
  // A prévia roda depois de a tela mostrar a etapa (não no render).
  useEffect(() => {
    if (!ctx || !dinheiroPronto) return;
    setEtapa(pagosDinheiro ? 'Classificando e conferindo Dinheiro…' : 'Classificando…');
    const t = setTimeout(() => {
      const p = medir('classificar e conferir Dinheiro (prévia)', () => planejarProgramacaoSisgp(linhas, ctx));
      tPrevia.current = performance.now();
      setPrevia(p);
      setEtapa('');
    }, 0);
    return () => clearTimeout(t);
  }, [ctx, linhas, dinheiroPronto, pagosDinheiro]);
  useEffect(() => {
    if (previa && tPrevia.current) { registrarTempo('renderizar prévia', performance.now() - tPrevia.current); tPrevia.current = 0; }
  }, [previa]);

  // Conferência: lançamentos do SISGP em aberto com plano ou banco a conferir.
  const aConferir = useMemo(() => (dados?.movimentos ?? []).filter(m => String(m.id).startsWith('sisgp-') && !m.dataPagamento && m.situacaoPagamento !== 'cancelada' && m.status !== 'rejeitado' && (m.sisgp?.planoConferir || m.sisgp?.bancoConferir)), [dados]);

  // Grava tudo o que a prévia traz, com as escolhas da revisão aplicadas. As escolhas de plano e banco trocadas na
  // revisão são salvas no catálogo (sisgp_escolha / sisgp_escolha_banco) para a próxima importação.
  const gravar = async (revisao: RevisaoSisgp, vinculos: Set<string>) => {
    if (!previa || !ctx) return;
    const ajustado = aplicarRevisao(previa, revisao, ctx.planos);
    if (!window.confirm(`Gravar a programação: ${ajustado.criar.length} criar · ${ajustado.atualizar.length} atualizar · ${ajustado.cancelar.length} cancelar. Nada além disso é alterado.`)) return;
    setGravando(true);
    try {
      const escolhas = escolhasDaRevisao(previa, revisao);
      const vincular = previa.pagosJaExistentes.filter(x => vinculos.has(x.id));
      const { escolhas: e, resultado: r } = await gravarServidor({ data: { plano: ajustado, vincular, escolhas, agora: new Date().toISOString() } });
      if (e.falhas.length) toast.error(`${e.falhas.length} escolha(s) não salva(s): ${e.falhas.slice(0, 3).join('; ')}`);
      setLote(r.criadas ? r.lote : null);
      toast.success(`Programação gravada: ${r.criadas} criados, ${r.atualizadas} atualizados, ${r.canceladas} cancelados, ${r.vinculadas} vinculados.`);
      if (r.falhas.length) toast.error(`${r.falhas.length} não gravado(s): ${r.falhas.slice(0, 3).map(f => `${f.id} (${f.motivo})`).join('; ')}`);
      setRevisando(false);
      setRecarga(v => v + 1);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível gravar a programação.'); }
    finally { setGravando(false); }
  };

  const desfazer = async () => {
    if (!lote) return;
    if (!window.confirm('Desfazer o lote? Saem só os lançamentos criados neste lote que ainda não foram pagos nem conciliados.')) return;
    setGravando(true);
    try {
      const r = await desfazerServidor({ data: { lote } });
      toast.success(`Lote desfeito: ${r.removidas} removido(s).`);
      if (r.falhas.length) toast.error(`${r.falhas.length} não removido(s): ${r.falhas.slice(0, 3).map(f => `${f.id} (${f.motivo})`).join('; ')}`);
      setLote(null); setRecarga(v => v + 1);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível desfazer o lote.'); }
    finally { setGravando(false); }
  };

  const confirmar = async (ids: string[]) => {
    let ok = 0; const falhas: string[] = [];
    for (const id of ids) {
      const m = aConferir.find(x => x.id === id);
      if (!m) continue;
      const t = trocas[id] ?? {};
      const planoNovo = t.plano && t.plano !== m.planoContas ? t.plano : undefined;
      const bancoNovo = t.banco && t.banco !== m.banco ? t.banco : undefined;
      const cat = planos.find(p => p.nome === planoNovo)?.categoria;
      const agora = new Date().toISOString();
      const r = await confirmarServidor({ data: { id, versao: String(m.updated_at ?? ''), dadosAtuais: m.dados ?? m, troca: { plano: planoNovo, classificacao: cat, banco: bancoNovo }, agora } });
      if (r !== 'ok') { falhas.push(id); continue; }
      ok++;
      // Plano confirmado (ou trocado) vira escolha salva por fornecedor + NF/título e vale para as parcelas do mesmo título
      // que ainda estão sem plano ou a conferir.
      const planoFinal = planoNovo ?? m.planoContas;
      if (planoFinal && (planoNovo || m.sisgp?.planoConferir)) {
        try {
          await trocarPlanoServidor({ data: { original: m, novoPlano: planoFinal, categoria: String(cat ?? m.classificacao ?? ''), agora } });
        } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível salvar a escolha do plano.'); }
      }
    }
    if (ok) toast.success(`${ok} conferido(s).`);
    if (falhas.length) toast.error(`${falhas.length} não conferido(s): alterado no meio ou erro. Recarregue e tente de novo.`);
    setMarcados(new Set()); setRecarga(v => v + 1);
  };

  if (erro) return <div role="alert" className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-800">{erro}</div>;
  if (!previa) return <Progresso etapa={etapa} />;
  if (revisando) {
    return (
      <TelaRevisao plano={previa} planos={planos} bancos={bancos.map((b: any) => String(b.nome))} gravando={gravando}
        onVoltar={() => setRevisando(false)} onGravar={(revisao, vinculos) => void gravar(revisao, vinculos)} />
    );
  }

  const empresas = Object.keys(previa.porEmpresa).sort();
  return (
    <div className="space-y-5" data-programacao-sisgp>
      <div className="bg-card rounded-xl border shadow-sm p-4 space-y-3">
        <h2 className="font-display font-semibold">Prévia da programação SISGP (só títulos em aberto)</h2>
        <label className="text-sm flex items-center gap-2">Data inicial
          <input type="date" aria-label="Data inicial" value={inicio} onChange={e => setInicio(e.target.value)} className="field text-sm" />
        </label>
        <div className="flex flex-wrap items-end gap-3 text-sm" data-baixa-loja>
          <label className="flex items-center gap-2"><input type="checkbox" checked={pagosDinheiro} onChange={e => setPagosDinheiro(e.target.checked)} data-trazer-pagos-dinheiro />Trazer pagos em dinheiro (baixa pela LOJA)</label>
          {pagosDinheiro && <>
            <label className="space-y-1"><span className="block text-xs">Baixa de</span><input type="date" aria-label="Baixa de" value={baixaInicio} onChange={e => setBaixaInicio(e.target.value)} className="field text-sm" /></label>
            <label className="space-y-1"><span className="block text-xs">Baixa até</span><input type="date" aria-label="Baixa até" value={baixaFim} onChange={e => setBaixaFim(e.target.value)} className="field text-sm" /></label>
          </>}
        </div>
        <p className="text-xs text-muted-foreground">PAGO e CANCELADO não são criados. Vencimentos antes da data inicial só são contados. Nada é gravado sem a sua confirmação.</p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm" aria-label="Prévia por empresa">
            <thead className="bg-muted/50"><tr>
              <th className="text-left p-2">Empresa</th><th className="text-right p-2">Linhas lidas</th><th className="text-right p-2">Criar</th><th className="text-right p-2">Atualizar</th>
              <th className="text-right p-2">Cancelar</th><th className="text-right p-2">Antes da data</th><th className="text-right p-2">Pagos</th><th className="text-right p-2">Cancelados (sem ação)</th>
              <th className="text-right p-2">Valor estimado / a definir</th><th className="text-right p-2">Baixa LOJA já existe</th><th className="text-right p-2">Pendência de baixa</th><th className="text-right p-2">Pagos tesouraria</th><th className="text-right p-2">Baixa corrigida (SISGP)</th><th className="text-right p-2">Dinheiro lidos (período)</th><th className="text-right p-2">Dinheiro casados</th><th className="text-right p-2">Ignorados (frota — DENISE)</th><th className="text-right p-2">Empresa não reconhecida</th><th className="text-right p-2">Outros</th><th className="text-right p-2">Em branco</th><th className="text-right p-2">Sem alteração</th>
              <th className="text-right p-2">Mudou no SISGP</th><th className="text-right p-2">Soma</th><th className="text-left p-2">Fecha</th>
            </tr></thead>
            <tbody>
              {empresas.map(e => { const p = previa.porEmpresa[e]!; const soma = somaDosBaldes(p); const fecha = p.lidas === linhasDaAba(e) && soma === p.lidas; return (
                <tr key={e} className="border-t" data-previa-empresa={e} data-fecha={fecha ? 'sim' : 'não'}>
                  <td className="p-2">{e}</td>
                  <td className="p-2 text-right font-mono">{p.lidas} <span className="text-muted-foreground">({linhasDaAba(e)} na aba)</span></td>
                  <td className="p-2 text-right font-mono">{p.criar}</td><td className="p-2 text-right font-mono">{p.atualizar}</td>
                  <td className="p-2 text-right font-mono">{p.cancelar}</td><td className="p-2 text-right font-mono">{p.antesDoInicio}</td>
                  <td className="p-2 text-right font-mono">{p.pagos}</td><td className="p-2 text-right font-mono">{p.canceladosSemAcao}</td>
                  <td className="p-2 text-right font-mono">{p.valorEstimado} / {p.valorAdefinir}</td><td className="p-2 text-right font-mono">{p.pagosDinheiroExistentes}</td><td className="p-2 text-right font-mono">{p.pagosDinheiroPendencia}</td><td className="p-2 text-right font-mono">{p.pagosTesouraria}</td><td className="p-2 text-right font-mono">{p.corrigirBaixa}</td><td className="p-2 text-right font-mono">{previa.dinheiro.lidos[e] ?? 0}</td><td className="p-2 text-right font-mono">{previa.dinheiro.casados[e] ?? 0}</td><td className="p-2 text-right font-mono">{p.ignoradosFrota}</td><td className="p-2 text-right font-mono">{p.naoReconhecida}</td><td className="p-2 text-right font-mono">{p.outros}</td>
                  <td className="p-2 text-right font-mono">{p.vazias}</td><td className="p-2 text-right font-mono">{p.semAlteracao}</td>
                  <td className="p-2 text-right font-mono">{p.conferirNoApp}</td><td className="p-2 text-right font-mono">{soma}</td>
                  <td className={`p-2 ${fecha ? 'text-emerald-700' : 'text-red-700 font-medium'}`}>{fecha ? 'fecha' : 'NÃO FECHA'}</td>
                </tr>); })}
            </tbody>
          </table>
        </div>
        {empresas.length > 0 && (
          <div className="text-xs grid grid-cols-1 md:grid-cols-2 gap-2" data-origens-sisgp>
            {empresas.map(e => { const p = previa.porEmpresa[e]!; return (
              <div key={e} className="border rounded p-2">
                <strong>{e}</strong>
                <span className="block text-muted-foreground">Plano por: {ORIGENS_PLANO.filter(o => p.porOrigemPlano[o]).map(o => `${o} ${p.porOrigemPlano[o]}`).join(' · ') || '—'}</span>
                <span className="block text-muted-foreground">Banco por: {ORIGENS_BANCO.filter(o => p.porOrigemBanco[o]).map(o => `${o} ${p.porOrigemBanco[o]}`).join(' · ') || '—'}</span>
              </div>); })}
          </div>
        )}
        <p className="text-xs" data-casados>Baixas em dinheiro já existentes no app: {previa.pagosJaExistentes.length} título(s) casam com outros tantos lançamentos do Dinheiro (cada lançamento casa com um só título).</p>
        <p className="text-xs" data-totais-sisgp>Total: {previa.totais.lidas} linhas lidas · {somaDosBaldes(previa.totais)} somadas nos baldes · criar {previa.totais.criar} · atualizar {previa.totais.atualizar} · cancelar {previa.totais.cancelar} · antes da data {previa.totais.antesDoInicio} ({formatCurrency(previa.antesDoInicio.valor)}) · pagos {previa.totais.pagos} · baixa corrigida {previa.totais.corrigirBaixa} · cancelados sem ação {previa.totais.canceladosSemAcao} · valor estimado {previa.totais.valorEstimado} · a definir {previa.totais.valorAdefinir} · outros {previa.totais.outros} · em branco {previa.totais.vazias} · sem alteração {previa.totais.semAlteracao} · mudou no SISGP {previa.totais.conferirNoApp}</p>
        <div className="text-xs space-y-1" data-abas-sisgp>
          <strong>Linhas lidas por aba</strong>
          <ul className="list-disc ml-5">
            {leitura.abas.map(a => <li key={a.nome} data-aba={a.nome}>{a.nome}: {a.linhas} linha(s) · {a.sisgp ? `programação SISGP (empresa ${a.empresa})` : 'IGNORADA: layout diferente do SISGP'}</li>)}
          </ul>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button type="button" onClick={() => setRevisando(true)} disabled={gravando || (!previa.criar.length && !previa.atualizar.length && !previa.cancelar.length && !previa.pagosJaExistentes.length)} className="bg-primary text-primary-foreground px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50 flex items-center gap-2" data-revisar>
            {gravando && <Loader2 className="w-4 h-4 animate-spin" />} Revisar antes de gravar
          </button>
          {lote && <button type="button" onClick={() => void desfazer()} disabled={gravando} className="px-3 py-2 rounded-lg border text-sm disabled:opacity-50" data-desfazer-lote>Desfazer lote</button>}
        </div>
      </div>

      {previa.naoReconhecidas.length > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm space-y-2" data-nao-reconhecidas>
          <p className="font-medium">{previa.naoReconhecidas.length} linha(s) de empresa não reconhecida: não importadas (empresas válidas: ATALAIA, H3, LA, M2, OLIVEIRA, RA, VE)</p>
          <ul className="list-disc ml-5 text-xs">{previa.naoReconhecidas.slice(0, 50).map((x, i) => <li key={i}>empresa "{x.empresaTexto}" · título {x.numeroTitulo} · filial {x.filial || '(vazia)'} · {formatCurrency(x.valor)}</li>)}</ul>
          {previa.naoReconhecidas.length > 50 && <p className="text-xs">Mostrando 50 de {previa.naoReconhecidas.length}.</p>}
        </div>
      )}

      {previa.pendencias.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm space-y-2" data-pendencias-sisgp>
          <p className="font-medium flex items-center gap-2"><AlertTriangle className="w-4 h-4" /> {previa.pendencias.length} pendência(s)</p>
          <ul className="list-disc ml-5 text-xs">{previa.pendencias.slice(0, 50).map((p, i) => <li key={i}>{p.empresa} · título {p.numeroTitulo} · {p.descricao} — {p.motivo}</li>)}</ul>
        </div>
      )}

      {previa.pagoNoSisgpEmAbertoNoApp.length > 0 && (
        <div className="bg-card rounded-xl border shadow-sm p-4 text-sm" data-pago-sisgp>
          <p className="font-medium mb-2 flex items-center gap-2"><CheckCircle2 className="w-4 h-4" /> Pago no SISGP e em aberto no app ({previa.pagoNoSisgpEmAbertoNoApp.length}): lance o pagamento</p>
          <ul className="list-disc ml-5 text-xs">{previa.pagoNoSisgpEmAbertoNoApp.slice(0, 50).map(p => <li key={p.id}>{p.empresa} · título {p.numeroTitulo} · {formatCurrency(p.valor)}</li>)}</ul>
        </div>
      )}

      <div className="bg-card rounded-xl border shadow-sm p-4 space-y-3" data-conferencia-sisgp>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="font-display font-semibold">Conferir programação SISGP ({aConferir.length})</h2>
          <button type="button" disabled={!marcados.size} onClick={() => void confirmar([...marcados])} className="px-3 py-2 rounded-lg border text-sm disabled:opacity-50">Confirmar selecionados ({marcados.size})</button>
        </div>
        {aConferir.length > 50 && (
          <div className="flex items-center gap-3 text-xs" data-paginacao-conferencia>
            <button type="button" disabled={paginaConf === 0} onClick={() => setPaginaConf(p => p - 1)} className="px-2 py-1 rounded border disabled:opacity-50">Anterior</button>
            <span>Página {paginaConf + 1} de {Math.ceil(aConferir.length / 50)} · {aConferir.length} lançamentos</span>
            <button type="button" disabled={(paginaConf + 1) * 50 >= aConferir.length} onClick={() => setPaginaConf(p => p + 1)} className="px-2 py-1 rounded border disabled:opacity-50">Próxima</button>
          </div>
        )}
        {!aConferir.length ? <p className="text-sm text-muted-foreground">Nada a conferir.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs" aria-label="Conferir programação SISGP">
              <thead className="bg-muted/50"><tr><th className="p-2"></th><th className="text-left p-2">Vencimento</th><th className="text-left p-2">Empresa</th><th className="text-left p-2">Descrição</th><th className="text-right p-2">Valor</th><th className="text-left p-2">Plano (origem)</th><th className="text-left p-2">Banco (origem)</th><th className="p-2"></th></tr></thead>
              <tbody>
                {aConferir.slice(paginaConf * 50, paginaConf * 50 + 50).map(m => {
                  const t = trocas[m.id] ?? {};
                  return (
                    <tr key={m.id} className="border-t" data-conferir={m.id}>
                      <td className="p-2"><input type="checkbox" aria-label={`Selecionar ${m.id}`} checked={marcados.has(m.id)} onChange={e => setMarcados(s => { const n = new Set(s); if (e.target.checked) n.add(m.id); else n.delete(m.id); return n; })} /></td>
                      <td className="p-2">{String(m.dataVencimento ?? '')}</td>
                      <td className="p-2">{m.empresaNome}</td>
                      <td className="p-2 max-w-[260px] truncate" title={m.item}>{m.item}</td>
                      <td className="p-2 text-right font-mono">{formatCurrency(Number(m.valor ?? 0))}</td>
                      <td className="p-2">
                        <select aria-label={`Plano de ${m.id}`} value={t.plano ?? m.planoContas ?? ''} onChange={e => setTrocas(s => ({ ...s, [m.id]: { ...t, plano: e.target.value } }))} className="field text-xs">
                          {[...new Set([m.planoContas, ...planos.map(p => p.nome)].filter(Boolean))].map(p => <option key={p} value={p}>{p}</option>)}
                        </select>
                        <span className="block text-[10px] text-muted-foreground">{m.sisgp?.planoConferir ? 'a conferir' : 'confirmado'} · {m.sisgp?.planoOrigem}</span>
                        {m.sisgp?.historicoSugeria && <span className="block text-[10px] text-amber-700">histórico indica {m.sisgp.historicoSugeria}{m.sisgp?.evidencia ? ` (${m.sisgp.evidencia})` : ''}</span>}
                      </td>
                      <td className="p-2">
                        <select aria-label={`Banco de ${m.id}`} value={t.banco ?? m.banco ?? ''} onChange={e => setTrocas(s => ({ ...s, [m.id]: { ...t, banco: e.target.value } }))} className="field text-xs">
                          {[...new Set([m.banco, ...bancos.map((b: any) => b.nome)].filter(Boolean))].map(b => <option key={b} value={b}>{b}</option>)}
                        </select>
                        <span className="block text-[10px] text-muted-foreground">{m.sisgp?.bancoConferir ? 'a conferir' : 'confirmado'} · {m.sisgp?.bancoOrigem}</span>
                      </td>
                      <td className="p-2"><button type="button" onClick={() => void confirmar([m.id])} className="px-2 py-1 rounded border">Confirmar</button></td>
                    </tr>);
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
