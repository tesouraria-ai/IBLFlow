'use client';
import { SelectBusca } from '@/components/select-busca';
import { IndicadorCarregamento } from '@/components/indicador-carregamento';
import { supabase } from '@/integrations/supabase/client';
import { ehVinculoDeExtrato } from '@/lib/conciliacao-extrato';
import { valorLancamento } from '@/lib/utils';
import { buscaBateValor } from '@/lib/busca-valor';
import { useStore } from '@/lib/store';
import { HistoricoLancamento } from '@/components/historico-lancamento';
import { useLancamentosDoFiltro } from '@/hooks/use-lancamentos-filtro';
import { usuarioAtual } from '@/lib/usuario-atual';
import type { Movimento } from '@/lib/types';
import { chaveDeBusca, competenciasDaLista, DICA_TUDO_INDISPONIVEL, intervaloPagamento, intervaloVencimento, podeVencimentoTudo, textoPeriodo } from '@/lib/contas-pagar-periodos';
import { competenciaDe, formatCompetencia } from '@/lib/utils';
import { ehRepasseSaida, formatCurrency, formatDate, movimentoPertenceEmpresa, sentidoNaEdicao } from '@/lib/utils';
import { NovoLancamentoDialog } from './novo-lancamento-dialog';
import { Receipt, Filter, Plus, CheckCircle, Send, Clock, Edit2, Save, X, ThumbsUp, Ban, Search, ChevronDown } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { PagarDialog, type ResultadoPagar } from '@/components/pagar-dialog';
import { SelecaoMultipla } from '@/components/selecao-multipla';
import { classificacoesDosLancamentos, guardarFiltrosContasPagar, lerFiltrosContasPagar, pagamentoSalvo, passaClassificacaoEPlano, planosAgrupados, situacaoSalva } from '@/lib/filtro-contas-pagar';
import { MSG_CONTA_OBRIGATORIA, desfazerPagamento, gravarPagamentoDoLote, pagarNoBanco, pagarNoCaixa, semContaParaPagamento } from '@/lib/pagamento';
import { avisoSemDataPagamento, filtrarPorPagamento, hojeBrasilia, ordemPadraoPorVencimento, ordenarLancamentos, periodoRapido, proximaOrdem, ROTULO_PERIODO, totalExibido, type ColunaOrdem, type OpcaoPeriodo, type Ordem } from '@/lib/filtro-pagamento';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { carregarEventos, lancamentoExecutado, origemDaAprovacao, dadosParaPagamento, alteracaoDeEdicao, alteracaoDeEnvio, nomeParaRegistro, FILTROS_STATUS_CONTAS_PAGAR, passaFiltroStatus, ROTULO_STATUS_PRINCIPAL, situacaoExecucao, statusPrincipal, type EventoAprovacao, type StatusPrincipal } from '@/lib/aprovacoes';
import { useDecisoesAprovacao } from '@/hooks/use-decisoes-aprovacao';
import { limitesDoMes } from '@/lib/calendar-utils';
import { chaveFilial, CLASSIFICACOES_RECEITA, classificacoesDespesa, empresaDaEdicao, filiaisDaEmpresa, opcoesBancos, planosDaClassificacao } from '@/lib/opcoes-edicao';
import { AvisoSentido, Desenhar, LimiteErroLinha, LinhaComErro, SelectCadastro } from '@/components/edicao-lancamento';
import { socioParaGravar } from '@/lib/ficha-credito';
import { acompanharFichaSocio, tocaFichaSocio } from '@/lib/ficha-credito-cliente';
import { toast } from 'sonner';
import { useIsAdmin, useUserEmail } from '@/hooks/use-is-admin';
import { SeletorColunas, useColunas } from '@/hooks/use-colunas';
import type { Coluna } from '@/lib/colunas';
import { usePerfilAcoes } from '@/hooks/use-perfil-acoes';
import { textoQuemLancou } from '@/lib/sisgp';
import { ACOES_DO_PERFIL, aplicarSituacao, FILTROS_SITUACAO, SITUACAO_DE_ORIGEM, situacaoDe, passaFiltroSituacao, bloqueioDaAcao, colunaPagamento, ehCancelada, podeIrParaPagar, podePagar, primeiroEmAberto, ROTULO_ACAO, type AcaoSituacao } from '@/lib/situacao-pagamento';
import { useEdicaoProtegida } from '@/lib/tempo-real';
import { ExcluirLancamento, ExcluirSelecionados } from '@/components/excluir-lancamento';
import { DataPagamentoDialog } from '@/components/data-pagamento-dialog';
import { alteracoesDePagamento, dataFutura } from '@/lib/pagamento';
import { CampoCompetencia } from '@/components/campo-competencia';
import { competenciaAoMudarVencimento, normalizarCompetencia } from '@/lib/competencia';
import { ehLancamentoManual } from '@/lib/exclusao-lancamento';
import { Copy, Download } from 'lucide-react';
import { montarAbasExportacao, nomeArquivoExportacao, MIME_XLSX } from '@/lib/exportacao-lancamentos';
import { gerarXlsxFormatadoAbas } from '@/lib/xlsx-writer';
import { Paginacao } from '@/components/paginacao';
import { paginar, usePaginaComFiltros } from '@/lib/paginacao';
import { EditarLancamentoDialog } from '@/components/editar-lancamento-dialog';
import { formularioDeEdicao, prepararEdicao } from '@/lib/edicao-lancamento';
import { erroPlanoNaEdicao } from '@/lib/conciliacao-extrato';
import { CampoReais } from '@/components/campo-reais';
import { MSG_VALOR_INVALIDO, validarValor, valorDoTexto } from '@/lib/valor-reais';
import { alteracaoDoVencimento } from '@/lib/vencimento-edicao';
import { empresaFoiAlterada } from '@/lib/mover-empresa';
import { filiaisParaFiltro, passaFilial } from '@/lib/filtros-filial';
import { useAcessoStore } from '@/hooks/use-acesso';
import { moverEmpresa, voltarPendente } from '@/lib/correcoes-pagamentos.functions';
import { DesfazerConciliacao } from '@/components/desfazer-conciliacao';
import { PainelVerConciliacao } from '@/components/painel-ver-conciliacao';
import { temConciliacaoParaDesfazer } from '@/lib/conciliacao-regras';
import { sisgpAposEdicao } from '@/lib/sisgp-edicao';
import { useServerFn } from '@tanstack/react-start';
import { Button } from '@/components/ui/button';
import { formatoCarga } from '@/components/valor-carga';
import { conferirFilialDaEdicao } from '@/lib/cadastro-empresa-filial';
import { campoDescricaoResumo, nomesDeDescricaoResumo, campoResumoFechamento, entraResumoFechamento, erroFlagResumo, passaFiltroResumo, type FiltroResumo } from '@/lib/fechamento-resumo';
import { useTiposReceita } from '@/components/resumo-por-tipo';
import { useCanAprovar } from '@/hooks/use-can-aprovar';
import { DescricaoResumoEmLote } from '@/components/descricao-resumo-lote';
import { avisoLoteTipoDespesa, camposTipoEscolhido, FILTROS_TIPO_DESPESA, gravarTipoEmLote, passaFiltroTipoDespesa, planejarLoteTipoDespesa, ROTULO_TIPO_DESPESA, tipoDeDespesa, type FiltroTipoDespesa, type TipoDespesa } from '@/lib/tipo-despesa';
import { situacaoDoFiltro } from '@/lib/situacao-pagamento';

// valorDaEdicao mudou para src/lib/edicao-lancamento.ts (continua exportado daqui para quem já importava).
export { valorDaEdicao } from '@/lib/edicao-lancamento';

function executada(m: any): boolean {
  return situacaoExecucao(m) !== null;
}

export function ContasPagar() {
  const { empresaSelecionada, updateMovimento, planoDespesas, planoReceitas, bancos, empresas, lembrarTipoDespesa } = useStore();
  const moverEmpresaFn = useServerFn(moverEmpresa);
  const [salvandoEdicao, setSalvandoEdicao] = useState(false);
  const [verConciliacaoId, setVerConciliacaoId] = useState<string | null>(null);
  const versaoAcesso = useAcessoStore(s => s.versao);
  const [filialFiltro, setFilialFiltro] = useState('Todas');
  // "Entra no resumo do fechamento?": só admin e aprovador (mesmo acesso da tela Fechamento) veem a caixa, a coluna e o filtro.
  const podeResumo = useCanAprovar();
  const [resumoFiltroEscolhido, setResumoFiltro] = useState<FiltroResumo>('Todos');
  const resumoFiltro: FiltroResumo = podeResumo ? resumoFiltroEscolhido : 'Todos';
  const filiaisFiltro = useMemo(() => filiaisParaFiltro(empresas, bancos, empresaSelecionada), [empresas, bancos, empresaSelecionada, versaoAcesso]);
  useEffect(() => { if (filialFiltro !== 'Todas' && !filiaisFiltro.includes(filialFiltro)) setFilialFiltro('Todas'); }, [filiaisFiltro, filialFiltro]);
  const voltarPendenteFn = useServerFn(voltarPendente);
  const classificacoes = useMemo(() => classificacoesDespesa(planoDespesas ?? []), [planoDespesas]);
  // Edição: todas as classificações (despesas e receitas); a do lado contrário ao sentido da linha é recusada ao salvar.
  const classificacoesEdicao = useMemo(() => [...classificacoes, ...CLASSIFICACOES_RECEITA.filter(c => !classificacoes.includes(c))], [classificacoes]);
  const planosEdicao = useMemo(() => [...(planoDespesas ?? []), ...(planoReceitas ?? [])], [planoDespesas, planoReceitas]);
  const hoje = hojeBrasilia();
  // Filtros lembrados enquanto o app está aberto (voltar à tela mantém; nova sessão começa do padrão).
  const memoria = useRef(lerFiltrosContasPagar()).current;
  // Filtros "Pagamento" e "Situação": valores antigos guardados (ex.: "Pagos", "Não pagas", "Cancelada", "em_aberto")
  // viram "Todos"/"Todas".
  const [statusFilter, setStatusFilter] = useState(() => pagamentoSalvo(memoria?.status, FILTROS_STATUS_CONTAS_PAGAR));
  const [situacaoFilter, setSituacaoFilter] = useState(() => situacaoSalva(memoria?.situacao, FILTROS_SITUACAO.map(o => o.valor)));
  const [searchTerm, setSearchTerm] = useState(memoria?.busca ?? '');
  const [classificacoesSel, setClassificacoesSel] = useState<string[]>(memoria?.classificacoes ?? []);
  const [planosSel, setPlanosSel] = useState<string[]>(memoria?.planos ?? []);
  // Só os lançamentos do SISGP com plano a conferir (plano não veio da natureza, histórico divergente ou Retirada de outro sócio).
  const [soPlanoAConferir, setSoPlanoAConferir] = useState(false);
  // Só os lançamentos do SISGP com valor estimado (ou a definir), para conferir o valor.
  const [soValorEstimado, setSoValorEstimado] = useState(false);
  // Só os lançamentos do período do topo (já carregados); as datas abaixo filtram dentro desse mês.
  const mesAno = useStore(s => s.mesAno);
  // Lista completa do mês do topo (paginada no servidor, com cache): esta tela precisa de cada lançamento.
  const usuarioExportacao = useUserEmail();
  // Vencimento abre em "Mês atual" (calendário de Brasília) e não é lembrado. Trocar o mês do topo vira "Personalizado"
  // com o primeiro e o último dia desse mês. Esta tela não usa mais o critério Caixa/Competência do topo para a lista.
  const limitesTopo = useMemo(() => limitesDoMes(Number(mesAno.slice(0, 4)), Number(mesAno.slice(5, 7))), [mesAno]);
  const [opcaoVenc, setOpcaoVenc] = useState<OpcaoPeriodo>('mes');
  const [vencDe, setVencDe] = useState('');
  const [vencAte, setVencAte] = useState('');
  const [competenciaFiltro, setCompetenciaFiltro] = useState('todas');
  // Tipo de despesa (Fixa | Variável | Não definido): filtro da tela; não é lembrado entre aberturas.
  const [tipoFiltro, setTipoFiltro] = useState<FiltroTipoDespesa>('Todos');
  const mesVisto = useRef(mesAno);
  useEffect(() => {
    if (mesVisto.current === mesAno) return;
    mesVisto.current = mesAno;
    setOpcaoVenc('personalizado'); setVencDe(limitesTopo.dataInicial); setVencAte(limitesTopo.dataFinal);
  }, [mesAno, limitesTopo]); // eslint-disable-line react-hooks/exhaustive-deps
  const intervaloVenc = useMemo(() => intervaloVencimento(opcaoVenc, { de: vencDe, ate: vencAte }, hoje), [opcaoVenc, vencDe, vencAte, hoje]);
  // Pagamento abre em "Sem filtro" (não é lembrado).
  const [opcaoPag, setOpcaoPag] = useState<Exclude<OpcaoPeriodo, 'tudo'> | ''>('');
  const [pagDe, setPagDe] = useState('');
  const [pagAte, setPagAte] = useState('');
  const intervaloPag = useMemo(() => intervaloPagamento(opcaoPag, { de: pagDe, ate: pagAte }, hoje), [opcaoPag, pagDe, pagAte, hoje]);
  const [showForm, setShowForm] = useState(false);
  // Lista lida do servidor pela própria chave (vencimento, ou data de pagamento quando há esse filtro).
  const chave = useMemo(() => chaveDeBusca(intervaloVenc, intervaloPag, statusFilter), [intervaloVenc, intervaloPag, statusFilter]);
  // Vencimento = Tudo só com Vencidos ou Em aberto (a consulta já vai ao servidor só com os não pagos).
  const tudoLiberado = podeVencimentoTudo(statusFilter);
  const { movimentos, carregando: carregandoPeriodo, erro: erroPeriodo, completos } = useLancamentosDoFiltro(chave);
  const v = formatoCarga({ carregando: carregandoPeriodo, erro: erroPeriodo });
  const [ordem, setOrdem] = useState<Ordem>(memoria?.ordem ?? null);
  useEffect(() => {
    guardarFiltrosContasPagar({ mes: mesAno, dataInicial: '', dataFinal: '', status: statusFilter, situacao: situacaoFilter, busca: searchTerm, opcaoPag, pagDe, pagAte, classificacoes: classificacoesSel, planos: planosSel, ordem });
  }, [mesAno, statusFilter, situacaoFilter, searchTerm, opcaoPag, pagDe, pagAte, classificacoesSel, planosSel, ordem]);
  // Diálogo Pagar: os lançamentos completos dos selecionados (lidos ao abrir).
  const [pagarItens, setPagarItens] = useState<any[] | null>(null);
  const [editandoId, setEditandoId] = useState<string | null>(null);
  // Tempo real: o lançamento aberto em edição não é sobrescrito; se outra pessoa o alterar, aparece o aviso.
  const edicaoProtegida = useEdicaoProtegida(editandoId);
  const [editForm, setEditForm] = useState<any>({});
  // Lançamento completo em edição (lido ao abrir o diálogo; a lista é leve).
  const [emEdicao, setEmEdicao] = useState<any | null>(null);
  // Tipos de receita (o que soma nas receitas do Fechamento) e o aviso da flag "Entra no resumo do fechamento?".
  const { tipos: tiposReceita } = useTiposReceita();
  const nomesResumo = useMemo(() => nomesDeDescricaoResumo(movimentos ?? []), [movimentos]);
  const avisoResumoEdicao = useMemo(() => {
    if (!editandoId || !editForm?.entraResumoFechamento) return null;
    const original = emEdicao && String(emEdicao.id) === String(editandoId) ? emEdicao : null;
    const { empresa: _e, competenciaManual: _c, entraResumoFechamento: _r, valor: _v, ...campos } = editForm;
    return erroFlagResumo({ ...(original ?? {}), ...campos }, true, tiposReceita);
  }, [editandoId, editForm, emEdicao, tiposReceita]);
  const isAdmin = useIsAdmin();
  // Ações de pagamento por cargo (Analista; Gerente/Coordenador/Supervisor; Administrador).
  const { perfil } = usePerfilAcoes();
  const quemRef = useRef<string | null>(null);
  useEffect(() => { usuarioAtual().then(user => { quemRef.current = nomeParaRegistro(user as any); }).catch(() => {}); }, []);
  const quemAgora = async () => { try { return nomeParaRegistro((await usuarioAtual()) as any); } catch { return null; } };
  // A lista é leve (só os campos da tela): quem grava, exporta, paga ou exclui lê antes o lançamento completo.
  /** Lê os completos dos ids e grava em cada um o que `alterar` devolver (null = nada). Id que não volta foi excluído. */
  const gravarNosCompletos = async (ids: string[], alterar: (m: any) => Partial<Movimento> | null | undefined): Promise<number> => {
    const mapa = await completos(ids);
    let gravados = 0; let faltam = 0;
    for (const id of ids) {
      const base = mapa.get(String(id));
      if (!base) { faltam++; continue; }
      const alteracoes = alterar(base);
      if (alteracoes) { updateMovimento(String(id), alteracoes, base); gravados++; }
    }
    if (faltam) toast.error(`${faltam} lançamento(s) não encontrado(s) (excluído(s)?): nada gravado neles.`);
    return gravados;
  };
  // Chamadas seguidas na mesma volta (ex.: "Descrição do resumo" em lote chama uma vez por lançamento) viram uma leitura só.
  const filaGravacao = useRef<{ id: string; alteracoes: Partial<Movimento> }[]>([]);
  const gravarDepois = (id: string, alteracoes: Partial<Movimento>) => {
    filaGravacao.current.push({ id, alteracoes });
    if (filaGravacao.current.length > 1) return;
    queueMicrotask(() => {
      const itens = filaGravacao.current; filaGravacao.current = [];
      const porId = new Map(itens.map(i => [i.id, i.alteracoes]));
      gravarNosCompletos([...porId.keys()], m => porId.get(String(m.id))).catch(e => toast.error(e instanceof Error ? e.message : 'Não foi possível gravar.'));
    });
  };
  // Seleção múltipla (só das linhas visíveis após os filtros) e diálogos de exclusão em lote e data de pagamento.
  const [selecionados, setSelecionados] = useState<Set<string>>(new Set());
  const [excluirLote, setExcluirLote] = useState(false);
  const [pagamento, setPagamento] = useState<{ ids: string[]; dataInicial?: string } | null>(null);
  const colunasDef = useMemo(() => (podeResumo ? COLUNAS_PAGAR : COLUNAS_PAGAR.filter(c => c.id !== 'resumo')), [podeResumo]);
  const colunas = useColunas('contas-pagar', colunasDef);
  const [detalhe, setDetalhe] = useState<any | null>(null);
  // Na edição de uma linha, a Competência aparece mesmo se a coluna estiver oculta (o campo é obrigatório).
  const ver = (id: string) => colunas.ver(id) || (editandoId !== null && id === 'competencia');
  const colunasVisiveis = colunas.ordenadas.filter(c => ver(c.id));
  // Colunas paradas à esquerda na rolagem horizontal (Seleção, Vencimento, Descrição); sombra na última.
  const ultimaFixaEsq = [...colunasVisiveis].reverse().find(c => colunas.fixaEsquerda(c.id) !== undefined)?.id;
  const fixaEsq = (id: string) => { const left = colunas.fixaEsquerda(id); return left === undefined ? undefined : { left }; };
  const classeFixaEsq = (id: string, fundo: string) => colunas.fixaEsquerda(id) === undefined ? ''
    : `sticky ${fundo} ${id === ultimaFixaEsq ? 'shadow-[4px_0_6px_-4px_rgba(0,0,0,0.15)]' : ''}`;

  // Todos os filtros menos o de Status; o Status vem depois, com as decisões de aprovação carregadas.
  // Primeiro o período e a empresa (base das decisões de aprovação: não muda enquanto se digita na busca); depois filial,
  // resumo e busca.
  const despesasDoPeriodo = useMemo(() => (movimentos ?? []).filter((m: any) => {
    if (!m?.dataLancamento) return false;
    if (ehVinculoDeExtrato(m)) return false; // linha do extrato já vinculada: o lançamento é o existente
    const cl = (m?.classificacao ?? '').toUpperCase();
    if (!cl || cl.includes('RECEITA') || cl.includes('REPASSES ( C )')) return false;
    const vencimento = m?.dataVencimento ?? '';
    if (!intervaloVenc.tudo) {
      if (intervaloVenc.de && vencimento < intervaloVenc.de) return false;
      if (intervaloVenc.ate && vencimento > intervaloVenc.ate) return false;
    }
    return movimentoPertenceEmpresa(m, empresaSelecionada);
  }), [movimentos, empresaSelecionada, intervaloVenc, versaoAcesso]);
  const despesasSemStatus = useMemo(() => despesasDoPeriodo.filter((m: any) => {
    if (!passaFilial(m.filial, filialFiltro)) return false;
    if (!passaFiltroResumo(m, resumoFiltro)) return false;
    if (searchTerm) {
      const term = searchTerm.toLowerCase();
      const texto = `${m?.item ?? ''} ${m?.banco ?? ''} ${m?.planoContas ?? ''}`.toLowerCase();
      if (!texto.includes(term) && !buscaBateValor(searchTerm, m?.valor)) return false;
    }
    return true;
  }), [despesasDoPeriodo, searchTerm, filialFiltro, resumoFiltro]);
  const despesasSemStatusOpcoesCompetencia = useMemo(() => competenciasDaLista(despesasSemStatus), [despesasSemStatus]);
  // Decisões de aprovação (última em aprovacoes_pagamento) de todos os enviados ao banco do período: a coluna Status e
  // o filtro Status usam a mesma função (statusPrincipal), então o filtro precisa das decisões antes de cortar a lista.
  // Ids do período (sem busca, filial e resumo): digitar na busca não relê as decisões; a lista filtrada é um subconjunto.
  const idsEnviados = useMemo(() => despesasDoPeriodo.map((m: any) => String(m.id)), [despesasDoPeriodo]);
  const decisoesAprovacao = useDecisoesAprovacao(idsEnviados);
  // Status e Situação de pagamento combinam entre si e com os demais filtros (vencimento, busca, classificação, plano,
  // data de pagamento); cards e rodapé usam a lista resultante.
  const despesasSemPagamento = useMemo(() => despesasSemStatus.filter((m: any) => passaFiltroSituacao(m, situacaoFilter, decisoesAprovacao, hoje) && passaFiltroTipoDespesa(m, tipoFiltro)),
    [despesasSemStatus, situacaoFilter, decisoesAprovacao, hoje, tipoFiltro]);
  const despesasBase = useMemo(() => despesasSemPagamento.filter((m: any) => statusFilter === 'Todos' || passaFiltroStatus(m, statusFilter, decisoesAprovacao, hoje)),
    [despesasSemPagamento, statusFilter, decisoesAprovacao, hoje]);

  // Filtro por data de pagamento (combina com os demais) e ordenação por coluna (mantida ao trocar filtros).
  // Classificação e Plano (seleção múltipla; "OU" dentro de cada um, "E" com os demais filtros).
  const opcoesClassificacao = useMemo(() => classificacoesDosLancamentos(despesasBase), [despesasBase]);
  const gruposPlano = useMemo(() => planosAgrupados(planoDespesas ?? []), [planoDespesas]);
  const despesasClassPlano = useMemo(() => despesasBase.filter((m: any) => passaOutrosFiltros(m, { classificacoesSel, planosSel, soPlanoAConferir, soValorEstimado, competenciaFiltro })), [despesasBase, classificacoesSel, planosSel, soPlanoAConferir, soValorEstimado, competenciaFiltro]);
  const { dentro: despesasPagas, semData: semDataPagamento } = useMemo(() => filtrarPorPagamento(despesasClassPlano, intervaloPag.de, intervaloPag.ate), [despesasClassPlano, intervaloPag]);
  // Coluna escolhida no cabeçalho: a lista inteira nessa ordem (em aberto e pagas juntas). Sem coluna escolhida: primeiro
  // as despesas em aberto (qualquer situação), por vencimento crescente (desempate: data de pagamento, depois id); depois
  // as pagas, na ordem em que vieram.
  const despesas = useMemo(() => {
    const ordenadas = ordenarLancamentos(despesasPagas as any[], ordem, (m, coluna) => coluna === 'status' ? ROTULO_STATUS_PRINCIPAL[statusPrincipal(m, decisoesAprovacao, hoje).status] : coluna === 'situacaoPagamento' ? colunaPagamento(m).rotulo : coluna === 'origemAprovacao' ? origemDaAprovacao(String(m.id), decisoesAprovacao, m) : String(m[coluna] ?? ''));
    if (ordem) return ordenadas;
    const grupos = primeiroEmAberto(ordenadas);
    const qtdAbertas = grupos.findIndex((m: any) => lancamentoExecutado(m));
    const fim = qtdAbertas === -1 ? grupos.length : qtdAbertas;
    return [...ordemPadraoPorVencimento(grupos.slice(0, fim)), ...grupos.slice(fim)];
  }, [despesasPagas, ordem, decisoesAprovacao, hoje]);
  // Paginação: 100 por página; filtro novo volta para a página 1; trocar a ordenação mantém a página.
  const [pagina, setPagina] = usePaginaComFiltros(JSON.stringify([empresaSelecionada, intervaloVenc, intervaloPag, competenciaFiltro, statusFilter, situacaoFilter, searchTerm, classificacoesSel, planosSel, soPlanoAConferir, soValorEstimado, filialFiltro, resumoFiltro, tipoFiltro]));
  const pag = useMemo(() => paginar(despesas, pagina), [despesas, pagina]);
  const visiveis = pag.itens;
  // Exportação Excel: a lista JÁ FILTRADA da tela (todas as linhas, não só a página). Abas: Lançamentos (mesmas colunas do
  // CSV do Relatórios), Situação de pagamento e Filtros.
  const [exportando, setExportando] = useState(false);
  const filtrosExportacao = (): [string, string][] => [
    ['Tela', 'Contas a Pagar'], ['Empresa', empresaSelecionada || 'Todas'], ['Mês', `${mesAno.slice(5, 7)}/${mesAno.slice(0, 4)}`],
    ['Vencimento', textoPeriodo(opcaoVenc, intervaloVenc)], ['Data de pagamento', textoPeriodo(opcaoPag, intervaloPag)],
    ['Competência', competenciaFiltro === 'todas' ? 'Todas' : competenciaFiltro],
    ['Pagamento (filtro)', statusFilter], ['Situação de pagamento (filtro)', FILTROS_SITUACAO.find(o => o.valor === situacaoFilter)?.rotulo ?? situacaoFilter],
    ['Filial', filialFiltro], ['Resumo do fechamento', resumoFiltro], ['Tipo de despesa (filtro)', FILTROS_TIPO_DESPESA.find(o => o.valor === tipoFiltro)?.rotulo ?? 'Todos'],
    ['Classificação', classificacoesSel.length ? classificacoesSel.join(', ') : 'Todas'], ['Plano de contas', planosSel.length ? planosSel.join(', ') : 'Todos'],
    ['Plano a conferir', soPlanoAConferir ? 'Sim' : 'Não'], ['Valor estimado — conferir', soValorEstimado ? 'Sim' : 'Não'],
    ['Busca', searchTerm || '—'],
  ];
  const exportarExcel = async () => {
    if (exportando || despesas.length === 0) return;
    setExportando(true);
    try {
      // Exportação com todos os campos: lê os lançamentos completos (a lista da tela é leve), na ordem da tela.
      const mapa = await completos(despesas.map((m: any) => String(m.id)));
      const lista = despesas.map((m: any) => mapa.get(String(m.id))).filter(Boolean);
      let eventos: EventoAprovacao[] = [];
      try { eventos = (await carregarEventos(lista.map((m: any) => String(m.id)))).eventos; }
      catch (e) { console.warn('[contas a pagar] origem da aprovação (Excel)', e); toast.warning('Não foi possível ler as aprovações; a coluna "Origem da aprovação" sai como "Sem aprovação".'); }
      const abas = montarAbasExportacao({
        tela: 'contas-pagar', movimentos: lista, porCompetencia: false,
        origem: m => origemDaAprovacao(String(m.id), eventos, m), incluiNoTotal: m => soCanceladas || !ehCancelada(m),
        eventos: decisoesAprovacao, hoje, filtros: filtrosExportacao(), usuario: usuarioExportacao ?? "", agora: new Date(),
      });
      const bytes = gerarXlsxFormatadoAbas(abas);
      const url = URL.createObjectURL(new Blob([bytes], { type: MIME_XLSX }));
      const a = document.createElement('a'); a.href = url;
      a.download = nomeArquivoExportacao('ContasAPagar', empresaSelecionada ?? '', mesAno, intervaloPag.ativo ? 'Pagamento' : 'Vencimento');
      a.click(); URL.revokeObjectURL(url);
    } catch (e) { console.warn('[contas a pagar] exportação Excel', e); toast.error('Não foi possível gerar o Excel.'); }
    finally { setExportando(false); }
  };
  // Origem da aprovação (coluna antes de Ações): as mesmas decisões de aprovacoes_pagamento já lidas para o Status (cobrem
  // todas as linhas da lista, inclusive os recusados, que já saíram do envio); sem decisão, a origem gravada na
  // conciliação. Antes havia uma segunda leitura, só da página, a cada troca de página.
  const origemNaTela = (m: any) => origemDaAprovacao(String(m.id), decisoesAprovacao, m);
  const escolherPeriodo = (opcao: Exclude<OpcaoPeriodo, 'tudo'> | '') => {
    setOpcaoPag(opcao);
    if (!opcao) { setPagDe(''); setPagAte(''); return; }
    const p = periodoRapido(opcao, hoje);
    if (p) { setPagDe(p.de); setPagAte(p.ate); }
    else if (opcao !== 'personalizado') { setPagDe(''); setPagAte(''); }
  };
  const escolherVencimento = (opcao: OpcaoPeriodo) => {
    if (opcao === 'tudo' && !podeVencimentoTudo(statusFilter)) return; // só com Vencidos ou Em aberto
    setOpcaoVenc(opcao);
    const p = periodoRapido(opcao, hoje);
    if (p) { setVencDe(p.de); setVencAte(p.ate); }
    else if (opcao === 'tudo') { setVencDe(''); setVencAte(''); }
    else { setVencDe(intervaloVenc.de ?? ''); setVencAte(intervaloVenc.ate ?? ''); }
  };
  // Trocar o Pagamento para outro valor que não Vencidos/Em aberto tira o Vencimento de "Tudo" (volta para Mês atual).
  const escolherStatus = (valor: string) => {
    setStatusFilter(valor);
    if (opcaoVenc === 'tudo' && !podeVencimentoTudo(valor)) escolherVencimento('mes');
  };
  const limparFiltros = () => {
    setOpcaoVenc('mes'); setVencDe(''); setVencAte(''); setCompetenciaFiltro('todas'); setStatusFilter('Todos'); setSituacaoFilter('todas'); setSearchTerm(''); setSoPlanoAConferir(false); setSoValorEstimado(false);
    setOpcaoPag(''); setPagDe(''); setPagAte(''); setClassificacoesSel([]); setPlanosSel([]); setFilialFiltro('Todas'); setResumoFiltro('Todos'); setTipoFiltro('Todos');
  };
  // Seleção sempre dentro das linhas visíveis (filtro novo ou exclusão tiram da seleção).
  useEffect(() => {
    setSelecionados(sel => { const ids = new Set(despesas.map((m: any) => String(m.id))); const n = new Set([...sel].filter(id => ids.has(id))); return n.size === sel.size ? sel : n; });
  }, [despesas]);
  const marcados = useMemo(() => despesas.filter((m: any) => selecionados.has(String(m.id))), [despesas, selecionados]);
  const marcadosDaPagina = visiveis.filter((m: any) => selecionados.has(String(m.id)));
  const todosMarcados = visiveis.length > 0 && marcadosDaPagina.length === visiveis.length;
  // Selecionados enviados ao banco e ainda não pagos: podem sair do envio.
  const retiraveis = marcados.filter((m: any) => m?.marcadoPagamento && !executada(m));
  // Selecionados com data de pagamento (fora o extrato): podem ter o pagamento desfeito, se não aprovados nem conciliados.
  const comPagamento = marcados.filter((m: any) => m?.origem !== 'extrato' && String(m?.dataPagamento ?? '').trim());
  const alternarTodos = () => setSelecionados(sel => { const n = new Set(sel); for (const m of visiveis) { if (todosMarcados) n.delete(String(m.id)); else n.add(String(m.id)); } return n; });
  // "Selecionar todos do filtro": todas as páginas do filtro atual.
  const todosDoFiltro = despesas.length > 0 && marcados.length === despesas.length;
  const selecionarTodosDoFiltro = () => setSelecionados(new Set(despesas.map((m: any) => String(m.id))));
  const alternar = (id: string) => setSelecionados(sel => { const n = new Set(sel); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const confirmarPagamento = async (data: string) => {
    if (!pagamento) return;
    let mapa: Map<string, any>;
    try { mapa = await completos(pagamento.ids); } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível ler os lançamentos.'); return; }
    const alvo = pagamento.ids.map(id => mapa.get(String(id))).filter(Boolean);
    // Data de pagamento exige conta bancária.
    const semConta = semContaParaPagamento(alvo as any);
    if (semConta.length) { toast.error(`${MSG_CONTA_OBRIGATORIA} ${semConta.length} lançamento(s) sem conta: edite a conta antes.`); return; }
    // Marcar como pago também envia para a Aprovação de pagamentos (como o "Pagar"); alterar a data de um pago não reenvia.
    const { atualizar, ignorados } = alteracoesDePagamento(alvo as any, data, { por: quemRef.current, bancos: bancos as any });
    for (const a of atualizar) updateMovimento(a.id, a.alteracoes, mapa.get(String(a.id)));
    toast.success(`${atualizar.length} lançamento(s) com pagamento em ${data.split('-').reverse().join('/')}${dataFutura(data) ? ' (data futura)' : ''}.${ignorados.length ? ` ${ignorados.length} do extrato ignorado(s).` : ''}`);
    if (pagamento.ids.length > 1) setSelecionados(new Set());
    setPagamento(null);
  };
  // "Enviado ao banco": o mesmo campo de sempre (marcadoPagamento), mais quem enviou e quando (para a Aprovação de pagamentos).
  const marcarEnviado = async (ids: string[], enviado: boolean) => {
    const quem = await quemAgora();
    // Cada marcação/desmarcação vira um evento (enviado / retirado do envio); os anteriores ficam.
    try { await gravarNosCompletos(ids, m => alteracaoDeEnvio(m, enviado, quem) as any); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível retirar do envio.'); }
  };
  // "Pagar": banco → conta + "Enviado ao banco" (Aprovação de pagamentos); caixa Dinheiro ou ficha de sócio (ehSemBanco,
  // no PagarDialog) → pago e conciliado na data, sem aprovação.
  const confirmarPagar = async (r: ResultadoPagar) => {
    const quem = await quemAgora();
    try {
      const alteracoes: { id: string; campos: any }[] = [];
      for (const b of r.banco) {
        const m = (pagarItens ?? []).find((x: any) => String(x.id) === b.id);
        alteracoes.push({ id: b.id, campos: pagarNoBanco(m ?? { id: b.id }, b.conta, quem, undefined, r.data) });
      }
      for (const id of r.caixa) alteracoes.push({ id, campos: pagarNoCaixa(r.data, quem) });
      const gravados = await gravarPagamentoDoLote(alteracoes);
      useStore.getState().aplicarMovimentos(gravados);
      toast.success([r.banco.length ? `${r.banco.length} enviado(s) para a Aprovação de pagamentos` : '', r.caixa.length ? `${r.caixa.length} do caixa Dinheiro ou ficha pago(s) e conciliado(s)` : ''].filter(Boolean).join(' · ') + '.');
      setPagarItens(null);
      if (r.banco.length + r.caixa.length > 1) setSelecionados(new Set());
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível pagar.'); }
  };
  // "Desfazer pagamento" (barra da seleção): limpa a data e retira o envio, se nenhum selecionado estiver aprovado ou
  // conciliado; senão, não altera nada e mostra o motivo de cada um.
  const desfazerPagamentos = async () => {
    const quem: string | null = quemRef.current ?? await quemAgora();
    let mapa: Map<string, any>;
    try { mapa = await completos(comPagamento.map((m: any) => String(m.id))); } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível ler os lançamentos.'); return; }
    const resultados = comPagamento.map((x: any) => mapa.get(String(x.id))).filter(Boolean).map((m: any) => ({ m, r: desfazerPagamento(m as any, decisoesAprovacao, quem) }));
    const bloqueados = resultados.filter(x => !x.r.ok);
    if (bloqueados.length) {
      const lista = bloqueados.slice(0, 3).map(x => `${x.m?.item ?? x.m.id}: ${(x.r as any).motivo}`).join(' · ');
      toast.error(`Pagamento não desfeito: ${bloqueados.length} lançamento(s) não pode(m) ser desfeito(s). ${lista}${bloqueados.length > 3 ? ' …' : ''}`, { duration: 10000 });
      return;
    }
    for (const x of resultados) if (x.r.ok) updateMovimento(String(x.m.id), x.r.alteracoes as any, x.m);
    toast.success(`Pagamento desfeito em ${resultados.length} lançamento(s): sem data de pagamento e fora da Aprovação de pagamentos.`);
  };
  // Situação de pagamento (válida, cancelada, selecionada, voltar para válida) nos selecionados que podem recebê-la.
  const aplicarAcao = async (acao: AcaoSituacao) => {
    try {
      if (acao === 'voltar_pendente') {
        if (perfil !== 'analista') throw new Error('Somente o analista pode voltar para pendente.');
        const atualizados = await voltarPendenteFn({ data: { ids: marcados.filter(m => !bloqueioDaAcao(m, acao, decisoesAprovacao)).map(m => String(m.id)) } });
        useStore.getState().aplicarMovimentos(atualizados);
        toast.success(`Voltar para pendente: ${atualizados.length} lançamento(s).`);
        return;
      }
      const mapa = await completos(marcados.map((m: any) => String(m.id)));
      const alvo = marcados.map((m: any) => mapa.get(String(m.id))).filter(Boolean);
      const { atualizar, ignorados } = aplicarSituacao(alvo as any, acao, quemRef.current, new Date(), decisoesAprovacao);
      for (const a of atualizar) updateMovimento(a.id, a.alteracoes, mapa.get(String(a.id)));
      const resumo = ignorados.length ? ` ${ignorados.length} sem alteração (${[...new Set(ignorados.map(i => i.motivo))].join('; ')}).` : '';
      if (atualizar.length) toast.success(`${ROTULO_ACAO[acao]}: ${atualizar.length} lançamento(s).${resumo}`); else toast.error(`Nenhum lançamento alterado.${resumo}`);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível alterar a situação.'); }
  };
  const removerPagamento = async () => {
    if (!pagamento) return;
    try { await gravarNosCompletos(pagamento.ids, () => ({ dataPagamento: '' })); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível remover a data de pagamento.'); return; }
    toast.success('Data de pagamento removida.');
    setPagamento(null);
  };
  // Exclusão e histórico usam o lançamento completo (registro na auditoria, saída da conciliação, linha do tempo).
  // Tipo de despesa em lote (barra da seleção): grava só o tipo e quem/quando, em cada lançamento marcado. Cada gravação é
  // esperada; quem falhar é contado no aviso final (os que deram certo continuam marcados como gravados). Pago e conciliado
  // entram; cancelado e recusado saem, com o motivo. Não lembra o fornecedor (só a escolha de uma linha lembra).
  const marcarTipoLote = async (tipo: TipoDespesa) => {
    const situacao = (m: any): 'cancelada' | 'recusada' | null => ehCancelada(m) ? 'cancelada' : (m?.status === 'rejeitado' || situacaoDoFiltro(m, decisoesAprovacao, hoje) === 'recusada') ? 'recusada' : null;
    const { aplicar, cancelados, recusados } = planejarLoteTipoDespesa(marcados as any[], situacao);
    if (!aplicar.length) { toast.warning(avisoLoteTipoDespesa(tipo, 0, cancelados, recusados), { duration: 10000 }); return; }
    const quem = quemRef.current;
    const agora = new Date().toISOString();
    let mapa: Map<string, any>;
    try { mapa = await completos(aplicar.map((m: any) => String(m.id))); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível ler os lançamentos para marcar o tipo.'); return; }
    const bases = aplicar.map((m: any) => mapa.get(String(m.id))).filter(Boolean);
    const { gravados, falhas } = await gravarTipoEmLote(supabase, bases, tipo, quem, agora);
    if (gravados.length) useStore.getState().aplicarMovimentos(gravados as any);
    const falharam = falhas.length + (aplicar.length - bases.length);
    const aviso = avisoLoteTipoDespesa(tipo, gravados.length, cancelados, recusados);
    if (falharam) toast.error(`${aviso}. ${falharam} de ${aplicar.length} lançamento(s) NÃO foram gravados (excluídos, mês fechado ou erro no banco). Tente de novo.`, { duration: 15000 });
    else toast.success(aviso, { duration: 8000 });
  };
  const completarLista = async (ms: Movimento[]) => { const mapa = await completos(ms.map(m => String(m.id))); return ms.map(m => mapa.get(String(m.id))).filter(Boolean) as Movimento[]; };
  const carregarCompleto = async (id: string) => (await completos([id])).get(String(id));
  const abrirPagar = async (ids: string[]) => {
    try { const mapa = await completos(ids); setPagarItens(ids.map(id => mapa.get(String(id))).filter(Boolean)); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível ler os lançamentos.'); }
  };

  // Canceladas (pagas ou não) ficam na lista (Status "Cancelado"), mas fora de todos os totais: cards, "Lançamentos
  // exibidos" e rodapé. Com a Situação "Cancelada", contam (é a lista delas).
  const soCanceladas = situacaoFilter === 'cancelada';
  const despesasNosTotais = useMemo(() => (soCanceladas ? despesas : despesas.filter((m: any) => !ehCancelada(m))), [despesas, soCanceladas]);
  const qtdExibidos = despesasNosTotais.length;
  // Cartões de Pagamento: cada opção com total e quantidade, respeitando os demais filtros (só o próprio Pagamento fica de fora).
  const cartoesPagamento = useMemo(() => {
    const outros = { classificacoesSel, planosSel, soPlanoAConferir, soValorEstimado, competenciaFiltro };
    return FILTROS_STATUS_CONTAS_PAGAR.map(opcao => {
      const dasStatus = despesasSemPagamento.filter((m: any) => opcao === 'Todos' || passaFiltroStatus(m, opcao, decisoesAprovacao, hoje)).filter((m: any) => passaOutrosFiltros(m, outros));
      const { dentro } = filtrarPorPagamento(dasStatus, intervaloPag.de, intervaloPag.ate);
      // Conciliado: repasse conciliado (REPASSES ( D )) fica fora do cartão, como antes; segue na lista e no rodapé.
      const nosTotais = (soCanceladas ? dentro : dentro.filter((m: any) => !ehCancelada(m))).filter((m: any) => opcao !== 'Conciliado' || !ehRepasseSaida(m));
      return { opcao, qtd: nosTotais.length, total: totalExibido(nosTotais) };
    });
  }, [despesasSemPagamento, decisoesAprovacao, hoje, classificacoesSel, planosSel, soPlanoAConferir, soValorEstimado, competenciaFiltro, intervaloPag, soCanceladas]);
  // Filtros fora do padrão, como chips; "Mais filtros" mostra quantos são avançados.
  const avancados = [opcaoPag !== '', competenciaFiltro !== 'todas', classificacoesSel.length > 0, planosSel.length > 0, filialFiltro !== 'Todas', podeResumo && resumoFiltro !== 'Todos', tipoFiltro !== 'Todos', soPlanoAConferir, soValorEstimado].filter(Boolean).length;
  const limparAvancados = () => {
    setOpcaoPag(''); setPagDe(''); setPagAte(''); setCompetenciaFiltro('todas'); setClassificacoesSel([]); setPlanosSel([]);
    setFilialFiltro('Todas'); setResumoFiltro('Todos'); setTipoFiltro('Todos'); setSoPlanoAConferir(false); setSoValorEstimado(false);
  };
  const chipsFiltro: { chave: string; rotulo: string; valor: string; limpar: () => void }[] = [];
  if (opcaoVenc !== 'mes') chipsFiltro.push({ chave: 'venc', rotulo: 'Vencimento', valor: ROTULO_PERIODO[opcaoVenc], limpar: () => escolherVencimento('mes') });
  if (statusFilter !== 'Todos') chipsFiltro.push({ chave: 'pag', rotulo: 'Pagamento', valor: statusFilter, limpar: () => escolherStatus('Todos') });
  if (situacaoFilter !== 'todas') chipsFiltro.push({ chave: 'sit', rotulo: 'Situação', valor: FILTROS_SITUACAO.find(o => o.valor === situacaoFilter)?.rotulo ?? String(situacaoFilter), limpar: () => setSituacaoFilter('todas') });
  if (opcaoPag) chipsFiltro.push({ chave: 'pagdata', rotulo: 'Data de pagamento', valor: ROTULO_PERIODO[opcaoPag], limpar: () => escolherPeriodo('') });
  if (competenciaFiltro !== 'todas') chipsFiltro.push({ chave: 'comp', rotulo: 'Competência', valor: formatCompetencia(competenciaFiltro), limpar: () => setCompetenciaFiltro('todas') });
  if (classificacoesSel.length) chipsFiltro.push({ chave: 'class', rotulo: 'Classificação', valor: classificacoesSel.join(', '), limpar: () => setClassificacoesSel([]) });
  if (planosSel.length) chipsFiltro.push({ chave: 'plano', rotulo: 'Plano de contas', valor: planosSel.join(', '), limpar: () => setPlanosSel([]) });
  if (filialFiltro !== 'Todas') chipsFiltro.push({ chave: 'filial', rotulo: 'Filial', valor: filialFiltro, limpar: () => setFilialFiltro('Todas') });
  if (podeResumo && resumoFiltro !== 'Todos') chipsFiltro.push({ chave: 'resumo', rotulo: 'Resumo do fechamento', valor: resumoFiltro === 'Sim' ? 'Entra no resumo' : 'Não entra', limpar: () => setResumoFiltro('Todos') });
  if (tipoFiltro !== 'Todos') chipsFiltro.push({ chave: 'tipo', rotulo: 'Tipo de despesa', valor: FILTROS_TIPO_DESPESA.find(o => o.valor === tipoFiltro)?.rotulo ?? String(tipoFiltro), limpar: () => setTipoFiltro('Todos') });
  if (soPlanoAConferir) chipsFiltro.push({ chave: 'planoconf', rotulo: 'Plano a conferir', valor: 'sim', limpar: () => setSoPlanoAConferir(false) });
  if (soValorEstimado) chipsFiltro.push({ chave: 'valorest', rotulo: 'Valor estimado', valor: 'sim', limpar: () => setSoValorEstimado(false) });
  if (searchTerm.trim()) chipsFiltro.push({ chave: 'busca', rotulo: 'Busca', valor: searchTerm, limpar: () => setSearchTerm('') });
  // Mesmo critério da coluna Status: conciliado só com vínculo ao extrato; o resto do que foi executado é "pago, não conciliado".
  // Repasses entre contas/empresas do grupo (REPASSES ( D )) ficam fora do card Conciliado, como os REPASSES ( C ) ficam
  // fora da lista: continuam na tabela, no rodapé e no Excel.

  const abrindoEdicao = useRef<string | null>(null);
  const iniciarEdicao = async (leve: any) => {
    const id = String(leve?.id ?? '');
    abrindoEdicao.current = id;
    try {
      const m = (await completos([id])).get(id);
      if (abrindoEdicao.current !== id) return; // outro lançamento foi aberto enquanto lia
      if (!m) { toast.error('Este lançamento não existe mais (excluído por outra pessoa?).'); return; }
      setEmEdicao(m);
      setEditandoId(m.id);
      setEditForm(formularioDeEdicao(m, empresaSelecionada, podeResumo, true));
    } catch (e) {
      console.error('[edicao conta a pagar] falha ao abrir', leve?.id, e);
      toast.error(`Não foi possível abrir este lançamento (${leve?.id ?? 'sem id'}).`);
    }
  };
  // Ao trocar a classificação, o plano só é mantido se pertencer à nova classificação.
  const trocarClassificacao = (classificacao: string) => {
    const valido = planosDaClassificacao(planosEdicao, classificacao).some(p => p?.nome === editForm.planoContas);
    setEditForm({ ...editForm, classificacao, planoContas: valido ? editForm.planoContas : '' });
  };

  const salvarEdicao = async (id: string) => {
    if (salvandoEdicao) return;
    const quemEdita = quemRef.current;
    const original = emEdicao && String(emEdicao.id) === String(id) ? emEdicao : undefined;
    if (!original) { toast.error('Abra o lançamento de novo antes de salvar.'); return; }
    // Validações compartilhadas com a Conciliação (src/lib/edicao-lancamento.ts).
    const r = prepararEdicao({ form: editForm, original, planos: planosEdicao, bancos: bancos as any, empresas: empresas as any, podeResumo, tiposReceita, quem: quemEdita, agora: new Date().toISOString() });
    if (r.erro !== undefined) { toast.error(r.erro); return; }
    const { alteracoes } = r;
    // Lançamento enviado ao banco: mudar valor, vencimento, conta ou dados para pagamento volta para aprovação
    // e fica registrado no histórico ("alterado"). Descrição e outros campos não mexem na aprovação.
    if (r.mudouEmpresa) {
      setSalvandoEdicao(true);
      try {
        const salvo = await moverEmpresaFn({ data: { id, empresa: editForm.empresa, campos: alteracoes } });
        useStore.getState().aplicarMovimentos([salvo as any]);
        // O servidor da mudança de empresa só aceita campos fixos: o tipo de despesa vai depois, sobre a linha que ele devolveu.
        if ((alteracoes as any).tipoDespesaManual !== undefined) {
          const a = alteracoes as any;
          updateMovimento(id, { tipoDespesa: a.tipoDespesa, tipoDespesaManual: true, tipoDespesaPor: a.tipoDespesaPor, tipoDespesaEm: a.tipoDespesaEm } as any, salvo as any);
        }
        if (tocaFichaSocio(original, salvo as any)) void acompanharFichaSocio(id);
        toast.success('Empresa do lançamento corrigida.');
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Não foi possível corrigir a empresa.');
        return;
      } finally { setSalvandoEdicao(false); }
    } else {
    // Plano trocado num lançamento do SISGP: vira escolha do analista (sai do "Plano a conferir"), é salvo por
    // fornecedor + NF/título e vale para as parcelas do mesmo título.
    const novoPlanoSisgp = String(editForm.planoContas ?? '');
    // Valor alterado num lançamento do SISGP com valor estimado: o selo sai (o valor passa a ser do analista).
    const valorSisgpMudou = (original as any)?.origem === 'sisgp' && !!((original as any)?.sisgp?.valorEstimado || (original as any)?.sisgp?.valorAdefinir)
      && (alteracoes as any).valor !== undefined && Number((alteracoes as any).valor) !== Number(original?.valor);
    const trocouPlanoSisgp = (original as any)?.origem === 'sisgp' && !!novoPlanoSisgp && novoPlanoSisgp !== String(original?.planoContas ?? '');
    updateMovimento(id, {
      ...alteracoes, ...alteracaoDeEdicao(original ?? { id }, { ...(original ?? {}), ...alteracoes }, quemEdita),
      ...((trocouPlanoSisgp || valorSisgpMudou) ? { sisgp: sisgpAposEdicao((original as any)?.sisgp, { plano: trocouPlanoSisgp, valor: valorSisgpMudou }) } : {}),
    }, original);
    if (trocouPlanoSisgp && original) {
      const categoria = planosEdicao.find((p: any) => p?.nome === novoPlanoSisgp)?.categoria ?? '';
      // Gravação carregada só quando preciso (evita o cliente do banco no carregamento da tela).
      void import('@/lib/sisgp-gravacao')
        .then(m => m.aoEscolherPlanoSisgp(original as any, novoPlanoSisgp, String(categoria), new Date().toISOString()))
        .catch(e => toast.error(e instanceof Error ? e.message : 'Não foi possível salvar a escolha do plano SISGP.'));
    }
    }
    // Tipo Fixa | Variável escolhido à mão (com ou sem mudança de empresa): vira lembrança do fornecedor + plano.
    const tipoEscolhidoAgora = (alteracoes as any).tipoDespesaManual ? tipoDeDespesa(alteracoes as any) : null;
    if (tipoEscolhidoAgora && original) lembrarTipoDespesa(String((alteracoes as any).item ?? original.item ?? ''), String((alteracoes as any).planoContas ?? original.planoContas ?? ''), tipoEscolhidoAgora);
    setEditandoId(null);
    setEditForm({});
    setEmEdicao(null);
  };

  const cancelarEdicao = () => {
    abrindoEdicao.current = null;
    setEditandoId(null);
    setEditForm({});
    setEmEdicao(null);
  };
  // "Atualizar" no aviso: aplica a versão nova e reabre o formulário com ela (excluído por outra pessoa: fecha).
  const atualizarEdicao = () => {
    const r = edicaoProtegida.atualizar();
    if (r.removido) { cancelarEdicao(); toast.info('Este lançamento foi excluído por outra pessoa.'); }
    else if (r.mov) void iniciarEdicao(r.mov);
  };

  return (
    <div className="space-y-6">
      <IndicadorCarregamento ativo={!!carregandoPeriodo} texto="Carregando o mês…" />
      <div className="flex items-center justify-between flex-wrap gap-3"><div><div className="flex items-center gap-2"><h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2"><Receipt className="w-6 h-6 text-primary" /> Contas a Pagar</h1><AjudaTela /></div><p className="text-sm text-muted-foreground mt-1">Analise vencimentos e acompanhe o que já foi pago ou enviado para aprovação. Mostrando o mês selecionado no topo ({formatCompetencia(mesAno)}){carregandoPeriodo ? ' · carregando…' : ''}.</p></div><button onClick={() => setShowForm(true)} className="flex items-center gap-2 bg-primary text-primary-foreground px-4 py-2 rounded-lg text-sm font-medium hover:bg-primary/90"><Plus className="w-4 h-4" /> Novo Lançamento</button></div>
      <EditarLancamentoDialog m={editandoId && emEdicao && String(emEdicao.id) === String(editandoId) ? emEdicao : null} avisoResumo={avisoResumoEdicao} nomesResumo={nomesResumo} form={editForm} setForm={setEditForm} sentido="saida" planos={planosEdicao} bancos={bancos} empresas={empresas} isAdmin={isAdmin} salvando={salvandoEdicao} onSalvar={() => { if (editandoId) salvarEdicao(editandoId); }} onCancelar={cancelarEdicao} alterado={edicaoProtegida.alterado} onAtualizar={atualizarEdicao} />
      {showForm && <NovoLancamentoDialog tipo="despesa" onClose={() => setShowForm(false)} />}

      {/* Pagamento: cartões clicáveis, um por opção do filtro. Cada um mostra total e quantidade respeitando os demais filtros. */}
      <div role="tablist" aria-label="Pagamento" onKeyDown={navegarAbas} className="flex gap-2 overflow-x-auto pb-1">
        {cartoesPagamento.map(c => {
          const ativo = statusFilter === c.opcao;
          return (
            <button key={c.opcao} type="button" role="tab" aria-selected={ativo} tabIndex={ativo ? 0 : -1} onClick={() => escolherStatus(c.opcao)} data-cartao-pagamento={c.opcao}
              className={`min-w-[150px] flex-1 min-h-[40px] text-left rounded-lg border bg-card px-3 py-2 shadow-sm transition-transform duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${ativo ? 'border-foreground' : 'border-border bg-muted/40 hover:bg-muted/70'}`}>
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span aria-hidden="true" className={`w-[7px] h-[7px] rounded-full shrink-0 ${COR_PAGAMENTO[c.opcao] ?? 'bg-muted-foreground'}`} />
                {rotuloCartaoPagamento(c.opcao)}
              </span>
              <span className="block mt-0.5 font-mono tabular-nums font-bold text-base text-foreground whitespace-nowrap">{v(c.total)}</span>
              <span className="block text-xs text-muted-foreground tabular-nums">{c.qtd} {c.qtd === 1 ? 'lançamento' : 'lançamentos'}</span>
            </button>
          );
        })}
      </div>

      <div className="bg-card rounded-xl border shadow-sm p-4 space-y-3">
        {/* Linha principal: busca larga, Vencimento, Situação e Mais filtros. */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" aria-hidden="true" />
            <input type="text" aria-label="Buscar lançamentos" placeholder="Buscar fornecedor, descrição, valor ou ID…" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className="field w-full min-h-10 pl-9" />
          </div>
          <Disclosure nome="Vencimento" rotulo={<>Vencimento: {ROTULO_PERIODO[opcaoVenc]}</>}>
            {() => (
              <div className="w-72 max-w-[90vw] space-y-3">
                <label className="text-sm space-y-1 block"><span>Vencimento</span>
                  <SelectBusca value={opcaoVenc} onChange={e => escolherVencimento(e.target.value as OpcaoPeriodo)} className="field w-full" aria-label="Período de vencimento">
                    {(Object.keys(ROTULO_PERIODO) as OpcaoPeriodo[]).map(o => <option key={o} value={o} disabled={o === 'tudo' && !tudoLiberado}>{ROTULO_PERIODO[o]}</option>)}
                  </SelectBusca>
                </label>
                {opcaoVenc === 'personalizado' && <div className="flex flex-wrap gap-3">
                  <label className="text-sm space-y-1"><span>Vencimento de</span><input type="date" value={vencDe} onChange={e => { setVencDe(e.target.value); setOpcaoVenc('personalizado'); }} className="field" aria-label="Vencimento de" /></label>
                  <label className="text-sm space-y-1"><span>Vencimento até</span><input type="date" value={vencAte} onChange={e => { setVencAte(e.target.value); setOpcaoVenc('personalizado'); }} className="field" aria-label="Vencimento até" /></label>
                </div>}
              </div>
            )}
          </Disclosure>
          <Disclosure nome="Situação" rotulo={<>Situação: {FILTROS_SITUACAO.find(o => o.valor === situacaoFilter)?.rotulo ?? situacaoFilter}</>}>
            {() => (
              <div className="w-72 max-w-[90vw]">
                <label className="text-sm space-y-1 block"><span>Situação</span>
                  <SelectBusca value={situacaoFilter} onChange={e => setSituacaoFilter(e.target.value)} className="field w-full" aria-label="Situação">{FILTROS_SITUACAO.map(o => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}</SelectBusca>
                </label>
              </div>
            )}
          </Disclosure>
          <Disclosure nome="Mais filtros" alinhar="direita" painelClassName="w-[min(92vw,440px)] max-h-[70vh] overflow-y-auto" rotulo={<><Filter className="w-4 h-4" aria-hidden="true" />Mais filtros{avancados > 0 && <span className="rounded-full bg-primary text-primary-foreground text-xs font-semibold px-1.5 tabular-nums">{avancados}</span>}</>}>
            {fechar => (
              <div className="space-y-4">
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Datas</p>
                  <div className="flex flex-wrap items-end gap-3">
                    <div role="group" aria-label="Filtro por data de pagamento" className="flex flex-wrap items-end gap-3">
                      <label className="text-sm space-y-1"><span>Data de pagamento</span>
                        <SelectBusca value={opcaoPag} onChange={e => escolherPeriodo(e.target.value as Exclude<OpcaoPeriodo, 'tudo'> | '')} className="field" aria-label="Período de pagamento">
                          <option value="">Sem filtro</option>{(Object.keys(ROTULO_PERIODO) as OpcaoPeriodo[]).filter(o => o !== 'tudo').map(o => <option key={o} value={o}>{ROTULO_PERIODO[o]}</option>)}
                        </SelectBusca>
                      </label>
                      {opcaoPag === 'personalizado' && <>
                        <label className="text-sm space-y-1"><span>Pagamento de</span><input type="date" value={pagDe} onChange={e => { setPagDe(e.target.value); setOpcaoPag('personalizado'); }} className="field" aria-label="Pagamento de" /></label>
                        <label className="text-sm space-y-1"><span>Pagamento até</span><input type="date" value={pagAte} onChange={e => { setPagAte(e.target.value); setOpcaoPag('personalizado'); }} className="field" aria-label="Pagamento até" /></label>
                      </>}
                    </div>
                    <label className="text-sm space-y-1"><span>Competência</span><SelectBusca value={competenciaFiltro} onChange={e => setCompetenciaFiltro(e.target.value)} className="field" aria-label="Competência"><option value="todas">Todas</option>{despesasSemStatusOpcoesCompetencia.map(c => <option key={c} value={c}>{formatCompetencia(c)}</option>)}</SelectBusca></label>
                  </div>
                </div>
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Classificação</p>
                  <div className="flex flex-wrap items-end gap-3">
                    <SelecaoMultipla rotulo="Classificação" grupos={[{ itens: opcoesClassificacao }]} selecionados={classificacoesSel} onChange={setClassificacoesSel} />
                    <SelecaoMultipla rotulo="Plano de contas" grupos={gruposPlano} selecionados={planosSel} onChange={setPlanosSel} />
                    <label className="text-sm space-y-1"><span>Tipo de despesa</span><SelectBusca aria-label="Filtrar por tipo de despesa" value={tipoFiltro} onChange={e => setTipoFiltro(e.target.value as FiltroTipoDespesa)} className="field">{FILTROS_TIPO_DESPESA.map(o => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}</SelectBusca></label>
                  </div>
                </div>
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Onde e conferência</p>
                  <div className="flex flex-wrap items-end gap-3">
                    <label className="text-sm space-y-1"><span>Filial</span><SelectBusca aria-label="Filtrar por filial" value={filialFiltro} onChange={e => setFilialFiltro(e.target.value)} className="field"><option>Todas</option>{filiaisFiltro.map(f => <option key={f}>{f}</option>)}</SelectBusca></label>
                    {podeResumo && <label className="text-sm space-y-1"><span>Resumo do fechamento</span><SelectBusca aria-label="Filtrar por resumo do fechamento" value={resumoFiltro} onChange={e => setResumoFiltro(e.target.value as FiltroResumo)} className="field"><option value="Todos">Todos</option><option value="Sim">Entra no resumo</option><option value="Não">Não entra</option></SelectBusca></label>}
                  </div>
                  <div className="flex flex-col">
                    <label className="text-sm flex items-center gap-2 min-h-10"><input type="checkbox" checked={soPlanoAConferir} onChange={e => setSoPlanoAConferir(e.target.checked)} data-filtro-plano-conferir />Só plano a conferir</label>
                    <label className="text-sm flex items-center gap-2 min-h-10"><input type="checkbox" checked={soValorEstimado} onChange={e => setSoValorEstimado(e.target.checked)} data-filtro-valor-estimado />Só valor estimado</label>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 pt-3 border-t">
                  <button type="button" onClick={limparAvancados} disabled={avancados === 0} className="min-h-10 px-3 rounded-lg border text-sm hover:bg-muted disabled:opacity-50">Limpar</button>
                  <button type="button" onClick={fechar} className="min-h-10 px-4 rounded-lg bg-primary text-primary-foreground text-sm font-semibold hover:opacity-90 active:scale-[0.97] transition-transform duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:active:scale-100">Ver {qtdExibidos} {qtdExibidos === 1 ? 'lançamento' : 'lançamentos'}</button>
                </div>
              </div>
            )}
          </Disclosure>
        </div>

        {/* Atalhos: só ligam ou desligam filtros que já existem; clicar de novo desfaz. */}
        <div role="group" aria-label="Atalhos" className="flex flex-wrap gap-2">
          {[
            { rotulo: 'Vencem hoje', ativo: opcaoVenc === 'hoje', alternar: () => escolherVencimento(opcaoVenc === 'hoje' ? 'mes' : 'hoje') },
            { rotulo: 'Plano a conferir', ativo: soPlanoAConferir, alternar: () => setSoPlanoAConferir(!soPlanoAConferir) },
            { rotulo: 'Valor estimado', ativo: soValorEstimado, alternar: () => setSoValorEstimado(!soValorEstimado) },
            { rotulo: 'Enviados ao banco', ativo: situacaoFilter === 'enviado', alternar: () => setSituacaoFilter(situacaoFilter === 'enviado' ? 'todas' : 'enviado') },
          ].map(a => (
            <button key={a.rotulo} type="button" aria-pressed={a.ativo} onClick={a.alternar}
              className={`min-h-10 px-3 rounded-full border border-dashed text-sm transition-transform duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 ${a.ativo ? 'border-solid border-foreground bg-muted' : 'border-border hover:bg-muted/60'}`}>
              {a.rotulo}
            </button>
          ))}
        </div>

        {intervaloVenc.tudo && <p className="text-xs text-amber-800 dark:text-amber-300" data-aviso-vencimento-tudo>Mostrando todos os vencimentos (sem limite de mês)</p>}
        {!tudoLiberado && <p className="text-xs text-muted-foreground" data-dica-tudo>{DICA_TUDO_INDISPONIVEL}</p>}
        {semDataPagamento.length > 0 && <p className="text-xs text-amber-800 dark:text-amber-300" data-aviso-sem-pagamento>{avisoSemDataPagamento(semDataPagamento.length)}.</p>}

        {/* Filtros ativos: um chip por filtro fora do padrão; o × desfaz só aquele. */}
        {chipsFiltro.length > 0 && (
          <div role="group" aria-label="Filtros ativos" className="flex flex-wrap items-center gap-2">
            {chipsFiltro.map(c => (
              <span key={c.chave} className="inline-flex items-center gap-1 max-w-full rounded-full border bg-muted/50 pl-3 pr-1 text-xs">
                <span className="break-words py-2">{c.rotulo}: <strong className="font-semibold">{c.valor}</strong></span>
                <button type="button" onClick={c.limpar} aria-label={`Remover filtro ${c.rotulo}`} className="w-10 h-10 shrink-0 rounded-full flex items-center justify-center hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </span>
            ))}
            <button type="button" onClick={limparFiltros} className="min-h-10 px-3 rounded-lg text-sm underline underline-offset-2 hover:bg-muted">Limpar tudo</button>
          </div>
        )}
      </div>

      <div className="bg-card rounded-xl shadow-sm border border-border overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-3 py-2 border-b">
          <span className="text-sm"><span data-qtd-lancamentos className="font-semibold tabular-nums">{qtdExibidos}</span> {qtdExibidos === 1 ? 'lançamento' : 'lançamentos'} · <span className="font-mono tabular-nums">{v(totalExibido(despesasNosTotais))}</span></span>
          <span className="text-xs text-muted-foreground">{colunas.personalizado ? 'Colunas escolhidas por você' : 'Colunas ajustadas à largura da tela'}</span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={exportarExcel} disabled={despesas.length === 0 || exportando} aria-label="Exportar Excel" className="text-sm px-3 py-1.5 rounded-lg border hover:bg-muted disabled:opacity-50 flex items-center gap-1.5">
              <Download className="w-4 h-4" /> {exportando ? 'Exportando…' : 'Exportar Excel'}
            </button>
            <SeletorColunas colunas={colunasDef} ctl={colunas} />
          </div>
        </div>
        {marcados.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b bg-primary/5" role="toolbar" aria-label="Ações nos selecionados">
            <span className="text-sm font-medium">{marcados.length} selecionado(s) · {formatCurrency(Math.round(marcados.reduce((t: number, m: any) => t + valorLancamento(m), 0) * 100) / 100)}</span>
            {!todosDoFiltro && <button type="button" onClick={selecionarTodosDoFiltro} className="text-sm px-3 py-1.5 rounded-lg border hover:bg-muted" data-todos-do-filtro>Selecionar todos do filtro ({despesas.length})</button>}
            {/* Exclusão em lote: só o administrador (conciliados com vínculo ficam de fora, listados no aviso). */}
            {isAdmin && <button type="button" onClick={() => setExcluirLote(true)} className="text-sm px-3 py-1.5 rounded-lg border border-red-300 text-red-700 hover:bg-red-50">Excluir selecionados</button>}
            {/* Situação de pagamento, por cargo: analista marca válida/cancelada; gestão seleciona e marca em aberto. */}
            {ACOES_DO_PERFIL[perfil].map(acao => {
              // "Voltar para válida" só aparece com uma Selecionada na seleção; enviada/aprovada fica bloqueada com o motivo.
              const origem = SITUACAO_DE_ORIGEM[acao];
              const daOrigem = origem ? marcados.filter((m: any) => situacaoDe(m) === origem) : marcados;
              if (origem && !daOrigem.length) return null;
              const aptos = marcados.filter((m: any) => !bloqueioDaAcao(m, acao, decisoesAprovacao));
              const bloqueios = daOrigem.map((m: any) => ({ m, b: bloqueioDaAcao(m, acao, decisoesAprovacao) })).filter(x => x.b);
              const motivoBloqueio = origem && bloqueios.length
                ? `Bloqueado: ${bloqueios.slice(0, 3).map(x => `${x.m?.item ?? x.m.id}: ${x.b}`).join(' · ')}${bloqueios.length > 3 ? ' …' : ''}` : undefined;
              return <span key={acao} className="inline-flex items-center gap-1">
                <button type="button" data-acao-situacao={acao} disabled={!aptos.length}
                  onClick={() => void aplicarAcao(acao)}
                  className="text-sm px-3 py-1.5 rounded-lg border hover:bg-muted disabled:opacity-50"
                  title={acao === 'selecionada' ? 'Só lançamentos Válida' : motivoBloqueio}>{ROTULO_ACAO[acao]}{aptos.length && aptos.length !== marcados.length ? ` (${aptos.length})` : ''}</button>
                {!aptos.length && motivoBloqueio && <span className="text-xs text-red-700 dark:text-red-300" data-bloqueio-acao={acao}>{motivoBloqueio}</span>}
              </span>;
            })}
            {podePagar(perfil) && <>
              <button type="button" onClick={() => void abrirPagar(marcados.filter((m: any) => podeIrParaPagar(m)).map((m: any) => String(m.id)))} disabled={!marcados.some((m: any) => podeIrParaPagar(m))}
                className="text-sm px-3 py-1.5 rounded-lg border border-blue-300 text-blue-700 hover:bg-blue-50 disabled:opacity-50" title="Pagar (envia ao banco): só lançamentos Válida ou Selecionada, ainda não enviados">Pagar selecionados</button>
              <button type="button" onClick={() => setPagamento({ ids: marcados.map((m: any) => String(m.id)) })} className="text-sm px-3 py-1.5 rounded-lg border hover:bg-muted" title="Grava a data de pagamento e envia para a Aprovação de pagamentos">Marcar como pago</button>
            </>}
            {comPagamento.length > 0 && <button type="button" onClick={() => void desfazerPagamentos()} className="text-sm px-3 py-1.5 rounded-lg border border-amber-300 text-amber-800 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-500/10"
              title="Limpa a data de pagamento e retira da Aprovação de pagamentos (não vale para aprovados ou conciliados)">Desfazer pagamento ({comPagamento.length})</button>}
            {/* Retirar da Aprovação de pagamentos ("Enviado"): os enviados ainda não pagos, como o "retirar" da linha fazia. */}
            {podePagar(perfil) && <button type="button" onClick={() => { void marcarEnviado(retiraveis.map((m: any) => String(m.id)), false); }} disabled={!retiraveis.length}
              className="text-sm px-3 py-1.5 rounded-lg border hover:bg-muted disabled:opacity-50" title="Retirar da Aprovação de pagamentos os selecionados enviados e ainda não pagos">
              Retirar do envio{retiraveis.length ? ` (${retiraveis.length})` : ''}
            </button>}
            {podeResumo && <DescricaoResumoEmLote selecionados={marcados} nomes={nomesResumo} onAplicar={(id, d) => gravarDepois(id, { descricaoResumoFechamento: d } as any)} />}
            {/* Tipo de despesa em lote: só o tipo (e quem/quando). Vale para pagos e conciliados; cancelados e recusados saem. */}
            <button type="button" onClick={() => void marcarTipoLote('fixa')} className="text-sm px-3 py-1.5 rounded-lg border hover:bg-muted" data-acao-tipo="fixa">Marcar fixa</button>
            <button type="button" onClick={() => void marcarTipoLote('variavel')} className="text-sm px-3 py-1.5 rounded-lg border hover:bg-muted" data-acao-tipo="variavel">Marcar variável</button>
            <button type="button" onClick={() => setSelecionados(new Set())} className="text-sm px-3 py-1.5 rounded-lg hover:bg-muted">Limpar seleção</button>
          </div>
        )}
        <ExcluirSelecionados lancamentos={marcados as any} completar={completarLista} isAdmin={isAdmin} aberto={excluirLote} onAbertoChange={setExcluirLote} onConcluir={() => setSelecionados(new Set())} />
        {pagarItens && <PagarDialog itens={pagarItens as any} bancos={bancos as any} onCancelar={() => setPagarItens(null)} onConfirmar={confirmarPagar} />}
        <DataPagamentoDialog aberto={!!pagamento} onAbertoChange={a => { if (!a) setPagamento(null); }} quantidade={pagamento?.ids.length ?? 0}
          dataInicial={pagamento?.dataInicial} onConfirmar={confirmarPagamento} onRemover={pagamento?.dataInicial ? removerPagamento : undefined} />
        {colunas.rolagem && <p className="px-3 py-1.5 text-[11px] text-muted-foreground border-b" data-rolagem>Role a tabela para o lado para ver todas as colunas escolhidas (Vencimento, Descrição e Ações ficam fixas).</p>}
        {colunas.estreita && <p className="px-3 py-1.5 text-[11px] text-muted-foreground border-b">Tela estreita: as demais informações ficam no detalhe (clique na descrição).</p>}
        {/* Largura fixa por coluna (table-layout: fixed); a Descrição ocupa o resto. Colunas escolhidas que não cabem:
            rolagem horizontal só dentro deste quadro, com Seleção/Vencimento/Descrição fixas à esquerda e Ações à direita. */}
        <div className="overflow-auto max-h-[70vh] max-w-full" data-tabela="contas-pagar">
          <table className="w-full text-sm table-fixed" style={{ minWidth: colunas.larguraMinima }} aria-label="Contas a pagar">
            <colgroup>{colunasVisiveis.map(c => <col key={c.id} data-col={c.id} style={c.flexivel ? undefined : { width: c.largura }} />)}</colgroup>
            <thead className="bg-muted sticky top-0 z-10">
              <tr className="text-muted-foreground">
                {colunasVisiveis.map(c => (
                  <th key={c.id} data-coluna={c.id} style={fixaEsq(c.id)}
                    className={`py-2.5 px-2 font-medium text-xs ${c.id === 'valor' ? 'text-right' : ['status', 'marcar', 'selecao', 'acoes'].includes(c.id) ? 'text-center' : 'text-left'} ${c.id === 'acoes' ? 'sticky right-0 bg-muted shadow-[-4px_0_6px_-4px_rgba(0,0,0,0.15)]' : ''} ${classeFixaEsq(c.id, 'bg-muted z-20')}`}>
                    {c.id === 'selecao'
                      ? <input type="checkbox" aria-label="Selecionar todos os visíveis" checked={todosMarcados} ref={el => { if (el) el.indeterminate = marcadosDaPagina.length > 0 && !todosMarcados; }} onChange={alternarTodos} />
                      : ORDENAVEIS[c.id]
                        ? <button type="button" onClick={() => { const coluna = ORDENAVEIS[c.id]; if (coluna) setOrdem(o => proximaOrdem(o, coluna)); }} aria-label={`Ordenar por ${c.rotulo}`}
                            aria-sort={ordem?.coluna === ORDENAVEIS[c.id] ? (ordem?.direcao === 'asc' ? 'ascending' : 'descending') : 'none'}
                            className={`inline-flex items-center gap-1 hover:text-foreground ${c.id === 'valor' ? 'flex-row-reverse' : ''} ${ordem?.coluna === ORDENAVEIS[c.id] ? 'text-foreground font-semibold' : ''}`}>
                            {c.rotulo}{ordem?.coluna === ORDENAVEIS[c.id] ? (ordem?.direcao === 'asc' ? <ArrowUp className="w-3 h-3" data-seta="asc" /> : <ArrowDown className="w-3 h-3" data-seta="desc" />) : <ArrowUpDown className="w-3 h-3 opacity-40" />}
                          </button>
                        : c.rotulo}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visiveis.map((m: any, i: number) => {
                const pago = executada(m);
                const vencido = !pago && (m?.dataVencimento ?? '') < hoje;
                const editando = false;
                // Texto longo: truncado, com o texto completo no tooltip (e no detalhe).
                const curto = (t: unknown) => { const v = String(t ?? '').trim() || '-'; return <span className="block truncate" title={v}>{v}</span>; };
                const cel: Record<string, [React.ReactNode, string?]> = {
                  selecao: [<input type="checkbox" checked={selecionados.has(String(m.id))} onChange={() => alternar(String(m.id))} aria-label={`Selecionar ${m?.item ?? m.id}`} />, 'text-center'],
                  vencimento: [editando && ehLancamentoManual(m)
                    ? <input type="date" value={editForm.dataVencimento || ''} aria-label="Vencimento" className="w-full text-xs border border-border rounded px-1 py-1"
                        onChange={e => { const v = e.target.value; setEditForm((f: any) => { const c = competenciaAoMudarVencimento({ competencia: f.competencia, manual: !!f.competenciaManual }, v); return { ...f, dataVencimento: v, competencia: c.competencia, competenciaManual: c.manual }; }); }} />
                    : formatDate(m?.dataVencimento), `font-mono whitespace-nowrap ${vencido ? 'text-red-700 font-medium' : ''}`],
                  descricao: [editando
                    ? <>
                        <input type="text" value={editForm.item || ''} onChange={e => setEditForm({ ...editForm, item: e.target.value })} className="w-full text-xs border border-border rounded px-2 py-1" aria-label="Descrição" />
                        {/* Sentido contrário: aviso sempre visível (a coluna Classificação pode estar oculta em telas estreitas). */}
                        <AvisoSentido m={m} campos={editForm} />
                      </>
                    : <>
                        <button type="button" onClick={() => setDetalhe(m)} title={String(m?.item ?? '')} data-descricao
                          className="w-full text-left line-clamp-2 break-words [overflow-wrap:anywhere] hover:underline decoration-dotted">{m?.item || '-'}</button>
                        <IdLancamento id={String(m?.id ?? '')} />
                      </>, 'text-sm'],
                  classificacao: [editando
                    ? <SelectCadastro rotulo="Classificação" value={editForm.classificacao} onChange={trocarClassificacao} opcoes={classificacoesEdicao.map(c => ({ value: c, label: c }))} />
                    : curto(m?.classificacao)],
                  plano: [editando
                    ? <SelectCadastro rotulo="Plano de contas" value={editForm.planoContas} onChange={v => setEditForm({ ...editForm, planoContas: v })} opcoes={planosDaClassificacao(planosEdicao, editForm.classificacao).map(p => ({ value: p.nome, label: `${p.codigo ?? ''} - ${p.nome}` }))} />
                    : <>{curto(m?.planoContas)}{m?.sisgp?.planoConferir && <span className="ml-1 px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-700 text-[10px] whitespace-nowrap" data-plano-conferir>Plano a conferir</span>}</>],
                  forma: [editando
                    ? <input type="text" value={editForm.formaPagamento || ''} onChange={e => setEditForm({ ...editForm, formaPagamento: e.target.value })} className="w-full text-xs border border-border rounded px-2 py-1" aria-label="Forma de pagamento" />
                    : curto(m?.formaPagamento)],
                  banco: [editando
                    ? <SelectCadastro rotulo="Banco" value={editForm.banco} onChange={v => setEditForm({ ...editForm, banco: v })} opcoes={opcoesBancos(bancos, editForm.empresa)} />
                    : curto(m?.banco)],
                  competencia: [editando
                    ? <CampoCompetencia className="w-full text-xs border border-border rounded px-1 py-1" value={editForm.competencia || ''} vencimento={editForm.dataVencimento}
                        manual={!!editForm.competenciaManual} onChange={v => setEditForm({ ...editForm, competencia: v, competenciaManual: true })}
                        onUsarVencimento={() => setEditForm({ ...editForm, competencia: String(editForm.dataVencimento ?? '').slice(0, 7), competenciaManual: false })} />
                    : formatCompetencia(competenciaDe(m)), 'whitespace-nowrap'],
                  filial: [editando
                    ? <SelectCadastro rotulo="Filial" chave={chaveFilial} value={editForm.filial} onChange={v => setEditForm({ ...editForm, filial: v })} opcoes={filiaisDaEmpresa(bancos, editForm.empresa).map(f => ({ value: f, label: f }))} />
                    : curto(m?.filial)],
                  valor: [editando
                    ? <CampoReais value={editForm.valor ?? ''} onChange={valor => setEditForm({ ...editForm, valor })} className="w-full min-w-[90px] text-xs text-right border border-border rounded px-2 py-1 font-mono" aria-label="Valor" />
                    : <>
                        <span data-valor>{formatCurrency(m?.valor)}</span>
                        {m?.sisgp?.valorEstimado && <span className="block ml-auto mt-0.5 px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-700 text-[10px] whitespace-nowrap font-sans" data-valor-estimado>Valor estimado — conferir</span>}
                        {m?.sisgp?.valorAdefinir && <span className="block ml-auto mt-0.5 px-1.5 py-0.5 rounded-full bg-red-50 text-red-700 text-[10px] whitespace-nowrap font-sans" data-valor-a-definir>valor a definir</span>}
                      </>, 'text-right font-mono tabular-nums text-red-700 whitespace-nowrap text-sm'],
                  dataPagamento: [m?.origem === 'extrato'
                    ? formatDate(m?.dataPagamento)
                    : <button type="button" onClick={() => setPagamento({ ids: [String(m.id)], dataInicial: m?.dataPagamento || undefined })} className="hover:underline text-left" title="Alterar data de pagamento" aria-label={`Data de pagamento de ${m?.item ?? m.id}`}>{m?.dataPagamento ? formatDate(m.dataPagamento) : <span className="text-muted-foreground">Informar</span>}</button>, 'font-mono whitespace-nowrap'],
                  // Situação de pagamento (situacaoExecucao). Marcar, Pagar e Enviado/Retirar ficam na barra da seleção.
                  marcar: [<SituacaoPagamentoSelo m={m} />, 'text-center'],
                  status: [<StatusLancamento m={m} eventos={decisoesAprovacao} hoje={hoje} />, 'text-center'],
                  resumo: [entraResumoFechamento(m) ? <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300" data-resumo-fechamento>Sim</span> : <span className="text-muted-foreground">—</span>, 'text-center'],
                  origem: [<span className="block text-xs line-clamp-2 break-words" data-origem-aprovacao title={origemNaTela(m)}>{origemNaTela(m)}</span>],
                  tipo: [<SeloTipoDespesa m={m} />, 'text-center'],
                };
                return (
                  <LimiteErroLinha key={`${m?.id ?? i}-${editando ? 'e' : 'v'}`} fallback={erro => <LinhaComErro id={String(m?.id ?? i)} colunas={colunas.visiveis.size} erro={erro} onFechar={cancelarEdicao} />}>
                  <Desenhar>{() => (
                  <tr className={`border-t border-border/50 hover:bg-muted/30 group ${selecionados.has(String(m.id)) ? 'bg-primary/5' : ''}`} title={textoQuemLancou((m as any).sisgp?.extras)}>
                    {colunasVisiveis.map(c => c.id === 'acoes'
                      // Ações: sempre visíveis, fixadas à direita
                      ? <td key="acoes" className="py-2 px-1 align-top sticky right-0 bg-card group-hover:bg-muted/30 shadow-[-4px_0_6px_-4px_rgba(0,0,0,0.15)]" data-acoes>
                          <div className="flex items-center justify-center gap-0.5">
                            {editando ? <>
                              <button onClick={() => salvarEdicao(m.id)} className="p-1 hover:bg-green-50 rounded text-green-700" title="Salvar" aria-label="Salvar"><Save className="w-4 h-4" /></button>
                              <button onClick={cancelarEdicao} className="p-1 hover:bg-red-50 rounded text-red-700" title="Cancelar" aria-label="Cancelar"><X className="w-4 h-4" /></button>
                              <ExcluirLancamento lancamento={m} completar={completarLista} isAdmin={isAdmin} />
                            </> : <>
                              <button onClick={() => void iniciarEdicao(m)} className="p-1 hover:bg-blue-50 rounded text-blue-700" title="Editar" aria-label="Editar"><Edit2 className="w-4 h-4" /></button>
                              <ExcluirLancamento lancamento={m} completar={completarLista} isAdmin={isAdmin} />
                              <HistoricoLancamento id={String(m.id)} titulo={m.item} lote={m.lote} lancamento={m} carregarCompleto={carregarCompleto} />
                              {(m.status === 'conciliado' || m.conciliadoCom) && (
                                <button type="button" onClick={() => setVerConciliacaoId(String(m.id))} className="px-2 py-1 rounded border text-xs hover:bg-muted">Ver conciliação</button>
                              )}
                              {verConciliacaoId === String(m.id) && (
                                <PainelVerConciliacao aberto lancamentoId={String(m.id)} isAdmin={isAdmin} onFechar={() => setVerConciliacaoId(null)} onDesfeito={() => setVerConciliacaoId(null)} />
                              )}
                              {isAdmin && temConciliacaoParaDesfazer(m as any) && <DesfazerConciliacao id={String(m.id)} isAdmin={isAdmin} />}
                            </>}
                          </div>
                        </td>
                      : <td key={c.id} data-celula={c.id} style={fixaEsq(c.id)} className={`py-2 px-2 text-xs align-top overflow-hidden ${cel[c.id]?.[1] ?? ''} ${classeFixaEsq(c.id, 'bg-card group-hover:bg-muted/30 z-[1]')}`}>{cel[c.id]?.[0]}</td>)}
                  </tr>
                  )}</Desenhar>
                  </LimiteErroLinha>
                );
              })}
              {despesas.length === 0 && (
                <tr>
                  <td colSpan={colunas.visiveis.size} className="py-8 text-center text-muted-foreground">
                    {carregandoPeriodo ? 'Carregando…' : erroPeriodo ? 'Não foi possível carregar os lançamentos (veja o aviso acima).' : 'Nenhuma despesa encontrada com os filtros selecionados.'}
                  </td>
                </tr>
              )}
            </tbody>
            {despesas.length > 0 && (
              <tfoot className="bg-muted sticky bottom-0 font-semibold">
                <tr>{colunasVisiveis.map(c => (
                  <td key={c.id} style={fixaEsq(c.id)} className={`py-2 px-2 text-xs ${c.id === 'valor' ? 'text-right font-mono whitespace-nowrap' : ''} ${classeFixaEsq(c.id, 'bg-muted')}`} data-total={c.id === 'valor' || undefined}>
                    {c.id === 'valor' ? formatCurrency(totalExibido(despesasNosTotais)) : c.id === 'descricao' ? `Total dos ${despesasNosTotais.length} lançamentos filtrados${despesasNosTotais.length !== despesas.length ? ' (sem canceladas)' : ''}` : ''}
                  </td>
                ))}</tr>
              </tfoot>
            )}
          </table>
        </div>
        <DetalheLancamento m={detalhe} onFechar={() => setDetalhe(null)} eventos={decisoesAprovacao} hoje={hoje} />
        <Paginacao {...pag} onPagina={setPagina} />
      </div>
    </div>
  );
}

/** Selo do tipo de despesa: azul Fixa, âmbar Variável, "—" quando Não definido. */
function SeloTipoDespesa({ m }: { m: any }) {
  const t = tipoDeDespesa(m);
  if (!t) return <span className="text-muted-foreground" data-tipo-despesa="">—</span>;
  const cor = t === 'fixa' ? 'bg-blue-50 text-blue-800 dark:bg-blue-500/10 dark:text-blue-300' : 'bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300';
  return <span className={`text-[10px] px-1.5 py-0.5 rounded-full whitespace-nowrap ${cor}`} data-tipo-despesa={t} title={`Tipo de despesa: ${ROTULO_TIPO_DESPESA[t]}`}>{ROTULO_TIPO_DESPESA[t]}</span>;
}

/** Colunas de Contas a Pagar: largura fixa (px), prioridade e quais não podem ser ocultadas. A Descrição é flexível
 *  (ocupa o resto; a largura é o mínimo). Valor cabe "R$ 999.999,99" em uma linha; datas cabem "dd/mm/aaaa". */
const ORDENAVEIS: Partial<Record<string, ColunaOrdem>> = { valor: 'valor', vencimento: 'vencimento', dataPagamento: 'dataPagamento', descricao: 'item', classificacao: 'classificacao', plano: 'planoContas', forma: 'formaPagamento', banco: 'banco', competencia: 'competencia', filial: 'filial', status: 'status', marcar: 'situacaoPagamento', origem: 'origemAprovacao' };

export const COLUNAS_PAGAR: Coluna[] = [
  { id: 'selecao', rotulo: 'Selecionar', largura: 36, prioridade: 0, fixa: true, fixarEsquerda: true },
  { id: 'vencimento', rotulo: 'Vencimento', largura: 92, prioridade: 0, fixa: true, essencial: true, fixarEsquerda: true },
  { id: 'descricao', rotulo: 'Descrição', largura: 200, prioridade: 0, fixa: true, flexivel: true, essencial: true, fixarEsquerda: true },
  { id: 'classificacao', rotulo: 'Classificação', largura: 130, prioridade: 1 },
  { id: 'plano', rotulo: 'Plano', largura: 140, prioridade: 1 },
  { id: 'forma', rotulo: 'Forma de pagamento', largura: 100, prioridade: 3 },
  { id: 'banco', rotulo: 'Banco', largura: 140, prioridade: 1 },
  { id: 'competencia', rotulo: 'Competência', largura: 84, prioridade: 3 },
  { id: 'filial', rotulo: 'Filial', largura: 130, prioridade: 3 },
  { id: 'valor', rotulo: 'Valor', largura: 132, prioridade: 0, fixa: true, essencial: true },
  { id: 'dataPagamento', rotulo: 'Data de pagamento', largura: 96, prioridade: 2 },
  { id: 'marcar', rotulo: 'Pagamento', largura: 92, prioridade: 2 },
  { id: 'status', rotulo: 'Status', largura: 116, prioridade: 0, fixa: true, essencial: true },
  // Oculta por padrão (a Filial continua no padrão, mesmo em 1920px); o seletor de Colunas mostra. Quando exibida, fica
  // logo antes de Ações.
  // "Entra no resumo do fechamento?" (Sim/—): oculta por padrão; o seletor de Colunas mostra. O filtro fica sempre nos filtros.
  { id: 'resumo', rotulo: 'Resumo do fechamento', largura: 96, prioridade: 3, ocultaPorPadrao: true },
  // Tipo de despesa (Fixa | Variável | Não definido): oculta por padrão; o seletor de Colunas mostra.
  { id: 'tipo', rotulo: 'Tipo', largura: 96, prioridade: 3, ocultaPorPadrao: true },
  { id: 'origem', rotulo: 'Origem da aprovação', largura: 150, prioridade: 3, ocultaPorPadrao: true },
  { id: 'acoes', rotulo: 'Ações', largura: 104, prioridade: 0, fixa: true, essencial: true },
];

/** ID do lançamento (o mesmo do campo id da tabela movimentos), discreto, com botão de copiar. */
function IdLancamento({ id }: { id: string }) {
  if (!id) return null;
  const copiar = async () => {
    try { await navigator.clipboard.writeText(id); toast.success('ID copiado'); }
    catch { toast.error('Não foi possível copiar o ID.'); }
  };
  return (
    <span className="mt-0.5 flex items-center gap-1 text-[10px] text-muted-foreground font-mono min-w-0" data-id-lancamento>
      <span className="truncate" title={`ID do lançamento (movimentos.id): ${id}`}>ID {id}</span>
      <button type="button" onClick={copiar} className="p-0.5 rounded hover:bg-muted shrink-0" aria-label={`Copiar ID ${id}`} title="Copiar ID"><Copy className="w-3 h-3" /></button>
    </span>
  );
}

/** Card do topo: o valor nunca é cortado — a fonte se ajusta à largura e, se ainda faltar espaço, quebra entre
 *  "R$" e o número (nunca no meio do número). */
const COR_PAGAMENTO: Record<string, string> = {
  'Todos': 'bg-muted-foreground', 'Em aberto': 'bg-amber-500', 'Vencidos': 'bg-red-600', 'A vencer': 'bg-blue-600',
  'Pagos não conciliados': 'bg-sky-500', 'Conciliado': 'bg-green-600',
};
function rotuloCartaoPagamento(opcao: string): string { return opcao.startsWith('Baixada no IXC') ? 'Baixada no IXC' : opcao; }

// Mesmos critérios de Classificação/Plano, Plano a conferir, Valor estimado e Competência usados na lista.
function passaOutrosFiltros(m: any, f: { classificacoesSel: string[]; planosSel: string[]; soPlanoAConferir: boolean; soValorEstimado: boolean; competenciaFiltro: string }): boolean {
  return passaClassificacaoEPlano(m, f.classificacoesSel, f.planosSel) && (!f.soPlanoAConferir || !!m?.sisgp?.planoConferir) && (!f.soValorEstimado || !!m?.sisgp?.valorEstimado || !!m?.sisgp?.valorAdefinir) && (f.competenciaFiltro === 'todas' || competenciaDe(m) === f.competenciaFiltro);
}

// Abas do Pagamento: setas trocam de cartão (e aplicam o filtro, como o clique).
function navegarAbas(e: React.KeyboardEvent<HTMLDivElement>) {
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
  const abas = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const i = abas.indexOf(document.activeElement as HTMLButtonElement);
  if (i < 0) return;
  const proxima = abas[(i + (e.key === 'ArrowRight' ? 1 : -1) + abas.length) % abas.length]!;
  proxima.focus();
  proxima.click();
}

// Botão que abre um painel ancorado nele (fecha com Esc e clique fora). O painel fica no DOM e só se mostra sem hidden.
function Disclosure({ nome, rotulo, alinhar = 'esquerda', painelClassName = '', children }: {
  nome: string; rotulo: ReactNode; alinhar?: 'esquerda' | 'direita'; painelClassName?: string; children: (fechar: () => void) => ReactNode;
}) {
  const [aberto, setAberto] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const gatilho = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setAberto(false); };
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') { setAberto(false); gatilho.current?.focus(); } };
    document.addEventListener('mousedown', fora);
    document.addEventListener('keydown', tecla);
    return () => { document.removeEventListener('mousedown', fora); document.removeEventListener('keydown', tecla); };
  }, [aberto]);
  const fechar = () => setAberto(false);
  return (
    <div className="relative" ref={ref}>
      <button type="button" ref={gatilho} aria-expanded={aberto} aria-haspopup="dialog" onClick={() => setAberto(a => !a)}
        className="inline-flex items-center gap-2 min-h-10 px-3 py-2 rounded-lg border bg-card text-sm hover:bg-muted transition-transform duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
        {rotulo}
        <ChevronDown className="w-4 h-4 opacity-60" aria-hidden="true" />
      </button>
      <div role="dialog" aria-label={`Opções: ${nome}`} hidden={!aberto}
        className={`cf-painel absolute top-full mt-1 z-30 rounded-xl border bg-card shadow-lg p-4 ${alinhar === 'direita' ? 'right-0 origin-top-right' : 'left-0 origin-top-left'} ${painelClassName}`}>
        {children(fechar)}
      </div>
    </div>
  );
}

// "?" da tela: explicações longas ficam aqui, fora da leitura principal.
function AjudaTela() {
  return (
    <span className="relative inline-flex group">
      <button type="button" aria-label="Ajuda desta tela" aria-describedby="ajuda-contas-pagar"
        className="w-10 h-10 -m-2 rounded-full flex items-center justify-center text-sm font-semibold text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">?</button>
      <span role="tooltip" id="ajuda-contas-pagar" className="absolute left-0 top-full mt-1 z-30 hidden w-[min(90vw,360px)] rounded-lg border bg-popover p-3 text-xs font-normal text-popover-foreground shadow-md group-hover:block group-focus-within:block">
        Operações originadas do extrato ou com data de pagamento não entram como vencidas. “Pagar” envia ao banco para a Aprovação de pagamentos (não confirma o pagamento); no caixa Dinheiro, entra pago e conciliado na data informada.
      </span>
    </span>
  );
}

const COR_STATUS: Record<StatusPrincipal, string> = {
  a_vencer: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  vencido: 'bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300',
  enviado: 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300',
  aprovado: 'bg-green-50 text-green-700 dark:bg-green-500/15 dark:text-green-300',
  recusado: 'bg-red-100 text-red-800 dark:bg-red-500/25 dark:text-red-200',
  conciliado: 'bg-green-700 text-white dark:bg-green-600',
  pago: 'bg-sky-50 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300',
  extrato_pendente: 'bg-orange-50 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300',
  cancelado: 'bg-muted text-muted-foreground line-through',
  rejeitado: 'bg-zinc-200 text-zinc-700 line-through dark:bg-zinc-500/25 dark:text-zinc-300',
};
/** Status único do lançamento (coluna Status). Recusado mostra o motivo no tooltip. */
const COR_COLUNA_PAGAMENTO: Record<string, string> = {
  conciliado: 'bg-green-50 text-green-700 dark:bg-green-500/15 dark:text-green-300',
  pago: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
  baixada_ixc: 'bg-sky-50 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300',
  extrato_pendente: 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
  pendente: 'bg-muted text-muted-foreground',
  valida: 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300',
  selecionada: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300',
  em_aberto: 'bg-orange-50 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300',
  cancelada: 'bg-muted text-muted-foreground line-through',
};
/** Coluna "Pagamento": pago (data/conciliado/extrato) mostra a execução; senão, a situação (Pendente, Válida,
 *  Selecionada, Em aberto com o motivo no tooltip, Cancelada). */
export function SituacaoPagamentoSelo({ m }: { m: any }) {
  const c = colunaPagamento(m);
  return <span data-situacao-pagamento={c.chave} title={c.motivo ? `Motivo: ${c.motivo}` : undefined} className={`text-[11px] leading-tight px-2 py-0.5 rounded-xl inline-flex items-center justify-center text-center max-w-full line-clamp-2 ${COR_COLUNA_PAGAMENTO[c.chave] ?? ''}`}>{c.rotulo}</span>;
}

export function StatusLancamento({ m, eventos, hoje }: { m: any; eventos: EventoAprovacao[]; hoje: string }) {
  const { status, titulo } = statusPrincipal(m, eventos, hoje);
  const icone = status === 'conciliado' || status === 'pago' ? <CheckCircle className="w-3 h-3" /> : status === 'enviado' ? <Send className="w-3 h-3" /> : status === 'aprovado' ? <ThumbsUp className="w-3 h-3" /> : status === 'recusado' ? <Ban className="w-3 h-3" /> : status === 'a_vencer' ? <Clock className="w-3 h-3" /> : null;
  // Cabe na coluna em até 2 linhas (ex.: "Enviado ao / banco"), sem cortar.
  return <span title={titulo} data-status={status} className={`text-[11px] leading-tight px-2 py-0.5 rounded-xl inline-flex items-center justify-center gap-1 text-center max-w-full line-clamp-2 ${COR_STATUS[status]}`}>{icone && <span className="shrink-0">{icone}</span>}<span>{ROTULO_STATUS_PRINCIPAL[status]}</span></span>;
}

/** Detalhe do lançamento: todos os campos, com os textos completos (descrição, dados para pagamento, código de
 *  barras, Pix, plano). Abre ao clicar na descrição; é onde ficam as colunas que não cabem na tela. */
function DetalheLancamento({ m, onFechar, eventos, hoje }: { m: any | null; onFechar: () => void; eventos: EventoAprovacao[]; hoje: string }) {
  const d = m ? dadosParaPagamento(m.item) : null;
  const linha = (rotulo: string, valor: React.ReactNode, attr?: string) => (
    <div className="grid grid-cols-[150px_1fr] gap-2 py-1 border-b border-border/50 text-sm" data-campo={attr}>
      <dt className="text-muted-foreground">{rotulo}</dt><dd className="break-words [overflow-wrap:anywhere] whitespace-pre-wrap">{valor || '—'}</dd>
    </div>
  );
  return (
    <Dialog open={!!m} onOpenChange={o => { if (!o) onFechar(); }}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Detalhes do lançamento</DialogTitle></DialogHeader>
        {m && <dl aria-label="Detalhes do lançamento">
          {linha('Descrição', m.item, 'descricao')}
          {linha('Valor', <span className="font-mono">{formatCurrency(m.valor)}</span>)}
          {linha('Vencimento', formatDate(m.dataVencimento))}
          {linha('Data de pagamento', m.dataPagamento ? formatDate(m.dataPagamento) : '')}
          {linha('Status', <StatusLancamento m={m} eventos={eventos} hoje={hoje} />)}
          {linha('Empresa', m.empresaNome)}
          {linha('Filial', m.filial)}
          {linha('Banco', m.banco)}
          {linha('Classificação', m.classificacao)}
          {linha('Plano', m.planoContas, 'plano')}
          {linha('Forma de pagamento', m.formaPagamento)}
          {linha('Competência', formatCompetencia(competenciaDe(m)))}
          {linha('Favorecido', d?.favorecido)}
          {linha('Código de barras', d?.codigoBarras ? <span className="font-mono">{d.codigoBarras}</span> : '', 'codigo-barras')}
          {linha('Pix', d?.pix ? <span className="font-mono">{d.pix}</span> : '', 'pix')}
          {linha('ID', <span className="font-mono text-xs">{m.id}</span>)}
        </dl>}
      </DialogContent>
    </Dialog>
  );
}
