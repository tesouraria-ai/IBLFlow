'use client';
import { SelectBusca } from '@/components/select-busca';
import { useEffect, useRef, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { Download, Loader2, RefreshCw, Save, Link2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { ligarExtratoIxc, manterCopiaIxc, ignorarCopiaIxc, resolverCopiaIxc, simularLeituraMesIxc, salvarDuplicidadeIxc, vincularDuplicidadeIxc, salvarHorizonteIxc, confirmarVinculoIxc, gravarDeParaPlanosIxc, gravarSincronizacaoIxc, previaDeParaPlanosIxc, salvarDeParaPlanoIxc, simularSincronizacaoIxc } from '@/lib/ixc-sincronizacao.functions';
import { abasPlanosIxc, lerPlanilhaPlanos, ROTULO_ACAO_PREVIA, ROTULO_ACESSO, textoConfianca, type ItemPreviaPlano, type LinhaImportada } from '@/lib/ixc-planos-planilha';
import { gerarXlsxFormatadoAbas } from '@/lib/xlsx-writer';
import { lerXlsx } from '@/lib/xlsx-parser';
import { candidatosManuais, csvPagasNoAppAbertasNoIxc, GRAVACAO_IXC, type PagaNoAppAbertaNoIxc, MENSAGEM_MODO_TESTE, MENSAGEM_RECEITAS_TESTE, MESES_HORIZONTE, MESES_HORIZONTE_MAX, MESES_HORIZONTE_MIN, type AcessoChave, type DeParaPlano, type Detalhe, type LinhaPlanoIxc, type ModoLeitura, type PlanoSincronizacao, type TravasGravacao, type Vinculo } from '@/lib/ixc-sincronizacao';
import { CampoClassificacaoPlano } from '@/components/campo-classificacao-plano';
import { CLASSIFICAR_PELA_DESCRICAO, MOTIVO_DESPESA_PADRAO, MOTIVO_FICHA_SOCIO_CONFIRMAR, type LinhaContaIxc } from '@/lib/ixc-sincronizacao';
import { SOCIOS, socioIndicado } from '@/lib/socios';
import { atualizarAgoraIxc, lerAgendaIxc, salvarAgendaIxc, salvarAgendaReceitasIxc } from '@/lib/ixc-agenda.functions';
import { dataHora, ORIGEM_MANUAL, pendenciasDaUltima, resumoAtualizacaoAgora, resumoExecucao, TEXTO_RECEITAS, type RegistroExecucao } from '@/lib/ixc-agenda';
import { gravarDeParaContasIxc, previaDeParaContasIxc, salvarDecisaoFichaIxc, salvarEscolhaTituloIxc, salvarExclusoesReceitaIxc, salvarRegraReceitaIxc, salvarInicioReceitasIxc } from '@/lib/ixc-sincronizacao.functions';
import { EMPRESAS_RECEITAS_IXC, AVISO_DINHEIRO_IXC } from '@/lib/ixc-receitas-inicio';
import { abasContasIxc, lerPlanilhaContas, type ItemPreviaConta, type LinhaContaImportada } from '@/lib/ixc-contas-planilha';
import { useStore } from '@/lib/store';
import { formatCurrency, formatDate } from '@/lib/utils';

type OperacaoTela = Omit<PlanoSincronizacao['operacoes'][number], 'dados'>;
type PlanoTela = Omit<PlanoSincronizacao, 'operacoes' | 'simuladas'> & { operacoes: OperacaoTela[]; simuladas?: OperacaoTela[] };
const ROTULO_DESTINO = { dinheiro: 'Dinheiro (pago e conciliado)', banco: 'conta do app (pendente de conciliação)', sem_conta: 'sem conta: escolher a conta', ignorada: 'ignorada (não criada nem atualizada)' } as const;
/** Plano ou de-para como texto: "Classificação · Plano", ou "(classificar pela descrição)". */
const textoDePara = (dp: { classificacao: string; planoContas: string; pelaDescricao?: boolean } | null | undefined) =>
  (dp?.pelaDescricao ? CLASSIFICAR_PELA_DESCRICAO : dp ? `${dp.classificacao} · ${dp.planoContas}` : '');
const mesAno = (m: string) => (m.length === 7 ? `${m.slice(5, 7)}/${m.slice(0, 4)}` : m);
/** Linhas da tabela de planos mostradas antes do "Mostrar todos". */
export const PLANOS_VISIVEIS = 30;
/** "Atualizar agora": a tela consulta o histórico a cada 5 s, por no máximo 10 min. */
const INTERVALO_ACOMPANHAMENTO_MS = 5_000;
const PRAZO_ACOMPANHAMENTO_MS = 10 * 60_000;

/** Planos do IXC nos títulos (id_conta): quantidade, exemplo, nome no IXC (quando o planejamento_analitico é lido) e o
 *  de-para editável (campo único Classificação · Plano, só planos de despesa). Sem de-para: o título vira pendência. */
function TabelaPlanos({ acesso, planos, onSalvo }: { acesso: AcessoChave; planos: PlanoSincronizacao['planos']; onSalvo: (id: string, dp: DeParaPlano | null) => void }) {
  const salvar = useServerFn(salvarDeParaPlanoIxc);
  const planoDespesas = useStore(s => s.planoDespesas);
  const planoReceitas = useStore(s => s.planoReceitas);
  const [todos, setTodos] = useState(false);
  const [salvando, setSalvando] = useState<string | null>(null);
  const gravar = async (l: LinhaPlanoIxc, valor: DeParaPlano | null) => {
    setSalvando(l.id);
    try {
      const r = await salvar({ data: { acesso, planoIxc: l.id, valor, antes: l.dePara, ...(l.nomeIxc ? { nomeIxc: l.nomeIxc } : {}) } });
      onSalvo(l.id, r.dePara);
      toast.success(valor ? `De-para do plano IXC ${l.id} salvo. Simule de novo para aplicar.` : `De-para do plano IXC ${l.id} removido.`);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível salvar o de-para.'); }
    finally { setSalvando(null); }
  };
  const linhas = todos ? planos.linhas : planos.linhas.slice(0, PLANOS_VISIVEIS);
  const semDePara = planos.linhas.filter(l => !l.dePara && l.id !== '(vazio)').length;
  return (
    <details className="text-xs border rounded-lg p-2" data-planos-ixc open={semDePara > 0}>
      <summary className="cursor-pointer font-medium">Planos do IXC nos títulos (campo <span className="font-mono">{planos.campo}</span> do fn_apagar): {planos.linhas.length} · sem de-para: <span data-planos-sem-de-para>{semDePara}</span></summary>
      <p className="mt-1 text-muted-foreground">De-para "Plano IXC (id) → Classificação · Plano do app" deste acesso. Título com plano sem de-para vira pendência e não é gravado.{planos.nomesDisponiveis ? '' : ' O nome do plano no IXC aparece aqui quando a consulta da conta contábil analítica for liberada.'}</p>
      <table className="w-full text-xs mt-1" aria-label="Planos do IXC">
        <thead><tr className="text-left text-muted-foreground"><th className="pr-2">Id IXC</th><th className="pr-2">Nome no IXC</th><th className="pr-2 text-right">Títulos</th><th className="pr-2">Exemplo de descrição</th><th className="min-w-[260px]">Classificação · Plano do app</th></tr></thead>
        <tbody>{linhas.map(l => (
          <tr key={l.id} className="border-t align-top" data-plano-ixc={l.id}>
            <td className="pr-2 font-mono">{l.id}</td>
            <td className="pr-2">{l.nomeIxc || '—'}</td>
            <td className="pr-2 text-right font-mono">{l.quantidade}</td>
            <td className="pr-2 break-words [overflow-wrap:anywhere]">{l.exemplo}</td>
            <td className="space-y-1">
              {l.id === '(vazio)' ? <span className="text-muted-foreground">título sem plano no IXC</span> : <>
                <CampoClassificacaoPlano classificacao={l.dePara?.classificacao ?? ''} planoContas={l.dePara?.planoContas ?? ''} sentido="saida" planoReceitas={planoReceitas} planoDespesas={planoDespesas}
                  disabled={salvando === l.id} className="field w-full text-xs" rotulo={`De-para do plano IXC ${l.id}`}
                  onChange={v => { if (v.classificacao && v.planoContas) void gravar(l, v); }} />
                {!l.dePara && l.sugestaoPares && <button type="button" className="underline block" disabled={salvando === l.id} onClick={() => void gravar(l, { classificacao: l.sugestaoPares!.classificacao, planoContas: l.sugestaoPares!.planoContas })} data-usar-sugestao-pares={l.id}>usar sugestão pelos pares do vínculo: {l.sugestaoPares.classificacao} · {l.sugestaoPares.planoContas} ({textoConfianca(l.sugestaoPares)})</button>}
                {!l.dePara && l.sugestao && <button type="button" className="underline" disabled={salvando === l.id} onClick={() => void gravar(l, l.sugestao)} data-usar-sugestao={l.id}>usar sugestão pelo nome: {l.sugestao.classificacao} · {l.sugestao.planoContas}</button>}
                {!l.dePara?.pelaDescricao && <button type="button" className="underline block" disabled={salvando === l.id} onClick={() => { if (window.confirm(`Marcar o plano ${l.id} (${l.quantidade} títulos) para classificar pela descrição?`)) void gravar(l, { classificacao: '', planoContas: '', pelaDescricao: true }); }} data-pela-descricao={l.id}>classificar pela descrição (DESPESA PADRÃO: fornecedor, classificador ou escolha)</button>}
                {l.dePara?.pelaDescricao && <span className="block text-amber-800 dark:text-amber-300" data-pela-descricao-ativo={l.id}>classificado pela descrição: fornecedor, classificador ou escolha na pendência</span>}
                {l.dePara && <button type="button" className="underline text-muted-foreground ml-2" disabled={salvando === l.id} onClick={() => void gravar(l, null)} aria-label={`Limpar de-para do plano IXC ${l.id}`}>limpar</button>}
              </>}
            </td>
          </tr>))}</tbody>
      </table>
      {planos.linhas.length > PLANOS_VISIVEIS && <button type="button" className="underline mt-1" onClick={() => setTodos(t => !t)}>{todos ? `Mostrar só os ${PLANOS_VISIVEIS} primeiros` : `Mostrar todos (${planos.linhas.length})`}</button>}
    </details>
  );
}
const ACESSOS: [AcessoChave, string][] = [['ibl', 'IBL / NET PARA'], ['mlnet', 'ML NET']];
const ROTULO_OP = { criar: 'Criar', atualizar: 'Atualizar', pagar: 'Pagar', cancelar: 'Cancelar', ignorar: 'Ignorar', designorar: 'Desfazer ignorado (regra antiga)', situacao: 'Situação de origem' } as const;
/** Nome dos recursos do IXC na tela (o planejamento_analitico é a "Conta contábil analítica" no IXC). */
export const NOME_RECURSO: Record<string, string> = {
  planejamento_analitico: 'Conta contábil analítica (plano de contas)', fornecedor: 'Fornecedor', fn_apagar: 'Contas a pagar (fn_apagar)',
  fn_areceber_baixas: 'Recebimentos (fn_areceber_baixas)', fn_areceber: 'Contas a receber (fn_areceber)',
};
const nomeRecurso = (r: string) => NOME_RECURSO[r] ?? r;

/** Quantos itens de cada lista aparecem na conferência. */
export const ITENS_POR_LISTA = 20;

/** Vínculo manual: para cada título de "Só no IXC" (ainda não ligado), escolher um lançamento de "Só no app" da
 *  mesma empresa numa lista filtrável por valor, vencimento e descrição. */
function LigarManual({ v, manuais, ligando, filtro, onAbrir, onFiltro, onEscolher }: {
  v: Vinculo; manuais: Record<string, string>; ligando: string | null; filtro: string;
  onAbrir: (ixcId: string) => void; onFiltro: (f: string) => void; onEscolher: (ixcId: string, appId: string) => void;
}) {
  const usados = new Set(Object.values(manuais).filter(Boolean));
  const livres = v.soNoIxc.filter(i => !manuais[i.ixcId]);
  return (
    <div className="space-y-1" data-ligar-manual>
      <p className="font-medium text-xs">Ligar à mão (Só no IXC → Só no app, mesma empresa)</p>
      <table className="w-full text-xs" aria-label="Só no IXC para ligar à mão">
        <thead><tr className="text-left text-muted-foreground"><th className="pr-2">Vencimento</th><th className="pr-2">Descrição</th><th className="pr-2 text-right">Valor</th><th className="pr-2">Empresa</th><th></th></tr></thead>
        <tbody>{livres.slice(0, ITENS_POR_LISTA).map(i => (
          <tr key={i.ixcId} className="border-t align-top" data-so-ixc-item={i.ixcId}>
            <td className="pr-2">{formatDate(i.vencimento)}</td><td className="pr-2">{i.descricao}</td><td className="pr-2 text-right font-mono">{formatCurrency(i.valor)}</td><td className="pr-2">{i.empresa}</td>
            <td>
              {ligando !== i.ixcId ? <button type="button" className="underline" onClick={() => onAbrir(i.ixcId)} aria-label={`Ligar à mão ${i.descricao}`}>ligar à mão</button> : (
                <div className="space-y-1" data-escolha-manual={i.ixcId}>
                  <input className="field text-xs" placeholder="Filtrar por valor, vencimento ou descrição" value={filtro} onChange={e => onFiltro(e.target.value)} aria-label={`Filtrar lançamentos do app para ${i.descricao}`} />
                  <ul className="max-h-48 overflow-auto">{candidatosManuais(v, i, filtro).filter(a => !usados.has(a.appId)).slice(0, 50).map(a => (
                    <li key={a.appId}><button type="button" className="text-left hover:underline" data-candidato-manual={a.appId} onClick={() => onEscolher(i.ixcId, a.appId)}>
                      {formatDate(a.vencimento)} · {a.descricao} · {formatCurrency(a.valor)}
                    </button></li>))}</ul>
                </div>
              )}
            </td>
          </tr>))}</tbody>
      </table>
      {livres.length > ITENS_POR_LISTA && <p className="text-xs text-muted-foreground">Mostrando os primeiros {ITENS_POR_LISTA} de {livres.length}.</p>}
    </div>
  );
}

const baixarArquivo = (nome: string, dados: BlobPart, tipo: string) => {
  const url = URL.createObjectURL(new Blob([dados], { type: tipo }));
  const a = document.createElement('a'); a.href = url; a.download = nome; a.click(); URL.revokeObjectURL(url);
};
const TIPO_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Planilha de de-para dos planos: exportar (acesso simulado ou os dois) e importar de volta, com prévia antes de gravar. */
function PlanilhaPlanos({ acesso, planosPorAcesso }: { acesso: AcessoChave; planosPorAcesso: Partial<Record<AcessoChave, LinhaPlanoIxc[]>> }) {
  const previa = useServerFn(previaDeParaPlanosIxc);
  const gravar = useServerFn(gravarDeParaPlanosIxc);
  const planoDespesas = useStore(s => s.planoDespesas);
  const arquivo = useRef<HTMLInputElement>(null);
  const [linhas, setLinhas] = useState<LinhaImportada[] | null>(null);
  const [itens, setItens] = useState<ItemPreviaPlano[] | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [resultado, setResultado] = useState<string | null>(null);
  const catalogo = (planoDespesas ?? []).map(p => ({ nome: p.nome, categoria: p.categoria }));
  const exportar = (quais: AcessoChave[]) => {
    const abas = abasPlanosIxc(quais.map(a => ({ acesso: a, linhas: planosPorAcesso[a] ?? [] })), catalogo);
    baixarArquivo(`planos_ixc_de_para_${quais.join('_')}.xlsx`, gerarXlsxFormatadoAbas(abas), TIPO_XLSX);
  };
  const ambos = !!planosPorAcesso.ibl && !!planosPorAcesso.mlnet;
  const importar = async (f: File) => {
    setOcupado(true); setResultado(null); setItens(null);
    try {
      const lidas = lerPlanilhaPlanos(await lerXlsx(f, { numerosComoTexto: true, cabecalho: ['Plano IXC (id)', 'Acesso'] }));
      if (lidas.erro) { toast.error(lidas.erro); return; }
      const r = await previa({ data: { linhas: lidas.linhas } });
      setLinhas(lidas.linhas); setItens(r.itens);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível ler a planilha.'); }
    finally { setOcupado(false); if (arquivo.current) arquivo.current.value = ''; }
  };
  const aGravar = (itens ?? []).filter(i => (i.acao === 'novo' || i.acao === 'alterar') && i.acesso && i.depois);
  const confirmar = async () => {
    if (!linhas || !aGravar.length) return;
    if (!window.confirm(`Gravar o de-para de ${aGravar.length} plano(s) do IXC?\nO valor anterior de cada um fica guardado num backup antes da gravação.`)) return;
    setOcupado(true);
    try {
      const r = await gravar({ data: { linhas, conferidos: aGravar.map(i => ({ acesso: i.acesso!, planoIxc: i.planoIxc, antes: i.antes, depois: i.depois! })) } });
      setResultado(`De-para: ${r.gravadas} gravado(s)${r.falhas.length ? `; ${r.falhas.length} não gravado(s): ${r.falhas.map(f => `${ROTULO_ACESSO[f.acesso as AcessoChave] ?? f.acesso} ${f.planoIxc} (${f.motivo})`).join('; ')}` : ''}. Simule de novo para aplicar.`);
      if (r.falhas.length) toast.error(`${r.falhas.length} linha(s) não gravada(s).`); else toast.success('De-para gravado.');
      setItens(null); setLinhas(null);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível gravar o de-para.'); }
    finally { setOcupado(false); }
  };
  const contagem = (a: string) => (itens ?? []).filter(i => i.acao === a).length;
  return (
    <div className="text-xs space-y-2" data-planilha-planos>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => exportar([acesso])} className="px-2 py-1 rounded border flex items-center gap-1"><Download className="w-3.5 h-3.5" /> Exportar planos IXC (Excel) · {ROTULO_ACESSO[acesso]}</button>
        <button type="button" onClick={() => exportar(['ibl', 'mlnet'])} disabled={!ambos} title={ambos ? undefined : 'Simule os dois acessos para exportar juntos'} className="px-2 py-1 rounded border flex items-center gap-1 disabled:opacity-50"><Download className="w-3.5 h-3.5" /> Exportar planos IXC (Excel) · os dois acessos</button>
        <button type="button" onClick={() => arquivo.current?.click()} disabled={ocupado} className="px-2 py-1 rounded border flex items-center gap-1 disabled:opacity-50">{ocupado ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />} Importar de-para</button>
        <input ref={arquivo} type="file" accept=".xlsx" className="hidden" aria-label="Planilha de de-para dos planos" onChange={e => { const f = e.target.files?.[0]; if (f) void importar(f); }} />
      </div>
      {resultado && <p role="status" data-resultado-de-para>{resultado}</p>}
      {itens && (
        <div className="border rounded-lg p-2 space-y-1" data-previa-de-para>
          <p className="font-medium">Prévia da importação: novos {contagem('novo')} · alterados {contagem('alterar')} · iguais {contagem('igual')} · sem escolha {contagem('ignorada')} · inválidos {contagem('invalida')}</p>
          <table className="w-full text-xs" aria-label="Prévia do de-para">
            <thead><tr className="text-left text-muted-foreground"><th className="pr-2">Linha</th><th className="pr-2">Acesso</th><th className="pr-2">Plano IXC</th><th className="pr-2">Resultado</th><th className="pr-2">Antes</th><th>Depois / motivo</th></tr></thead>
            <tbody>{itens.filter(i => i.acao !== 'ignorada' && i.acao !== 'igual').map(i => (
              <tr key={`${i.linha}-${i.planoIxc}`} className={`border-t align-top ${i.acao === 'invalida' ? 'text-red-700 dark:text-red-400' : ''}`} data-previa-linha={i.linha}>
                <td className="pr-2 font-mono">{i.linha}</td><td className="pr-2">{i.acesso ? ROTULO_ACESSO[i.acesso] : '—'}</td><td className="pr-2 font-mono">{i.planoIxc}</td><td className="pr-2">{ROTULO_ACAO_PREVIA[i.acao]}</td>
                <td className="pr-2">{i.antes ? textoDePara(i.antes) : '—'}</td><td>{i.depois ? textoDePara(i.depois) : i.motivo ?? '—'}</td>
              </tr>))}</tbody>
          </table>
          <div className="flex gap-2">
            <button type="button" onClick={() => void confirmar()} disabled={ocupado || !aGravar.length} className="px-3 py-1.5 rounded bg-primary text-primary-foreground disabled:opacity-50">Gravar de-para ({aGravar.length})</button>
            <button type="button" onClick={() => { setItens(null); setLinhas(null); }} className="px-3 py-1.5 rounded border">Cancelar</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** "Pagas no app, em aberto no IXC": nada muda no app; a lista (com exportação) serve para dar a baixa no IXC. */
function PagasNoAppAbertasNoIxc({ itens, acesso }: { itens: PagaNoAppAbertaNoIxc[]; acesso: AcessoChave }) {
  if (!itens.length) return null;
  const exportar = () => {
    const url = URL.createObjectURL(new Blob(['\ufeff' + csvPagasNoAppAbertasNoIxc(itens)], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a'); a.href = url; a.download = `pagas_no_app_em_aberto_no_ixc_${acesso}.csv`; a.click(); URL.revokeObjectURL(url);
  };
  return (
    <div data-lista="pagas-no-app">
      <div className="flex items-center gap-2">
        <p className="font-medium text-xs">Pagas no app, em aberto no IXC ({itens.length}) · nada muda no app; dê a baixa no IXC</p>
        <button type="button" onClick={exportar} className="ml-auto text-xs px-2 py-1 rounded border flex items-center gap-1"><Download className="w-3.5 h-3.5" /> Exportar CSV</button>
      </div>
      <table className="w-full text-xs" aria-label="Pagas no app, em aberto no IXC">
        <thead><tr className="text-left text-muted-foreground"><th className="pr-2">Título IXC</th><th className="pr-2">Descrição</th><th className="pr-2">Pago em</th><th className="pr-2 text-right">Valor</th><th className="pr-2">Conta</th><th>Quem pagou</th></tr></thead>
        <tbody>{itens.slice(0, ITENS_POR_LISTA).map(i => (
          <tr key={i.id} className="border-t align-top" data-paga-no-app={i.ixcId}>
            <td className="pr-2 font-mono">{i.ixcId}</td><td className="pr-2">{i.descricao}</td><td className="pr-2">{i.dataPagamento ? formatDate(i.dataPagamento) : i.conciliado ? 'conciliado' : '—'}</td>
            <td className="pr-2 text-right font-mono">{formatCurrency(i.valor)}</td><td className="pr-2">{i.conta || '—'}</td><td>{i.quemPagou || '—'}</td>
          </tr>))}</tbody>
      </table>
      {itens.length > ITENS_POR_LISTA && <p className="text-xs text-muted-foreground">Mostrando os primeiros {ITENS_POR_LISTA} de {itens.length}; a exportação traz todos.</p>}
    </div>
  );
}

/** Planilha de de-para das contas de pagamento: exportar (conta do acesso simulado) e importar de volta, com prévia. */
function PlanilhaContas({ acesso, contas, opcoes }: { acesso: AcessoChave; contas: LinhaContaIxc[]; opcoes: string[] }) {
  const previa = useServerFn(previaDeParaContasIxc);
  const gravar = useServerFn(gravarDeParaContasIxc);
  const arquivo = useRef<HTMLInputElement>(null);
  const [linhas, setLinhas] = useState<LinhaContaImportada[] | null>(null);
  const [itens, setItens] = useState<ItemPreviaConta[] | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [resultado, setResultado] = useState<string | null>(null);
  const exportar = () => baixarArquivo(`contas_ixc_de_para_${acesso}.xlsx`, gerarXlsxFormatadoAbas(abasContasIxc([{ acesso, contas }], opcoes)), TIPO_XLSX);
  const importar = async (f: File) => {
    setOcupado(true); setResultado(null); setItens(null);
    try {
      const lidas = lerPlanilhaContas(await lerXlsx(f, { numerosComoTexto: true, cabecalho: ['Conta IXC (id)', 'Acesso'] }));
      if (lidas.erro) { toast.error(lidas.erro); return; }
      const r = await previa({ data: { linhas: lidas.linhas } });
      setLinhas(lidas.linhas); setItens(r.itens);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível ler a planilha.'); }
    finally { setOcupado(false); if (arquivo.current) arquivo.current.value = ''; }
  };
  const aGravar = (itens ?? []).filter(i => (i.acao === 'novo' || i.acao === 'alterar') && i.acesso && i.depois);
  const confirmar = async () => {
    if (!linhas || !aGravar.length) return;
    if (!window.confirm(`Gravar o de-para de ${aGravar.length} conta(s) do IXC?\nO valor anterior de cada uma fica guardado num backup antes da gravação.`)) return;
    setOcupado(true);
    try {
      const r = await gravar({ data: { linhas, conferidos: aGravar.map(i => ({ acesso: i.acesso!, contaIxc: i.contaIxc, antes: i.antes, depois: i.depois! })) } });
      setResultado(`De-para de contas: ${r.gravadas} gravado(s)${r.falhas.length ? `; ${r.falhas.length} não gravado(s): ${r.falhas.map(f => `${ROTULO_ACESSO[f.acesso as AcessoChave] ?? f.acesso} conta ${f.contaIxc} (${f.motivo})`).join('; ')}` : ''}. Simule de novo para aplicar.`);
      if (r.falhas.length) toast.error(`${r.falhas.length} linha(s) não gravada(s).`); else toast.success('De-para de contas gravado.');
      setItens(null); setLinhas(null);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível gravar o de-para das contas.'); }
    finally { setOcupado(false); }
  };
  const contagem = (a: string) => (itens ?? []).filter(i => i.acao === a).length;
  return (
    <div className="text-xs space-y-2" data-planilha-contas>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={exportar} disabled={!contas.length} className="px-2 py-1 rounded border flex items-center gap-1 disabled:opacity-50"><Download className="w-3.5 h-3.5" /> Exportar contas IXC (Excel) · {ROTULO_ACESSO[acesso]}</button>
        <button type="button" onClick={() => arquivo.current?.click()} disabled={ocupado} className="px-2 py-1 rounded border flex items-center gap-1 disabled:opacity-50">{ocupado ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />} Importar de-para de contas</button>
        <input ref={arquivo} type="file" accept=".xlsx" className="hidden" aria-label="Planilha de de-para das contas" onChange={e => { const f = e.target.files?.[0]; if (f) void importar(f); }} />
      </div>
      {resultado && <p role="status" data-resultado-de-para-contas>{resultado}</p>}
      {itens && (
        <div className="border rounded-lg p-2 space-y-1" data-previa-de-para-contas>
          <p className="font-medium">Prévia da importação: novas {contagem('novo')} · alteradas {contagem('alterar')} · iguais {contagem('igual')} · sem escolha {contagem('ignorada')} · inválidas {contagem('invalida')}</p>
          <table className="w-full text-xs" aria-label="Prévia do de-para das contas">
            <thead><tr className="text-left text-muted-foreground"><th className="pr-2">Linha</th><th className="pr-2">Acesso</th><th className="pr-2">Conta IXC</th><th className="pr-2">Resultado</th><th className="pr-2">Antes</th><th>Depois / motivo</th></tr></thead>
            <tbody>{itens.filter(i => i.acao !== 'ignorada' && i.acao !== 'igual').map(i => (
              <tr key={`${i.linha}-${i.contaIxc}`} className={`border-t align-top ${i.acao === 'invalida' ? 'text-red-700 dark:text-red-400' : ''}`} data-previa-conta-linha={i.linha}>
                <td className="pr-2 font-mono">{i.linha}</td><td className="pr-2">{i.acesso ? ROTULO_ACESSO[i.acesso] : '—'}</td><td className="pr-2 font-mono">{i.contaIxc}</td><td className="pr-2">{ROTULO_ACAO_PREVIA[i.acao]}</td>
                <td className="pr-2">{i.antes ?? '—'}</td><td>{i.depois ?? i.motivo ?? '—'}</td>
              </tr>))}</tbody>
          </table>
          <div className="flex gap-2">
            <button type="button" onClick={() => void confirmar()} disabled={ocupado || !aGravar.length} className="px-3 py-1.5 rounded bg-primary text-primary-foreground disabled:opacity-50">Gravar de-para das contas ({aGravar.length})</button>
            <button type="button" onClick={() => { setItens(null); setLinhas(null); }} className="px-3 py-1.5 rounded border">Cancelar</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** "DESPESA PADRÃO – escolher plano": o analista escolhe o plano do título; a escolha vale só para esse título. */
function EscolhasDespesaPadrao({ acesso, pendencias }: { acesso: AcessoChave; pendencias: { ixcId: string; descricao: string; motivo: string; detalhe?: Detalhe }[] }) {
  const salvar = useServerFn(salvarEscolhaTituloIxc);
  const planoDespesas = useStore(s => s.planoDespesas);
  const planoReceitas = useStore(s => s.planoReceitas);
  const [valores, setValores] = useState<Record<string, { classificacao: string; planoContas: string }>>({});
  const [salvando, setSalvando] = useState<string | null>(null);
  const [salvos, setSalvos] = useState<Record<string, boolean>>({});
  const lista = pendencias.filter(p => p.motivo.startsWith(MOTIVO_DESPESA_PADRAO));
  if (!lista.length) return null;
  const gravar = async (ixcId: string) => {
    const v = valores[ixcId];
    if (!v?.classificacao || !v.planoContas) return;
    setSalvando(ixcId);
    try { await salvar({ data: { acesso, ixcId, valor: v } }); setSalvos(x => ({ ...x, [ixcId]: true })); toast.success('Escolha salva. Simule de novo para aplicar.'); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível salvar a escolha.'); }
    finally { setSalvando(null); }
  };
  return (
    <div className="space-y-1" data-lista="despesa-padrao">
      <p className="font-medium text-xs text-amber-800 dark:text-amber-300">DESPESA PADRÃO – escolher plano ({lista.length}) · não gravam até a escolha; a escolha vale só para o título</p>
      <table className="w-full text-xs" aria-label="DESPESA PADRÃO – escolher plano">
        <thead><tr className="text-left text-muted-foreground"><th className="pr-2">Fornecedor</th><th className="pr-2 text-right">Valor</th><th className="pr-2">Vencimento</th><th className="pr-2">Descrição</th><th className="min-w-[260px]">Classificação · Plano de despesa</th></tr></thead>
        <tbody>{lista.slice(0, ITENS_POR_LISTA).map(p => (
          <tr key={p.ixcId} className="border-t align-top" data-despesa-padrao={p.ixcId}>
            <td className="pr-2">{p.detalhe?.fornecedor || '—'}</td>
            <td className="pr-2 text-right font-mono">{p.detalhe ? formatCurrency(p.detalhe.valor) : '—'}</td>
            <td className="pr-2">{p.detalhe?.vencimento ? formatDate(p.detalhe.vencimento) : '—'}</td>
            <td className="pr-2">{p.descricao}</td>
            <td className="space-y-1">
              <CampoClassificacaoPlano classificacao={valores[p.ixcId]?.classificacao ?? ''} planoContas={valores[p.ixcId]?.planoContas ?? ''} sentido="saida" planoReceitas={planoReceitas} planoDespesas={planoDespesas}
                disabled={salvando === p.ixcId} className="field w-full text-xs" rotulo={`Plano do título ${p.ixcId}`}
                onChange={v => setValores(x => ({ ...x, [p.ixcId]: v }))} />
              <button type="button" onClick={() => void gravar(p.ixcId)} disabled={salvando === p.ixcId || !valores[p.ixcId]?.planoContas} className="underline disabled:opacity-50" data-salvar-escolha={p.ixcId}>
                {salvos[p.ixcId] ? 'escolha salva' : 'salvar escolha'}
              </button>
            </td>
          </tr>))}</tbody>
      </table>
      {lista.length > ITENS_POR_LISTA && <p className="text-xs text-muted-foreground">Mostrando os primeiros {ITENS_POR_LISTA} de {lista.length}.</p>}
    </div>
  );
}

/** "Conta diferente no IXC": conciliadas no app com outra conta no IXC. Nada é gravado; a conta do extrato fica. */
function ContasDiferentesNoIxc({ itens }: { itens: { id: string; ixcId: string; descricao: string; empresa: string; contaApp: string; contaIxc: string }[] }) {
  if (!itens.length) return null;
  return (
    <div data-lista="contas-diferentes-no-ixc">
      <p className="font-medium text-xs">Conta diferente no IXC ({itens.length}) · conciliadas no app: a conta do extrato fica; nada é gravado</p>
      <table className="w-full text-xs" aria-label="Conta diferente no IXC">
        <thead><tr className="text-left text-muted-foreground"><th className="pr-2">Título IXC</th><th className="pr-2">Descrição</th><th className="pr-2">Empresa</th><th className="pr-2">Conta no app</th><th>Conta no IXC</th></tr></thead>
        <tbody>{itens.slice(0, ITENS_POR_LISTA).map(i => (
          <tr key={i.id} className="border-t align-top" data-conta-diferente={i.ixcId}>
            <td className="pr-2 font-mono">{i.ixcId}</td><td className="pr-2">{i.descricao}</td><td className="pr-2">{i.empresa || '—'}</td><td className="pr-2">{i.contaApp || '—'}</td><td>{i.contaIxc}</td>
          </tr>))}</tbody>
      </table>
    </div>
  );
}

/** "Possível Ficha Sócio — confirmar": o analista escolhe "Ficha Sócio" (sócio pré-selecionado pelo fornecedor; pago e
 *  conciliado na conta da ficha, com o crédito na ficha) ou "Despesa normal" (conta de pagamento do IXC). Vale para o
 *  título e, se marcado, para as parcelas da mesma descrição base. Nada é gravado antes da decisão. */
function FichaSocioConfirmar({ acesso, pendencias }: { acesso: AcessoChave; pendencias: { ixcId: string; descricao: string; motivo: string; detalhe?: Detalhe }[] }) {
  const salvar = useServerFn(salvarDecisaoFichaIxc);
  const [escolhas, setEscolhas] = useState<Record<string, { socio: string; aplicar: boolean }>>({});
  const [salvando, setSalvando] = useState<string | null>(null);
  const [salvos, setSalvos] = useState<Record<string, string>>({});
  const lista = pendencias.filter(p => p.motivo.startsWith(MOTIVO_FICHA_SOCIO_CONFIRMAR));
  if (!lista.length) return null;
  const socioPadrao = (p: { detalhe?: Detalhe }) => socioIndicado([p.detalhe?.fornecedor]) ?? '';
  const decidir = async (p: { ixcId: string; descricao: string; detalhe?: Detalhe }, decisao: 'ficha' | 'normal') => {
    const e = escolhas[p.ixcId] ?? { socio: socioPadrao(p), aplicar: false };
    if (decisao === 'ficha' && !e.socio) { toast.error('Escolha o sócio da Ficha Sócio.'); return; }
    setSalvando(p.ixcId);
    try {
      await salvar({ data: { acesso, ixcId: p.ixcId, descricao: p.descricao, decisao: { decisao, ...(decisao === 'ficha' ? { socio: e.socio } : {}) }, aplicarParcelas: e.aplicar } });
      setSalvos(x => ({ ...x, [p.ixcId]: decisao === 'ficha' ? `Ficha Sócio (${e.socio})` : 'despesa normal' }));
      toast.success('Decisão salva. Simule de novo para aplicar.');
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Não foi possível salvar a decisão.'); }
    finally { setSalvando(null); }
  };
  return (
    <div className="space-y-1" data-lista="ficha-socio-confirmar">
      <p className="font-medium text-xs text-amber-800 dark:text-amber-300">Possível Ficha Sócio — confirmar ({lista.length}) · não gravam até a decisão</p>
      <table className="w-full text-xs" aria-label="Possível Ficha Sócio — confirmar">
        <thead><tr className="text-left text-muted-foreground"><th className="pr-2">Fornecedor</th><th className="pr-2 text-right">Valor</th><th className="pr-2">Vencimento</th><th className="pr-2">Descrição</th><th className="min-w-[280px]">Decisão</th></tr></thead>
        <tbody>{lista.slice(0, ITENS_POR_LISTA).map(p => {
          const e = escolhas[p.ixcId] ?? { socio: socioPadrao(p), aplicar: false };
          return (
            <tr key={p.ixcId} className="border-t align-top" data-ficha-socio-item={p.ixcId}>
              <td className="pr-2">{p.detalhe?.fornecedor || '—'}</td>
              <td className="pr-2 text-right font-mono">{p.detalhe ? formatCurrency(p.detalhe.valor) : '—'}</td>
              <td className="pr-2">{p.detalhe?.vencimento ? formatDate(p.detalhe.vencimento) : '—'}</td>
              <td className="pr-2">{p.descricao}</td>
              <td className="space-y-1">
                <select className="field w-full text-xs" aria-label={`Sócio da ficha do título ${p.ixcId}`} value={e.socio} disabled={salvando === p.ixcId}
                  onChange={ev => setEscolhas(x => ({ ...x, [p.ixcId]: { ...e, socio: ev.target.value } }))} data-socio-ficha={p.ixcId}>
                  <option value="">— escolha o sócio —</option>
                  {SOCIOS.map(n => <option key={n} value={n}>{n}</option>)}
                </select>
                <label className="flex items-center gap-1"><input type="checkbox" checked={e.aplicar} disabled={salvando === p.ixcId} onChange={ev => setEscolhas(x => ({ ...x, [p.ixcId]: { ...e, aplicar: ev.target.checked } }))} data-aplicar-parcelas={p.ixcId} /> aplicar às demais parcelas deste título</label>
                <div className="flex gap-2">
                  <button type="button" onClick={() => void decidir(p, 'ficha')} disabled={salvando === p.ixcId || !e.socio} className="underline disabled:opacity-50 disabled:no-underline" title={e.socio ? undefined : 'Escolha o sócio para confirmar a Ficha Sócio'} data-decidir-ficha={p.ixcId}>Ficha Sócio</button>
                  <button type="button" onClick={() => void decidir(p, 'normal')} disabled={salvando === p.ixcId} className="underline" data-decidir-normal={p.ixcId}>Despesa normal</button>
                </div>
                {salvos[p.ixcId] && <span className="block text-muted-foreground">decisão salva: {salvos[p.ixcId]}</span>}
              </td>
            </tr>);
        })}</tbody>
      </table>
      {lista.length > ITENS_POR_LISTA && <p className="text-xs text-muted-foreground">Mostrando os primeiros {ITENS_POR_LISTA} de {lista.length}.</p>}
    </div>
  );
}

/** "Ficha Sócio — aguardando pagamento no IXC": decididos como ficha e ainda não pagos. Não são pendência; a lista
 *  fica recolhida e grava sozinha, com o crédito, quando o título for pago. */
function FichaAguardandoPagamento({ itens }: { itens: { ixcId: string; descricao: string; socio: string; valor: number; vencimento: string }[] }) {
  if (!itens.length) return null;
  return (
    <details className="text-xs border rounded-lg p-2" data-lista="ficha-aguardando">
      <summary className="cursor-pointer font-medium">Ficha Sócio — aguardando pagamento no IXC ({itens.length}) · grava sozinha quando o título for pago</summary>
      <table className="w-full text-xs mt-1" aria-label="Ficha Sócio — aguardando pagamento no IXC">
        <thead><tr className="text-left text-muted-foreground"><th className="pr-2">Título IXC</th><th className="pr-2">Descrição</th><th className="pr-2">Sócio</th><th className="pr-2 text-right">Valor</th><th>Vencimento</th></tr></thead>
        <tbody>{itens.slice(0, ITENS_POR_LISTA).map(i => (
          <tr key={i.ixcId} className="border-t" data-aguardando={i.ixcId}>
            <td className="pr-2 font-mono">{i.ixcId}</td><td className="pr-2">{i.descricao}</td><td className="pr-2">{i.socio}</td>
            <td className="pr-2 text-right font-mono">{formatCurrency(i.valor)}</td><td>{i.vencimento ? formatDate(i.vencimento) : '—'}</td>
          </tr>))}</tbody>
      </table>
      {itens.length > ITENS_POR_LISTA && <p className="text-muted-foreground">Mostrando os primeiros {ITENS_POR_LISTA} de {itens.length}.</p>}
    </details>
  );
}

/** Lista de conferência: os 20 primeiros itens, com fornecedor, valor, vencimento e filial do IXC. */
function ListaConferencia({ id, titulo, itens, classe = '' }: { id: string; titulo: string; itens: { chave: string; descricao: string; motivo?: string; detalhe?: Detalhe }[]; classe?: string }) {
  if (!itens.length) return null;
  return (
    <div data-lista={id}>
      <p className={`font-medium text-xs ${classe}`}>{titulo} ({itens.length}){itens.length > ITENS_POR_LISTA ? ` · primeiros ${ITENS_POR_LISTA}` : ''}</p>
      <table className="w-full text-xs" aria-label={titulo}>
        <thead><tr className="text-left text-muted-foreground"><th className="pr-2">Fornecedor</th><th className="pr-2 text-right">Valor</th><th className="pr-2">Vencimento</th><th className="pr-2">Filial</th><th>Descrição / motivo</th></tr></thead>
        <tbody>{itens.slice(0, ITENS_POR_LISTA).map(x => (
          <tr key={x.chave} className="border-t align-top" data-item={x.chave}>
            <td className="pr-2">{x.detalhe?.fornecedor || '—'}</td>
            <td className="pr-2 text-right font-mono">{x.detalhe ? formatCurrency(x.detalhe.valor) : '—'}</td>
            <td className="pr-2">{x.detalhe?.vencimento ? formatDate(x.detalhe.vencimento) : '—'}</td>
            <td className="pr-2 font-mono">{x.detalhe?.filial || '—'}</td>
            <td>{x.descricao}{x.motivo ? `: ${x.motivo}` : ''}</td>
          </tr>))}</tbody>
      </table>
    </div>
  );
}

/** Sincronização IXC (só admin): simula, mostra o resumo, o vínculo (primeira vez) e os avisos, e só grava depois da
 *  confirmação. Um acesso por vez. */
/** Sincronização automática (despesas) por acesso: liga/desliga (só admin), pausa/retoma e o histórico das execuções. */
const dataBr = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
type AcessoAgenda = { acesso: AcessoChave; automatica: boolean; pausada: boolean; receitasAutomaticas: { automatica: boolean; pausada: boolean }; historico: RegistroExecucao[] };
function AgendaIxc() {
  const ler = useServerFn(lerAgendaIxc);
  const salvar = useServerFn(salvarAgendaIxc);
  const salvarReceitas = useServerFn(salvarAgendaReceitasIxc);
  const [acessos, setAcessos] = useState<AcessoAgenda[]>([]);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const carregar = async () => {
    try { const r = await ler({ data: {} }); setAcessos(((r?.acessos ?? []) as AcessoAgenda[]).map(a => ({ ...a, receitasAutomaticas: a.receitasAutomaticas ?? { automatica: false, pausada: false } }))); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível ler a sincronização automática.'); }
  };
  useEffect(() => { void carregar(); }, []);
  const alterarReceitas = async (acesso: AcessoChave, patch: { automatica?: boolean; pausada?: boolean }) => {
    setOcupado(acesso);
    try { await salvarReceitas({ data: { acesso, ...patch } }); await carregar(); toast.success('Recebimentos automáticos atualizados.'); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível alterar os recebimentos automáticos.'); }
    finally { setOcupado(null); }
  };
  const alterar = async (acesso: AcessoChave, patch: { automatica?: boolean; pausada?: boolean }) => {
    setOcupado(acesso);
    try { await salvar({ data: { acesso, ...patch } }); await carregar(); toast.success('Sincronização automática atualizada.'); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível alterar a sincronização automática.'); }
    finally { setOcupado(null); }
  };
  if (!acessos.length) return null;
  return (
    <div className="border rounded-lg p-3 space-y-2 text-xs" aria-label="Sincronização automática" data-agenda-ixc>
      <p className="font-medium">Sincronização automática · de 2 em 2 horas, das 7h às 19h (Brasília), de segunda a sábado</p>
      <p className="text-muted-foreground" data-agenda-receitas-info>Despesas e recebimentos em dinheiro têm interruptores separados (ambos começam desligados). Recebimentos automáticos seguem as mesmas regras da gravação manual; com o interruptor desligado, a automática não lê recebimentos. A gravação manual continua pelo botão "Gravar sincronização", com a prévia, depois da sua confirmação.</p>
      <p className="text-muted-foreground">Só roda para o acesso com vínculo concluído e não pausado. Grava criar, atualizar, pagar e cancelar; pendências, conflitos e diferenças informativas ficam aqui e não são gravados.</p>
      {acessos.map(a => (
        <div key={a.acesso} className="border-t pt-2 space-y-1" data-agenda-acesso={a.acesso}>
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-medium">{ROTULO_ACESSO[a.acesso]}</span>
            <label className="flex items-center gap-1"><input type="checkbox" checked={a.automatica} disabled={ocupado === a.acesso} onChange={e => void alterar(a.acesso, { automatica: e.target.checked })} data-automatica={a.acesso} /> Sincronização automática</label>
            <button type="button" className="px-2 py-1 rounded border disabled:opacity-50" disabled={ocupado === a.acesso} onClick={() => void alterar(a.acesso, { pausada: !a.pausada })} data-pausa={a.acesso}>{a.pausada ? 'Retomar' : 'Pausar'}</button>
            {a.pausada && <span className="text-amber-800 dark:text-amber-300">pausada</span>}
            {!a.automatica && <span className="text-muted-foreground">desligada</span>}
          </div>
          <div className="flex flex-wrap items-center gap-3" data-agenda-receitas={a.acesso}>
            <span className="text-muted-foreground">Recebimentos em dinheiro:</span>
            <label className="flex items-center gap-1"><input type="checkbox" checked={a.receitasAutomaticas.automatica} disabled={ocupado === a.acesso} onChange={e => void alterarReceitas(a.acesso, { automatica: e.target.checked })} data-automatica-receitas={a.acesso} /> Recebimentos automáticos</label>
            <button type="button" className="px-2 py-1 rounded border disabled:opacity-50" disabled={ocupado === a.acesso} onClick={() => void alterarReceitas(a.acesso, { pausada: !a.receitasAutomaticas.pausada })} data-pausa-receitas={a.acesso}>{a.receitasAutomaticas.pausada ? 'Ligar' : 'Pausar'}</button>
            {a.receitasAutomaticas.pausada && <span className="text-amber-800 dark:text-amber-300">pausados</span>}
            {!a.receitasAutomaticas.automatica && <span className="text-muted-foreground">desligados</span>}
          </div>
          <p data-ultima-execucao={a.acesso}>{resumoExecucao(a.historico[0])}</p>
          <p data-pendencias-automatica={a.acesso}>{pendenciasDaUltima(a.historico)} pendência(s) na última execução (ficam na simulação, sem gravar)</p>
          {a.historico.length > 0 && (
            <details>
              <summary className="cursor-pointer">Histórico (últimas {a.historico.length})</summary>
              <table className="w-full mt-1" aria-label={`Histórico da sincronização automática ${ROTULO_ACESSO[a.acesso]}`}>
                <thead><tr className="text-left text-muted-foreground"><th className="pr-2">Início</th><th className="pr-2">Origem</th><th className="pr-2">Modo</th><th className="pr-2">Período lido</th><th className="pr-2 text-right">Lidos</th><th className="pr-2">Status</th><th className="pr-2 text-right">Criados</th><th className="pr-2 text-right">Atualizados</th><th className="pr-2 text-right">Pagos</th><th className="pr-2 text-right">Cancelados</th><th className="pr-2 text-right">Pendências</th><th className="pr-2">Recebimentos</th><th className="pr-2">Tempo</th></tr></thead>
                <tbody>{a.historico.map((h, i) => (
                  <tr key={`${h.inicio}-${i}`} className="border-t" data-historico-linha>
                    <td className="pr-2">{dataHora(h.inicio)}</td>
                    <td className="pr-2" data-origem>{h.origem === ORIGEM_MANUAL ? 'atualizar agora' : 'automática'}</td>
                    <td className="pr-2" data-modo>{h.modo === 'mes' ? 'mês' : h.modo === 'completa' ? 'completa' : '—'}</td>
                    <td className="pr-2" data-periodo>{h.periodo ? `${dataBr(h.periodo.inicio)} a ${h.periodo.fim ? dataBr(h.periodo.fim) : 'hoje'}` : '—'}</td>
                    <td className="pr-2 text-right font-mono" data-lidos>{h.lidos ?? 0}</td>
                    <td className="pr-2">{h.status === 'ok' ? 'gravada' : (h.erro ?? h.status)}</td>
                    <td className="pr-2 text-right font-mono">{h.criados}</td><td className="pr-2 text-right font-mono">{h.atualizados}</td>
                    <td className="pr-2 text-right font-mono">{h.pagos}</td><td className="pr-2 text-right font-mono">{h.cancelados}</td><td className="pr-2 text-right font-mono">{h.pendencias}</td>
                    <td className="pr-2" data-receitas-historico>{h.receitas ? (h.receitas.status === 'ok' ? `${h.receitas.criados} criados · ${h.receitas.atualizados} atualizados · ${h.receitas.estornados} estornados · ${h.receitas.pendencias} pendências` : (TEXTO_RECEITAS[h.receitas.status] + (h.receitas.erro ? ` (${h.receitas.erro})` : ''))) : '—'}</td>
                    <td className="pr-2 font-mono" data-tempos>{h.tempos ? `total ${Math.round(h.tempos.totalMs / 1000)} s${h.tempos.receitasMs !== null ? ` · recebimentos ${Math.round(h.tempos.receitasMs / 1000)} s` : ''}` : '—'}</td>
                  </tr>))}</tbody>
              </table>
            </details>
          )}
        </div>
      ))}
    </div>
  );
}

export function IxcSincronizacaoAdmin({ isAdmin, gravacao = GRAVACAO_IXC }: { isAdmin: boolean; gravacao?: TravasGravacao }) {
  const somenteSimulacao = !gravacao.despesas && !gravacao.receitas;
  const simular = useServerFn(simularSincronizacaoIxc);
  const salvarHorizonte = useServerFn(salvarHorizonteIxc);
  const salvarRegra = useServerFn(salvarRegraReceitaIxc);
  const salvarInicio = useServerFn(salvarInicioReceitasIxc);
  const [iniciosEdit, setIniciosEdit] = useState<Record<string, string> | null>(null);
  const salvarExclusoes = useServerFn(salvarExclusoesReceitaIxc);
  // Período da comparação A × B (só a comparação; "seriam criados" segue a regra escolhida, desde 01/11/2026).
  const [periodoCmp, setPeriodoCmp] = useState<{ de: string; ate: string }>({ de: '2026-11-01', ate: '' });
  const [termosEdit, setTermosEdit] = useState<string[] | null>(null);
  const [novoTermo, setNovoTermo] = useState('');
  const gravar = useServerFn(gravarSincronizacaoIxc);
  const vincular = useServerFn(confirmarVinculoIxc);
  const salvarDuplicidade = useServerFn(salvarDuplicidadeIxc);
  const vincularDuplicidade = useServerFn(vincularDuplicidadeIxc);
  const simularMes = useServerFn(simularLeituraMesIxc);
  const resolverCopia = useServerFn(resolverCopiaIxc);
  const ignorarCopia = useServerFn(ignorarCopiaIxc);
  const manterCopia = useServerFn(manterCopiaIxc);
  const ligarExtrato = useServerFn(ligarExtratoIxc);
  const [filtroCopia, setFiltroCopia] = useState<{ pago: 'todos' | 'banco' | 'dinheiro'; empresa: string }>({ pago: 'todos', empresa: '' });
  const [leituraMes, setLeituraMes] = useState<{ acesso: AcessoChave; leitura: NonNullable<PlanoSincronizacao['leitura']>; completo: boolean } | null>(null);
  /** Só leitura: mostra o período e a contagem por vencimento e por data de pagamento. Não grava nada. */
  const simularModoMes = async (a: AcessoChave) => {
    setOcupado('simular'); setLeituraMes(null);
    try { const r = await simularMes({ data: { acesso: a } }); setLeituraMes(r as any); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível ler o IXC.'); }
    finally { setOcupado(null); }
  };
  const [acesso, setAcesso] = useState<AcessoChave | null>(null);
  const [plano, setPlano] = useState<PlanoTela | null>(null);
  // Horizonte: meses depois da sincronização em que os vencimentos são criados (configurável, 1 a 12; padrão 3).
  const [horizonteMeses, setHorizonteMeses] = useState<number>(MESES_HORIZONTE);
  const [salvandoHorizonte, setSalvandoHorizonte] = useState(false);
  const gravarHorizonte = async () => {
    setSalvandoHorizonte(true);
    try { const r = await salvarHorizonte({ data: { meses: horizonteMeses } }); setHorizonteMeses(r.meses); toast.success(`Horizonte de ${r.meses} mês(es) salvo. Simule de novo para aplicar.`); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível salvar o horizonte.'); }
    finally { setSalvandoHorizonte(false); }
  };
  const [ocupado, setOcupado] = useState<'simular' | 'gravar' | 'vincular' | null>(null);
  const [escolhas, setEscolhas] = useState<Record<string, string>>({}); // ixcId → appId ('' = não vincular)
  // Pares feitos à mão ("Só no IXC" × "Só no app" da mesma empresa): ixcId → appId; vão para os pares, marcados "manual".
  const [manuais, setManuais] = useState<Record<string, string>>({});
  const [ligando, setLigando] = useState<string | null>(null); // ixcId com a lista de escolha aberta
  const [filtroManual, setFiltroManual] = useState('');
  const [resultado, setResultado] = useState<string | null>(null);
  // Planos de cada acesso já simulado (para exportar um acesso ou os dois juntos).
  const [planosPorAcesso, setPlanosPorAcesso] = useState<Partial<Record<AcessoChave, LinhaPlanoIxc[]>>>({});
  // "Atualizar agora": roda no servidor (sem prévia); a tela só acompanha o registro no histórico.
  const atualizarAgora = useServerFn(atualizarAgoraIxc);
  const lerAgenda = useServerFn(lerAgendaIxc);
  const [atualizando, setAtualizando] = useState<{ acesso: AcessoChave; modo: ModoLeitura } | null>(null);
  const [ultimaAtualizacao, setUltimaAtualizacao] = useState<{ acesso: AcessoChave; registro: RegistroExecucao | null } | null>(null);
  const montado = useRef(true);
  useEffect(() => { montado.current = true; return () => { montado.current = false; }; }, []);
  if (!isAdmin) return null;

  /** Consulta o histórico a cada 5 s, por no máximo 10 min, até aparecer o registro desta execução (origem manual, a
   *  partir do início). Se a tela fechar, para. Não repete a execução: só lê. */
  const acompanharAtualizacao = async (acesso: AcessoChave, iniciadoEm: string): Promise<RegistroExecucao | null> => {
    const limite = Date.now() + PRAZO_ACOMPANHAMENTO_MS;
    while (montado.current && Date.now() < limite) {
      await new Promise(resolver => setTimeout(resolver, INTERVALO_ACOMPANHAMENTO_MS));
      if (!montado.current) break;
      try {
        const r = await lerAgenda({ data: {} });
        const achado = ((r?.acessos ?? []) as AcessoAgenda[]).find(x => x.acesso === acesso)?.historico.find(h => h.origem === ORIGEM_MANUAL && h.inicio >= iniciadoEm);
        if (achado) return achado;
      } catch { /* uma leitura que falha não encerra o acompanhamento: tenta de novo até o prazo */ }
    }
    return null;
  };
  const atualizarAgoraAcesso = async (acesso: AcessoChave, modo: ModoLeitura) => {
    if (!window.confirm('Sincronizar agora com o IXC? Vai gravar criações, atualizações, pagamentos e cancelamentos, igual à sincronização automática.')) return;
    setUltimaAtualizacao(null); setAtualizando({ acesso, modo });
    try {
      const r = await atualizarAgora({ data: { acesso, modo } });
      if (r.status === 'ja_rodando') { toast.error(`Já existe uma sincronização em andamento${r.desde ? ` desde ${dataHora(r.desde)}` : ''}. Aguarde e tente de novo.`); return; }
      if (r.status === 'desligada') { toast.error('A sincronização automática deste acesso está desligada: ligue o interruptor para atualizar agora.'); return; }
      if (r.status !== 'iniciada') { toast.error('Este acesso está pausado: retome a sincronização para atualizar agora.'); return; }
      const registro = await acompanharAtualizacao(acesso, r.iniciadoEm);
      setUltimaAtualizacao({ acesso, registro });
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível atualizar agora.'); }
    finally { setAtualizando(null); }
  };

  const executarSimulacao = async (a: AcessoChave) => {
    setAcesso(a); setPlano(null); setResultado(null); setOcupado('simular');
    try {
      const p = await simular({ data: { acesso: a, periodo: periodoCmp.de ? { de: periodoCmp.de, ate: periodoCmp.ate || null } : undefined } }) as PlanoTela;
      setPlano(p);
      if (p.horizonte?.meses) setHorizonteMeses(p.horizonte.meses);
      if (p.planos) setPlanosPorAcesso(m => ({ ...m, [a]: p.planos!.linhas }));
      setEscolhas(Object.fromEntries((p.vinculo?.pares ?? []).map(x => [x.ixcId, x.appId])));
      setManuais({}); setLigando(null); setFiltroManual(''); setTermosEdit(null);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível simular.'); }
    finally { setOcupado(null); }
  };
  const gravarRegraReceita = async (regra: 'A' | 'B' | 'AB') => {
    if (!acesso) return;
    try { await salvarRegra({ data: { acesso, regra } }); toast.success('Regra salva. Simulando de novo.'); await executarSimulacao(acesso); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível salvar a regra.'); }
  };
  const gravarInicios = async () => {
    if (!acesso || !iniciosEdit) return;
    try {
      for (const emp of EMPRESAS_RECEITAS_IXC) { const d = iniciosEdit[emp]; if (d) await salvarInicio({ data: { empresa: emp, inicio: d } }); }
      setIniciosEdit(null); toast.success('Início dos recebimentos salvo. Simulando de novo.'); await executarSimulacao(acesso);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível salvar o início.'); }
  };
  const gravarExclusoesReceita = async () => {
    if (!acesso || termosEdit === null) return;
    try { await salvarExclusoes({ data: { acesso, termos: termosEdit } }); toast.success('Exclusões salvas. Simulando de novo.'); await executarSimulacao(acesso); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível salvar as exclusões.'); }
  };
  const confirmarGravacao = async () => {
    if (!plano || !acesso) return;
    const r = plano.resumo;
    const g = plano.recebimentos?.gravacao;
    const rec = g ? `\nRecebimentos em dinheiro: criar ${g.criar.quantidade} (${formatCurrency(g.criar.total)}) · atualizar ${g.atualizar.quantidade} · estornar ${g.estornar.quantidade}` : '';
    if (!window.confirm(`Gravar a sincronização de ${ACESSOS.find(x => x[0] === acesso)![1]} (despesas e recebimentos em dinheiro)?${rec}\nCriar ${r.criar} · Atualizar ${r.atualizar} · Pagar ${r.pagar} · Cancelar ${r.cancelar}${plano.simuladas?.length ? `\n${plano.simuladas.length} receita(s) ficam só na simulação (não gravadas).` : ''}`)) return;
    setOcupado('gravar');
    try {
      const g = await gravar({ data: { acesso, assinatura: plano.assinatura } });
      setResultado(`${g.gravadas} gravação(ões). ${g.falhas.length ? `${g.falhas.length} não gravada(s): ${g.falhas.map(f => `${f.descricao} (${f.motivo})`).join('; ')}` : 'Nenhuma falha.'}`);
      if (g.falhas.length) toast.error(`${g.falhas.length} lançamento(s) não foram gravados.`); else toast.success('Sincronização gravada.');
      setPlano(null);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível gravar.'); }
    finally { setOcupado(null); }
  };
  /** "Possível duplicidade": "É o mesmo" grava a decisão e vincula esse lançamento ao título (mesmo caminho do Vincular);
   *  "Não é o mesmo" grava a decisão e o título segue para criação na próxima simulação/execução. */
  const decidirDuplicidade = async (r: Vinculo['revisao'][number], decisao: 'mesmo' | 'diferente') => {
    if (!acesso) return;
    const escolhido = escolhas[r.ixcId] || (r.candidatos.length === 1 ? r.candidatos[0]!.appId : '');
    if (decisao === 'mesmo') {
      if (!escolhido) { toast.error('Escolha o lançamento do app que é o mesmo.'); return; }
      if (!window.confirm(`Confirmar que "${r.descricao}" do IXC é o mesmo lançamento do app? Ele será vinculado (só o número do IXC é gravado).`)) return;
    }
    setOcupado('vincular');
    try {
      const appIds = decisao === 'mesmo' ? [escolhido] : r.candidatos.map(c => c.appId);
      await salvarDuplicidade({ data: { acesso, ixcId: r.ixcId, appIds, decisao } });
      if (decisao === 'mesmo') {
        const versao = r.candidatos.find(c => c.appId === escolhido)?.versao ?? '';
        const res = await vincular({ data: { acesso, pares: [{ ixcId: r.ixcId, appId: escolhido, versao }] } });
        toast.success(`Vínculo: ${res.gravadas} par(es) gravado(s).`);
      } else toast.success('Decisão gravada: o título será criado na próxima sincronização.');
      await executarSimulacao(acesso);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível gravar a decisão.'); }
    finally { setOcupado(null); }
  };
  /** Possível duplicidade depois do vínculo (a simulação já trouxe a lista): "É o mesmo" vincula o lançamento escolhido;
   *  "Não é o mesmo" grava a decisão e o título é criado na próxima execução. */
  const decidirAposVinculo = async (p: PlanoTela['possiveisDuplicidades'][number], decisao: 'mesmo' | 'diferente') => {
    if (!acesso) return;
    const escolhido = p.candidatos.find(c => c.appId === escolhas[p.ixcId]) ?? (p.candidatos.length === 1 ? p.candidatos[0]! : undefined);
    setOcupado('vincular');
    try {
      if (decisao === 'mesmo') {
        if (!escolhido) { toast.error('Escolha o lançamento do app que é o mesmo.'); return; }
        if (!window.confirm(`Confirmar que "${p.descricao}" do IXC é o mesmo lançamento do app? Só o número do IXC é gravado no lançamento.`)) return;
        const r = await vincularDuplicidade({ data: { acesso, ixcId: p.ixcId, appId: escolhido.appId, versao: escolhido.versao } });
        toast.success(`Vínculo gravado (${r.gravadas}).`);
      } else {
        if (!p.candidatos.length) { toast.error('Não há lançamento do app para decidir.'); return; }
        await salvarDuplicidade({ data: { acesso, ixcId: p.ixcId, appIds: p.candidatos.map(c => c.appId), decisao: 'diferente' } });
        toast.success('Decisão gravada: o título será criado na próxima sincronização.');
      }
      await executarSimulacao(acesso);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível gravar a decisão.'); }
    finally { setOcupado(null); }
  };
  /** Revisão de cópias criadas pelo IXC: "É o mesmo" liga o extrato e exclui a cópia; "Não é o mesmo" grava a decisão;
   *  "Ignorar" exclui a cópia e impede a criação futura deste título. */
  const decidirCopia = async (c: { ixcId: string; copia: { id: string; versao: string; descricao: string }; extratos?: { appId: string; versao: string; descricao: string }[] }, acao: 'mesmo' | 'diferente' | 'ignorar' | 'manter') => {
    if (!acesso) return;
    setOcupado('vincular');
    try {
      if (acao === 'diferente') {
        await salvarDuplicidade({ data: { acesso, ixcId: c.ixcId, appIds: (c.extratos ?? []).map(x => x.appId), decisao: 'diferente' } });
        toast.success('Decisão gravada: esta cópia não aparece de novo.');
      } else if (acao === 'manter') {
        await manterCopia({ data: { acesso, ixcId: c.ixcId, copiaId: c.copia.id, copiaVersao: c.copia.versao } });
        toast.success('Mantido como despesa nova: não aparece de novo.');
      } else if (acao === 'ignorar') {
        if (!window.confirm(`Excluir a cópia criada pelo IXC de "${c.copia.descricao}" e ignorar este título? Ele continua sendo lido, mas nunca mais será criado.`)) return;
        await ignorarCopia({ data: { acesso, ixcId: c.ixcId, copiaId: c.copia.id, copiaVersao: c.copia.versao } });
        toast.success('Título ignorado; cópia excluída.');
      } else {
        const ext = (c.extratos ?? []).find(x => x.appId === escolhas[c.ixcId]) ?? ((c.extratos ?? []).length === 1 ? c.extratos![0] : undefined);
        if (!ext) { toast.error('Escolha o lançamento do extrato que é o mesmo.'); return; }
        if (!window.confirm(`Ligar o lançamento do extrato "${ext.descricao}" ao título do IXC e EXCLUIR a cópia criada pelo IXC? O lançamento do extrato fica como está; a exclusão fica na auditoria.`)) return;
        await resolverCopia({ data: { acesso, ixcId: c.ixcId, copiaId: c.copia.id, copiaVersao: c.copia.versao, appId: ext.appId, appVersao: ext.versao } });
        toast.success('Vinculado; cópia do IXC excluída.');
      }
      await executarSimulacao(acesso);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível gravar a decisão.'); }
    finally { setOcupado(null); }
  };
  /** Escolha de uma das saídas do extrato (duas ou mais): concilia o par com a linha escolhida. */
  const decidirExtrato = async (ixcId: string, appId: string, appVersao: string) => {
    if (!acesso) return;
    if (!window.confirm('Conciliar esta saída do extrato com o pagamento do IXC? Os dois lançamentos ficam conciliados.')) return;
    setOcupado('vincular');
    try {
      await ligarExtrato({ data: { acesso, ixcId, appId, appVersao } });
      toast.success('Conciliado com a linha do extrato.');
      await executarSimulacao(acesso);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível conciliar.'); }
    finally { setOcupado(null); }
  };
  const confirmarVinculo = async () => {
    if (!plano?.vinculo || !acesso) return;
    const v = plano.vinculo;
    const pares = Object.entries(escolhas).filter(([, appId]) => appId).map(([ixcId, appId]) => {
      const versao = v.pares.find(p => p.ixcId === ixcId && p.appId === appId)?.versao ?? v.revisao.find(p => p.ixcId === ixcId)?.candidatos.find(c => c.appId === appId)?.versao ?? '';
      return { ixcId, appId, versao };
    });
    for (const [ixcId, appId] of Object.entries(manuais)) if (appId) pares.push({ ixcId, appId, versao: v.soNoApp.find(a => a.appId === appId)?.versao ?? '', manual: true } as any);
    if (!window.confirm(`Vincular ${pares.length} lançamento(s) do app aos títulos do IXC e concluir o vínculo deste acesso?\nSó o número do IXC é gravado nos lançamentos; depois disso a sincronização passa a criar os títulos que só existem no IXC.`)) return;
    setOcupado('vincular');
    try {
      const r = await vincular({ data: { acesso, pares } });
      setResultado(`Vínculo: ${r.gravadas} par(es) gravado(s)${r.falhas.length ? `; ${r.falhas.length} não gravado(s): ${r.falhas.map(f => `${f.descricao} (${f.motivo})`).join('; ')}` : ''}. ${r.concluido ? 'Vínculo concluído.' : 'Vínculo NÃO concluído: corrija e confirme de novo.'}`);
      setPlano(null);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível gravar o vínculo.'); }
    finally { setOcupado(null); }
  };

  const v = plano?.vinculo;
  const itensRevisao = plano ? (plano.escolhaExtrato?.length ?? 0) + (plano.revisaoCopias?.length ?? 0) + (plano.pagasSemPar?.length ?? 0)
    + (plano.possiveisDuplicidades?.length ?? 0) : 0;
  const temRevisaoDuplicidade = !!plano && (!!plano.vinculoConcluido || itensRevisao > 0);
  const passaFiltroCopia = (c: { copia: { empresa: string; dinheiro: boolean } }) => (filtroCopia.pago === 'todos' || (filtroCopia.pago === 'dinheiro') === c.copia.dinheiro) && (!filtroCopia.empresa || c.copia.empresa === filtroCopia.empresa);
  return (
    <div className="bg-card rounded-xl border shadow-sm p-5 space-y-4" aria-label="Sincronização IXC">
      <p className="text-xs text-muted-foreground">
        Despesas (contas a pagar) com vencimento a partir de 01/11/2026 e até {horizonteMeses} {horizonteMeses === 1 ? 'mês' : 'meses'} depois da sincronização, e recebimentos em dinheiro a partir de 01/11/2026.
        Primeiro a simulação (não grava nada); a gravação só acontece depois da sua confirmação. Na primeira vez de cada acesso, confira o vínculo com os lançamentos que já existem.
        "Atualizar agora" grava direto, sem simulação nem prévia, com a mesma regra da sincronização automática (confirmação simples antes; respeita os interruptores e a pausa). Só roda se não houver outra sincronização do acesso em andamento.
      </p>
      <AgendaIxc />
      <div className="space-y-2 text-xs" data-inicio-receitas>
        <p className="font-medium">Início dos recebimentos em dinheiro por empresa</p>
        <p className="text-amber-800 dark:text-amber-300">Antes desta data, o dinheiro desta empresa veio por planilha; a partir dela, o IXC lança. {AVISO_DINHEIRO_IXC.charAt(0).toUpperCase()}{AVISO_DINHEIRO_IXC.slice(1)} (na importação de planilha).</p>
        <div className="flex flex-wrap items-end gap-2">
          {EMPRESAS_RECEITAS_IXC.map(emp => {
            const atual = iniciosEdit ?? plano?.recebimentos?.inicios ?? {};
            return (
              <label key={emp} className="space-y-1">{emp}
                <input type="date" className="field w-40 text-xs" value={atual[emp] ?? ''} disabled={ocupado !== null}
                  onChange={e => setIniciosEdit({ ...(iniciosEdit ?? plano?.recebimentos?.inicios ?? {}), [emp]: e.target.value })} aria-label={`Início dos recebimentos ${emp}`} data-inicio-empresa={emp} />
              </label>
            );
          })}
          <button type="button" onClick={() => void gravarInicios()} disabled={!iniciosEdit || ocupado !== null} className="px-3 py-1.5 rounded border disabled:opacity-50" data-salvar-inicio>Salvar início e simular</button>
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-2 text-xs" data-horizonte-config>
        <label className="space-y-1">Horizonte (meses depois da sincronização)
          <input type="number" className="field w-24 text-xs" min={MESES_HORIZONTE_MIN} max={MESES_HORIZONTE_MAX} step={1} value={horizonteMeses} disabled={salvandoHorizonte}
            onChange={e => setHorizonteMeses(Number(e.target.value))} aria-label="Horizonte em meses" data-horizonte-meses />
        </label>
        <button type="button" onClick={() => void gravarHorizonte()} disabled={salvandoHorizonte || !Number.isInteger(horizonteMeses) || horizonteMeses < MESES_HORIZONTE_MIN || horizonteMeses > MESES_HORIZONTE_MAX}
          className="px-3 py-1.5 rounded border disabled:opacity-50" data-salvar-horizonte>Salvar horizonte</button>
        <span className="text-muted-foreground">De {MESES_HORIZONTE_MIN} a {MESES_HORIZONTE_MAX}. Títulos com vencimento depois do limite não são criados; quando chegarem na janela, entram. Lançamentos já gravados não mudam.</span>
      </div>
      <ul className="text-xs space-y-0.5" data-modo-gravacao>
        <li data-trava="despesas">Despesas (contas a pagar): <strong>{gravacao.despesas ? 'gravam depois da sua confirmação' : 'só simulação, não são gravadas'}</strong></li>
        <li data-trava="receitas">Receitas (recebimentos em dinheiro): <strong>{gravacao.receitas ? 'gravam depois da sua confirmação' : 'só simulação, não são gravadas'}</strong></li>
      </ul>
      <div className="flex flex-wrap gap-2" data-atualizar-agora-linha>
        {ACESSOS.map(([a, nome]) => (
          <button key={`agora-${a}`} type="button" onClick={() => void atualizarAgoraAcesso(a, 'completa')} disabled={!!ocupado || !!atualizando} className="px-3 py-2 rounded-lg bg-primary text-primary-foreground text-sm flex items-center gap-1.5 disabled:opacity-50" data-atualizar-agora={a}>
            {atualizando?.acesso === a && atualizando.modo === 'completa' ? <><Loader2 className="w-4 h-4 animate-spin" /> Sincronizando...</> : <>Atualizar agora · {nome}</>}
          </button>
        ))}
        {ACESSOS.map(([a, nome]) => (
          <button key={`agora-mes-${a}`} type="button" onClick={() => void atualizarAgoraAcesso(a, 'mes')} disabled={!!ocupado || !!atualizando} className="px-3 py-2 rounded-lg bg-primary text-primary-foreground text-sm flex items-center gap-1.5 disabled:opacity-50" data-atualizar-agora-mes={a}>
            {atualizando?.acesso === a && atualizando.modo === 'mes' ? <><Loader2 className="w-4 h-4 animate-spin" /> Sincronizando...</> : <>Atualizar agora · modo mês · {nome}</>}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2 text-xs text-muted-foreground" data-simular-linha>
        <span className="self-center">Só simular (não grava):</span>
        {ACESSOS.map(([a, nome]) => (
          <button key={a} type="button" onClick={() => executarSimulacao(a)} disabled={!!ocupado} className="px-3 py-2 rounded-lg border text-sm flex items-center gap-1.5 hover:bg-muted disabled:opacity-50" aria-label={`Simular IXC ${nome}`}>
            {ocupado === 'simular' && acesso === a ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} Simular · {nome}
          </button>
        ))}
        {ACESSOS.map(([a, nome]) => (
          <button key={`mes-${a}`} type="button" onClick={() => void simularModoMes(a)} disabled={!!ocupado} className="px-3 py-2 rounded-lg border text-sm flex items-center gap-1.5 hover:bg-muted disabled:opacity-50" aria-label={`Simular modo mês ${nome}`} data-simular-mes={a}>
            <RefreshCw className="w-4 h-4" /> Simular · modo mês · {nome}
          </button>
        ))}
      </div>
      {atualizando && <p className="text-xs text-muted-foreground" role="status" data-atualizando>Sincronizando... roda no servidor: pode fechar esta tela, o resultado fica no histórico.</p>}
      {ultimaAtualizacao && (
        <div className="text-xs border rounded-lg p-3 space-y-1" data-resultado-agora={ultimaAtualizacao.acesso}>
          <p role="status">{ultimaAtualizacao.registro
            ? resumoAtualizacaoAgora(ultimaAtualizacao.registro)
            : 'A sincronização segue no servidor e ainda não terminou. Veja o histórico daqui a alguns minutos.'}</p>
          <button type="button" onClick={() => void executarSimulacao(ultimaAtualizacao.acesso)} disabled={!!ocupado || !!atualizando} className="px-2 py-1 rounded border disabled:opacity-50" data-ver-pendencias>
            Ver pendências e conflitos (simulação, sem gravar)
          </button>
        </div>
      )}
      {leituraMes && (
        <div className="text-xs border rounded-lg p-3 space-y-1" data-leitura-mes={leituraMes.acesso}>
          <p className="font-medium">Modo mês · {ROTULO_ACESSO[leituraMes.acesso]} (só simulação, nada foi gravado)</p>
          <p data-periodo-mes>Período lido: {leituraMes.leitura.periodo ? `${dataBr(leituraMes.leitura.periodo.inicio)} a ${leituraMes.leitura.periodo.fim ? dataBr(leituraMes.leitura.periodo.fim) : 'hoje'}` : '—'}</p>
          <p data-por-vencimento>Títulos pela data de vencimento: <strong>{leituraMes.leitura.lidosPorVencimento ?? 0}</strong></p>
          <p data-por-pagamento>Títulos pela data de pagamento: <strong>{leituraMes.leitura.lidosPorPagamento ?? 0}</strong></p>
          <p>Total sem repetição: {leituraMes.leitura.lidos} · dentro do período: {leituraMes.leitura.noPeriodo ?? 0}</p>
          <p>{leituraMes.completo ? 'Leitura completa.' : 'Leitura incompleta: a execução não gravaria nada.'}</p>
        </div>
      )}
      {resultado && <p className="text-sm" role="status" data-resultado-sinc>{resultado}</p>}

      {plano && (
        <div className="space-y-3 text-sm" data-plano-sinc={plano.acesso}>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(110px,1fr))] gap-2" data-resumo-sinc>
            {([['Criar', plano.resumo.criar], ['Atualizar', plano.resumo.atualizar], ['Pagar', plano.resumo.pagar], ['Cancelar', plano.resumo.cancelar], ['Pendências', plano.resumo.pendencias], ['Conflitos', plano.resumo.conflitos]] as const).map(([r, n]) => (
              <div key={r} className="rounded-lg border p-2" data-resumo={r}><p className="text-xs text-muted-foreground">{r}</p><p className="font-mono font-semibold">{n}</p></div>
            ))}
          </div>
          {!plano.completo && <p className="text-amber-800 dark:text-amber-300 text-xs" data-incompleta>Leitura de contas a pagar (fn_apagar) incompleta ou com erro: nenhum título ausente será cancelado.</p>}
          {plano.recebimentos && plano.recebimentos.lidos > 0 && (
            <div className="text-xs space-y-1" data-recebimentos>
              <p data-total-baixas>Recebimentos em caixa (agrupados por documento, data e conta): <span className="font-mono">{plano.recebimentos.totalBaixas ?? plano.recebimentos.lidos}</span> · valor total <span className="font-mono">{formatCurrency(plano.recebimentos.valorTotal ?? 0)}</span> · em conta caixa (dinheiro): <span className="font-mono" data-em-dinheiro>{plano.recebimentos.emContaCaixa ?? plano.recebimentos.emDinheiro}</span> · seriam criados como dinheiro agora: <span className="font-mono" data-criar-dinheiro>{plano.recebimentos.criarDinheiro}</span>{plano.vinculoConcluido ? '' : ' (nada é criado até o vínculo ser concluído)'}</p>
              {plano.recebimentos.comparacao && (() => {
                const c = plano.recebimentos.comparacao;
                const termos = termosEdit ?? c.termos;
                const ocupadoAgora = ocupado !== null;
                const tabelaExemplo = (linhas: typeof c.soA.exemplo, rotulo: string) => (
                  <table className="mt-1 w-full" aria-label={rotulo}>
                    <thead><tr className="text-left text-muted-foreground"><th className="pr-2">id</th><th className="pr-2">data</th><th className="pr-2">conta</th><th className="pr-2 text-right">credito</th><th className="pr-2">histórico</th><th>documento</th></tr></thead>
                    <tbody>{linhas.map(l => (
                      <tr key={`${l.id}-${l.documento}`} className="border-t align-top"><td className="pr-2 font-mono">{l.id}</td><td className="pr-2">{l.data || '—'}</td><td className="pr-2 font-mono">{l.conta || '(sem conta)'}</td><td className="pr-2 text-right font-mono">{l.credito || '—'}</td><td className="pr-2">{l.historico || '—'}</td><td className="font-mono">{l.documento}</td></tr>))}</tbody>
                  </table>
                );
                return (
                  <div className="space-y-2 rounded border p-2" data-comparacao-receitas>
                    <p className="font-medium">Recebimentos em dinheiro: regra A (relatório da tesouraria) × regra B (conta caixa)</p>
                    <div className="flex flex-wrap items-end gap-2 text-xs">
                      <label className="space-y-1">"Seriam criados" pela regra
                        <select className="field w-80 text-xs" value={c.regra} disabled={ocupadoAgora} onChange={e => void gravarRegraReceita(e.target.value as 'A' | 'B' | 'AB')} aria-label="Regra dos recebimentos em dinheiro" data-regra-receita>
                          <option value="A">Relatório (A): tipo D, "Rec." e sem exclusões</option>
                          <option value="B">Conta caixa (B)</option>
                          <option value="AB">A e B (padrão): conta caixa e "Rec." sem exclusões</option>
                        </select>
                      </label>
                      <span className="text-muted-foreground">Nada é gravado em nenhuma regra.</span>
                    </div>
                    <div className="flex flex-wrap items-end gap-2 text-xs" data-periodo-comparacao>
                      <label className="space-y-1">De <input type="date" className="field text-xs" value={periodoCmp.de} onChange={e => setPeriodoCmp(p => ({ ...p, de: e.target.value }))} aria-label="Comparação: data de" data-periodo-de /></label>
                      <label className="space-y-1">Até <input type="date" className="field text-xs" value={periodoCmp.ate} onChange={e => setPeriodoCmp(p => ({ ...p, ate: e.target.value }))} aria-label="Comparação: data até" data-periodo-ate /></label>
                      <button type="button" onClick={() => acesso && void executarSimulacao(acesso)} disabled={ocupadoAgora || !periodoCmp.de} className="px-3 py-1.5 rounded border disabled:opacity-50" data-atualizar-comparacao>Atualizar comparação</button>
                    </div>
                    <div className="text-xs space-y-1" data-exclusoes-receita>
                      <p>Termos que excluem da regra A (sem diferenciar maiúsculas e acentos):</p>
                      <ul className="flex flex-wrap gap-1">{termos.map(t => (
                        <li key={t} className="rounded border px-1.5 py-0.5 font-mono" data-termo={t}>{t}
                          <button type="button" aria-label={`Remover ${t}`} onClick={() => setTermosEdit(termos.filter(x => x !== t))} className="ml-1 text-muted-foreground" data-remover-termo>×</button>
                        </li>))}
                        {termos.length === 0 && <li className="text-muted-foreground">nenhum termo (sem exclusões)</li>}
                      </ul>
                      <div className="flex flex-wrap items-end gap-2">
                        <input className="field w-56 text-xs" value={novoTermo} onChange={e => setNovoTermo(e.target.value)} aria-label="Novo termo de exclusão" data-novo-termo />
                        <button type="button" disabled={!novoTermo.trim() || ocupadoAgora} onClick={() => { setTermosEdit([...termos, novoTermo.trim()]); setNovoTermo(''); }} className="px-3 py-1.5 rounded border disabled:opacity-50" data-adicionar-termo>Adicionar termo</button>
                        <button type="button" disabled={termosEdit === null || ocupadoAgora} onClick={() => void gravarExclusoesReceita()} className="px-3 py-1.5 rounded border disabled:opacity-50" data-salvar-exclusoes>Salvar exclusões e simular</button>
                      </div>
                    </div>
                    <table className="w-full text-xs" aria-label="Regra A × regra B" data-comparacao-tabela>
                      <thead><tr className="text-left text-muted-foreground"><th className="pr-2"></th><th className="pr-2">Regra A (relatório)</th><th className="pr-2">Regra B (conta caixa)</th><th>A e B</th></tr></thead>
                      <tbody>
                        <tr className="border-t"><td className="pr-2">Quantidade</td><td className="pr-2 font-mono" data-a-quantidade>{c.A.quantidade}</td><td className="pr-2 font-mono" data-b-quantidade>{c.B.quantidade}</td><td className="font-mono" data-ab-quantidade>{c.AB.quantidade}</td></tr>
                        <tr className="border-t"><td className="pr-2">Valor líquido (total)</td><td className="pr-2 font-mono" data-a-total>{formatCurrency(c.A.total)}</td><td className="pr-2 font-mono" data-b-total>{formatCurrency(c.B.total)}</td><td className="font-mono" data-ab-total>{formatCurrency(c.AB.total)}</td></tr>
                        <tr className="border-t"><td className="pr-2">Valor (crédito, bruto)</td><td className="pr-2 font-mono" data-a-credito>{formatCurrency(c.A.credito)}</td><td className="pr-2 font-mono" data-b-credito>{formatCurrency(c.B.credito)}</td><td className="font-mono" data-ab-credito>{formatCurrency(c.AB.credito)}</td></tr>
                        <tr className="border-t align-top"><td className="pr-2">Por filial (A) · por conta (B): líquido e valor</td>
                          <td className="pr-2" data-a-por-filial>{c.A.porFilial.map(f => `${f.filial}: ${f.quantidade} · líquido ${formatCurrency(f.valor)} · valor ${formatCurrency(f.credito)}`).join(' | ') || '—'}</td>
                          <td className="pr-2" data-b-por-conta>{c.B.porConta.map(x => `${x.contaIxc} ${x.nome}: ${x.quantidade} · líquido ${formatCurrency(x.valor)} · valor ${formatCurrency(x.credito)}`).join(' | ') || '—'}</td>
                          <td></td></tr>
                      </tbody>
                    </table>
                    <div className="text-xs space-y-1" data-divergencias>
                      <p data-so-a>Só na regra A: <span className="font-mono">{c.soA.quantidade}</span> · <span className="font-mono">{formatCurrency(c.soA.total)}</span>{c.soA.quantidade > 0 && <details className="inline-block ml-2"><summary className="cursor-pointer inline">Ver exemplo</summary>{tabelaExemplo(c.soA.exemplo, 'Exemplo: só na regra A')}</details>}</p>
                      <p data-so-b>Só na regra B: <span className="font-mono">{c.soB.quantidade}</span> · <span className="font-mono">{formatCurrency(c.soB.total)}</span>{c.soB.quantidade > 0 && <details className="inline-block ml-2"><summary className="cursor-pointer inline">Ver exemplo</summary>{tabelaExemplo(c.soB.exemplo, 'Exemplo: só na regra B')}</details>}</p>
                      <p data-valor-diferente>Mesmo recebimento com valor diferente nas duas regras: <span className="font-mono">{c.valorDiferente}</span></p>
                      <p data-fora-excluidas>Fora de caixa: <span className="font-mono">{c.foraDeCaixa.linhas}</span> linhas · <span className="font-mono">{formatCurrency(c.foraDeCaixa.valor)}</span>; destas, as exclusões eliminam da regra A <span className="font-mono">{c.foraExcluidas.linhas}</span> linhas · <span className="font-mono">{formatCurrency(c.foraExcluidas.valor)}</span></p>
                    </div>
                  </div>
                );
              })()}
              <p data-somas-receitas>Colunas somadas (caixa): valor (crédito) <span className="font-mono">{formatCurrency(plano.recebimentos.somas?.credito ?? 0)}</span> · acréscimos <span className="font-mono" data-somas-acrescimos>{formatCurrency(plano.recebimentos.somas?.acrescimos ?? 0)}</span> · descontos <span className="font-mono" data-somas-descontos>{formatCurrency(plano.recebimentos.somas?.descontos ?? 0)}</span> · líquido <span className="font-mono" data-somas-liquido>{formatCurrency(plano.recebimentos.somas?.liquido ?? 0)}</span></p>
              {plano.recebimentos.gravacao && (
                <div className="space-y-1 rounded border p-2 text-xs" data-gravacao-receitas>
                  <p className="font-medium">Gravação dos recebimentos (manual, com esta prévia)</p>
                  {([['criar', 'Criar', plano.recebimentos.gravacao.criar], ['atualizar', 'Atualizar', plano.recebimentos.gravacao.atualizar], ['estornar', 'Estornar (rejeitado, com observação)', plano.recebimentos.gravacao.estornar]] as const).map(([chave, rotulo, r]) => (
                    <p key={chave} data-gravar-receitas={chave}>{rotulo}: <span className="font-mono">{r.quantidade}</span> · <span className="font-mono">{formatCurrency(r.total)}</span>
                      {r.porEmpresa.length > 0 && <span className="text-muted-foreground"> · {r.porEmpresa.map(x => `${x.empresa}: ${x.quantidade} (${formatCurrency(x.total)})`).join(' | ')}</span>}
                      {r.porCaixa.length > 0 && <span className="text-muted-foreground"> · caixas: {r.porCaixa.map(x => `${x.conta}${x.nome ? ` ${x.nome}` : ''}: ${x.quantidade} (${formatCurrency(x.total)})`).join(' | ')}</span>}
                    </p>))}
                  <p data-antes-do-inicio>Antes do início: <span className="font-mono">{plano.recebimentos.antesDoInicio?.quantidade ?? 0}</span> · <span className="font-mono">{formatCurrency(plano.recebimentos.antesDoInicio?.valor ?? 0)}</span> (não criados: esse dinheiro veio por planilha)</p>
                  {!!plano.recebimentos.titulosAConferir?.length && <p>Títulos a conferir no IXC: {plano.recebimentos.titulosAConferir.length}</p>}
                </div>
              )}
              {!!plano.recebimentos.liquidoIndisponivel && <p className="text-amber-800 dark:text-amber-300" data-liquido-indisponivel>valor líquido não disponível em {plano.recebimentos.liquidoIndisponivel} linha(s): usou-se o campo bruto</p>}
              <p data-linhas-lidas>Linhas lidas: <span className="font-mono">{plano.recebimentos.linhasLidas ?? plano.recebimentos.lidos}</span> · recebimentos únicos: <span className="font-mono" data-recebimentos-unicos>{plano.recebimentos.recebimentosUnicos ?? plano.recebimentos.totalBaixas}</span> · pagamentos em dinheiro ignorados: <span className="font-mono" data-pagamentos-ignorados>{plano.recebimentos.pagamentosIgnorados ?? 0}</span> (já vêm pelo fn_apagar)</p>
              <p data-fora-de-caixa>fora de caixa (ignoradas): <span className="font-mono">{plano.recebimentos.foraDeCaixa?.linhas ?? 0} linhas</span> · <span className="font-mono">{formatCurrency(plano.recebimentos.foraDeCaixa?.valor ?? 0)}</span> (sem conta, conta 0 ou conta que não é caixa)</p>
              {!!plano.recebimentos.foraDeCaixa?.exemplo.length && (
                <details data-exemplo-fora-de-caixa>
                  <summary className="cursor-pointer">Ver exemplo</summary>
                  <table className="mt-1 w-full" aria-label="Exemplo de linhas fora de caixa">
                    <thead><tr className="text-left text-muted-foreground"><th className="pr-2">id</th><th className="pr-2">data</th><th className="pr-2">conta</th><th className="pr-2 text-right">credito</th><th className="pr-2 text-right">debito</th><th>histórico</th></tr></thead>
                    <tbody>{plano.recebimentos.foraDeCaixa!.exemplo.map(l => (
                      <tr key={l.id} className="border-t align-top" data-fora-linha={l.id}>
                        <td className="pr-2 font-mono">{l.id}</td><td className="pr-2">{l.data || '—'}</td><td className="pr-2 font-mono">{l.conta || '(sem conta)'}</td>
                        <td className="pr-2 text-right font-mono">{l.credito ?? '—'}</td><td className="pr-2 text-right font-mono">{l.debito ?? '—'}</td><td>{l.historico || '—'}</td>
                      </tr>))}</tbody>
                  </table>
                </details>
              )}
              {!!plano.recebimentos.porCaixaDia?.length && (
                <details data-caixa-dia>
                  <summary className="cursor-pointer">Prévia por caixa e por dia (só informativa; nada é gravado)</summary>
                  <table className="mt-1 w-full" aria-label="Recebimentos em caixa por conta e dia">
                    <thead><tr className="text-left text-muted-foreground"><th className="pr-2">Conta (id)</th><th className="pr-2">Data</th><th className="pr-2 text-right">Quantidade</th><th className="text-right">Total</th></tr></thead>
                    <tbody>{plano.recebimentos.porCaixaDia.map(d => (
                      <tr key={`${d.conta}|${d.data}`} className="border-t" data-caixa-dia-linha={`${d.conta}|${d.data}`}>
                        <td className="pr-2 font-mono">{d.conta}</td><td className="pr-2">{d.data}</td><td className="pr-2 text-right font-mono">{d.quantidade}</td><td className="text-right font-mono">{formatCurrency(d.valor)}</td>
                      </tr>))}</tbody>
                  </table>
                </details>
              )}
              {(plano.recebimentos.camposValor?.length ?? 0) === 0 && plano.recebimentos.totalBaixas > 0 ? (
                <p className="text-amber-800 dark:text-amber-300" data-campo-valor-nao-identificado>campo de valor não identificado · campos lidos: {(plano.recebimentos.camposPreenchidos ?? []).filter(c => c.preenchidos > 0).map(c => c.campo).join(', ') || 'nenhum'}</p>
              ) : (
                <p data-campo-valor>Campo de valor usado: {(plano.recebimentos.camposValor ?? []).map(c => `${c.campo} (${c.quantidade})`).join(' · ')}{plano.recebimentos.valorIndefinidos ? <> · sem campo de valor: <span className="font-mono">{plano.recebimentos.valorIndefinidos}</span></> : null}</p>
              )}
              {plano.recebimentos.exemplo && (
                <details data-exemplo-baixa>
                  <summary className="cursor-pointer">Ver exemplo: documento {plano.recebimentos.exemplo.documento} ({plano.recebimentos.exemplo.linhas.length} linhas)</summary>
                  <table className="mt-1 w-full" aria-label="Exemplo de documento repetido em fn_areceber_baixas">
                    <thead><tr className="text-left text-muted-foreground"><th className="pr-2">id</th><th className="pr-2">data</th><th className="pr-2">conta</th><th className="pr-2">campo de valor</th><th className="pr-2 text-right">valor</th><th className="pr-2">crédito</th><th className="pr-2">débito</th><th className="pr-2">histórico</th><th className="pr-2">id_receber</th><th className="pr-2">id_pagar</th><th>pagamento</th></tr></thead>
                    <tbody>{plano.recebimentos.exemplo.linhas.map(l => (
                      <tr key={l.id} className="border-t align-top" data-exemplo-linha={l.id}>
                        <td className="pr-2 font-mono">{l.id}</td><td className="pr-2">{l.data || '—'}</td><td className="pr-2 font-mono">{l.conta || '—'}</td>
                        <td className="pr-2 font-mono">{l.campoValor}</td><td className="pr-2 text-right font-mono">{formatCurrency(l.valor)}</td>
                        <td className="pr-2 font-mono">{l.credito ?? '—'}</td><td className="pr-2 font-mono">{l.debito ?? '—'}</td>
                        <td className="pr-2">{l.historico || '—'}</td><td className="pr-2 font-mono">{l.idReceber || '—'}</td><td className="pr-2 font-mono">{l.idPagar || '—'}</td><td>{l.pagamento ? 'sim' : 'não'}</td>
                      </tr>))}</tbody>
                  </table>
                </details>
              )}
              <p data-campo-data>Campo de data das baixas: {plano.recebimentos.campoData ?? 'não reconhecido (veja os campos lidos)'}</p>
              <p data-filtro-data>Corte de data (01/11/2026): {plano.recebimentos.filtroData === 'ixc' ? 'feito no IXC (grid_param)' : 'feito no app (o IXC devolve as baixas em ordem de id)'}</p>
              {!!plano.recebimentos.porFilial?.length && (
                <table className="w-full" aria-label="Baixas em dinheiro por filial" data-baixas-por-filial>
                  <thead><tr className="text-left text-muted-foreground"><th className="pr-2">Filial (id do IXC)</th><th className="pr-2 text-right">Baixas</th><th className="text-right">Valor</th></tr></thead>
                  <tbody>{plano.recebimentos.porFilial.map(f => (
                    <tr key={f.filial} className="border-t" data-filial-baixas={f.filial}><td className="pr-2 font-mono">{f.filial}</td><td className="pr-2 text-right font-mono">{f.quantidade}</td><td className="text-right font-mono">{formatCurrency(f.valor)}</td></tr>))}</tbody>
                </table>
              )}
              {!!plano.recebimentos.porConta?.length && (
                <table className="w-full" aria-label="Baixas por conta de recebimento" data-baixas-por-conta>
                  <thead><tr className="text-left text-muted-foreground"><th className="pr-2">Conta (id)</th><th className="pr-2">Nome no IXC</th><th className="pr-2">Tipo</th><th className="pr-2 text-right">Baixas</th><th className="text-right">Valor</th></tr></thead>
                  <tbody>{plano.recebimentos.porConta.map(c => (
                    <tr key={c.contaIxc} className="border-t" data-conta-baixas={c.contaIxc}>
                      <td className="pr-2 font-mono">{c.contaIxc}</td><td className="pr-2">{c.nome || '—'}</td>
                      <td className="pr-2">{c.caixa ? 'Caixa (dinheiro)' : c.tipo ? `${c.tipo}` : 'sem cadastro'}</td>
                      <td className="pr-2 text-right font-mono">{c.quantidade}</td><td className="text-right font-mono">{formatCurrency(c.valor)}</td>
                    </tr>))}</tbody>
                </table>
              )}
              {!!plano.recebimentos.estornos?.length && (
                <div data-estornos>
                  <p className="font-medium">Campos que podem indicar estorno (só para conferir com o IXC; nada é gravado):</p>
                  <ul className="space-y-0.5">{plano.recebimentos.estornos.map(e => (
                    <li key={e.campo} data-estorno-campo={e.campo}><span className="font-mono">{e.campo}</span>: {e.comValor} com valor · {e.valores.map(v => `${v.valor}: ${v.quantidade}`).join(' · ')}</li>
                  ))}</ul>
                </div>
              )}
              <p data-recebimentos-por-tipo>Tipo de recebimento (informativo): {plano.recebimentos.porTipo.map(t => `${t.tipo === 'D' ? 'D (Dinheiro)' : t.tipo}: ${t.quantidade}`).join(' · ')}</p>
            </div>
          )}
          {plano.leituras?.some(l => l.recurso === 'fn_areceber_baixas' && l.resultado === 'erro' && !/pedir liberação no IXC/.test(l.erro ?? '')) && (
            <p className="text-amber-800 dark:text-amber-300 text-xs" data-erro-baixas>Não foi possível ler fn_areceber_baixas, mesmo com novas tentativas por página: veja o erro na linha dessa leitura na tabela abaixo. Os recebimentos em dinheiro ficam incompletos.</p>
          )}
          {plano.leituras?.some(l => l.recurso === 'fn_areceber_baixas' && /pedir liberação no IXC/.test(l.erro ?? '')) && (
            <p className="text-amber-800 dark:text-amber-300 text-xs" data-sem-acesso-baixas>O usuário da API não tem acesso a fn_areceber_baixas — pedir liberação no IXC. As despesas não dependem disso.</p>
          )}
          {(() => { const t = plano.leituras?.find(l => l.recurso === 'fn_areceber_baixas' && l.papel === 'principal')?.tempoMs; return t !== undefined ? <p className="text-xs" data-tempo-receitas>Tempo da leitura de recebimentos: <span className="font-mono">{(t / 1000).toFixed(1)} s</span></p> : null; })()}
          <p className="text-xs" data-fonte-receitas>Recebimentos: {plano.fonteReceitas ? `lidos por ${plano.fonteReceitas}` : 'nenhuma leitura funcionou (receitas fora)'}</p>
          {plano.completoBaixas === false && <p className="text-amber-800 dark:text-amber-300 text-xs" data-incompleta-baixas>Leitura das baixas incompleta ou com erro: as receitas em dinheiro podem estar faltando.</p>}
          {plano.leituras && plano.leituras.length > 0 && (
            <table className="w-full text-xs" aria-label="Leituras do IXC" data-leituras>
              <thead><tr className="text-left text-muted-foreground"><th className="pr-2">Recurso</th><th className="pr-2">Papel</th><th className="pr-2">Filtro de data</th><th className="pr-2">Resultado</th><th>Erro (HTTP e mensagem)</th></tr></thead>
              <tbody>{plano.leituras.map((l, i) => (
                <tr key={i} className="border-t align-top" data-leitura={`${l.recurso}${l.formato ? `|${l.formato}` : ''}`}>
                  <td className="pr-2">{nomeRecurso(l.recurso)}</td><td className="pr-2">{l.papel === 'principal' ? 'principal' : 'apoio (nomes)'}</td><td className="pr-2">{l.formato ?? '—'}</td>
                  <td className="pr-2">{(l.resultado === 'ok' ? `ok · ${l.quantidade ?? 0} registro(s)${l.completo === false ? ' (incompleto)' : ''}` : l.semPermissao ? 'sem permissão' : 'erro') + (l.progresso ? ` · página ${l.progresso.paginas}${l.progresso.de ? ` de ${l.progresso.de}` : ''}` : '')}</td>
                  <td className="break-all">{l.erro ?? '—'}</td>
                </tr>))}</tbody>
            </table>
          )}
          {/* Campos que vieram nas leituras de recebimentos (diagnóstico: onde está a conta/caixa do recebimento em dinheiro). */}
          {plano.leituras?.filter(l => l.resultado === 'ok' && l.campos?.length).map(l => (
            <details key={`campos-${l.recurso}-${l.formato ?? ''}`} className="text-xs" data-campos-leitura={l.recurso}>
              <summary className="cursor-pointer">Campos que vêm em {nomeRecurso(l.recurso)}{l.formato ? ` (${l.formato})` : ''}{l.camposDe ? ` · ${l.camposDe}` : ''}: {l.campos!.length}</summary>
              <p className="mt-1 break-words text-muted-foreground">{l.campos!.map(c => c.campo).join(', ')}</p>
              {l.campos!.some(c => c.valores?.length) && (
                <table className="mt-1 text-xs" aria-label={`Valores dos campos de código em ${nomeRecurso(l.recurso)}`}>
                  <thead><tr className="text-left text-muted-foreground"><th className="pr-3">Campo</th><th>Valores (quantidade)</th></tr></thead>
                  <tbody>{l.campos!.filter(c => c.valores?.length).map(c => (
                    <tr key={c.campo} className="border-t align-top"><td className="pr-3 font-mono">{c.campo}</td><td>{c.valores!.map(v => `${v.valor} (${v.quantidade})`).join(' · ')}</td></tr>
                  ))}</tbody>
                </table>
              )}
            </details>
          ))}
          {plano.leituras?.filter(l => l.papel === 'apoio' && l.resultado === 'erro').map(l => (
            <p key={l.recurso} className="text-amber-800 dark:text-amber-300 text-xs" data-aviso-apoio={l.recurso}>
              {nomeRecurso(l.recurso)}: {l.semPermissao ? 'sem permissão' : 'não foi possível ler'}; a simulação seguiu sem esses nomes{l.recurso === 'planejamento_analitico' ? ' (títulos sem nome de plano viram pendência)' : ''}.
              {l.semPermissao && ` É preciso liberar a consulta do cadastro "${nomeRecurso(l.recurso)}" no grupo do usuário da API no IXC.`}
            </p>
          ))}
          {!!plano.datasInvalidas?.quantidade && (
            <div className="flex flex-wrap items-center gap-2 text-xs" data-datas-invalidas>
              <span>{plano.datasInvalidas.quantidade} títulos com data inválida no IXC ignorados</span>
              <details><summary className="cursor-pointer">Ver</summary>
                <ul className="mt-1 space-y-0.5 max-h-60 overflow-auto">{plano.datasInvalidas.exemplos.map(d => <li key={d.ixcId} className="font-mono">título {d.ixcId}: vencimento {d.vencimento || '—'}</li>)}</ul>
              </details>
            </div>
          )}
          {plano.dePara && plano.dePara.length > 0 && (
            <table className="text-xs" aria-label="De-para das filiais do IXC" data-de-para>
              <thead><tr className="text-left text-muted-foreground"><th className="pr-3">Filial IXC</th><th className="pr-3">Nome</th><th className="pr-3">Empresa</th><th className="pr-3">Filial do app</th><th className="text-right">Títulos</th></tr></thead>
              <tbody>{plano.dePara.map(d => (
                <tr key={d.filial} data-de-para-filial={d.filial} className={d.noDePara ? '' : 'text-red-700 dark:text-red-400'}>
                  <td className="pr-3 font-mono">{d.filial}</td><td className="pr-3">{d.nome || '(fora do de-para)'}</td><td className="pr-3">{d.empresa || '—'}</td>
                  <td className="pr-3">{d.filialApp || '(vazia)'}</td><td className="text-right font-mono">{d.titulos}</td>
                </tr>))}</tbody>
            </table>
          )}
          {plano.estatisticas && (
            <div className="text-xs space-y-1" data-estatisticas>
              <p>Títulos (contas a pagar) lidos do IXC: <span className="font-mono">{plano.estatisticas.titulosLidos}</span></p>
              <p data-por-status>Por status: {Object.entries(plano.estatisticas.porStatus).map(([st, n]) => `${st} ${n}`).join(' · ')} <span className="text-muted-foreground">(A a pagar, P parcial, F pago, C cancelado)</span></p>
              <table className="text-xs" aria-label="Títulos por filial do IXC"><thead><tr className="text-left text-muted-foreground"><th className="pr-4">Filial (id IXC)</th><th className="text-right">Títulos</th></tr></thead>
                <tbody>{plano.estatisticas.porFilial.map(f => <tr key={f.filial} data-filial={f.filial}><td className="pr-4 font-mono">{f.filial}</td><td className="text-right font-mono">{f.quantidade}</td></tr>)}</tbody></table>
            </div>
          )}

          {plano.fichaSocio && (plano.fichaSocio.pendentes + plano.fichaSocio.confirmadasFicha + plano.fichaSocio.confirmadasNormal) > 0 && (
            <p className="text-xs" data-ficha-socio>Possível Ficha Sócio — confirmar: <span className="font-mono text-amber-800 dark:text-amber-300">{plano.fichaSocio.pendentes}</span> título(s) aguardando o analista · Ficha Sócio — aguardando pagamento no IXC {plano.fichaSocio.aguardandoPagamento ?? 0} · decididos como Ficha Sócio {plano.fichaSocio.confirmadasFicha} · como despesa normal {plano.fichaSocio.confirmadasNormal}</p>
          )}
          {plano.classificacaoDespesas && (plano.classificacaoDespesas.deDePara + plano.classificacaoDespesas.porEscolha + plano.classificacaoDespesas.porFornecedor + plano.classificacaoDespesas.porClassificador + plano.classificacaoDespesas.pendentes) > 0 && (
            <p className="text-xs" data-classificacao-despesas>Classificação das despesas novas: pelo de-para {plano.classificacaoDespesas.deDePara} · pela escolha do analista {plano.classificacaoDespesas.porEscolha} · pelo fornecedor {plano.classificacaoDespesas.porFornecedor} · pelo classificador {plano.classificacaoDespesas.porClassificador} · <span className="text-amber-800 dark:text-amber-300">DESPESA PADRÃO pendente {plano.classificacaoDespesas.pendentes}</span></p>
          )}
          {(plano.ignoradosPorConta ?? []).length > 0 && (
            <p className="text-xs" data-ignorados>Títulos pagos em conta marcada "(ignorar despesas desta conta)" (não criados nem atualizados): <span className="font-mono">{plano.ignoradosPorConta.reduce((a, c) => a + c.titulos, 0)}</span> · {plano.ignoradosPorConta.map(c => `${c.nomeIxc || `conta ${c.contaIxc}`}: ${c.titulos}`).join(' · ')}</p>
          )}
          {plano.horizonte && (
            <p className="text-xs" data-horizonte>Horizonte: vencimentos até <span className="font-mono">{formatDate(plano.horizonte.limite)}</span> ({plano.horizonte.meses ?? horizonteMeses} meses depois da sincronização).
              {' '}Fora do horizonte (não criados agora; entram quando chegarem na janela): <span className="font-mono" data-fora-horizonte>{plano.horizonte.foraDoHorizonte}</span>
              {plano.horizonte.porMes.length > 0 && ` · ${plano.horizonte.porMes.map(m => `${mesAno(m.mes)}: ${m.quantidade}`).join(' · ')}`}</p>
          )}
          {plano.planos && <PlanilhaPlanos acesso={plano.acesso} planosPorAcesso={planosPorAcesso} />}
          {plano.planos && <TabelaPlanos acesso={plano.acesso} planos={plano.planos} onSalvo={(id, dp) => {
            setPlano(p => p && p.planos ? { ...p, planos: { ...p.planos, linhas: p.planos.linhas.map(l => (l.id === id ? { ...l, dePara: dp } : l)) } } : p);
            setPlanosPorAcesso(m => ({ ...m, [plano.acesso]: (m[plano.acesso] ?? []).map(l => (l.id === id ? { ...l, dePara: dp } : l)) }));
          }} />}
          {plano.contasPagamento && plano.contasPagamento.length > 0 && (
            <table className="text-xs" aria-label="Contas de pagamento das despesas pagas" data-contas-pagamento>
              <thead><tr className="text-left text-muted-foreground"><th className="pr-3">Conta IXC</th><th className="pr-3">Nome (tipo)</th><th className="pr-3">Empresa</th><th className="pr-3">Vai para</th><th className="pr-3">Origem</th><th className="text-right">Títulos pagos</th></tr></thead>
              <tbody>{plano.contasPagamento.map(c => (
                <tr key={`${c.contaIxc}|${c.empresa}`} className={`border-t ${c.destino === 'sem_conta' ? 'text-amber-800 dark:text-amber-300' : ''}`} data-conta-pagamento={c.contaIxc}>
                  <td className="pr-3 font-mono">{c.contaIxc}</td><td className="pr-3">{c.nomeIxc || '—'}{c.tipoIxc ? ` (${c.tipoIxc === 'C' ? 'caixa' : c.tipoIxc === 'B' ? 'banco' : c.tipoIxc})` : ''}</td><td className="pr-3">{c.empresa}</td>
                  <td className="pr-3">{c.destino === 'banco' ? `${c.contaApp} · ${ROTULO_DESTINO.banco}` : ROTULO_DESTINO[c.destino]}</td><td className="pr-3">{c.origem === 'de_para' ? 'de-para' : c.origem === 'automatica' ? 'automática' : '—'}</td><td className="text-right font-mono">{c.titulos}</td>
                </tr>))}</tbody>
            </table>
          )}

          {plano.contas && plano.contas.length > 0 && <PlanilhaContas acesso={plano.acesso} contas={plano.contas} opcoes={plano.opcoesConta ?? []} />}
          {v && (
            <div className="border rounded-lg p-3 space-y-2" data-vinculo>
              <h4 className="font-semibold flex items-center gap-1.5"><Link2 className="w-4 h-4" /> Vínculo com os lançamentos existentes (primeira sincronização)</h4>
              <p className="text-xs text-muted-foreground">Enquanto o vínculo não for concluído, nada é criado. Pares por empresa, valor ao centavo, vencimento e descrição: idêntica a um só candidato, ou com o mesmo contrato, COD PAG ou auto de infração e a mesma parcela, ou parecida. Confira e desmarque o que não for o mesmo título.</p>
              {!!v.automaticos && <p className="text-xs" data-automaticos>Pares escolhidos pela descrição idêntica ou pelo contrato/COD PAG/auto de infração + parcela: {v.automaticos}</p>}
              {v.pares.length > 0 && <table className="w-full text-xs" aria-label="Pares do vínculo"><thead><tr className="text-left text-muted-foreground"><th></th><th>IXC</th><th>App</th><th>Fornecedor</th><th className="text-right">Valor</th><th>Vencimento</th><th>Filial</th><th>Empresa</th></tr></thead>
                <tbody>{v.pares.slice(0, ITENS_POR_LISTA).map(p => (
                  <tr key={p.ixcId} className="border-t" data-par={p.ixcId}>
                    <td><input type="checkbox" aria-label={`Vincular ${p.descricao}`} checked={escolhas[p.ixcId] === p.appId} onChange={e => setEscolhas(s => ({ ...s, [p.ixcId]: e.target.checked ? p.appId : '' }))} /></td>
                    <td>{p.descricao}</td><td>{p.descricaoApp}</td><td>{p.fornecedor || '—'}</td><td className="text-right font-mono">{formatCurrency(p.valor)}{p.casouPeloTotal && <span className="block text-amber-800 dark:text-amber-300 text-[11px]" data-pago-com-juros>pago com juros: +{formatCurrency(p.jurosMultaIxc ?? 0)} (total {formatCurrency(p.valorTotalPago ?? 0)})</span>}</td><td>{formatDate(p.vencimento)}</td><td className="font-mono">{p.filial || '—'}</td><td>{p.empresa}</td>
                  </tr>))}</tbody></table>}
              {v.revisao.length > 0 && <div className="space-y-1" data-revisao><p className="font-medium text-xs">Revisão manual ({v.revisao.length}): mais de um candidato ou descrição diferente</p>
                {v.revisao.map(r => (
                  <div key={r.ixcId} className="border rounded p-2 space-y-1 text-xs" data-revisao-item={r.ixcId}>
                    {r.aproximado && <p className="text-amber-800 dark:text-amber-300" data-aproximado>Possível duplicidade: mesmo valor e vencimento até 10 dias (ou descrição muito parecida no mesmo mês). Não é criado enquanto não for decidido.</p>}
                    <table className="w-full text-xs" aria-label={`Revisão de ${r.descricao}`}>
                      <thead><tr className="text-left text-muted-foreground"><th className="pr-2">Lado</th><th className="pr-2">Vencimento</th><th className="pr-2">Descrição</th><th className="text-right">Valor</th></tr></thead>
                      <tbody>
                        <tr data-lado="ixc"><td className="pr-2">IXC</td><td className="pr-2">{formatDate(r.vencimento)}</td><td className="pr-2">{r.descricao}</td><td className="text-right font-mono">{formatCurrency(r.valor)}</td></tr>
                        {r.candidatos.map(c => <tr key={c.appId} data-lado="app" data-candidato={c.appId}><td className="pr-2">App</td><td className="pr-2">{c.vencimento ? formatDate(c.vencimento) : '—'}</td><td className="pr-2">{c.descricao}</td><td className="text-right font-mono">{c.valor !== undefined ? formatCurrency(c.valor) : '—'}</td></tr>)}
                      </tbody>
                    </table>
                    <SelectBusca className="field text-xs" value={escolhas[r.ixcId] ?? ''} onChange={e => setEscolhas(s => ({ ...s, [r.ixcId]: e.target.value }))} aria-label={`Lançamento do app para ${r.descricao}`}>
                      <option value="">Não vincular</option>{r.candidatos.map(c => <option key={c.appId} value={c.appId}>{c.descricao}</option>)}
                    </SelectBusca>
                    {r.aproximado && (
                      <div className="flex flex-wrap gap-3 pt-1" data-possivel-duplicidade={r.ixcId}>
                        {r.decidido && <span className="text-muted-foreground" data-decidido>Decidido: é o mesmo (falta o vínculo)</span>}
                        <button type="button" className="underline" disabled={!!ocupado || !(escolhas[r.ixcId] || r.candidatos.length === 1)} onClick={() => void decidirDuplicidade(r, 'mesmo')} data-duplicidade-mesmo={r.ixcId}>É o mesmo (vincular)</button>
                        <button type="button" className="underline" disabled={!!ocupado || r.candidatos.length === 0} onClick={() => void decidirDuplicidade(r, 'diferente')} data-duplicidade-diferente={r.ixcId}>Não é o mesmo (criar)</button>
                      </div>
                    )}
                  </div>))}</div>}
              {!!v.soNoIxcForaDoHorizonte && <p className="text-xs" data-so-ixc-fora>Só no IXC fora do horizonte: {v.soNoIxcForaDoHorizonte} (não são criados agora)</p>}
              <p className="text-xs" data-so-ixc>Só no IXC: {v.soNoIxc.length} (serão criados depois do vínculo){v.soNoIxc.length ? `: ${v.soNoIxc.slice(0, 20).map(x => x.descricao).join('; ')}${v.soNoIxc.length > 20 ? '…' : ''}` : ''}</p>
              {Object.entries(manuais).filter(([, a]) => a).length > 0 && (
                <table className="w-full text-xs" aria-label="Pares manuais" data-pares-manuais>
                  <thead><tr className="text-left text-muted-foreground"><th className="pr-2">Tipo</th><th className="pr-2">IXC (vencimento · descrição)</th><th className="pr-2">App (vencimento · descrição)</th><th className="text-right pr-2">Valor</th><th></th></tr></thead>
                  <tbody>{Object.entries(manuais).filter(([, a]) => a).map(([ixcId, appId]) => {
                    const i = v.soNoIxc.find(x => x.ixcId === ixcId); const a = v.soNoApp.find(x => x.appId === appId);
                    return (
                      <tr key={ixcId} className="border-t" data-par-manual={ixcId}>
                        <td className="pr-2"><span className="px-1.5 rounded bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200">manual</span></td>
                        <td className="pr-2">{i ? `${formatDate(i.vencimento)} · ${i.descricao}` : ixcId}</td><td className="pr-2">{a ? `${formatDate(a.vencimento)} · ${a.descricao}` : appId}</td>
                        <td className="text-right pr-2 font-mono">{i ? formatCurrency(i.valor) : '—'}{a && i && Math.round(a.valor * 100) !== Math.round(i.valor * 100) ? ` / ${formatCurrency(a.valor)}` : ''}</td>
                        <td><button type="button" className="underline" onClick={() => setManuais(m => ({ ...m, [ixcId]: '' }))} aria-label={`Desfazer par manual ${i?.descricao ?? ixcId}`}>desfazer</button></td>
                      </tr>
                    );
                  })}</tbody>
                </table>
              )}
              {v.soNoIxc.length > 0 && <LigarManual v={v} manuais={manuais} ligando={ligando} filtro={filtroManual} onAbrir={id => { setLigando(id); setFiltroManual(''); }} onFiltro={setFiltroManual}
                onEscolher={(ixcId, appId) => { setManuais(m => ({ ...m, [ixcId]: appId })); setLigando(null); }} />}
              {(v.soNoIxcPorMes ?? []).length > 0 && <p className="text-xs" data-so-ixc-por-mes>Só no IXC por mês de vencimento: {v.soNoIxcPorMes.map(m => `${m.mes.length === 7 ? `${m.mes.slice(5, 7)}/${m.mes.slice(0, 4)}` : m.mes}: ${m.quantidade}`).join(' · ')}</p>}
              <p className="text-xs" data-so-app>Só no app: {v.soNoApp.length} (ficam como estão){v.soNoApp.length ? `: ${v.soNoApp.slice(0, 20).map(x => x.descricao).join('; ')}${v.soNoApp.length > 20 ? '…' : ''}` : ''}</p>
              {v.pares.length > ITENS_POR_LISTA && <p className="text-xs text-muted-foreground" data-pares-mais>Pares: mostrando os primeiros {ITENS_POR_LISTA} de {v.pares.length}.</p>}
              {gravacao.despesas && <button type="button" onClick={confirmarVinculo} disabled={!!ocupado} className="px-3 py-2 rounded-lg bg-primary text-primary-foreground text-sm flex items-center gap-1.5 disabled:opacity-50">
                {ocupado === 'vincular' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />} Confirmar vínculo e concluir
              </button>}
            </div>
          )}

          {/* Revisão de duplicidades (IXC × app): aparece com vínculo concluído (ou pendente, se houver itens). Não depende do vínculo. */}
          {temRevisaoDuplicidade && (
            <div className="border rounded-lg p-3 space-y-2" data-revisao-duplicidades>
              <h4 className="font-semibold flex items-center gap-1.5"><Link2 className="w-4 h-4" /> Revisão de duplicidades (IXC × app)</h4>
                {!!plano?.escolhaExtrato?.length && (
                  <div className="space-y-2 text-xs" data-escolha-extrato>
                    <p className="font-medium">Pago no IXC — escolher a saída do extrato ({plano.escolhaExtrato.length})</p>
                    <p className="text-muted-foreground">A despesa já está criada como paga, aguardando o extrato. Escolha a saída que é este pagamento.</p>
                    {plano.escolhaExtrato.map(x => (
                      <div key={x.ixcId} className="border rounded p-2 space-y-1" data-escolha-item={x.ixcId}>
                        <p>{x.descricao} · {formatCurrency(x.valor)} · pago {formatDate(x.pagamento)} · {x.conta}</p>
                        <table className="w-full">
                          <tbody>
                            {x.candidatos.map(c => (
                              <tr key={c.appId} data-candidato={c.appId}><td className="pr-2">Extrato</td><td className="pr-2">{c.data ? formatDate(c.data) : '—'}</td><td className="pr-2">{c.descricao}</td><td className="pr-2">{c.banco}</td><td className="text-right font-mono">{formatCurrency(c.valor)}</td>
                                <td className="pl-2"><button type="button" className="underline" disabled={!!ocupado} onClick={() => void decidirExtrato(x.ixcId, c.appId, c.versao)} data-ligar-extrato={c.appId}>Ligar a esta linha</button></td></tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ))}
                  </div>
                )}
                {!!plano?.lotesExtrato?.length && (
                  <div className="text-xs space-y-1 rounded border p-2" data-lotes-extrato>
                    <p className="font-medium">Pagamentos em lote conciliados juntos ({plano.lotesExtrato.length})</p>
                    <p className="text-muted-foreground">Estes títulos foram conciliados com uma única saída do extrato: somados, batem com ela (± R$ 0,05).</p>
                    <ul className="space-y-1">
                      {plano.lotesExtrato.map(lote => (
                        <li key={`${lote.conta}-${lote.data}-${lote.linha.appId}`} data-lote-item={lote.linha.appId}>
                          {formatDate(lote.data)} · {lote.conta} · {lote.titulos.length} título(s) somando {formatCurrency(lote.soma)} · linha do extrato: {lote.linha.descricao} ({formatCurrency(lote.linha.valor)}, {formatDate(lote.linha.data)})
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {!!plano?.aguardandoExtrato?.length && (
                  <details className="text-xs" data-aguardando-extrato>
                    <summary className="cursor-pointer">Pagos no IXC, aguardando o extrato ({plano.aguardandoExtrato.length}): conciliam quando a saída entrar no extrato</summary>
                    <ul className="space-y-1 mt-1">
                      {plano.aguardandoExtrato.map(x => (
                        <li key={x.ixcId} data-aguardando-item={x.ixcId}>{x.descricao} · {formatCurrency(x.valor)} · pago {formatDate(x.pagamento)} · {x.conta}</li>
                      ))}
                    </ul>
                  </details>
                )}
                {!!plano?.reprocessados?.length && (
                  <div className="text-xs space-y-1 rounded border p-2" data-reprocessados>
                    <p className="font-medium">Ignorados pela regra antiga do extrato, a reprocessar ({plano.reprocessados.length})</p>
                    <p className="text-muted-foreground">Ao gravar, a marca de ignorado sai. Caso A: a despesa é criada e concilia com a saída (total do mês igual); B: só vincula à despesa já existente (total igual); C: vira possível duplicidade; D: criada aguardando o extrato.</p>
                    <ul className="space-y-1">
                      {plano.reprocessados.map(x => (
                        <li key={x.ixcId} data-reprocessado-item={x.ixcId} data-caso={x.caso}>{x.descricao} · {formatCurrency(x.valor)} · pago {formatDate(x.pagamento)} · {x.conta} · caso {x.caso}{x.caso === 'A' ? ' (cria e concilia)' : x.caso === 'B' ? ' (vincula, não cria)' : x.caso === 'C' ? ' (possível duplicidade)' : ' (cria aguardando)'} · impacto no total do mês: {formatCurrency(x.impacto)}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {!!plano?.revisaoCopias?.length && (() => {
                  const todas = plano.revisaoCopias;
                  const empresas = [...new Set(todas.map(c => c.copia.empresa).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
                  const visiveis = todas.filter(c => (filtroCopia.pago === 'todos' || (filtroCopia.pago === 'dinheiro') === c.copia.dinheiro) && (!filtroCopia.empresa || c.copia.empresa === filtroCopia.empresa));
                  return (
                    <div className="space-y-2 text-xs" data-revisao-copias>
                      <p className="font-medium">Revisar lançamentos já criados pelo IXC ({todas.length}): parecem o mesmo pagamento de um lançamento do extrato</p>
                      <div className="flex flex-wrap gap-3 items-center" data-filtros-copias>
                        <SelectBusca className="field text-xs" value={filtroCopia.pago} onChange={e => setFiltroCopia(f => ({ ...f, pago: e.target.value as 'todos' | 'banco' | 'dinheiro' }))} aria-label="Pago em">
                          <option value="todos">Pagos: todos</option><option value="banco">Pagos em banco</option><option value="dinheiro">Pagos em dinheiro</option>
                        </SelectBusca>
                        <SelectBusca className="field text-xs" value={filtroCopia.empresa} onChange={e => setFiltroCopia(f => ({ ...f, empresa: e.target.value }))} aria-label="Empresa">
                          <option value="">Todas as empresas</option>{empresas.map(x => <option key={x} value={x}>{x}</option>)}
                        </SelectBusca>
                        <span className="text-muted-foreground">Mostrando {visiveis.length} de {todas.length}</span>
                      </div>
                      {visiveis.map(c => (
                        <div key={c.copia.id} className="border rounded p-2 space-y-1" data-copia-item={c.ixcId}>
                          <table className="w-full">
                            <tbody>
                              <tr data-lado="copia"><td className="pr-2">Criado pelo IXC</td><td className="pr-2">{formatDate(c.copia.data)}</td><td className="pr-2">{c.copia.descricao}</td><td className="pr-2">{c.copia.dinheiro ? 'dinheiro' : c.copia.banco || '—'}</td><td className="text-right font-mono">{formatCurrency(c.copia.valor)}</td></tr>
                              {c.extratos.map(x => <tr key={x.appId} data-lado="extrato" data-candidato={x.appId}><td className="pr-2">Extrato</td><td className="pr-2">{x.data ? formatDate(x.data) : '—'}</td><td className="pr-2">{x.descricao}</td><td className="pr-2">{x.banco || '—'}</td><td className="text-right font-mono">{formatCurrency(x.valor)}</td></tr>)}
                            </tbody>
                          </table>
                          {c.extratos.length > 1 && (
                            <SelectBusca className="field text-xs" value={escolhas[c.ixcId] ?? ''} onChange={e => setEscolhas(s => ({ ...s, [c.ixcId]: e.target.value }))} aria-label={`Lançamento do extrato que é o mesmo que ${c.copia.descricao}`}>
                              <option value="">Escolha o lançamento do extrato</option>{c.extratos.map(x => <option key={x.appId} value={x.appId}>{x.descricao}</option>)}
                            </SelectBusca>
                          )}
                          <div className="flex flex-wrap gap-3">
                            <button type="button" className="underline" disabled={!!ocupado} onClick={() => void decidirCopia(c, 'mesmo')} data-copia-mesmo={c.ixcId}>É o mesmo</button>
                            <button type="button" className="underline" disabled={!!ocupado} onClick={() => void decidirCopia(c, 'diferente')} data-copia-diferente={c.ixcId}>Não é o mesmo</button>
                            <button type="button" className="underline" disabled={!!ocupado} onClick={() => void decidirCopia(c, 'ignorar')} data-copia-ignorar={c.ixcId}>Já lançado no app de outra forma (ignorar este título)</button>
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                })()}
                {!!plano?.pagasSemPar?.length && (
                  <div className="space-y-2 text-xs" data-pagas-sem-par>
                    <p className="font-medium">Pagas no IXC sem par no app — conferir ({plano.pagasSemPar.length})</p>
                    {plano.pagasSemPar.filter(passaFiltroCopia).map(c => (
                      <div key={c.copia.id} className="border rounded p-2 space-y-1" data-copia-sem-par={c.ixcId}>
                        <table className="w-full">
                          <tbody>
                            <tr data-lado="copia"><td className="pr-2">Criado pelo IXC</td><td className="pr-2">{formatDate(c.copia.data)}</td><td className="pr-2">{c.copia.descricao}</td><td className="pr-2">{c.copia.dinheiro ? 'dinheiro' : c.copia.banco || '—'}</td><td className="text-right font-mono">{formatCurrency(c.copia.valor)}</td></tr>
                            {c.proximos.map(x => <tr key={x.appId} data-lado="app-proximo" data-candidato={x.appId}><td className="pr-2">App ({x.origem === 'extrato' ? 'extrato' : 'manual'})</td><td className="pr-2">{x.data ? formatDate(x.data) : '—'}</td><td className="pr-2">{x.descricao}</td><td className="pr-2">{x.banco || '—'}</td><td className="text-right font-mono">{formatCurrency(x.valor)}</td></tr>)}
                          </tbody>
                        </table>
                        {c.proximos.length === 0 && <p className="text-muted-foreground">Nenhum lançamento do app parecido (mesma empresa, pagamento até 5 dias).</p>}
                        <div className="flex flex-wrap gap-3">
                          <button type="button" className="underline" disabled={!!ocupado} onClick={() => void decidirCopia(c, 'ignorar')} data-sem-par-ignorar={c.ixcId}>Ignorar (já lançado no app de outra forma)</button>
                          <button type="button" className="underline" disabled={!!ocupado} onClick={() => void decidirCopia(c, 'manter')} data-sem-par-manter={c.ixcId}>Manter (é despesa nova)</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {!!plano?.possiveisDuplicidades?.length && (
                  <div className="space-y-2 text-xs" data-possiveis-duplicidades>
                    <p className="font-medium">Possível duplicidade ({plano.possiveisDuplicidades.length}): não criado até decidir</p>
                    {plano.possiveisDuplicidades.map(p => (
                      <div key={p.ixcId} className="border rounded p-2 space-y-1" data-possivel-item={p.ixcId}>
                        <table className="w-full">
                          <tbody>
                            <tr data-lado="ixc"><td className="pr-2">IXC</td><td className="pr-2">{formatDate(p.vencimento)}</td><td className="pr-2">{p.descricao}</td><td className="text-right font-mono">{formatCurrency(p.valor)}</td></tr>
                            {p.candidatos.map(c => <tr key={c.appId} data-lado="app" data-candidato={c.appId}><td className="pr-2">App</td><td className="pr-2">{c.vencimento ? formatDate(c.vencimento) : '—'}</td><td className="pr-2">{c.descricao}</td><td className="text-right font-mono">{c.valor !== undefined ? formatCurrency(c.valor) : '—'}</td></tr>)}
                          </tbody>
                        </table>
                        {p.decidido === 'mesmo' && <p className="text-muted-foreground" data-decidido>Decidido: é o mesmo{p.candidatos.length ? ' (falta o vínculo)' : ' — o lançamento não está mais disponível'}</p>}
                        {p.candidatos.length > 1 && (
                          <SelectBusca className="field text-xs" value={escolhas[p.ixcId] ?? ''} onChange={e => setEscolhas(s => ({ ...s, [p.ixcId]: e.target.value }))} aria-label={`Lançamento do app que é o mesmo que ${p.descricao}`}>
                            <option value="">Escolha o lançamento</option>{p.candidatos.map(c => <option key={c.appId} value={c.appId}>{c.descricao}</option>)}
                          </SelectBusca>
                        )}
                        <div className="flex flex-wrap gap-3">
                          <button type="button" className="underline" disabled={!!ocupado || !(p.candidatos.length === 1 || escolhas[p.ixcId])} onClick={() => void decidirAposVinculo(p, 'mesmo')} data-duplicidade-mesmo={p.ixcId}>É o mesmo (vincular)</button>
                          <button type="button" className="underline" disabled={!!ocupado || p.candidatos.length === 0} onClick={() => void decidirAposVinculo(p, 'diferente')} data-duplicidade-diferente={p.ixcId}>Não é o mesmo (criar)</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
            </div>
          )}

          {(['criar', 'pagar', 'cancelar'] as const).map(tipo => (
            <ListaConferencia key={tipo} id={tipo} titulo={`${ROTULO_OP[tipo]}`} itens={plano.operacoes.filter(o => o.tipo === tipo).map(o => ({ chave: `${o.recurso}-${o.ixcId}`, descricao: o.descricao, detalhe: o.detalhe }))} />
          ))}
          <ListaConferencia id="simuladas" titulo="Receitas: só simulação (não gravadas)" classe="text-amber-800 dark:text-amber-300" itens={(plano.simuladas ?? []).map(o => ({ chave: `${o.recurso}-${o.ixcId}`, descricao: `${ROTULO_OP[o.tipo]} · ${o.descricao}`, motivo: 'não gravada', detalhe: o.detalhe }))} />
          <EscolhasDespesaPadrao acesso={plano.acesso} pendencias={plano.pendencias} />
          <FichaSocioConfirmar acesso={plano.acesso} pendencias={plano.pendencias} />
          <FichaAguardandoPagamento itens={plano.fichaAguardandoPagamento ?? []} />
          <ListaConferencia id="pendencias" titulo="Pendências (não serão gravadas)" itens={plano.pendencias.filter(p => !p.motivo.startsWith(MOTIVO_DESPESA_PADRAO) && !p.motivo.startsWith(MOTIVO_FICHA_SOCIO_CONFIRMAR)).map((p, i) => ({ chave: `${p.recurso}-${p.ixcId}-${i}`, descricao: p.descricao, motivo: p.motivo, detalhe: p.detalhe }))} />
          <PagasNoAppAbertasNoIxc itens={plano.pagasNoAppAbertasNoIxc ?? []} acesso={plano.acesso} />
          <ContasDiferentesNoIxc itens={plano.contasDiferentesNoIxc ?? []} />
          {(plano.diferencasInformativas ?? []).length > 0 && (
            <details className="text-xs border rounded-lg p-2" data-diferencas-informativas>
              <summary className="cursor-pointer font-medium">Diferenças informativas (o extrato prevalece) ({plano.diferencasInformativas.length})</summary>
              <p className="mt-1 text-muted-foreground">Conciliados e pagos no IXC, com diferença pequena (data até 7 dias, vencimento até 10 dias ou valor até R$ 1,00). Não são conflito e nada é gravado.</p>
              <ul className="list-disc pl-5 mt-1">{plano.diferencasInformativas.slice(0, ITENS_POR_LISTA).map(i => (
                <li key={`${i.id}-${i.ixcId}`} data-informativa={i.ixcId}>{i.descricao}: {i.diferencas.map(d => `${d.campo} ${d.app || '(vazio)'} → ${d.ixc || '(vazio)'}`).join('; ')}</li>))}</ul>
              {plano.diferencasInformativas.length > ITENS_POR_LISTA && <p className="text-muted-foreground">Mostrando os primeiros {ITENS_POR_LISTA} de {plano.diferencasInformativas.length}.</p>}
            </details>
          )}
          <ListaConferencia id="conflitos" titulo="Conflitos (o app fica como está)" classe="text-red-700 dark:text-red-400" itens={plano.conflitos.map((c, i) => ({ chave: `${c.id}-${i}`, descricao: c.descricao, motivo: c.motivo, detalhe: c.detalhe }))} />
          {plano.avisos.length > 0 && <div data-avisos><p className="font-medium text-xs text-amber-800 dark:text-amber-300">Avisos ({plano.avisos.length})</p><ul className="text-xs list-disc pl-5">{plano.avisos.map((a, i) => <li key={i}>{a.texto}</li>)}</ul></div>}
          {plano.operacoes.length > 0 && <details className="text-xs"><summary className="cursor-pointer">Ver as {plano.operacoes.length} operação(ões)</summary>
            <ul className="list-disc pl-5" data-operacoes>{plano.operacoes.map(o => <li key={`${o.tipo}-${o.id}`}>{ROTULO_OP[o.tipo]} · {o.descricao} · {formatCurrency(o.valor)}</li>)}</ul></details>}

          {!somenteSimulacao && !gravacao.receitas && <p className="text-xs font-medium text-amber-900 dark:text-amber-200" role="note" data-receitas-teste>{MENSAGEM_RECEITAS_TESTE}</p>}
          {somenteSimulacao || !gravacao.despesas ? (
            <p className="text-sm font-medium text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-900 rounded-lg p-2" role="status" data-modo-teste>{MENSAGEM_MODO_TESTE.replace(/\.$/, '')}</p>
          ) : plano.operacoes.length > 0 ? (
            <button type="button" onClick={confirmarGravacao} disabled={!!ocupado} className="px-3 py-2 rounded-lg bg-primary text-primary-foreground text-sm flex items-center gap-1.5 disabled:opacity-50">
              {ocupado === 'gravar' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Gravar sincronização (despesas)
            </button>
          ) : <p className="text-xs text-muted-foreground" data-nada>Nada a gravar.</p>}
        </div>
      )}
    </div>
  );
}
