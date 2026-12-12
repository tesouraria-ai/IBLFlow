'use client';
import { CabecalhoTela } from '@/components/ui/cabecalho-tela';
import { Aviso } from '@/components/ui/aviso';
import { EstadoVazio } from '@/components/ui/estado-vazio';
import { StatusPonto, type TomStatus } from '@/components/ui/status-ponto';
import { SelectBusca } from '@/components/select-busca';
import { contasDaConciliacao, foraDaConciliacao } from '@/lib/conta-conciliacao';
import { IndicadorCarregamento } from '@/components/indicador-carregamento';
import { mesAtual } from '@/lib/mes-atual';
import { FiltroEmpresaDaConta, empresasParaFiltro, useEmpresaDaConta } from '../filtro-empresa-conta';
import { valorLancamento } from '@/lib/utils';
import { useStore } from '@/lib/store';
import { formatCurrency, formatDate, formatNumber, plural } from '@/lib/utils';
import { mesmaConta, movimentoPertenceEmpresa, contaPertenceEmpresa, ordenarContasBancarias } from '@/lib/utils';
import { GitCompareArrows, Check, X, ChevronsUpDown, ListChecks, Loader2, AlertTriangle, CheckCheck } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { AlertaPlanilhaSisgp } from '@/components/alerta-planilha-sisgp';
import { useIsAdmin } from '@/hooks/use-is-admin';
import { conciliarEmLote, marcarConciliadoSemBanco } from '@/lib/admin.functions';
import type { Movimento } from '@/lib/types';
import { useMovimentosDoPeriodo } from '@/hooks/use-periodo';
import { AVISO_CONTA_ALTERADA, aprovarSoExtrato, duplicatasAtuais, ehLancamentoManualDoApp, ORIGEM_PELA_CONCILIACAO, ehVinculoDeExtrato, paresSugeridos, vincularExtrato, type ParSugerido } from '@/lib/conciliacao-extrato';
import { AprovarExtratoDialog } from '@/components/aprovar-extrato-dialog';
import { EditarLancamentoDialog } from '@/components/editar-lancamento-dialog';
import { DetalheExtrato } from '@/components/detalhe-extrato';
import type { ClassificacaoPlano } from '@/components/campo-classificacao-plano';
import { aClassificarDe, aprovacaoBloqueadaSemClassificacao, classificacaoExibida, semClassificacao, MSG_CLASSIFIQUE_ANTES } from '@/lib/a-classificar';
import { AVISO_CONCILIADO_PLANO, MSG_CONCILIADO_SO_PLANO, formularioDeEdicao, jaConciliado, prepararEdicao, trocaDeClassificacaoPlano } from '@/lib/edicao-lancamento';
import { useEdicaoProtegida } from '@/lib/tempo-real';
import { useCanAprovar } from '@/hooks/use-can-aprovar';
import { useTiposReceita } from '@/components/resumo-por-tipo';
import { alteracaoDeEdicao } from '@/lib/aprovacoes';
import { sentidoDoLancamento, sentidoInformado } from '@/lib/utils';
import { camposHerdadosNovo, planosComTipoPadrao } from '@/lib/tipo-despesa';
import { acompanharFichaSocio, tocaFichaSocio } from '@/lib/ficha-credito-cliente';
import { ehContaFicha } from '@/lib/socios';
import { RejeitarDialog } from '@/components/rejeitar-dialog';
import { rejeitarEmBlocos, separarParaRejeicao, uniaoDeIds } from '@/lib/rejeicao';
import { gravarPagamentoDoLote } from '@/lib/pagamento';
import { DesfazerConciliacao } from '@/components/desfazer-conciliacao';
import { ConsultaConciliacao } from '@/components/consulta-conciliacao';
import { useNomeUsuario } from '@/hooks/use-is-admin';
import { useDecisoesAprovacao } from '@/hooks/use-decisoes-aprovacao';
import { baixadaNoIxcFaltaConciliar, enviadoAoBanco, ROTULO_BAIXADA_IXC, statusEfetivo } from '@/lib/aprovacoes';
import { extratoConciliadoSemVinculo } from '@/lib/conciliacao-mescla';
import { LIMITE_DIFERENCA_ANALISTA, ROTULO_MOTIVO, type MotivoDiferenca, bloqueioDeData, criarDoExtrato, gruposConciliados, noLadoInterno, valorComSinal as valorComSinalRegra, valorDoBancoNoGrupo, type GrupoConciliado, planejarConciliacao, previaCriacao, totaisSelecao, type AjusteDiferenca, type ItemPrevia } from '@/lib/conciliacao-regras';
import { checarLimite, parearLote } from '@/lib/conciliacao-limite';
import { DialogoCriarDoExtrato, DialogoDiferenca, QuadroSelecao } from '@/components/conciliacao-acoes';

const LINHAS_POR_VEZ = 200;
import { toast } from 'sonner';
import { dataDeReferencia, transferenciasInternas } from '@/lib/calendar-utils';
import { SeletorDataReferencia } from '@/components/seletor-data-referencia';
import { useNomesUsuarios } from '@/hooks/use-nomes-usuarios';
import { formatoCarga } from '@/components/valor-carga';

/** Rótulo curto da origem do lançamento interno (SISGP, IXC ou manual). */
const origemCurta = (m: any) => m?.origem === 'sisgp' ? 'SISGP' : m?.ixcBaixa ? 'IXC' : 'manual';
/** Retirada de sócio pendente vinda do SISGP: vincular ao título evita duplicar. */
const retiradaSocioPendente = (m: any) => m?.origem === 'sisgp' && m?.status === 'pendente' && ehContaFicha(m?.banco);

const TAMANHO_PARTE = 500; // mesmo limite aceito pelo servidor por chamada

type Parte = { bancoIds: string[]; internoIds: string[] };
type Execucao = {
  tipo: 'manual' | 'lote';
  lote: string;
  partes: Parte[];
  proxima: number;      // índice da próxima parte a enviar (as anteriores já foram gravadas)
  totalIds: number;
  enviados: number;
  conciliados: number;
  erros: { id: string; motivo: string }[];
  valorBanco: number;   // soma com sinal (entradas − saídas) do que foi conciliado
  valorInterno: number;
  entradas: number;
  saidas: number;
  confirmarDiferenca: boolean;
  motivo?: MotivoDiferenca;
  conciliadoPor?: string;
  fase: 'rodando' | 'falhou' | 'concluido';
  mensagem?: string;
};

/** Divide a seleção em partes de até 500 ids no total, primeiro o lado banco e depois o interno. */
function dividirEmPartes(bancoIds: string[], internoIds: string[]): Parte[] {
  const todos = [...bancoIds.map(id => ({ id, banco: true })), ...internoIds.map(id => ({ id, banco: false }))];
  const partes: Parte[] = [];
  for (let i = 0; i < todos.length; i += TAMANHO_PARTE) {
    const fatia = todos.slice(i, i + TAMANHO_PARTE);
    partes.push({ bancoIds: fatia.filter(x => x.banco).map(x => x.id), internoIds: fatia.filter(x => !x.banco).map(x => x.id) });
  }
  return partes;
}

function novaExecucao(tipo: Execucao['tipo'], lote: string, partes: Parte[], confirmarDiferenca: boolean): Execucao {
  return {
    tipo, lote, partes, proxima: 0, enviados: 0, conciliados: 0, erros: [], valorBanco: 0, valorInterno: 0, entradas: 0, saidas: 0,
    totalIds: partes.reduce((s, p) => s + p.bancoIds.length + p.internoIds.length, 0), confirmarDiferenca, fase: 'rodando',
  };
}

/** Andamento, falha (com "Continuar") e resumo final de uma execução em partes. */
function PainelExecucao({ execucao, onContinuar, onFechar }: { execucao: Execucao; onContinuar: () => void; onFechar: () => void }) {
  const { quem } = useNomesUsuarios([execucao.conciliadoPor], !!execucao.conciliadoPor);
  const pct = execucao.totalIds ? Math.round((execucao.enviados / execucao.totalIds) * 100) : 0;
  const verbo = execucao.tipo === 'manual' ? 'Marcando' : 'Conciliando';
  return (
    <div className="space-y-4">
      {execucao.fase !== 'concluido' && <>
        <p className="text-sm font-medium flex items-center gap-2">
          {execucao.fase === 'rodando' && <Loader2 className="w-4 h-4 animate-spin text-primary" />}
          {verbo} {formatNumber(execucao.enviados)} de {formatNumber(execucao.totalIds)}...
        </p>
        <div className="h-3 bg-muted rounded-full overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className={`h-full rounded-full transition-all ${execucao.fase === 'falhou' ? 'bg-red-500' : 'bg-primary'}`} style={{ width: `${pct}%` }} />
        </div>
        <p className="text-xs text-muted-foreground">Parte {Math.min(execucao.proxima + 1, execucao.partes.length)} de {execucao.partes.length} · até {TAMANHO_PARTE} lançamentos por parte. Mantenha a tela aberta.</p>
      </>}
      {execucao.fase === 'falhou' && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-800 flex gap-2">
          <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
          <span>Parou na parte {execucao.proxima + 1}. <strong>{formatNumber(execucao.conciliados)}</strong> lançamentos já foram conciliados e estão gravados. Erro: {execucao.mensagem}. "Continuar" recomeça desta parte, sem repetir as anteriores.</span>
        </div>
      )}
      {execucao.fase === 'concluido' && (
        <table className="w-full text-sm">
          <tbody>
            <tr className="border-b"><td className="py-2">Total conciliado</td><td className="py-2 text-right font-mono">{formatNumber(execucao.conciliados)}</td></tr>
            <tr className="border-b"><td className="py-2">Erros (não conciliados)</td><td className={`py-2 text-right font-mono ${execucao.erros.length ? 'text-red-700' : ''}`}>{formatNumber(execucao.erros.length)}</td></tr>
            {execucao.tipo === 'lote' && <tr className="border-b"><td className="py-2">Total lado banco</td><td className="py-2 text-right font-mono">{formatCurrency(execucao.valorBanco)}</td></tr>}
            {execucao.tipo === 'manual' && <>
              <tr className="border-b"><td className="py-2">Entradas</td><td className="py-2 text-right font-mono text-green-700">{formatCurrency(execucao.entradas)}</td></tr>
              <tr className="border-b"><td className="py-2">Saídas</td><td className="py-2 text-right font-mono text-red-700">{formatCurrency(execucao.saidas)}</td></tr>
            </>}
            <tr className="font-semibold"><td className="py-2">{execucao.tipo === 'lote' ? 'Total lado interno' : 'Total em R$ (entradas − saídas)'}</td><td className="py-2 text-right font-mono">{formatCurrency(execucao.valorInterno)}</td></tr>
          </tbody>
        </table>
      )}
      {execucao.erros.length > 0 && (
        <details className="text-xs text-red-800">
          <summary className="cursor-pointer">{formatNumber(execucao.erros.length)} lançamento(s) não conciliado(s)</summary>
          <ul className="mt-1 max-h-32 overflow-y-auto list-disc ml-4">{execucao.erros.slice(0, 200).map(e => <li key={e.id}><code>{e.id}</code>: {e.motivo}</li>)}</ul>
        </details>
      )}
      {execucao.conciliadoPor && <p className="text-xs text-muted-foreground">Registrado como conciliado por {quem(execucao.conciliadoPor)} · lote {execucao.lote}</p>}
      <div className="flex justify-end gap-2">
        {execucao.fase === 'falhou' && <button onClick={onContinuar} className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium">Continuar de onde parou</button>}
        <button onClick={onFechar} disabled={execucao.fase === 'rodando'} className="px-4 py-2 rounded-lg border text-sm disabled:opacity-50">Fechar</button>
      </div>
    </div>
  );
}

export function Conciliacao() {
  const { mesAno, empresaSelecionada, updateMovimento, aplicarMovimentos, addMovimentos, addAtividade, dataReferencia, bancos, empresas, planoDespesas, planoReceitas, tiposDespesaLembrados } = useStore();
  const [aprovandoExtrato, setAprovandoExtrato] = useState<Movimento | null>(null);
  const [aba, setAba] = useState<'conciliar' | 'consultar'>('conciliar');
  // Só o mês do topo, pela data de referência (busca no servidor; trocar de aba não refaz a consulta).
  const { movimentos, carregando, erro: erroPeriodo } = useMovimentosDoPeriodo(dataReferencia, [mesAno]);
  const v = formatoCarga({ carregando, erro: erroPeriodo });
  // Listas longas: mostra as primeiras linhas e carrega mais sob demanda (a seleção "marcar todos" vale para todas).
  const [limiteBanco, setLimiteBanco] = useState(LINHAS_POR_VEZ);
  const [limiteInterno, setLimiteInterno] = useState(LINHAS_POR_VEZ);
  const [diaFiltro, setDiaFiltro] = useState(''); // '' = mês inteiro
  const [contaFiltro, setContaFiltro] = useState('Todas');
  // Só as linhas sem classificação (a classificar): filtro da tela de validação.
  const [soSemClassificacao, setSoSemClassificacao] = useState(false);
  // Conta "Todas" (Dinheiro, Ficha Sócio): filtro próprio de empresa, pela empresa do lançamento.
  const contaEscolhida = useMemo(() => contaFiltro === 'Todas' ? undefined : (bancos ?? []).find((b: any) => b.nome === contaFiltro && b.ativa !== false) ?? (bancos ?? []).find((b: any) => b.nome === contaFiltro), [bancos, contaFiltro]);
  const { compartilhada, empresa: empresaDaVisao, setEmpresa: setEmpresaDaConta } = useEmpresaDaConta(contaEscolhida, empresaSelecionada);
  const empresasFiltro = useMemo(() => empresasParaFiltro(empresas as any), [empresas]);
  const isAdmin = useIsAdmin();
  const conciliarLote = useServerFn(conciliarEmLote);
  const marcarSemBanco = useServerFn(marcarConciliadoSemBanco);
  const [resumoManual, setResumoManual] = useState(false);
  // Execução em partes (marcar sem banco ou conciliar selecionados). Fica guardada para poder continuar após falha.
  const [execucao, setExecucao] = useState<Execucao | null>(null);
  const rodando = execucao?.fase === 'rodando';
  const [selectedBanco, setSelectedBanco] = useState<string | null>(null);
  const [selectedInterno, setSelectedInterno] = useState<string | null>(null);
  // Seleção múltipla (somente admin) para conciliar vários de uma vez.
  const [marcadosBanco, setMarcadosBanco] = useState<Set<string>>(new Set());
  const [marcadosInterno, setMarcadosInterno] = useState<Set<string>>(new Set());
  const [resumoLote, setResumoLote] = useState(false);
  const [motivoLote, setMotivoLote] = useState<MotivoDiferenca | ''>('');
  const [divisao, setDivisao] = useState(50);
  // ----- Clique duplo: edição do lançamento (Lado Interno) e detalhe da linha do extrato (Lado Banco) -----
  // Linha marcada no checkbox (seleção para conciliar em lote) não abre nada: evita abrir sem querer durante a seleção.
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<any>({});
  const [salvandoEdicao, setSalvandoEdicao] = useState(false);
  const [detalheExtratoId, setDetalheExtratoId] = useState<string | null>(null);
  const edicaoProtegida = useEdicaoProtegida(editandoId);
  const podeResumo = useCanAprovar();
  const { tipos: tiposReceita } = useTiposReceita();
  const planosEdicao = useMemo(() => [...(planoDespesas ?? []), ...(planoReceitas ?? [])], [planoDespesas, planoReceitas]);
  const lancamentoEditado = editandoId ? (movimentos ?? []).find((m: any) => String(m.id) === String(editandoId)) : undefined;
  const extratoDetalhe = detalheExtratoId ? (movimentos ?? []).find((m: any) => String(m.id) === String(detalheExtratoId)) : undefined;
  const [alturaLista, setAlturaLista] = useState(480);
  const arrastando = useRef(false);
  const arrastandoAltura = useRef(false);
  const inicioY = useRef(0);
  const inicioAltura = useRef(480);
  const [ano, mes] = (mesAno ?? mesAtual()).split('-').map(Number);

  // Mesma data de referência do Calendário e dos Relatórios (pagamento → vencimento, ou lançamento).
  const prefixoMes = `${ano}-${String(mes).padStart(2, '0')}`;
  // Filtros da tela (mês, dia, conta e empresa): os mesmos para as listas e para o painel de grupos conciliados.
  const fora = useMemo(() => foraDaConciliacao((bancos ?? []) as any[]), [bancos]);
  const naVisaoMes = useMemo(() => (m: any) => {
    const data = dataDeReferencia(m, dataReferencia);
    if (!data.startsWith(prefixoMes)) return false;
    if (diaFiltro && data !== `${prefixoMes}-${diaFiltro}`) return false;
    // Contas fora da conciliação (Contas Bancárias → "Entra na conciliação") não aparecem nesta tela.
    if (fora(m?.banco)) return false;
    return movimentoPertenceEmpresa(m, empresaDaVisao);
  }, [prefixoMes, empresaDaVisao, dataReferencia, diaFiltro, fora]);
  const naVisao = useMemo(() => (m: any) => {
    if (contaFiltro !== 'Todas' && !mesmaConta(m?.banco, contaFiltro)) return false;
    return naVisaoMes(m);
  }, [naVisaoMes, contaFiltro]);
  const filtered = useMemo(() => {
    return movimentos.filter((m: any) => {
      if (!Number.isFinite(Number(m?.valor)) || Math.abs(Number(m?.valor)) === 0) return false;
      if (ehVinculoDeExtrato(m)) return false; // item do extrato já vinculado: o lançamento é o interno
      return naVisao(m);
    });
  }, [movimentos, naVisao]);
  // Grupos conciliados na tela (CONC-…), só com o que já foi carregado do mês; aparece o grupo com algum membro na visão.
  const grupos = useMemo(() => gruposConciliados(movimentos as any).filter(g => [...g.extratos, ...g.lancamentos].some(naVisao)), [movimentos, naVisao]);
  // Linhas do extrato conciliadas sem vínculo e com valor: o valor conta duas vezes no total do mês (aviso no painel).
  const extratoSemVinculo = useMemo(() => extratoConciliadoSemVinculo(movimentos as any), [movimentos]);
  const [verGrupos, setVerGrupos] = useState(false);
  const diasDoMes = new Date(ano, mes, 0).getDate();
  // Todas as contas: transferências entre contas do grupo (pares REPASSES D/C) se anulam — mesma regra do Calendário.
  const internas = useMemo(() => contaFiltro === 'Todas' ? transferenciasInternas(filtered as any, dataReferencia) : new Set<string>(), [filtered, contaFiltro, dataReferencia]);
  const totalTransferencias = useMemo(() => (filtered as any[]).filter(m => internas.has(m.id) && /REPASSES\s*\(\s*D\s*\)/i.test(m.classificacao ?? '')).reduce((s, m) => s + valorLancamento(m), 0), [filtered, internas]);
  // Ordem padrão das contas (empresa, conta; Dinheiro, Depósitos, Vendas Online, PagBank, Ficha Sócio e Indique e ganhe no fim).
  const contasOpcoes = useMemo(() => [...new Set(ordenarContasBancarias(contasDaConciliacao((bancos ?? []).filter((b: any) => contaPertenceEmpresa(b, empresaSelecionada)))).map((b: any) => b.nome).filter(Boolean))], [bancos, empresaSelecionada]);

  useEffect(() => {
    const mover = (e: PointerEvent) => {
      if (arrastandoAltura.current) {
        setAlturaLista(Math.min(900, Math.max(240, inicioAltura.current + e.clientY - inicioY.current)));
        return;
      }
      if (arrastando.current) {
        const area = document.getElementById('concilia-split');
        if (!area) return;
        const caixa = area.getBoundingClientRect();
        setDivisao(Math.min(75, Math.max(25, ((e.clientX - caixa.left) / caixa.width) * 100)));
      }
    };
    const parar = () => { arrastando.current = false; arrastandoAltura.current = false; };
    window.addEventListener('pointermove', mover);
    window.addEventListener('pointerup', parar);
    return () => { window.removeEventListener('pointermove', mover); window.removeEventListener('pointerup', parar); };
  }, []);

  const pendentes = useMemo(() => filtered.filter((m: any) => m?.status === 'pendente' || m?.status === 'parcial'), [filtered]);
  const conciliados = useMemo(() => filtered.filter((m: any) => m?.status === 'conciliado'), [filtered]);
  useEffect(() => { setLimiteBanco(LINHAS_POR_VEZ); setLimiteInterno(LINHAS_POR_VEZ); }, [filtered]);

  // Sentido da linha (C1): extrato pela coluna de fluxo (ENTRADA/SAÍDA), nunca pela classificação.
  const isReceita = (m: any) => sentidoDoLancamento(m) === 'entrada';

  const ladoBanco = useMemo(() => pendentes.filter((m: any) => m?.origem === 'extrato' && (!soSemClassificacao || semClassificacao(m))), [pendentes, soSemClassificacao]);
  // Lado interno: só pagos (data de pagamento; débito em conta pela data do débito), enviados ao banco ou aprovados.
  // Em aberto ficam fora (seguem em Contas a Pagar e no Calendário).
  const semDataIds = useMemo(() => pendentes.filter((m: any) => m?.origem !== 'extrato' && !m?.dataPagamento && !enviadoAoBanco(m)).map((m: any) => String(m.id)), [pendentes]);
  const decisoesAprovacao = useDecisoesAprovacao(semDataIds);
  const aprovados = useMemo(() => {
    const porId = new Map<string, any[]>();
    for (const d of decisoesAprovacao) { const l = porId.get(String(d.movimentoId)) ?? []; l.push(d); porId.set(String(d.movimentoId), l); }
    const r = new Set<string>();
    for (const m of pendentes as any[]) if (porId.has(String(m.id)) && statusEfetivo(m, porId.get(String(m.id))!).status === 'aprovado') r.add(String(m.id));
    return r;
  }, [decisoesAprovacao, pendentes]);
  // Filtro "Baixada no IXC — falta conciliar": só os baixados no IXC em banco que ainda não foram conciliados.
  const [soBaixadasIxc, setSoBaixadasIxc] = useState(false);
  const ladoInterno = useMemo(() => pendentes.filter((m: any) => noLadoInterno(m, aprovados) && (!soBaixadasIxc || baixadaNoIxcFaltaConciliar(m)) && (!soSemClassificacao || semClassificacao(m))), [pendentes, aprovados, soBaixadasIxc, soSemClassificacao]);
  const emAbertoForaQtd = pendentes.filter((m: any) => m?.origem !== 'extrato').length - ladoInterno.length;

  const totalBanco = ladoBanco.reduce((s: number, m: any) => s + (isReceita(m) ? valorLancamento(m) : -valorLancamento(m)), 0);
  const totalConciliacao = conciliados.length + pendentes.length;
  const pctConciliado = totalConciliacao ? Math.round((conciliados.length / totalConciliacao) * 100) : 0;
  // Contagem de pendentes por conta (mês, dia e empresa da tela; sem o filtro de conta, para os chips de todas as contas).
  const pendentesPorConta = useMemo(() => {
    const r = new Map<string, number>();
    for (const m of movimentos as any[]) {
      if (!Number.isFinite(Number(m?.valor)) || Math.abs(Number(m?.valor)) === 0) continue;
      if (ehVinculoDeExtrato(m) || !naVisaoMes(m)) continue;
      if (m?.status !== 'pendente' && m?.status !== 'parcial') continue;
      r.set('Todas', (r.get('Todas') ?? 0) + 1);
      for (const c of contasOpcoes) if (mesmaConta(m?.banco, c)) r.set(c, (r.get(c) ?? 0) + 1);
    }
    return r;
  }, [movimentos, naVisaoMes, contasOpcoes]);
  const totalInterno = ladoInterno.reduce((s: number, m: any) => s + (isReceita(m) ? valorLancamento(m) : -valorLancamento(m)), 0);

  // Log (atividades): despesa conciliada sem aprovação no app ganhou a origem "Aprovação pela conciliação" (vincularExtrato).
  const registrarOrigemPelaConciliacao = (itens: { interno: any; campos: any }[]) => {
    const marcados = itens.filter(x => x.interno && x.campos?.origemAprovacao === ORIGEM_PELA_CONCILIACAO);
    if (!marcados.length) return;
    addAtividade({ tipo: 'aprovacao', descricao: `${ORIGEM_PELA_CONCILIACAO}${usuarioNome ? ` (${usuarioNome})` : ''}: ${marcados.map(x => `${String(x.interno.item ?? '').slice(0, 40)} ${formatCurrency(valorLancamento(x.interno))}`).join('; ')}`,
      data: new Date().toISOString().slice(0, 10), conta: 'Conciliação', quantidade: marcados.length, status: 'Conciliado' });
  };
  // Conciliar 1:1 = um lançamento só: o interno recebe o histórico do banco, o documento e (se faltava) a data de
  // pagamento; o item do extrato fica guardado como vínculo (não é apagado nem somado de novo).
  // Devolve o aviso quando a conta do lançamento mudou para a do extrato ("Conta alterada de X para Y pela conciliação").
  const vincular = (bancoId: string, internoId: string): { ok: boolean; aviso?: string } => {
    const extrato = movimentos.find((m: any) => String(m.id) === String(bancoId));
    const interno = movimentos.find((m: any) => String(m.id) === String(internoId));
    if (!extrato || !interno) return { ok: false };
    const { alteracoesInterno, alteracoesExtrato, contaAlterada } = vincularExtrato(interno as any, extrato as any);
    updateMovimento(internoId, alteracoesInterno as any);
    updateMovimento(bancoId, alteracoesExtrato as any);
    registrarOrigemPelaConciliacao([{ interno, campos: alteracoesInterno }]);
    return { ok: true, aviso: contaAlterada ? AVISO_CONTA_ALTERADA(contaAlterada.de, contaAlterada.para) : undefined };
  };
  const conciliar1para1 = () => {
    if (!selectedBanco || !selectedInterno) return;
    const b = movimentos.find((m: any) => String(m.id) === String(selectedBanco));
    const i = movimentos.find((m: any) => String(m.id) === String(selectedInterno));
    if (b && i) iniciarConciliacao([b], [i]);
  };
  // Pares sugeridos (mesmo valor, data e conta; ou sem data de pagamento com o mesmo nome). Só com aprovação.
  // Entram nos pares os internos com data de pagamento e os lançamentos manuais do app sem data (possível par, o usuário
  // confirma; ao aprovar, recebem a data do extrato). Os demais em aberto não conciliam.
  const paraPares = useMemo(() => (filtered as any[]).filter(m => m?.origem === 'extrato' || !!m?.dataPagamento || ehLancamentoManualDoApp(m)), [filtered]);
  const pares = useMemo(() => paresSugeridos(paraPares as any), [paraPares]);
  const duplicatas = useMemo(() => duplicatasAtuais(paraPares as any), [paraPares]);
  const aprovarPares = (lista: ParSugerido[]) => {
    let n = 0; const avisos: string[] = [];
    for (const p of lista) {
      const e = movimentos.find((m: any) => String(m.id) === p.extratoId); const i = movimentos.find((m: any) => String(m.id) === p.internoId);
      // Par "sem data de pagamento": o lançamento recebe a data do extrato ao vincular, então a checagem usa essa data.
      const iData = i && e && p.tipo === 'sem_pagamento' && !(i as any).dataPagamento ? { ...(i as any), dataPagamento: String((e as any).dataPagamento ?? '').slice(0, 10) } : i;
      const b = e && iData ? bloqueioDeData([iData as any], [e as any]) : null;
      if (b) { toast.error(b.mensagem); continue; }
      const r = vincular(p.extratoId, p.internoId);
      if (r.ok) { updateMovimento(p.internoId, { conciliadoPor: usuarioNome ?? undefined, conciliadoEm: new Date().toISOString() }); n++; if (r.aviso) avisos.push(r.aviso); }
    }
    if (!n) return;
    toast.success(`${formatNumber(n)} par(es) conciliado(s) sem criar lançamentos.`);
    if (avisos.length) toast.info(avisos.join('; '));
  };

  const valorComSinal = (m: any) => (isReceita(m) ? 1 : -1) * valorLancamento(m);
  const usuarioNome = useNomeUsuario();
  const abrirEdicao = (m: any) => {
    if (!m || marcadosInterno.has(String(m.id))) return;
    setDetalheExtratoId(null);
    setEditandoId(String(m.id));
    setEditForm(formularioDeEdicao(m, empresaSelecionada, podeResumo));
  };
  const abrirDetalheExtrato = (m: any) => {
    if (!m || marcadosBanco.has(String(m.id))) return;
    setDetalheExtratoId(String(m.id));
  };
  const fecharEdicao = () => { setEditandoId(null); setEditForm({}); };
  // Grava com releitura e conferência de versão (gravarPagamentoDoLote); a auditoria do banco registra antes e depois.
  const gravarComVersao = async (id: string, campos: Partial<Movimento>): Promise<Movimento | null> => {
    const [salvo] = await gravarPagamentoDoLote([{ id, campos }]);
    if (salvo) aplicarMovimentos([salvo]);
    return salvo ?? null;
  };
  const salvarEdicao = async () => {
    const id = editandoId;
    if (!id || salvandoEdicao) return;
    const original: any = lancamentoEditado;
    if (!original) { toast.error('Lançamento não encontrado. Atualize a tela.'); return; }
    setSalvandoEdicao(true);
    try {
      if (jaConciliado(original)) {
        // Conciliado: só classificação e plano (status, valor, conciliadoCom, vinculadoA e valorOriginal não mudam).
        const inicial = formularioDeEdicao(original, empresaSelecionada, podeResumo);
        const outros = Object.keys({ ...inicial, ...editForm }).filter(k => !['classificacao', 'planoContas'].includes(k) && JSON.stringify(inicial[k] ?? '') !== JSON.stringify(editForm[k] ?? ''));
        if (outros.length) { toast.error(MSG_CONCILIADO_SO_PLANO); return; }
        if (editForm.classificacao === original.classificacao && editForm.planoContas === original.planoContas) { fecharEdicao(); return; }
        const r = trocaDeClassificacaoPlano(original, { classificacao: editForm.classificacao, planoContas: editForm.planoContas }, planosEdicao);
        if (r.erro !== undefined) { toast.error(r.erro); return; }
        await gravarComVersao(id, r.campos);
        toast.success('Classificação e plano alterados. A conciliação não mudou.');
        fecharEdicao();
        return;
      }
      // Classificação ou plano trocados: do catálogo e do sentido do lançamento (despesa ↔ receita não troca aqui).
      if (editForm.classificacao !== original.classificacao || editForm.planoContas !== original.planoContas) {
        const t = trocaDeClassificacaoPlano(original, { classificacao: editForm.classificacao, planoContas: editForm.planoContas }, planosEdicao);
        if (t.erro !== undefined) { toast.error(t.erro); return; }
      }
      // Não conciliado: a mesma gravação e as mesmas validações de Contas a Pagar.
      const r = prepararEdicao({ form: editForm, original, planos: planosEdicao, bancos: bancos as any, empresas: empresas as any, podeResumo, tiposReceita });
      if (r.erro !== undefined) { toast.error(r.erro); return; }
      if (r.mudouEmpresa) {
        // Troca de empresa: a mesma função do servidor de Contas a Pagar (carregada só quando usada).
        const { moverEmpresa } = await import('@/lib/correcoes-pagamentos.functions');
        const salvo = await moverEmpresa({ data: { id, empresa: r.empresa, campos: r.alteracoes } } as any);
        aplicarMovimentos([salvo as any]);
        if (tocaFichaSocio(original, salvo as any)) void acompanharFichaSocio(id);
        toast.success('Empresa do lançamento corrigida.');
      } else {
        const salvo = await gravarComVersao(id, { ...r.alteracoes, ...alteracaoDeEdicao(original, { ...original, ...r.alteracoes }, usuarioNome ?? null) });
        if (salvo && tocaFichaSocio(original, salvo)) void acompanharFichaSocio(id);
        toast.success('Lançamento salvo.');
      }
      fecharEdicao();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível salvar o lançamento.');
    } finally { setSalvandoEdicao(false); }
  };
  const atualizarEdicao = () => {
    const r = edicaoProtegida.atualizar();
    if (r.removido) { fecharEdicao(); toast.info('Este lançamento foi excluído por outra pessoa.'); }
    else if (r.mov) setEditForm(formularioDeEdicao(r.mov, empresaSelecionada, podeResumo));
  };
  // Linha do extrato: troca só de classificação e plano (sentido da linha e catálogo), conciliada ou não.
  const salvarPlanoExtrato = async (v: ClassificacaoPlano): Promise<boolean> => {
    const e: any = extratoDetalhe;
    if (!e) return false;
    const r = trocaDeClassificacaoPlano(e, v, planosEdicao);
    if (r.erro !== undefined) { toast.error(r.erro); return false; }
    try {
      await gravarComVersao(String(e.id), r.campos);
      toast.success(jaConciliado(e) ? 'Classificação e plano alterados. A conciliação não mudou.' : 'Classificação e plano alterados.');
      return true;
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Não foi possível salvar.'); return false; }
  };
  // Conciliação com regras: bloqueio de data, diferença com motivo, ajuste, valor do extrato prevalece.
  const [dialogoDif, setDialogoDif] = useState<{ banco: any[]; internos: any[]; erros: string[] } | null>(null);
  const [previa, setPrevia] = useState<{ extratos: any[]; itens: ItemPrevia[] } | null>(null);
  const aplicarPlano = (plano: ReturnType<typeof planejarConciliacao>) => {
    if (plano.novos.length) addMovimentos(plano.novos);
    for (const a of plano.alteracoes) updateMovimento(a.id, a.campos as any);
    registrarOrigemPelaConciliacao(plano.alteracoes.map(a => ({ interno: movimentos.find((m: any) => String(m.id) === String(a.id)), campos: a.campos })));
    addAtividade({ tipo: plano.totais.diferenca !== 0 ? 'ajuste' : 'aprovacao', descricao: plano.registro ?? 'Conciliação', data: new Date().toISOString().slice(0, 10), conta: 'Conciliação', quantidade: plano.alteracoes.length + plano.novos.length, status: 'Conciliado' });
    toast.success(`Conciliado: ${plano.totais.qtdBanco} do banco × ${plano.totais.qtdInterno} interno(s)${plano.novos.length ? ' + ajuste criado' : ''}.`);
    setMarcadosBanco(new Set()); setMarcadosInterno(new Set()); setSelectedBanco(null); setSelectedInterno(null); setDialogoDif(null);
  };
  const limparSelecao = () => { setMarcadosBanco(new Set()); setMarcadosInterno(new Set()); setSelectedBanco(null); setSelectedInterno(null); };
  const iniciarConciliacao = (banco: any[], internos: any[]) => {
    const bloqueio = bloqueioDeData(internos, banco);
    if (bloqueio) { toast.error(bloqueio.mensagem); return; }
    const t = totaisSelecao(banco, internos);
    if (t.diferenca !== 0) { setDialogoDif({ banco, internos, erros: [] }); return; }
    const plano = planejarConciliacao({ banco, internos, isAdmin, usuario: { nome: usuarioNome } });
    if (plano.erros.length) { toast.error(plano.erros[0]); return; }
    aplicarPlano(plano);
  };
  const confirmarDiferenca = (ajuste: AjusteDiferenca) => {
    if (!dialogoDif) return;
    const plano = planejarConciliacao({ banco: dialogoDif.banco, internos: dialogoDif.internos, ajuste, isAdmin, usuario: { nome: usuarioNome } });
    if (plano.erros.length) { setDialogoDif({ ...dialogoDif, erros: plano.erros }); return; }
    aplicarPlano(plano);
  };
  const abrirCriar = () => setPrevia({ extratos: selBanco, itens: previaCriacao(selBanco as any) });
  const confirmarCriar = (itens: ItemPrevia[]) => {
    if (!previa) return;
    try {
      const alteracoesBase = criarDoExtrato(previa.extratos, itens, { nome: usuarioNome }, [...(planoReceitas ?? []), ...(planoDespesas ?? [])]);
      // Tipo de despesa herdado só na criação do lançamento a partir da linha de saída (lembrança ou padrão do plano).
      const ctxTipo = { escolhas: tiposDespesaLembrados ?? {}, planoPadrao: planosComTipoPadrao(planoDespesas ?? []) };
      const alteracoes = alteracoesBase.map(a => {
        const extrato = previa.extratos.find((e: any) => String(e.id) === a.id) as any;
        if (!extrato || sentidoInformado(extrato) !== 'saida') return a;
        return { ...a, campos: { ...a.campos, ...camposHerdadosNovo({ ...extrato, ...a.campos }, ctxTipo) } };
      });
      for (const a of alteracoes) updateMovimento(a.id, a.campos as any);
      addAtividade({ tipo: 'aprovacao', descricao: `Lançamentos criados do extrato e conciliados por ${usuarioNome ?? 'usuário'}: ${itens.map(i => `${i.historico.slice(0, 40)} ${formatCurrency(i.valor)} (${i.plano})`).join('; ')}`, data: new Date().toISOString().slice(0, 10), conta: 'Conciliação', quantidade: alteracoes.length, status: 'Conciliado' });
      toast.success(`${alteracoes.length} lançamento(s) criado(s) do extrato e conciliado(s).`);
      setPrevia(null); setMarcadosBanco(new Set());
    } catch (e: any) { toast.error(e?.message ?? String(e)); }
  };
  const centavos = (v: number) => Math.round(v * 100) / 100;
  // Só conta o que ainda está visível e pendente (a seleção é limpa quando a lista muda).
  const selBanco = ladoBanco.filter((m: any) => marcadosBanco.has(m.id));
  const selInterno = ladoInterno.filter((m: any) => marcadosInterno.has(m.id));
  const somaSelBanco = centavos(selBanco.reduce((s: number, m: any) => s + valorComSinal(m), 0));
  const somaSelInterno = centavos(selInterno.reduce((s: number, m: any) => s + valorComSinal(m), 0));
  const diferencaSel = centavos(somaSelBanco - somaSelInterno);
  const totaisSel = totaisSelecao(selBanco as any, selInterno as any);
  // Lote com diferença: cada lançamento é casado com uma linha do banco e checado contra o limite do analista.
  const errosLimiteLote = useMemo(() => {
    if (!resumoLote || diferencaSel === 0) return [] as string[];
    if (selBanco.length + selInterno.length > TAMANHO_PARTE) return [`Com diferença, concilie até ${TAMANHO_PARTE} lançamentos por vez.`];
    const { pares, sobrasBanco, sobrasInterno } = parearLote(selBanco as any, selInterno as any);
    if (sobrasBanco.length || sobrasInterno.length) return [`${sobrasBanco.length + sobrasInterno.length} linha(s) sem par no lote: com diferença, cada lançamento precisa de uma linha do banco.`];
    return checarLimite(pares.filter(p => p.diferenca !== 0).map(p => ({ descricao: String(selInterno.find((m: any) => String(m.id) === p.internoId)?.item ?? p.internoId), diferenca: p.diferenca })), isAdmin);
  }, [resumoLote, diferencaSel, selBanco, selInterno, isAdmin]);
  const bloqueioSel = selBanco.length && selInterno.length ? bloqueioDeData(selInterno as any, selBanco as any) : null;
  const ajustarData = () => {
    if (!bloqueioSel?.dataExtrato) return;
    updateMovimento(bloqueioSel.internoId, { dataPagamento: bloqueioSel.dataExtrato });
    toast.success(`Data de pagamento ajustada para ${formatDate(bloqueioSel.dataExtrato)}.`);
  };

  const alternar = (setter: (f: (s: Set<string>) => Set<string>) => void, id: string) =>
    setter(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const marcarTodos = (setter: (s: Set<string>) => void, lista: any[], todos: boolean) => setter(todos ? new Set(lista.map(m => m.id)) : new Set());

  const abrirResumoLote = () => { setMotivoLote(''); setResumoLote(true); };
  const abrirResumoManual = () => setResumoManual(true);
  const entradasSelInterno = centavos(selInterno.filter(isReceita).reduce((s: number, m: any) => s + valorLancamento(m), 0));
  const saidasSelInterno = centavos(selInterno.filter((m: any) => !isReceita(m)).reduce((s: number, m: any) => s + valorLancamento(m), 0));

  // Envia as partes a partir de "proxima", uma por vez. Se uma parte falhar, para e guarda o ponto para continuar.
  const executar = async (inicial: Execucao) => {
    let atual: Execucao = { ...inicial, fase: 'rodando', mensagem: undefined };
    setExecucao(atual);
    while (atual.proxima < atual.partes.length) {
      const parte = atual.partes[atual.proxima];
      try {
        const r: { movimentos: any[]; ignorados: { id: string; motivo: string }[]; conciliadoPor: string; avisos?: string[] } = atual.tipo === 'manual'
          ? await marcarSemBanco({ data: { ids: parte.internoIds, lote: atual.lote } })
          : await conciliarLote({ data: { bancoIds: parte.bancoIds, internoIds: parte.internoIds, lote: atual.lote, parteDeLote: atual.partes.length > 1, confirmarDiferenca: atual.confirmarDiferenca, ...(atual.motivo ? { motivo: atual.motivo } : {}) } });
        aplicarMovimentos(r.movimentos as Movimento[]);
        if (r.avisos?.length) toast.info(`${r.avisos.length} lançamento(s) com conta alterada pela conciliação: ${r.avisos[0]}${r.avisos.length > 1 ? ' …' : ''}`);
        const banco = r.movimentos.filter((m: any) => m?.origem === 'extrato');
        const interno = r.movimentos.filter((m: any) => m?.origem !== 'extrato');
        atual = {
          ...atual,
          proxima: atual.proxima + 1,
          enviados: atual.enviados + parte.bancoIds.length + parte.internoIds.length,
          conciliados: atual.conciliados + r.movimentos.length,
          erros: [...atual.erros, ...r.ignorados],
          valorBanco: centavos(atual.valorBanco + banco.reduce((s: number, m: any) => s + valorComSinal(m), 0)),
          valorInterno: centavos(atual.valorInterno + interno.reduce((s: number, m: any) => s + valorComSinal(m), 0)),
          entradas: centavos(atual.entradas + interno.filter(isReceita).reduce((s: number, m: any) => s + valorLancamento(m), 0)),
          saidas: centavos(atual.saidas + interno.filter((m: any) => !isReceita(m)).reduce((s: number, m: any) => s + valorLancamento(m), 0)),
          conciliadoPor: r.conciliadoPor,
        };
        setExecucao(atual);
      } catch (e) {
        atual = { ...atual, fase: 'falhou', mensagem: e instanceof Error ? e.message : 'Erro desconhecido' };
        setExecucao(atual);
        return;
      }
    }
    atual = { ...atual, fase: 'concluido' };
    setExecucao(atual);
    const descricao = atual.tipo === 'manual'
      ? `Marcados como conciliados sem lado banco por ${atual.conciliadoPor} (${atual.lote}) · total ${formatCurrency(atual.valorInterno)}`
      : `Conciliação em lote ${atual.lote} por ${atual.conciliadoPor} · banco ${formatCurrency(atual.valorBanco)} · interno ${formatCurrency(atual.valorInterno)}${atual.motivo ? ` · diferença com motivo ${ROTULO_MOTIVO[atual.motivo]} (valor do extrato em cada lançamento)` : ''}`;
    addAtividade({ tipo: atual.tipo === 'manual' ? 'fechamento' : 'aprovacao', descricao: `${descricao}${atual.erros.length ? ` · ${atual.erros.length} erro(s)` : ''}`, data: new Date().toISOString().slice(0, 10), conta: 'Conciliação', quantidade: atual.conciliados, status: 'Conciliado' });
    toast.success(`${formatNumber(atual.conciliados)} lançamentos conciliados.`);
    setMarcadosBanco(new Set()); setMarcadosInterno(new Set());
  };

  const confirmarManual = () => {
    const internoIds = selInterno.map((m: any) => m.id);
    executar(novaExecucao('manual', `MANUAL-${Date.now()}`, dividirEmPartes([], internoIds), false));
  };
  const confirmarLote = () => {
    const bancoIds = selBanco.map((m: any) => m.id);
    const internoIds = selInterno.map((m: any) => m.id);
    if (diferencaSel !== 0 && (!motivoLote || errosLimiteLote.length)) return;
    executar({ ...novaExecucao('lote', `LOTE-${Date.now()}`, dividirEmPartes(bancoIds, internoIds), diferencaSel !== 0), ...(diferencaSel !== 0 ? { motivo: motivoLote as MotivoDiferenca } : {}) });
  };
  // Após falha, fechar só esconde o modal: o ponto de parada continua guardado para "Continuar".
  const fecharExecucao = () => {
    if (rodando) return;
    if (execucao?.fase !== 'falhou') setExecucao(null);
    setResumoLote(false); setResumoManual(false);
  };
  const reabrirExecucao = () => { if (execucao?.tipo === 'manual') setResumoManual(true); else setResumoLote(true); };
  const descartarExecucao = () => { if (!rodando) setExecucao(null); };

  // Linha do extrato sem lançamento planejado: abre a escolha de classificação e plano (obrigatórios) e ela mesma vira
  // o único lançamento. Lançamento interno: só aprova, como antes.
  const aprovar = (id: string) => {
    const m = movimentos.find((x: any) => String(x.id) === String(id));
    // Linha de extrato sem classificação não é aprovada sozinha: classifique antes (os pares seguem normais).
    if (aprovacaoBloqueadaSemClassificacao(m)) { toast.error(MSG_CLASSIFIQUE_ANTES); return; }
    if (m?.origem === 'extrato') { setAprovandoExtrato(m as Movimento); return; }
    updateMovimento(id, { status: 'conciliado' });
  };
  // Aprovar com a seleção atual: bloqueado se alguma linha selecionada é de extrato sem classificação.
  const bloqueioAprovarSozinha = [selectedBanco, selectedInterno].some(id => !!id && aprovacaoBloqueadaSemClassificacao((movimentos as any[]).find((x: any) => String(x.id) === String(id))));
  const confirmarExtrato = (classificacao: string, plano: string) => {
    if (!aprovandoExtrato) return;
    try {
      updateMovimento(String(aprovandoExtrato.id), aprovarSoExtrato(aprovandoExtrato as any, classificacao, plano, [...(planoReceitas ?? []), ...(planoDespesas ?? [])]) as any);
      toast.success('Linha do extrato aprovada: um lançamento pago/conciliado.');
      setAprovandoExtrato(null);
    } catch (e: any) { toast.error(e?.message ?? String(e)); }
  };
  // Rejeitar em lote: união (sem repetir) das caixas marcadas dos dois lados com as linhas clicadas. Só o pendente, sem
  // conciliação e sem vínculo, é rejeitado; o resto é pulado e avisado. Um motivo para todos; grava em blocos com
  // conferência de versão. Rejeitado sai das listas e de todos os totais (a data de pagamento fica no histórico).
  const [rejeitandoIds, setRejeitandoIds] = useState<string[] | null>(null);
  const [ignoradosRejeicao, setIgnoradosRejeicao] = useState(0);
  const [progressoRejeicao, setProgressoRejeicao] = useState<string | null>(null);
  const idsRejeicao = uniaoDeIds(marcadosBanco, marcadosInterno, selectedBanco, selectedInterno);
  const aRejeitar = (rejeitandoIds ?? []).map(id => (movimentos ?? []).find((m: any) => String(m.id) === id)).filter(Boolean) as any[];
  const abrirRejeicao = () => {
    const { elegiveis, ignorados } = separarParaRejeicao(idsRejeicao.map(id => (movimentos ?? []).find((m: any) => String(m.id) === id)));
    if (!elegiveis.length) {
      toast.info(`Nenhum lançamento pendente para rejeitar${ignorados ? ` (${ignorados} ignorado(s): conciliados, vinculados ou fora de pendente)` : ''}.`);
      return;
    }
    setIgnoradosRejeicao(ignorados);
    setRejeitandoIds(elegiveis.map(m => String(m.id)));
  };
  const confirmarRejeicao = async (motivo: string) => {
    const alvos = aRejeitar;
    setProgressoRejeicao(`0 de ${alvos.length}…`);
    try {
      const r = await rejeitarEmBlocos({
        alvos, motivo, por: usuarioNome ?? null, gravar: gravarPagamentoDoLote,
        aoGravarBloco: gravados => aplicarMovimentos(gravados),
        aoProgredir: (feitos, total) => setProgressoRejeicao(`Salvando ${feitos} de ${total}…`),
      });
      // Limpa as marcações; só o que não foi rejeitado (falha ou conflito) segue marcado para revisão.
      const naoRejeitados = new Set(r.naoRejeitados);
      setMarcadosBanco(s => new Set([...s].filter(id => naoRejeitados.has(id))));
      setMarcadosInterno(s => new Set([...s].filter(id => naoRejeitados.has(id))));
      setSelectedBanco(s => (s && naoRejeitados.has(s) ? s : null));
      setSelectedInterno(s => (s && naoRejeitados.has(s) ? s : null));
      setRejeitandoIds(null);
      if (r.rejeitados.length) toast.success(`${r.rejeitados.length} lançamento(s) rejeitado(s): fora dos totais.`);
      if (ignoradosRejeicao) toast.info(`${ignoradosRejeicao} ignorado(s): não estavam pendentes, ou estavam conciliados ou vinculados.`);
      if (r.naoRejeitados.length) toast.error(`${r.naoRejeitados.length} não rejeitado(s)${r.erro ? `: ${r.erro}` : ''}. Seguem marcados para revisão.`);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível rejeitar.'); }
    finally { setProgressoRejeicao(null); setIgnoradosRejeicao(0); }
  };

  return (
    <div className="space-y-6">
      <IndicadorCarregamento ativo={!!carregando} texto="Carregando o mês…" />
      <AlertaPlanilhaSisgp />
      <CabecalhoTela grupo="Operar" titulo="Conciliação" ajuda={<>Compare movimentos bancários com lançamentos internos.</>} contexto={carregando ? <span className="inline-flex items-center gap-1"><Loader2 className="w-3.5 h-3.5 animate-spin" /> carregando o mês…</span> : undefined} />

      <div role="tablist" aria-label="Conciliação" className="flex gap-1 border-b">
        {([['conciliar', 'Conciliar'], ['consultar', 'Consultar conciliação']] as const).map(([id, rotulo]) => (
          <button key={id} type="button" role="tab" id={`aba-conciliacao-${id}`} aria-selected={aba === id} aria-controls={`painel-conciliacao-${id}`}
            onClick={() => setAba(id)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${aba === id ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>
            {rotulo}
          </button>
        ))}
      </div>
      {aba === 'consultar' ? (
        <div role="tabpanel" id="painel-conciliacao-consultar" aria-labelledby="aba-conciliacao-consultar">
          <ConsultaConciliacao isAdmin={isAdmin} />
        </div>
      ) : (
      <div role="tabpanel" id="painel-conciliacao-conciliar" aria-labelledby="aba-conciliacao-conciliar" className="space-y-6">
      {/* Progresso da conta selecionada (contagens da própria tela) */}
      <div className="space-y-1.5" data-progresso-conciliacao>
        <p className="text-sm"><span className="font-medium">{contaFiltro === 'Todas' ? 'Todas as contas' : contaFiltro}</span> · <span className="tabular-nums text-muted-foreground">{pctConciliado}% conciliado</span></p>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Progresso da conciliação" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pctConciliado}>
          <div className="h-full rounded-full bg-positivo transition-[width] duration-300" style={{ width: `${pctConciliado}%` }} />
        </div>
      </div>

      {/* Resumo */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-amber-50 rounded-lg p-3 border border-amber-200 shadow-sm">
          <p className="text-xs text-amber-700">Pendentes</p><p className="text-lg font-bold text-amber-700">{v(pendentes.length, String)}</p>
        </div>
        <div className="bg-green-50 rounded-lg p-3 border border-green-200 shadow-sm">
          <p className="text-xs text-green-700">Conciliados</p><p className="text-lg font-bold text-green-700">{v(conciliados.length, String)}</p>
          <button type="button" onClick={() => setVerGrupos(v => !v)} aria-expanded={verGrupos} aria-controls="painel-grupos-conciliados"
            className="mt-1 text-[11px] font-medium text-green-800 underline underline-offset-2 hover:text-green-900 dark:text-green-300">
            {verGrupos ? 'Ocultar grupos' : `Ver grupos (${grupos.length})`}
          </button>
        </div>
        <div className="bg-card rounded-lg p-3 border shadow-sm">
          <p className="text-xs text-muted-foreground">Total Banco</p><p className="text-sm font-bold font-mono">{v(totalBanco)}</p>
        </div>
        <div className="bg-card rounded-lg p-3 border shadow-sm">
          <p className="text-xs text-muted-foreground">Diferença</p>
          <p className={`text-sm font-bold font-mono ${Math.abs(totalBanco - totalInterno) > 1 ? 'text-red-700' : 'text-green-700'}`}>
            {v(totalBanco - totalInterno)}
          </p>
        </div>
      </div>

      <AvisoExtratoSemVinculo linhas={extratoSemVinculo} />
      {verGrupos && <PainelGruposConciliados grupos={grupos} onAbrirLancamento={abrirEdicao} onAbrirExtrato={abrirDetalheExtrato} isAdmin={isAdmin} />}

      {/* Filtros: conta, dia e data de referência */}
      <div role="group" aria-label="Conta" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {['Todas', ...contasOpcoes].map(nome => {
          const ativa = contaFiltro === nome;
          const qtd = pendentesPorConta.get(nome) ?? 0;
          return (
            <button key={nome} type="button" aria-pressed={ativa} onClick={() => setContaFiltro(nome)}
              className={`flex shrink-0 items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition ${ativa ? 'border-grafite bg-card font-medium text-foreground shadow-sm' : 'border-border bg-transparent text-muted-foreground hover:text-foreground'}`}>
              {nome === 'Todas' ? 'Todas as contas' : nome}{' '}
              <span className="tabular-nums text-xs text-muted-foreground" data-pendentes-conta>{qtd} pend.</span>
            </button>
          );
        })}
      </div>
      <div className="bg-card rounded-xl border shadow-sm p-4 flex flex-wrap items-end gap-4">
        <label className="text-sm flex items-center gap-2 pb-2" data-filtro-sem-classificacao>
          <input type="checkbox" checked={soSemClassificacao} onChange={e => setSoSemClassificacao(e.target.checked)} aria-label="Sem classificação" />
          Sem classificação
        </label>
        {compartilhada && <FiltroEmpresaDaConta empresa={empresaDaVisao} setEmpresa={setEmpresaDaConta} empresas={empresasFiltro} className="field min-w-[180px]" />}
        <label className="text-sm space-y-1"><span className="block">Dia</span>
          <SelectBusca value={diaFiltro} onChange={e => setDiaFiltro(e.target.value)} className="field min-w-[150px]">
            <option value="">Mês inteiro</option>
            {Array.from({ length: diasDoMes }, (_, i) => String(i + 1).padStart(2, '0')).map(d => <option key={d} value={d}>{d}/{String(mes).padStart(2, '0')}/{ano}</option>)}
          </SelectBusca>
        </label>
        <SeletorDataReferencia />
        {internas.size > 0 && <Aviso tom="info" className="text-xs">Transferências entre contas: {internas.size / 2} par(es) · {formatCurrency(totalTransferencias)} (se anulam no grupo)</Aviso>}
      </div>

      <ParesSugeridos pares={pares} duplicatas={duplicatas} isAdmin={isAdmin} aprovar={aprovarPares} mes={prefixoMes} />
      {rejeitandoIds && aRejeitar.length > 0 && <RejeitarDialog itens={aRejeitar} ignorados={ignoradosRejeicao} progresso={progressoRejeicao ?? undefined} onCancelar={() => setRejeitandoIds(null)} onConfirmar={confirmarRejeicao} />}
      <EditarLancamentoDialog m={lancamentoEditado ?? null} form={editForm} setForm={setEditForm} sentido={sentidoDoLancamento(lancamentoEditado as any)} planos={planosEdicao}
        bancos={bancos as any} empresas={empresas as any} isAdmin={isAdmin} salvando={salvandoEdicao} onSalvar={() => void salvarEdicao()} onCancelar={fecharEdicao}
        alterado={edicaoProtegida.alterado} onAtualizar={atualizarEdicao} aviso={jaConciliado(lancamentoEditado) ? AVISO_CONCILIADO_PLANO : null} />
      {extratoDetalhe && <DetalheExtrato extrato={extratoDetalhe as any} movimentos={(movimentos ?? []) as any} planoReceitas={planoReceitas ?? []} planoDespesas={planoDespesas ?? []}
        onSalvar={salvarPlanoExtrato} onFechar={() => setDetalheExtratoId(null)}
        onAbrirLancamento={id => { const m = (movimentos ?? []).find((x: any) => String(x.id) === id); if (m) { setDetalheExtratoId(null); setEditandoId(String(m.id)); setEditForm(formularioDeEdicao(m, empresaSelecionada, podeResumo)); } }} />}
      <AprovarExtratoDialog extrato={aprovandoExtrato} planoDespesas={planoDespesas ?? []} planoReceitas={planoReceitas ?? []} onFechar={() => setAprovandoExtrato(null)} onConfirmar={confirmarExtrato} />

      {/* Ações */}
      <div className="flex items-center gap-3 flex-wrap">
        <button onClick={conciliar1para1} disabled={!selectedBanco || !selectedInterno}
          className="flex items-center gap-1.5 bg-primary text-primary-foreground px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50 hover:bg-primary/90 transition">
          <Check className="w-4 h-4" /> Conciliar 1:1
        </button>
        <button onClick={() => { if (selectedBanco) aprovar(selectedBanco); if (selectedInterno) aprovar(selectedInterno); }}
          disabled={(!selectedBanco && !selectedInterno) || bloqueioAprovarSozinha}
          title={bloqueioAprovarSozinha ? MSG_CLASSIFIQUE_ANTES : undefined} data-aprovar-bloqueado={bloqueioAprovarSozinha || undefined}
          className="flex items-center gap-1.5 border border-green-300 text-green-700 px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50 hover:bg-green-50 transition">
          <Check className="w-4 h-4" /> Aprovar
        </button>
        <button onClick={abrirRejeicao} disabled={!idsRejeicao.length}
          title="Rejeita as linhas marcadas e a clicada (só pendentes, sem conciliação nem vínculo); um motivo para todas"
          className="flex items-center gap-1.5 border border-red-300 text-red-700 px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50 hover:bg-red-50 transition">
          <X className="w-4 h-4" /> {idsRejeicao.length ? `Rejeitar (${idsRejeicao.length})` : 'Rejeitar'}
        </button>
        {(
          <button onClick={abrirResumoLote} disabled={!selBanco.length || !selInterno.length || !!execucao || !!bloqueioSel}
            className="flex items-center gap-1.5 border border-primary text-primary px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50 hover:bg-primary/5 transition"
            title="Concilia a seleção no servidor; com diferença, pede o motivo e cada lançamento fica com o valor do extrato do seu par">
            <ListChecks className="w-4 h-4" /> Conciliar em lote no servidor ({selBanco.length} + {selInterno.length})
          </button>
        )}
        {isAdmin && (
          <button onClick={abrirResumoManual} disabled={!selInterno.length || !!execucao}
            className="flex items-center gap-1.5 border border-green-600 text-green-700 px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50 hover:bg-green-50 transition"
            title="Para meses já conciliados fora do sistema: marca os internos selecionados sem exigir lado banco">
            <CheckCheck className="w-4 h-4" /> Marcar como conciliado ({selInterno.length})
          </button>
        )}
        <span className="ml-auto text-xs text-muted-foreground">Passe o mouse na alça inferior e arraste para ajustar a altura: {alturaLista}px</span>
      </div>

      {isAdmin && execucao?.fase === 'falhou' && !resumoLote && !resumoManual && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-800 flex flex-wrap items-center gap-3">
          <AlertTriangle className="w-4 h-4" />
          <span>{execucao.tipo === 'manual' ? 'Marcação' : 'Conciliação'} interrompida: {formatNumber(execucao.conciliados)} de {formatNumber(execucao.totalIds)} já conciliados.</span>
          <button onClick={reabrirExecucao} className="ml-auto px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-medium">Continuar de onde parou</button>
          <button onClick={descartarExecucao} className="px-3 py-1.5 rounded-lg border border-red-300 text-xs">Descartar</button>
        </div>
      )}

      <QuadroSelecao totais={totaisSel} bloqueio={bloqueioSel} podeCriar={selBanco.length > 0 && selInterno.length === 0}
        onConciliar={() => iniciarConciliacao(selBanco, selInterno)} onCriar={abrirCriar} onAjustarData={ajustarData} onLimpar={limparSelecao} />
      {emAbertoForaQtd > 0 && <p className="text-xs text-muted-foreground">{formatNumber(emAbertoForaQtd)} lançamento(s) em aberto (sem data de pagamento, não enviados nem aprovados) ficam fora da conciliação; seguem em Contas a Pagar e no Calendário.</p>}
      {dialogoDif && <DialogoDiferenca totais={totaisSelecao(dialogoDif.banco, dialogoDif.internos)} umParaUm={dialogoDif.banco.length === 1 && dialogoDif.internos.length === 1}
        internos={dialogoDif.internos.map((m: any) => ({ id: String(m.id), item: String(m.item ?? m.id), valor: valorLancamento(m) }))} isAdmin={isAdmin}
        planoDespesas={planoDespesas ?? []} planoReceitas={planoReceitas ?? []} erros={dialogoDif.erros} onCancelar={() => setDialogoDif(null)} onConfirmar={confirmarDiferenca} />}
      {previa && <DialogoCriarDoExtrato itens={previa.itens} planoDespesas={planoDespesas ?? []} planoReceitas={planoReceitas ?? []} onCancelar={() => setPrevia(null)} onConfirmar={confirmarCriar} />}

      {/* Split view */}
      <div id="concilia-split" className="grid grid-cols-1 lg:grid-cols-[var(--divisao)_8px_var(--restante)] gap-0 items-stretch" style={{ '--divisao': `${divisao}%`, '--restante': `${100 - divisao}%` } as CSSProperties}>
        {/* Lado Banco */}
        <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
          <div className="px-4 py-2.5 border-b bg-muted/30">
            <h3 className="text-sm font-semibold flex flex-wrap gap-x-3">Extrato do banco · {formatNumber(ladoBanco.length)} {plural(ladoBanco.length, 'pendente', 'pendentes')}<span className="font-normal text-xs text-muted-foreground" data-marcados-banco>{selBanco.length} marcada(s) · {formatCurrency(somaSelBanco)}</span></h3>
          </div>
          <div className="overflow-auto" style={{ height: `${alturaLista}px` }}>
            <table className="tabela w-full text-xs">
              <thead className="bg-muted/50 sticky top-0">
                <tr>{<th className="py-2 px-2 w-8"><input type="checkbox" aria-label="Marcar todos do lado banco" checked={ladoBanco.length > 0 && selBanco.length === ladoBanco.length} onChange={e => marcarTodos(setMarcadosBanco, ladoBanco, e.target.checked)} /></th>}<th className="text-left py-2 px-2">Data</th><th className="text-left py-2 px-2">Histórico</th><th className="text-right py-2 px-2">Valor</th><th className="text-center py-2 px-2">Status</th></tr>
              </thead>
              <tbody>
                {ladoBanco.slice(0, limiteBanco).map((m: any) => (
                  <tr key={m.id} onClick={() => setSelectedBanco(m.id)} onDoubleClick={() => abrirDetalheExtrato(m)} data-linha-banco={m.id}
                    title="Clique duplo: detalhes da linha do extrato"
                    className={`border-t border-border/50 cursor-pointer transition ${selectedBanco === m.id ? 'bg-[hsl(var(--positivo)/0.08)]' : aClassificarDe(m) ? 'bg-amber-50 dark:bg-amber-500/10' : 'hover:bg-muted/30'}`} data-a-classificar={aClassificarDe(m) || undefined}>
                    {<td className="py-2 px-2" onClick={e => e.stopPropagation()}><input type="checkbox" aria-label="Marcar lançamento do banco" checked={marcadosBanco.has(m.id)} onChange={() => alternar(setMarcadosBanco, m.id)} /></td>}
                    <td className="py-2 px-2 font-mono text-muted-foreground" title={`Lançamento ${formatDate(m.dataLancamento)} · Pagamento ${formatDate(m.dataPagamento)}`}>{formatDate(dataDeReferencia(m, dataReferencia))}</td>
                    <td className="py-2 px-2"><div className="max-w-[360px] whitespace-normal break-words line-clamp-3" title={m.item || '-'}>{m.item || '-'}</div><span className="block text-[10px] text-muted-foreground">Extrato</span></td>
                    <td className={`py-2 px-2 text-right font-mono tabular-nums ${isReceita(m) ? 'text-positivo' : 'text-negativo'}`}>{formatCurrency(m.valor)}</td>
                    <td className="py-2 px-2 text-center"><span className="px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-700 text-[10px]">Pendente</span></td>
                  </tr>
                ))}
                {ladoBanco.length > limiteBanco && <tr><td colSpan={5} className="py-2 text-center"><button type="button" onClick={() => setLimiteBanco(l => l + LINHAS_POR_VEZ)} className="text-xs text-primary hover:underline">Mostrando {formatNumber(limiteBanco)} de {formatNumber(ladoBanco.length)} · mostrar mais {formatNumber(Math.min(LINHAS_POR_VEZ, ladoBanco.length - limiteBanco))}</button></td></tr>}
                {ladoBanco.length === 0 && <tr><td colSpan={5} className="p-0"><EstadoVazio tudoCerto titulo={contaFiltro === 'Todas' ? 'Tudo conciliado neste mês' : `Tudo conciliado nesta conta`} texto="Nenhum movimento do extrato pendente." className="py-6" /></td></tr>}
              </tbody>
            </table>
          </div>
          <div onPointerDown={e => { e.preventDefault(); arrastandoAltura.current = true; inicioY.current = e.clientY; inicioAltura.current = alturaLista; }} className="group flex h-5 cursor-row-resize items-center justify-center border-t border-border bg-muted/30 hover:bg-red-50" title="Arraste para aumentar ou diminuir a altura">
            <ChevronsUpDown className="h-4 w-4 text-muted-foreground opacity-40 group-hover:text-red-500 group-hover:opacity-100" />
          </div>
        </div>

        <div role="separator" aria-label="Arraste para redimensionar os painéis" onPointerDown={e => { e.preventDefault(); arrastando.current = true; }} className="hidden lg:block cursor-col-resize bg-border hover:bg-primary transition-colors" title="Arraste para aumentar ou diminuir os painéis" />

        {/* Lado Interno */}
        <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
          <div className="px-4 py-2.5 border-b bg-muted/30">
            <h3 className="text-sm font-semibold flex flex-wrap gap-x-3">Lançamentos do app · {formatNumber(ladoInterno.length)} {plural(ladoInterno.length, 'pendente', 'pendentes')}<span className="font-normal text-xs text-muted-foreground" data-marcados-interno>{selInterno.length} marcado(s) · {formatCurrency(somaSelInterno)}</span>
              <label className="font-normal text-xs flex items-center gap-1 ml-auto"><input type="checkbox" checked={soBaixadasIxc} onChange={e => setSoBaixadasIxc(e.target.checked)} aria-label={ROTULO_BAIXADA_IXC} /> {ROTULO_BAIXADA_IXC}</label></h3>
          </div>
          <div className="overflow-auto" style={{ height: `${alturaLista}px` }}>
            <table className="tabela w-full min-w-[860px] text-xs" aria-label="Lado interno">
              <thead className="bg-muted/50 sticky top-0">
                <tr>{<th className="py-2 px-2 w-8"><input type="checkbox" aria-label="Marcar todos do lado interno" checked={ladoInterno.length > 0 && selInterno.length === ladoInterno.length} onChange={e => marcarTodos(setMarcadosInterno, ladoInterno, e.target.checked)} /></th>}<th className="text-left py-2 px-2">Data</th><th className="text-left py-2 px-2">Histórico</th><th className="text-left py-2 px-2">Empresa</th><th className="text-left py-2 px-2">Filial</th><th className="text-left py-2 px-2">Conta</th><th className="text-left py-2 px-2">Classificação</th><th className="text-right py-2 px-2 sticky right-0 bg-muted">Valor</th></tr>
              </thead>
              <tbody>
                {ladoInterno.slice(0, limiteInterno).map((m: any) => (
                  <tr key={m.id} onClick={() => setSelectedInterno(m.id)} onDoubleClick={() => abrirEdicao(m)} data-linha-interno={m.id}
                    title="Clique duplo: editar o lançamento"
                    className={`border-t border-border/50 cursor-pointer transition ${selectedInterno === m.id ? 'bg-[hsl(var(--positivo)/0.08)]' : 'hover:bg-muted/30'}`}>
                    {<td className="py-2 px-2" onClick={e => e.stopPropagation()}><input type="checkbox" aria-label="Marcar lançamento interno" checked={marcadosInterno.has(m.id)} onChange={() => alternar(setMarcadosInterno, m.id)} /></td>}
                    <td className="py-2 px-2 font-mono text-muted-foreground" title={`Lançamento ${formatDate(m.dataLancamento)} · Pagamento ${formatDate(m.dataPagamento)}`}>{formatDate(dataDeReferencia(m, dataReferencia))}</td>
                    <td className="py-2 px-2"><div className="max-w-[360px] whitespace-normal break-words line-clamp-3" title={m.item || '-'}>{m.item || '-'}<span className="ml-1.5 text-[10px] text-muted-foreground">{origemCurta(m)}</span></div>{retiradaSocioPendente(m) && <span className="mt-0.5 block text-[10px] text-primary" data-retirada-socio>Vincular ao título pendente evita duplicar</span>}{baixadaNoIxcFaltaConciliar(m) && <span className="mt-0.5 inline-block text-[10px] px-1.5 py-0.5 rounded-full bg-sky-50 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300 whitespace-nowrap" data-selo-baixada-ixc>{ROTULO_BAIXADA_IXC}</span>}</td>
                    <td className="py-2 px-2 whitespace-nowrap" data-col="empresa">{m.empresaNome || '—'}</td>
                    <td className="py-2 px-2" data-col="filial"><div className="max-w-[160px] truncate" title={m.filial || ''}>{m.filial || '—'}</div></td>
                    <td className="py-2 px-2" data-col="conta"><div className="max-w-[180px] truncate" title={m.banco || ''}>{m.banco || '—'}</div></td>
                    <td className="py-2 px-2">{aClassificarDe(m) ? <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-900 font-medium">{classificacaoExibida(m)}</span> : (m.classificacao || '—')}{internas.has(m.id) && <span className="ml-1 text-[10px] px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600 whitespace-nowrap" title="Transferência entre contas do grupo: a saída e a entrada se anulam">⇄ entre contas</span>}</td>
                    <td className={`py-2 px-2 text-right font-mono tabular-nums sticky right-0 bg-card ${isReceita(m) ? 'text-positivo' : 'text-negativo'}`}>{formatCurrency(m.valor)}</td>
                  </tr>
                ))}
                {ladoInterno.length > limiteInterno && <tr><td colSpan={8} className="py-2 text-center"><button type="button" onClick={() => setLimiteInterno(l => l + LINHAS_POR_VEZ)} className="text-xs text-primary hover:underline">Mostrando {formatNumber(limiteInterno)} de {formatNumber(ladoInterno.length)} · mostrar mais {formatNumber(Math.min(LINHAS_POR_VEZ, ladoInterno.length - limiteInterno))}</button></td></tr>}
                {ladoInterno.length === 0 && <tr><td colSpan={8} className="py-6 text-center text-muted-foreground">{carregando ? 'Carregando…' : erroPeriodo ? 'Não foi possível carregar os lançamentos (veja o aviso acima).' : 'Nenhum lançamento pendente'}</td></tr>}
              </tbody>
            </table>
          </div>
          <div onPointerDown={e => { e.preventDefault(); arrastandoAltura.current = true; inicioY.current = e.clientY; inicioAltura.current = alturaLista; }} className="group flex h-5 cursor-row-resize items-center justify-center border-t border-border bg-muted/30 hover:bg-red-50" title="Arraste para aumentar ou diminuir a altura">
            <ChevronsUpDown className="h-4 w-4 text-muted-foreground opacity-40 group-hover:text-red-500 group-hover:opacity-100" />
          </div>
        </div>
      </div>

      {resumoLote && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => !execucao && setResumoLote(false)}>
          <div className="bg-card rounded-xl border shadow-lg w-full max-w-md p-5 space-y-4" onClick={e => e.stopPropagation()} role="dialog" aria-label="Conciliar selecionados">
            <h2 className="font-display font-semibold text-lg flex items-center gap-2"><ListChecks className="w-5 h-5 text-primary" /> Conciliar selecionados</h2>
            {execucao?.tipo === 'lote' ? <PainelExecucao execucao={execucao} onContinuar={() => executar(execucao)} onFechar={fecharExecucao} /> : <>
            <table className="w-full text-sm">
              <tbody>
                <tr className="border-b"><td className="py-2">Lado banco</td><td className="py-2 text-right">{selBanco.length} lanç.</td><td className="py-2 text-right font-mono">{formatCurrency(somaSelBanco)}</td></tr>
                <tr className="border-b"><td className="py-2">Lado interno</td><td className="py-2 text-right">{selInterno.length} lanç.</td><td className="py-2 text-right font-mono">{formatCurrency(somaSelInterno)}</td></tr>
                <tr className="font-semibold"><td className="py-2">Diferença</td><td /><td className={`py-2 text-right font-mono ${diferencaSel === 0 ? 'text-green-700' : 'text-red-700'}`}>{formatCurrency(diferencaSel)}</td></tr>
              </tbody>
            </table>
            {diferencaSel === 0
              ? <p className="text-sm text-green-700 flex items-center gap-2"><Check className="w-4 h-4" /> Os totais batem.</p>
              : <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-800 space-y-2">
                  <p className="flex gap-2"><AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" /> Os totais não batem ({formatCurrency(diferencaSel)}). Cada lançamento será casado com uma linha do banco e ficará com o valor dela (o original fica guardado). Limite do analista: {formatCurrency(LIMITE_DIFERENCA_ANALISTA)} por lançamento.</p>
                  <label className="block space-y-1"><span>Motivo (obrigatório)</span>
                    <SelectBusca value={motivoLote} onChange={e => setMotivoLote(e.target.value as MotivoDiferenca)} className="field w-full" aria-label="Motivo da diferença do lote">
                      <option value="">Escolha…</option>{(Object.keys(ROTULO_MOTIVO) as MotivoDiferenca[]).map(m => <option key={m} value={m}>{ROTULO_MOTIVO[m]}</option>)}
                    </SelectBusca>
                  </label>
                  {errosLimiteLote.length > 0 && <ul className="list-disc ml-5" data-erros-lote>{errosLimiteLote.map(e => <li key={e}>{e}</li>)}</ul>}
                </div>}
            {selBanco.length + selInterno.length > TAMANHO_PARTE && <p className="text-xs text-muted-foreground">A seleção será gravada em {Math.ceil((selBanco.length + selInterno.length) / TAMANHO_PARTE)} partes de até {TAMANHO_PARTE} lançamentos.</p>}
            <div className="flex justify-end gap-2">
              <button onClick={() => setResumoLote(false)} className="px-4 py-2 rounded-lg border text-sm">Cancelar</button>
              <button onClick={confirmarLote} disabled={diferencaSel !== 0 && (!motivoLote || errosLimiteLote.length > 0)} className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium disabled:opacity-50 flex items-center gap-2">
                Conciliar {formatNumber(selBanco.length + selInterno.length)} lançamentos
              </button>
            </div>
            </>}
          </div>
        </div>
      )}

      {resumoManual && isAdmin && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => !execucao && setResumoManual(false)}>
          <div className="bg-card rounded-xl border shadow-lg w-full max-w-md p-5 space-y-4" onClick={e => e.stopPropagation()} role="dialog" aria-label="Marcar como conciliado">
            <h2 className="font-display font-semibold text-lg flex items-center gap-2"><CheckCheck className="w-5 h-5 text-green-700" /> Marcar como conciliado</h2>
            {execucao?.tipo === 'manual' ? <PainelExecucao execucao={execucao} onContinuar={() => executar(execucao)} onFechar={fecharExecucao} /> : <>
            <p className="text-sm text-muted-foreground">Os lançamentos internos selecionados serão marcados como conciliados <strong>sem lado banco</strong>. Use só para períodos já conciliados fora do sistema. Ficam registrados quem marcou e quando.</p>
            <table className="w-full text-sm">
              <tbody>
                <tr className="border-b"><td className="py-2">Lançamentos selecionados</td><td className="py-2 text-right font-mono">{formatNumber(selInterno.length)}</td></tr>
                <tr className="border-b"><td className="py-2">Entradas</td><td className="py-2 text-right font-mono text-green-700">{formatCurrency(entradasSelInterno)}</td></tr>
                <tr className="border-b"><td className="py-2">Saídas</td><td className="py-2 text-right font-mono text-red-700">{formatCurrency(saidasSelInterno)}</td></tr>
                <tr className="font-semibold"><td className="py-2">Total (entradas − saídas)</td><td className="py-2 text-right font-mono">{formatCurrency(somaSelInterno)}</td></tr>
              </tbody>
            </table>
            {selInterno.length > TAMANHO_PARTE && <p className="text-xs text-muted-foreground">A seleção será gravada em {Math.ceil(selInterno.length / TAMANHO_PARTE)} partes de até {TAMANHO_PARTE} lançamentos.</p>}
            <div className="flex justify-end gap-2">
              <button onClick={() => setResumoManual(false)} className="px-4 py-2 rounded-lg border text-sm">Cancelar</button>
              <button onClick={confirmarManual} className="px-4 py-2 rounded-lg bg-green-700 text-white text-sm font-medium flex items-center gap-2">
                Confirmar {formatNumber(selInterno.length)} lançamento(s)
              </button>
            </div>
            </>}
          </div>
        </div>
      )}
      </div>
      )}
    </div>
  );
}

/** Pares extrato × planilha para aprovar (um a um, ou em lote só os exatamente iguais) e a lista de duplicatas atuais.
 *  Nada é mesclado sem aprovação; nada é apagado. */
function ParesSugeridos({ pares, duplicatas, isAdmin, aprovar, mes }: { pares: ParSugerido[]; duplicatas: ReturnType<typeof duplicatasAtuais>; isAdmin: boolean; aprovar: (p: ParSugerido[]) => void; mes: string }) {
  // Escolha do lançamento nos "possíveis pares" (mais de um candidato): extratoId → id do lançamento.
  const [escolhas, setEscolhas] = useState<Record<string, string>>({});
  // Recusar só esconde o par nesta tela (não grava nada no banco); some ao recarregar.
  const [recusados, setRecusados] = useState<Set<string>>(() => new Set());
  const [verTodas, setVerTodas] = useState(false);
  const visiveis = pares.filter(p => !recusados.has(p.extratoId));
  if (!pares.length) return null;
  const unicos = visiveis.filter(p => p.unico);
  const LIMITE_INICIAL = 5;
  const mostrados = verTodas ? visiveis : visiveis.slice(0, LIMITE_INICIAL);
  const rotuloPar = (p: ParSugerido) => p.unico ? 'Exato' : p.contaDiferente ? 'Conta diferente' : p.tipo === 'exato' ? 'Possível par' : 'Sem data de pagamento';
  const tomPar = (p: ParSugerido): TomStatus => p.unico ? 'positivo' : p.contaDiferente ? 'negativo' : p.tipo === 'exato' ? 'alerta' : 'neutro';
  const comEscolha = (p: ParSugerido): ParSugerido => ({ ...p, internoId: escolhas[p.extratoId] ?? p.internoId });
  const csv = () => {
    const cel = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const doc = (d: any) => [d.idTransacao && `ID ${d.idTransacao}`, d.codPg && `COD PG ${d.codPg}`, d.nf && `NF ${d.nf}`, d.documento && `DOC ${d.documento}`].filter(Boolean).join(' ');
    const linhas = [['Conta', 'Data', 'Valor', 'Documento do banco', 'Classificação (planilha)', 'Classificação (extrato)', 'Histórico (planilha)', 'Histórico (extrato)', 'Id planilha', 'Id extrato'],
      ...duplicatas.map(d => [d.banco, d.data, d.valor.toFixed(2).replace('.', ','), doc(d.documentoBanco), d.classificacaoApp, d.classificacaoBanco || '(sem)', d.historicoApp, d.historicoBanco, d.internoId, d.extratoId])];
    const url = URL.createObjectURL(new Blob(['\ufeff' + linhas.map(l => l.map(cel).join(';')).join('\n')], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a'); a.href = url; a.download = `duplicatas_${mes}.csv`; a.click(); URL.revokeObjectURL(url);
  };
  return (
    <section className="bg-card rounded-xl border shadow-sm" aria-label="Pares sugeridos">
      <div className="flex flex-wrap items-center gap-2 border-b p-4">
        <h2 className="font-display font-semibold">Sugestões para conferir · {formatNumber(visiveis.length)}</h2>
        <button type="button" onClick={csv} className="ml-auto rounded-lg border px-3 py-1.5 text-xs">Baixar lista de duplicatas (CSV)</button>
      </div>
      <div className="space-y-3 p-4">
        <p className="text-sm text-muted-foreground">Importações do SISGP e do IXC só sugerem o par. Nada é conciliado sem você aprovar.</p>
        {isAdmin && unicos.length > 0 && (
          <button type="button" onClick={() => aprovar(unicos)} className="text-sm font-medium text-primary underline underline-offset-2">Aprovar os {formatNumber(unicos.length)} pares com um só candidato</button>
        )}
        {visiveis.length === 0 ? null : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3" aria-label="Pares sugeridos extrato e planilha">
          {mostrados.map(p => (
            <li key={p.extratoId} className="flex flex-col gap-2 rounded-lg border p-3 text-sm" data-par={p.tipo} title={p.motivo}>
              <div className="flex items-center justify-between gap-2">
                <StatusPonto tom={tomPar(p)} texto={rotuloPar(p)} />
                <span className="text-xs tabular-nums text-muted-foreground">{formatDate(p.data)}</span>
              </div>
              <p className="font-mono text-right tabular-nums">{formatCurrency(p.valor)}</p>
              <div className="space-y-1 text-xs">
                {p.unico ? (
                  <p className="truncate"><span className="text-muted-foreground">Planilha: </span><span title={p.historicoApp}>{p.historicoApp}</span></p>
                ) : (
                  <label className="block space-y-1"><span className="text-muted-foreground">Lançamento da planilha</span>
                    <SelectBusca value={escolhas[p.extratoId] ?? p.internoId} onChange={e => setEscolhas(x => ({ ...x, [p.extratoId]: e.target.value }))} className="field w-full py-1 text-xs" aria-label={`Lançamento para ${p.extratoId}`}>
                      {p.alternativas.map(a => <option key={a.id} value={a.id}>{a.historico}{a.plano ? ` · ${a.plano}` : ''}</option>)}
                    </SelectBusca>
                  </label>
                )}
                <p className="truncate"><span className="text-muted-foreground">Extrato: </span><span title={p.historicoBanco}>{p.historicoBanco}</span></p>
              </div>
              <div className="mt-auto flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setRecusados(r => new Set(r).add(p.extratoId))} className="rounded-lg border px-2.5 py-1 text-xs" aria-label={`Recusar par ${p.extratoId}`}>Recusar</button>
                <button type="button" onClick={() => aprovar([comEscolha(p)])} className="rounded-lg bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground" aria-label={`Aprovar par ${p.extratoId}`}>Aprovar</button>
              </div>
            </li>
          ))}
        </ul>
        )}
        {visiveis.length > LIMITE_INICIAL && (
          <button type="button" onClick={() => setVerTodas(v => !v)} aria-expanded={verTodas} className="text-xs font-medium text-primary underline underline-offset-2">
            {verTodas ? 'Mostrar menos' : `Ver todas as ${formatNumber(visiveis.length)}`}
          </button>
        )}
      </div>
    </section>
  );
}

/** Aviso no painel "Conciliados": linha do extrato conciliada sem vínculo e com valor (dobra o total do mês). Some sozinho
 *  quando não há nenhuma; aparece na hora se acontecer de novo. */
export function AvisoExtratoSemVinculo({ linhas }: { linhas: { id?: unknown; item?: unknown; valor?: unknown; banco?: unknown; conciliadoCom?: unknown }[] }) {
  if (!linhas.length) return null;
  const total = linhas.reduce((soma, l) => soma + Math.abs(Number(l.valor) || 0), 0);
  return (
    <Aviso tom="alerta" role="alert" data-aviso-extrato-sem-vinculo className="rounded border p-3 text-xs space-y-1">
      <p className="font-semibold text-amber-900 dark:text-amber-200">
        {linhas.length} linha(s) do extrato conciliada(s) em lote/grupo sem vínculo: o valor conta duas vezes no total do mês ({formatCurrency(total)}).
      </p>
      <p className="text-amber-800 dark:text-amber-300">A linha deveria ficar com valor zero e vinculada ao lançamento. Confira antes de fechar o mês.</p>
      <ul className="list-disc pl-4">
        {linhas.slice(0, 20).map(l => <li key={String(l.id)} data-linha-sem-vinculo={String(l.id)}>
          {String(l.item ?? l.id)} · {String(l.banco ?? '')} · {formatCurrency(Number(l.valor) || 0)} · conciliada em lote/grupo sem vínculo · código <span className="font-mono" data-codigo-lote>{String(l.conciliadoCom ?? '')}</span>
        </li>)}
      </ul>
    </Aviso>
  );
}

/** Painel do cartão "Conciliados": grupos CONC-… do mês (com os filtros da tela). Ao expandir: lançamentos do grupo,
 *  linha(s) do extrato e a soma, o valor do extrato e a diferença. Só com os dados já carregados. */
function PainelGruposConciliados({ grupos, onAbrirLancamento, onAbrirExtrato, isAdmin = false }: { grupos: GrupoConciliado[]; onAbrirLancamento?: (m: any) => void; onAbrirExtrato?: (m: any) => void; isAdmin?: boolean }) {
  const { quem } = useNomesUsuarios(grupos.map(g => g.conciliadoPor), grupos.some(g => g.conciliadoPor));
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const alternar = (codigo: string) => setAbertos(a => { const n = new Set(a); if (n.has(codigo)) n.delete(codigo); else n.add(codigo); return n; });
  const sinal = (v: number) => <span className={v >= 0 ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400'}>{formatCurrency(v)}</span>;
  return (
    <section id="painel-grupos-conciliados" aria-label="Grupos conciliados" className="bg-card rounded-xl border shadow-sm overflow-hidden">
      <div className="px-4 py-2.5 border-b bg-muted/30">
        <h3 className="text-sm font-semibold text-green-800 dark:text-green-300">Grupos conciliados ({formatNumber(grupos.length)})</h3>
        <p className="text-xs text-muted-foreground">Conciliações feitas na tela (CONC-…): vários lançamentos ligados a linha(s) do extrato. Valor do extrato = valor original da linha do banco.</p>
      </div>
      {grupos.length === 0 && <p className="px-4 py-6 text-sm text-center text-muted-foreground">Nenhum grupo conciliado neste mês com os filtros atuais.</p>}
      <ul className="divide-y">
        {grupos.map(g => {
          const aberto = abertos.has(g.codigo);
          return (
            <li key={g.codigo} data-grupo={g.codigo}>
              <button type="button" onClick={() => alternar(g.codigo)} aria-expanded={aberto}
                className="w-full px-4 py-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-left text-xs hover:bg-muted/40">
                <span className="font-mono text-muted-foreground">{aberto ? '▾' : '▸'} {g.codigo}</span>
                <span className="font-mono">{g.data ? formatDate(g.data) : '—'}</span>
                <span className="truncate max-w-[280px]">{g.extratos[0]?.banco || g.lancamentos[0]?.banco || '—'}</span>
                <span>{formatNumber(g.lancamentos.length)} lançamento(s) · {formatNumber(g.extratos.length)} linha(s) do extrato</span>
                <span className="ml-auto font-mono">Extrato {sinal(g.valorExtrato)}</span>
                {g.diferenca !== 0 && <span className="font-mono text-amber-800 dark:text-amber-300" data-diferenca>dif. {formatCurrency(g.diferenca)}</span>}
                {g.incompleto && <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300" data-incompleto>grupo incompleto neste mês</span>}
              </button>
              {aberto && (
                <div className="px-4 pb-3 space-y-3">
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs" aria-label={`Lançamentos do grupo ${g.codigo}`}>
                      <thead className="bg-muted/50"><tr><th className="text-left p-1.5">Data</th><th className="text-left p-1.5">Descrição</th><th className="text-left p-1.5">Empresa</th><th className="text-left p-1.5">Filial</th><th className="text-left p-1.5">Classificação</th><th className="text-right p-1.5">Valor</th></tr></thead>
                      <tbody>{g.lancamentos.map(m => (
                        <tr key={String(m.id)} className="border-t cursor-pointer hover:bg-muted/30" data-lancamento={String(m.id)} onDoubleClick={() => onAbrirLancamento?.(m)} title="Clique duplo: editar classificação e plano">
                          <td className="p-1.5 font-mono whitespace-nowrap">{formatDate(m.dataPagamento || m.dataLancamento)}</td>
                          <td className="p-1.5"><div className="max-w-[320px] break-words">{m.item || '—'}</div></td>
                          <td className="p-1.5">{m.empresaNome || '—'}</td>
                          <td className="p-1.5">{m.filial || '—'}</td>
                          <td className="p-1.5">{m.classificacao || '—'}</td>
                          <td className="p-1.5 text-right font-mono whitespace-nowrap">{sinal(valorComSinalRegra(m))}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs" aria-label={`Extrato do grupo ${g.codigo}`}>
                      <thead className="bg-muted/50"><tr><th className="text-left p-1.5">Data</th><th className="text-left p-1.5">Descrição (extrato)</th><th className="text-left p-1.5">Banco</th><th className="text-right p-1.5">Valor</th></tr></thead>
                      <tbody>{g.extratos.length ? g.extratos.map(e => (
                        <tr key={String(e.id)} className="border-t cursor-pointer hover:bg-muted/30" data-extrato={String(e.id)} onDoubleClick={() => onAbrirExtrato?.(e)} title="Clique duplo: detalhes da linha do extrato">
                          <td className="p-1.5 font-mono whitespace-nowrap">{formatDate(e.dataPagamento || e.dataLancamento)}</td>
                          <td className="p-1.5"><div className="max-w-[360px] break-words">{e.historicoBanco || e.item || '—'}</div></td>
                          <td className="p-1.5">{e.banco || '—'}</td>
                          <td className="p-1.5 text-right font-mono whitespace-nowrap">{sinal(valorDoBancoNoGrupo(e))}</td>
                        </tr>
                      )) : <tr><td colSpan={4} className="p-1.5 text-muted-foreground">Linha do extrato fora da carga deste mês.</td></tr>}</tbody>
                    </table>
                  </div>
                  <dl className="grid grid-cols-3 gap-2 text-xs" data-totais>
                    <div><dt className="text-muted-foreground">Soma dos lançamentos</dt><dd className="font-mono font-semibold" data-soma>{formatCurrency(g.somaLancamentos)}</dd></div>
                    <div><dt className="text-muted-foreground">Valor do extrato</dt><dd className="font-mono font-semibold" data-valor-extrato>{formatCurrency(g.valorExtrato)}</dd></div>
                    <div><dt className="text-muted-foreground">Diferença</dt><dd className={`font-mono font-semibold ${g.diferenca ? 'text-amber-800 dark:text-amber-300' : 'text-green-700 dark:text-green-400'}`} data-dif>{formatCurrency(g.diferenca)}</dd></div>
                  </dl>
                  {g.incompleto && <p className="text-[11px] text-amber-800 dark:text-amber-300">Grupo incompleto neste mês: algum lançamento ou linha do extrato do grupo tem data em outro mês e não foi carregado. A soma e a diferença acima são só do que está carregado.</p>}
                  {(g.conciliadoPor || g.conciliadoEm) && <p className="text-[11px] text-muted-foreground">Conciliado{g.conciliadoPor ? ` por ${quem(g.conciliadoPor)}` : ''}{g.conciliadoEm ? ` em ${formatDate(g.conciliadoEm)}` : ''}.</p>}
                  {/* Ponto de partida: um lançamento do grupo (não o ajuste AJ-…); o servidor relê o grupo inteiro. */}
                  {isAdmin && (() => {
                    const ponto = g.lancamentos.find(m => !String(m.id).startsWith('AJ-')) ?? g.lancamentos[0];
                    return isAdmin && ponto ? <div className="flex justify-end"><DesfazerConciliacao id={String(ponto.id)} isAdmin={isAdmin} variante="texto" /></div> : null;
                  })()}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
