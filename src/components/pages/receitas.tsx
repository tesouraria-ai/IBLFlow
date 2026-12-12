'use client';
import { CabecalhoTela } from '@/components/ui/cabecalho-tela';
import { SelectBusca } from '@/components/select-busca';
import { IndicadorCarregamento } from '@/components/indicador-carregamento';
import { ehVinculoDeExtrato } from '@/lib/conciliacao-extrato';
import { valorLancamento } from '@/lib/utils';
import { foraDosTotais, lancamentoCancelado, lancamentoRejeitado } from '@/lib/aprovacoes';
import { RejeitarDialog } from '@/components/rejeitar-dialog';
import { alteracoesDaRejeicao, desfazerRejeicao, podeRejeitarEmLote, rejeitarEmBlocos, separarParaRejeicao } from '@/lib/rejeicao';
import { useStore } from '@/lib/store';
import { HistoricoLancamento } from '@/components/historico-lancamento';
import { DesfazerConciliacao } from '@/components/desfazer-conciliacao';
import { temConciliacaoParaDesfazer } from '@/lib/conciliacao-regras';
import { useMovimentosDoPeriodo } from '@/hooks/use-periodo';
import { formatCurrency, formatDate, formatNumber, plural, movimentoPertenceEmpresa, competenciaDe, formatCompetencia, sentidoNaEdicao } from '@/lib/utils';
import { NovoLancamentoDialog } from './novo-lancamento-dialog';
import { ArrowDown, ArrowUp, ArrowUpDown, Ban, Banknote, DollarSign, Filter, Plus, CheckCircle, Clock, Edit2, RotateCcw, Save, Undo2, X, Download } from 'lucide-react';
import { ReceberDialog, type ResultadoReceber } from '@/components/receber-dialog';
import { alteracoesDeRecebimento, desfazerRecebimento, podeReceber, recebidaManual } from '@/lib/recebimento';
import { gravarPagamentoDoLote } from '@/lib/pagamento';
import { nomeParaRegistro, origemDaAprovacao, carregarEventos, type EventoAprovacao } from '@/lib/aprovacoes';
import { montarAbasExportacao, nomeArquivoExportacao, MIME_XLSX } from '@/lib/exportacao-lancamentos';
import { gerarXlsxFormatadoAbas } from '@/lib/xlsx-writer';
import { supabase } from '@/integrations/supabase/client';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { chaveFilial, CLASSIFICACOES_RECEITA, classificacoesDespesa, empresaDaEdicao, filiaisDaEmpresa, opcoesBancos, planosDaClassificacao } from '@/lib/opcoes-edicao';
import { Paginacao } from '@/components/paginacao';
import { paginar, usePaginaComFiltros } from '@/lib/paginacao';
import { AvisoSentido, Desenhar, LimiteErroLinha, LinhaComErro, SelectCadastro } from '@/components/edicao-lancamento';
import { socioParaGravar } from '@/lib/ficha-credito';
import { acompanharFichaSocio, tocaFichaSocio } from '@/lib/ficha-credito-cliente';
import { toast } from 'sonner';
import { useIsAdmin, useUserEmail } from '@/hooks/use-is-admin';
import { SeletorColunas, useColunas } from '@/hooks/use-colunas';
import type { Coluna } from '@/lib/colunas';
import { useEdicaoProtegida } from '@/lib/tempo-real';
import { ExcluirLancamento, ExcluirSelecionados } from '@/components/excluir-lancamento';
import { ordenarLancamentos, proximaOrdem, totalExibido, type ColunaOrdem, type Ordem } from '@/lib/filtro-pagamento';
import { ResumoPorTipo } from '@/components/resumo-por-tipo';
import { useServerFn } from '@tanstack/react-start';
import { moverEmpresa } from '@/lib/correcoes-pagamentos.functions';
import { EditarLancamentoDialog } from '@/components/editar-lancamento-dialog';
import { erroPlanoNaEdicao } from '@/lib/conciliacao-extrato';
import { alteracaoDoVencimento } from '@/lib/vencimento-edicao';
import { empresaFoiAlterada } from '@/lib/mover-empresa';
import { filiaisParaFiltro, passaFilial } from '@/lib/filtros-filial';
import { useAcessoStore } from '@/hooks/use-acesso';
import { mesmaConta, contaPertenceEmpresa, contasDasTelas, ordenarContasBancarias } from '@/lib/utils';
import { formatoCarga } from '@/components/valor-carga';
import { conferirFilialDaEdicao } from '@/lib/cadastro-empresa-filial';
import { campoDescricaoResumo, nomesDeDescricaoResumo, campoResumoFechamento, entraResumoFechamento, erroFlagResumo, passaFiltroResumo, type FiltroResumo } from '@/lib/fechamento-resumo';
import { useTiposReceita } from '@/components/resumo-por-tipo';
import { useCanAprovar } from '@/hooks/use-can-aprovar';
import { DescricaoResumoEmLote } from '@/components/descricao-resumo-lote';
import { FiltroPeriodoMes } from '@/components/filtro-periodo-mes';
import { BarraSelecao } from '@/components/ui/barra-selecao';
import { Disclosure } from '@/components/ui/disclosure';
import { ehMesInteiro, noPeriodo, periodoDoMes, textoPeriodo, type PeriodoMes } from '@/lib/periodo-mes';
import { diaDaReceita } from '@/lib/tipos-receita';
import { rotuloEstornoSisgp } from '@/lib/receitas-sisgp-sync';
import { StatusPonto } from '@/components/ui/status-ponto';

/** Recebida: do extrato, com data de recebimento ou conciliada. Rejeitada nunca é recebida (a data fica só no histórico). */
function receitaExecutada(m: any): boolean { return !lancamentoRejeitado(m) && (m?.origem === 'extrato' || Boolean(m?.dataPagamento) || m?.status === 'conciliado'); }
/** Cancelada (situação "cancelada", inclusive as canceladas pelo SISGP): fora dos totais, com o selo "Cancelada". */
export const receitaCancelada = (m: any): boolean => lancamentoCancelado(m);
/** Conciliada (status conciliado): sem caixa de seleção e fora das ações em lote. */
export const receitaConciliada = (m: any) => m?.status === 'conciliado';
/** Colunas que ordenam ao clicar no título (mesmo padrão de Contas a Pagar). */
const ORDENAVEIS_RECEITAS: Partial<Record<string, ColunaOrdem>> = { data: 'dataLancamento', valor: 'valor', descricao: 'item', classificacao: 'classificacao', plano: 'planoContas', banco: 'banco', competencia: 'competencia', filial: 'filial', status: 'status' };

export function Receitas() {
  const { empresaSelecionada, updateMovimento, planoReceitas, planoDespesas, bancos, empresas } = useStore();
  const moverEmpresaFn = useServerFn(moverEmpresa);
  const [salvandoEdicao, setSalvandoEdicao] = useState(false);
  const versaoAcesso = useAcessoStore(s => s.versao);
  const [filialFiltro, setFilialFiltro] = useState('Todas');
  // "Entra no resumo do fechamento?": só admin e aprovador (mesmo acesso da tela Fechamento) veem a caixa, a coluna e o filtro.
  const podeResumo = useCanAprovar();
  const [resumoFiltroEscolhido, setResumoFiltro] = useState<FiltroResumo>('Todos');
  const resumoFiltro: FiltroResumo = podeResumo ? resumoFiltroEscolhido : 'Todos';
  const [contaFiltro, setContaFiltro] = useState('Todas');
  const filiaisFiltro = useMemo(() => filiaisParaFiltro(empresas, bancos, empresaSelecionada), [empresas, bancos, empresaSelecionada, versaoAcesso]);
  const contasFiltro = useMemo(() => ordenarContasBancarias(contasDasTelas(bancos.filter(b => contaPertenceEmpresa(b, empresaSelecionada)))), [bancos, empresaSelecionada, versaoAcesso]);
  useEffect(() => { if (filialFiltro !== 'Todas' && !filiaisFiltro.includes(filialFiltro)) setFilialFiltro('Todas'); if (contaFiltro !== 'Todas' && !contasFiltro.some(b => String(b.id) === contaFiltro)) setContaFiltro('Todas'); }, [filiaisFiltro, contasFiltro, filialFiltro, contaFiltro]);
  // Edição: todas as classificações (receitas e despesas); a do lado contrário ao sentido da linha é recusada ao salvar.
  const classificacoesEdicao = useMemo(() => [...CLASSIFICACOES_RECEITA, ...classificacoesDespesa(planoDespesas ?? []).filter(c => !CLASSIFICACOES_RECEITA.includes(c))], [planoDespesas]);
  const planosEdicao = useMemo(() => [...(planoReceitas ?? []), ...(planoDespesas ?? [])], [planoReceitas, planoDespesas]);
  const hoje = new Date().toISOString().slice(0, 10);
  const isAdmin = useIsAdmin();
  const colunasDef = useMemo(() => (podeResumo ? COLUNAS_RECEITAS : COLUNAS_RECEITAS.filter(c => c.id !== 'resumo')), [podeResumo]);
  const colunas = useColunas('receitas', colunasDef);
  const ver = colunas.ver;
  // Colunas paradas à esquerda na rolagem horizontal (Data e Descrição): largura fixa e deslocamento; sombra na última.
  const larguraDe = (id: string) => COLUNAS_RECEITAS.find(c => c.id === id)?.largura ?? 0;
  const ultimaFixa = colunas.fixaEsquerda('descricao') !== undefined ? 'descricao' : 'data';
  const estiloFixa = (id: string) => {
    const left = colunas.fixaEsquerda(id);
    if (left === undefined) return undefined;
    // Seleção e Data: largura fixa (o deslocamento das colunas seguintes depende dela).
    return id === 'data' || id === 'selecao' ? { left, width: larguraDe(id), minWidth: larguraDe(id), maxWidth: larguraDe(id) } : { left };
  };
  const fixa = (id: string, fundo: string) => colunas.fixaEsquerda(id) === undefined ? ''
    : `sticky ${fundo} ${id === ultimaFixa ? 'shadow-[4px_0_6px_-4px_rgba(0,0,0,0.15)]' : ''}`;
  const [statusFilter, setStatusFilter] = useState('Todos');
  const [searchTerm, setSearchTerm] = useState('');
  // Só os lançamentos do período do topo (já carregados); as datas abaixo filtram dentro desse mês.
  const mesAno = useStore(s => s.mesAno);
  // Lista completa do mês do topo (paginada no servidor, com cache): esta tela precisa de cada lançamento.
  const criterioTopo = useStore(s => (s.modoCompetencia ? 'competencia' : s.dataReferencia));
  const usuarioExportacao = useUserEmail();
  const { movimentos, carregando: carregandoPeriodo, erro: erroPeriodo } = useMovimentosDoPeriodo(criterioTopo, [mesAno]);
  const v = formatoCarga({ carregando: carregandoPeriodo, erro: erroPeriodo });
  // Período De/Até dentro do mês do topo: o mesmo nas abas Lançamentos e Resumo por tipo (fica guardado ao trocar de
  // aba; volta ao mês inteiro ao trocar o mês). Mês inteiro não recorta.
  const modoCompetencia = useStore(s => s.modoCompetencia);
  const [periodo, setPeriodo] = useState<PeriodoMes>(() => periodoDoMes(mesAno));
  useEffect(() => { setPeriodo(periodoDoMes(mesAno)); }, [mesAno]);
  const recorte = ehMesInteiro(periodo, mesAno) ? null : periodo;
  const [planoFiltro, setPlanoFiltro] = useState('Todos');
  const [showForm, setShowForm] = useState(false);
  const [editandoId, setEditandoId] = useState<string | null>(null);
  // Tempo real: o lançamento aberto em edição não é sobrescrito; se outra pessoa o alterar, aparece o aviso.
  const edicaoProtegida = useEdicaoProtegida(editandoId);
  const [editForm, setEditForm] = useState<any>({});
  // Tipos de receita (o que soma nas receitas do Fechamento) e o aviso da flag "Entra no resumo do fechamento?".
  const { tipos: tiposReceita } = useTiposReceita();
  const nomesResumo = useMemo(() => nomesDeDescricaoResumo(movimentos ?? []), [movimentos]);
  const avisoResumoEdicao = useMemo(() => {
    if (!editandoId || !editForm?.entraResumoFechamento) return null;
    const original = (movimentos ?? []).find((x: any) => String(x.id) === String(editandoId));
    const { empresa: _e, competenciaManual: _c, entraResumoFechamento: _r, valor: _v, ...campos } = editForm;
    return erroFlagResumo({ ...(original ?? {}), ...campos }, true, tiposReceita);
  }, [editandoId, editForm, movimentos, tiposReceita]);
  const [aba, setAba] = useState<'lancamentos' | 'resumo'>('lancamentos');

  const planos = useMemo(() => [...new Set((movimentos ?? []).filter((m: any) => {
    const cl = (m?.classificacao ?? '').toUpperCase();
    return cl.includes('RECEITA') || cl.includes('REPASSES ( C )');
  }).map((m: any) => m.planoContas).filter(Boolean))].sort(), [movimentos]);

  // Tudo que filtra a lista exceto o status: base dos cartões de status (cada um com o valor e a quantidade).
  const receitasSemStatus = useMemo(() => (movimentos ?? []).filter((m: any) => {
    if (!m?.dataLancamento) return false;
    if (ehVinculoDeExtrato(m)) return false; // linha do extrato já vinculada: o lançamento é o existente
    const cl = (m?.classificacao ?? '').toUpperCase();
    if (!cl.includes('RECEITA') && !cl.includes('REPASSES ( C )')) return false;
    // Mesma data da tela em cada modo: Competência = dia do pagamento (sem pagamento: vencimento); Caixa = pagamento.
    if (recorte && !noPeriodo(diaDaReceita(m, modoCompetencia ? 'competencia' : 'caixa'), recorte)) return false;
    if (!movimentoPertenceEmpresa(m, empresaSelecionada) || !passaFilial(m.filial, filialFiltro)) return false;
    if (contaFiltro !== 'Todas') { const conta = contasFiltro.find(b => String(b.id) === contaFiltro); if (!conta || !mesmaConta(m.banco, conta.nome)) return false; }
    if (planoFiltro !== 'Todos' && m?.planoContas !== planoFiltro) return false;
    if (!passaFiltroResumo(m, resumoFiltro)) return false;
    if (searchTerm && !(m?.item ?? '').toLowerCase().includes(searchTerm.toLowerCase())) return false;
    return true;
  }), [movimentos, empresaSelecionada, searchTerm, recorte, modoCompetencia, planoFiltro, filialFiltro, contaFiltro, contasFiltro, resumoFiltro, versaoAcesso]);
  const receitas = useMemo(() => receitasSemStatus.filter((m: any) => {
    // Rejeitadas: só no filtro "Rejeitadas" (fora de Todos, Recebidas, Previstas e de todos os totais).
    if ((statusFilter === 'Rejeitadas') !== lancamentoRejeitado(m)) return false;
    // Canceladas: só no filtro "Canceladas" (em Todos continuam na lista, riscadas); fora de Recebidas e Previstas.
    const cancelada = receitaCancelada(m);
    if (statusFilter === 'Canceladas' && !cancelada) return false;
    const recebido = receitaExecutada(m);
    if (statusFilter === 'Recebidas' && (!recebido || cancelada)) return false;
    if (statusFilter === 'Previstas' && (recebido || cancelada)) return false;
    return true;
  }), [receitasSemStatus, statusFilter]);
  const filtrosAtivosReceitas = (planoFiltro !== 'Todos' ? 1 : 0) + (filialFiltro !== 'Todas' ? 1 : 0) + (contaFiltro !== 'Todas' ? 1 : 0) + (podeResumo && resumoFiltro !== 'Todos' ? 1 : 0);
  // Etiquetas dos filtros ativos (× remove um; "Limpar tudo" zera os da linha e de Mais filtros; o status e o período ficam).
  const chipsReceitas: { chave: string; rotulo: string; valor: string; limpar: () => void }[] = [];
  if (searchTerm) chipsReceitas.push({ chave: 'busca', rotulo: 'Busca', valor: searchTerm, limpar: () => setSearchTerm('') });
  if (planoFiltro !== 'Todos') chipsReceitas.push({ chave: 'plano', rotulo: 'Plano', valor: planoFiltro, limpar: () => setPlanoFiltro('Todos') });
  if (filialFiltro !== 'Todas') chipsReceitas.push({ chave: 'filial', rotulo: 'Filial', valor: filialFiltro, limpar: () => setFilialFiltro('Todas') });
  if (contaFiltro !== 'Todas') chipsReceitas.push({ chave: 'conta', rotulo: 'Conta', valor: contasFiltro.find(b => String(b.id) === contaFiltro)?.nome ?? contaFiltro, limpar: () => setContaFiltro('Todas') });
  if (podeResumo && resumoFiltro !== 'Todos') chipsReceitas.push({ chave: 'resumo', rotulo: 'Resumo', valor: resumoFiltro === 'Sim' ? 'Entra no resumo' : 'Não entra', limpar: () => setResumoFiltro('Todos') });
  const limparFiltrosReceitas = () => { setSearchTerm(''); setPlanoFiltro('Todos'); setFilialFiltro('Todas'); setContaFiltro('Todas'); setResumoFiltro('Todos'); };
  // Cartões de status: quantidade e valor de cada um, respeitando os demais filtros.
  // Recebidas, Previstas e Todas seguem os totais do período (fora dos totais não entra); Canceladas e Rejeitadas somam tudo.
  const cartoesStatus = useMemo(() => {
    const r: Record<'Todos' | 'Recebidas' | 'Previstas' | 'Canceladas' | 'Rejeitadas', { qtd: number; valor: number }> = {
      Todos: { qtd: 0, valor: 0 }, Recebidas: { qtd: 0, valor: 0 }, Previstas: { qtd: 0, valor: 0 }, Canceladas: { qtd: 0, valor: 0 }, Rejeitadas: { qtd: 0, valor: 0 },
    };
    const soma = (k: keyof typeof r, m: any, somarValor: boolean) => { r[k].qtd += 1; if (somarValor) r[k].valor += valorLancamento(m); };
    for (const m of receitasSemStatus as any[]) {
      const valorEntraTotais = !foraDosTotais(m);
      if (lancamentoRejeitado(m)) { soma('Rejeitadas', m, true); continue; }
      soma('Todos', m, valorEntraTotais);
      if (receitaCancelada(m)) soma('Canceladas', m, true);
      else if (receitaExecutada(m)) soma('Recebidas', m, valorEntraTotais);
      else soma('Previstas', m, valorEntraTotais);
    }
    return r;
  }, [receitasSemStatus]);
  // Ordenação por coluna (Data e Valor): crescente → decrescente → ordem padrão; trocar a ordem mantém a página.
  const [ordem, setOrdem] = useState<Ordem>(null);
  const receitasOrdenadas = useMemo(() => ordenarLancamentos(receitas as any[], ordem, (m, c) => c === 'status' ? (lancamentoRejeitado(m) ? 'Rejeitada' : receitaCancelada(m) ? 'Cancelada' : receitaExecutada(m) ? 'Recebida' : 'Prevista') : String(m[c] ?? '')), [receitas, ordem]);
  // Paginação: 100 por página; filtro novo volta para a página 1.
  const [pagina, setPagina] = usePaginaComFiltros(JSON.stringify([mesAno, empresaSelecionada, statusFilter, searchTerm, periodo, modoCompetencia, planoFiltro, filialFiltro, contaFiltro, resumoFiltro]));
  const pag = useMemo(() => paginar(receitasOrdenadas, pagina), [receitasOrdenadas, pagina]);
  // Exportação Excel: a lista JÁ FILTRADA da tela (todas as linhas). Abas: Lançamentos (mesmas colunas do CSV do
  // Relatórios) e Filtros. Total como no rodapé da tela (recebidas + previstas: fora dos totais, cancelado e rejeitado, não entra).
  const [exportando, setExportando] = useState(false);
  const filtrosExportacao = (): [string, string][] => [
    ['Tela', 'Receitas'], ['Empresa', empresaSelecionada || 'Todas'], ['Mês', `${mesAno.slice(5, 7)}/${mesAno.slice(0, 4)}`],
    ['Critério', modoCompetencia ? 'Competência' : 'Caixa'], ['Período', recorte ? `${recorte.de} até ${recorte.ate}` : 'Mês inteiro'],
    ['Status (filtro)', statusFilter], ['Busca', searchTerm || '—'], ['Filial', filialFiltro], ['Conta', contaFiltro],
    ['Plano de contas', planoFiltro], ['Resumo do fechamento', resumoFiltro],
  ];
  const exportarExcel = async () => {
    if (exportando || receitasOrdenadas.length === 0) return;
    setExportando(true);
    try {
      let eventos: EventoAprovacao[] = [];
      try { eventos = (await carregarEventos(receitasOrdenadas.map((m: any) => String(m.id)))).eventos; }
      catch (e) { console.warn('[receitas] origem da aprovação (Excel)', e); toast.warning('Não foi possível ler as aprovações; a coluna "Origem da aprovação" sai como "Sem aprovação".'); }
      const abas = montarAbasExportacao({
        tela: 'receitas', movimentos: receitasOrdenadas, porCompetencia: modoCompetencia,
        origem: m => origemDaAprovacao(String(m.id), eventos, m), incluiNoTotal: m => !foraDosTotais(m),
        eventos: [], hoje, filtros: filtrosExportacao(), usuario: usuarioExportacao ?? "", agora: new Date(),
      });
      const bytes = gerarXlsxFormatadoAbas(abas);
      const url = URL.createObjectURL(new Blob([bytes], { type: MIME_XLSX }));
      const a = document.createElement('a'); a.href = url;
      a.download = nomeArquivoExportacao('Receitas', empresaSelecionada ?? '', mesAno, modoCompetencia ? 'Competencia' : 'Caixa');
      a.click(); URL.revokeObjectURL(url);
    } catch (e) { console.warn('[receitas] exportação Excel', e); toast.error('Não foi possível gerar o Excel.'); }
    finally { setExportando(false); }
  };
  // Seleção múltipla: caixa em todas as linhas; "Selecionar todos do filtro" pega todas as páginas. A seleção fica
  // dentro do filtro (o que sai do filtro sai da seleção). Conciliadas com vínculo podem ser selecionadas: na exclusão
  // em lote ficam de fora e aparecem listadas no aviso.
  const [selecionados, setSelecionados] = useState<Set<string>>(new Set());
  const [excluirLote, setExcluirLote] = useState(false);
  const selecionaveis = pag.itens as any[];
  const marcados = useMemo(() => (receitasOrdenadas as any[]).filter((m: any) => selecionados.has(String(m.id))), [receitasOrdenadas, selecionados]);
  useEffect(() => {
    const ids = new Set((receitasOrdenadas as any[]).map((m: any) => String(m.id)));
    setSelecionados(sel => { const n = new Set([...sel].filter(id => ids.has(id))); return n.size === sel.size ? sel : n; });
  }, [receitasOrdenadas]);
  const marcadosDaPagina = selecionaveis.filter((m: any) => selecionados.has(String(m.id)));
  const todosMarcados = selecionaveis.length > 0 && marcadosDaPagina.length === selecionaveis.length;
  const alternarTodos = () => setSelecionados(sel => { const n = new Set(sel); for (const m of selecionaveis) { if (todosMarcados) n.delete(String(m.id)); else n.add(String(m.id)); } return n; });
  const todosDoFiltro = receitasOrdenadas.length > 0 && marcados.length === receitasOrdenadas.length;
  const selecionarTodosDoFiltro = () => setSelecionados(new Set((receitasOrdenadas as any[]).map((m: any) => String(m.id))));
  const alternar = (id: string) => setSelecionados(sel => { const n = new Set(sel); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const tituloOrdenavel = (id: string, rotulo: string) => {
    const coluna = ORDENAVEIS_RECEITAS[id];
    if (!coluna) return rotulo;
    const ativa = ordem?.coluna === coluna;
    return <button type="button" onClick={() => setOrdem(o => proximaOrdem(o, coluna))} aria-label={`Ordenar por ${rotulo}`}
      aria-sort={ativa ? (ordem?.direcao === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={`inline-flex items-center gap-1 hover:text-foreground ${id === 'valor' ? 'flex-row-reverse' : ''} ${ativa ? 'text-foreground font-semibold' : ''}`}>
      {rotulo}{ativa ? (ordem?.direcao === 'asc' ? <ArrowUp className="w-3 h-3" data-seta="asc" /> : <ArrowDown className="w-3 h-3" data-seta="desc" />) : <ArrowUpDown className="w-3 h-3 opacity-40" />}
    </button>;
  };

  // "Receber" (linha) e "Marcar como recebidas" (seleção): mesma data e conta para todas; linhas do extrato ficam de fora.
  const [receberIds, setReceberIds] = useState<string[] | null>(null);
  const aReceber = useMemo(() => (receberIds ?? []).map(id => (movimentos ?? []).find((m: any) => String(m.id) === id)).filter((m: any) => podeReceber(m)) as any[], [receberIds, movimentos]);
  const quemAgora = async () => { try { const { data: { user } } = await supabase.auth.getUser(); return nomeParaRegistro(user as any); } catch { return null; } };
  const confirmarReceber = async (r: ResultadoReceber) => {
    try {
      const res = alteracoesDeRecebimento(aReceber, { data: r.data, conta: r.conta, bancos: bancos as any, por: await quemAgora() });
      // Relê cada lançamento e confirma a gravação antes do sucesso; com falha, a seleção fica para conferir.
      const gravados = await gravarPagamentoDoLote(res.alteracoes);
      useStore.getState().aplicarMovimentos(gravados);
      toast.success([res.banco ? `${res.banco} recebida(s) na conta (pendentes até conciliar com o extrato)` : '', res.caixa ? `${res.caixa} do caixa Dinheiro/ficha recebida(s) e conciliada(s)` : ''].filter(Boolean).join(' · ') + '.');
      if ((receberIds?.length ?? 0) > 1) setSelecionados(new Set());
      setReceberIds(null);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível receber.'); }
  };
  const marcarRecebidas = () => {
    const ids = marcados.filter((m: any) => podeReceber(m)).map((m: any) => String(m.id));
    const fora = marcados.length - ids.length;
    if (fora) toast.info(`${fora} selecionada(s) do extrato, já recebida(s) ou cancelada(s) ficam de fora.`);
    if (ids.length) setReceberIds(ids);
  };
  // "Desfazer recebimento": limpa a data (desfazerPagamento); bloqueado se já houver conciliação.
  const desfazerReceber = async (m: any) => {
    const r = desfazerRecebimento(m, await quemAgora());
    if (!r.ok) { toast.error(`Recebimento não desfeito: ${r.motivo}`); return; }
    try {
      const gravados = await gravarPagamentoDoLote([{ id: String(m.id), campos: r.alteracoes }]);
      useStore.getState().aplicarMovimentos(gravados);
      toast.success('Recebimento desfeito: a receita voltou a Prevista.');
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível desfazer o recebimento.'); }
  };

  // Canceladas e rejeitadas (pagas ou não) fora de todos os totais.
  const recebidas = receitas.filter((m: any) => receitaExecutada(m) && !foraDosTotais(m)).reduce((s: number, m: any) => s + valorLancamento(m), 0);
  const previstas = receitas.filter((m: any) => !receitaExecutada(m) && !foraDosTotais(m)).reduce((s: number, m: any) => s + valorLancamento(m), 0);
  // Rejeitar (com motivo) e desfazer a rejeição: gravação conferida (relê e confirma a versão).
  const [rejeitandoId, setRejeitandoId] = useState<string | null>(null);
  const rejeitando = rejeitandoId ? (movimentos ?? []).find((m: any) => String(m.id) === rejeitandoId) : undefined;
  const confirmarRejeicao = async (motivo: string) => {
    if (!rejeitando) return;
    try {
      const campos = alteracoesDaRejeicao(rejeitando as any, motivo, await quemAgora());
      useStore.getState().aplicarMovimentos(await gravarPagamentoDoLote([{ id: String(rejeitando.id), campos }]));
      toast.success('Receita rejeitada: fora dos totais (veja no filtro "Rejeitadas").');
      setRejeitandoId(null);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível rejeitar.'); }
  };
  // Rejeitar em lote (selecionados): só o pendente, sem conciliação e sem vínculo; o resto é pulado e avisado.
  // Um motivo para todos; grava em blocos com conferência de versão.
  const [rejeitandoLote, setRejeitandoLote] = useState<string[] | null>(null);
  const [ignoradosLote, setIgnoradosLote] = useState(0);
  const [progressoLote, setProgressoLote] = useState<string | null>(null);
  const aRejeitarLote = (rejeitandoLote ?? []).map(id => (movimentos ?? []).find((m: any) => String(m.id) === id)).filter(Boolean) as any[];
  const abrirRejeicaoLote = () => {
    const { elegiveis, ignorados } = separarParaRejeicao(marcados as any[]);
    if (!elegiveis.length) {
      toast.info(`Nenhum selecionado está pendente para rejeitar${ignorados ? ` (${ignorados} ignorado(s))` : ''}.`);
      return;
    }
    setIgnoradosLote(ignorados);
    setRejeitandoLote(elegiveis.map(m => String(m.id)));
  };
  const confirmarRejeicaoLote = async (motivo: string) => {
    const alvos = aRejeitarLote;
    setProgressoLote(`0 de ${alvos.length}…`);
    try {
      const r = await rejeitarEmBlocos({
        alvos, motivo, por: await quemAgora(), gravar: gravarPagamentoDoLote,
        aoGravarBloco: gravados => useStore.getState().aplicarMovimentos(gravados),
        aoProgredir: (feitos, total) => setProgressoLote(`Salvando ${feitos} de ${total}…`),
      });
      // Limpa a seleção; só o que não foi rejeitado (falha ou conflito) segue marcado para revisão.
      setSelecionados(new Set(r.naoRejeitados));
      setRejeitandoLote(null);
      if (r.rejeitados.length) toast.success(`${r.rejeitados.length} receita(s) rejeitada(s): fora dos totais (veja no filtro "Rejeitadas").`);
      if (ignoradosLote) toast.info(`${ignoradosLote} ignorado(s): não estavam pendentes, ou estavam conciliados ou vinculados.`);
      if (r.naoRejeitados.length) toast.error(`${r.naoRejeitados.length} não rejeitada(s)${r.erro ? `: ${r.erro}` : ''}. Seguem marcadas para revisão.`);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível rejeitar.'); }
    finally { setProgressoLote(null); setIgnoradosLote(0); }
  };
  const desfazerRejeicaoDe = async (m: any) => {
    try {
      useStore.getState().aplicarMovimentos(await gravarPagamentoDoLote([{ id: String(m.id), campos: desfazerRejeicao(m) }]));
      toast.success('Rejeição desfeita: o lançamento voltou a pendente.');
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível desfazer a rejeição.'); }
  };

  const iniciarEdicao = (m: any) => {
    try {
      const empresa = empresaDaEdicao(m, empresaSelecionada);
      setEditandoId(m?.id ?? null);
      const competencia = competenciaDe(m);
      // Competência já diferente do mês do vencimento = escolhida à mão (o vencimento não a recalcula).
      const competenciaManual = !!competencia && competencia !== String(m?.dataVencimento ?? '').slice(0, 7);
      setEditForm({ item: m?.item ?? '', classificacao: m?.classificacao ?? '', planoContas: m?.planoContas ?? '', filial: m?.filial ?? '', banco: m?.banco ?? '', socio: m?.socio ?? '', competencia, competenciaManual, dataVencimento: m?.dataVencimento ?? '', empresa, ...(podeResumo ? { entraResumoFechamento: entraResumoFechamento(m), descricaoResumoFechamento: m?.descricaoResumoFechamento ?? '' } : {}) });
    } catch (e) {
      console.error('[edicao receita] falha ao abrir', m?.id, e);
      toast.error(`Não foi possível abrir este lançamento (${m?.id ?? 'sem id'}).`);
    }
  };
  // Ao trocar a classificação, o plano só é mantido se pertencer à nova classificação.
  const trocarClassificacao = (classificacao: string) => {
    const valido = planosDaClassificacao(planosEdicao, classificacao).some(p => p?.nome === editForm.planoContas);
    setEditForm({ ...editForm, classificacao, planoContas: valido ? editForm.planoContas : '' });
  };

  const salvarEdicao = async (id: string) => {
    if (salvandoEdicao) return;
    const { empresa: _empresa, competenciaManual: _manual, dataVencimento, entraResumoFechamento: marcadoResumo, descricaoResumoFechamento: descricaoResumo, socio: socioEscolhido, ...camposDoForm } = editForm;
    // Classificação alterada para o lado contrário ao sentido da linha (forma ENTRADA/SAÍDA): recusa e não grava nada.
    const original: any = (movimentos ?? []).find((x: any) => x.id === id);
    // Vencimento: editável se não estiver pago nem conciliado; grava só dados.dataVencimento.
    const { erro: erroVencimento, campos: vencimento } = alteracaoDoVencimento(original, dataVencimento);
    if (erroVencimento) { toast.error(erroVencimento); return; }
    // "Entra no resumo do fechamento?": só acrescenta ao Resumo saldos; num lançamento que já soma nas receitas/despesas, não salva.
    // Quem não é admin/aprovador não altera a flag: o valor gravado do lançamento é mantido (o formulário é ignorado).
    const mexeNaFlag = podeResumo && 'entraResumoFechamento' in editForm;
    const erroResumo = mexeNaFlag ? erroFlagResumo({ ...(original ?? {}), ...camposDoForm }, !!marcadoResumo, tiposReceita) : null;
    if (erroResumo) { toast.error(erroResumo); return; }
    // Filial SEMPRE do cadastro: fora do cadastro não salva; grava o nome exato do cadastro ("AÇAILÂNDIA" → "Filial - Açailândia").
    const cadastroFilial = conferirFilialDaEdicao({ empresa: editForm.empresa, filial: camposDoForm.filial }, bancos as any, empresas as any);
    if (cadastroFilial.bloqueio) { toast.error(cadastroFilial.bloqueio); return; }
    if ('filial' in camposDoForm) (camposDoForm as any).filial = cadastroFilial.filial ?? '';
    const campos = { ...camposDoForm, ...vencimento, ...(mexeNaFlag ? { ...campoResumoFechamento(original, !!marcadoResumo), ...campoDescricaoResumo(original, descricaoResumo, !!marcadoResumo) } : {}) };
    const { bloqueio } = sentidoNaEdicao(original, campos);
    if (bloqueio) { toast.error(bloqueio); return; }
    // Plano alterado: precisa ser do catálogo e do sentido da linha (plano antigo não alterado não trava a edição).
    const erroPlano = erroPlanoNaEdicao(original, campos, planosEdicao);
    if (erroPlano) { toast.error(erroPlano); return; }
    // Banco "Ficha Sócio" que gera crédito: exige o sócio (o crédito na ficha dele é criado/ajustado depois de gravar).
    const ficha = socioParaGravar({ ...(original ?? {}), ...campos }, socioEscolhido);
    if (ficha.erro) { toast.error(ficha.erro); return; }
    if (ficha.socio) (campos as any).socio = ficha.socio;
    if (empresaFoiAlterada(original, editForm.empresa)) {
      setSalvandoEdicao(true);
      try {
        const salvo = await moverEmpresaFn({ data: { id, empresa: editForm.empresa, campos: campos } });
        useStore.getState().aplicarMovimentos([salvo as any]);
        if (tocaFichaSocio(original, salvo as any)) void acompanharFichaSocio(id);
        toast.success('Empresa do lançamento corrigida.');
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Não foi possível corrigir a empresa.');
        return;
      } finally { setSalvandoEdicao(false); }
    } else {
    updateMovimento(id, campos);
    }
    setEditandoId(null);
    setEditForm({});
  };

  const cancelarEdicao = () => {
    setEditandoId(null);
    setEditForm({});
  };
  // "Atualizar" no aviso: aplica a versão nova e reabre o formulário com ela (excluído por outra pessoa: fecha).
  const atualizarEdicao = () => {
    const r = edicaoProtegida.atualizar();
    if (r.removido) { cancelarEdicao(); toast.info('Este lançamento foi excluído por outra pessoa.'); }
    else if (r.mov) iniciarEdicao(r.mov);
  };

  return (
    <div className="space-y-6">
      <IndicadorCarregamento ativo={!!carregandoPeriodo} texto="Carregando o mês…" />
      <div className="flex items-center justify-between flex-wrap gap-3"><CabecalhoTela grupo="Operar" titulo="Receitas" ajuda={<>Operações do extrato são consideradas recebidas porque já estão na conta.</>} contexto={<>Mostrando o mês selecionado no topo ({formatCompetencia(mesAno)}) · período <span data-periodo-receitas>{textoPeriodo(periodo)}</span>{carregandoPeriodo ? ' · carregando…' : ''}.</>} /><button onClick={() => setShowForm(true)} className="flex items-center gap-2 bg-primary text-primary-foreground px-4 py-2 rounded-lg text-sm font-medium hover:bg-primary/90"><Plus className="w-4 h-4" /> Nova Receita</button></div>
      <EditarLancamentoDialog m={editandoId ? movimentos.find(m => String(m.id) === String(editandoId)) : null} avisoResumo={avisoResumoEdicao} nomesResumo={nomesResumo} form={editForm} setForm={setEditForm} sentido="entrada" planos={planosEdicao} bancos={bancos} empresas={empresas} isAdmin={isAdmin} salvando={salvandoEdicao} onSalvar={() => { if (editandoId) salvarEdicao(editandoId); }} onCancelar={cancelarEdicao} alterado={edicaoProtegida.alterado} onAtualizar={atualizarEdicao} />
      {showForm && <NovoLancamentoDialog tipo="receita" onClose={() => setShowForm(false)} />}
      <div className="flex border-b border-border gap-1 text-sm" role="tablist" aria-label="Visões de receitas">
        {([['lancamentos', 'Lançamentos'], ['resumo', 'Resumo por tipo']] as const).map(([valor, rotulo]) => (
          <button key={valor} type="button" role="tab" aria-selected={aba === valor} onClick={() => setAba(valor)} className={`cf-aba px-4 py-2 -mb-px border-b-2 ${aba === valor ? 'border-primary text-primary font-medium' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>{rotulo}</button>
        ))}
      </div>
      {aba === 'resumo' ? <ResumoPorTipo periodo={periodo} onPeriodo={setPeriodo} /> : <>
      <div role="tablist" aria-label="Receitas" className="grid grid-cols-2 md:grid-cols-5 gap-3" data-cartoes>
        {([['Todos', 'Todas'], ['Recebidas', 'Recebidas'], ['Previstas', 'Previstas'], ['Canceladas', 'Canceladas'], ['Rejeitadas', 'Rejeitadas']] as const).map(([valor, rotulo]) => {
          const ativo = statusFilter === valor; const c = cartoesStatus[valor];
          return (
            <button key={valor} type="button" role="tab" aria-selected={ativo} onClick={() => setStatusFilter(valor)}
              className={`rounded-xl border bg-card p-3 text-left transition ${ativo ? 'border-grafite shadow-sm' : 'border-border hover:border-muted-foreground'}`}>
              <span className="block text-xs text-muted-foreground">{rotulo}</span>
              <span className="block font-mono text-lg font-semibold tabular-nums">{v(c.valor)}</span>
              <span className="block text-xs text-muted-foreground" data-qtd-status={valor}>{formatNumber(c.qtd)} {plural(c.qtd, 'lançamento', 'lançamentos')}</span>
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-3" data-filtros-receitas>
        <input type="search" aria-label="Buscar descrição" placeholder="Buscar descrição…" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className="field min-h-10 flex-1 min-w-[240px] basis-[360px]" />
        <FiltroPeriodoMes mes={mesAno} periodo={periodo} onChange={setPeriodo} />
        <Disclosure nome="Mais filtros" rotulo={<><Filter className="w-4 h-4" aria-hidden="true" />Mais filtros{filtrosAtivosReceitas > 0 && <span className="rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground tabular-nums" data-ativos-receitas>{filtrosAtivosReceitas}</span>}</>} painelClassName="w-[min(92vw,460px)] max-h-[70vh] overflow-y-auto">
          {fechar => (
            <div className="space-y-4">
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Classificação</p>
                <label className="block text-sm space-y-1"><span>Plano de contas</span>
                  <SelectBusca value={planoFiltro} onChange={e => setPlanoFiltro(e.target.value)} className="field w-full"><option>Todos</option>{planos.map(p => <option key={p}>{p}</option>)}</SelectBusca>
                </label>
              </div>
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Conta e filial</p>
                <label className="block text-sm space-y-1"><span>Filial</span>
                  <SelectBusca aria-label="Filtrar por filial" value={filialFiltro} onChange={e => setFilialFiltro(e.target.value)} className="field w-full"><option>Todas</option>{filiaisFiltro.map(f => <option key={f}>{f}</option>)}</SelectBusca>
                </label>
                <label className="block text-sm space-y-1"><span>Conta bancária</span>
                  <SelectBusca aria-label="Filtrar por conta bancária" value={contaFiltro} onChange={e => setContaFiltro(e.target.value)} className="field w-full"><option value="Todas">Todas</option>{contasFiltro.map(b => <option key={b.id} value={String(b.id)}>{b.empresaNome} — {b.nome}</option>)}</SelectBusca>
                </label>
              </div>
              {podeResumo && <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Fechamento</p>
                <label className="block text-sm space-y-1"><span>Resumo do fechamento</span>
                  <SelectBusca aria-label="Filtrar por resumo do fechamento" value={resumoFiltro} onChange={e => setResumoFiltro(e.target.value as FiltroResumo)} className="field w-full"><option value="Todos">Todos</option><option value="Sim">Entra no resumo</option><option value="Não">Não entra</option></SelectBusca>
                </label>
              </div>}
              <div className="flex items-center justify-between gap-3 border-t pt-3">
                <button type="button" onClick={() => { setPlanoFiltro('Todos'); setFilialFiltro('Todas'); setContaFiltro('Todas'); setResumoFiltro('Todos'); }} disabled={filtrosAtivosReceitas === 0} className="text-sm text-muted-foreground underline underline-offset-2 disabled:opacity-40 disabled:no-underline">Limpar estes filtros</button>
                <button type="button" onClick={fechar} className="h-9 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground">Ver {formatNumber(receitasOrdenadas.length)} {plural(receitasOrdenadas.length, 'receita', 'receitas')}</button>
              </div>
            </div>
          )}
        </Disclosure>
      </div>
      {chipsReceitas.length > 0 && (
        <div role="group" aria-label="Filtros ativos" className="flex flex-wrap items-center gap-2" data-chips-receitas>
          {chipsReceitas.map(c => (
            <span key={c.chave} className="inline-flex items-center gap-1 max-w-full rounded-full border bg-muted/50 pl-3 pr-1 text-xs">
              <span className="break-words py-2">{c.rotulo}: <strong className="font-semibold">{c.valor}</strong></span>
              <button type="button" onClick={c.limpar} aria-label={`Remover filtro ${c.rotulo}`} className="w-10 h-10 shrink-0 rounded-full flex items-center justify-center hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </span>
          ))}
          <button type="button" onClick={limparFiltrosReceitas} className="min-h-10 px-3 rounded-lg text-sm underline underline-offset-2 hover:bg-muted">Limpar tudo</button>
        </div>
      )}
      <div className="bg-card rounded-xl shadow-sm border border-border overflow-hidden">
        <div className="flex items-center justify-end gap-2 px-3 py-2 border-b"><span className="mr-auto text-sm text-muted-foreground" data-qtd-receitas>{formatNumber(receitasOrdenadas.length)} {plural(receitasOrdenadas.length, 'receita', 'receitas')}</span><button type="button" onClick={exportarExcel} disabled={receitasOrdenadas.length === 0 || exportando} aria-label="Exportar Excel" className="text-sm px-3 py-1.5 rounded-lg border hover:bg-muted disabled:opacity-50 flex items-center gap-1.5"><Download className="w-4 h-4" /> {exportando ? 'Exportando…' : 'Exportar Excel'}</button><SeletorColunas colunas={colunasDef} ctl={colunas} /></div>
        {marcados.length > 0 && (
          <BarraSelecao qtd={marcados.length} total={formatCurrency(totalExibido(marcados))} rotulo="Ações nos selecionados">
            {!todosDoFiltro && <button type="button" onClick={selecionarTodosDoFiltro} className="text-sm px-3 py-1.5 rounded-lg border hover:bg-muted" data-todos-do-filtro>Selecionar todos do filtro ({receitasOrdenadas.length})</button>}
            {marcados.some((m: any) => podeReceber(m)) && <button type="button" onClick={marcarRecebidas} className="text-sm px-3 py-1.5 rounded-lg border border-green-300 text-green-800 hover:bg-green-50 inline-flex items-center gap-1"><Banknote className="w-4 h-4" /> Marcar como recebidas</button>}
            {marcados.some((m: any) => podeRejeitarEmLote(m)) && <button type="button" onClick={abrirRejeicaoLote} className="text-sm px-3 py-1.5 rounded-lg border border-red-300 text-red-700 hover:bg-red-50 inline-flex items-center gap-1" data-rejeitar-lote><Ban className="w-4 h-4" /> Rejeitar selecionadas ({marcados.length})</button>}
            {isAdmin && <button type="button" onClick={() => setExcluirLote(true)} className="text-sm px-3 py-1.5 rounded-lg border border-red-300 text-red-700 hover:bg-red-50">Excluir selecionados</button>}
            {podeResumo && <DescricaoResumoEmLote selecionados={marcados} nomes={nomesResumo} onAplicar={(id, d) => updateMovimento(id, { descricaoResumoFechamento: d } as any)} />}
            <button type="button" onClick={() => setSelecionados(new Set())} className="text-sm px-3 py-1.5 rounded-lg hover:bg-muted">Limpar seleção</button>
          </BarraSelecao>
        )}
        {rejeitando && <RejeitarDialog itens={[rejeitando as any]} onCancelar={() => setRejeitandoId(null)} onConfirmar={confirmarRejeicao} />}
        {rejeitandoLote && aRejeitarLote.length > 0 && <RejeitarDialog itens={aRejeitarLote} ignorados={ignoradosLote} progresso={progressoLote ?? undefined} onCancelar={() => setRejeitandoLote(null)} onConfirmar={confirmarRejeicaoLote} />}
        {receberIds && aReceber.length > 0 && <ReceberDialog itens={aReceber} bancos={bancos as any} onCancelar={() => setReceberIds(null)} onConfirmar={confirmarReceber} />}
        <ExcluirSelecionados lancamentos={marcados as any} isAdmin={isAdmin} aberto={excluirLote} onAbertoChange={setExcluirLote} onConcluir={() => setSelecionados(new Set())} />
        {colunas.rolagem && <p className="px-3 py-1.5 text-[11px] text-muted-foreground border-b" data-rolagem>Role a tabela para o lado para ver todas as colunas escolhidas (Data, Descrição e Ações ficam fixas).</p>}
        {/* Colunas escolhidas que não cabem: rolagem horizontal só dentro deste quadro; Data e Descrição fixas à esquerda,
            Ações à direita. */}
        <div className="overflow-auto max-h-[70vh] max-w-full" data-tabela="receitas">
          <table className="tabela text-sm" style={{ minWidth: colunas.larguraMinima }} aria-label="Receitas">
            <thead className="bg-muted sticky top-0 z-10">
              <tr className="text-muted-foreground">
                <th className={`text-center py-2.5 px-2 font-medium ${fixa('selecao', 'bg-muted z-20')}`} style={estiloFixa('selecao')} data-coluna="selecao">
                  <input type="checkbox" aria-label="Selecionar todos os visíveis" checked={todosMarcados} disabled={!selecionaveis.length}
                    ref={el => { if (el) el.indeterminate = marcadosDaPagina.length > 0 && !todosMarcados; }} onChange={alternarTodos} />
                </th>
                <th className={`text-left py-2.5 px-3 font-medium whitespace-nowrap ${fixa('data', 'bg-muted z-20')}`} style={estiloFixa('data')} data-coluna="data">{tituloOrdenavel('data', 'Data')}</th>
                <th className={`text-left py-2.5 px-3 font-medium ${fixa('descricao', 'bg-muted z-20')}`} style={estiloFixa('descricao')} data-coluna="descricao">{tituloOrdenavel('descricao', 'Descrição')}</th>
                {ver('classificacao') && <th className="text-left py-2.5 px-2 font-medium">{tituloOrdenavel('classificacao', 'Classificação')}</th>}
                <th className="text-left py-2.5 px-3 font-medium">{tituloOrdenavel('plano', 'Plano')}</th>
                {ver('banco') && <th className="text-left py-2.5 px-2 font-medium">{tituloOrdenavel('banco', 'Banco')}</th>}
                {ver('competencia') && <th className="text-left py-2.5 px-2 font-medium">{tituloOrdenavel('competencia', 'Competência')}</th>}
                {ver('filial') && <th className="text-left py-2.5 px-2 font-medium">{tituloOrdenavel('filial', 'Filial')}</th>}
                {ver('resumo') && <th className="text-center py-2.5 px-2 font-medium" data-coluna="resumo">Resumo do fechamento</th>}
                <th className="text-right py-2.5 px-3 font-medium" data-coluna="valor">{tituloOrdenavel('valor', 'Valor')}</th>
                <th className="text-center py-2.5 px-3 font-medium">{tituloOrdenavel('status', 'Status')}</th>
                <th className="text-center py-2.5 px-2 font-medium sticky right-0 bg-muted shadow-[-4px_0_6px_-4px_rgba(0,0,0,0.15)]">Ações</th>
              </tr>
            </thead>
            <tbody>
              {pag.itens.map((m: any, i: number) => {
                const recebido = receitaExecutada(m);
                const editando = false;
                return (
                  <LimiteErroLinha key={`${m?.id ?? i}-${editando ? 'e' : 'v'}`} fallback={erro => <LinhaComErro id={String(m?.id ?? i)} colunas={colunas.visiveis.size} erro={erro} onFechar={cancelarEdicao} />}>
                  <Desenhar>{() => (
                  <tr className={`border-t border-border/50 hover:bg-muted/30 group ${selecionados.has(String(m.id)) ? 'bg-primary/5' : ''} ${receitaCancelada(m) ? 'opacity-60' : ''}`}>
                    <td className={`py-2.5 px-2 text-center ${fixa('selecao', 'bg-card group-hover:bg-muted/30 z-[1]')}`} style={estiloFixa('selecao')}>
                      <input type="checkbox" checked={selecionados.has(String(m.id))} onChange={() => alternar(String(m.id))} aria-label={`Selecionar ${m?.item ?? m.id}`} />
                    </td>
                    <td className={`py-2.5 px-3 font-mono text-xs whitespace-nowrap ${fixa('data', 'bg-card group-hover:bg-muted/30 z-[1]')}`} style={estiloFixa('data')}>{formatDate(m?.dataLancamento)}</td>
                    <td className={`py-2.5 px-2 min-w-[200px] ${fixa('descricao', 'bg-card group-hover:bg-muted/30 z-[1]')}`} style={estiloFixa('descricao')}>
                      {editando ? (
                        <>
                          <input
                            type="text"
                            value={editForm.item || ''}
                            onChange={e => setEditForm({...editForm, item: e.target.value})}
                            className="w-full text-xs border border-border rounded px-2 py-1"
                            aria-label="Descrição"
                          />
                          <AvisoSentido m={m} campos={editForm} />
                        </>
                      ) : (
                        <span className={`whitespace-pre-wrap break-words [overflow-wrap:anywhere] ${receitaCancelada(m) ? 'line-through' : ''}`}>{m?.item ?? '-'}</span>
                      )}
                    </td>
                    {ver('classificacao') && (<td className="py-2.5 px-3 text-xs">
                      {editando ? (
                        <SelectCadastro rotulo="Classificação" value={editForm.classificacao} onChange={trocarClassificacao} opcoes={classificacoesEdicao.map(c => ({ value: c, label: c }))} />
                      ) : (
                        m?.classificacao ?? '-'
                      )}
                    </td>)}
                    <td className="py-2.5 px-3 text-xs">
                      {editando ? (
                        <SelectCadastro rotulo="Plano de contas" value={editForm.planoContas} onChange={v => setEditForm({ ...editForm, planoContas: v })} opcoes={planosDaClassificacao(planosEdicao, editForm.classificacao).map(p => ({ value: p.nome, label: `${p.codigo ?? ''} - ${p.nome}` }))} />
                      ) : (
                        m?.planoContas ?? '-'
                      )}
                    </td>
                    {ver('banco') && (<td className="py-2.5 px-3 text-xs">
                      {editando ? (
                        <SelectCadastro rotulo="Banco" value={editForm.banco} onChange={v => setEditForm({ ...editForm, banco: v })} opcoes={opcoesBancos(bancos, editForm.empresa)} />
                      ) : (
                        m?.banco ?? '-'
                      )}
                    </td>)}
                    {ver('competencia') && (<td className="py-2.5 px-3 text-xs">
                      {editando ? (
                        <input
                          type="month"
                          value={editForm.competencia || ''}
                          onChange={e => setEditForm({...editForm, competencia: e.target.value})}
                          className="w-full text-xs border border-border rounded px-2 py-1"
                        />
                      ) : (
                        formatCompetencia(competenciaDe(m))
                      )}
                    </td>)}
                    {ver('filial') && (<td className="py-2.5 px-3 text-xs">
                      {editando ? (
                        <SelectCadastro rotulo="Filial" chave={chaveFilial} value={editForm.filial} onChange={v => setEditForm({ ...editForm, filial: v })} opcoes={filiaisDaEmpresa(bancos, editForm.empresa).map(f => ({ value: f, label: f }))} />
                      ) : (
                        m?.filial ?? '-'
                      )}
                    </td>)}
                    {ver('resumo') && <td className="py-2.5 px-2 text-xs text-center" data-celula="resumo">{entraResumoFechamento(m) ? <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300" data-resumo-fechamento>Sim</span> : <span className="text-muted-foreground">—</span>}</td>}
                    <td className={`py-2.5 px-3 text-right font-mono text-green-700 ${receitaCancelada(m) ? 'line-through' : ''}`}>{formatCurrency(m?.valor)}</td>
                    <td className="py-2.5 px-3 text-center">
                      {lancamentoRejeitado(m) ? (
                        <StatusPonto tom="negativo" texto="Rejeitada" title={`${m?.motivoRejeicao ? `Motivo: ${m.motivoRejeicao}` : 'Rejeitada'} · fora dos totais`} data-status-rejeitada />
                      ) : receitaCancelada(m) ? (
                        <StatusPonto tom="apagado" texto="Cancelada" title={rotuloEstornoSisgp((m as any).canceladoSisgp) ?? 'Cancelada · fora dos totais'} data-status-cancelada />
                      ) : recebido ? (
                        <StatusPonto tom="positivo" texto="Recebida" />
                      ) : (
                        <StatusPonto tom="neutro" texto="Prevista" />
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-center sticky right-0 bg-card shadow-[-4px_0_6px_-4px_rgba(0,0,0,0.15)]" data-acoes>
                      {editando ? (
                        <div className="flex items-center justify-center gap-1">
                          <button
                            onClick={() => salvarEdicao(m.id)}
                            className="p-1 hover:bg-green-50 rounded text-green-700"
                            title="Salvar"
                          >
                            <Save className="w-4 h-4" />
                          </button>
                          <button
                            onClick={cancelarEdicao}
                            className="p-1 hover:bg-red-50 rounded text-red-700"
                            title="Cancelar"
                          >
                            <X className="w-4 h-4" />
                          </button>
                          <ExcluirLancamento lancamento={m} isAdmin={isAdmin} />
                        </div>
                      ) : (
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => iniciarEdicao(m)}
                            className="p-1 hover:bg-blue-50 rounded text-blue-700"
                            title="Editar"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          {podeReceber(m) && !receitaCancelada(m) && <button type="button" onClick={() => setReceberIds([String(m.id)])} className="p-1 hover:bg-green-50 rounded text-green-700" title="Receber" aria-label={`Receber ${m?.item ?? m.id}`} data-receber={m.id}><Banknote className="w-4 h-4" /></button>}
                          {recebidaManual(m) && !receitaCancelada(m) && <button type="button" onClick={() => void desfazerReceber(m)} className="p-1 hover:bg-amber-50 rounded text-amber-700" title="Desfazer recebimento" aria-label={`Desfazer recebimento de ${m?.item ?? m.id}`} data-desfazer-recebimento={m.id}><Undo2 className="w-4 h-4" /></button>}
                          {lancamentoRejeitado(m)
                            ? <button type="button" onClick={() => void desfazerRejeicaoDe(m)} className="p-1 hover:bg-blue-50 rounded text-blue-700" title="Desfazer rejeição" aria-label={`Desfazer rejeição de ${m?.item ?? m.id}`} data-desfazer-rejeicao={m.id}><RotateCcw className="w-4 h-4" /></button>
                            : m?.status !== 'conciliado' && !receitaCancelada(m) && <button type="button" onClick={() => setRejeitandoId(String(m.id))} className="p-1 hover:bg-red-50 rounded text-red-700" title="Rejeitar" aria-label={`Rejeitar ${m?.item ?? m.id}`} data-rejeitar={m.id}><Ban className="w-4 h-4" /></button>}
                          <ExcluirLancamento lancamento={m} isAdmin={isAdmin} />
                          <HistoricoLancamento id={String(m.id)} titulo={m.item} lote={m.lote} lancamento={m} />
                          {isAdmin && temConciliacaoParaDesfazer(m as any) && <DesfazerConciliacao id={String(m.id)} isAdmin={isAdmin} />}
                        </div>
                      )}
                    </td>
                  </tr>
                  )}</Desenhar>
                  </LimiteErroLinha>
                );
              })}
              {receitas.length === 0 && (
                <tr>
                  <td colSpan={colunas.visiveis.size} className="py-8 text-center text-muted-foreground">
                    {carregandoPeriodo ? 'Carregando…' : erroPeriodo ? 'Não foi possível carregar os lançamentos (veja o aviso acima).' : 'Nenhuma receita encontrada com os filtros selecionados.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Paginacao {...pag} rotulo="receitas" onPagina={setPagina} />
      </div>
      </>}
    </div>
  );
}
function MiniCard({ label, value, color }: { label: string; value: ReactNode; color: string }) { return <div className="bg-card rounded-lg p-3 border border-border shadow-sm min-w-0"><p className="text-xs text-muted-foreground">{label}</p><p className={`text-base sm:text-lg font-bold font-mono break-words [overflow-wrap:anywhere] ${color}`}>{value}</p></div>; }

/** Colunas de Receitas (largura mínima em px e prioridade); fixas sempre visíveis, inclusive Ações. */
export const COLUNAS_RECEITAS: Coluna[] = [
  { id: 'selecao', rotulo: 'Selecionar', largura: 36, prioridade: 0, fixa: true, fixarEsquerda: true },
  { id: 'data', rotulo: 'Data', largura: 100, prioridade: 0, fixa: true, fixarEsquerda: true },
  { id: 'descricao', rotulo: 'Descrição', largura: 200, prioridade: 0, fixa: true, fixarEsquerda: true },
  { id: 'classificacao', rotulo: 'Classificação', largura: 120, prioridade: 2 },
  { id: 'plano', rotulo: 'Plano', largura: 130, prioridade: 0, fixa: true },
  { id: 'banco', rotulo: 'Banco', largura: 120, prioridade: 1 },
  { id: 'competencia', rotulo: 'Competência', largura: 80, prioridade: 3 },
  { id: 'filial', rotulo: 'Filial', largura: 110, prioridade: 3 },
  // "Entra no resumo do fechamento?" (Sim/—): oculta por padrão; o seletor de Colunas mostra.
  { id: 'resumo', rotulo: 'Resumo do fechamento', largura: 96, prioridade: 3, ocultaPorPadrao: true },
  { id: 'valor', rotulo: 'Valor', largura: 100, prioridade: 0, fixa: true },
  { id: 'status', rotulo: 'Status', largura: 100, prioridade: 0, fixa: true },
  { id: 'acoes', rotulo: 'Ações', largura: 100, prioridade: 0, fixa: true },
];
