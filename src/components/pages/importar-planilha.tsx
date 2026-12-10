'use client';

import { lerPorChave } from '@/lib/leitura-por-chave';
import { SelectBusca } from '@/components/select-busca';
import { CampoClassificacaoPlano } from '@/components/campo-classificacao-plano';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { carregarFichas, gravarCreditosDeFicha, retiradaEhDoSocio } from '@/lib/fichas';
import { ehRetirada, limparCacheRetiradas } from '@/lib/retiradas';
import { ehContaFicha, SOCIOS } from '@/lib/socios';
import { useServerFn } from '@tanstack/react-start';
import { FileSpreadsheet, Upload, CheckCircle, AlertTriangle, X, Loader2, Download, RotateCcw, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { empresasDoCadastro, filiaisOficiais, grupoDaEmpresa, MOTIVO_NAO_CADASTRADA } from '@/lib/cadastro-empresa-filial';
import { useCanAprovar } from '@/hooks/use-can-aprovar';
import { useStore } from '@/lib/store';
import { contaDeTodasEmpresas, sentidoInformado } from '@/lib/utils';
import { useIsAdmin } from '@/hooks/use-is-admin';
import { podeVerProgramacaoSisgp, type ConfigBloqueioSisgp } from '@/lib/bloqueio-sisgp-manual';
import { lerBloqueioProgramacaoSisgp } from '@/lib/exportacao-sheets.functions';
import { AlertaPlanilhaSisgp } from '@/components/alerta-planilha-sisgp';
import { supabase } from '@/integrations/supabase/client';
import { linhasDinheiroJaDoIxc, AVISO_DINHEIRO_IXC, TIPO_INICIO_RECEITA } from '@/lib/ixc-receitas-inicio';
import { apagarLancamentosDoMes, contarLancamentosDoMes } from '@/lib/admin.functions';
import { lerXlsx, type XlsxSheetData } from '@/lib/xlsx-parser';
import { ehLayoutSisgp } from '@/lib/sisgp';
import { ehLayoutReceitasCaixa } from '@/lib/sisgp-receitas';
import { ProgramacaoSisgp } from '@/components/programacao-sisgp';
import { ReceitasCaixaSisgp } from '@/components/receitas-caixa-sisgp';
import {
  CAMPOS, conferirPorBancoMes, converterValor, converterPlanilha, criarCasadorDeBancos, csvConferencia, csvDescartadas,
  linhasQueFaltam, aplicarEscolhas, resumoDeBancos, type EscolhaLinha, type GrupoConferencia, type LinhaConvertida,
  creditosDeFicha, NAO_EH_FICHA, chaveDoArquivo, linhasJaImportadas, avisoNomeRepetido, idSemHash, padraoIdsDoArquivo, linhasQueNaoEntram, resumoPorCompetenciaPagamento, totaisPorContaCompetencia, chaveContaPorTexto, contasParaLinha, rotuloContaEscolha, ROTULO_ORIGEM_EMPRESA,
} from '@/lib/importacao-planilha';
import { textoNormalizado } from '@/lib/xlsx-parser';
import { dataDeReferencia } from '@/lib/calendar-utils';
import { useMovimentosDoPeriodo } from '@/hooks/use-periodo';
import { registrarImportacao } from '@/lib/auditoria';
import { compararNomesConta, contaPertenceEmpresa, ordenarContasBancarias, competenciaDe, ehReceita, formatCompetencia, formatCurrency, formatDate, formatNumber, mesmaConta } from '@/lib/utils';
import type { Movimento } from '@/lib/types';

const TAMANHO_LOTE = 500;
const LINHAS_AMOSTRA = 50;
type Escopo = 'despesas' | 'receitas' | 'tudo';
type Progresso =
  | { fase: 'ocioso' }
  | { fase: 'gravando'; feitas: number; total: number }
  | { fase: 'falhou'; feitas: number; total: number; mensagem: string }
  | { fase: 'conferindo' }
  | { fase: 'concluido' };

function baixar(nome: string, conteudo: string) {
  const url = URL.createObjectURL(new Blob([conteudo], { type: 'text/csv;charset=utf-8;' }));
  const a = document.createElement('a'); a.href = url; a.download = nome; a.click(); URL.revokeObjectURL(url);
}

/** Lê do banco o que foi gravado com um lote (para a conferência "planilha x gravado"). */
async function lerGravados(lote: string): Promise<{ banco: string; competencia: string; valor: number }[]> {
  const dados = await lerPorChave(() => (supabase.from('movimentos') as any)
    .select('id, banco:dados->>banco, competencia:dados->>competencia, valor:dados->>valor')
    .eq('dados->>lote', lote), e => e);
  return dados.map(r => ({ banco: r.banco ?? '', competencia: r.competencia ?? '', valor: Number(r.valor) || 0 }));
}

/** Importação da planilha (modelo da RA) em "Importar Contas a Pagar": só despesas, só receitas ou as duas. */
/** Linha "Ficha Sócio" com sócio: o sócio fica gravado no lançamento (a edição posterior ajusta o crédito pela ficha dele). */
const movimentoComSocio = (l: LinhaConvertida): Movimento => (l.socio && ehContaFicha(l.movimento.banco) ? { ...l.movimento, socio: l.socio } as Movimento : l.movimento);

/** Nome da coluna na tela: a descrição aceita "Item" ou "Descrição". */
const rotuloColuna = (c: string) => (c === CAMPOS.item ? 'Item ou Descrição' : c);

export function ImportarPlanilha({ onNavigate }: { onNavigate?: (pagina: string) => void } = {}) {
  const { empresas, bancos, planoDespesas, planoReceitas, gravarMovimentosLote, removerMovimentosLocal, addAtividade, adicionarFilial } = useStore();
  // Filial cadastrada aqui pelo administrador ("Cadastrar esta filial"): refaz a conferência com o cadastro novo.
  const [versaoFiliais, setVersaoFiliais] = useState(0);
  const isAdmin = useIsAdmin();
  // Bloqueio da importação manual da Programação para analistas (Configurações): só o administrador vê a opção.
  const lerBloqueio = useServerFn(lerBloqueioProgramacaoSisgp);
  // undefined = ainda não lido (não-admin não vê a Programação); null = não foi possível ler (fail-closed).
  const [configBloqueio, setConfigBloqueio] = useState<ConfigBloqueioSisgp | undefined>(undefined);
  useEffect(() => { lerBloqueio({}).then(r => setConfigBloqueio({ bloquearManualAnalistas: r.bloquearManualAnalistas })).catch(() => setConfigBloqueio(null)); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const programacaoVisivel = podeVerProgramacaoSisgp(configBloqueio, isAdmin);
  // Coluna "Resumo Fechamento": só vale para admin e aprovador (mesmo acesso da tela Fechamento).
  const podeResumo = useCanAprovar();
  const contarMes = useServerFn(contarLancamentosDoMes);
  const apagarMes = useServerFn(apagarLancamentosDoMes);
  const [escopo, setEscopo] = useState<Escopo>('despesas');
  const [empresaPadrao, setEmpresaPadrao] = useState('');
  const [aceitarVariacoes, setAceitarVariacoes] = useState(true);
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [abas, setAbas] = useState<XlsxSheetData[]>([]);
  const [lote, setLote] = useState('');
  const [erro, setErro] = useState('');
  const [lendo, setLendo] = useState(false);
  const [progresso, setProgresso] = useState<Progresso>({ fase: 'ocioso' });
  const [conferencia, setConferencia] = useState<GrupoConferencia[] | null>(null);
  const [pendentes, setPendentes] = useState<Movimento[]>([]); // fila para continuar após falha
  const [execucaoAtual, setExecucaoAtual] = useState<{ lote: string; filtro?: (l: LinhaConvertida) => boolean } | null>(null);
  // Reimportar mês
  const [reBanco, setReBanco] = useState('');
  const [reCompetencia, setReCompetencia] = useState(''); // mês AAAA-MM
  const [reCriterio, setReCriterio] = useState<'pagamento' | 'competencia'>('pagamento');
  // Escolhas do operador para linhas sem conta/classificação: valem só nesta importação (nada é gravado como regra).
  const [escolhas, setEscolhas] = useState<Record<string, EscolhaLinha>>({});
  const [versaoJaImportadas, setVersaoJaImportadas] = useState(0);
  const [contaPorTexto, setContaPorTexto] = useState<Record<string, number>>({});
  // Lançamentos já gravados do mês escolhido em "Corrigir um mês" (buscados só desse mês, não o histórico).
  const { movimentos } = useMovimentosDoPeriodo(reCriterio, reCompetencia ? [reCompetencia] : []);
  const [reContagem, setReContagem] = useState<{ quantidade: number; conciliados: number } | null>(null);
  const [reConfirmo, setReConfirmo] = useState(false);
  const [reOcupado, setReOcupado] = useState(false);
  const ocupado = progresso.fase === 'gravando' || progresso.fase === 'conferindo' || reOcupado;

  const empresasOpcoes = useMemo(() => [...new Set((empresas ?? []).map(e => e.nome))].sort(), [empresas]);
  // Empresas para escolha: o nome usado nos lançamentos (RA, IBL NET…), nunca o do cadastro (RA TELECOM, IBL…).
  const empresasEscolha = useMemo(() => empresasDoCadastro(empresas ?? [], bancos ?? []), [empresas, bancos]);

  const selecionarArquivo = async (file: File | null) => {
    if (!file || ocupado) return;
    setArquivo(file); setErro(''); setProgresso({ fase: 'ocioso' }); setConferencia(null); setPendentes([]); setReContagem(null); setEscolhas({}); setContaPorTexto({}); setConfirmaNegativos(false); setLendo(true);
    try {
      const resultado = await lerXlsx(file);
      if (!resultado.length) throw new Error('Nenhuma aba com dados foi encontrada no arquivo.');
      setAbas(resultado);
      setLote(`IMPORT-PLANILHA-${Date.now()}`);
    } catch (e) { setAbas([]); setErro(e instanceof Error ? e.message : 'Não foi possível ler o arquivo XLSX.'); }
    finally { setLendo(false); }
  };

  const conversao = useMemo(() => {
    if (!abas.length || !lote) return null;
    return converterPlanilha(abas, {
      // id = arquivo + aba + linha da planilha: reimportar o mesmo arquivo não duplica
      lote, chave: chaveDoArquivo(arquivo?.name ?? 'planilha'), empresaPadrao: empresaPadrao || undefined, planos: [...(planoDespesas ?? []), ...(planoReceitas ?? [])],
      casarBanco: criarCasadorDeBancos(bancos ?? [], aceitarVariacoes), empresas: empresasOpcoes, podeMarcarResumo: podeResumo,
    });
  }, [abas, lote, empresaPadrao, aceitarVariacoes, bancos, planoDespesas, planoReceitas, arquivo, empresasOpcoes, versaoFiliais, podeResumo]); // eslint-disable-line react-hooks/exhaustive-deps

  // Linhas com as escolhas do operador aplicadas. Sem classificação ainda: aparece em qualquer escopo até escolher.
  const resolvidas = useMemo(() => conversao ? aplicarEscolhas(conversao.convertidas, bancos ?? [], escolhas, contaPorTexto, empresasOpcoes) : [], [conversao, bancos, escolhas, contaPorTexto, empresasOpcoes]);
  const cadastrarFilial = async (empresa: string, filial: string) => {
    if (!isAdmin || !empresa || !filial.trim()) return;
    try { await adicionarFilial(grupoDaEmpresa(empresa), filial.trim()); setVersaoFiliais(v => v + 1); toast.success(`Filial ${filial.trim()} cadastrada em ${empresa}.`); }
    catch { toast.error('Não foi possível cadastrar a filial.'); }
  };
  const doEscopo = (l: LinhaConvertida) => escopo === 'tudo' || l.pendencias.includes('classificacao') || (escopo === 'despesas' ? l.tipo === 'despesa' : l.tipo === 'receita');
  const selecionadas = useMemo(() => resolvidas.filter(doEscopo), [resolvidas, escopo]); // eslint-disable-line react-hooks/exhaustive-deps
  const foraDoEscopo = resolvidas.length - selecionadas.length;
  // Lançamentos já gravados que podem ser linhas desta planilha: mesmo id (novo ou antigo, sem hash), mesmo prefixo de
  // arquivo (aviso de nome repetido) ou mesma data (chave de conteúdo conta + data + valor + descrição).
  const [existentes, setExistentes] = useState<{ candidatos: Movimento[]; doMesmoNome: Movimento[] } | null>(null);
  useEffect(() => {
    if (!conversao) { setExistentes(null); return; }
    let ativo = true;
    setExistentes(null);
    (async () => {
      const porId = new Map<string, Movimento>();
      const lerLinhas = (rows: { id: string; dados: unknown }[] | null) => (rows ?? []).map(r => ({ ...(r.dados as Movimento), id: String(r.id) }));
      const ids = [...new Set(conversao.convertidas.flatMap(l => [l.movimento.id, idSemHash(l.movimento.id)]))];
      for (let i = 0; i < ids.length; i += 500) {
        const { data, error } = await supabase.from('movimentos').select('id, dados').in('id', ids.slice(i, i + 500));
        if (error) throw error;
        for (const m of lerLinhas(data)) porId.set(m.id, m);
      }
      const datas = [...new Set(conversao.convertidas.flatMap(l => [l.movimento.dataPagamento, l.movimento.dataVencimento]).map(d => String(d ?? '').slice(0, 10)).filter(Boolean))];
      for (const campo of ['dados->>dataPagamento', 'dados->>dataVencimento']) {
        for (let i = 0; i < datas.length; i += 100) {
          const { data, error } = await supabase.from('movimentos').select('id, dados').in(campo, datas.slice(i, i + 100));
          if (error) throw error;
          for (const m of lerLinhas(data)) porId.set(m.id, m);
        }
      }
      const chave = chaveDoArquivo(arquivo?.name ?? 'planilha');
      const { data: doNome, error: erroNome } = await supabase.from('movimentos').select('id, dados').like('id', padraoIdsDoArquivo(chave)).limit(5000);
      if (erroNome) throw erroNome;
      const doMesmoNome = lerLinhas(doNome);
      for (const m of doMesmoNome) porId.set(m.id, m);
      if (ativo) setExistentes({ candidatos: [...porId.values()], doMesmoNome });
    })().catch(() => { if (ativo) { setExistentes({ candidatos: [], doMesmoNome: [] }); toast.error('Não foi possível verificar as linhas já importadas.'); } });
    return () => { ativo = false; };
  }, [conversao, versaoJaImportadas]); // eslint-disable-line react-hooks/exhaustive-deps
  // Linhas que já estão no banco (pelo id ou pela conta + data + valor + descrição, já com as escolhas de conta): não são
  // gravadas de novo e aparecem como "Já importada" com a conta e a data do lançamento existente.
  const jaImportadas = useMemo(() => existentes ? linhasJaImportadas(resolvidas, existentes.candidatos) : null, [existentes, resolvidas]);
  // Mesmo nome de arquivo com outro conteúdo: avisa antes de começar e só libera a importação com a confirmação.
  const nomeRepetido = useMemo(() => existentes && jaImportadas ? avisoNomeRepetido(chaveDoArquivo(arquivo?.name ?? 'planilha'), existentes.doMesmoNome, jaImportadas) : null, [existentes, jaImportadas, arquivo]);
  const [confirmaOutraPlanilha, setConfirmaOutraPlanilha] = useState(false);
  useEffect(() => { setConfirmaOutraPlanilha(false); }, [arquivo]);
  const bloqueadoPorNome = !!nomeRepetido && !confirmaOutraPlanilha;
  const naoEntram = useMemo(() => conversao ? linhasQueNaoEntram({ descartadas: conversao.descartadas, resolvidas, selecionadas, jaImportadas: jaImportadas ?? undefined, escopo }) : [], [conversao, resolvidas, selecionadas, jaImportadas, escopo]);
  // O que será gravado: linhas do escopo, sem pendência e ainda não importadas.
  // Dinheiro desta empresa numa data a partir do início do IXC já vem do IXC: estas linhas duplicariam. Desmarcadas por padrão.
  const [iniciosIxc, setIniciosIxc] = useState<Record<string, string>>({});
  const [incluirDinheiroIxc, setIncluirDinheiroIxc] = useState(false);
  useEffect(() => {
    let vivo = true;
    (async () => {
      const { data } = await (supabase.from('catalogos') as any).select('dados').eq('tipo', TIPO_INICIO_RECEITA);
      if (vivo) setIniciosIxc(Object.fromEntries((data ?? []).map((r: any) => [String(r.dados?.empresa ?? ''), String(r.dados?.inicio ?? '')]).filter(([e, d]: [string, string]) => e && d)));
    })();
    return () => { vivo = false; };
  }, []);
  const dinheiroIxc = useMemo(() => linhasDinheiroJaDoIxc(selecionadas.map(l => ({ id: l.movimento.id, dados: l.movimento as any })), iniciosIxc), [selecionadas, iniciosIxc]);
  const paraGravar = useMemo(() => selecionadas.filter(l => !l.pendencias.length && !jaImportadas?.has(l.movimento.id) && (incluirDinheiroIxc || !dinheiroIxc.has(l.movimento.id))), [selecionadas, jaImportadas, dinheiroIxc, incluirDinheiroIxc]);
  const resumoCompetencia = useMemo(() => resumoPorCompetenciaPagamento(paraGravar, naoEntram), [paraGravar, naoEntram]);
  const totaisConta = useMemo(() => totaisPorContaCompetencia(paraGravar), [paraGravar]);
  const aguardandoEscolha = useMemo(() => selecionadas.filter(l => l.pendencias.length > 0), [selecionadas]);
  // Todas as linhas que precisaram de escolha (as já resolvidas continuam na tabela, para revisar ou "aplicar a todas").
  const pendenciasOriginais = useMemo(() => new Map((conversao?.convertidas ?? []).filter(l => l.pendencias.length).map(l => [l.movimento.id, l.pendencias])), [conversao]);
  // Lista de escolhas: linhas pendentes na conversão e linhas em revisão (conta "Ficha Sócio" ou conta por regra automática),
  // nessa ordem (estável: não pula enquanto o operador escolhe).
  const ordemRevisao = (l: LinhaConvertida) => (pendenciasOriginais.has(l.movimento.id) ? 0 : l.revisao === 'ficha' ? 1 : 2);
  const linhasParaEscolha = useMemo(() => selecionadas.filter(l => pendenciasOriginais.has(l.movimento.id) || l.revisao)
    .map((l, i) => [l, i] as const).sort((a, b) => ordemRevisao(a[0]) - ordemRevisao(b[0]) || a[1] - b[1]).map(([l]) => l), [selecionadas, pendenciasOriginais]); // eslint-disable-line react-hooks/exhaustive-deps
  // Regras automáticas sem conta-alvo no cadastro (a linha fica pendente; nenhuma conta é criada).
  const contasQueFaltam = useMemo(() => [...new Set((conversao?.convertidas ?? []).map(l => l.motivos?.conta).filter((m): m is string => !!m && m.startsWith('Regra ')))].sort(), [conversao]);
  const resumoBancos = useMemo(() => resumoDeBancos(selecionadas), [selecionadas]);
  // Contas oferecidas para a linha: as da empresa da linha (aba RA → RA; aba DEMAIS → coluna Grupo) e as "Todas".
  const contasDaLinha = useCallback((empresa: string) => contasParaLinha(bancos ?? [], empresa), [bancos]);
  const escolher = (id: string, mudanca: EscolhaLinha) => setEscolhas(e => ({ ...e, [id]: { ...e[id], ...mudanca } }));
  const aplicarATodas = (l: LinhaConvertida) => {
    const contaId = escolhas[l.movimento.id]?.contaId;
    if (contaId === undefined || contaId === l.contaId) return;
    setContaPorTexto(c => ({ ...c, [chaveContaPorTexto(l)]: contaId })); // só linhas da mesma empresa
  };
  const totalSelecionado = selecionadas.reduce((s, l) => s + l.movimento.valor, 0);
  // Valores negativos (estornos/ajustes) entram com o sinal; o operador confere e confirma antes de importar.
  const negativas = useMemo(() => selecionadas.filter(l => l.movimento.valor < 0), [selecionadas]);
  const [confirmaNegativos, setConfirmaNegativos] = useState(false);
  const bloqueadoPorNegativos = negativas.length > 0 && !confirmaNegativos;
  // Resumo separado: despesas e receitas que entram nesta importação (linhas sem classificação ainda contam à parte).
  const totaisPorTipo = useMemo(() => {
    const t = { despesas: { qtd: 0, valor: 0 }, receitas: { qtd: 0, valor: 0 }, semClassificacao: { qtd: 0, valor: 0 } };
    for (const l of selecionadas) {
      const alvo = l.pendencias.includes('classificacao') ? t.semClassificacao : l.tipo === 'receita' ? t.receitas : t.despesas;
      alvo.qtd += 1; alvo.valor += l.movimento.valor;
    }
    return t;
  }, [selecionadas]);
  const porMotivo = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of conversao?.descartadas ?? []) m.set(d.motivo, (m.get(d.motivo) ?? 0) + 1);
    return [...m.entries()];
  }, [conversao]);

  // Planilha (linhas do escopo + descartadas, pelo nome da planilha) para a conferência.
  const ladoPlanilha = (filtro?: (l: LinhaConvertida) => boolean) => [
    ...selecionadas.filter(l => (filtro ? filtro(l) : !jaImportadas?.has(l.movimento.id))).map(l => ({ banco: l.movimento.banco, competencia: l.movimento.competencia ?? '', valor: l.movimento.valor })),
    ...(filtro ? [] : (conversao?.descartadas ?? []).map(d => ({ banco: `${d.banco || '(sem banco)'} — descartada: ${d.motivo}`, competencia: '', valor: converterValor(d.valor) ?? 0 }))),
  ];

  const gravar = async (fila: Movimento[], loteAtual: string, filtroConferencia?: (l: LinhaConvertida) => boolean) => {
    setExecucaoAtual({ lote: loteAtual, filtro: filtroConferencia });
    const total = fila.length;
    setPendentes(fila);
    for (let i = 0; i < fila.length; i += TAMANHO_LOTE) {
      setProgresso({ fase: 'gravando', feitas: i, total });
      try {
        await gravarMovimentosLote(fila.slice(i, i + TAMANHO_LOTE), 'PLANILHA');
      } catch (e: any) {
        setPendentes(fila.slice(i));
        setProgresso({ fase: 'falhou', feitas: i, total, mensagem: e?.message ?? 'Erro desconhecido' });
        return false;
      }
    }
    setPendentes([]);
    setProgresso({ fase: 'conferindo' });
    try {
      const gravados = await lerGravados(loteAtual);
      setConferencia(conferirPorBancoMes(ladoPlanilha(filtroConferencia), gravados));
    } catch (e) {
      console.error(e);
      toast.error('Gravado, mas não foi possível ler de volta para a conferência.');
    }
    limparCacheRetiradas(); // Retiradas e Fichas leem os lançamentos novos
    setProgresso({ fase: 'concluido' });
    return true;
  };

  // Linhas "Ficha Sócio": além da despesa (o próprio lançamento), crédito na ficha do sócio (fichas_lancamentos).
  const creditosFicha = useMemo(() => creditosDeFicha(selecionadas), [selecionadas]);
  const creditarFichas = async (linhas: LinhaConvertida[]) => {
    const { creditos } = creditosDeFicha(linhas);
    if (!creditos.length) return;
    if (!isAdmin) { toast.warning('Os créditos nas fichas dos sócios só são lançados por um administrador.'); return; }
    try {
      const { fichas } = await carregarFichas();
      const r = await gravarCreditosDeFicha(creditos, fichas, isAdmin);
      toast.success(`Fichas dos sócios: ${formatNumber(r.gravados)} crédito(s) lançados${r.repetidos ? `, ${formatNumber(r.repetidos)} já existiam` : ''}.`);
      if (r.semFicha.length) toast.error(`Sem ficha para: ${r.semFicha.join('; ')}`);
    } catch (e) { toast.error(e instanceof Error ? `Créditos das fichas: ${e.message}` : 'Não foi possível lançar os créditos nas fichas.'); }
  };

  const importar = async () => {
    if (!conversao || !selecionadas.length || aguardandoEscolha.length || bloqueadoPorNegativos || bloqueadoPorNome || !jaImportadas) return;
    // Linhas já importadas (mesmo id ou mesma conta + data + valor + descrição) não são regravadas; os créditos de ficha válidos que faltarem
    // (ex.: apagados) são recriados — a referência na descrição evita duplicar os que existem.
    const ok = await gravar(paraGravar.map(movimentoComSocio), lote);
    if (ok) setVersaoJaImportadas(v => v + 1);
    if (ok) await creditarFichas(selecionadas);
    if (ok) registrarImportacao({ arquivo: arquivo?.name ?? '', lote, tipo: `planilha (${escopo})`, total: selecionadas.length, competencias: selecionadas.map(l => l.movimento.competencia) });
    if (ok) addAtividade({ tipo: 'importacao', descricao: `Importação da planilha ${arquivo?.name ?? ''} (${escopo}) · lote ${lote} · ${conversao.descartadas.length} descartada(s)`, data: new Date().toISOString().slice(0, 10), conta: escopo === 'receitas' ? 'Receitas' : escopo === 'tudo' ? 'Contas a Pagar e Receitas' : 'Contas a Pagar', quantidade: selecionadas.length, status: 'Aguardando validação' });
  };
  // Continuar após falha: os ids são fixos por linha, então reenviar o que faltou nunca duplica.
  const continuar = async () => { const ok = await gravar(pendentes, execucaoAtual?.lote ?? lote, execucaoAtual?.filtro); if (ok) await creditarFichas(execucaoAtual?.filtro ? selecionadas.filter(execucaoAtual.filtro) : selecionadas); return ok; };

  // ----- Corrigir um mês (banco + mês de pagamento ou de competência) -----
  // O mês é, por padrão, o do PAGAMENTO: linhas pagas no mês entram mesmo com vencimento/competência em outro mês.
  const tipoEscopo = escopo === 'tudo' ? 'tudo' : escopo; // 'receitas' | 'despesas' | 'tudo'
  const mesDe = (m: Movimento) => reCriterio === 'pagamento' ? dataDeReferencia(m, 'pagamento').slice(0, 7) : (m.competencia || competenciaDe(m));
  const bancosDoArquivo = useMemo(() => [...new Set(selecionadas.map(l => l.movimento.banco))].sort(compararNomesConta), [selecionadas]);
  const mesesDoBanco = useMemo(() => [...new Set(selecionadas.filter(l => l.movimento.banco === reBanco).map(l => mesDe(l.movimento)))].filter(Boolean).sort(), [selecionadas, reBanco, reCriterio]); // eslint-disable-line react-hooks/exhaustive-deps
  const doMesEscolhido = (l: LinhaConvertida) => l.movimento.banco === reBanco && mesDe(l.movimento) === reCompetencia;
  const linhasReimportar = useMemo(() => selecionadas.filter(doMesEscolhido), [selecionadas, reBanco, reCompetencia, reCriterio]); // eslint-disable-line react-hooks/exhaustive-deps
  const appDoMes = useMemo(() => (!reBanco || !reCompetencia) ? [] : movimentos.filter(m =>
    m.origem !== 'extrato' && mesmaConta(m.banco, reBanco) && mesDe(m) === reCompetencia && (tipoEscopo === 'tudo' || ehReceita(m) === (tipoEscopo === 'receitas'))),
  [movimentos, reBanco, reCompetencia, reCriterio, tipoEscopo]); // eslint-disable-line react-hooks/exhaustive-deps
  const faltantes = useMemo(() => linhasQueFaltam(linhasReimportar, appDoMes), [linhasReimportar, appDoMes]);
  const importarFaltantes = async () => {
    if (!faltantes.length) return;
    const novoLote = `IMPORT-PLANILHA-${Date.now()}`;
    const fila = faltantes.map(l => ({ ...movimentoComSocio(l), id: l.movimento.id.replace(lote, novoLote), lote: novoLote }));
    const ok = await gravar(fila, novoLote, l => faltantes.includes(l));
    if (ok) await creditarFichas(faltantes);
    if (ok) {
      registrarImportacao({ arquivo: arquivo?.name ?? '', lote: novoLote, tipo: `linhas que faltavam (${reBanco})`, total: fila.length, competencias: fila.map(m => m.competencia) });
      addAtividade({ tipo: 'importacao', descricao: `Importadas ${fila.length} linha(s) que faltavam em ${reBanco} ${formatCompetencia(reCompetencia)} (${reCriterio}) · lote ${novoLote}`, data: new Date().toISOString().slice(0, 10), conta: reBanco, quantidade: fila.length, status: 'Aguardando validação' });
      toast.success(`${formatNumber(fila.length)} linha(s) importadas.`);
    }
  };
  const contarReimportacao = async () => {
    setReOcupado(true); setReContagem(null); setReConfirmo(false);
    try { setReContagem(await contarMes({ data: { banco: reBanco, competencia: reCompetencia, criterio: reCriterio, tipo: tipoEscopo } })); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível contar os lançamentos.'); }
    finally { setReOcupado(false); }
  };
  const reimportar = async () => {
    if (!reContagem) return;
    setReOcupado(true);
    try {
      const r = await apagarMes({ data: { banco: reBanco, competencia: reCompetencia, criterio: reCriterio, tipo: tipoEscopo, quantidadeConfirmada: reContagem.quantidade } });
      removerMovimentosLocal(r.ids);
      const novoLote = `IMPORT-PLANILHA-${Date.now()}`;
      const fila = linhasReimportar.map(l => ({ ...movimentoComSocio(l), id: l.movimento.id.replace(lote, novoLote), lote: novoLote }));
      setReOcupado(false);
      const ok = await gravar(fila, novoLote, doMesEscolhido);
      if (ok) await creditarFichas(linhasReimportar);
      if (ok) {
        registrarImportacao({ arquivo: arquivo?.name ?? '', lote: novoLote, tipo: `reimportação (${reBanco})`, total: fila.length, competencias: fila.map(m => m.competencia) });
        addAtividade({ tipo: 'importacao', descricao: `Reimportação ${reBanco} ${formatCompetencia(reCompetencia)} (${reCriterio}, ${tipoEscopo}): ${r.apagados} apagados, ${fila.length} importados (lote ${novoLote})`, data: new Date().toISOString().slice(0, 10), conta: reBanco, quantidade: fila.length, status: 'Aguardando validação' });
        toast.success(`Reimportado: ${formatNumber(r.apagados)} apagados e ${formatNumber(fila.length)} importados.`);
      }
      setReContagem(null); setReConfirmo(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível reimportar o mês.');
      setReOcupado(false);
    }
  };

  const limpar = () => { if (ocupado) return; setArquivo(null); setAbas([]); setConferencia(null); setProgresso({ fase: 'ocioso' }); setPendentes([]); setErro(''); };
  const pct = progresso.fase === 'gravando' || progresso.fase === 'falhou' ? (progresso.total ? Math.round((progresso.feitas / progresso.total) * 100) : 0) : 0;
  const titulo = 'Importar Contas a Pagar';
  const totaisConferencia = conferencia?.reduce((t, g) => ({ qp: t.qp + g.qtdPlanilha, sp: t.sp + g.somaPlanilha, qg: t.qg + g.qtdGravada, sg: t.sg + g.somaGravada }), { qp: 0, sp: 0, qg: 0, sg: 0 });

  // Arquivo no layout SISGP: programação (prévia, gravação e conferência) no lugar do fluxo da planilha da RA.
  const sisgpAbas = useMemo(() => abas.filter(a => ehLayoutSisgp(a.cabecalhos)), [abas]);
  // Receitas do caixa (arquivo de aba única): mesma tela, outro tipo de importação.
  const receitasAbas = useMemo(() => abas.filter(a => ehLayoutReceitasCaixa(a.cabecalhos)), [abas]);
  const [tipoSisgp, setTipoSisgp] = useState<'despesas' | 'receitas'>('despesas');
  // Só vale o tipo cujo layout está no arquivo.
  const tipoAtivo: 'despesas' | 'receitas' = receitasAbas.length && (tipoSisgp === 'receitas' || !sisgpAbas.length || !programacaoVisivel) ? 'receitas' : 'despesas';
  if (sisgpAbas.length || receitasAbas.length) return (
    <div className="space-y-6">
      <AlertaPlanilhaSisgp />
      <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2"><FileSpreadsheet className="w-6 h-6 text-primary" /> {tipoAtivo === 'receitas' ? 'Receitas SISGP (caixa)' : 'Programação SISGP'}</h1>
      <div className="bg-card rounded-xl border shadow-sm p-5 space-y-4">
        <label className="text-sm space-y-1 block"><span>Tipo de importação SISGP</span>
          <select aria-label="Tipo de importação SISGP" value={tipoAtivo} onChange={e => setTipoSisgp(e.target.value as 'despesas' | 'receitas')} className="field text-sm">
            {programacaoVisivel && <option value="despesas" disabled={!sisgpAbas.length}>Programação (despesas)</option>}
            <option value="receitas" disabled={!receitasAbas.length}>Receitas (caixa)</option>
          </select>
        </label>
        <label className="text-sm space-y-1 block"><span>{tipoAtivo === 'receitas' ? 'Arquivo de receitas do caixa (aba única)' : 'Arquivo SISGP (uma aba por empresa)'}</span>
          <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={ocupado} onChange={e => { selecionarArquivo(e.target.files?.[0] ?? null); e.target.value = ''; }} aria-label="Arquivo SISGP" className="block text-sm" />
        </label>
      </div>
      {tipoAtivo === 'receitas' ? <ReceitasCaixaSisgp abas={receitasAbas} /> : programacaoVisivel ? <ProgramacaoSisgp abas={sisgpAbas} /> : <p className="text-sm text-muted-foreground">A Programação SISGP é importada automaticamente. Só o administrador pode importá-la manualmente (configuração em Configurações).</p>}
    </div>
  );

  return <div className="space-y-6">
    <AlertaPlanilhaSisgp />
    <div>
      <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2"><FileSpreadsheet className="w-6 h-6 text-primary" /> {titulo}</h1>
      <p className="text-sm text-muted-foreground mt-1">Planilha no modelo da RA. Cada campo é lido pelo nome da coluna ({Object.values(CAMPOS).map(rotuloColuna).join(', ')}); cada linha vira um lançamento, inclusive rateios repetidos.</p>
    </div>

    <div className="bg-card rounded-xl border shadow-sm p-5 space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <label className="text-sm space-y-1"><span>O que importar</span>
          <SelectBusca value={escopo} onChange={e => setEscopo(e.target.value as Escopo)} disabled={ocupado} className="field" aria-label="O que importar">
            <option value="despesas">Só despesas</option>
            <option value="receitas">Só receitas</option>
            <option value="tudo">Despesas e receitas</option>
          </SelectBusca>
        </label>
        <label className="text-sm space-y-1"><span>Empresa padrão (só nas linhas em que a planilha não define a empresa)</span>
          <SelectBusca value={empresaPadrao} onChange={e => setEmpresaPadrao(e.target.value)} disabled={ocupado} className="field"><option value="">Escolher na revisão</option>{empresasOpcoes.map(e => <option key={e} value={e}>{e}</option>)}</SelectBusca>
        </label>
        <label className="text-sm space-y-1"><span>Arquivo XLSX</span>
          <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={ocupado} onChange={e => { selecionarArquivo(e.target.files?.[0] ?? null); e.target.value = ''; }} className="field" />
        </label>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={aceitarVariacoes} onChange={e => setAceitarVariacoes(e.target.checked)} disabled={ocupado} className="mt-1" />
        <span>Aceitar grafia diferente da mesma conta (mesmo número de conta, ex.: "SANTA INES / 23280-7" → "SANTA INÊS / 23280-7"). Desmarcado: só o nome exato do cadastro.</span>
      </label>
      {arquivo && <div className="flex items-center gap-2 bg-muted/50 rounded-lg px-3 py-2 text-sm"><FileSpreadsheet className="w-4 h-4 text-primary" /><span className="flex-1">{arquivo.name}</span>{!ocupado && <button onClick={limpar} aria-label="Remover arquivo"><X className="w-4 h-4" /></button>}</div>}
      {lendo && <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Lendo a planilha...</p>}
      {erro && <div className="bg-red-50 border border-red-200 rounded-lg p-3 flex gap-2 text-sm text-red-800"><AlertTriangle className="w-4 h-4 flex-shrink-0" />{erro}</div>}
    </div>

    {conversao && conversao.errosCabecalho.length > 0 && (
      <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-800 space-y-2">
        <p className="font-semibold flex items-center gap-2"><AlertTriangle className="w-4 h-4" /> Importação interrompida: cabeçalho ausente ou repetido. Nada será importado.</p>
        <ul className="list-disc ml-6">{conversao.errosCabecalho.map(e => <li key={e.aba}>Aba "{e.aba}": {e.ausentes.length ? `faltam ${e.ausentes.map(rotuloColuna).join(', ')}` : ''}{e.ausentes.length && e.repetidos.length ? '; ' : ''}{e.repetidos.length ? `repetidos ${e.repetidos.map(c => (c === CAMPOS.item ? 'Item/Descrição (use só uma das duas colunas)' : c)).join(', ')}` : ''}</li>)}</ul>
        <p className="text-xs">Cabeçalhos esperados: {Object.values(CAMPOS).map(rotuloColuna).join(' · ')}.</p>
        {conversao.errosCabecalho.map(e => <p key={`enc-${e.aba}`} className="text-xs" data-cabecalhos-encontrados>Cabeçalhos encontrados na aba "{e.aba}": {e.encontrados.length ? e.encontrados.join(' · ') : '(nenhum)'}.</p>)}
      </div>
    )}

    {conversao && conversao.errosCabecalho.length === 0 && <>
      {/* Resumo */}
      <div className="bg-card rounded-xl border shadow-sm p-5 space-y-4">
        <h2 className="font-display font-semibold">Resumo antes de importar</h2>
        {conversao.resumoIgnoradas > 0 && <p className="text-xs rounded-lg border border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200 px-3 py-2" role="status" data-resumo-ignorado>Coluna "Resumo Fechamento" ignorada em {formatNumber(conversao.resumoIgnoradas)} linha(s): só administrador ou aprovador marca "Entra no resumo do fechamento". As linhas são importadas sem a marcação.</p>}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Indicador titulo="Linhas na planilha" valor={formatNumber(conversao.convertidas.length + conversao.descartadas.length)} />
          <Indicador titulo={`A importar (${escopo === 'tudo' ? 'despesas e receitas' : escopo})`} valor={formatNumber(selecionadas.length)} detalhe={formatCurrency(totalSelecionado)} destaque />
          <Indicador titulo="Despesas a importar" valor={formatNumber(totaisPorTipo.despesas.qtd)} detalhe={formatCurrency(totaisPorTipo.despesas.valor)} />
          <Indicador titulo="Receitas a importar" valor={formatNumber(totaisPorTipo.receitas.qtd)} detalhe={formatCurrency(totaisPorTipo.receitas.valor)} />
          {totaisPorTipo.semClassificacao.qtd > 0 && <Indicador titulo="Sem classificação (escolher abaixo)" valor={formatNumber(totaisPorTipo.semClassificacao.qtd)} detalhe={formatCurrency(totaisPorTipo.semClassificacao.valor)} alerta />}
          <Indicador titulo="Fora desta importação" valor={formatNumber(foraDoEscopo)} detalhe={escopo === 'despesas' ? 'receitas (escolha "Só receitas" ou "Despesas e receitas")' : escopo === 'receitas' ? 'despesas (escolha "Só despesas" ou "Despesas e receitas")' : undefined} />
          <Indicador titulo="Descartadas" valor={formatNumber(conversao.descartadas.length)} detalhe={porMotivo.map(([m, n]) => `${n} ${m}`).join(' · ') || 'nenhuma'} alerta={conversao.descartadas.length > 0} />
        </div>
        <p className="text-xs text-muted-foreground">Receitas: RECEITAS e REPASSES ( C ); RATEIOS (RECEITAS) entra como REPASSES ( C ) / Repasse. As demais classificações são despesas.</p>
        <div className="rounded-lg border overflow-hidden">
          <div className="px-3 py-2 bg-muted/50 text-sm font-medium">Bancos da planilha e contas do cadastro</div>
          <div className="max-h-64 overflow-auto"><table className="w-full text-xs">
            <thead className="sticky top-0 bg-muted/50"><tr><th className="text-left p-2">Banco na planilha</th><th className="text-left p-2">Conta do cadastro</th><th className="text-left p-2">Como casou</th><th className="text-right p-2">Linhas</th><th className="text-right p-2">Valor</th></tr></thead>
            <tbody>{resumoBancos.map(r => <tr key={`${r.bancoPlanilha}|${r.conta ?? ''}`} className={`border-t ${r.como === 'pendente' ? 'bg-amber-50' : ''}`}>
              <td className="p-2">{r.bancoPlanilha || <em className="text-muted-foreground">(vazio)</em>}</td>
              <td className="p-2">{r.conta ?? <span className="text-amber-800 font-medium">— escolher conta (abaixo)</span>}</td>
              <td className="p-2">{r.como}</td>
              <td className="p-2 text-right font-mono">{formatNumber(r.quantidade)}</td>
              <td className="p-2 text-right font-mono">{formatCurrency(r.valor)}</td>
            </tr>)}</tbody>
          </table></div>
        </div>
        {dinheiroIxc.size > 0 && (
          <div className="rounded border border-amber-400 p-3 text-sm space-y-2" role="alert" data-aviso-dinheiro-ixc>
            <p className="font-medium text-amber-900 dark:text-amber-200">{AVISO_DINHEIRO_IXC.charAt(0).toUpperCase() + AVISO_DINHEIRO_IXC.slice(1)}: {dinheiroIxc.size} linha(s) desmarcada(s).</p>
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={incluirDinheiroIxc} onChange={e => setIncluirDinheiroIxc(e.target.checked)} data-incluir-dinheiro-ixc /> Importar mesmo assim (duplica o IXC)</label>
          </div>
        )}
        <ResumoAntesDeImportar total={conversao.convertidas.length + conversao.descartadas.length} gravar={paraGravar.length} resumo={resumoCompetencia}
          naoEntram={naoEntram} totaisConta={totaisConta} verificando={!jaImportadas} idsRepetidos={conversao.idsRepetidos} arquivo={arquivo?.name ?? 'planilha'} baixar={baixar} />
        {conversao.descartadas.length > 0 && (
          <details className="text-sm" open={conversao.descartadas.length <= 50}>
            <summary className="cursor-pointer text-red-700">Ver linhas descartadas ({formatNumber(conversao.descartadas.length)})</summary>
            <div className="mt-2 flex justify-end"><button onClick={() => baixar(`descartadas_${lote}.csv`, csvDescartadas(conversao.descartadas))} className="text-xs px-3 py-1.5 rounded-lg border flex items-center gap-1.5"><Download className="w-3.5 h-3.5" /> Baixar CSV</button></div>
            <div className="max-h-64 overflow-auto mt-2 border rounded-lg"><table className="w-full text-xs"><thead className="bg-muted/50 sticky top-0"><tr><th className="text-left p-2">Aba</th><th className="text-left p-2">Linha</th><th className="text-left p-2">Motivo</th><th className="text-left p-2">Banco</th><th className="text-right p-2">Valor</th><th className="text-left p-2">Item</th></tr></thead>
              <tbody>{conversao.descartadas.slice(0, 500).map(d => <tr key={`${d.aba}-${d.linha}`} className="border-t"><td className="p-2">{d.aba}</td><td className="p-2 font-mono">{d.linha}</td><td className="p-2" title={d.detalhe}>{d.motivo}</td><td className="p-2">{d.banco || '-'}</td><td className="p-2 text-right font-mono">{d.valor || '-'}</td><td className="p-2 truncate max-w-[320px]" title={d.item}>{d.item || '-'}</td></tr>)}</tbody></table></div>
          </details>
        )}
      </div>

      {/* Valores negativos: mantidos com o sinal; o operador confere antes de importar. */}
      {negativas.length > 0 && (
        <div className={`bg-card rounded-xl border shadow-sm overflow-hidden ${confirmaNegativos ? 'border-green-300' : 'border-amber-300'}`} aria-label="Valores negativos">
          <div className="p-4 border-b space-y-1">
            <p className="font-medium flex items-center gap-2 text-amber-900"><AlertTriangle className="w-4 h-4" /> {formatNumber(negativas.length)} linha(s) com valor negativo · {formatCurrency(negativas.reduce((t, l) => t + l.movimento.valor, 0))}</p>
            <p className="text-xs text-muted-foreground">O valor entra com o sinal da planilha: uma receita negativa reduz as entradas e uma despesa negativa reduz as saídas do dia. Confira cada linha antes de importar.</p>
            <label className="flex items-center gap-2 text-sm pt-1"><input type="checkbox" checked={confirmaNegativos} onChange={e => setConfirmaNegativos(e.target.checked)} disabled={ocupado} /> Conferi e confirmo os {formatNumber(negativas.length)} valor(es) negativo(s)</label>
          </div>
          <div className="overflow-x-auto max-h-64"><table className="w-full text-xs">
            <thead className="bg-muted/50 sticky top-0"><tr><th className="text-left p-2">Linha</th><th className="text-left p-2">Pagamento</th><th className="text-left p-2">Banco</th><th className="text-left p-2">Filial</th><th className="text-left p-2">Classificação</th><th className="text-left p-2">Item</th><th className="text-right p-2">Valor</th></tr></thead>
            <tbody>{negativas.slice(0, 500).map(l => <tr key={l.movimento.id} className="border-t">
              <td className="p-2 font-mono">{l.linha}</td><td className="p-2">{formatDate(l.movimento.dataPagamento || l.movimento.dataVencimento)}</td>
              <td className="p-2">{l.movimento.banco || l.bancoPlanilha || '-'}</td><td className="p-2">{l.movimento.filial || '-'}</td>
              <td className="p-2">{l.movimento.classificacao || '-'}</td><td className="p-2 max-w-[280px] truncate" title={l.movimento.item}>{l.movimento.item || '-'}</td>
              <td className="p-2 text-right font-mono text-red-700">{formatCurrency(l.movimento.valor)}</td>
            </tr>)}</tbody>
          </table></div>
        </div>
      )}

      {/* Linhas que precisam de escolha (conta e/ou classificação) */}
      {linhasParaEscolha.length > 0 && (
        <div className={`bg-card rounded-xl border shadow-sm overflow-hidden ${aguardandoEscolha.length ? 'border-amber-300' : 'border-green-300'}`}>
          <div className="p-4 border-b space-y-1">
            {aguardandoEscolha.length
              ? <p className="font-medium flex items-center gap-2 text-amber-900"><AlertTriangle className="w-4 h-4" /> {formatNumber(aguardandoEscolha.length)} linha(s) aguardam escolha antes de importar</p>
              : <p className="font-medium flex items-center gap-2 text-green-800"><CheckCircle className="w-4 h-4" /> Todas as {formatNumber(linhasParaEscolha.length)} linha(s) que precisavam de escolha estão resolvidas</p>}
            <p className="text-xs text-muted-foreground">Banco vazio ou sem conta correspondente na empresa da linha (aba RA = RA; aba DEMAIS = coluna Grupo), ou classificação vazia. Nada é descartado: escolha a conta/classificação de cada linha. A escolha vale só para esta importação.</p>
            <p className="text-xs text-muted-foreground">Também aparecem, já preenchidas e editáveis: linhas "Ficha Sócio" (escolha o sócio ou "{NAO_EH_FICHA}" e a conta destino) e linhas com conta por regra automática (PagSeguro → PagBank, MODOBANK IBL → MODOBANK IBL CONTEUDOS, MERCADO PAGO → Vendas Online; as regras valem sempre).</p>
            {contasQueFaltam.length > 0 && <div className="text-xs text-red-700" role="alert"><p className="font-medium">Contas que faltam no cadastro para as regras automáticas (as linhas ficam pendentes; nenhuma conta é criada):</p><ul className="list-disc pl-5">{contasQueFaltam.map(m => <li key={m}>{m}</li>)}</ul></div>}
            {!isAdmin && <p className="text-xs text-red-700">Somente administradores podem escolher a conta ou a classificação destas linhas.</p>}
          </div>
          {/* Largura fixa por coluna e escolhas empilhadas numa coluna só: cabe na tela sem rolagem horizontal
              (o seletor de Sócio fica sempre visível). */}
          <div className="overflow-y-auto overflow-x-hidden max-h-[520px]"><table className="w-full text-xs table-fixed" aria-label="Linhas para escolha">
            <colgroup><col style={{ width: 72 }} /><col style={{ width: 150 }} /><col /><col style={{ width: 100 }} /><col style={{ width: 170 }} /><col style={{ width: 236 }} /></colgroup>
            <thead className="bg-muted/50 sticky top-0 z-10"><tr><th className="text-left p-2">Linha</th><th className="text-left p-2">Empresa / Filial</th><th className="text-left p-2">Lançamento</th><th className="text-right p-2">Valor</th><th className="text-left p-2">Motivo</th><th className="text-left p-2">Conta · Classificação · Sócio</th></tr></thead>
            <tbody>{linhasParaEscolha.slice(0, 500).map(l => {
              const escolha = escolhas[l.movimento.id] ?? {};
              const original = pendenciasOriginais.get(l.movimento.id) ?? [];
              const contaAtual = escolha.contaId ?? contaPorTexto[chaveContaPorTexto(l)] ?? l.contaId;
              const empresaDaLinha = l.empresaLinha || '';
              const { contas: opcoesConta, semContaDaEmpresa } = contasDaLinha(empresaDaLinha);
              const editaConta = original.includes('conta') || original.includes('empresa') || !!l.revisao;
              const semEmpresa = l.pendencias.includes('empresa');
              const contaTodasDaLinha = contaAtual !== undefined && (bancos ?? []).some((b: any) => b.id === contaAtual && contaDeTodasEmpresas(b));
              // Linha da Ficha Sócio: o seletor de sócio fica sempre habilitado (inclusive reembolso/custas e "APENAS EXECUÇÃO").
              const editaSocio = l.revisao === 'ficha' || original.includes('socio') || l.pendencias.includes('socio') || !!escolha.socio;
              const debitaFicha = l.semCredito === 'retirada' && !!l.socio && ehRetirada(l.movimento) && retiradaEhDoSocio(l.movimento, l.socio);
              const nota = l.motivoPendencia ?? (l.semCredito === 'retirada'
                ? (debitaFicha ? `Retirada: só despesa da empresa; sem crédito. A ficha de ${l.socio} é debitada pela classificação "Retirada ${l.socio}".` : `Retirada de ${l.socio}: só despesa da empresa, sem crédito. Atenção: plano/classificação não é "Retirada ${l.socio}", então a ficha não será debitada.`)
                : l.semCredito ? `Sem crédito na ficha (reembolso/custas): despesa em ${l.movimento.banco || '—'}. Escolha um sócio para creditar a ficha.`
                : l.revisao === 'regra' ? `Regra automática: "${l.bancoPlanilha}" → ${l.movimento.banco}` : l.revisao === 'ficha' ? (l.socio ? `Ficha Sócio: crédito na ficha de ${l.socio}` : `Despesa em ${l.movimento.banco || '—'} (não é ficha de sócio)`) : '');
              return <tr key={l.movimento.id} className={`border-t align-top ${l.pendencias.length ? '' : 'bg-green-50/60 dark:bg-green-500/5'}`}>
                <td className="p-2"><span className="font-mono">{l.linha}</span><span className="block text-[10px] text-muted-foreground">{formatDate(l.movimento.dataPagamento || l.movimento.dataVencimento)}</span></td>
                <td className="p-2 overflow-hidden" data-empresa-celula>
                  {original.includes('empresa')
                    ? <SelectBusca value={escolha.empresa ?? ''} disabled={!isAdmin || ocupado} onChange={e => escolher(l.movimento.id, { empresa: e.target.value || undefined, contaId: undefined })} className="field py-1 text-xs w-full" aria-label={`Empresa da linha ${l.linha}`}>
                        <option value="">Escolha a empresa</option>{empresasEscolha.map(e => <option key={e} value={e}>{e}</option>)}
                      </SelectBusca>
                    : <span data-empresa>{l.empresaLinha || '—'}</span>}
                  {l.origemEmpresa && <span className="block text-[10px] text-muted-foreground" data-origem-empresa>{ROTULO_ORIGEM_EMPRESA[l.origemEmpresa]}</span>}
                  {semEmpresa && <span className="block text-[10px] text-amber-800 dark:text-amber-300 break-words" data-motivo-empresa>{l.motivos?.empresa}</span>}
                  {original.includes('filial') || l.pendencias.includes('filial') || escolha.filial
                    ? <div className="space-y-1 mt-1" data-filial-escolha>
                        {l.pendencias.includes('filial') && <span className="block text-[10px] text-amber-800 dark:text-amber-300 break-words" data-filial-nao-cadastrada>{MOTIVO_NAO_CADASTRADA}: "{l.filialPlanilha}"</span>}
                        <SelectBusca value={escolha.filial ?? (l.pendencias.includes('filial') ? '' : String(l.movimento.filial ?? ''))} disabled={!isAdmin || ocupado || !l.empresaLinha} onChange={e => escolher(l.movimento.id, { filial: e.target.value || undefined })} className="field py-1 text-xs w-full" aria-label={`Filial da linha ${l.linha}`}>
                          <option value="">{l.empresaLinha ? 'Escolha a filial' : 'Escolha a empresa primeiro'}</option>
                          {filiaisOficiais(bancos ?? [], l.empresaLinha).map(f => <option key={f} value={f}>{f}</option>)}
                        </SelectBusca>
                        {isAdmin && l.pendencias.includes('filial') && l.empresaLinha && l.filialPlanilha && <button type="button" disabled={ocupado} onClick={() => void cadastrarFilial(l.empresaLinha!, l.filialPlanilha!)} className="text-[11px] text-primary hover:underline text-left disabled:opacity-40">Cadastrar esta filial ("{l.filialPlanilha}" em {l.empresaLinha})</button>}
                      </div>
                    : <span className="block text-[10px] text-muted-foreground truncate" data-filial title={String(l.movimento.filial ?? '')}>{String(l.movimento.filial ?? '').trim() || '—'}</span>}
                  {l.avisoFilial && <span className="block text-[10px] text-sky-800 dark:text-sky-300 break-words" data-aviso-filial>{l.avisoFilial}</span>}
                </td>
                <td className="p-2 overflow-hidden" title={l.movimento.item}>
                  <span className="block text-[10px] text-muted-foreground truncate">{l.bancoPlanilha || <em>(Banco vazio)</em>}</span>
                  <span className="line-clamp-2 break-words [overflow-wrap:anywhere]">{l.movimento.item || '-'}</span>
                </td>
                <td className="p-2 text-right font-mono whitespace-nowrap">{formatCurrency(l.movimento.valor)}</td>
                <td className={`p-2 break-words ${l.motivoPendencia ? 'text-amber-900 dark:text-amber-200' : 'text-muted-foreground'}`}>{nota}{l.aviso && !nota.includes(l.aviso) && <span className="block text-[10px] text-sky-800 dark:text-sky-300" data-aviso>{l.aviso}</span>}</td>
                <td className="p-2 space-y-1.5">
                  {editaConta ? <div className="space-y-1">
                    {/* Sem empresa: a conta espera a empresa — exceto quando a linha já casou com uma conta "Todas" (ex.: Dinheiro),
                        que não exige empresa. */}
                    {semEmpresa && !contaTodasDaLinha
                      ? <SelectBusca disabled value="" className="field py-1 text-xs w-full opacity-70" aria-label={`Conta da linha ${l.linha}`} data-conta-bloqueada><option value="">Escolha a empresa primeiro</option></SelectBusca>
                      : <SelectBusca value={contaAtual ?? ''} disabled={!isAdmin || ocupado} onChange={e => escolher(l.movimento.id, { contaId: e.target.value ? Number(e.target.value) : undefined })} className="field py-1 text-xs w-full" aria-label={`Conta da linha ${l.linha}`}>
                          <option value="">Escolha a conta</option>
                          {opcoesConta.map(b => <option key={b.id} value={b.id}>{rotuloContaEscolha(b as any)}</option>)}
                        </SelectBusca>}
                    {semContaDaEmpresa && <p className="text-[11px] text-amber-800 dark:text-amber-300" role="note">Nenhuma conta cadastrada para esta empresa. {onNavigate
                      ? <button type="button" onClick={() => onNavigate('contas-bancarias')} className="text-primary underline">Contas Bancárias</button>
                      : <span>Cadastre em Contas Bancárias.</span>}</p>}
                    <button type="button" onClick={() => aplicarATodas(l)} disabled={!isAdmin || escolha.contaId === undefined || escolha.contaId === l.contaId || contaPorTexto[chaveContaPorTexto(l)] === escolha.contaId} className="text-[11px] text-primary hover:underline disabled:opacity-40 disabled:no-underline text-left" title={`Só nas linhas da empresa ${empresaDaLinha || '(sem empresa)'}`}>Aplicar a todas as linhas com "{l.bancoPlanilha || '(vazio)'}"{empresaDaLinha ? ` (${empresaDaLinha})` : ''}</button>
                  </div> : <span className="block text-muted-foreground truncate" title={l.movimento.banco}>Conta: {l.movimento.banco}</span>}
                  {original.includes('classificacao') ? <div data-campo-classificacao-plano>
                    <CampoClassificacaoPlano classificacao={escolha.classificacao ?? ''} planoContas={escolha.plano ?? ''} sentido={sentidoInformado(l.movimento) ?? undefined}
                      planoReceitas={planoReceitas} planoDespesas={planoDespesas} disabled={!isAdmin || ocupado} rotulo={`Classificação · Plano da linha ${l.linha}`} className="field py-1 text-xs w-full"
                      onChange={v => escolher(l.movimento.id, { classificacao: v.classificacao || undefined, plano: v.planoContas || undefined })} />
                  </div> : <span className="block text-[10px] text-muted-foreground truncate" title={l.movimento.classificacao}>{l.movimento.classificacao}</span>}
                  {editaSocio && <div data-socio-celula>
                    <SelectBusca value={escolha.socio ?? l.socio ?? ''} disabled={!isAdmin || ocupado} onChange={e => escolher(l.movimento.id, { socio: e.target.value || undefined })} className="field py-1 text-xs w-full" aria-label={`Sócio da linha ${l.linha}`}>
                      <option value="">Escolha o sócio</option><option value={NAO_EH_FICHA}>{NAO_EH_FICHA}</option>{SOCIOS.map(n => <option key={n} value={n}>{n}</option>)}
                    </SelectBusca>
                    <span className="block text-[10px] text-muted-foreground" data-empresa-ficha>Sócio (Ficha Sócio) · Empresa: {empresaDaLinha || '—'}</span>
                  </div>}
                </td>
              </tr>;
            })}</tbody>
          </table></div>
        </div>
      )}

      {creditosFicha.creditos.length + creditosFicha.ignoradas.length + selecionadas.filter(l => l.semCredito).length > 0 && (
        <div className="bg-card rounded-xl border shadow-sm p-4 text-sm space-y-1" aria-label="Ficha Sócio">
          <p className="font-medium">Ficha Sócio: {formatNumber(creditosFicha.creditos.length)} linha(s) geram despesa na empresa de origem e crédito na ficha do sócio</p>
          <ul className="text-xs text-muted-foreground">
            {Object.entries(creditosFicha.creditos.reduce<Record<string, number>>((a, c) => ({ ...a, [c.socio]: Math.round(((a[c.socio] ?? 0) + c.valor) * 100) / 100 }), {})).map(([socio, v]) => <li key={socio}>{socio}: {formatCurrency(v)}</li>)}
          </ul>
          {(() => {
            const sem = selecionadas.filter(l => l.semCredito);
            const n = (m: string) => sem.filter(l => l.semCredito === m).length;
            return sem.length > 0 && <p className="text-xs text-amber-700">Sem crédito na ficha: {formatNumber(n('retirada'))} retirada(s) (só despesa; a ficha é debitada pela classificação "Retirada &lt;nome&gt;"), {formatNumber(n('reembolso'))} reembolso/custas (pedem a conta destino, ou o sócio para creditar a ficha).</p>;
          })()}
          {creditosFicha.ignoradas.length > 0 && <p className="text-xs text-amber-700">{formatNumber(creditosFicha.ignoradas.length)} linha(s) com valor negativo não geram crédito na ficha (estorno: ajuste na página Fichas).</p>}
          <p className="text-xs text-muted-foreground">Os créditos são lançados ao importar (administrador) e não se repetem numa reimportação.</p>
        </div>
      )}

      {/* Importação */}
      <div className="bg-card rounded-xl border shadow-sm p-5 space-y-3">
        {nomeRepetido && progresso.fase !== 'concluido' && (
          <div role="alert" aria-label="Nome de arquivo repetido" className={`rounded-lg border p-3 text-sm space-y-2 ${confirmaOutraPlanilha ? 'border-green-300' : 'border-amber-300 bg-amber-50 text-amber-900'}`}>
            <p className="flex gap-2"><AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" /><span>{nomeRepetido.texto}</span></p>
            <label className="flex items-center gap-2"><input type="checkbox" checked={confirmaOutraPlanilha} onChange={e => setConfirmaOutraPlanilha(e.target.checked)} disabled={ocupado} /> Confirmo que é outra planilha</label>
          </div>
        )}
        {progresso.fase === 'gravando' && <><p className="text-sm font-medium flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin text-primary" /> Importando {formatNumber(progresso.feitas)} de {formatNumber(progresso.total)}...</p><Barra pct={pct} /></>}
        {progresso.fase === 'conferindo' && <p className="text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Conferindo o que foi gravado...</p>}
        {progresso.fase === 'falhou' && <><div className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-800 flex gap-2"><AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" /><span>Parou: {formatNumber(progresso.feitas)} de {formatNumber(progresso.total)} gravadas. Erro: {progresso.mensagem}. "Continuar" envia só o que faltou, sem duplicar.</span></div><Barra pct={pct} erro /></>}
        <div className="flex flex-wrap gap-3 items-center">
          {progresso.fase === 'falhou'
            ? <button onClick={continuar} className="bg-primary text-primary-foreground px-6 py-2.5 rounded-lg text-sm font-medium flex items-center gap-2"><RotateCcw className="w-4 h-4" /> Continuar</button>
            : <button onClick={importar} disabled={ocupado || !jaImportadas || !paraGravar.length || aguardandoEscolha.length > 0 || bloqueadoPorNegativos || bloqueadoPorNome || progresso.fase === 'concluido'} className="bg-primary text-primary-foreground px-6 py-2.5 rounded-lg text-sm font-medium disabled:opacity-50 flex items-center gap-2"><Upload className="w-4 h-4" /> {jaImportadas ? `Importar ${formatNumber(paraGravar.length)} lançamento(s)` : 'Verificando linhas já importadas…'}</button>}
          {aguardandoEscolha.length > 0 && <span className="text-sm text-amber-800">Faltam escolher {formatNumber(aguardandoEscolha.length)} linha(s).</span>}
          {bloqueadoPorNome && <span className="text-sm text-amber-800">Renomeie o arquivo ou confirme que é outra planilha.</span>}
          {bloqueadoPorNegativos && <span className="text-sm text-amber-800">Confirme os {formatNumber(negativas.length)} valor(es) negativo(s) acima.</span>}
          {progresso.fase === 'concluido' && <span className="text-sm text-green-700 flex items-center gap-1.5"><CheckCircle className="w-4 h-4" /> Importação concluída (lote {lote}).</span>}
        </div>
      </div>

      {/* Conferência */}
      {conferencia && totaisConferencia && (
        <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
          <div className="p-4 border-b flex flex-wrap items-center gap-3">
            <h2 className="font-display font-semibold">Conferência: planilha x gravado (por banco e competência)</h2>
            <span className={`text-sm font-medium ${conferencia.every(g => g.difQtd === 0 && g.difSoma === 0) ? 'text-green-700' : 'text-red-700'}`}>
              Diferença total: {formatNumber(totaisConferencia.qg - totaisConferencia.qp)} linha(s) · {formatCurrency(Math.round((totaisConferencia.sg - totaisConferencia.sp) * 100) / 100)}
            </span>
            <button onClick={() => baixar(`conferencia_${lote}.csv`, csvConferencia(conferencia))} className="ml-auto text-xs px-3 py-1.5 rounded-lg border flex items-center gap-1.5"><Download className="w-3.5 h-3.5" /> Baixar CSV</button>
          </div>
          <div className="overflow-x-auto max-h-[480px]"><table className="w-full text-sm">
            <thead className="bg-muted/50 sticky top-0"><tr><th className="text-left p-2">Banco</th><th className="text-left p-2">Competência</th><th className="text-right p-2">Qtd planilha</th><th className="text-right p-2">Soma planilha</th><th className="text-right p-2">Qtd gravada</th><th className="text-right p-2">Soma gravada</th><th className="text-right p-2">Dif. qtd</th><th className="text-right p-2">Dif. soma</th></tr></thead>
            <tbody>{conferencia.map(g => { const ok = g.difQtd === 0 && g.difSoma === 0; return <tr key={`${g.banco}|${g.competencia}`} className={`border-t ${ok ? '' : 'bg-red-50/60'}`}>
              <td className="p-2">{g.banco}</td><td className="p-2">{g.competencia ? formatCompetencia(g.competencia) : '-'}</td>
              <td className="p-2 text-right font-mono">{formatNumber(g.qtdPlanilha)}</td><td className="p-2 text-right font-mono">{formatCurrency(g.somaPlanilha)}</td>
              <td className="p-2 text-right font-mono">{formatNumber(g.qtdGravada)}</td><td className="p-2 text-right font-mono">{formatCurrency(g.somaGravada)}</td>
              <td className={`p-2 text-right font-mono ${g.difQtd ? 'text-red-700 font-semibold' : 'text-green-700'}`}>{formatNumber(g.difQtd)}</td>
              <td className={`p-2 text-right font-mono ${g.difSoma ? 'text-red-700 font-semibold' : 'text-green-700'}`}>{formatCurrency(g.difSoma)}</td>
            </tr>; })}</tbody>
            <tfoot><tr className="border-t-2 bg-muted/30 font-semibold"><td className="p-2" colSpan={2}>Total</td><td className="p-2 text-right font-mono">{formatNumber(totaisConferencia.qp)}</td><td className="p-2 text-right font-mono">{formatCurrency(totaisConferencia.sp)}</td><td className="p-2 text-right font-mono">{formatNumber(totaisConferencia.qg)}</td><td className="p-2 text-right font-mono">{formatCurrency(totaisConferencia.sg)}</td><td className="p-2 text-right font-mono">{formatNumber(totaisConferencia.qg - totaisConferencia.qp)}</td><td className="p-2 text-right font-mono">{formatCurrency(Math.round((totaisConferencia.sg - totaisConferencia.sp) * 100) / 100)}</td></tr></tfoot>
          </table></div>
          <p className="px-4 py-2 text-[11px] text-muted-foreground border-t">Linhas descartadas aparecem com o banco da planilha e "descartada: motivo" (quantidade na planilha, nada gravado).</p>
        </div>
      )}

      {/* Corrigir um mês */}
      {selecionadas.length > 0 && (
        <div className="bg-card rounded-xl border shadow-sm p-5 space-y-3">
          <h2 className="font-display font-semibold flex items-center gap-2"><RefreshCw className="w-5 h-5 text-primary" /> Corrigir um mês</h2>
          <p className="text-xs text-muted-foreground">Compara esta planilha com o que já está no app para uma conta e um mês ({tipoEscopo === 'tudo' ? 'despesas e receitas' : tipoEscopo}). "Importar só o que falta" não apaga nada. "Apagar e reimportar" (administrador) apaga só os lançamentos deste tipo, conta e mês (nunca extratos) e importa de novo.</p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-sm space-y-1"><span className="block">Banco</span><SelectBusca value={reBanco} onChange={e => { setReBanco(e.target.value); setReCompetencia(''); setReContagem(null); }} disabled={ocupado} className="field min-w-[260px]"><option value="">Selecione</option>{bancosDoArquivo.map(b => <option key={b} value={b}>{b}</option>)}</SelectBusca></label>
            <label className="text-sm space-y-1"><span className="block">Mês pelo(a)</span><SelectBusca value={reCriterio} onChange={e => { setReCriterio(e.target.value as 'pagamento' | 'competencia'); setReCompetencia(''); setReContagem(null); }} disabled={ocupado} className="field"><option value="pagamento">Data de pagamento</option><option value="competencia">Competência</option></SelectBusca></label>
            <label className="text-sm space-y-1"><span className="block">Mês</span><SelectBusca value={reCompetencia} onChange={e => { setReCompetencia(e.target.value); setReContagem(null); }} disabled={ocupado || !reBanco} className="field min-w-[140px]"><option value="">Selecione</option>{mesesDoBanco.map(c => <option key={c} value={c}>{formatCompetencia(c)}</option>)}</SelectBusca></label>
          </div>
          {reBanco && reCompetencia && (
            <div className="rounded-lg border p-3 text-sm space-y-2">
              <p>Planilha: <strong>{formatNumber(linhasReimportar.length)}</strong> linha(s) ({formatCurrency(linhasReimportar.reduce((s, l) => s + l.movimento.valor, 0))}) · App: <strong>{formatNumber(appDoMes.length)}</strong> ({formatCurrency(appDoMes.reduce((s, m) => s + Math.abs(Number(m.valor) || 0), 0))}) · <span className={faltantes.length ? 'text-red-700 font-semibold' : 'text-green-700'}>faltam no app: {formatNumber(faltantes.length)} ({formatCurrency(faltantes.reduce((s, l) => s + l.movimento.valor, 0))})</span></p>
              {faltantes.length > 0 && <>
                <div className="max-h-48 overflow-auto border rounded"><table className="w-full text-xs"><thead className="bg-muted/50 sticky top-0"><tr><th className="text-left p-1.5">Linha</th><th className="text-left p-1.5">Pagamento</th><th className="text-left p-1.5">Vencimento</th><th className="text-left p-1.5">Classificação</th><th className="text-left p-1.5">Item</th><th className="text-right p-1.5">Valor</th></tr></thead>
                  <tbody>{faltantes.slice(0, 200).map(l => <tr key={l.movimento.id} className="border-t"><td className="p-1.5 font-mono">{l.linha}</td><td className="p-1.5">{formatDate(l.movimento.dataPagamento)}</td><td className="p-1.5">{formatDate(l.movimento.dataVencimento)}</td><td className="p-1.5">{l.movimento.classificacao}</td><td className="p-1.5 truncate max-w-[280px]" title={l.movimento.item}>{l.movimento.item}</td><td className="p-1.5 text-right font-mono">{formatCurrency(l.movimento.valor)}</td></tr>)}</tbody></table></div>
                <button onClick={importarFaltantes} disabled={ocupado} className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium disabled:opacity-50 flex items-center gap-2"><Upload className="w-4 h-4" /> Importar só as {formatNumber(faltantes.length)} linha(s) que faltam</button>
              </>}
            </div>
          )}
          {isAdmin && reBanco && reCompetencia && <>
            <button onClick={contarReimportacao} disabled={ocupado} className="px-4 py-2 rounded-lg border text-sm disabled:opacity-50">Apagar e reimportar: ver o que será apagado</button>
            {reContagem && (
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-900 space-y-2">
                <p>Serão <strong>apagados {formatNumber(reContagem.quantidade)}</strong> lançamento(s) {tipoEscopo === 'tudo' ? '' : `de ${tipoEscopo} `}de {reBanco} com {reCriterio === 'pagamento' ? 'pagamento' : 'competência'} em {formatCompetencia(reCompetencia)}{reContagem.conciliados ? <> (<strong>{formatNumber(reContagem.conciliados)} já conciliados</strong> — a conciliação deles será perdida)</> : null} e <strong>importados {formatNumber(linhasReimportar.length)}</strong> da planilha ({formatCurrency(linhasReimportar.reduce((s, l) => s + l.movimento.valor, 0))}).</p>
                <label className="flex items-center gap-2"><input type="checkbox" checked={reConfirmo} onChange={e => setReConfirmo(e.target.checked)} /> Confirmo apagar e importar de novo</label>
                <button onClick={reimportar} disabled={!reConfirmo || ocupado} className="px-4 py-2 rounded-lg bg-red-600 text-white text-sm font-medium disabled:opacity-50 flex items-center gap-2">{reOcupado && <Loader2 className="w-4 h-4 animate-spin" />} Apagar e reimportar</button>
              </div>
            )}
          </>}
        </div>
      )}

      {/* Amostra */}
      <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
        <div className="p-4 border-b"><p className="font-medium">Amostra</p><p className="text-xs text-muted-foreground">Primeiras {Math.min(LINHAS_AMOSTRA, selecionadas.length)} de {formatNumber(selecionadas.length)} linhas, como serão gravadas.</p></div>
        <div className="overflow-x-auto max-h-[420px]"><table className="w-full text-xs min-w-[1300px]">
          <thead className="bg-muted/50 sticky top-0"><tr><th className="text-left p-2">Linha</th><th className="text-left p-2">Vencimento</th><th className="text-left p-2">Pagamento</th><th className="text-left p-2">Competência</th><th className="text-left p-2">Classificação</th><th className="text-left p-2">Plano</th><th className="text-left p-2">Item</th><th className="text-left p-2">Forma</th><th className="text-left p-2">Banco</th><th className="text-left p-2">Filial</th><th className="text-right p-2">Valor</th></tr></thead>
          <tbody>{selecionadas.slice(0, LINHAS_AMOSTRA).map(({ movimento: m, linha, bancoPlanilha }) => <tr key={m.id} className="border-t">
            <td className="p-2 font-mono">{linha}</td><td className="p-2">{formatDate(m.dataVencimento)}</td><td className="p-2">{formatDate(m.dataPagamento)}</td><td className="p-2">{formatCompetencia(m.competencia ?? '')}</td>
            <td className="p-2">{m.classificacao}</td><td className="p-2">{m.planoContas || '-'}</td><td className="p-2 max-w-[280px] truncate" title={m.item}>{m.item || '-'}</td><td className="p-2">{m.formaPagamento || '-'}</td>
            <td className="p-2" title={bancoPlanilha !== m.banco ? `Na planilha: ${bancoPlanilha}` : undefined}>{m.banco}</td><td className="p-2">{m.filial || '-'}</td><td className="p-2 text-right font-mono">{formatCurrency(m.valor)}</td>
          </tr>)}</tbody>
        </table></div>
      </div>
    </>}
  </div>;
}

function Indicador({ titulo, valor, detalhe, destaque, alerta }: { titulo: string; valor: string; detalhe?: string; destaque?: boolean; alerta?: boolean }) {
  return <div className={`rounded-lg border p-3 ${destaque ? 'border-primary/40 bg-primary/5' : alerta ? 'border-red-200 bg-red-50' : ''}`}>
    <p className="text-xs text-muted-foreground">{titulo}</p><p className="text-lg font-bold font-mono">{valor}</p>{detalhe && <p className="text-xs text-muted-foreground">{detalhe}</p>}
  </div>;
}

function Barra({ pct, erro }: { pct: number; erro?: boolean }) {
  return <div className="h-3 bg-muted rounded-full overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><div className={`h-full rounded-full transition-all ${erro ? 'bg-red-500' : 'bg-primary'}`} style={{ width: `${pct}%` }} /></div>;
}

/** Antes de importar: contagem por competência × mês de pagamento, linhas que não entram (cada uma com o motivo)
 *  e totais por conta e competência. Lidas = importadas + não entram, sempre (nada some em silêncio). */
function ResumoAntesDeImportar({ total, gravar, resumo, naoEntram, totaisConta, verificando, idsRepetidos, arquivo, baixar }: {
  total: number; gravar: number; resumo: ReturnType<typeof resumoPorCompetenciaPagamento>; naoEntram: ReturnType<typeof linhasQueNaoEntram>;
  totaisConta: ReturnType<typeof totaisPorContaCompetencia>; verificando: boolean; idsRepetidos: { id: string; aba: string; linha: number }[];
  arquivo: string; baixar: (nome: string, conteudo: string) => void;
}) {
  const bate = gravar + naoEntram.length === total;
  const porMotivo = naoEntram.reduce<Record<string, number>>((a, l) => ({ ...a, [l.motivo]: (a[l.motivo] ?? 0) + 1 }), {});
  const csv = () => {
    const cel = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const linhas = [['Aba', 'Linha', 'Motivo', 'Detalhe', 'Banco', 'Valor', 'Competência', 'Pagamento', 'Item'], ...naoEntram.map(l => [l.aba, l.linha, l.motivo, l.detalhe, l.banco, l.valor.toFixed(2).replace('.', ','), l.competencia, l.pagamento, l.item])];
    baixar(`nao_entram_${arquivo.replace(/\.[^.]+$/, '')}.csv`, '\ufeff' + linhas.map(l => l.map(cel).join(';')).join('\n'));
  };
  return (
    <div className="space-y-3" aria-label="Resumo antes de importar">
      <p className={`text-sm font-medium ${bate ? 'text-green-800 dark:text-green-400' : 'text-red-700'}`}>
        {formatNumber(total)} linha(s) lidas = {formatNumber(gravar)} a importar + {formatNumber(naoEntram.length)} que não entram
        {Object.keys(porMotivo).length ? ` (${Object.entries(porMotivo).map(([m, n]) => `${formatNumber(n)} ${m}`).join(', ')})` : ''}
        {verificando ? ' · verificando as já importadas…' : ''}{bate ? '' : ' — a soma não bate, confira antes de importar'}
      </p>
      {idsRepetidos.length > 0 && <p className="text-xs text-amber-700">{formatNumber(idsRepetidos.length)} linha(s) com a mesma identificação de outra (mesma aba e número de linha) receberam um sufixo e serão gravadas normalmente.</p>}
      <div className="overflow-x-auto border rounded-lg"><table className="w-full text-xs" aria-label="Contagem por competência e mês de pagamento">
        <thead className="bg-muted/50"><tr><th className="text-left p-2">Competência</th><th className="text-left p-2">Mês do pagamento</th><th className="text-right p-2">Lidas</th><th className="text-right p-2">A importar</th><th className="text-right p-2">Valor a importar</th><th className="text-right p-2">Não entram</th><th className="text-left p-2">Motivos</th></tr></thead>
        <tbody>{resumo.map(r => (
          <tr key={`${r.competencia}|${r.pagamento}`} className="border-t" data-competencia={r.competencia} data-pagamento={r.pagamento}>
            <td className="p-2">{r.competencia ? formatCompetencia(r.competencia) : '—'}</td><td className="p-2">{r.pagamento ? formatCompetencia(r.pagamento) : 'sem pagamento'}</td>
            <td className="p-2 text-right font-mono">{formatNumber(r.lidas)}</td><td className="p-2 text-right font-mono">{formatNumber(r.importar)}</td>
            <td className="p-2 text-right font-mono">{formatCurrency(r.valorImportar)}</td>
            <td className={`p-2 text-right font-mono ${r.naoEntram ? 'text-red-700' : ''}`}>{formatNumber(r.naoEntram)}</td>
            <td className="p-2">{Object.entries(r.motivos).map(([m, n]) => `${n} ${m}`).join(', ') || '—'}</td>
          </tr>
        ))}</tbody>
      </table></div>
      {naoEntram.length > 0 && (
        <details className="text-sm" open={naoEntram.length <= 50}>
          <summary className="cursor-pointer text-red-700">Linhas que não entram, com o motivo ({formatNumber(naoEntram.length)})</summary>
          <div className="mt-2 flex justify-end"><button type="button" onClick={csv} className="text-xs px-3 py-1.5 rounded-lg border flex items-center gap-1.5"><Download className="w-3.5 h-3.5" /> Baixar CSV</button></div>
          <div className="overflow-x-auto max-h-72 mt-2"><table className="w-full text-xs" aria-label="Linhas que não entram"><thead className="bg-muted/50 sticky top-0"><tr><th className="text-left p-2">Aba</th><th className="text-left p-2">Linha</th><th className="text-left p-2">Motivo</th><th className="text-left p-2">Detalhe</th><th className="text-left p-2">Banco</th><th className="text-right p-2">Valor</th><th className="text-left p-2">Comp.</th><th className="text-left p-2">Pag.</th><th className="text-left p-2">Item</th></tr></thead>
            <tbody>{naoEntram.slice(0, 500).map(l => <tr key={`${l.aba}-${l.linha}-${l.motivo}`} className="border-t" data-motivo={l.motivo}><td className="p-2">{l.aba}</td><td className="p-2 font-mono">{l.linha}</td><td className="p-2">{l.motivo}</td><td className="p-2">{l.detalhe}</td><td className="p-2">{l.banco || '-'}</td><td className="p-2 text-right font-mono">{formatCurrency(l.valor)}</td><td className="p-2">{l.competencia ? formatCompetencia(l.competencia) : '-'}</td><td className="p-2">{l.pagamento ? formatCompetencia(l.pagamento) : '-'}</td><td className="p-2 truncate max-w-[260px]" title={l.item}>{l.item || '-'}</td></tr>)}</tbody></table></div>
        </details>
      )}
      <details className="text-sm">
        <summary className="cursor-pointer">Totais a importar por conta e competência ({formatNumber(totaisConta.length)})</summary>
        <div className="overflow-x-auto max-h-72 mt-2"><table className="w-full text-xs" aria-label="Totais por conta e competência"><thead className="bg-muted/50 sticky top-0"><tr><th className="text-left p-2">Conta</th><th className="text-left p-2">Empresa</th><th className="text-left p-2">Competência</th><th className="text-right p-2">Linhas</th><th className="text-right p-2">Receitas</th><th className="text-right p-2">Despesas</th></tr></thead>
          <tbody>{totaisConta.map(t => <tr key={`${t.banco}|${t.empresa}|${t.competencia}`} className="border-t"><td className="p-2">{t.banco}</td><td className="p-2">{t.empresa}</td><td className="p-2">{t.competencia ? formatCompetencia(t.competencia) : '-'}</td><td className="p-2 text-right font-mono">{formatNumber(t.qtd)}</td><td className="p-2 text-right font-mono">{formatCurrency(t.receitas)}</td><td className="p-2 text-right font-mono">{formatCurrency(t.despesas)}</td></tr>)}</tbody></table></div>
      </details>
    </div>
  );
}
