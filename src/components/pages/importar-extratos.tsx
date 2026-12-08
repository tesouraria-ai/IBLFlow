'use client';
import { SelectBusca } from '@/components/select-busca';
import { CampoClassificacaoPlano } from '@/components/campo-classificacao-plano';
import { useState, useCallback, useEffect, useMemo } from 'react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { AVISO_DCTO_DIFERENTE, avisoLoteSobreposto, dctoDiferente, duplicidadesNaImportacao, lotesSobrepostos, MOTIVO_POSSIVEL_DUPLICIDADE, paresNaImportacao, rotuloDoLote, rotuloDoParImportacao, type LoteSobreposto, type TipoParImportacao } from '@/lib/conciliacao-extrato';
import { competenciaDe, erroSentidoClassificacao, formatCompetencia, formatCurrency, formatDate, sentidoInformado } from '@/lib/utils';
import { aposOCorte, checarSaldoNoCorte, dataDeCorte, type LinhaSaldo } from '@/lib/extrato-corte';
import { useStore } from '@/lib/store';
import { AVISO_FORA_DA_CONCILIACAO, foraDaConciliacao } from '@/lib/conta-conciliacao';
import { registrarImportacao } from '@/lib/auditoria';
import { buscarExistentesNoBanco, MOTIVO_DUPLICADA, periodoDasLinhas, type LinhaDuplicada } from '@/lib/extrato-duplicadas';
import { ordenarContasBancarias } from '@/lib/utils';
import { parseCsvText, parsePdfFile, normalizarDataExtrato, valorExtrato, lerTextoDeArquivo, type ExtratoParseResult } from '@/lib/extrato-parser';
import { movimentosDoExtrato, paraGravar } from '@/lib/extrato-importacao';
import { prepararParesModobank, reclassificarExistentesModobank, ehContaModobank, type PreparoParesModobank } from '@/lib/extrato-modobank-gravacao';
import { CONTA_MODOBANK } from '@/lib/extrato-modobank';
import { ImportacaoLoteExtratos } from '@/components/importacao-lote-extratos';
import { CabecalhoExtrato, type IdentificacaoExtrato } from '@/components/cabecalho-extrato';
import { contaDoArquivo, contasPermitidas } from '@/lib/importacao-lote';
import { mapFiliais } from '@/lib/classificador';
import { conferirEmpresaFilial, empresasDoCadastro, filiaisOficiais, grupoDaEmpresa } from '@/lib/cadastro-empresa-filial';
import { useIsAdmin } from '@/hooks/use-is-admin';
import { Upload, FileText, CheckCircle, AlertTriangle, ArrowRight, X } from 'lucide-react';
import type { Movimento } from '@/lib/types';
import { semClassificacao } from '@/lib/a-classificar';

type Step = 'upload' | 'conferir' | 'classificar' | 'validacao';

/** Ordem da etapa Classificar: sem classificação primeiro; em cada grupo, por data (mais antiga primeiro); empate mantém
 *  a ordem do extrato. */

export function ordenarParaClassificar<T extends { classificacao?: string | null; dataPagamento?: string | null; dataLancamento?: string | null }>(linhas: T[]): T[] {
  const data = (m: T) => String(m.dataPagamento || m.dataLancamento || '').slice(0, 10);
  return linhas.map((m, i) => ({ m, i })).sort((a, b) =>
    Number(!!String(a.m.classificacao ?? '').trim()) - Number(!!String(b.m.classificacao ?? '').trim())
    || data(a.m).localeCompare(data(b.m)) || a.i - b.i).map(x => x.m);
}

export function ImportarExtratos() {
  const [step, setStep] = useState<Step>('upload');
  const [file, setFile] = useState<File | null>(null);
  // Vários arquivos de uma vez (lote): com um arquivo só, segue o fluxo de um arquivo, sem mudança.
  const [arquivosLote, setArquivosLote] = useState<File[]>([]);
  const [emLote, setEmLote] = useState(false);
  const [parsedRows, setParsedRows] = useState<any[]>([]);
  const [classified, setClassified] = useState<Movimento[]>([]);
  const [empresa, setEmpresa] = useState('');
  const [filial, setFilial] = useState('');
  const [conta, setConta] = useState('');
  const [contaNumero, setContaNumero] = useState('');
  // De quem é o extrato: o que o arquivo trouxe (mesma regra de identificação de sempre) e, se a conta não foi
  // identificada, a conta escolhida à mão (só entre as contas permitidas; empresa e filial vêm dela).
  const [leitura, setLeitura] = useState<{ identificada: boolean; numeroLido?: string; agencia?: string; conta?: string; contaNumero?: string; filial?: string; empresa?: string } | null>(null);
  const [contaEscolhidaId, setContaEscolhidaId] = useState<number | undefined>();
  const [erro, setErro] = useState('');
  const [ignoradosZerados, setIgnoradosZerados] = useState(0);
  // Data de corte: dia anterior à "Data da operação" do extrato (sem ela, hoje − 1). Editável.
  const [corte, setCorte] = useState(() => dataDeCorte(undefined));
  const [dataOperacao, setDataOperacao] = useState<string | undefined>();
  const [saldoAnterior, setSaldoAnterior] = useState<number | undefined>();
  // Conferência do arquivo (extratos com layout próprio, como o Modobank) e o par da transferência Modobank → ML NET.
  const [conferenciaArquivo, setConferenciaArquivo] = useState<NonNullable<ExtratoParseResult['conferencia']> | null>(null);
  const [avisosArquivo, setAvisosArquivo] = useState<string[]>([]);
  const [paresModobank, setParesModobank] = useState<(PreparoParesModobank & { contaNome: string }) | null>(null);
  const [confirmarParesModobank, setConfirmarParesModobank] = useState(false);
  const [erroParesModobank, setErroParesModobank] = useState('');
  // Inclusão manual (marcar/desmarcar); sem escolha, vale a regra do corte (até o corte = marcado).
  const [incluir, setIncluir] = useState<Record<string, boolean>>({});
  const { empresas, bancos, planoDespesas, planoReceitas, gravarExtrato, addAtividade, adicionarFilial } = useStore();
  const isAdmin = useIsAdmin();
  // Empresa e filial SEMPRE do cadastro: a conta identificada no cadastro manda; senão o texto (empresa/filial) tem de
  // casar com o cadastro; sem correspondência, Classificar fica bloqueado até escolher.
  const [versaoFiliais, setVersaoFiliais] = useState(0);
  const cadastradas = useMemo(() => empresasDoCadastro(empresas ?? [], (bancos ?? []) as any), [empresas, bancos]);

  const planosDaClassificacao = (classificacao: string) => {
    const cl = String(classificacao ?? '').toUpperCase();
    if (!cl) return [] as any[];
    const codigoPorClassificacao: Record<string, string> = {
      'RECEITAS': '1.1',
      'REPASSES ( C )': '1.3',
      'CUSTOS COM VEICULOS': '2.1',
      'CUSTOS DOS PRODUTOS E INSU.': '2.2',
      'CUSTOS TRABALHISTAS': '2.3',
      'DESPESAS FINANCEIRAS': '2.4',
      'DESPESAS TRIBUTÁRIAS': '2.5',
      'OUTRAS DESPESAS C/ IMÓVEIS': '2.6',
      'OUTRAS DESPESAS OPERACIONAIS': '2.7',
      'RETIRADAS DOS SÓCIOS': '2.8',
      'PARCELAMENTOS': '2.9',
      'REPASSES ( D )': '2.10',
    };
    const codigo = codigoPorClassificacao[cl];
    const catalogo = codigo?.startsWith('1.') ? (planoReceitas ?? []) : (planoDespesas ?? []);
    const vistos = new Set<string>();
    return catalogo
      .filter((p: any) => {
        const pCodigo = String(p.codigo ?? '');
        return codigo ? (pCodigo === codigo || pCodigo.startsWith(`${codigo}.`)) : String(p.categoria ?? '').toUpperCase() === cl;
      })
      .filter((p: any) => {
        const chave = p.codigo ? String(p.codigo).trim() : `nome::${String(p.nome ?? '').trim().toUpperCase()}`;
        if (vistos.has(chave)) return false;
        vistos.add(chave);
        return true;
      })
      .sort((a: any, b: any) => String(a.codigo ?? '').localeCompare(String(b.codigo ?? ''), undefined, { numeric: true }));
  };

  // Um arquivo: fluxo de um arquivo (como antes). Dois ou mais: lote.
  const escolherArquivos = (lista: FileList | File[] | null | undefined) => {
    const arquivos = [...(lista ?? [])];
    if (!arquivos.length) return;
    setErro('');
    if (arquivos.length === 1) { setFile(arquivos[0]!); setArquivosLote([]); }
    else { setFile(null); setArquivosLote(arquivos); }
  };

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    escolherArquivos(e.dataTransfer?.files);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    escolherArquivos(e.target?.files);
    e.target.value = '';
  };

  const contasDaEscolha = useMemo(() => contasPermitidas((bancos ?? []) as any), [bancos]);
  const escolherConta = (id: number | undefined) => {
    setContaEscolhidaId(id);
    const b = id === undefined ? undefined : contasDaEscolha.find(c => c.id === id);
    // Como os campos manuais da importação: conta escolhida, sem número lido; empresa e filial da conta.
    setConta(b?.nome ?? ''); setContaNumero(''); setEmpresa(b?.empresaNome ?? ''); setFilial(b?.filial ?? '');
  };
  const identificacao = useMemo<IdentificacaoExtrato | null>(() => {
    if (!leitura) return null;
    if (!leitura.identificada) return { identificada: false, numeroLido: leitura.numeroLido, agencia: leitura.agencia, conta, empresa, filial };
    // Conferência com o cadastro de contas (só aviso): conta fora do cadastro, empresa/filial divergente ou sem filial.
    const c = contaDoArquivo(leitura, (bancos ?? []) as any);
    const doArquivo = `${leitura.conta ?? '—'} · ${leitura.empresa || '—'} · ${leitura.filial || '—'}`;
    const conferir = c.situacao === 'ok' ? undefined
      : { arquivo: doArquivo, cadastro: c.cadastro ? `${c.cadastro.nome} · ${c.cadastro.empresaNome || '—'} · ${c.cadastro.filial || 'sem filial'}` : (c.motivo ?? 'conta não está no cadastro') };
    return { identificada: true, agencia: leitura.agencia, conta: leitura.conta ?? conta, empresa: leitura.empresa ?? empresa, filial: leitura.filial ?? filial, ...(conferir ? { conferir } : {}) };
  }, [leitura, bancos, conta, empresa, filial]);
  const contaPendente = !!leitura && !leitura.identificada && contaEscolhidaId === undefined;
  const destinoCadastro = useMemo(() => {
    const c = leitura?.identificada ? contaDoArquivo(leitura, (bancos ?? []) as any) : null;
    if (c?.situacao === 'ok' && c.destino) return { empresa: c.destino.empresa, filial: c.destino.filial } as ReturnType<typeof conferirEmpresaFilial>;
    // Conta do arquivo achada no cadastro (mesmo com empresa/filial divergente, que só gera o aviso "Conferir conta"):
    // grava a empresa e a filial do cadastro, nunca as do arquivo.
    if (c?.cadastro) return conferirEmpresaFilial({ empresa: c.cadastro.empresaNome, filial: c.cadastro.filial }, (bancos ?? []) as any, cadastradas);
    return conferirEmpresaFilial({ empresa, filial }, (bancos ?? []) as any, cadastradas);
  }, [leitura, bancos, empresa, filial, cadastradas, versaoFiliais]); // eslint-disable-line react-hooks/exhaustive-deps
  const cadastrarFilial = async () => {
    if (!isAdmin || !destinoCadastro.empresa || !filial.trim()) return;
    try { await adicionarFilial(grupoDaEmpresa(destinoCadastro.empresa), filial.trim()); setVersaoFiliais(v => v + 1); toast.success(`Filial ${filial.trim()} cadastrada em ${destinoCadastro.empresa}.`); }
    catch { toast.error('Não foi possível cadastrar a filial.'); }
  };

  const processFile = async () => {
    if (!file) return;
    setErro('');
    try {
      const extensao = file.name.toLowerCase().split('.').pop();
      if (extensao !== 'pdf' && extensao !== 'csv') throw new Error('Formato não suportado nesta versão. Utilize um extrato PDF ou CSV.');
      const result = extensao === 'pdf' ? await parsePdfFile(file) : parseCsvText(await lerTextoDeArquivo(file));
      if (!result.rows.length) throw new Error('Nenhuma operação encontrada antes de Lançamentos Futuros ou TOTAL.');
      // Identificada = número da conta no arquivo e no mapa da importação (a regra não muda). Sem isso, a conta é escolhida
      // à mão na etapa Conferir (Classificar fica bloqueado até a escolha).
      const identificada = !!result.contaNumero && !!(mapFiliais as Record<string, unknown>)[result.contaNumero];
      setLeitura({ identificada, numeroLido: result.contaNumero, agencia: result.agencia, conta: result.conta, contaNumero: result.contaNumero, filial: result.filial, empresa: result.empresa });
      if (identificada) {
        if (result.empresa) setEmpresa(result.empresa);
        if (result.filial) setFilial(result.filial);
        if (result.conta) setConta(result.conta);
        if (result.contaNumero) setContaNumero(result.contaNumero);
        setContaEscolhidaId(undefined);
      } else {
        // Conta já escolhida na tela inicial e permitida: vem pré-selecionada (empresa e filial da conta).
        const pre = contasPermitidas((bancos ?? []) as any).find(b => b.nome === conta);
        escolherConta(pre?.id);
      }
      setDataOperacao(result.dataOperacao);
      setCorte(dataDeCorte(result.dataOperacao));
      setSaldoAnterior(result.saldoAnterior);
      setConferenciaArquivo(result.conferencia ?? null);
      setAvisosArquivo(result.avisos ?? []);
      setParesModobank(null); setConfirmarParesModobank(false); setErroParesModobank('');
      setIncluir({});
      setParsedRows(result.rows);
      setStep('conferir');
    } catch (err) {
      console.error('Error parsing file:', err);
      setErro(err instanceof Error ? err.message : 'Não foi possível ler o extrato. Verifique o arquivo e tente novamente.');
    }
  };

  const classificar = () => {
    if (destinoCadastro.bloqueio) { toast.error(destinoCadastro.bloqueio); return; }
    const { movimentos, ignoradosZerados: zerados } = movimentosDoExtrato(parsedRows, { conta, contaNumero, filial: destinoCadastro.filial ?? '', empresa: destinoCadastro.empresa ?? '' });
    setIgnoradosZerados(zerados);
    setClassified(movimentos);
    setStep('classificar');
    // Par da transferência Modobank → ML NET: procura no app (período do arquivo) e mostra o que vai ser reclassificado.
    setParesModobank(null); setConfirmarParesModobank(false); setErroParesModobank('');
    const contaEhMLNet = destinoCadastro.empresa === 'ML NET';
    if (ehContaModobank(conta) || contaEhMLNet) {
      const contasMLNet = (bancos ?? []).filter((b: any) => b.empresaNome === 'ML NET').map((b: any) => String(b.nome));
      prepararParesModobank({ novos: movimentos, conta, contaEhMLNet, contasMLNet })
        .then(r => { setClassified(r.novos); setParesModobank({ ...r, contaNome: conta }); })
        .catch(e => setErroParesModobank(e instanceof Error ? e.message : 'Não foi possível conferir a transferência entre o Modobank e a ML NET.'));
    }
  };

  const atualizarClassificado = (id: string, campo: 'classificacao' | 'planoContas' | 'competencia' | 'classificacaoPlano', valor: string | { classificacao: string; planoContas: string }) => {
    setClassified(atual => atual.map(m => {
      if (m.id !== id) return m;
      // Campo único Classificação · Plano: grava os dois (separados) de uma vez.
      if (typeof valor !== 'string') return { ...m, classificacao: valor.classificacao, planoContas: valor.planoContas };
      if (campo === 'competencia') return /^\d{4}-\d{2}$/.test(valor) ? { ...m, competencia: valor } : m;
      if (campo !== 'classificacao') return { ...m, planoContas: valor };
      const planosValidos = planosDaClassificacao(valor);
      const planoAtualContinuaValido = planosValidos.some((p: any) => p.nome === m.planoContas);
      return { ...m, classificacao: valor, planoContas: planoAtualContinuaValido ? m.planoContas : '' };
    }));
  };

  // Antes de criar: procura par já existente (planilha ou extrato importado antes). Todos os campos batem: conta, valor,
  // sentido, dia, tipo de operação e documento (Dcto.). Documento igual e único no arquivo → "já existe" (ou "já
  // conciliado"); sem documento, documento repetido ou outro tipo de operação → "conferir" (cada um uma vez). Linha com
  // par NÃO é criada.
  type ParDaLinha = { id: string; item: string; origem?: string; tipo: TipoParImportacao; texto: string; tooltip: string; avisoDcto: boolean };
  // Lançamentos já gravados nas contas e no período do arquivo: sempre do banco (sem cache), ao abrir e de novo no envio.
  const existentesDoArquivo = (linhas: Movimento[]) => {
    const { de, ate } = periodoDasLinhas(linhas);
    return buscarExistentesNoBanco(supabase, linhas.map(m => String(m.banco ?? '')), de, ate);
  };
  // Possível duplicidade: mesma conta + dia + valor + sentido + histórico de uma linha de outro lote (mesmo com Dcto.
  // diferente). Não entra por padrão; a pessoa pode escolher "Importar mesmo assim".
  type DupDaLinha = { id: string; lote: string; rotulo: string; tooltip: string };
  const analisarLinhas = (linhas: Movimento[], existentes: Partial<Movimento>[]) => {
    const mapa = paresNaImportacao(linhas as any[], existentes as any[]);
    const achados: Record<string, ParDaLinha> = {};
    for (const [id, { par, tipo, motivo }] of mapa) {
      const nova = linhas.find(m => String(m.id) === id);
      achados[id] = { id: String(par.id), item: String(par.item ?? ''), origem: par.origem, tipo, ...rotuloDoParImportacao(par, tipo, motivo), avisoDcto: !!nova && dctoDiferente(nova as any, par) };
    }
    const mapaDups = duplicidadesNaImportacao(linhas as any[], existentes as any[], mapa);
    const duplicidades: Record<string, DupDaLinha> = {};
    for (const [id, { par, lote }] of mapaDups) {
      duplicidades[id] = { id: String(par.id), lote, rotulo: rotuloDoLote(lote),
        tooltip: [`${MOTIVO_POSSIVEL_DUPLICIDADE}: mesma conta, data, valor e histórico de uma linha já importada (o Dcto. pode ser diferente)`, `Lote de origem: ${rotuloDoLote(lote)}`, `Lançamento ${String(par.id)}`, String(par.item ?? '')].join('\n') };
    }
    return { pares: achados, duplicidades, sobrepostos: lotesSobrepostos(linhas as any[], existentes as any[], mapa, mapaDups) };
  };
  const [pares, setPares] = useState<Record<string, ParDaLinha> | null>(null);
  const [duplicidades, setDuplicidades] = useState<Record<string, DupDaLinha>>({});
  const [sobrepostos, setSobrepostos] = useState<LoteSobreposto[]>([]);
  // Busca dos lançamentos já gravados falhou: o envio fica bloqueado (sem a busca, tudo pareceria "Novo").
  const [erroPares, setErroPares] = useState<string | null>(null);
  const [tentativaPares, setTentativaPares] = useState(0);
  // A busca refaz quando muda a conta, o valor ou a data de pagamento de alguma linha (não só a quantidade de linhas).
  const chaveDosPares = useMemo(() => classified.map(m => `${m.id}|${m.banco}|${m.valor}|${String(m.dataPagamento ?? '').slice(0, 10)}`).join('\n'), [classified]);
  useEffect(() => {
    if (step !== 'classificar' || !classified.length) { setPares(null); setDuplicidades({}); setSobrepostos([]); return; }
    let ativo = true;
    setPares(null);
    setErroPares(null);
    (async () => {
      const a = analisarLinhas(classified, await existentesDoArquivo(classified));
      if (ativo) { setPares(a.pares); setDuplicidades(a.duplicidades); setSobrepostos(a.sobrepostos); }
    })().catch((e) => { if (ativo) { setErroPares(e instanceof Error ? e.message : 'Não foi possível procurar os lançamentos já gravados.'); } });
    return () => { ativo = false; };
  }, [step, chaveDosPares, tentativaPares]); // eslint-disable-line react-hooks/exhaustive-deps
  // Bloqueadas: "Já existe no app" e "Já conciliado" (não são criadas). "Conferir" é só aviso: a linha pode ser incluída.
  const bloqueada = (m: Movimento) => !!pares?.[m.id] && pares[m.id]!.tipo !== 'conferir';
  const ehDuplicidade = (m: Movimento) => !!pares && !bloqueada(m) && !!duplicidades[m.id];
  const ehConferir = (m: Movimento) => pares?.[m.id]?.tipo === 'conferir' && !ehDuplicidade(m);
  const avisoConferir = (m: Movimento) => `Será criado um extrato novo. Depois, concilie com o lançamento ${pares?.[m.id]?.id ?? ''} na tela Conciliação.`;
  const novos = useMemo(() => classified.filter(m => !pares?.[m.id] || pares[m.id]!.tipo === 'conferir'), [classified, pares]);
  // Ordem da tabela: sem classificação no topo, depois as classificadas; em cada grupo, da data mais antiga para a mais
  // recente. A ordem é calculada ao abrir a etapa (lista de linhas), e não a cada letra digitada na classificação,
  // para a linha não pular enquanto é editada. A seleção (Incluir) é por id e não se perde.
  const idsDasLinhas = classified.map(m => m.id).join('\n');
  const ordemDasLinhas = useMemo(() => ordenarParaClassificar(classified).map(m => m.id), [idsDasLinhas]); // eslint-disable-line react-hooks/exhaustive-deps
  const linhasNaTela = useMemo(() => {
    const porId = new Map(classified.map(m => [m.id, m]));
    return ordemDasLinhas.map(id => porId.get(id)).filter((m): m is Movimento => !!m);
  }, [classified, ordemDasLinhas]);
  // Padrão: "Novo" marcado (até o corte); "Conferir" e "Possível duplicidade" desmarcados — o usuário marca se quiser criar.
  const marcado = (m: Movimento) => incluir[m.id] ?? (!ehConferir(m) && !ehDuplicidade(m) && !aposOCorte(m.dataPagamento, corte));
  // Vão para validação: as linhas não bloqueadas e marcadas.
  const envio = novos.filter(marcado);
  const aposCorte = classified.filter(m => aposOCorte(m.dataPagamento, corte));
  // Classificação com sentido contrário à linha (ex.: SAÍDA classificada como RECEITAS): bloqueia o envio; nada é corrigido.
  const erroSentidoDe = (m: Movimento) => erroSentidoClassificacao(m.classificacao, sentidoInformado(m));
  const catalogoDePlanosCarregado = (planoDespesas?.length ?? 0) + (planoReceitas?.length ?? 0) > 0;
  const planoInvalidoDe = (m: Movimento) => catalogoDePlanosCarregado && !!m.classificacao && !!m.planoContas
    && !planosDaClassificacao(m.classificacao).some((p: any) => p.nome === m.planoContas);
  const erroPlanoDe = (m: Movimento) => planoInvalidoDe(m) ? 'Plano de contas inválido: selecione um plano cadastrado na lista.' : null;
  // Linha nova sem classificação NÃO bloqueia o envio: vai como "A CLASSIFICAR" (marca aClassificar), e só é aprovada
  // depois de classificada. Bloqueiam o envio só classificação de sentido contrário e plano fora do cadastro.
  const envioSemClassificacao = envio.filter(m => semClassificacao(m));
  const envioComErroDeValor = envio.filter(m => erroSentidoDe(m) || erroPlanoDe(m));
  const envioComErro = envio.filter(m => erroSentidoDe(m) || erroPlanoDe(m));
  // Checagem do saldo no corte com a coluna Saldo do próprio extrato (só avisa; não bloqueia).
  const linhasSaldo = useMemo<LinhaSaldo[]>(() => parsedRows.map(row => {
    const get = (...keys: string[]) => keys.map(key => row[key]).find(value => value !== undefined && value !== '') ?? '';
    const credito = get('CREDITO', 'CRÉDITO'); const debito = get('DEBITO', 'DÉBITO');
    const bruto = valorExtrato(get('valor', 'VALOR') || credito || debito);
    const saida = get('fluxo', 'FLUXO') === 'SAÍDA' || (debito && !credito) || bruto < 0;
    const saldoTxt = get('saldo', 'SALDO');
    return { data: normalizarDataExtrato(get('dataLancamento', 'DATA', 'Data')), valor: saida ? -Math.abs(bruto) : Math.abs(bruto), ...(saldoTxt !== '' ? { saldo: Number(saldoTxt) } : {}) };
  }), [parsedRows]);
  const checagemSaldo = useMemo(() => checarSaldoNoCorte(linhasSaldo, corte, saldoAnterior), [linhasSaldo, corte, saldoAnterior]);
  // Período lido: primeira e última data das linhas do extrato.
  const periodoLido = useMemo(() => { const d = linhasSaldo.map(l => l.data).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x)).sort(); return { de: d[0], ate: d[d.length - 1] }; }, [linhasSaldo]);
  // Conta fora da conciliação (Contas Bancárias): só avisa; a importação continua permitida.
  const contaForaDaConciliacao = !!conta && foraDaConciliacao((bancos ?? []) as any[])(conta);
  const cabecalho = (comEscolha: boolean) => identificacao && (
    <>
      <CabecalhoExtrato arquivo={file?.name} linhas={comEscolha ? parsedRows.length : undefined} id={identificacao} de={periodoLido.de} ate={periodoLido.ate} corte={corte}
        escolha={comEscolha && !identificacao.identificada ? { opcoes: contasDaEscolha, valor: contaEscolhidaId, onChange: escolherConta } : undefined} />
      {contaForaDaConciliacao && <p role="note" className="text-sm rounded-lg border border-amber-200 bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200 p-2" data-conta-fora-conciliacao>{AVISO_FORA_DA_CONCILIACAO}</p>}
    </>
  );
  const [resultado, setResultado] = useState<{ criados: number; jaExistiam: number; duplicadas: LinhaDuplicada[]; duplicidade: number } | null>(null);
  const [enviando, setEnviando] = useState(false);

  const enviarValidacao = async () => {
    if (!pares || erroPares || enviando) return;
    if (envioComErro.length) { toast.error(`${envioComErro.length} linha(s) com classificação de sentido contrário ou plano inválido: corrija antes de enviar.`); return; }
    if (erroParesModobank) { toast.error(erroParesModobank); return; }
    if (paresModobank?.plano.existentesReclassificar.length && !confirmarParesModobank) { toast.error('Confirme a reclassificação dos lançamentos da ML NET antes de enviar.'); return; }
    setEnviando(true);
    try {
      // A comparação da tela pode ser de quando o arquivo foi aberto: confere de novo no banco, agora, antes de gravar.
      // A linha que passou a ter par "já existe/já conciliado" sai do envio ("Conferir" marcado continua).
      const analise = analisarLinhas(classified, await existentesDoArquivo(classified));
      const agora = analise.pares;
      const bloqueadaAgora = (m: Movimento) => !!agora[m.id] && agora[m.id]!.tipo !== 'conferir';
      // Possível duplicidade só entra com a escolha "Importar mesmo assim" (marcada pela pessoa).
      const duplicidadeAgora = (m: Movimento) => !bloqueadaAgora(m) && !!analise.duplicidades[m.id] && incluir[m.id] !== true;
      const aEnviar = envio.filter(m => !bloqueadaAgora(m) && !duplicidadeAgora(m));
      const naoImportadasDup = classified.filter(duplicidadeAgora).length;
      // Só as linhas não bloqueadas e marcadas ("Novo" e "Conferir" incluídos) viram lançamentos novos (origem "extrato"),
      // com o documento do banco para auditoria. O servidor ainda recusa a linha já gravada (duas abas, por exemplo).
      const { gravados, duplicadas } = await gravarExtrato(aEnviar.map(paraGravar));
      // Par Modobank: os lançamentos já no app só são reclassificados depois de gravar o extrato e com a confirmação.
      if (paresModobank?.plano.existentesReclassificar.length && confirmarParesModobank) {
        const r = await reclassificarExistentesModobank(paresModobank.plano.existentesReclassificar, paresModobank.brutos, new Date().toISOString());
        if (r.falhas.length) toast.error(`${r.falhas.length} lançamento(s) da ML NET não reclassificado(s): ${r.falhas.slice(0, 3).map(f => `${f.id} (${f.motivo})`).join('; ')}`);
        else toast.success(`${r.ok} lançamento(s) da ML NET reclassificado(s) como transferência entre filiais.`);
      }
      const jaExistiam = classified.filter(bloqueadaAgora).length + duplicadas.length;
      const ficaram = classified.filter(m => !bloqueadaAgora(m) && !duplicidadeAgora(m)).length - aEnviar.length;
      setPares(agora); setDuplicidades(analise.duplicidades); setSobrepostos(analise.sobrepostos);
      setResultado({ criados: gravados.length, jaExistiam, duplicadas, duplicidade: naoImportadasDup });
      if (naoImportadasDup) toast.info(`${naoImportadasDup} linha(s) com possível duplicidade não foram importadas.`);
      if (jaExistiam) toast.info(`${jaExistiam} linha(s) já existiam no app (ou já conciliadas) e não foram criadas.`);
      if (ficaram > 0) toast.info(`${ficaram} linha(s) após o corte (ou desmarcadas) ficam para o próximo fechamento.`);
      toast.success(`${gravados.length} lançamento(s) novo(s) do extrato criados para conciliação.`);
      // Auditoria: uma linha para a importação inteira (não uma por lançamento).
      registrarImportacao({ arquivo: file?.name ?? '', lote: String(gravados[0]?.lote ?? classified[0]?.lote ?? `LOTE-${Date.now()}`), tipo: 'extrato', total: gravados.length, competencias: gravados.map(m => competenciaDe(m)) });
      addAtividade({
        tipo: 'importacao',
        descricao: `Importação: ${file?.name ?? 'arquivo'}`,
        data: new Date().toISOString().split('T')[0],
        conta: conta || 'Importado',
        quantidade: gravados.length,
        status: 'Aguardando validação',
      });
      setStep('validacao');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível gravar o extrato.');
    } finally { setEnviando(false); }
  };

  const reset = () => {
    setFile(null); setParsedRows([]); setClassified([]); setContaNumero(''); setIgnoradosZerados(0); setErro(''); setStep('upload');
    setLeitura(null); setContaEscolhidaId(undefined);
    setIncluir({}); setSaldoAnterior(undefined); setConferenciaArquivo(null); setAvisosArquivo([]); setParesModobank(null); setConfirmarParesModobank(false); setErroParesModobank(''); setDataOperacao(undefined); setCorte(dataDeCorte(undefined));
  };

  const steps = [
    { id: 'upload', label: 'Selecionar arquivo' },
    { id: 'conferir', label: 'Conferir leitura' },
    { id: 'classificar', label: 'Classificar' },
    { id: 'validacao', label: 'Enviar para validação' },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2">
          <Upload className="w-6 h-6 text-primary" /> Importar Extratos
        </h1>
        <p className="text-sm text-muted-foreground mt-1">Importe extratos bancários em CSV ou PDF. A empresa, filial e conta são identificadas automaticamente quando o arquivo contém o número da conta.</p>
      </div>

      {emLote && <ImportacaoLoteExtratos arquivos={arquivosLote} onVoltar={() => { setEmLote(false); setArquivosLote([]); reset(); }} />}

      {/* Stepper */}
      {!emLote && <div className="flex items-center gap-2 overflow-x-auto pb-2">
        {steps.map((s, i) => (
          <div key={s.id} className="flex items-center gap-2">
            <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap
              ${step === s.id ? 'bg-primary text-primary-foreground' : steps.indexOf(steps.find(x => x.id === step)!) > i ? 'bg-green-100 text-green-700' : 'bg-muted text-muted-foreground'}`}>
              <span>{i + 1}</span>
              <span>{s.label}</span>
            </div>
            {i < steps.length - 1 && <ArrowRight className="w-4 h-4 text-muted-foreground flex-shrink-0" />}
          </div>
        ))}
      </div>}

      {/* Step: Upload */}
      {step === 'upload' && !emLote && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <SelectBusca recentes="importar-extratos-empresa" value={empresa} onChange={e => setEmpresa(e.target.value)} className="text-sm border border-border rounded-lg px-3 py-2 bg-card">
              <option value="">Selecione a empresa</option>
              {cadastradas.map(e => <option key={e} value={e}>{e}</option>)}
            </SelectBusca>
            <SelectBusca value={filial} onChange={e => setFilial(e.target.value)} disabled={!empresa} aria-label="Filial" className="text-sm border border-border rounded-lg px-3 py-2 bg-card">
              <option value="">{empresa ? 'Selecione a filial' : 'Selecione a empresa primeiro'}</option>
              {filiaisOficiais((bancos ?? []) as any, empresa).map(f => <option key={f} value={f}>{f}</option>)}
            </SelectBusca>
            <SelectBusca recentes="importar-extratos-conta" value={conta} onChange={e => setConta(e.target.value)} className="text-sm border border-border rounded-lg px-3 py-2 bg-card">
              <option value="">Selecione a conta</option>
              {ordenarContasBancarias((bancos ?? []).filter((b: any) => b.ativa !== false)).map((b: any) => <option key={b.id} value={b.nome}>{b.nome}</option>)}
            </SelectBusca>
          </div>

          <div
            onDragOver={e => e.preventDefault()} onDrop={handleDrop}
            className="border-2 border-dashed border-border rounded-xl p-12 text-center hover:border-primary/50 transition cursor-pointer"
            onClick={() => document.getElementById('file-input')?.click()}
          >
            <Upload className="w-10 h-10 text-muted-foreground mx-auto mb-3" />
            <p className="text-sm font-medium">Arraste os arquivos aqui ou clique para selecionar</p>
            <p className="text-xs text-muted-foreground mt-1">CSV ou PDF · um ou vários de uma vez</p>
            <input id="file-input" type="file" multiple accept=".csv,.pdf,application/pdf" className="hidden" onChange={handleFileSelect} />
          </div>

          {file && (
            <div className="flex items-center gap-3 bg-muted/50 rounded-lg p-3">
              <FileText className="w-5 h-5 text-primary" />
              <div className="flex-1">
                <p className="text-sm font-medium">{file.name}</p>
                <p className="text-xs text-muted-foreground">{(file.size / 1024).toFixed(1)} KB</p>
              </div>
              <button onClick={() => setFile(null)} className="p-1 hover:bg-muted rounded"><X className="w-4 h-4" /></button>
            </div>
          )}

          {arquivosLote.length > 1 && (
            <div className="bg-muted/50 rounded-lg p-3 space-y-1" data-lista-lote>
              <p className="text-sm font-medium">{arquivosLote.length} arquivos selecionados (importação em lote)</p>
              <ul className="text-xs text-muted-foreground">{arquivosLote.map((f, i) => <li key={i} className="flex items-center gap-1"><FileText className="w-3.5 h-3.5 text-primary" />{f.name}<button onClick={() => setArquivosLote(l => { const n = l.filter((_, j) => j !== i); if (n.length === 1) { setFile(n[0]!); return []; } return n; })} className="p-0.5 hover:bg-muted rounded" aria-label={`Tirar ${f.name}`}><X className="w-3 h-3" /></button></li>)}</ul>
              <p className="text-[11px] text-muted-foreground">No lote, a empresa, a filial e a conta vêm de cada arquivo; os campos acima não são usados.</p>
            </div>
          )}

          {erro && <div className="bg-red-50 border border-red-200 rounded-lg p-3 flex items-start gap-2 text-sm text-red-800"><AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" /><span>{erro}</span></div>}

          {arquivosLote.length > 1
            ? <button onClick={() => setEmLote(true)} className="bg-primary text-primary-foreground px-6 py-2.5 rounded-lg text-sm font-medium hover:bg-primary/90 transition">Processar {arquivosLote.length} arquivos</button>
            : <button onClick={processFile} disabled={!file} className="bg-primary text-primary-foreground px-6 py-2.5 rounded-lg text-sm font-medium disabled:opacity-50 hover:bg-primary/90 transition">
            Processar Arquivo
          </button>}
        </div>
      )}

      {/* Step: Conferir */}
      {step === 'conferir' && (
        <div className="space-y-4">
          {cabecalho(true)}
          <div className="bg-card rounded-xl border overflow-hidden">
            <div className="extrato-scroll overflow-x-auto max-h-[400px]" tabIndex={0} role="region" aria-label="Linhas do extrato">
              <table className="w-full text-xs">
                <thead className="sticky top-0 z-10 bg-muted shadow-[0_1px_0_0_var(--color-border)]" data-cabecalho-fixo>
                  <tr>{Object.keys(parsedRows?.[0] ?? {}).map(h => <th key={h} className="text-left py-2 px-2 font-medium whitespace-nowrap">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {parsedRows.map((r, i) => (
                    <tr key={i} className="border-t border-border/50 hover:bg-muted/30">
                      {Object.entries(r).map(([key, v]: [string, any], j) => (
                        <td key={j} className="py-1.5 px-2" title={String(v ?? '')}>
                          <div className={key === 'LANCAMENTO' || key === 'HISTORICO' || key === 'DESCRICAO' ? 'max-w-[400px]' : 'max-w-[120px]'}>
                            <span className={key === 'LANCAMENTO' || key === 'HISTORICO' || key === 'DESCRICAO' ? '' : 'line-clamp-1'}>{String(v ?? '')}</span>
                          </div>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {destinoCadastro.bloqueio && !contaPendente && (
            <div className="bg-amber-50 border border-amber-300 rounded-lg p-3 space-y-2 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200" role="alert" data-empresa-filial-nao-cadastrada>
              <p className="flex items-start gap-2"><AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" /><span>{destinoCadastro.bloqueio}. Escolha entre as cadastradas para continuar.</span></p>
              <div className="flex flex-wrap items-center gap-2">
                <SelectBusca value={destinoCadastro.empresa ?? ''} onChange={e => { setEmpresa(e.target.value); setFilial(''); }} className="field py-1 text-xs" aria-label="Empresa do extrato">
                  <option value="">Escolha a empresa</option>{cadastradas.map(e => <option key={e} value={e}>{e}</option>)}
                </SelectBusca>
                <SelectBusca value="" onChange={e => setFilial(e.target.value)} disabled={!destinoCadastro.empresa} className="field py-1 text-xs" aria-label="Filial do extrato">
                  <option value="">Escolha a filial</option>{filiaisOficiais((bancos ?? []) as any, destinoCadastro.empresa).map(f => <option key={f} value={f}>{f}</option>)}
                </SelectBusca>
                {isAdmin && destinoCadastro.empresa && filial.trim() && <button type="button" onClick={() => void cadastrarFilial()} className="text-xs text-primary underline">Cadastrar esta filial ("{filial}" em {destinoCadastro.empresa})</button>}
              </div>
            </div>
          )}
          {destinoCadastro.aviso && <p className="text-xs text-sky-800 dark:text-sky-300" data-aviso-filial>{destinoCadastro.aviso}</p>}
          <div className="flex gap-3">
            <button onClick={reset} className="px-4 py-2 rounded-lg text-sm border border-border hover:bg-muted transition">Voltar</button>
            <button onClick={classificar} disabled={contaPendente || !!destinoCadastro.bloqueio} title={contaPendente ? 'Escolha a conta do extrato para continuar' : destinoCadastro.bloqueio} className="bg-primary text-primary-foreground px-6 py-2 rounded-lg text-sm font-medium hover:bg-primary/90 transition disabled:opacity-50">Classificar</button>
          </div>
        </div>
      )}

      {/* Step: Classificar */}
      {step === 'classificar' && (
        <div className="space-y-4">
          {cabecalho(false)}
          <div className="flex flex-wrap items-end gap-3 bg-card rounded-lg p-3 border shadow-sm">
            <label className="text-sm space-y-1"><span className="block">Data de corte</span>
              <input type="date" value={corte} onChange={e => { setCorte(e.target.value); setIncluir({}); }} className="field" aria-label="Data de corte" />
            </label>
            <p className="text-xs text-muted-foreground flex-1 min-w-[240px]">
              {dataOperacao ? <>Extrato gerado em {formatDate(dataOperacao)}: corte no dia anterior.</> : <>Data da operação não encontrada no arquivo: corte = ontem.</>}
              {' '}Lançamentos depois do corte entram desmarcados ("Após o corte") e vão no próximo fechamento; marque para incluir.
            </p>
            {aposCorte.length > 0 && <span className="text-xs px-2 py-1 rounded bg-slate-100 text-slate-700 dark:bg-slate-500/20 dark:text-slate-200" data-qtd-apos-corte>{aposCorte.length} após o corte</span>}
          </div>
          {conferenciaArquivo && (
            <div className="rounded-lg border bg-card p-3 text-sm space-y-1" data-conferencia-arquivo>
              <strong>Conferência do arquivo</strong>
              <span className="block">{parsedRows.length} linha(s) · entradas {formatCurrency(conferenciaArquivo.entradas ?? 0)} · saídas {formatCurrency(conferenciaArquivo.saidas ?? 0)}</span>
              {conferenciaArquivo.saldoFinal !== undefined && (
                <span className="block">Saldo final (coluna Saldo): {formatCurrency(conferenciaArquivo.saldoFinal)} · {conferenciaArquivo.ok ? 'confere com o saldo inicial mais as operações' : `diferença ${formatCurrency(conferenciaArquivo.diferenca ?? 0)}`}</span>
              )}
              {avisosArquivo.length > 0 && (
                <ul className="list-disc ml-5 text-amber-800 dark:text-amber-200" data-avisos-arquivo>
                  {avisosArquivo.map((a, i) => <li key={i}>{a}</li>)}
                </ul>
              )}
            </div>
          )}
          {erroParesModobank && <p role="alert" className="text-sm text-red-700 dark:text-red-400" data-erro-pares-modobank>{erroParesModobank}</p>}
          {paresModobank && paresModobank.plano.novosReclassificar.length > 0 && (
            <p className="text-sm rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-900 p-2" data-pares-novos>{paresModobank.plano.novosReclassificar.length} lançamento(s) desta importação pareados com a transferência entre contas da ML NET: REPASSES ( C ), transferência entre filiais.</p>
          )}
          {paresModobank && paresModobank.plano.existentesReclassificar.length > 0 && (
            <div role="note" className="rounded-lg border border-amber-300 bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200 p-3 text-sm space-y-2" data-pares-existentes>
              <p>Vai reclassificar {paresModobank.plano.existentesReclassificar.length} lançamento(s) da ML NET já no app como transferência entre filiais (REPASSES ( C )), par do Modobank. Nada é reclassificado sem a sua confirmação.</p>
              <label className="flex items-center gap-2"><input type="checkbox" checked={confirmarParesModobank} onChange={e => setConfirmarParesModobank(e.target.checked)} data-confirmar-pares-modobank /> Confirmo a reclassificação</label>
            </div>
          )}
          {checagemSaldo && !checagemSaldo.confere && (
            <div className="bg-amber-50 border border-amber-300 rounded-lg p-3 flex items-start gap-2 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200" role="alert" data-aviso-saldo>
              <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
              <span>Saldo no corte não confere: diferença {formatCurrency(checagemSaldo.diferenca)} (extrato {formatCurrency(checagemSaldo.saldoExtrato)} × calculado {formatCurrency(checagemSaldo.saldoCalculado)} em {formatDate(checagemSaldo.data)}). Confira antes de enviar; o envio não é bloqueado.</span>
            </div>
          )}
          {sobrepostos.map(l => (
            <div key={l.lote} className="bg-amber-50 border border-amber-300 rounded-lg p-3 flex items-start gap-2 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200" role="alert" data-lote-sobreposto={l.lote}>
              <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" /><span>{avisoLoteSobreposto(l)}</span>
            </div>
          ))}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="bg-card rounded-lg p-3 border shadow-sm"><p className="text-xs text-muted-foreground">Movimentos</p><p className="text-lg font-bold">{classified.length}</p></div>
            <div className="bg-green-50 rounded-lg p-3 border border-green-200 shadow-sm">
              <p className="text-xs text-green-700">Classificados</p>
              <p className="text-lg font-bold text-green-700">{classified.filter(m => m.classificacao).length}</p>
            </div>
            <div className="bg-amber-50 rounded-lg p-3 border border-amber-200 shadow-sm">
              <p className="text-xs text-amber-700">Sem classificação</p>
              <p className="text-lg font-bold text-amber-700">{classified.filter(m => !m.classificacao).length}</p>
            </div>
            {ignoradosZerados > 0 && <div className="bg-slate-50 rounded-lg p-3 border border-slate-200 shadow-sm"><p className="text-xs text-slate-600">Zerados ignorados</p><p className="text-lg font-bold text-slate-700">{ignoradosZerados}</p></div>}
          </div>
          <div className="bg-card rounded-xl border overflow-hidden">
            <div className="extrato-scroll overflow-x-auto max-h-[400px]" tabIndex={0} role="region" aria-label="Classificação do extrato">
              <table className="w-full text-xs">
                <thead className="sticky top-0 z-10 bg-muted shadow-[0_1px_0_0_var(--color-border)]" data-cabecalho-fixo>
                  <tr>
                    <th className="text-left py-2 px-2 font-medium whitespace-nowrap w-[110px] min-w-[110px] max-w-[110px]">Incluir</th>
                    <th className="text-left py-2 px-2 font-medium whitespace-nowrap w-[150px] min-w-[150px] max-w-[150px]">Na planilha</th>
                    <th className="text-left py-2 px-2 font-medium whitespace-nowrap">Vencimento</th>
                    <th className="text-left py-2 px-2 font-medium whitespace-nowrap">Classificação · Plano</th>
                    <th className="text-left py-2 px-2 font-medium whitespace-nowrap">Descrição</th>
                    <th className="text-left py-2 px-2 font-medium whitespace-nowrap">Forma de pagamento</th>
                    <th className="text-left py-2 px-2 font-medium whitespace-nowrap">Banco</th>
                    <th className="text-left py-2 px-2 font-medium whitespace-nowrap">Competência</th>
                    <th className="text-left py-2 px-2 font-medium whitespace-nowrap">Filial</th>
                    <th className="text-right py-2 px-2 font-medium whitespace-nowrap">Valor</th>
                    <th className="text-left py-2 px-2 font-medium whitespace-nowrap">Data de pagamento</th>
                  </tr>
                </thead>
                <tbody>
                  {linhasNaTela.map(m => {
                    const apos = aposOCorte(m.dataPagamento, corte);
                    const planoInvalido = planoInvalidoDe(m);
                    return (
                    <tr key={m.id} data-sem-classificacao={m.classificacao ? 'nao' : 'sim'} data-par={pares?.[m.id] ? 'sim' : 'nao'} data-bloqueada={bloqueada(m) ? 'sim' : 'nao'} data-apos-corte={apos ? 'sim' : 'nao'} className={`border-t border-border/50 transition ${apos && !marcado(m) ? 'opacity-50' : ''} ${bloqueada(m) ? 'bg-slate-100/70 text-muted-foreground' : !m.classificacao || !m.planoContas || planoInvalido ? 'bg-red-50/70 hover:bg-red-100' : 'hover:bg-muted/30'}`}>
                      <td className="py-1.5 px-2 w-[110px] min-w-[110px] max-w-[110px] whitespace-normal">
                        <input type="checkbox" className="block" checked={!bloqueada(m) && marcado(m)} disabled={bloqueada(m)} onChange={e => {
                          const marcar = e.target.checked;
                          setIncluir(x => ({ ...x, [m.id]: marcar }));
                          // "Conferir" não bloqueia: só avisa no momento em que a linha é marcada.
                          if (marcar && ehConferir(m)) toast.warning(avisoConferir(m));
                        }} aria-label={`Incluir ${m.item}`} />
                        {ehConferir(m) && marcado(m) && <span className="block max-w-[220px] whitespace-normal text-[10px] leading-tight text-amber-800 dark:text-amber-300" role="status" data-aviso-conferir>{avisoConferir(m)}</span>}
                        {apos && <span className="block mt-0.5 whitespace-normal text-[11px] leading-tight text-slate-600 dark:text-slate-300" data-legenda-corte>Após o corte · vai no próximo fechamento</span>}
                      </td>
                      <td className="py-1.5 px-2 w-[150px] min-w-[150px] max-w-[150px]" title={ehDuplicidade(m) ? duplicidades[m.id]!.tooltip : pares?.[m.id]?.tooltip}>{!pares ? '…' : ehDuplicidade(m) ? (
                        <span className="block whitespace-normal leading-tight" data-duplicidade={m.id}>
                          <span className="text-xs px-1.5 py-0.5 rounded bg-orange-100 text-orange-900 whitespace-nowrap" data-par-tipo="duplicidade">{MOTIVO_POSSIVEL_DUPLICIDADE}</span>
                          <span className="block text-[10px] text-muted-foreground mt-0.5" data-lote-origem>Lote de origem: {duplicidades[m.id]!.rotulo}</span>
                          <button type="button" className="text-[11px] text-primary underline" onClick={() => setIncluir(x => ({ ...x, [m.id]: !marcado(m) }))} data-importar-mesmo-assim>{marcado(m) ? 'Não importar' : 'Importar mesmo assim'}</button>
                        </span>
                      ) : pares[m.id]?.tipo === 'conferir' ? <span className="text-xs px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 whitespace-nowrap" data-par-tipo="conferir">{pares[m.id]!.texto}</span> : pares[m.id] ? <span className="inline-block w-full text-xs px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 whitespace-normal break-words leading-tight" data-par-tipo={pares[m.id]!.tipo}>{pares[m.id]!.texto}</span> : <span className="text-xs text-amber-700 whitespace-nowrap">Novo</span>}
                        {pares?.[m.id]?.avisoDcto && <span className="ml-1 text-[10px] text-amber-800 dark:text-amber-300" role="note" data-aviso-dcto>{AVISO_DCTO_DIFERENTE}</span>}</td>
                      <td className="py-1.5 px-2 font-mono whitespace-nowrap">{m.dataVencimento}</td>
                      <td className="py-1.5 px-2 min-w-[260px]">
                        {/* Classificação e plano num campo só, do catálogo e do sentido da linha (coluna ENTRADA/SAÍDA); gravados
                            separados. Valor da regra fora do catálogo continua visível, com aviso, até ser trocado. */}
                        <CampoClassificacaoPlano classificacao={m.classificacao} planoContas={m.planoContas} sentido={sentidoInformado(m) ?? undefined}
                          planoReceitas={planoReceitas} planoDespesas={planoDespesas} recentes="importar-extratos:classificacao-plano" rotulo={`Classificação · Plano de ${m.item}`}
                          className={`w-64 rounded border bg-card px-1.5 py-1 text-xs ${erroSentidoDe(m) || planoInvalido || (marcado(m) && envio.includes(m) && semClassificacao(m)) ? 'border-red-500' : 'border-border'}`}
                          onChange={v => atualizarClassificado(m.id, 'classificacaoPlano', v)} />
                        {erroSentidoDe(m) && <span className="block max-w-[260px] text-[10px] leading-tight text-red-700 dark:text-red-400" role="alert" data-erro-sentido>{erroSentidoDe(m)}</span>}
                        {planoInvalido && <span className="block max-w-[260px] text-[10px] leading-tight text-red-700 dark:text-red-400" role="alert">Plano inválido: selecione uma opção cadastrada.</span>}</td>
                      <td className="py-1.5 px-2" title={m.item}>
                        <div className="max-w-[350px]">{m.item}</div>
                        {erroSentidoDe(m) && <span className="block max-w-[350px] text-[10px] leading-tight text-red-700 dark:text-red-400 font-medium" data-erro-sentido-descricao>Sentido contrário à classificação: corrija para enviar.</span>}
                      </td>
                      <td className="py-1.5 px-2 whitespace-nowrap">{m.formaPagamento}</td>
                      <td className="py-1.5 px-2">{m.banco}</td>
                      <td className="py-1.5 px-2"><input type="month" value={competenciaDe(m)} onChange={e => atualizarClassificado(m.id, 'competencia', e.target.value)} className="rounded border border-border bg-card px-1 py-0.5 text-xs" aria-label={`Competência de ${m.item}`} title={formatCompetencia(competenciaDe(m))} /></td>
                      <td className="py-1.5 px-2">{m.filial}</td>
                      <td className="py-1.5 px-2 text-right font-mono whitespace-nowrap">{m.valor?.toFixed(2)}</td>
                      <td className="py-1.5 px-2 font-mono whitespace-nowrap">{m.dataPagamento}{(m as any).dataReferencia && <span className="block text-[10px] text-muted-foreground" title="Liquidação de cobrança: casa com as vendas do dia anterior">ref. {(m as any).dataReferencia}</span>}</td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          <div className="space-y-2">
            {envioSemClassificacao.length > 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 flex items-start gap-2" data-aviso-sem-classificacao>
                <AlertTriangle className="w-4 h-4 text-amber-700 mt-0.5 flex-shrink-0" />
                <div className="text-sm text-amber-900">
                  <p className="font-medium mb-1" data-aviso-a-classificar>{envioSemClassificacao.length} linha(s) sem classificação serão enviadas como A CLASSIFICAR</p>
                  <p>Elas entram marcadas para classificar. Quando forem conciliadas com um lançamento existente, herdam a classificação dele; se forem aprovadas sozinhas, é preciso classificar antes. Classificação com sentido contrário à linha continua bloqueando o envio.</p>
                </div>
              </div>
            )}
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 mt-0.5 flex-shrink-0" />
              <p className="text-sm text-amber-800">Os movimentos serão enviados para <strong>validação</strong>. Nenhum lançamento será publicado automaticamente.
                {' '} {pares ? <><strong>{envio.length}</strong> novo(s) serão criados com origem "extrato"{novos.length - envio.length ? <> ({novos.length - envio.length} após o corte ou desmarcados ficam para o próximo fechamento)</> : null}; <strong>{Object.values(pares).filter(p => p.tipo === 'exato').length}</strong> já existem no app (mesma conta, valor, sentido, dia, tipo e documento), <strong>{Object.values(pares).filter(p => p.tipo === 'conciliado').length}</strong> já conciliados <strong>não serão criados</strong>; <strong>{classified.filter(ehConferir).length}</strong> para conferir (mesma conta, valor, sentido e dia; sem documento, documento repetido ou outro tipo) — só aviso: ficam desmarcados e entram no envio se você marcar "Incluir"{classified.some(ehDuplicidade) ? <>; <strong data-qtd-duplicidade>{classified.filter(ehDuplicidade).length}</strong> com possível duplicidade (mesma conta, data, valor e histórico de outro lote) não serão importados, salvo "Importar mesmo assim"</> : null}.</> : 'Procurando pares na planilha…'}</p>
            </div>
          </div>
          <div className="flex gap-3">
            <button onClick={() => setStep('conferir')} className="px-4 py-2 rounded-lg text-sm border border-border hover:bg-muted transition">Voltar</button>
            {envioComErroDeValor.length > 0 && <p className="text-sm text-red-700 dark:text-red-400 self-center" data-bloqueio-sentido>{envioComErroDeValor.length} linha(s) com classificação ou plano inválido: selecione os valores cadastrados antes de enviar.</p>}
            {erroPares && <p role="alert" className="text-sm text-red-700 dark:text-red-400 self-center" data-erro-pares>{erroPares} Sem essa conferência o envio fica bloqueado. <button type="button" onClick={() => setTentativaPares(t => t + 1)} className="underline">Tentar de novo</button></p>}
            <button onClick={enviarValidacao} disabled={!pares || !!erroPares || enviando || envioComErro.length > 0 || !!erroParesModobank || (!!paresModobank?.plano.existentesReclassificar.length && !confirmarParesModobank)} className="bg-primary text-primary-foreground px-6 py-2 rounded-lg text-sm font-medium hover:bg-primary/90 transition disabled:opacity-50">{enviando ? 'Gravando…' : pares ? `Enviar ${envio.length} para Validação` : erroPares ? 'Envio bloqueado' : 'Procurando pares…'}</button>
          </div>
        </div>
      )}

      {/* Step: Validação */}
      {step === 'validacao' && (
        <div className="space-y-4">
        {cabecalho(false)}
        <div className="text-center py-12 space-y-4">
          <CheckCircle className="w-16 h-16 text-green-600 mx-auto" />
          <h2 className="text-xl font-bold">Lote enviado para validação!</h2>
          <p className="text-muted-foreground" data-resultado-importacao>{resultado?.criados ?? classified.length} movimento(s) novo(s) aguardam aprovação na tela de Conciliação.{resultado?.jaExistiam ? ` ${resultado.jaExistiam} já existiam na planilha e não foram criados.` : ''}{resultado?.duplicidade ? ` ${resultado.duplicidade} com possível duplicidade não foram importados.` : ''}</p>
          {!!resultado?.duplicadas.length && (
            <div className="max-w-xl mx-auto text-left text-xs bg-amber-50 border border-amber-200 rounded-lg p-3" data-duplicadas>
              <p className="font-medium text-amber-900">{resultado.duplicadas.length} linha(s) já estavam gravadas: {MOTIVO_DUPLICADA}</p>
              <table className="w-full mt-1"><tbody>{resultado.duplicadas.map(d => (
                <tr key={d.id} className="border-t border-amber-200/60"><td className="py-0.5 pr-2 whitespace-nowrap">{formatDate(d.data)}</td><td className="py-0.5 pr-2">{d.historico}{d.documento ? ` · Dcto. ${d.documento}` : ''}</td><td className="py-0.5 text-right font-mono whitespace-nowrap">{formatCurrency(d.valor)}</td></tr>
              ))}</tbody></table>
            </div>
          )}
          <button onClick={reset} className="bg-primary text-primary-foreground px-6 py-2.5 rounded-lg text-sm font-medium hover:bg-primary/90 transition mt-4">Importar outro arquivo</button>
        </div>
        </div>
      )}
    </div>
  );
}
