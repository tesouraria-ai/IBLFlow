import { type ClassValue, clsx } from 'clsx';
import { nomeContaEquivalente } from './importacao';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatCurrency(value: number | null | undefined): string {
  const v = value ?? 0;
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function formatDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '-';
  try {
    const parts = dateStr.split('-');
    if (parts?.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
    return dateStr;
  } catch {
    return dateStr ?? '-';
  }
}

const REGRA_PLURAL_PT = new Intl.PluralRules('pt-BR');
/** Singular ou plural pela regra do português: plural(1, 'pendente', 'pendentes') → 'pendente'; 0 e 2+ → plural. */
export function plural(n: number, singular: string, plural: string): string {
  return REGRA_PLURAL_PT.select(Number.isFinite(n) ? n : 0) === 'one' ? singular : plural;
}

export function formatNumber(value: number | null | undefined): string {
  return (value ?? 0).toLocaleString('pt-BR');
}

export function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).substring(2, 9);
}

function normalizarTexto(value: unknown): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

// Termos do texto (filial + banco) que indicam a empresa quando a conta não é conhecida. Nomes de filial que existem
// em mais de uma empresa (ex.: Itinga: 40979-0 é M2 e 301-8 é RA) NÃO entram aqui: a empresa vem da conta.
const EMPRESAS_POR_CONTEXTO: Record<string, string[]> = {
  'LA TELECOM': ['AUGUSTO CORREA', 'ULIANOPOLIS', '26809-7', '37238-2'],
  'OLIVEIRA ABREU': ['CASTANHAL', '32334-9'],
  'ML NET': ['CAPANEMA', 'CAPITAO POCO', '32441-8', '39375-4'],
  'IBL': ['PARAGOMINAS (IBL)', 'IMPERATRIZ (IBL)', 'TAILANDIA', '14455-0', '24703-0', '5153-5', '101-5'],
  'RA TELECOM': ['ATALAIA', 'BRAGANCA', 'BRAGANÃ‡A', 'DOM ELISEU', 'NOVO REP', 'TUCURUI', '38370-8', '29270-2', '40979-0', '301-8', '37212-9', '29305-9', '21754-9', '43814-6', '28463-7', '25660-9', '24865-7', '23280-7', '28397-5', '26788-0', '28675-3', '28672-9', '24863-0', '28679-6', '24278-0', '356-5'],
  'NET PARA': ['NET PARA', '26497-0'],
  'ER DE ABREU': ['ER DE ABREU', '26517-9'],
};

const EMPRESA_POR_CONTA: Record<string, string> = {
  '26809-7': 'LA', '37238-2': 'LA',
  '32334-9': 'OLIVEIRA',
  '32441-8': 'ML NET', '39375-4': 'ML NET',
  '14455-0': 'IBL NET', '40983-9': 'RA', '24703-0': 'IBL NET', '5153-5': 'IBL NET', '101-5': 'IBL NET',
  '26497-0': 'NET PARA', '26517-9': 'IBL NET',
  '38370-8': 'M2', '29270-2': 'VE', '40979-0': 'M2', '301-8': 'RA',
  '37212-9': 'H3', '29305-9': 'VE', '38827-0': 'ATALAIA', '38356-2': 'RA',
  '40382-2': 'RA', '21754-9': 'RA', '43814-6': 'RA', '28463-7': 'RA',
  '25660-9': 'RA', '24865-7': 'RA', '23280-7': 'RA', '28397-5': 'RA',
  '26788-0': 'RA', '28675-3': 'RA', '28672-9': 'RA', '24863-0': 'RA',
  '28679-6': 'RA', '24278-0': 'RA', '356-5': 'RA',
};

const FILIAIS_POR_GRUPO: Record<string, string[]> = {
  ATALAIA: ['Filial - Salinopolis'],
  H3: ['Filial - Altamira', 'Filial - Novo Repartimento'],
  'IBL NET': ['Filial - Concórdia', 'Filial - Imperatriz (IBL)', 'Filial - Mãe do Rio', 'Filial - Paragominas (ER DE ABREU)', 'Filial - Paragominas (IBL)', 'Filial - Quatro bocas', 'Filial - Redenção', 'Filial - Tailândia', 'Filial - IBL NET CONTEUDOS DIGITAIS LTDA'],
  LA: ['Filial - Augusto Correa', 'Filial - Ulianopolis'],
  M2: ['Filial - Bragança', 'Filial - Itinga'],
  'ML NET': ['Filial - Capanema', 'Filial - Capitão poço', 'Filial - Ourém', 'Filial - Tracuateua'],
  'NET PARA': ['Filial - Forquilha', 'Filial - Paragominas (NET PARA)', 'Filial - Ipixuna', 'Filial - Palmares'],
  OLIVEIRA: ['Filial - Castanhal'],
  RA: ['Filial - Abaetetuba', 'Filial - Abel Figueiredo', 'Filial - Açailândia', 'Filial - Bacabal', 'Filial - Balsas', 'Filial - Barcarena', 'Filial - Benevides', 'Filial - Bom Jesus', 'Filial - Brejo Grande', 'Filial - Caxias', 'Filial - Igarapé-Açu', 'Filial - Imperatriz', 'Filial - Itinga', 'Filial - João Lisboa', 'Filial - Marabá', 'Filial - Marituba', 'Filial - Moju', 'Filial - Nova Ipixuna', 'Filial - Pindaré Mirim', 'Filial - Rondon', 'Filial - Santa Inês', 'Filial - Santa Izabel', 'Filial - Santa Maria', 'Filial - São Domingos', 'Filial - São Miguel', 'Filial - Senador La Roque', 'Filial - Timon', 'Filial - Vila dos Cabanos'],
  VE: ['Filial - Dom Eliseu', 'Filial - Tucurui'],
};

const FILIAL_POR_CONTA: Record<string, string> = {
  '26809-7': 'Filial - Augusto Correa', '37238-2': 'Filial - Ulianopolis', '32334-9': 'Filial - Castanhal',
  '32441-8': 'Filial - Capanema', '39375-4': 'Filial - Capitão poço', '14455-0': 'Filial - Paragominas (IBL)',
  '40983-9': 'Filial - Imperatriz', '24703-0': 'Filial - Tailândia', '5153-5': 'Filial - Imperatriz (IBL)', '101-5': 'Filial - Mãe do Rio',
  '26497-0': 'Filial - Paragominas (NET PARA)', '26517-9': 'Filial - Paragominas (ER DE ABREU)',
  '38370-8': 'Filial - Bragança', '29270-2': 'Filial - Dom Eliseu', '40979-0': 'Filial - Itinga', '301-8': 'Filial - Itinga',
  '37212-9': 'Filial - Novo Repartimento', '29305-9': 'Filial - Tucurui', '38827-0': 'Filial - Salinopolis',
  '38356-2': 'Filial - Balsas', '40382-2': 'Filial - Caxias', '21754-9': 'Filial - Açailândia', '43814-6': 'Filial - Açailândia',
  '28463-7': 'Filial - Marabá', '25660-9': 'Filial - Igarapé-Açu', '24865-7': 'Filial - Barcarena', '23280-7': 'Filial - Santa Inês',
  '28397-5': 'Filial - Santa Izabel', '26788-0': 'Filial - Marituba', '28675-3': 'Filial - Benevides', '28672-9': 'Filial - Santa Maria',
  '24863-0': 'Filial - Abaetetuba', '28679-6': 'Filial - São Miguel',
  '24278-0': 'Filial - Rondon',
};

const ALIAS_GRUPO: Record<string, string> = {
  'LA TELECOM': 'LA', LA: 'LA', 'OLIVEIRA ABREU': 'OLIVEIRA', OLIVEIRA: 'OLIVEIRA',
  IBL: 'IBL NET', 'IBL NET': 'IBL NET', 'RA TELECOM': 'RA', RA: 'RA',
  'V E SERVICOS': 'VE', VE: 'VE', H3: 'H3', M2: 'M2', ATALAIA: 'ATALAIA',
  'ML NET': 'ML NET', 'NET PARA': 'NET PARA', 'ER DE ABREU': 'IBL NET',
};

// Formas de comparar nomes de empresa sem depender de maiúsculas, acentos, pontuação ou espaços.
function nomeEspacado(nome: unknown): string {
  return normalizarTexto(nome).replace(/[^A-Z0-9]+/g, ' ').trim();
}
function nomeCompacto(nome: unknown): string {
  return nomeEspacado(nome).replace(/ /g, '');
}
// Aliases do maior para o menor, para "RA TELECOM LTDA" casar com "RA TELECOM" antes de "RA".
const ALIASES_ORDENADOS = Object.entries(ALIAS_GRUPO)
  .map(([alias, grupo]) => ({ espacado: nomeEspacado(alias), compacto: nomeCompacto(alias), grupo }))
  .sort((a, b) => b.espacado.length - a.espacado.length);

/** Grupo da empresa (LA, RA, IBL NET…). Aceita nome curto ou completo, ignorando maiúsculas, acentos e espaços
 *  ("ra telecom", "RA", "IBL", "IBL NET CONTEUDOS DIGITAIS LTDA", "MLNET"). */
export function grupoCanonico(nome?: string | null): string | undefined {
  const espacado = nomeEspacado(nome);
  if (!espacado) return undefined;
  const compacto = espacado.replace(/ /g, '');
  const exato = ALIASES_ORDENADOS.find(a => a.compacto === compacto);
  if (exato) return exato.grupo;
  // Nome completo que começa com um alias como palavra inteira (evita "RATEIO" casar com "RA").
  return ALIASES_ORDENADOS.find(a => espacado.startsWith(`${a.espacado} `))?.grupo;
}

/** Nome da empresa usado nos lançamentos e nas contas (RA, IBL NET, LA, OLIVEIRA…), nunca o do cadastro (RA TELECOM,
 *  IBL, LA TELECOM, OLIVEIRA ABREU). Empresa fora do mapa: o próprio nome, sem espaços nas pontas. */
export function empresaCanonica(nome?: string | null): string {
  return grupoCanonico(nome) ?? String(nome ?? '').trim();
}

/** Compara duas empresas: pelo grupo quando conhecido; senão pelo nome sem acentos/espaços. Vazio nunca casa. */
export function mesmaEmpresa(a?: string | null, b?: string | null): boolean {
  return lembrar(cacheMesmaEmpresa, `${a ?? ''}\u0000${b ?? ''}`, () => compararEmpresas(a, b));
}

function compararEmpresas(a?: string | null, b?: string | null): boolean {
  const ca = grupoCanonico(a) ?? nomeCompacto(a);
  const cb = grupoCanonico(b) ?? nomeCompacto(b);
  return Boolean(ca) && ca === cb;
}

export function filiaisDoGrupo(nome?: string): string[] {
  const grupo = grupoCanonico(nome) ?? nome;
  const oficiais = grupo ? (FILIAIS_POR_GRUPO[grupo] ?? []) : [];
  const removidas = new Set(filiaisRemovidas[grupo ?? ''] ?? []);
  return [...new Set([...oficiais, ...(filiaisExtras[grupo ?? ''] ?? [])])].filter(f => !removidas.has(f));
}

// Filiais cadastradas pelo administrador (vêm do banco, carregadas pelo store).
let filiaisExtras: Record<string, string[]> = {};
export function definirFiliaisExtras(v: Record<string, string[]>) { filiaisExtras = v; }
export function obterFiliaisExtras(): Record<string, string[]> { return filiaisExtras; }
// Filiais da lista do código excluídas pelo administrador (catálogo "filiais_removidas").
let filiaisRemovidas: Record<string, string[]> = {};
export function definirFiliaisRemovidas(v: Record<string, string[]>) { filiaisRemovidas = v; }
export function obterFiliaisRemovidas(): Record<string, string[]> { return filiaisRemovidas; }

export function filialDaConta(nome?: string): string | undefined {
  const conta = String(nome ?? '').match(/\d{3,8}-\d/)?.[0];
  return conta ? FILIAL_POR_CONTA[conta] : undefined;
}

export function empresaDaConta(nome?: string): string | undefined {
  const conta = String(nome ?? '').match(/\d{3,8}-\d/)?.[0];
  return conta ? EMPRESA_POR_CONTA[conta] : undefined;
}

export function empresaDoContexto(filial?: string, banco?: string): string | undefined {
  const porConta = empresaDaConta(banco);
  if (porConta) return porConta;
  const contexto = normalizarTexto(`${filial ?? ''} ${banco ?? ''}`);
  const grupo = Object.entries(EMPRESAS_POR_CONTEXTO).find(([, termos]) =>
    termos.some(termo => contexto.includes(normalizarTexto(termo)))
  )?.[0];
  return grupoCanonico(grupo);
}

// ---------- Empresas liberadas para o usuário logado (controle de acesso por grupos; src/lib/acesso.ts) ----------
// null = sem restrição (admin, grupo "Todas" ou controle ainda não configurado); lista = só essas empresas; [] = nenhuma.
// Aplicada por movimentoPertenceEmpresa e contaPertenceEmpresa, que são os filtros de empresa de Calendário,
// Conciliação, Relatórios, Contas a Pagar, Receitas, Visão Geral e Comparativo. Fichas e Retiradas não usam esses filtros.
let empresasLiberadas: string[] | null = null;
export function definirEmpresasLiberadas(lista: string[] | null) { empresasLiberadas = lista ? [...lista] : null; }
export function obterEmpresasLiberadas(): string[] | null { return empresasLiberadas ? [...empresasLiberadas] : null; }
/** A empresa está liberada para o usuário logado (vazio nunca é liberado quando há restrição). */
export function empresaLiberadaNoApp(empresa?: string | null): boolean {
  if (!empresasLiberadas) return true;
  return empresasLiberadas.some(e => mesmaEmpresa(e, empresa));
}

export function movimentoPertenceEmpresa(movimento: { empresaNome?: string; empresa?: string; filial?: string; banco?: string }, empresa?: string): boolean {
  const restrito = empresasLiberadas !== null;
  if ((!empresa || empresa === 'Todas') && !restrito) return true;
  const empresaMovimento = movimento?.empresaNome || movimento?.empresa || empresaDoContexto(movimento?.filial, movimento?.banco);
  if (restrito && !empresaLiberadaNoApp(empresaMovimento)) return false;
  if (!empresa || empresa === 'Todas') return true;
  return mesmaEmpresa(empresaMovimento, empresa);
}

/** Conta compartilhada por todas as empresas (empresaNome "Todas"), ex.: caixa "Dinheiro" (id 100) e "Ficha Sócio" (id 143).
 *  Aparece em todos os contextos de empresa; a empresa de cada entrada/saída é a do lançamento (dados.empresaNome). */
export function contaDeTodasEmpresas(conta: { empresaNome?: string | null } | null | undefined): boolean {
  return normalizarTexto(conta?.empresaNome ?? '').trim() === 'TODAS';
}

/** Saldo inicial da conta no contexto de empresa: uma conta "Todas" não tem saldo inicial por empresa, então só entra
 *  quando o contexto é "Todas" (senão o mesmo saldo seria somado em cada empresa). */
export function saldoInicialNoContexto(conta: { empresaNome?: string; saldoInicial?: number } | null | undefined, empresa?: string): number {
  if (!conta) return 0;
  if (contaDeTodasEmpresas(conta) && empresa && empresa !== 'Todas') return 0;
  return conta.saldoInicial ?? 0;
}

/** Conta que recebe o lançamento (os lançamentos guardam só o nome do banco e a empresa).
 *  1) Só contas ATIVAS com o mesmo nome: a da empresa do lançamento; senão a conta "Todas" (ex.: "Dinheiro", id 100);
 *     senão, se houver uma só ativa com o nome, ela.
 *  2) Conta inativa só quando não existe nenhuma ativa com o nome (é o próprio histórico dela). Nunca recebe ligação nova
 *     se houver conta ativa — por isso os "Dinheiro" inativos de cada empresa não recebem mais lançamentos. */
export function contaDoLancamento<T extends { id?: number; nome?: string; empresaNome?: string; ativa?: boolean; tipo?: string; filial?: string }>(
  m: { banco?: string | null; empresaNome?: string | null; empresa?: string | null }, contas: T[] | null | undefined,
): T | undefined {
  const candidatas = (contas ?? []).filter(c => c?.nome && mesmaConta(m?.banco ?? '', c.nome));
  if (!candidatas.length) return undefined;
  const empresa = m?.empresaNome || m?.empresa || '';
  const escolher = (lista: T[]) =>
    (empresa ? lista.find(c => !contaDeTodasEmpresas(c) && mesmaEmpresa(c.empresaNome, empresa)) : undefined)
    ?? lista.find(c => contaDeTodasEmpresas(c))
    ?? (lista.length === 1 ? lista[0] : undefined);
  const ativas = candidatas.filter(c => c.ativa !== false);
  if (ativas.length) return escolher(ativas);
  return escolher(candidatas);
}

/** Lançamentos ligados de fato à conta, pela mesma regra de contaDoLancamento (usada na exclusão e na renomeação).
 *  Uma conta inativa com uma ativa de mesmo nome (ex.: "Dinheiro" da LA × "Dinheiro" Todas) fica com zero. */
export function lancamentosLigadosAConta<M extends { banco?: string | null; empresaNome?: string | null; empresa?: string | null }>(
  conta: { id?: number }, contas: Array<{ id?: number; nome?: string; empresaNome?: string; ativa?: boolean; tipo?: string }>, movimentos: M[],
): M[] {
  return (movimentos ?? []).filter(m => contaDoLancamento(m, contas)?.id === conta.id);
}

/** Contas para as listas e somas das telas: sem as inativas que têm uma ativa com o mesmo nome. */
export const contasDasTelas = <T extends { nome?: string; ativa?: boolean }>(contas: T[]): T[] => contasSemDuplicarInativas(contas);

/** Tira contas inativas que têm uma conta ativa com o mesmo nome (ex.: os "Dinheiro" antigos por empresa, inativos,
 *  e o "Dinheiro" ativo de todas as empresas). Mantém a ordem. */
export function contasSemDuplicarInativas<T extends { nome?: string; ativa?: boolean }>(contas: T[]): T[] {
  const ativos = new Set(contas.filter(c => c?.ativa !== false).map(c => normalizarTexto(c.nome).trim()));
  return contas.filter(c => c?.ativa !== false || !ativos.has(normalizarTexto(c.nome).trim()));
}

export function contaPertenceEmpresa(conta: { empresaNome?: string; nome?: string; filial?: string; tipo?: string }, empresa?: string): boolean {
  if (empresasLiberadas !== null) {
    if (!conta) return false;
    // Conta "Todas" (Dinheiro, Ficha Sócio): visível para quem tem pelo menos uma empresa liberada.
    if (contaDeTodasEmpresas(conta)) return empresasLiberadas.length > 0 && (!empresa || empresa === 'Todas' || empresaLiberadaNoApp(empresa));
    const empresaDaConta = conta.tipo === 'caixa' ? conta.empresaNome : conta.empresaNome || empresaDoContexto(conta.filial, conta.nome);
    if (!empresaLiberadaNoApp(empresaDaConta)) return false;
  }
  if (!empresa || empresa === 'Todas') return true;
  if (!conta) return false;
  if (contaDeTodasEmpresas(conta)) return true;
  if (conta.tipo === 'caixa') return mesmaEmpresa(conta.empresaNome, empresa);
  const empresaConta = conta.empresaNome || empresaDoContexto(conta.filial, conta.nome);
  return mesmaEmpresa(empresaConta, empresa);
}

export function saldoAtualCalculado(conta: { nome?: string; saldoInicial?: number }, movimentos: Array<{ banco?: string; dataLancamento?: string; valor?: number; classificacao?: string; status?: string; origem?: string; formaPagamento?: string }>): { saldo: number; dataConciliada?: string } {
  // Rejeitado (status "rejeitado") não entra no saldo.
  const daConta = (movimentos ?? []).filter(m => mesmaConta(m.banco, conta.nome) && m.status !== 'rejeitado');
  const conciliados = daConta.filter(m => m.status === 'conciliado').map(m => m.dataLancamento ?? '').filter(Boolean).sort();
  const dataConciliada = conciliados[conciliados.length - 1];
  const ate = dataConciliada ? daConta.filter(m => (m.dataLancamento ?? '') <= dataConciliada && (m.status === 'conciliado' || m.origem === 'extrato')) : [];
  // Entrada ou saída pelo sentido real do lançamento (extrato: coluna ENTRADA/SAÍDA), não pela classificação.
  const saldo = (conta.saldoInicial ?? 0) + ate.reduce((total, m) => total + (sentidoDoLancamento(m) === 'entrada' ? 1 : -1) * valorLancamento(m), 0);
  return { saldo: Math.round(saldo * 100) / 100, dataConciliada };
}

/** Sentido real do lançamento. Linha do extrato: SEMPRE a coluna de fluxo (formaPagamento ENTRADA ou SAÍDA), nunca a
 *  classificação. Demais lançamentos (e extrato sem ENTRADA/SAÍDA): pela classificação (receitas e REPASSES ( C )
 *  entram; o resto sai), como antes. */
export function sentidoDoLancamento(m: { origem?: string | null; formaPagamento?: string | null; classificacao?: string | null } | null | undefined): 'entrada' | 'saida' {
  if (m?.origem === 'extrato') {
    const f = normalizarTexto(m.formaPagamento).replace(/\s+/g, ' ').trim();
    if (f === 'ENTRADA') return 'entrada';
    if (f === 'SAIDA') return 'saida';
  }
  return ehReceita({ classificacao: m?.classificacao ?? undefined }) ? 'entrada' : 'saida';
}

/** Linha do extrato com o fluxo informado (ENTRADA ou SAÍDA): o sentido vem dela, mesmo sem classificação (C2/C3). */
export function temSentidoDoExtrato(m: { origem?: string | null; formaPagamento?: string | null } | null | undefined): boolean {
  if (m?.origem !== 'extrato') return false;
  const f = normalizarTexto(m.formaPagamento).replace(/\s+/g, ' ').trim();
  return f === 'ENTRADA' || f === 'SAIDA';
}

/** Repasse com sentido contrário ao lançamento: REPASSES ( C ) é entrada e REPASSES ( D ) é saída. Devolve a mensagem
 *  de erro (sem mudar valor nem sinal) ou null. Receitas com saída (estorno) não são bloqueadas. */
export function erroSentidoRepasse(classificacao: string | null | undefined, sentido: 'entrada' | 'saida'): string | null {
  const cl = normalizarTexto(classificacao).replace(/\s+/g, ' ').trim();
  if (cl === 'REPASSES ( C )' && sentido === 'saida') return 'Repasse C é entrada: confira o sinal do extrato ou escolha REPASSES ( D )';
  if (cl === 'REPASSES ( D )' && sentido === 'entrada') return 'Repasse D é saída: confira o sinal do extrato ou escolha REPASSES ( C )';
  return null;
}

/** Sentido informado pelo próprio lançamento: a coluna de fluxo ENTRADA ou SAÍDA (extrato, linhas importadas, ajustes).
 *  Sem ela, null: não há como conferir a classificação (nada é bloqueado). */
export function sentidoInformado(m: { formaPagamento?: string | null } | null | undefined): 'entrada' | 'saida' | null {
  const f = normalizarTexto(m?.formaPagamento).replace(/\s+/g, ' ').trim();
  return f === 'ENTRADA' ? 'entrada' : f === 'SAIDA' ? 'saida' : null;
}

/** Exceção de estorno (receita com saída) por plano marcado como estorno no Plano de Contas. DESLIGADA por padrão: só
 *  passa a valer quando a equipe confirmar e o plano de estorno for cadastrado e marcado (PlanoContas.estorno). */
export const ESTORNO_POR_PLANO_LIGADO = false;
export function ehPlanoDeEstorno(plano: string | null | undefined, catalogo: { nome?: string; estorno?: boolean }[] = []): boolean {
  if (!ESTORNO_POR_PLANO_LIGADO || !String(plano ?? '').trim()) return false;
  const alvo = normalizarTexto(plano).trim();
  return catalogo.some(p => p?.estorno === true && normalizarTexto(p.nome).trim() === alvo);
}

/** Classificação com sentido contrário ao lançamento (vale em todas as telas que gravam a classificação):
 *  - REPASSES ( C ) só entrada; REPASSES ( D ) só saída;
 *  - RECEITAS (qualquer plano de receita) só entrada — exceto plano de estorno, quando a exceção estiver ligada;
 *  - qualquer outra classificação (despesas, custos, retiradas, parcelamentos…) só saída.
 *  Sem sentido conhecido ou sem classificação: null (não bloqueia). Nunca corrige valor, sinal ou classificação. */
export function erroSentidoClassificacao(classificacao: string | null | undefined, sentido: 'entrada' | 'saida' | null | undefined, opcoes: { estorno?: boolean } = {}): string | null {
  const cl = normalizarTexto(classificacao).replace(/\s+/g, ' ').trim();
  if (!cl || !sentido) return null;
  const repasse = erroSentidoRepasse(classificacao, sentido);
  if (repasse) return repasse;
  if (cl.startsWith('REPASSES')) return null;
  if (cl.includes('RECEITA')) {
    if (sentido === 'saida' && !opcoes.estorno) return `Classificação ${String(classificacao).trim()} é entrada, e esta linha é saída: escolha uma despesa ou confira o sinal`;
    return null;
  }
  return sentido === 'entrada' ? `Classificação ${String(classificacao).trim()} é saída, e esta linha é entrada: escolha uma receita ou confira o sinal` : null;
}

/** Edição de lançamento já gravado (Contas a Pagar, Receitas): nunca trava a linha. Bloqueia só quando a classificação
 *  (ou a forma ENTRADA/SAÍDA) é alterada para o lado contrário; se a classificação gravada já estava contrária e não
 *  mudou, só avisa (os outros campos podem ser salvos e a classificação pode ser corrigida). */
export function sentidoNaEdicao(
  original: { classificacao?: string | null; formaPagamento?: string | null } | null | undefined,
  campos: { classificacao?: string | null; formaPagamento?: string | null } | null | undefined,
): { bloqueio: string | null; aviso: string | null } {
  const nova = campos?.classificacao ?? original?.classificacao;
  const forma = campos?.formaPagamento ?? original?.formaPagamento;
  const chave = (v: unknown) => normalizarTexto(v).replace(/\s+/g, ' ').trim();
  const mudou = chave(nova) !== chave(original?.classificacao) || chave(forma) !== chave(original?.formaPagamento);
  const erro = erroSentidoClassificacao(nova, sentidoInformado({ formaPagamento: forma }));
  if (!erro) return { bloqueio: null, aviso: null };
  return mudou ? { bloqueio: erro, aviso: null } : { bloqueio: null, aviso: `Classificação gravada com sentido contrário: ${erro}` };
}

/** Compara nomes de conta em ordem alfabética pt-BR, ignorando acentos e maiúsculas ("ABAETETUBA" < "AÇAILÂNDIA" < "BALSAS"). */
export function compararNomesConta(a?: string | null, b?: string | null): number {
  return String(a ?? '').localeCompare(String(b ?? ''), 'pt-BR', { sensitivity: 'base', numeric: true });
}

/** Contas que ficam sempre no fim das listas, nesta ordem (fora da ordem alfabética). PagSeguro = PagBank. */
const CONTAS_NO_FIM: RegExp[] = [/^DINHEIRO\b/, /^DEPOSITOS?\b/, /^VENDAS ONLINE\b/, /^(PAGBANK|PAGSEGURO)\b/, /^FICHA SOCIO\b/, /^INDIQUE E GANHE\b/];
/** Posição da conta no fim da lista (0 = Dinheiro … 5 = Indique e ganhe); -1 = conta comum. */
export function posicaoContaNoFim(nome?: string | null): number {
  const n = normalizarTexto(nome).replace(/[^A-Z0-9]+/g, ' ').trim();
  return CONTAS_NO_FIM.findIndex(r => r.test(n));
}

/** Ordem das contas em todas as listas e filtros de conta: empresas em ordem alfabética e, dentro de cada empresa, as
 *  contas em ordem alfabética (pt-BR, sem diferenciar acentos e maiúsculas). No fim, sempre nesta ordem: Dinheiro,
 *  Depósitos, Vendas Online, PagBank, Ficha Sócio, Indique e ganhe (várias do mesmo tipo: pela empresa). */
export function ordenarContasBancarias<T extends { nome?: string; tipo?: string; empresaNome?: string }>(contas: T[]): T[] {
  const empresa = (c: T) => grupoCanonico(c.empresaNome) ?? String(c.empresaNome ?? '').trim();
  return [...(contas ?? [])].sort((a, b) => {
    const pa = posicaoContaNoFim(a.nome), pb = posicaoContaNoFim(b.nome);
    if (pa !== pb) return pa === -1 ? -1 : pb === -1 ? 1 : pa - pb;
    // Sem empresa vai depois das empresas (só entre as contas comuns).
    const ea = empresa(a), eb = empresa(b);
    if (pa === -1 && !ea !== !eb) return ea ? -1 : 1;
    return compararNomesConta(ea, eb) || compararNomesConta(a.nome, b.nome);
  });
}

// Competência (AAAA-MM): mês ao qual a operação pertence.
// Padrão: mês do pagamento; sem pagamento, mês do vencimento. O operador pode alterar manualmente.
export function competenciaPadrao(m: { dataPagamento?: string; dataVencimento?: string; dataLancamento?: string }): string {
  const d = [m.dataPagamento, m.dataVencimento, m.dataLancamento].find(x => x && /^\d{4}-\d{2}/.test(x)) ?? '';
  return d.slice(0, 7);
}

export function competenciaDe(m: any): string {
  return m?.competencia && /^\d{4}-\d{2}$/.test(m.competencia) ? m.competencia : competenciaPadrao(m ?? {});
}

export function formatCompetencia(c: string): string {
  const [y, mo] = (c || '').split('-');
  return y && mo ? `${mo}/${y}` : '-';
}

// Contas consideradas em "Saldos do dia": só contas de banco (sem caixas Dinheiro, Indique e Ganhe, PagBank/PagSeguro e Vendas Online).
const CONTAS_FORA_SALDOS = ['DINHEIRO', 'INDIQUE E GANHE', 'PAGBANK', 'PAGSEGURO', 'VENDAS ONLINE', 'FICHA SOCIO'];
export function ehContaBancaria(conta: { nome?: string; tipo?: string }): boolean {
  if (conta.tipo === 'caixa' || conta.tipo === 'ficha') return false;
  const nome = normalizarTexto(conta.nome).replace(/\s+/g, ' ').trim();
  return !CONTAS_FORA_SALDOS.some(termo => nome.includes(termo));
}

// Receita = classificação de receitas ou repasses de crédito.
/** Valor do lançamento COM o sinal gravado. A planilha pode trazer valores negativos (estornos/ajustes de rateio,
 *  ex.: -0,01): eles reduzem o total da sua classificação (uma receita de -0,01 diminui as entradas). Lançamentos
 *  de extrato e manuais são gravados positivos. Nunca usar Math.abs no valor para somar. */
export function valorLancamento(m: { valor?: number | string | null } | null | undefined): number {
  const n = Number(m?.valor);
  return Number.isFinite(n) ? n : 0;
}

export function ehReceita(m: { classificacao?: string }): boolean {
  const cl = String(m?.classificacao ?? '').toUpperCase();
  return cl.includes('RECEITA') || cl.includes('REPASSES ( C )');
}

/** Saída para outra conta/empresa do grupo (REPASSES ( D )): par do REPASSES ( C ) do outro lado; não é despesa do grupo. */
export function ehRepasseSaida(m: { classificacao?: string }): boolean {
  return String(m?.classificacao ?? '').toUpperCase().includes('REPASSES ( D )');
}

// Data em que o movimento cai no dia a dia: pagamento, senão vencimento, senão lançamento.
export function dataEfetiva(m: { dataPagamento?: string; dataVencimento?: string; dataLancamento?: string }): string {
  return [m?.dataPagamento, m?.dataVencimento, m?.dataLancamento].find(x => x && /^\d{4}-\d{2}-\d{2}/.test(x))?.slice(0, 10) ?? '';
}

// Corrige texto UTF-8 lido como Windows-1252 (ex.: "CartÃ£o" → "Cartão"). Só troca pares quebrados; texto correto não muda.
const CP1252_ALTOS: Record<string, number> = {
  '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e,
  '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f,
};
export function corrigirCodificacao(texto: string): string {
  if (!texto || !/[ÃÂ]/.test(texto)) return texto;
  return texto.replace(/[ÃÂ][\u0080-¿ŒœŠšŸŽžƒˆ˜–—‘-„†-•…‰‹›€™]/g, par => {
    const byte = (c: string) => CP1252_ALTOS[c] ?? c.charCodeAt(0);
    const decodificado = new TextDecoder('utf-8').decode(new Uint8Array([byte(par[0]), byte(par[1])]));
    return decodificado.includes('�') ? par : decodificado;
  });
}

// Nome dos grupos do plano de receitas quando o catálogo vem sem a classificação.
export const NOME_GRUPO_RECEITA: Record<string, string> = { '1.1': 'RECEITAS', '1.3': 'REPASSES ( C )' };

// ---------- Conta do lançamento ----------
// Os lançamentos guardam o nome do banco como veio da planilha/extrato; o cadastro pode ter outra grafia da MESMA
// conta (ex.: "IGARAPE / 25660-9" x "IGARAPE-AÇU / 25660-9", "SANTA INES / 23280-7" x "SANTA INÊS / 23280-7").
// Uma conta casa com o lançamento por: nome idêntico; ou mesmo número de conta; ou mesmo nome sem acento/caixa/separadores.

export function numeroDaConta(nome?: string | null): string | undefined {
  return String(nome ?? '').match(/\d{2,8}-[\dXx]/)?.[0]?.toUpperCase();
}

function nomeNormalizadoConta(nome?: string | null): string {
  return normalizarTexto(nome).replace(/[^A-Z0-9]+/g, ' ').trim();
}

/** true quando o banco do lançamento é a conta cadastrada (ver regra acima). Vazio nunca casa. */
// As comparações de nome são puras e se repetem milhares de vezes por tela (um par por lançamento): guardamos o
// resultado de cada par de textos já comparado.
const cacheMesmaConta = new Map<string, boolean>();
const cacheMesmaEmpresa = new Map<string, boolean>();
function lembrar(cache: Map<string, boolean>, chave: string, calcular: () => boolean): boolean {
  const salvo = cache.get(chave);
  if (salvo !== undefined) return salvo;
  if (cache.size > 50000) cache.clear();
  const r = calcular();
  cache.set(chave, r);
  return r;
}

export function mesmaConta(bancoLancamento?: string | null, nomeConta?: string | null): boolean {
  if (!bancoLancamento || !nomeConta) return false;
  if (bancoLancamento === nomeConta) return true;
  return lembrar(cacheMesmaConta, `${bancoLancamento}\u0000${nomeConta}`, () => compararContas(bancoLancamento, nomeConta));
}

function compararContas(bancoLancamento: string, nomeConta: string): boolean {
  // Equivalências cadastradas (ex.: "CAIXA DINHEIRO" = "Dinheiro"); a empresa é conferida pelo filtro de empresa.
  const equivalente = nomeContaEquivalente(bancoLancamento) ?? nomeContaEquivalente(nomeConta);
  if (equivalente && [bancoLancamento, nomeConta].some(n => nomeNormalizadoConta(n) === nomeNormalizadoConta(equivalente))) return true;
  const a = numeroDaConta(bancoLancamento);
  const b = numeroDaConta(nomeConta);
  if (a || b) return a === b;
  return nomeNormalizadoConta(bancoLancamento) === nomeNormalizadoConta(nomeConta);
}
